// Results & review: score analysis, per-question review, AI explanations and shortcut sheets.
import { db, uid } from "./db.js";
import { aiCall, pool } from "./api.js";
import { $, $$, esc, rich, typeset, toast, modal, fmtTime, round2, judge, scoreAttempt } from "./render.js";
import { aiReady, showPage, solveWithAi } from "./app.js";
import { analyse, insightsHtml, sectionsHtml, marksHtml, timeHtml, paceHtml, mapHtml, topicsHtml, compareHtml } from "./analysis.js";
import { icon } from "./icons.js";

const STATUS_LABEL = { correct: "Correct", wrong: "Wrong", skipped: "Not attempted", nokey: "No answer key" };

// Tests whose missing answers the AI is working out right now: test id -> { done, total, wait }.
const solving = new Map();
const solveErrors = new Map();

const solveText = (s) => `<div class="spinner" aria-hidden="true"></div><div><strong>Marking your test… ${s.done} of ${s.total} answers worked out</strong><div class="muted small">${s.wait ? `The free AI is busy; continuing in ${s.wait}s…` : "This paper has no answer key, so the AI is solving it. Your score and analysis will appear here."}</div><div class="key-bar"><div style="width:${s.total ? (s.done / s.total) * 100 : 0}%"></div></div></div>`;

/** Copy answers that `from` has and `to` lacks. */
function copyAnswers(from, to) {
  for (const q of to.questions) {
    const f = !q.answer && from.questions.find((x) => x.id === q.id);
    if (f?.aiTried) q.aiTried = true;
    if (f?.answer) Object.assign(q, { answer: f.answer, keyFrom: f.keyFrom, aiConfidence: f.aiConfidence });
  }
  to.keySource ||= from.keySource;
}

/** Let the AI answer the questions that have no key, saving after each batch, then redraw the open result. */
async function solveMissing(view, test) {
  if (solving.has(test.id)) return;
  const state = { done: 0, total: test.questions.filter((q) => !q.answer).length, wait: 0 };
  solving.set(test.id, state);
  solveErrors.delete(test.id);
  const draw = () => {
    const el = $(`[data-solving="${test.id}"]`);
    if (el) el.innerHTML = solveText(state);
  };
  draw();
  let saved = Promise.resolve();
  const saveBatch = () =>
    (saved = saved.then(async () => {
      const fresh = await db.get("tests", test.id); // a key added meanwhile wins over the AI
      if (!fresh) return;
      copyAnswers(test, fresh);
      await db.put("tests", fresh);
    }));
  try {
    await solveWithAi(test, (done, total) => (Object.assign(state, { done, total }), draw()), true, { onWait: (w) => ((state.wait = w), draw()), onBatch: saveBatch });
  } catch (err) {
    solveErrors.set(test.id, err.message);
  }
  await saved.catch(() => {});
  solving.delete(test.id);
  const open = /^#\/attempt\/([\w-]+)$/.exec(location.hash)?.[1];
  const shown = open && (await db.get("attempts", open));
  if (shown?.testId === test.id) renderResults(view, open);
}

/** A new test made of the given questions, for practice. */
async function makePractice(test, questions) {
  const copy = structuredClone({ ...test, questions });
  const pdf = await db.get("pdfs", test.pdfId);
  copy.id = uid();
  copy.pdfId = uid(); // its own copy, so deleting either test leaves the other's pages alone
  copy.createdAt = Date.now();
  copy.title = `Practice: ${test.title.replace(/^Practice: /, "")}`;
  copy.durationMin = Math.max(5, Math.ceil((test.durationMin / test.questions.length) * questions.length));
  copy.questions.forEach((q, i) => Object.assign(q, { id: `q${i + 1}`, idx: i + 1 }));
  copy.sections = [...new Set(copy.questions.map((q) => q.section))];
  copy.sectional = { enabled: false, times: {} };
  delete copy.tricks;
  if (pdf) await db.put("pdfs", { ...pdf, id: copy.pdfId });
  await db.put("tests", copy);
  return copy.id;
}

