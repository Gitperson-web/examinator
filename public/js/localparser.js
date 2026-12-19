// Offline fallbacks: a basic question parser for text PDFs and an answer-key text parser.
// The AI parser is far more reliable; these are used when no API key is set.

const SECTION_WORDS = /^(section|part)\s*[-:–]?\s*[a-z0-9ivx]+|^(general\s+(intelligence|awareness|knowledge|studies|english|science)|quantitative\s+aptitude|numerical\s+ability|reasoning(\s+ability)?|english(\s+(language|comprehension))?|mathematics|maths|general\s+hindi|computer\s+(knowledge|awareness)|current\s+affairs|physics|chemistry|biology)\b/i;
const Q_START = /^(?:Q(?:ue(?:stion)?)?\.?\s*(?:No\.?\s*)?)?(\d{1,3})\s*[\.\):]\s*(.+)$/i;
const OPT_LINE = /^\(?([a-dA-D1-4])[\.\)]\s*(.+)$/;
const OPT_INLINE = /\(([a-dA-D1-4])\)\s*/g;
const ANS_LINE = /^(?:ans(?:wer)?|correct\s+answer)\s*[:.\-–]?\s*\(?([a-dA-D1-4])\)?/i;

const toLetter = (c) => ({ 1: "A", 2: "B", 3: "C", 4: "D" })[c] || c.toUpperCase();

export function subjectTypeFor(section = "") {
  const s = section.toLowerCase();
  if (/quant|numer|math|arith|data\s*interp|\bqa\b|dilr/.test(s)) return "math";
  if (/reason|intelligence|logical|mental\s*ability/.test(s)) return "reasoning";
  if (/english|verbal|varc|hindi|language/.test(s)) return "english";
  if (/physics|chem|bio|science/.test(s)) return "science";
  if (/computer/.test(s)) return "computer";
  if (/general|awareness|gk|studies|current|history|polity|geography|economy/.test(s)) return "gk";
  return "other";
}

export function parseQuestionsFromText(pages) {
  const questions = [];
  let section = "General";
  let cur = null;
  const finish = () => {
    if (!cur) return;
    // Split inline options "(a) .. (b) .." if none were found on their own lines.
    if (cur.options.length < 2) {
      const full = cur.text;
      const parts = full.split(OPT_INLINE);
      if (parts.length >= 5) {
        cur.text = parts[0].trim();
        cur.options = [];
        for (let i = 1; i + 1 < parts.length; i += 2) cur.options.push({ label: toLetter(parts[i]), text: parts[i + 1].trim() });
      }
    }
    cur.type = cur.options.length >= 2 ? "mcq" : "numeric";
    if (cur.text.length > 3) questions.push(cur);
    cur = null;
  };

  let keyText = null; // text after an "Answer key" heading
  pages.forEach((lines, pi) => {
    for (const line of lines) {
      if (keyText !== null) {
        keyText += " " + line;
        continue;
      }
      if (/^\s*(answer\s*key|answers|key\s*answers?)\s*:?\s*$/i.test(line)) {
        finish();
        keyText = "";
        continue;
      }
      if (SECTION_WORDS.test(line) && line.length < 60) {
        finish();
        section = line.replace(/[:\-–]+$/, "").trim();
        continue;
      }
      const ans = line.match(ANS_LINE);
      if (ans && cur) {
        cur.answer = toLetter(ans[1]);
        continue;
      }
      const q = line.match(Q_START);
      if (q && (!cur || Number(q[1]) === cur.number + 1 || Number(q[1]) === 1 || cur.options.length >= 2)) {
        finish();
        cur = {
          number: Number(q[1]), section, subject_type: subjectTypeFor(section), topic: "", type: "mcq",
          passage: "", text: q[2], options: [], answer: "", solution: "", page: pi + 1, has_figure: false,
        };
        continue;
      }
      const o = line.match(OPT_LINE);
      if (o && cur) {
        cur.options.push({ label: toLetter(o[1]), text: o[2] });
        continue;
      }
      if (cur) {
        if (cur.options.length) cur.options[cur.options.length - 1].text += " " + line;
        else cur.text += " " + line;
      }
    }
  });
  finish();
  if (keyText) {
    const map = parseAnswerKeyText(keyText);
    const unique = new Set(questions.map((q) => q.number)).size === questions.length;
    questions.forEach((q, i) => {
      const a = unique ? map[q.number] : map[i + 1];
      if (a && !q.answer) q.answer = a;
    });
  }
  return questions;
}

/**
 * Parse pasted answer-key text such as "1-B 2-C", "1. (a)", "Q1: D", "1 2 3 / B C A".
 * Returns { [questionNumber]: answer }.
 */
export function parseAnswerKeyText(text) {
  const map = {};
  const re = /(?:Q\.?\s*)?(\d{1,3})\s*[\.\):\-–=]?\s*\(?\s*([A-Da-d1-4])\s*\)?(?![A-Za-z0-9])/g;
  let m;
  while ((m = re.exec(text))) {
    const n = Number(m[1]);
    if (n > 0 && !(n in map)) map[n] = toLetter(m[2]);
  }
  return map;
}
