// AI calls made straight from the browser with the user's own key (Claude or OpenAI).
// Keys never leave the device except to the AI provider itself.
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import * as S from "./schemas.js";
import * as P from "./prompts.js";

export const MODELS = { claude: "claude-opus-5-5", openai: "gpt-5.5" };

/** ctx = { provider: "auto"|"claude"|"openai", claudeKey, openaiKey } */
export function pickProvider(ctx) {
  if (ctx.provider === "claude" || ctx.provider === "openai") return ctx.provider;
  if (ctx.claudeKey) return "claude";
  if (ctx.openaiKey) return "openai";
  return "claude";
}

const clients = new Map();
function claudeClient(ctx) {
  if (!ctx.claudeKey) throw new NoKeyError("Claude");
  const id = "c:" + ctx.claudeKey;
  if (!clients.has(id)) clients.set(id, new Anthropic({ apiKey: ctx.claudeKey, dangerouslyAllowBrowser: true }));
  return clients.get(id);
}
function openaiClient(ctx) {
  if (!ctx.openaiKey) throw new NoKeyError("OpenAI");
  const id = "o:" + ctx.openaiKey;
  if (!clients.has(id)) clients.set(id, new OpenAI({ apiKey: ctx.openaiKey, dangerouslyAllowBrowser: true }));
  return clients.get(id);
}

class NoKeyError extends Error {
  constructor(name) {
    super(`No ${name} API key. Open Settings and add your key.`);
  }
}

function parseJson(texts) {
  for (const c of [texts[texts.length - 1] || "", texts.join("")]) {
    try {
      return JSON.parse(c);
    } catch {}
  }
  throw new Error("The AI returned data that could not be read. Please try again.");
}

// ---------- Claude ----------
async function askClaude(ctx, { system, content, schema, effort = "medium", maxTokens = 64000, web, onProgress }) {
  const client = claudeClient(ctx);
  const messages = [{ role: "user", content }];
  const base = {
    model: MODELS.claude,
    max_tokens: maxTokens,
    system,
    thinking: { type: "adaptive" },
    output_config: { effort, format: { type: "json_schema", schema } },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };
  if (web) base.tools = [{ type: "web_search_20260318", name: "web_search", max_uses: 4 }];

  let produced = 0;
  for (let turn = 0; turn < 4; turn++) {
    const stream = client.beta.messages.stream({ ...base, messages });
    stream.on("text", (t) => {
      produced += t.length;
      onProgress?.(produced);
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: msg.content });
      continue;
    }
    if (msg.stop_reason === "refusal") throw new Error("The AI declined this request" + (msg.stop_details?.explanation ? `: ${msg.stop_details.explanation}` : "."));
    if (msg.stop_reason === "max_tokens") throw new Error("The response was too long. Try a smaller page range or fewer questions at once.");
    return parseJson(msg.content.filter((b) => b.type === "text").map((b) => b.text));
  }
  throw new Error("The AI did not finish. Please try again.");
}

// ---------- OpenAI ----------
function toOpenAIContent(content) {
  return content.map((b) => {
    if (b.type === "text") return { type: "input_text", text: b.text };
    if (b.type === "document") return { type: "input_file", filename: "paper.pdf", file_data: `data:application/pdf;base64,${b.source.data}` };
    if (b.type === "image") return { type: "input_image", image_url: `data:${b.source.media_type};base64,${b.source.data}`, detail: "high" };
    throw new Error("Unsupported content type: " + b.type);
  });
}

async function askOpenAI(ctx, { system, content, schema, effort = "medium", maxTokens = 64000, web, onProgress }) {
  const client = openaiClient(ctx);
  const params = {
    model: MODELS.openai,
    instructions: system,
    input: [{ role: "user", content: toOpenAIContent(content) }],
    text: { format: { type: "json_schema", name: "examinator_result", schema, strict: true } },
    max_output_tokens: maxTokens,
    stream: true,
  };
  if (/^(gpt-5|o\d)/.test(MODELS.openai)) params.reasoning = { effort };
  if (web) params.tools = [{ type: "web_search" }];

  const stream = await client.responses.create(params);
  let produced = 0;
  let final = null;
  for await (const ev of stream) {
    if (ev.type === "response.output_text.delta") {
      produced += ev.delta.length;
      onProgress?.(produced);
    } else if (ev.type === "response.completed" || ev.type === "response.incomplete" || ev.type === "response.failed") {
      final = ev.response;
    } else if (ev.type === "error") {
      throw new Error("OpenAI error: " + (ev.message || "unknown"));
    }
  }
  if (!final) throw new Error("The AI did not finish. Please try again.");
  if (final.status === "failed") throw new Error("OpenAI error: " + (final.error?.message || "the request failed"));
  if (final.status === "incomplete") {
    if (final.incomplete_details?.reason === "max_output_tokens") throw new Error("The response was too long. Try a smaller page range or fewer questions at once.");
    throw new Error("The AI stopped early (" + (final.incomplete_details?.reason || "unknown reason") + "). Please try again.");
  }
  const parts = final.output.filter((o) => o.type === "message").flatMap((o) => o.content || []);
  const refusal = parts.find((p) => p.type === "refusal");
  if (refusal) throw new Error("The AI declined this request: " + refusal.refusal);
  return parseJson(parts.filter((p) => p.type === "output_text").map((p) => p.text));
}

