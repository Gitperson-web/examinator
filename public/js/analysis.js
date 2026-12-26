// Result analysis: everything here is worked out on the device from the answers, times and key.
import { esc, fmtTime, round2, judge } from "./render.js";
import { icon } from "./icons.js";

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);

export function analyse(test, attempt, prevAttempt) {
  const m = test.marking;
  const rows = test.questions.map((q) => {
    const r = attempt.responses[q.id] || {};
    return { q, r, v: judge(q, r.answer), t: r.time || 0 };
  });
  const of = (v) => rows.filter((x) => x.v === v);
  const right = of("correct"), wrong = of("wrong"), skipped = of("skipped"), nokey = of("nokey");
  const marked = right.length + wrong.length;
  const accuracy = marked ? right.length / marked : 0;
  const target = (test.durationMin * 60) / rows.length; // seconds available per question
  const score = right.length * m.correct - wrong.length * m.wrong;

  const rushLimit = Math.round(target / 3);
  const rushed = wrong.filter((x) => x.t < rushLimit);
  const sinks = rows.filter((x) => x.t > target * 2 && x.v !== "correct" && x.v !== "nokey").sort((a, b) => b.t - a.t);
  const unseen = skipped.filter((x) => !x.r.visited);
  const lowConfidence = rows.filter((x) => x.q.keyFrom === "ai" && x.q.aiConfidence === "low");

  // Topics
  const topics = {};
  rows.forEach((x) => {
    if (!x.q.answer) return; // unmarked questions say nothing about a topic
    const k = x.q.topic || x.q.section;
    const t = (topics[k] ||= { topic: k, right: 0, total: 0, ids: [] });
    t.total++;
    if (x.v === "correct") t.right++;
    else t.ids.push(x.q.id);
  });
  const topicList = Object.values(topics);
  const weak = topicList.filter((t) => t.ids.length).sort((a, b) => b.ids.length - a.ids.length || a.right / a.total - b.right / b.total).slice(0, 6);
  const strong = topicList.filter((t) => t.total >= 2 && t.right / t.total >= 0.7).sort((a, b) => b.right - a.right).slice(0, 5);

  // Stretches of the paper, in question order
  const size = rows.length <= 25 ? 5 : rows.length <= 60 ? 10 : Math.ceil(rows.length / 10);
  const blocks = [];
  for (let i = 0; i < rows.length; i += size) {
    const part = rows.slice(i, i + size);
    const n = (v) => part.filter((x) => x.v === v).length;
    blocks.push({ from: part[0].q.idx, to: part[part.length - 1].q.idx, total: part.length, correct: n("correct"), wrong: n("wrong"), skipped: n("skipped"), nokey: n("nokey"), time: sum(part, (x) => x.t) });
  }

  // Changed answers (recorded from this version on)
  const changed = rows.filter((x) => x.r.changes?.length && x.v !== "nokey" && x.v !== "skipped");
  const was = (x) => judge(x.q, x.r.changes[x.r.changes.length - 1]);
  const spoiled = changed.filter((x) => x.v === "wrong" && was(x) === "correct");
  const saved = changed.filter((x) => x.v === "correct" && was(x) === "wrong");

  let compare = null;
  if (prevAttempt) {
    const before = (x) => judge(x.q, prevAttempt.responses[x.q.id]?.answer) === "correct";
    const keyed = rows.filter((x) => x.q.answer);
    compare = {
      fixed: keyed.filter((x) => x.v === "correct" && !before(x)),
      slipped: keyed.filter((x) => x.v !== "correct" && before(x)),
      still: keyed.filter((x) => x.v !== "correct" && !before(x)),
    };
  }

  const a = { test, m, rows, right, wrong, skipped, nokey, marked, accuracy, target, score, rushLimit, rushed, sinks, unseen, lowConfidence, weak, strong, blocks, spoiled, saved, compare };
  a.insights = insights(a);
  return a;
}

const ids = (list) => list.map((x) => x.q.id);

