// Examinator AI relay (Cloudflare Worker).
// Holds the shared Groq key as a secret so it never reaches the browser or GitHub.
// The app sends a chat request plus a "tier"; the relay picks the Groq model,
// and moves to the next model when one is rate limited (each model has its own free limits).

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

const TIERS = {
  // Reasoning-heavy work: solving, explanations, shortcut sheets.
  smart: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"],
  // Transcription work: reading question papers and answer keys from text.
  fast: ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"],
  // Photos and scanned pages.
  vision: ["qwen/qwen3.8-27b"],
};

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

function retrySeconds(res) {
  const h = Number(res.headers.get("retry-after"));
  return Number.isFinite(h) && h > 0 ? h : 30;
}

function buildBody(model, req) {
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
    body.reasoning_effort = ["low", "medium", "high"].includes(req.effort) ? req.effort : "medium";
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
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true, ai: Boolean(env.GROQ_API_KEY) }, 200, headers);
    if (request.method !== "POST" || url.pathname !== "/chat") return json({ error: "Not found" }, 404, headers);

    const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
    if (!allowed.includes(origin)) return json({ error: "This relay only serves the Examinator app." }, 403, headers);
    if (!env.GROQ_API_KEY) return json({ error: "The AI key is not set on the relay." }, 500, headers);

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
    const models = TIERS[req.tier] || TIERS.smart;
    if (!Array.isArray(req.messages) || !req.messages.length || req.messages.length > 8) return json({ error: "Bad request." }, 400, headers);

    let lastError = null;
    let minRetry = Infinity;
    for (const model of models) {
      let res;
      try {
        res = await fetch(GROQ_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, "content-type": "application/json" },
          body: JSON.stringify(buildBody(model, req)),
        });
      } catch {
        lastError = { status: 502, error: "Could not reach the AI service." };
        continue;
      }
      if (res.ok) {
        const data = await res.json();
        const choice = data.choices?.[0] || {};
        return json({ model, content: choice.message?.content || "", finish_reason: choice.finish_reason || "" }, 200, { ...headers, "x-examinator-model": model });
      }
      const text = await res.text();
      let message = text.slice(0, 400);
      try {
        message = JSON.parse(text).error?.message || message;
      } catch {}
      if (res.status === 429 || res.status === 503 || res.status === 498) {
        minRetry = Math.min(minRetry, retrySeconds(res));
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
