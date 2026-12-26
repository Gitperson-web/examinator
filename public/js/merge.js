// Joins the questions read from separate parts of a paper: drops repeats, restores the order,
// and finds places where questions look missing so those pages can be read again.

const plain = (t) =>
  String(t || "")
    .toLowerCase()
    .replace(/\\[a-z]+/g, "") // LaTeX commands
    .replace(/[^\p{L}\p{M}\p{N}+\-*/=]+/gu, "");

/** 0 to 1: how alike two strings are, by shared letter pairs. Small spelling differences barely matter. */
export function likeness(a, b) {
  a = plain(a);
  b = plain(b);
  if (a === b) return a ? 1 : 0;
  if (a.length < 2 || b.length < 2) return 0;
  const pairs = new Map();
  for (let i = 0; i < a.length - 1; i++) pairs.set(a.slice(i, i + 2), (pairs.get(a.slice(i, i + 2)) || 0) + 1);
  let shared = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const p = b.slice(i, i + 2);
    if (pairs.get(p) > 0) {
      shared++;
      pairs.set(p, pairs.get(p) - 1);
    }
  }
  return (2 * shared) / (a.length + b.length - 2);
}

const optionText = (q) => (q.options || []).map((o) => o.text).join(" | ");
const same = (a, b) =>
  Number(a.number) === Number(b.number) &&
  Math.abs((a.page || 0) - (b.page || 0)) <= 2 &&
  (likeness(a.text, b.text) >= 0.75 || (plain(optionText(a)).length > 8 && likeness(optionText(a), optionText(b)) >= 0.75));

const fullness = (q) => (q.options?.length || 0) * 1000 + String(q.text || "").trim().length;

/** Add `found` to `list` (at position `at`), folding repeats into the copy already there. */
export function addQuestions(list, found, at = list.length) {
  for (const q of found) {
    const i = list.findIndex((x) => same(x, q));
    if (i < 0) {
      list.splice(at++, 0, q);
      continue;
    }
    const old = list[i];
    const keep = fullness(q) > fullness(old) ? q : old;
    list[i] = { ...keep, answer: keep.answer || old.answer || q.answer, solution: keep.solution || old.solution || q.solution };
  }
  // Put a question read with the previous part back in its place: 15, 18, 16, 17 -> 15, 16, 17, 18.
  const n = (i) => Number(list[i]?.number);
  for (let pass = 0, moved = true; moved && pass < 10; pass++) {
    moved = false;
    for (let i = 1; i < list.length; i++)
      if (n(i) < n(i - 1) && n(i) > (i > 1 ? n(i - 2) : 0) && n(i) !== 1 && n(i - 1) - n(i) < 8) {
        [list[i - 1], list[i]] = [list[i], list[i - 1]];
        moved = true;
      }
  }
  return list;
}

/**
 * Places where questions look missing: skipped numbers, or (page photos) pages in between with no question.
 * Returns [{ after, from, to }]: position to insert at, and the pages to read again.
 */
export function findGaps(list, byPage) {
  const gaps = [];
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1], b = list[i];
    const pa = a.page || 1, pb = Math.max(pa, b.page || 1);
    const skipped = Number(b.number) - Number(a.number) - 1;
    if ((skipped > 0 && skipped <= 30) || (byPage && pb - pa >= 2)) gaps.push({ after: i, from: pa, to: pb });
  }
  return gaps;
}
