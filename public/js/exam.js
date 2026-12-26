// Exam mode: CBT-style screen with timer, sections, palette and autosave.
import { db, uid } from "./db.js";
import { $, $$, esc, rich, typeset, modal, fmtTime, round2 } from "./render.js";
import { showPage } from "./app.js";
import { icon } from "./icons.js";

let active = null; // { test, attempt, timer, ... } while an exam is on screen

/** Called on hashchange; returns false to cancel navigation. */
export function leaveExamGuard(e) {
  if (!active) return true;
  if (location.hash.startsWith(`#/exam/${active.test.id}`) || location.hash.startsWith("#/attempt/")) return true;
  if (active.leaving || confirm("Leave the exam? Your answers are saved and the timer pauses until you come back.")) {
    stop();
    return true;
  }
  history.replaceState(null, "", e.oldURL);
  return false;
}

function stop() {
  if (!active) return;
  clearInterval(active.timer);
  persist(true);
  document.removeEventListener("keydown", active.onKey);
  window.removeEventListener("beforeunload", active.onUnload);
  active = null;
}

function persist(now = false) {
  if (!active) return;
  const a = active.attempt;
  a.remainingMs = Math.max(0, active.endAt - Date.now());
  if (active.secEndAt) a.secRemainingMs = Math.max(0, active.secEndAt - Date.now());
  if (now || Date.now() - (active.lastSave || 0) > 4000) {
    active.lastSave = Date.now();
    db.put("attempts", a);
  }
}

export async function renderExam(view, testId) {
  stop();
  const test = await db.get("tests", testId);
  if (!test) throw new Error("Test not found.");
  const existing = (await db.byIndex("attempts", "testId", testId)).find((a) => !a.submittedAt);
  const sectional = test.sectional?.enabled && test.sections.length > 1;
  const attempt = existing || {
    id: uid(),
    testId,
    startedAt: Date.now(),
    responses: {},
    current: test.questions[0].id,
    remainingMs: test.durationMin * 60000,
    secIdx: 0,
    secRemainingMs: sectional ? (test.sectional.times[test.sections[0]] || 20) * 60000 : null,
    sectional,
    fontScale: 1,
  };
  if (!existing) await db.put("attempts", attempt);

  active = {
    test,
    attempt,
    endAt: Date.now() + attempt.remainingMs,
    secEndAt: attempt.sectional ? Date.now() + attempt.secRemainingMs : null,
    lastTick: Date.now(),
  };

  view.innerHTML = `
  <div class="exam" style="--fs:${attempt.fontScale || 1}">
    <header class="exam-head">
      <a class="icon-btn light" href="#/test/${test.id}" aria-label="Leave exam (your answers are saved)" title="Leave exam">${icon("close", 20)}</a>
      <div class="exam-title">${esc(test.title)}</div>
      <div class="exam-timers">
        ${attempt.sectional ? `<div class="timer-box"><span>Section</span><strong id="secTimer">--:--</strong></div>` : ""}
        <div class="timer-box main"><span class="hide-sm" style="display:contents">${icon("clock", 18)}</span><span>Time left</span><strong id="timer">--:--</strong></div>
      </div>
      <div class="exam-tools">
        <button class="pal-toggle" id="palToggle" aria-label="Show question palette">${icon("grid")}<span id="palCount"></span></button>
        <button class="icon-btn light hide-sm" id="fsDown" aria-label="Smaller text">A−</button>
        <button class="icon-btn light hide-sm" id="fsUp" aria-label="Larger text">A+</button>
        <button class="icon-btn light hide-sm" id="full" aria-label="Full screen">${icon("expand")}</button>
        <button class="icon-btn light hide-sm" id="help" aria-label="Keyboard shortcuts">${icon("help")}</button>
      </div>
    </header>
    <nav class="sec-tabs" id="secTabs" aria-label="Sections"></nav>
    <div class="exam-body">
      <main class="q-area" id="qArea"></main>
      <div class="sheet-scrim" id="scrim"></div>
      <aside class="palette" id="palette" aria-label="Question palette"></aside>
    </div>
    <footer class="exam-foot">
      <div class="row">
        <button class="btn mark" id="markNext">${icon("bookmark", 16)}<span class="lbl-long">Mark for review &amp; next</span><span class="lbl-short">Review</span></button>
        <button class="btn" id="clear">Clear response</button>
      </div>
      <div class="row">
        <button class="btn" id="prev" aria-label="Previous question">${icon("left")}<span class="lbl-long">Previous</span></button>
        <button class="btn primary" id="saveNext"><span class="lbl-long">Save &amp; next</span><span class="lbl-short">Save &amp; next</span>${icon("right")}</button>
      </div>
    </footer>
  </div>`;

  const sheet = (open) => $(".exam").classList.toggle("sheet-open", open);
  $("#palToggle").onclick = () => sheet(true);
  $("#scrim").onclick = () => sheet(false);
  $("#fsUp").onclick = () => setFont(0.1);
  $("#fsDown").onclick = () => setFont(-0.1);
  $("#full").onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  $("#help").onclick = () =>
    modal(`<h3>Keyboard shortcuts</h3><table class="md-table"><tr><td><b>A–D</b> or <b>1–4</b></td><td>Choose option</td></tr><tr><td><b>→</b> / <b>Enter</b></td><td>Save & Next</td></tr><tr><td><b>←</b></td><td>Previous</td></tr><tr><td><b>M</b></td><td>Mark for review & next</td></tr><tr><td><b>C</b></td><td>Clear response</td></tr></table>`);
  $("#saveNext").onclick = () => go(1);
  $("#prev").onclick = () => go(-1);
  $("#markNext").onclick = () => {
    resp(cur()).marked = !resp(cur()).marked;
    go(1, true);
  };
  $("#clear").onclick = () => {
    resp(cur()).answer = "";
    drawQuestion();
    drawPalette();
    persist(true);
  };

  active.onKey = (e) => {
    if (e.target.matches("input, textarea")) {
      if (e.key === "Enter") go(1);
      return;
    }
    if (document.querySelector(".modal-backdrop")) return;
    if (e.key === "Escape" && $(".exam.sheet-open")) return $(".exam").classList.remove("sheet-open");
    const q = cur();
    const k = e.key.toUpperCase();
    const map = { 1: "A", 2: "B", 3: "C", 4: "D", 5: "E" };
    const label = map[k] || k;
    if (q.type === "mcq" && q.options.some((o) => o.label === label) && /^[A-E1-5]$/.test(k)) {
      choose(label);
    } else if (e.key === "ArrowRight" || e.key === "Enter") go(1);
    else if (e.key === "ArrowLeft") go(-1);
    else if (k === "M") $("#markNext").click();
    else if (k === "C") $("#clear").click();
    else return;
    e.preventDefault();
  };
  document.addEventListener("keydown", active.onKey);
  active.onUnload = () => persist(true);
  window.addEventListener("beforeunload", active.onUnload);

  active.timer = setInterval(tick, 1000);
  drawAll();
  tick();
}

