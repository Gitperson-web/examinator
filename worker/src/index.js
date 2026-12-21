// Examinator AI relay (Cloudflare Worker).
// Holds the shared AI keys as secrets so they never reach the browser or GitHub.
// The app sends a chat request plus a "tier"; the relay tries Google Gemini (free) first,
// then OpenAI (if it has credit), then Groq's free models, moving on whenever one fails.

const URLS = {
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  openai: "https://api.openai.com/v1/chat/completions",
  groq: "https://api.groq.com/openai/v1/chat/completions",
};

const TIERS = {
  // Reasoning-heavy work: solving, explanations, shortcut sheets.
  smart: [["gemini", "GEMINI"], ["openai", "gpt-5.4-mini"], ["groq", "openai/gpt-oss-120b"], ["groq", "openai/gpt-oss-20b"], ["groq", "qwen/qwen3.8-27b"]],
  // Transcription work: reading question papers and answer keys.
  fast: [["gemini", "GEMINI"], ["openai", "gpt-5.4-mini"], ["groq", "openai/gpt-oss-20b"], ["groq", "openai/gpt-oss-120b"], ["groq", "qwen/qwen3.8-27b"]],
  // Photos and scanned pages.
  vision: [["gemini", "GEMINI"], ["openai", "gpt-5.4-mini"], ["groq", "qwen/qwen3.8-27b"]],
};

// Set by the env vars GEMINI_MODEL / GEMINI_EFFORT on each request.
let GEMINI_EFFORT = false;
const MAX_BODY_BYTES = 6 * 1024 * 1024;
const MAX_TOKENS_CAP = 16000;

function cors(origin, env) {
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = origin && allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : allowed[0] || "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Expose-Headers": "retry-after, x-examinator-model",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, "content-type": "application/json" } });
}

function retrySeconds(res, text = "") {
  const h = Number(res.headers.get("retry-after"));
  if (Number.isFinite(h) && h > 0) return h;
  const m = /retry(?:Delay"?\s*:\s*"|\s+in\s+)(\d+(?:\.\d+)?)s/i.exec(text);
  return m ? Math.ceil(Number(m[1])) : 30;
}