/** What to do next, most useful first. Each may carry the questions it is about. */
function insights(a) {
  const { m, right, wrong, skipped, marked, accuracy, rushed, sinks, unseen, weak, strong, spoiled, saved, target } = a;
  const out = [];
  if (!marked) return out;
  const lostNeg = wrong.length * m.wrong;
  if (weak[0] && weak[0].ids.length >= 2)
    out.push({ icon: "book", title: `Revise ${weak[0].topic} first`, body: `You got ${weak[0].right} of ${weak[0].total} right. No other topic cost you more questions.`, ids: weak[0].ids });
  if (unseen.length >= 3)
    out.push({ icon: "clock", title: `${plural(unseen.length, "question")} never opened`, body: `Move faster through the early part: look at every question once, answer the easy ones, then come back.`, ids: ids(unseen) });
  if (rushed.length >= 2)
    out.push({ icon: "bolt", title: `${plural(rushed.length, "quick mistake")}`, body: `Answered wrong in under ${a.rushLimit} seconds. Reading these once more could be worth up to ${round2(rushed.length * (m.correct + m.wrong))} marks.`, ids: ids(rushed) });
  if (sinks.length) {
    const mins = sum(sinks, (x) => x.t);
    out.push({ icon: "alert", title: `${fmtTime(mins)} spent on ${plural(sinks.length, "question")} you didn't get`, body: `Each took more than twice the ${Math.round(target)} seconds you have per question. Mark these for review and move on sooner.`, ids: ids(sinks) });
  }
  if (lostNeg > 0 && accuracy < 0.5 && wrong.length >= 5)
    out.push({ icon: "alert", title: `Guessing cost ${round2(lostNeg)} marks`, body: `Only ${Math.round(accuracy * 100)}% of your answers were right. Answer when you can rule out at least two options, otherwise leave it.`, ids: ids(wrong) });
  // First third against last third
  const third = Math.floor(a.rows.length / 3);
  const acc = (list) => {
    const d = list.filter((x) => x.v === "correct" || x.v === "wrong");
    return d.length >= 5 ? d.filter((x) => x.v === "correct").length / d.length : null;
  };
  const first = acc(a.rows.slice(0, third)), last = acc(a.rows.slice(-third));
  if (first !== null && last !== null && first - last >= 0.2)
    out.push({ icon: "clock", title: "Accuracy dropped towards the end", body: `${Math.round(first * 100)}% in the first third of the paper, ${Math.round(last * 100)}% in the last third. Full-length practice builds the stamina for this.` });
  if (spoiled.length > saved.length)
    out.push({ icon: "refresh", title: `${plural(spoiled.length, "right answer")} changed to wrong`, body: `Change an answer only when you find a definite reason.`, ids: ids(spoiled) });
  if (skipped.length - unseen.length >= 3 && accuracy >= 0.6 && accuracy * m.correct > (1 - accuracy) * m.wrong)
    out.push({ icon: "steps", title: `${plural(skipped.length - unseen.length, "question")} seen but left blank`, body: `At ${Math.round(accuracy * 100)}% accuracy, attempting more would have raised your score.`, ids: ids(skipped.filter((x) => x.r.visited)) });
  if (strong[0]) out.push({ icon: "trophy", title: `${strong[0].topic} is a strength`, body: `${strong[0].right} of ${strong[0].total} right. Do these first in the exam to bank marks early.` });
  if (!out.length) out.push({ icon: "check", title: right.length === a.rows.length ? "Every question right" : "No clear weak spot", body: "Try a longer or harder paper next." });
  return out.slice(0, 5);
}

const PARTS = [["correct", "Right"], ["wrong", "Wrong"], ["skipped", "Blank"], ["nokey", "Not marked"]];
const legend = (has) => `<div class="an-legend">${PARTS.filter(([k]) => has(k)).map(([k, l]) => `<span><i class="sw ${k}"></i>${l}</span>`).join("")}</div>`;
const stack = (c) => `<div class="stack" aria-hidden="true">${PARTS.filter(([k]) => c[k]).map(([k]) => `<div class="${k}" style="flex:${c[k]}"></div>`).join("")}</div>`;
const showBtn = (list, label = "Show questions") => (list?.length ? `<button class="link" data-show="${list.join(" ")}">${label}</button>` : "");

