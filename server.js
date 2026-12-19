// Local preview of the built site (the same files GitHub Pages serves).
// The app needs no server of its own: AI calls go from the browser straight to Claude or OpenAI
// with the key each person saves in Settings.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5173);

const app = express();
app.use(express.static(path.join(here, "dist")));
app.listen(PORT, () => {
  console.log(`\n  Examinator is running:  http://localhost:${PORT}`);
  console.log("  Add your Claude or OpenAI key in the app under Settings.\n");
});