// ---------- state helpers ----------
const qs = () => active.test.questions;
const cur = () => qs().find((q) => q.id === active.attempt.current) || qs()[0];
const resp = (q) => (active.attempt.responses[q.id] ||= { answer: "", time: 0, visited: false, marked: false });
const currentSection = () => (active.attempt.sectional ? active.test.sections[active.attempt.secIdx] : null);
const allowed = (q) => !active.attempt.sectional || q.section === currentSection();

function status(q) {
  const r = active.attempt.responses[q.id];
  if (!r || !r.visited) return "nv";
  const answered = String(r.answer || "").trim() !== "";
  if (r.marked) return answered ? "am" : "mk";
  return answered ? "an" : "na";
}

function setFont(d) {
  const a = active.attempt;
  a.fontScale = Math.min(1.6, Math.max(0.8, (a.fontScale || 1) + d));
  $(".exam").style.setProperty("--fs", a.fontScale);
  persist(true);
}

function tick() {
  if (!active) return;
  const now = Date.now();
  const q = cur();
  resp(q).time += (now - active.lastTick) / 1000;
  active.lastTick = now;
  const left = (active.endAt - now) / 1000;
  const t = $("#timer");
  if (t) {
    t.textContent = fmtTime(left);
    t.parentElement.classList.toggle("low", left < 300);
  }
  if (active.secEndAt) {
    const sl = (active.secEndAt - now) / 1000;
    const st = $("#secTimer");
    if (st) {
      st.textContent = fmtTime(sl);
      st.parentElement.classList.toggle("low", sl < 120);
    }
    if (sl <= 0) return nextSection(true);
  }
  if (left <= 0) return submit(true);
  persist();
}

function nextSection(auto = false) {
  const a = active.attempt;
  if (a.secIdx >= active.test.sections.length - 1) return submit(auto);
  a.secIdx++;
  const s = currentSection();
  active.secEndAt = Date.now() + (active.test.sectional.times[s] || 20) * 60000;
  a.current = qs().find((q) => q.section === s).id;
  persist(true);
  drawAll();
  if (auto) modal(`<h3>Section time over</h3><p>Moving to <strong>${esc(s)}</strong>. You cannot return to the previous section.</p>`);
}