export function insightsHtml(a) {
  if (!a.insights.length) return "";
  return `<section class="card">
    <h2>What to work on next</h2>
    <ul class="insights">${a.insights.map((i) => `<li><span class="in-ic">${icon(i.icon)}</span><div><strong>${esc(i.title)}</strong><p>${esc(i.body)}</p>${showBtn(i.ids)}</div></li>`).join("")}</ul>
  </section>`;
}

export function sectionsHtml(sections) {
  const list = Object.entries(sections);
  return `<ul class="sec-rows">${list
    .map(([s, v]) => {
      const n = v.correct + v.wrong;
      return `<li><div class="row between"><strong>${esc(s)}</strong><span class="nowrap"><strong>${n || !v.nokey ? round2(v.score) : "–"}</strong> <span class="muted">/ ${round2(v.max)}</span></span></div>
      ${stack(v)}
      <div class="sec-facts muted small"><span>${v.correct} right</span><span>${v.wrong} wrong</span><span>${v.skipped} blank</span>${v.nokey ? `<span>${v.nokey} not marked</span>` : ""}${n ? `<span>${pct(v.correct, n)}% accuracy</span>` : ""}<span>${fmtTime(v.time)} spent</span></div></li>`;
    })
    .join("")}</ul>${legend((k) => list.some(([, v]) => v[k]))}`;
}

export function marksHtml(a) {
  if (!a.marked) return "";
  const { m, right, wrong, skipped, nokey, score, accuracy, rushed } = a;
  const neg = wrong.length * m.wrong;
  const rowsHtml = [
    ["correct", "Earned from right answers", right.length * m.correct, ""],
    ["wrong", "Missed on wrong answers", wrong.length * m.correct, ""],
    ["skipped", "Missed on blank questions", skipped.length * m.correct, ""],
    ...(nokey.length ? [["nokey", "Not marked yet", nokey.length * m.correct, ""]] : []),
  ];
  const what = [];
  if (neg) what.push(["Leaving the wrong ones blank", score + neg]);
  const gain = skipped.length * (accuracy * m.correct - (1 - accuracy) * m.wrong);
  if (gain > 0) what.push([`Attempting the blanks at your ${Math.round(accuracy * 100)}% accuracy`, score + gain]);
  if (rushed.length) what.push([`Getting the ${plural(rushed.length, "quick mistake")} right`, score + rushed.length * (m.correct + m.wrong)]);
  return `<section class="card">
    <h2>Where the marks went</h2>
    ${stack({ correct: right.length, wrong: wrong.length, skipped: skipped.length, nokey: nokey.length })}
    <ul class="facts">${rowsHtml.map(([k, l, n]) => `<li><span><i class="sw ${k}"></i>${l}</span><strong>${round2(n)}</strong></li>`).join("")}
      ${neg ? `<li><span><i class="sw none"></i>Negative marks</span><strong>−${round2(neg)}</strong></li>` : ""}
      <li class="sum"><span>Your score</span><strong>${round2(score)}</strong></li></ul>
    ${what.length ? `<h3>What your score could have been</h3><ul class="facts">${what.map(([l, n]) => `<li><span>${esc(l)}</span><strong>${round2(n)}</strong></li>`).join("")}</ul>` : ""}
  </section>`;
}