async function ask(ctx, opts) {
  const run = pickProvider(ctx) === "openai" ? askOpenAI : askClaude;
  if (!opts.web) return run(ctx, opts);
  try {
    return await run(ctx, opts);
  } catch (err) {
    // Web search may not be enabled for this account: answer from the model's own knowledge.
    const bad = err instanceof Anthropic.BadRequestError || err instanceof Anthropic.PermissionDeniedError || err instanceof OpenAI.BadRequestError || err instanceof OpenAI.PermissionDeniedError;
    if (bad) return run(ctx, { ...opts, web: false });
    throw err;
  }
}

export function friendlyError(err) {
  if (err instanceof NoKeyError) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return "Claude API key is invalid. Open Settings and check your Claude key.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This Claude key can't use the model. " + err.message;
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the Claude API. Wait a moment and try again.";
  if (err instanceof Anthropic.BadRequestError) {
    if (/credit balance/i.test(String(err.message))) return "Your Claude API account has no credits left. Add credits in the Claude Console (Billing).";
    return "Claude API rejected the request: " + err.message;
  }
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the Claude API. Check your internet connection.";
  if (err instanceof Anthropic.APIError) return "Claude API error: " + err.message;
  if (err instanceof OpenAI.AuthenticationError) return "OpenAI API key is invalid. Open Settings and check your OpenAI key.";
  if (err instanceof OpenAI.PermissionDeniedError) return "This OpenAI key can't use the model. " + err.message;
  if (err instanceof OpenAI.RateLimitError) {
    if (err.code === "insufficient_quota") return "Your OpenAI account has no credits left. Add credits at platform.openai.com (Billing).";
    return "Rate limited by OpenAI. Wait a moment and try again.";
  }
  if (err instanceof OpenAI.BadRequestError) return "OpenAI rejected the request: " + err.message;
  if (err instanceof OpenAI.APIConnectionError) return "Could not reach OpenAI. Check your internet connection.";
  if (err instanceof OpenAI.APIError) return "OpenAI error: " + err.message;
  return err?.message || String(err);
}

function pdfBlock(base64, cache = true) {
  const block = { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } };
  if (cache) block.cache_control = { type: "ephemeral" };
  return block;
}
function fileBlock(base64, mediaType) {
  if (mediaType === "application/pdf") return pdfBlock(base64, false);
  return { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } };
}

/** The AI tasks the app uses. Each: (ctx, body, onProgress) => parsed JSON. */
export const tasks = {
  extract(ctx, { pdfBase64, pageFrom, pageTo, totalPages, examHint }, onProgress) {
    if (!pdfBase64) throw new Error("No PDF received.");
    return ask(ctx, {
      system: P.EXTRACT_SYSTEM,
      content: [pdfBlock(pdfBase64), { type: "text", text: P.extractPrompt({ pageFrom, pageTo, totalPages, examHint }) }],
      schema: S.extractSchema,
      effort: "low",
      onProgress,
    });
  },
  "answer-key"(ctx, { fileBase64, mediaType, text, questions }, onProgress) {
    const content = [];
    if (fileBase64) content.push(fileBlock(fileBase64, mediaType));
    content.push({ type: "text", text: P.answerKeyPrompt({ text, questions }) });
    return ask(ctx, { system: P.ANSWER_KEY_SYSTEM, content, schema: S.answerKeySchema, effort: "low", maxTokens: 32000, onProgress });
  },
  solve(ctx, { questions }, onProgress) {
    return ask(ctx, { system: P.SOLVE_SYSTEM, content: [{ type: "text", text: P.solvePrompt(questions) }], schema: S.solveSchema, effort: "high", onProgress });
  },
  explain(ctx, { questions, useWeb }, onProgress) {
    const web = Boolean(useWeb && questions.some((q) => ["gk", "science", "computer", "other"].includes(q.subject_type)));
    return ask(ctx, { system: P.EXPLAIN_SYSTEM, content: [{ type: "text", text: P.explainPrompt(questions, web) }], schema: S.explainSchema, effort: "medium", web, onProgress });
  },
  tricks(ctx, { topics }, onProgress) {
    return ask(ctx, { system: P.TRICKS_SYSTEM, content: [{ type: "text", text: P.tricksPrompt(topics) }], schema: S.tricksSchema, effort: "medium", onProgress });
  },
};

/** Check a key with a free call. */
export async function checkKey(provider, ctx) {
  if (provider === "openai") await openaiClient(ctx).models.retrieve(MODELS.openai);
  else await claudeClient(ctx).models.retrieve(MODELS.claude);
}