function go(delta, keepMark = false) {
  const list = qs().filter(allowed);
  const i = list.findIndex((q) => q.id === cur().id);
  const next = list[i + delta];
  if (next) select(next.id);
  else if (delta > 0) {
    if (active.attempt.sectional && active.attempt.secIdx < active.test.sections.length - 1) {
      $("#saveNext").animate([{ transform: "scale(1)" }, { transform: "scale(1.06)" }, { transform: "scale(1)" }], 300);
    }
    drawPalette();
  }
}

function select(id) {
  active.attempt.current = id;
  drawQuestion();
  drawPalette();
  persist(true);
}

function choose(label) {
  const r = resp(cur());
  if (r.answer && r.answer !== label) (r.changes ||= []).push(r.answer); // for the "changed answers" analysis
  r.answer = label;
  $$(".opt").forEach((el) => el.classList.toggle("chosen", el.dataset.label === label));
  $$(".opt input").forEach((el) => (el.checked = el.value === label));
  drawPalette();
  persist(true);
}

function closeSheet() {
  document.querySelector(".exam")?.classList.toggle("sheet-open", false);
}

// ---------- drawing ----------
function drawAll() {
  drawTabs();
  drawQuestion();
  drawPalette();
}

function drawTabs() {
  const a = active.attempt;
  $("#secTabs").innerHTML = active.test.sections
    .map((s, i) => {
      const locked = a.sectional && i !== a.secIdx;
      const on = a.sectional ? i === a.secIdx : cur().section === s;
      return `<button class="sec-tab ${on ? "on" : ""}" data-s="${esc(s)}" ${locked ? "disabled" : ""}>${esc(s)}${locked && i < a.secIdx ? " ✓" : ""}</button>`;
    })
    .join("");
  $$(".sec-tab").forEach((b) =>
    (b.onclick = () => {
      const q = qs().find((x) => x.section === b.dataset.s);
      if (q) select(q.id);
    })
  );
}

function drawQuestion() {
  const q = cur();
  const r = resp(q);
  r.visited = true;
  const m = active.test.marking;
  const num = qs().filter(allowed).findIndex((x) => x.id === q.id) + 1;
  const area = $("#qArea");
  area.innerHTML = `
    <div class="q-head">
      <strong>Question ${active.attempt.sectional ? num : q.idx}</strong>
      <span class="row wrap">
        <span class="mark-info">+${round2(m.correct)}</span><span class="mark-info neg">−${round2(m.wrong)}</span>
        <span class="muted hide-sm">${q.type === "numeric" ? "Numerical answer" : "Single choice"}</span>
        <button class="link" id="viewPage">${q.has_figure ? `${icon("image", 16)} View figure` : "View original page"}</button>
      </span>
    </div>
    <div class="q-content ${q.passage ? "split" : ""}">
      ${q.passage ? `<div class="passage-pane">${rich(q.passage)}</div>` : ""}
      <div class="question-pane">
        ${q.has_figure ? `<div class="banner info small">${icon("image")}<span>This question has a figure. Tap “View figure” to see it in the original paper.</span></div>` : ""}
        <div class="q-text big-text">${rich(q.text)}</div>
        ${q.type === "mcq"
          ? `<div class="opts">${q.options
              .map((o) => `<label class="opt ${r.answer === o.label ? "chosen" : ""}" data-label="${esc(o.label)}"><input type="radio" name="opt" value="${esc(o.label)}" ${r.answer === o.label ? "checked" : ""}><span class="opt-l">${esc(o.label)}</span><span class="opt-t">${rich(o.text)}</span></label>`)
              .join("")}</div>`
          : `<div class="numeric"><label>Your answer<input type="text" inputmode="decimal" id="numAns" value="${esc(r.answer)}" placeholder="Type a number"></label></div>`}
        <button class="link clear-inline" id="clearInline">Clear response</button>
        <p class="kbd-hint">Keys: A–D choose · → next · ← previous · M mark for review · C clear</p>
      </div>
    </div>`;
  typeset(area);
  $$(".opt", area).forEach((el) => (el.onclick = (e) => (e.preventDefault(), choose(el.dataset.label))));
  const num$ = $("#numAns", area);
  if (num$) {
    num$.oninput = () => {
      r.answer = num$.value.trim();
      drawPalette();
      persist();
    };
    if (matchMedia("(pointer: fine)").matches) num$.focus();
  }
  $("#clearInline", area).onclick = () => $("#clear").click();
  $("#viewPage").onclick = () => showPage(active.test, q.page || 1);
  area.scrollTop = 0;
  drawTabs();
}