export function timeHtml(a) {
  const { right, wrong, skipped, nokey, target, rows } = a;
  const total = sum(rows, (x) => x.t);
  const groups = [["correct", "Right answers", right], ["wrong", "Wrong answers", wrong], ["skipped", "Blank questions", skipped], ["nokey", "Not marked yet", nokey]].filter(([, , l]) => l.length);
  const avg = (l) => sum(l, (x) => x.t) / l.length;
  const top = Math.max(target, ...groups.map(([, , l]) => avg(l)));
  const slow = [...rows].sort((x, y) => y.t - x.t).slice(0, 5).filter((x) => x.t > 0);
  return `<section class="card">
    <h2>How you used your time</h2>
    <p class="muted small" style="margin:-8px 0 14px">${fmtTime(total)} of ${fmtTime(a.test.durationMin * 60)} used · ${Math.round(target)}s available per question</p>
    <ul class="hbars">${groups.map(([k, l, list]) => `<li><span>${l}</span><strong>${Math.round(avg(list))}s <span class="muted small">average</span></strong><div class="hbar"><div class="${k}" style="width:${(avg(list) / top) * 100}%"></div><i style="left:${(target / top) * 100}%"></i></div></li>`).join("")}</ul>
    <p class="muted small hb-note"><i></i>Time available per question</p>
    ${slow.length ? `<h3>Took the longest</h3><ul class="slow">${slow.map((x) => `<li><button class="link" data-jump="${x.q.id}">Q${x.q.idx}</button><span class="muted small">${esc(x.q.topic || x.q.section)}</span><span>${fmtTime(x.t)}</span></li>`).join("")}</ul>` : ""}
  </section>`;
}

const blockText = (b) => `Questions ${b.from}–${b.to}: ${b.correct} right, ${b.wrong} wrong, ${b.skipped} blank${b.nokey ? `, ${b.nokey} not marked` : ""} · ${fmtTime(b.time)}`;

export function paceHtml(a) {
  if (a.blocks.length < 3) return "";
  return `<section class="card">
    <h2>Through the paper</h2>
    <p class="muted small" style="margin:-8px 0 14px">Every ${a.blocks[0].total} questions, in paper order</p>
    <div class="cols">${a.blocks.map((b) => `<button class="col" data-block="${esc(blockText(b))}" aria-label="${esc(blockText(b))}" title="${esc(blockText(b))}"><span class="col-bar">${PARTS.filter(([k]) => b[k]).map(([k]) => `<span class="${k}" style="flex:${b[k]}"></span>`).join("")}</span><span class="col-l">${b.from}</span></button>`).join("")}</div>
    <p class="small" id="blockNote" aria-live="polite">Tap a column for its numbers.</p>
    ${legend((k) => a.blocks.some((b) => b[k]))}
  </section>`;
}

const MARK = { correct: "✓", wrong: "✗", skipped: "–", nokey: "?" };
const WORD = { correct: "right", wrong: "wrong", skipped: "blank", nokey: "not marked" };
export function mapHtml(a) {
  return `<section class="card">
    <h2>Every question at a glance</h2>
    <p class="muted small" style="margin:-8px 0 14px">Tap a question to review it.</p>
    <div class="qmap">${a.rows.map((x) => `<button class="${x.v}" data-jump="${x.q.id}" aria-label="Question ${x.q.idx}, ${WORD[x.v]}">${x.q.idx}<span aria-hidden="true">${MARK[x.v]}</span></button>`).join("")}</div>
  </section>`;
}

export function topicsHtml(a) {
  const li = (t, cls) => `<li><span>${esc(t.topic)}</span><span class="muted small">${t.right} / ${t.total} right</span><div class="key-bar ${cls}"><div style="width:${(t.right / t.total) * 100}%"></div></div></li>`;
  return `<section class="card">
    <h2>Topics to revise</h2>
    ${a.weak.length ? `<ul class="weak">${a.weak.map((t) => li(t, "")).join("")}</ul>` : `<p class="${a.marked ? "ok" : "muted"}" style="margin:0">${a.marked ? "No weak topics in this attempt. Well done." : "Topics appear here once your answers are marked."}</p>`}
    ${a.strong.length ? `<h3>Strong topics</h3><ul class="weak">${a.strong.map((t) => li(t, "strong")).join("")}</ul>` : ""}
  </section>`;
}

export function compareHtml(a) {
  const c = a.compare;
  if (!c || !a.marked) return "";
  const item = (n, l, list) => `<li><strong>${n}</strong><span>${l}</span>${showBtn(ids(list), "Show")}</li>`;
  return `<h3>Since your last attempt</h3><ul class="compare">${item(c.fixed.length, "now right", c.fixed)}${item(c.slipped.length, "right before, missed now", c.slipped)}${item(c.still.length, "still not right", c.still)}</ul>`;
}
