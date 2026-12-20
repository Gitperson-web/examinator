// AI calls go through the Examinator relay, which holds the shared key (see ai/client.js).
import { tasks, friendlyError } from "./ai/client.js";
import { RELAY_URL } from "./config.js";

export const aiAvailable = () => Boolean(RELAY_URL);

/** Run an AI task by its endpoint name ("/api/extract" …); onWait(seconds) while waiting out the free limit. */
export async function aiCall(path, body, onWait) {
  const task = tasks[path.replace(/^\/api\//, "")];
  if (!task) throw new Error("Unknown AI task: " + path);
  try {
    return await task(body, onWait);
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