function drawPalette() {
  const a = active.attempt;
  const list = qs().filter(allowed);
  const counts = { an: 0, na: 0, nv: 0, mk: 0, am: 0 };
  list.forEach((q) => counts[status(q)]++);
  const c = cur();
  const groups = a.sectional ? [[currentSection(), list]] : active.test.sections.map((s) => [s, qs().filter((q) => q.section === s)]);
  const answered = counts.an + counts.am;
  const pc = $("#palCount");
  if (pc) pc.textContent = `${answered} / ${list.length}`;
  $("#palette").innerHTML = `
    <div class="sheet-head"><h2>${esc(a.sectional ? currentSection() : "All questions")} · ${list.length}</h2><button class="icon-btn" id="sheetClose" aria-label="Close palette">${icon("close", 20)}</button></div>
    <div class="legend">
      <span><i class="st an">${counts.an}</i>Answered</span>
      <span><i class="st na">${counts.na}</i>Not answered</span>
      <span><i class="st nv">${counts.nv}</i>Not visited</span>
      <span><i class="st mk">${counts.mk}</i>Marked for review</span>
      <span class="wide"><i class="st am">${counts.am}</i>Answered &amp; marked (counts)</span>
    </div>
    <div class="pal-scroll">
    ${groups
      .map(
        ([s, items]) => `<div class="pal-sec">${esc(s)}</div><div class="pal-grid">${items
          .map((q) => { const n = a.sectional ? list.indexOf(q) + 1 : q.idx; return `<button class="st ${status(q)} ${q.id === c.id ? "cur" : ""}" data-id="${q.id}" aria-label="Question ${n}${q.id === c.id ? " (current)" : ""}">${n}</button>`; })
          .join("")}</div>`
      )
      .join("")}
    </div>
    ${a.sectional && a.secIdx < active.test.sections.length - 1 ? `<button class="btn" id="nextSec">Submit section &amp; continue ${icon("right")}</button>` : ""}
    <button class="btn submit" id="submit">Submit test</button>`;
  $$("#palette [data-id]").forEach((b) => (b.onclick = () => { select(b.dataset.id); closeSheet(); }));
  $("#sheetClose").onclick = closeSheet;
  $("#submit").onclick = () => submit(false);
  if ($("#nextSec"))
    $("#nextSec").onclick = () => {
      const m = modal(`<h3>Submit this section?</h3><p>You won't be able to come back to <strong>${esc(currentSection())}</strong>.</p><div class="row end"><button class="btn ghost" data-a="no">Cancel</button><button class="btn primary" data-a="yes">Continue</button></div>`);
      $('[data-a="no"]', m.el).onclick = m.close;
      $('[data-a="yes"]', m.el).onclick = () => (m.close(), nextSection(false));
    };
}

function submit(auto) {
  const finish = async () => {
    closeSheet();
    const a = active.attempt;
    const testId = active.test.id;
    a.submittedAt = Date.now();
    a.remainingMs = Math.max(0, active.endAt - Date.now());
    a.timeTaken = Math.round(Object.values(a.responses).reduce((s, r) => s + (r.time || 0), 0));
    active.leaving = true;
    clearInterval(active.timer);
    await db.put("attempts", a);
    stop();
    document.fullscreenElement && document.exitFullscreen();
    location.hash = `#/attempt/${a.id}`;
    void testId;
  };
  if (auto) {
    clearInterval(active.timer);
    return finish();
  }
  const rows = active.test.sections
    .map((s) => {
      const items = qs().filter((q) => q.section === s);
      const c = { an: 0, na: 0, nv: 0, mk: 0, am: 0 };
      items.forEach((q) => c[status(q)]++);
      return `<tr><td>${esc(s)}</td><td>${items.length}</td><td>${c.an + c.am}</td><td>${c.na}</td><td>${c.mk + c.am}</td><td>${c.nv}</td></tr>`;
    })
    .join("");
  const m = modal(
    `<h3>Submit the test?</h3>
     <div class="table-wrap"><table class="md-table full" style="min-width:520px"><thead><tr><th scope="col">Section</th><th scope="col">Questions</th><th scope="col">Answered</th><th scope="col">Not answered</th><th scope="col">Marked</th><th scope="col">Not visited</th></tr></thead><tbody>${rows}</tbody></table></div>
     <p class="muted small">Time left: ${fmtTime((active.endAt - Date.now()) / 1000)}</p>
     <div class="row end"><button class="btn" data-a="no">Back to test</button><button class="btn submit" data-a="yes">Submit test</button></div>`,
    { wide: true }
  );
  $('[data-a="no"]', m.el).onclick = m.close;
  $('[data-a="yes"]', m.el).onclick = () => (m.close(), finish());
}
