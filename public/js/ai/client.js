// AI calls go to the Examinator relay (worker/), which holds the shared OpenAI and Groq keys.
// No key is needed or stored in the browser.
import { RELAY_URL } from "../config.js";
import * as S from "./schemas.js";
import * as P from "./prompts.js";

export class AiError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseJson(text) {
  const t = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "");
  try {
    return JSON.parse(t);
  } catch {}
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try {
      return JSON.parse(t.slice(a, b + 1));
    } catch {}
  }
  throw new AiError("The AI returned data that could not be read. Please try again.");
}

/**
 * One AI request. `user` is a string, or an array of {type:"text"} / {type:"image_url"} parts.
 * onWait(seconds) is called while waiting out the free plan's per-minute limit.
 */
async function ask({ tier = "smart", system, user, schema, effort = "medium", maxTokens = 8000, onWait }) {
  if (!RELAY_URL) throw new AiError("The AI is not connected yet. Please try again later.");
  const body = JSON.stringify({
    tier,
    schema,
    effort,
    max_tokens: maxTokens,
    messages: [
      { role: "system", content: system + "\nReply only with JSON that matches the requested schema." },
      { role: "user", content: user },
    ],
  });
  let drops = 0;
  for (let attempt = 0; attempt < 10; attempt++) {
    let res;
    try {
      res = await fetch(RELAY_URL + "/chat", { method: "POST", headers: { "content-type": "application/json" }, body });
    } catch {
      // Phone networks drop now and then: retry after 2, 5, 10 and 20 seconds before giving up.
      if (drops >= 4) throw new AiError("Could not reach the AI. Check your internet connection.");
      await sleep([2, 5, 10, 20][drops++] * 1000);
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      if (data.finish_reason === "length") throw new AiError("The AI's answer was too long. Try fewer questions at once.");
      return parseJson(data.content);
    }
    if (res.status === 429) {
      const wait = Number(data.retry_after || res.headers.get("retry-after") || 20);
      if (wait > 120) {
        const mins = Math.ceil(wait / 60);
        throw new AiError(`The free AI limit for today is used up. Try again in about ${mins} minute${mins > 1 ? "s" : ""}.`);
      }
      for (let s = Math.ceil(wait); s > 0; s--) {
        onWait?.(s);
        await sleep(1000);
      }
      onWait?.(0);
      continue;
    }
    if (res.status === 502 && attempt < 2) continue;
    throw new AiError(data.error || `The AI request failed (${res.status}).`);
  }
  throw new AiError("The AI is busy right now. Please try again in a minute.");
}

export function friendlyError(err) {
  return err?.message || String(err);
}

/** The AI tasks the app uses. Each: (body, onWait) => parsed JSON. */
export const tasks = {
  /** Questions from the text of some pages of a paper. */
  extract({ text, partLabel, totalPages, examHint }, onWait) {
    return ask({
      tier: "fast",
      system: P.EXTRACT_SYSTEM,
      user: P.extractTextPrompt({ text, partLabel, totalPages, examHint }),
      schema: S.extractSchema,
      effort: "low",
      maxTokens: 12000,
      onWait,
    });
  },
  /** Questions from photos of a few pages (scanned papers or old fonts). */
  extractImage({ images, pages, next, totalPages, examHint }, onWait) {
    return ask({
      tier: "vision",
      system: P.EXTRACT_SYSTEM,
      user: [{ type: "text", text: P.extractImagePrompt({ pages, next, totalPages, examHint }) }, ...images.flatMap((url, i) => [
        // Name each photo, so the AI can't mix up which page is which.
        { type: "text", text: i < pages.length ? `Page ${pages[i]}:` : `Page ${next} (only to finish a question from page ${pages[pages.length - 1]}):` },
        { type: "image_url", image_url: { url } },
      ])],
      schema: S.extractSchema,
      effort: "low",
      maxTokens: 12000,
      onWait,
    });
  },
  "answer-key"({ text, images, questions }, onWait) {
    const prompt = P.answerKeyPrompt({ text, questions, fromImage: Boolean(images?.length) });
    if (images?.length)
      return ask({ tier: "vision", system: P.ANSWER_KEY_SYSTEM, user: [{ type: "text", text: prompt }, ...images.map((url) => ({ type: "image_url", image_url: { url } }))], schema: S.answerKeySchema, effort: "low", onWait });
    return ask({ tier: "fast", system: P.ANSWER_KEY_SYSTEM, user: prompt, schema: S.answerKeySchema, effort: "low", onWait });
  },
  solve({ questions }, onWait) {
    return ask({ tier: "smart", system: P.SOLVE_SYSTEM, user: P.solvePrompt(questions), schema: S.solveSchema, effort: "high", maxTokens: 12000, onWait });
  },
  explain({ questions }, onWait) {
    return ask({ tier: "smart", system: P.EXPLAIN_SYSTEM, user: P.explainPrompt(questions), schema: S.explainSchema, effort: "medium", maxTokens: 12000, onWait });
  },
  tricks({ topics }, onWait) {
    return ask({ tier: "smart", system: P.TRICKS_SYSTEM, user: P.tricksPrompt(topics), schema: S.tricksSchema, effort: "medium", maxTokens: 12000, onWait });
  },
};