export async function renderResults(view, attemptId) {
  const attempt = await db.get("attempts", attemptId);
  if (!attempt) throw new Error("Result not found.");
  const test = await db.get("tests", attempt.testId);
  if (!test) throw new Error("The test for this result was deleted.");
  const all = (await db.byIndex("attempts", "testId", test.id)).filter((a) => a.submittedAt).sort((a, b) => a.submittedAt - b.submittedAt);
  const { total: T, sections } = scoreAttempt(test, attempt);
  const pct = T.max ? Math.max(0, T.score / T.max) : 0;
  const saveTest = async () => {
    const fresh = await db.get("tests", test.id);
    if (fresh) copyAnswers(fresh, test);
    await db.put("tests", test);
  };

  const avgTime = T.attempted ? T.time / Math.max(1, T.attempted) : 0;
  const R = 54, C = 2 * Math.PI * R;

  const counts = { all: test.questions.length, wrong: T.wrong, skipped: T.skipped, correct: T.correct, marked: test.questions.filter((q) => attempt.responses[q.id]?.marked).length };
  const best = Math.max(...all.map((a) => scoreAttempt(test, a).total.score));
  const idx = all.findIndex((a) => a.id === attempt.id);
  const prev = idx > 0 ? scoreAttempt(test, all[idx - 1]).total.score : null;
  const A = analyse(test, attempt, idx > 0 ? all[idx - 1] : null);
  const unmarked = T.nokey > 0 && !A.marked; // nothing could be marked yet: show dashes, not zeros
  const missing = test.questions.filter((q) => !q.answer);
  const solveError = solveErrors.get(test.id);
  // Solve once by itself; questions the AI could not answer are left for the button.
  const autoSolve = T.nokey > 0 && aiReady() && !solveError && !solving.has(test.id) && missing.some((q) => !q.aiTried);
  const aiKeys = test.questions.filter((q) => q.answer && q.keyFrom === "ai").length;
  const redo = [...A.wrong, ...A.skipped].map((x) => x.q);
  const delta = unmarked || prev === null ? null : round2(T.score - prev);
  view.innerHTML = `
  <div class="page-head">
    <div style="min-width:0">
      <a href="#/test/${test.id}" class="back">${icon("left", 16)} ${esc(test.title)}</a>
      <h1>Result</h1>
      <p class="muted">Submitted ${new Date(attempt.submittedAt).toLocaleString()} · attempt ${idx + 1} of ${all.length}</p>
    </div>
    <div class="row wrap">
      <button class="btn gold" id="tricksBtn">${icon("bolt")} Maths &amp; Reasoning shortcuts</button>
      <a class="btn primary" href="#/exam/${test.id}">${icon("refresh", 16)} Retake test</a>
    </div>
  </div>

  ${solving.has(test.id) || autoSolve
    ? `<div class="progress-box" style="margin:0 0 20px" data-solving="${test.id}" role="status">${solveText(solving.get(test.id) || { done: 0, total: missing.length, wait: 0 })}</div>`
    : T.nokey ? `<div class="banner warn">${icon("alert")}<span><strong>${T.nokey} of your answers ${T.nokey === 1 ? "isn't" : "aren't"} marked yet</strong> because the paper has no answer key for ${T.nokey === 1 ? "it" : "them"}.${solveError ? ` The AI stopped: ${esc(solveError)}` : ""} <button class="link" id="solveNow">Let the AI solve ${missing.length === 1 ? "it" : "them"}</button> or <a href="#/test/${test.id}">add the answer key</a>.</span></div>` : ""}
  ${aiKeys ? `<div class="banner info">${icon("sparkle")}<span><strong>${aiKeys === test.questions.length ? "This score uses answers worked out by the AI" : `${aiKeys} answers here were worked out by the AI`}</strong>, not an official key, so some may be wrong, especially in current affairs. ${A.lowConfidence.length ? `The AI was unsure about <button class="link" data-show="${A.lowConfidence.map((x) => x.q.id).join(" ")}">${A.lowConfidence.length} question${A.lowConfidence.length > 1 ? "s" : ""}</button>. ` : ""}<a href="#/test/${test.id}">Add the official key</a> to re-mark this result.</span></div>` : ""}

  <div class="result-top">
    <section class="card score-card">
      <div class="ring-wrap">
        <svg viewBox="0 0 120 120" class="ring" role="img" aria-label="${unmarked ? "Not marked yet" : `Score ${round2(T.score)} out of ${round2(T.max)}`}"><circle cx="60" cy="60" r="${R}" class="ring-bg"/><circle cx="60" cy="60" r="${R}" class="ring-fg ${pct >= 0.6 ? "good" : pct >= 0.35 ? "mid" : "low"}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}"/></svg>
        <div class="score-text"><strong>${unmarked ? "–" : round2(T.score)}</strong><span>${unmarked ? "not marked yet" : `out of ${round2(T.max)}`}</span></div>
      </div>
      <div class="score-side">
        ${delta !== null ? `<span class="score-pill ${delta >= 0 ? "good" : "low"}">${delta >= 0 ? "+" : ""}${delta} since last attempt</span>` : `<span class="muted small">First attempt</span>`}
      </div>
    </section>
    <section class="tiles" aria-label="Summary">
      <div class="tile good"><span>${unmarked ? "–" : T.correct}</span>Correct</div>
      <div class="tile bad"><span>${unmarked ? "–" : T.wrong}</span>Wrong</div>
      <div class="tile"><span>${T.skipped}</span>Not attempted</div>
      <div class="tile"><span>${unmarked ? "–" : Math.round(T.accuracy) + "%"}</span>Accuracy</div>
      <div class="tile"><span>${fmtTime(T.time)}</span>Time taken</div>
      <div class="tile"><span>${Math.round(avgTime)}s</span>Per attempted question</div>
      <div class="tile ${T.wrong * test.marking.wrong ? "bad" : ""}"><span>${T.wrong * test.marking.wrong ? "−" + round2(T.wrong * test.marking.wrong) : unmarked ? "–" : "0"}</span>Lost to negative marks</div>
      <div class="tile"><span>${unmarked ? "–" : round2(best)}</span>Best score</div>
    </section>
  </div>

  ${insightsHtml(A)}

  ${!unmarked && redo.length ? `<section class="card practice"><div><h2>Practise your mistakes</h2><p class="muted">Take a short timed test of just the ${redo.length} question${redo.length > 1 ? "s" : ""} you got wrong or left blank.</p></div><button class="btn primary" id="practice">${icon("play", 14)} Create practice test</button></section>` : ""}

  <div class="an-grid">
    <section class="card">
      <h2>Section-wise</h2>
      ${sectionsHtml(sections)}
      ${all.length > 1 && !unmarked ? `<h3>Progress across attempts</h3><div class="bars">${all.map((a, i) => {
        const s = scoreAttempt(test, a).total;
        const h = s.max ? Math.max(4, (Math.max(0, s.score) / s.max) * 100) : 4;
        return `<a href="#/attempt/${a.id}" class="bar ${a.id === attempt.id ? "on" : ""}" aria-label="Attempt ${i + 1}: ${round2(s.score)}" title="Attempt ${i + 1}: ${round2(s.score)}"><div style="height:${h}%"></div><span>${i + 1}</span></a>`;
      }).join("")}</div>` : ""}
      ${compareHtml(A)}
    </section>
    ${topicsHtml(A)}
    ${marksHtml(A)}
    ${timeHtml(A)}
    ${paceHtml(A)}
    ${mapHtml(A)}
  </div>

  <section class="card" id="reviewCard">
    <div class="row between wrap" style="margin-bottom:12px">
      <h2 style="margin:0">Review questions</h2>
      <button class="btn ai-btn" id="explainAll">${icon("sparkle", 16)} Explain all wrong &amp; skipped</button>
    </div>
    <div class="row filters">
      ${["all", "wrong", "skipped", "correct", "marked"].map((f) => `<button class="chip-btn ${f === "all" ? "on" : ""}" data-f="${f}" aria-pressed="${f === "all"}">${{ all: "All", wrong: "Wrong", skipped: "Not attempted", correct: "Correct", marked: "Marked" }[f]} ${counts[f]}</button>`).join("")}
      <select id="secFilter" aria-label="Section"><option value="">All sections</option>${test.sections.map((s) => `<option>${esc(s)}</option>`).join("")}</select>
    </div>
    <div id="bulkProg" class="progress-box hidden" role="status" aria-live="polite"></div>
    <div id="review"></div>
  </section>`;

  const review = $("#review");
  let filter = "all";
  let only = null; // ids picked from the analysis
  const drawReview = () => {
    const sec = $("#secFilter").value;
    const items = test.questions.filter((q) => {
      const r = attempt.responses[q.id] || {};
      const v = judge(q, r.answer);
      if (only) return only.has(q.id);
      if (sec && q.section !== sec) return false;
      if (filter === "all") return true;
      if (filter === "marked") return r.marked;
      if (filter === "skipped") return v === "skipped";
      return v === filter;
    });
    review.innerHTML = (only ? `<p class="small"><strong>Showing ${items.length} question${items.length === 1 ? "" : "s"} from the analysis.</strong> <button class="link" id="showAll">Show all</button></p>` : "") + (items.length ? items.map((q) => questionCard(test, attempt, q)).join("") : `<p class="muted">No questions in this filter.</p>`);
    typeset(review);
    bindCards();
    if (only) $("#showAll").onclick = () => setFilter("all");
  };

  const bindCards = () => {
    $$("[data-explain]", review).forEach((b) =>
      (b.onclick = async () => {
        if (!aiReady()) return toast("The AI is not connected right now. Please try again later.", "error");
        const q = test.questions.find((x) => x.id === b.dataset.explain);
        b.disabled = true;
        b.innerHTML = `<span class="spinner sm" aria-hidden="true"></span> Explaining…`;
        try {
          await explain(test, attempt, [q], (w) => (b.innerHTML = `<span class="spinner sm" aria-hidden="true"></span> ${w ? `AI busy, ${w}s…` : "Explaining…"}`));
          await saveTest();
          redrawCard(q);
        } catch (err) {
          toast(err.message, "error", 6000);
          b.disabled = false;
          b.innerHTML = `${icon("sparkle", 16)} Explain with AI`;
        }
      })
    );
    $$("[data-useai]", review).forEach((b) =>
      (b.onclick = async () => {
        const q = test.questions.find((x) => x.id === b.dataset.useai);
        q.answer = q.ai.correct_answer;
        q.keyFrom = "ai";
        q.ai.key_agrees = true;
        q.ai.key_note = "";
        await saveTest();
        toast("Answer key updated. Score recalculated.", "success");
        renderResults(view, attemptId);
      })
    );
    $$("[data-page]", review).forEach((b) => (b.onclick = () => showPage(test, Number(b.dataset.page))));
  };

  const redrawCard = (q) => {
    const el = $(`[data-card="${q.id}"]`, review);
    if (!el) return;
    el.outerHTML = questionCard(test, attempt, q);
    const fresh = $(`[data-card="${q.id}"]`, review);
    typeset(fresh);
    bindCards();
  };

  const setFilter = (f, picked = null) => {
    filter = f;
    only = picked;
    if (picked) $("#secFilter").value = "";
    $$("[data-f]").forEach((x) => {
      const on = !picked && x.dataset.f === f;
      x.classList.toggle("on", on);
      x.setAttribute("aria-pressed", on);
    });
    drawReview();
  };
  $$("[data-f]").forEach((b) => (b.onclick = () => setFilter(b.dataset.f)));
  $("#secFilter").onchange = () => setFilter(filter);
  $$("[data-jump]").forEach((b) =>
    (b.onclick = () => {
      $("#secFilter").value = "";
      setFilter("all");
      $(`[data-card="${b.dataset.jump}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    })
  );
  $$("[data-show]").forEach((b) =>
    (b.onclick = () => {
      setFilter("all", new Set(b.dataset.show.split(" ")));
      $("#reviewCard").scrollIntoView({ behavior: "smooth", block: "start" });
    })
  );
  $$("[data-block]").forEach((b) => {
    const show = () => {
      $("#blockNote").textContent = b.dataset.block;
      $$("[data-block]").forEach((x) => x.classList.toggle("on", x === b));
    };
    b.onclick = b.onmouseenter = b.onfocus = show;
  });
  if ($("#practice"))
    $("#practice").onclick = async () => {
      $("#practice").disabled = true;
      const id = await makePractice(test, redo);
      toast("Practice test created.", "success");
      location.hash = `#/test/${id}`;
    };
  if ($("#solveNow"))
    $("#solveNow").onclick = async () => {
      if (!aiReady()) return toast("The AI is not connected right now. Please try again later.", "error");
      solveErrors.delete(test.id);
      test.questions.forEach((q) => delete q.aiTried);
      await db.put("tests", test);
      renderResults(view, attemptId);
    };

  $("#explainAll").onclick = async () => {
    if (!aiReady()) return toast("The AI is not connected right now. Please try again later.", "error");
    const todo = test.questions.filter((q) => !q.ai && ["wrong", "skipped"].includes(judge(q, attempt.responses[q.id]?.answer)));
    if (!todo.length) return toast("All wrong and skipped questions are already explained.", "info");
    const prog = $("#bulkProg");
    prog.classList.remove("hidden");
    const batches = [];
    for (let i = 0; i < todo.length; i += 4) batches.push(todo.slice(i, i + 4));
    let done = 0;
    let wait = 0;
    const show = () => (prog.innerHTML = `<div class="spinner" aria-hidden="true"></div><div><strong>Explaining ${done}/${todo.length} questions…</strong>${wait ? `<div class="muted small">The free AI is busy; continuing in ${wait}s…</div>` : ""}<div class="key-bar"><div style="width:${(done / todo.length) * 100}%"></div></div></div>`);
    show();
    $("#explainAll").disabled = true;
    try {
      await pool(batches, 2, async (b) => {
        await explain(test, attempt, b, (w) => (wait = w, show()));
        await saveTest();
        done += b.length;
        show();
        b.forEach(redrawCard);
      });
      prog.innerHTML = `<div class="ok">${icon("check")} Explained ${todo.length} questions.</div>`;
    } catch (err) {
      prog.innerHTML = `<div class="banner error" style="margin:0;flex:1">${icon("alert")}<span>${esc(err.message)}</span></div>`;
    }
    $("#explainAll").disabled = false;
  };

  $("#tricksBtn").onclick = () => openTricks(test, attempt, saveTest);
  drawReview();
  if (autoSolve) solveMissing(view, test);
}

async function explain(test, attempt, questions, onWait) {
  const payload = questions.map((q) => ({
    idx: q.idx, number: q.number, section: q.section, subject_type: q.subject_type, topic: q.topic, type: q.type,
    passage: q.passage, text: q.text, options: q.options, answer: q.answer, has_figure: q.has_figure,
    user_answer: attempt.responses[q.id]?.answer || "",
  }));
  const res = await aiCall("/api/explain", { questions: payload }, onWait);
  for (const e of res.explanations) {
    const q = test.questions.find((x) => x.idx === e.index);
    if (q) q.ai = { ...e, at: Date.now() };
  }
}

function questionCard(test, attempt, q) {
  const r = attempt.responses[q.id] || {};
  const v = judge(q, r.answer);
  const keyList = String(q.answer || "").toUpperCase().split(/\s*,\s*/);
  const ai = q.ai;
  const showMath = ["math", "reasoning"].includes(q.subject_type);
  return `<article class="rq ${v}" data-card="${q.id}">
    <header>
      <div class="row wrap"><span class="q-num">Q${q.idx}</span><span class="badge ${v}">${STATUS_LABEL[v]}</span>${r.marked ? `<span class="badge mk">Marked</span>` : ""}</div>
      <div class="row wrap small muted"><span>${esc(q.section)}${q.topic ? " · " + esc(q.topic) : ""}</span><span class="row" style="gap:4px">${icon("clock", 14)}${fmtTime(r.time || 0)}</span><button class="link" data-page="${q.page || 1}">Page ${q.page || "?"}</button></div>
    </header>
    ${q.passage ? `<details class="passage"><summary>Passage / directions</summary>${rich(q.passage)}</details>` : ""}
    <div class="q-text">${rich(q.text)}</div>
    ${q.type === "mcq"
      ? `<ul class="rq-opts">${q.options
          .map((o) => {
            const isKey = keyList.includes(o.label);
            const isUser = r.answer === o.label;
            return `<li class="${isKey ? "key" : ""} ${isUser && !isKey ? "user-wrong" : ""}"><b>${esc(o.label)}.</b> <span>${rich(o.text)}</span>${isUser && !isKey ? `<em class="tag">Your answer</em>` : ""}${isKey ? `<em class="tag ok">${isUser ? "Your answer · correct" : "Correct"}</em>` : ""}</li>`;
          })
          .join("")}</ul>`
      : `<p style="margin:0">Your answer: <strong>${esc(r.answer || "—")}</strong> · Correct: <strong>${esc(q.answer || "—")}</strong></p>`}
    ${q.keyFrom === "ai" ? `<p class="small muted" style="margin:0">This question's answer key came from the AI${q.aiConfidence ? ` (${q.aiConfidence} confidence)` : ""}.</p>` : ""}
    ${q.solution ? `<div class="sol"><h4>Solution from the paper</h4>${rich(q.solution)}</div>` : ""}
    ${ai ? explanationHtml(q, ai, showMath) : `<button class="btn ai-btn" style="align-self:flex-start" data-explain="${q.id}">${icon("sparkle", 16)} Explain with AI${showMath ? " + shortcuts" : ""}</button>`}
  </article>`;
}

function explanationHtml(q, ai, showMath) {
  const disagree = q.answer && !ai.key_agrees && ai.correct_answer && ai.correct_answer.toUpperCase() !== String(q.answer).toUpperCase();
  const trick = ai.shortcut ? `<div class="ex-block trick"><h4>${icon("bolt")} ${showMath ? "Shortcut trick" : "Quick tip"}</h4>${rich(ai.shortcut)}</div>` : "";
  return `<div class="explain">
    ${disagree ? `<div class="banner warn small" style="margin:0">${icon("alert")}<span>The AI's answer is <strong>${esc(ai.correct_answer)}</strong> but the answer key says <strong>${esc(q.answer)}</strong>. ${rich(ai.key_note)} <button class="link" data-useai="${q.id}">Use the AI's answer</button></span></div>` : ""}
    ${!q.answer && ai.correct_answer ? `<div class="banner info small" style="margin:0">${icon("sparkle")}<span>The AI's answer: <strong>${esc(ai.correct_answer)}</strong>. <button class="link" data-useai="${q.id}">Add it to the answer key</button></span></div>` : ""}
    ${ai.concept ? `<div class="ex-block concept"><h4>${icon("book")} Concept</h4>${rich(ai.concept)}</div>` : ""}
    ${showMath ? trick : ""}
    <div class="ex-block"><h4>${icon("steps")} Step-by-step solution</h4>${rich(ai.explanation)}</div>
    ${ai.option_analysis?.length ? `<div class="ex-block"><h4>${icon("search")} Why each option is right or wrong</h4><ul class="opt-analysis">${ai.option_analysis
      .map((o) => `<li class="${o.is_correct ? "right" : "wrong"}"><b>${o.is_correct ? "✓" : "✗"} ${esc(o.label)}</b> — ${rich(o.reason)}</li>`)
      .join("")}</ul></div>` : ""}
    ${showMath ? "" : trick}
    ${ai.memory_trick ? `<div class="ex-block memory"><h4>${icon("bulb")} Remember it like this</h4>${rich(ai.memory_trick)}</div>` : ""}
    <div class="ex-row">
      ${ai.time_tip ? `<div class="ex-block"><h4>${icon("clock", 16)} Time</h4>${rich(ai.time_tip)}</div>` : ""}
      ${ai.common_mistake ? `<div class="ex-block"><h4>${icon("alert", 16)} Common mistake</h4>${rich(ai.common_mistake)}</div>` : ""}
    </div>
  </div>`;
}

// ---------- Shortcut sheet ----------
function tricksHtml(sheets) {
  return `<div class="sheet-grid">${sheets
    .map(
      (s) => `<section class="sheet">
      <h3>${esc(s.topic)} <span class="chip ${s.subject_type === "math" ? "" : "reason"}">${s.subject_type === "math" ? "Maths" : "Reasoning"}</span></h3>
      ${s.key_formulas?.length ? `<h4>Key formulas &amp; rules</h4><ul>${s.key_formulas.map((f) => `<li>${rich(f)}</li>`).join("")}</ul>` : ""}
      ${s.shortcuts?.length ? `<h4>Shortcuts</h4>${s.shortcuts.map((t) => `<div class="ex-block trick"><strong>${icon("bolt", 16)} ${esc(t.name)}</strong><div>${rich(t.method)}</div><div class="example"><em>Example:</em> ${rich(t.example)}</div></div>`).join("")}` : ""}
      ${s.memory_tricks?.length ? `<h4>Memory tricks</h4><div class="ex-block memory"><ul>${s.memory_tricks.map((f) => `<li>${rich(f)}</li>`).join("")}</ul></div>` : ""}
      ${s.pitfalls?.length ? `<h4>Traps to avoid</h4><ul class="warn-text">${s.pitfalls.map((f) => `<li>${rich(f)}</li>`).join("")}</ul>` : ""}
    </section>`
    )
    .join("")}</div>`;
}

async function openTricks(test, attempt, saveTest) {
  const mathQs = test.questions.filter((q) => ["math", "reasoning"].includes(q.subject_type));
  const m = modal(`<h2>Maths &amp; Reasoning shortcut sheet</h2><p class="muted small" style="margin:-8px 0 12px">Made by the AI from this test's questions · your weakest topics first</p><div class="row wrap" style="margin-bottom:16px"><button class="btn" id="trPrint">${icon("print", 16)} Print</button><button class="btn" id="trRegen">${icon("refresh", 16)} Regenerate</button></div><div id="trBody"></div>`, { wide: true });
  const body = $("#trBody", m.el);
  const draw = () => {
    body.innerHTML = test.tricks?.sheets?.length ? tricksHtml(test.tricks.sheets) : `<p class="muted">No sheet yet.</p>`;
    typeset(body);
  };
  const generate = async () => {
    if (!mathQs.length) return (body.innerHTML = `<p class="muted">This test has no Maths or Reasoning questions.</p>`);
    if (!aiReady()) return (body.innerHTML = `<p class="banner warn">The AI is not connected right now. Please try again later.</p>`);
    // Topics, weakest first, at most 8.
    const groups = {};
    mathQs.forEach((q) => {
      const k = q.topic || q.section;
      const g = (groups[k] ||= { topic: k, subject_type: q.subject_type === "math" ? "math" : "reasoning", samples: [], miss: 0 });
      if (g.samples.length < 3) g.samples.push(q.text);
      if (judge(q, attempt.responses[q.id]?.answer) !== "correct") g.miss++;
    });
    const topics = Object.values(groups).sort((a, b) => b.miss - a.miss).slice(0, 8);
    body.innerHTML = `<div class="progress-box"><div class="spinner"></div><div><strong>Creating shortcut sheets for ${topics.length} topics…</strong><div class="muted small" id="trc"></div></div></div>`;
    try {
      const halves = [topics.slice(0, 4), topics.slice(4)].filter((h) => h.length);
      const res = await pool(halves, 1, (h) => aiCall("/api/tricks", { topics: h }, (w) => {
        const el = $("#trc", m.el);
        if (el) el.textContent = w ? `The free AI is busy; continuing in ${w}s…` : "";
      }));
      test.tricks = { at: Date.now(), sheets: res.flatMap((r) => r.sheets) };
      await saveTest();
      draw();
    } catch (err) {
      body.innerHTML = `<p class="banner error">${esc(err.message)}</p>`;
    }
  };
  $("#trPrint", m.el).onclick = () => {
    const w = window.open("", "_blank");
    w.document.write(`<html><head><title>Shortcut sheet — ${esc(test.title)}</title><link rel="stylesheet" href="${new URL("vendor/katex/katex.min.css", location.href)}"><link rel="stylesheet" href="${new URL("css/app.css", location.href)}"></head><body class="print-sheet"><h1>${esc(test.title)} — shortcut sheet</h1>${body.innerHTML}</body></html>`);
    w.document.close();
    setTimeout(() => w.print(), 600);
  };
  $("#trRegen", m.el).onclick = generate;
  if (test.tricks?.sheets?.length) draw();
  else generate();
}
