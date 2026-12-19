// AI calls run in the browser with the user's own key (see ai/client.js).
import { tasks, checkKey, friendlyError, MODELS } from "./ai/client.js";

export const settings = {
  get apiKey() { return localStorage.getItem("examinator.apiKey") || ""; },
  set apiKey(v) { v ? localStorage.setItem("examinator.apiKey", v) : localStorage.removeItem("examinator.apiKey"); },
  get openaiKey() { return localStorage.getItem("examinator.openaiKey") || ""; },
  set openaiKey(v) { v ? localStorage.setItem("examinator.openaiKey", v) : localStorage.removeItem("examinator.openaiKey"); },
  get provider() { return localStorage.getItem("examinator.provider") || "auto"; },
  set provider(v) { localStorage.setItem("examinator.provider", v); },
  get useWeb() { return localStorage.getItem("examinator.useWeb") !== "0"; },
  set useWeb(v) { localStorage.setItem("examinator.useWeb", v ? "1" : "0"); },
};

const ctx = () => ({ provider: settings.provider, claudeKey: settings.apiKey, openaiKey: settings.openaiKey });

/** Keys live only on this device, so there is no server-side key. */
export async function getStatus() {
  return { claudeModel: MODELS.claude, openaiModel: MODELS.openai, serverKeys: { claude: false, openai: false } };
}

export async function testKey(provider) {
  try {
    await checkKey(provider, ctx());
    return { ok: true };
  } catch (err) {
    return { ok: false, message: friendlyError(err) };
  }
}

/** Run an AI task by its old endpoint name ("/api/extract" …); onProgress(chars) while the AI writes. */
export async function aiCall(path, body, onProgress) {
  const task = tasks[path.replace(/^\/api\//, "")];
  if (!task) throw new Error("Unknown AI task: " + path);
  try {
    return await task(ctx(), body, onProgress);
  } catch (err) {
    throw new Error(friendlyError(err));
  }
}

/** Run async jobs with limited concurrency. */
export async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}
