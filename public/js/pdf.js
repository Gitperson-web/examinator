// pdf.js helpers: page count, page rendering, text extraction (for the offline parser).
import * as pdfjs from "pdfjs-dist";
pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/pdf.worker.min.mjs", document.baseURI).href;

export async function loadPdf(arrayBuffer) {
  return pdfjs.getDocument({ data: new Uint8Array(arrayBuffer.slice(0)) }).promise;
}

export async function renderPage(doc, pageNumber, canvas, maxWidth = 900) {
  const page = await doc.getPage(Math.min(Math.max(1, pageNumber), doc.numPages));
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2.5, (maxWidth * (window.devicePixelRatio || 1)) / base.width);
  const viewport = page.getViewport({ scale });
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  canvas.style.width = `${viewport.width / (window.devicePixelRatio || 1)}px`;
  await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
}

/** Text of each page, rebuilt into lines by y position. */
export async function extractPageTexts(doc) {
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const rows = new Map();
    for (const it of tc.items) {
      if (!it.str) continue;
      const y = Math.round(it.transform[5] / 3) * 3;
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({ x: it.transform[4], s: it.str });
    }
    const lines = [...rows.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, items]) => items.sort((a, b) => a.x - b.x).map((i) => i.s).join(" ").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    pages.push(lines);
  }
  return pages;
}

/** A page as a JPEG data URL, for the AI to read scanned papers. */
export async function pageToDataUrl(doc, pageNumber, maxWidth = 1400) {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(3, maxWidth / base.width) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL("image/jpeg", 0.82);
}

/** A photo file scaled down to a JPEG data URL. */
export async function imageFileToDataUrl(file, maxSide = 1600) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** False when the text layer is mostly symbols (old Marathi/Hindi fonts, broken encodings). */
export function textIsReadable(pages) {
  const all = pages.flat().join(" ");
  const chars = all.replace(/\s/g, "");
  if (!chars.length) return false;
  const letters = (chars.match(/[A-Za-z0-9\u0900-\u097F\u0980-\u0DFF]/g) || []).length;
  if (letters / chars.length < 0.6) return false;
  // Old Devanagari fonts map letters to Latin gibberish: real English words almost always contain a vowel.
  const words = all.match(/[A-Za-z]{4,}/g) || [];
  if (words.length > 40 && words.filter((w) => /[aeiouyAEIOUY]/.test(w)).length / words.length < 0.85) return false;
  return true;
}

/** Rough token count, so each AI request fits the free plan's per-minute limit. */
export function estimateTokens(s) {
  let latin = 0;
  let other = 0;
  for (const ch of s) ch.charCodeAt(0) < 0x0250 ? latin++ : other++;
  return Math.ceil(latin / 3.6 + other / 1.1);
}

/** Cut page texts into overlapping parts of at most `budget` tokens. Returns [{text, from, to}]. */
export function chunkPages(pages, budget = 3500, overlapLines = 30) {
  const lines = [];
  pages.forEach((pl, i) => {
    lines.push({ s: `--- Page ${i + 1} ---`, page: i + 1 });
    pl.forEach((s) => lines.push({ s, page: i + 1 }));
  });
  const chunks = [];
  let start = 0;
  while (start < lines.length) {
    let end = start;
    let tokens = 0;
    while (end < lines.length && (end === start || tokens + estimateTokens(lines[end].s) <= budget)) tokens += estimateTokens(lines[end++].s) + 1;
    const lead = lines[start].s.startsWith("--- Page") ? "" : `--- Page ${lines[start].page} (continued) ---\n`;
    chunks.push({ text: lead + lines.slice(start, end).map((l) => l.s).join("\n"), from: lines[start].page, to: lines[end - 1].page });
    if (end >= lines.length) break;
    start = Math.max(start + 1, end - overlapLines);
  }
  return chunks;
}

export function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin);
}