function buildBody(provider, model, req) {
  const effort = ["low", "medium", "high"].includes(req.effort) ? req.effort : "medium";
  if (provider === "gemini") {
    const body = { model, messages: req.messages, max_tokens: Math.min(Number(req.max_tokens) || 8000, MAX_TOKENS_CAP) + 4000, temperature: 0.2 };
    if (req.schema) body.response_format = { type: "json_schema", json_schema: { name: "examinator_result", schema: req.schema } };
    if (GEMINI_EFFORT && req.tier === "smart") body.reasoning_effort = effort === "high" ? "medium" : "low";
    return body;
  }
  if (provider === "openai") {
    const body = {
      model,
      messages: req.messages,
      max_completion_tokens: Math.min(Number(req.max_tokens) || 8000, MAX_TOKENS_CAP) + 8000,
      reasoning_effort: effort,
    };
    if (req.schema) body.response_format = { type: "json_schema", json_schema: { name: "examinator_result", schema: req.schema, strict: true } };
    return body;
  }
  const body = {
    model,
    messages: req.messages,
    max_tokens: Math.min(Number(req.max_tokens) || 8000, MAX_TOKENS_CAP),
    temperature: 0.2,
  };
  const isGptOss = model.startsWith("openai/gpt-oss");
  if (req.schema) {
    body.response_format = {
      type: "json_schema",
      json_schema: { name: "examinator_result", schema: req.schema, strict: isGptOss },
    };
  }
  if (isGptOss) {
    body.reasoning_effort = effort;
    body.include_reasoning = false;
  } else {
    body.reasoning_format = "hidden";
  }
  return body;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin") || "";
    const headers = cors(origin, env);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true, gemini: Boolean(env.GEMINI_API_KEY), openai: Boolean(env.OPENAI_API_KEY), groq: Boolean(env.GROQ_API_KEY) }, 200, headers);
    if (request.method !== "POST" || url.pathname !== "/chat") return json({ error: "Not found" }, 404, headers);

    const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
    if (!allowed.includes(origin)) return json({ error: "This relay only serves the Examinator app." }, 403, headers);
    const keys = { gemini: env.GEMINI_API_KEY, openai: env.OPENAI_API_KEY, groq: env.GROQ_API_KEY };
    GEMINI_EFFORT = env.GEMINI_EFFORT === "on";
    if (!keys.gemini && !keys.openai && !keys.groq) return json({ error: "The AI key is not set on the relay." }, 500, headers);

    if (env.LIMITER) {
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const { success } = await env.LIMITER.limit({ key: ip });
      if (!success) return json({ error: "Too many AI requests from this device. Wait a minute and try again." }, 429, { ...headers, "retry-after": "60" });
    }

    const len = Number(request.headers.get("content-length") || 0);
    if (len > MAX_BODY_BYTES) return json({ error: "This request is too large for the AI." }, 413, headers);

    let req;
    try {
      req = await request.json();
    } catch {
      return json({ error: "Bad request." }, 400, headers);
    }
    const geminiModel = env.GEMINI_MODEL || "gemini-flash-lite-latest";
    const models = (TIERS[req.tier] || TIERS.smart).filter(([provider]) => keys[provider]).map(([p, m]) => [p, m === "GEMINI" ? geminiModel : m]);
    if (!Array.isArray(req.messages) || !req.messages.length || req.messages.length > 8) return json({ error: "Bad request." }, 400, headers);

    // Photos: Groq's backup model misreads Marathi/Hindi pages, so when Gemini is only busy for a
    // moment, ask the app to wait and retry Gemini. Backups are used only if Gemini's daily limit is spent.
    const waitForGemini = req.tier === "vision";
    const busy = (s) => json({ error: "The free AI is busy.", retry_after: s }, 429, { ...headers, "retry-after": String(s) });
    let lastError = null;
    let minRetry = Infinity;
    for (const [provider, model] of models) {
      let res;
      try {
        res = await fetch(URLS[provider], {
          method: "POST",
          headers: { Authorization: `Bearer ${keys[provider]}`, "content-type": "application/json" },
          body: JSON.stringify(buildBody(provider, model, req)),
        });
      } catch {
        lastError = { status: 502, error: "Could not reach the AI service." };
        continue;
      }
      if (res.ok) {
        const data = await res.json();
        const choice = data.choices?.[0] || {};
        if (choice.message?.refusal || (provider !== "groq" && choice.finish_reason === "length") || (provider === "gemini" && !choice.message?.content)) {
          lastError = { status: 502, error: "The AI could not produce a valid answer. Please try again." };
          continue;
        }
        return json({ model, content: choice.message?.content || "", finish_reason: choice.finish_reason || "" }, 200, { ...headers, "x-examinator-model": model });
      }
      const text = await res.text();
      let message = text.slice(0, 400);
      try {
        message = JSON.parse(text).error?.message || message;
      } catch {}
      // Gemini busy for a minute: remember how long, so the app can wait if every backup fails too.
      if (provider === "gemini" && res.status === 429) {
        const daily = /per.?day|PerDay|daily/i.test(text);
        if (!daily) minRetry = Math.min(minRetry, retrySeconds(res, text));
        console.log(`Gemini ${model} rate limited (${daily ? "daily" : "per minute"})`);
        if (!daily && waitForGemini) return busy(Math.min(60, retrySeconds(res, text)));
        lastError = { status: 429, error: "The free AI is busy." };
        continue;
      }
      if (provider === "gemini" && res.status === 503 && waitForGemini) return busy(8);
      // Any other Gemini or OpenAI failure (no credit, outage, bad request): try the next one.
      if (provider !== "groq") {
        console.log(`${provider} ${model} failed (${res.status}): ${message.slice(0, 200)}`);
        if (lastError?.status !== 429) lastError = { status: 502, error: "The AI is unavailable." };
        continue;
      }
      if (res.status === 429 || res.status === 503 || res.status === 498) {
        minRetry = Math.min(minRetry, retrySeconds(res, text));
        lastError = { status: 429, error: "The free AI is busy." };
        continue;
      }
      // The model wrote JSON that did not match the schema, or rejected a parameter: try the next model.
      if (res.status === 400 && /json_validate_failed|failed to generate|tool_use_failed|not supported|does not support/i.test(message)) {
        lastError = { status: 502, error: "The AI could not produce a valid answer. Please try again." };
        continue;
      }
      return json({ error: `AI service error: ${message}` }, res.status >= 500 ? 502 : res.status, headers);
    }
    if (lastError?.status === 429) {
      const wait = Number.isFinite(minRetry) ? Math.ceil(minRetry) : 30;
      return json({ error: lastError.error, retry_after: wait }, 429, { ...headers, "retry-after": String(wait) });
    }
    return json({ error: lastError?.error || "The AI is unavailable." }, lastError?.status || 502, headers);
  },
};
