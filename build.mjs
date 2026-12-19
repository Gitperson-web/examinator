// Builds the static site into dist/ (what GitHub Pages serves).
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const out = "dist";
fs.rmSync(out, { recursive: true, force: true });

// Static files (the JS is bundled separately below).
fs.cpSync("public", out, { recursive: true, filter: (src) => !src.split(path.sep).includes("js") });

// Third-party files served as-is.
fs.cpSync("node_modules/katex/dist", path.join(out, "vendor/katex"), {
  recursive: true,
  filter: (src) => !/\.(mjs|map)$|katex\.js$|katex-swap/.test(path.basename(src)),
});
fs.mkdirSync(path.join(out, "vendor/pdfjs"), { recursive: true });
fs.copyFileSync("node_modules/pdfjs-dist/build/pdf.worker.min.mjs", path.join(out, "vendor/pdfjs/pdf.worker.min.mjs"));

// The app plus the Claude and OpenAI SDKs and pdf.js, in one file.
await build({
  entryPoints: ["public/js/app.js"],
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  sourcemap: true,
  outfile: path.join(out, "js/app.js"),
  logLevel: "warning",
});

fs.writeFileSync(path.join(out, ".nojekyll"), "");
console.log("Built", out);
