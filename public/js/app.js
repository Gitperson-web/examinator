import { db, uid, deleteTest } from "./db.js";
import { aiCall, pool, aiAvailable } from "./api.js";
import { PRESETS, presetById, guessPreset } from "./presets.js";
import { loadPdf, renderPage, extractPageTexts, pageToDataUrl, imageFileToDataUrl, chunkPages, textIsReadable } from "./pdf.js";
import { parseQuestionsFromText, parseAnswerKeyText, subjectTypeFor } from "./localparser.js";
import { $, $$, esc, rich, typeset, toast, modal, confirmBox, fmtTime, round2, scoreAttempt } from "./render.js";
import { renderExam, leaveExamGuard } from "./exam.js";
import { renderResults } from "./results.js";
import { addQuestions, findGaps } from "./merge.js";
import { icon } from "./icons.js";
import { getTheme, setTheme, isDark } from "./theme.js";

const view = $("#view");
export const aiReady = aiAvailable;

// ---------- Router ----------
const routes = [
  [/^#?\/?$/, renderDashboard],
  [/^#\/upload$/, renderUpload],
  [/^#\/test\/([\w-]+)$/, (id) => renderSetup(id)],
  [/^#\/exam\/([\w-]+)$/, (id) => renderExam(view, id)],
  [/^#\/attempt\/([\w-]+)$/, (id) => renderResults(view, id)],
  [/^#\/settings$/, renderSettings],
];

async function route() {
  const h = location.hash || "#/";
  $$(".modal-backdrop").forEach((m) => m.remove());
  document.body.classList.toggle("exam-mode", h.startsWith("#/exam/"));
  const navKey = h.startsWith("#/upload") ? "#/upload" : h.startsWith("#/settings") ? "#/settings" : "#/";
  $$(".nav a, .tabbar a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === navKey));
  for (const [re, fn] of routes) {
    const m = h.match(re);
    if (m) {
      view.innerHTML = `<div class="loading">Loading…</div>`;
      try {
        await fn(...m.slice(1));
      } catch (err) {
        console.error(err);
        view.innerHTML = `<div class="card error-card"><h2>Something went wrong</h2><p>${esc(err.message)}</p><a class="btn" href="#/">Back to dashboard</a></div>`;
      }
      window.scrollTo(0, 0);
      return;
    }
  }
  location.hash = "#/";
}

$("#themeBtn").onclick = () => setTheme(isDark() ? "light" : "dark");

window.addEventListener("hashchange", (e) => {
  if (leaveExamGuard(e)) route();
});

// ---------- Dashboard ----------
async function renderDashboard() {
  const tests = (await db.all("tests")).sort((a, b) => b.createdAt - a.createdAt);
  const attempts = (await db.all("attempts")).filter((a) => a.submittedAt).sort((a, b) => b.submittedAt - a.submittedAt);
  const byTest = Object.fromEntries(tests.map((t) => [t.id, t]));
  const scored = attempts.filter((a) => byTest[a.testId]).map((a) => ({ a, t: byTest[a.testId], s: scoreAttempt(byTest[a.testId], a) }));
  const isMarked = (s) => s.total.correct + s.total.wrong > 0 || !s.total.nokey;
  const graded = scored.filter((r) => isMarked(r.s)); // attempts with no answer key yet don't count as 0%
  const avgAcc = graded.length ? graded.reduce((x, r) => x + r.s.total.accuracy, 0) / graded.length : 0;
  const inProgress = (await db.all("attempts")).filter((a) => !a.submittedAt && byTest[a.testId]);

  const pill = (s) => (s.total.score / s.total.max >= 0.6 ? "good" : s.total.score / s.total.max >= 0.35 ? "mid" : "low");
  view.innerHTML = `
  <section class="hero">
    <div>
      <h1>Your test series</h1>
      <p>Upload any exam paper PDF and practise it like the real computer-based test — timer, question palette, negative marking, and AI explanations with shortcut tricks.</p>
    </div>
    <a class="btn light big" href="#/upload">${icon("plus")} Upload exam PDF</a>
  </section>
  ${!aiReady() ? `<div class="banner warn">${icon("alert")}<span>The AI is not connected right now. You can still use the basic offline reader and add answer keys as text.</span></div>` : ""}
  <section class="stats" aria-label="Summary">
    <div class="stat"><span class="stat-n">${tests.length}</span><span class="stat-l">Tests in series</span></div>
    <div class="stat"><span class="stat-n">${scored.length}</span><span class="stat-l">Tests taken</span></div>
    <div class="stat"><span class="stat-n ${scored.length ? "ok" : ""}">${Math.round(avgAcc)}%</span><span class="stat-l">Average accuracy</span></div>
    <div class="stat"><span class="stat-n">${tests.reduce((n, t) => n + t.questions.length, 0)}</span><span class="stat-l">Questions in bank</span></div>
  </section>
  ${inProgress.length ? `<section class="section-gap"><h2>Continue where you left off</h2>${inProgress
    .map((a) => `<a class="resume" href="#/exam/${a.testId}"><span class="dot">${icon("play", 14)}</span><span><strong>${esc(byTest[a.testId].title)}</strong><span class="muted small">Started ${new Date(a.startedAt).toLocaleString()} · ${fmtTime((a.remainingMs || 0) / 1000)} left</span></span>${icon("right")}</a>`)
    .join("")}</section>` : ""}
  <section class="section-gap">
    <h2>Tests</h2>
    ${tests.length ? `<div class="grid">${tests.map((t) => testCard(t, scored.filter((r) => r.t.id === t.id), inProgress.some((a) => a.testId === t.id))).join("")}</div>`
      : `<div class="empty"><div class="empty-icon">${icon("file", 28)}</div><h3>No tests yet</h3><p class="muted">Upload a question paper PDF to create your first mock test.</p><a class="btn primary big" href="#/upload">${icon("upload")} Upload exam PDF</a></div>`}
  </section>
  ${scored.length ? `<section><h2>Recent results</h2><div class="list">${scored.slice(0, 8).map(({ a, t, s }) => `
      <a class="list-item" href="#/attempt/${a.id}">
        <span><strong>${esc(t.title)}</strong><br><span class="muted small">${new Date(a.submittedAt).toLocaleString()}${isMarked(s) ? ` · ${Math.round(s.total.accuracy)}% accuracy` : ""}</span></span>
        ${isMarked(s) ? `<span class="score-pill ${pill(s)}">${round2(s.total.score)} / ${round2(s.total.max)}</span>` : `<span class="score-pill mid">Not marked</span>`}
      </a>`).join("")}</div></section>` : ""}`;

  $$("[data-del]").forEach((b) =>
    (b.onclick = async (e) => {
      e.preventDefault();
      if (await confirmBox("Delete this test and all its attempts?", "Delete")) {
        await deleteTest(b.dataset.del);
        renderDashboard();
      }
    })
  );
}

function testCard(t, results, inProgress) {
  const keyCount = t.questions.filter((q) => q.answer).length;
  const full = keyCount === t.questions.length;
  const best = results.length ? Math.max(...results.map((r) => r.s.total.score)) : null;
  const max = t.questions.length * t.marking.correct;
  return `<article class="card test-card">
    <div class="test-card-top">
      <span class="chip">${esc(presetById(t.preset).name)}</span>
      <button class="icon-btn" data-del="${t.id}" aria-label="Delete ${esc(t.title)}" title="Delete test">${icon("trash")}</button>
    </div>
    <h3>${esc(t.title)}</h3>
    <p class="muted small">${t.questions.length} questions · ${t.durationMin} min · +${round2(t.marking.correct)} / −${round2(t.marking.wrong)}</p>
    <div class="key-bar ${full ? "" : "part"}"><div style="width:${t.questions.length ? (keyCount / t.questions.length) * 100 : 0}%"></div></div>
    <p class="small ${full ? "ok" : "warn-text"}" style="font-weight:600">${full ? "Answer key complete" : `Answer key ${keyCount} / ${t.questions.length} · add the rest`}</p>
    <p class="small muted">${inProgress ? "In progress" : results.length ? `${results.length} attempt${results.length > 1 ? "s" : ""} · best ${round2(best)} / ${round2(max)}` : "Not attempted yet"}</p>
    <div class="btns">
      <a class="btn primary" href="#/exam/${t.id}">${inProgress ? "Resume" : "Start test"}</a>
      <a class="btn" href="#/test/${t.id}">${full ? "Open" : "Add key"}</a>
    </div>
  </article>`;
}

// ---------- Upload ----------
async function renderUpload() {
  const ai = aiReady();
  view.innerHTML = `
  <div class="narrow">
  <div class="page-head"><div>
    <h1>Upload an exam paper</h1>
    <p class="muted">Any exam, any layout. The AI reads questions, options, passages, maths and figures, and finds the answer key if it's in the paper.</p>
  </div></div>
  <div class="card">
    <label class="drop" id="drop">
      <input type="file" id="pdfFile" accept="application/pdf" class="hidden">
      <span class="drop-icon">${icon("file", 26)}</span>
      <span id="dropText"><strong>Drop the question paper PDF here</strong><br><span class="muted small">or tap to choose a file</span></span>
    </label>

    <div class="form-grid">
      <label>Exam format
        <select id="preset">
          <option value="auto">Auto-detect from the paper</option>
          ${PRESETS.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}
        </select>
        <span class="hint">Sets duration, marking and sections. You can change it later.</span>
      </label>
      <label>Reader
        <select id="parser">
          <option value="ai" ${ai ? "selected" : ""} ${ai ? "" : "disabled"}>AI reader — any layout, maths, tables, scans</option>
          <option value="local" ${ai ? "" : "selected"}>Basic offline reader — simple text PDFs</option>
        </select>
        <span class="hint">The offline reader works without internet.</span>
      </label>
    </div>

    <fieldset>
      <legend>Answer key</legend>
      <div class="choice-grid">
        <label class="choice"><span><input type="radio" name="key" value="inpdf" checked> In this PDF</span><span class="hint">Or not sure — the AI looks for it</span></label>
        <label class="choice"><span><input type="radio" name="key" value="file"> Separate file</span><span class="hint">A PDF or a photo of the key</span></label>
        <label class="choice"><span><input type="radio" name="key" value="text"> Paste text</span><span class="hint">Any format, e.g. 1-B 2-C</span></label>
        <label class="choice"><span><input type="radio" name="key" value="later"> Add later</span><span class="hint">Or let the AI solve it</span></label>
      </div>
      <div id="keyFileBox" class="sub-box hidden"><label>Answer key file (PDF or photo)<input type="file" id="keyFile" accept="application/pdf,image/*"></label></div>
      <div id="keyTextBox" class="sub-box hidden"><label>Paste the key<textarea id="keyText" rows="4" placeholder="1-B  2-C  3-A  4-D … or 1. (b) 2. (a) …"></textarea></label></div>
    </fieldset>

    ${!ai ? `<div class="banner warn">${icon("alert")}<span>The AI is not connected right now, so only the basic offline reader is available.</span></div>` : ""}
    <div class="form-foot"><span class="muted small">Long papers are read in parts; a 100-question paper can take a few minutes on the free AI.</span><button class="btn primary big" id="go" disabled>Create test</button></div>
    <div id="progress" class="progress-box hidden" role="status" aria-live="polite"></div>
  </div>
  </div>`;

  let file = null;
  const input = $("#pdfFile");
  const drop = $("#drop");
  const setFile = (f) => {
    if (!f || f.type !== "application/pdf") return toast("Please choose a PDF file.", "error");
    file = f;
    $("#dropText").innerHTML = `<strong>${esc(f.name)}</strong><br><span class="muted small">${(f.size / 1024 / 1024).toFixed(2)} MB — tap to change</span>`;
    $("#go").disabled = false;
  };
  input.onchange = () => setFile(input.files[0]);
  drop.ondragover = (e) => (e.preventDefault(), drop.classList.add("over"));
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    setFile(e.dataTransfer.files[0]);
  };
  $$('input[name="key"]').forEach((r) =>
    (r.onchange = () => {
      const v = $('input[name="key"]:checked').value;
      $("#keyFileBox").classList.toggle("hidden", v !== "file");
      $("#keyTextBox").classList.toggle("hidden", v !== "text");
    })
  );

  $("#go").onclick = async () => {
    const parser = $("#parser").value;
    if (parser === "ai" && !aiReady()) return toast("The AI is not connected right now. Use the basic offline reader.", "error");
    const keyMode = $('input[name="key"]:checked').value;
    const keyFile = $("#keyFile").files[0];
    const keyText = $("#keyText").value.trim();
    if (keyMode === "file" && !keyFile) return toast("Choose the answer key file.", "error");
    if (keyMode === "text" && !keyText) return toast("Paste the answer key text.", "error");
    $("#go").disabled = true;
    const prog = $("#progress");
    prog.classList.remove("hidden");
    const log = (html) => (prog.innerHTML = html);
    try {
      const test = await createTestFromPdf(file, { parser, presetChoice: $("#preset").value, log });
      if (keyMode === "file") {
        log(progressHtml("Reading the answer key…", 0));
        await applyAnswerKeyFile(test, keyFile, (c) => log(progressHtml("Reading the answer key…", c)));
      } else if (keyMode === "text") {
        log(progressHtml("Reading the answer key…", 0));
        await applyAnswerKeyText(test, keyText, (c) => log(progressHtml("Reading the answer key…", c)));
      }
      await db.put("tests", test);
      toast(`Created test with ${test.questions.length} questions.`, "success");
      location.hash = `#/test/${test.id}`;
    } catch (err) {
      console.error(err);
      log(`<div class="banner error" style="margin:0;flex:1">${icon("alert")}<span>${esc(err.message)}</span></div>`);
      $("#go").disabled = false;
    }
  };
}

/** wait = seconds left while waiting out the free AI's per-minute limit. */
function progressHtml(label, wait, extra = "") {
  return `<div class="spinner" aria-hidden="true"></div><div><strong>${esc(label)}</strong>${wait ? `<div class="muted small">The free AI is busy; continuing in ${wait}s…</div>` : ""}${extra}</div>`;
}

async function createTestFromPdf(file, { parser, presetChoice, log }) {
  const buf = await file.arrayBuffer();
  log(progressHtml("Opening PDF…", 0));
  const doc = await loadPdf(buf);
  const totalPages = doc.numPages;
  let questions = [];
  let meta = {};
  let keyText = "";
  let keyImages = [];

  if (parser === "ai") {
    log(progressHtml("Reading text from the PDF…", 0));
    const pages = await extractPageTexts(doc);
    const textChars = pages.flat().join("").replace(/\s/g, "").length;
    // Scanned pages, or text in old fonts that reads as symbols: let the AI read the page images instead.
    const scanned = textChars < totalPages * 80 || !textIsReadable(pages);
    const examHint = presetChoice !== "auto" ? presetById(presetChoice).name : "";
    const jobs = scanned
      ? // 3 pages per request, plus a look at the next page so a question that runs onto it is read whole.
        Array.from({ length: Math.ceil(totalPages / 3) }, (_, i) => ({ pages: [i * 3 + 1, i * 3 + 2, i * 3 + 3].filter((p) => p <= totalPages), next: i * 3 + 4 <= totalPages ? i * 3 + 4 : 0 }))
      : chunkPages(pages).map((c, i, all) => ({ ...c, label: `part ${i + 1} of ${all.length} (pages ${c.from}-${c.to})` }));
    if (scanned && totalPages > 80) throw new Error("This paper has to be read as page images, and it has more than 80 pages. Split it into smaller PDFs.");
    const waits = new Array(jobs.length).fill(0);
    let done = 0;
    const update = () =>
      log(progressHtml(`AI is reading the paper… ${done}/${jobs.length} parts done`, Math.max(...waits),
        `<div class="key-bar"><div style="width:${(done / jobs.length) * 100}%"></div></div>`));
    update();
    const results = await pool(jobs, 3, async (job, i) => {
      const onWait = (w) => ((waits[i] = w), update());
      const r = scanned
        ? await aiCall("/api/extractImage", { images: await Promise.all([...job.pages, ...(job.next ? [job.next] : [])].map((p) => pageToDataUrl(doc, p, 1300))), pages: job.pages, next: job.next, totalPages, examHint }, onWait)
        : await aiCall("/api/extract", { text: job.text, partLabel: job.label, totalPages, examHint }, onWait);
      done++;
      update();
      return r;
    });
    meta = results.find((r) => r.exam_name) || results.find((r) => r.exam_title) || results[0];
    meta.answer_key_in_document = results.some((r) => r.answer_key_in_document);
    // Parts overlap, so the same question can come back twice: keep the fuller copy.
    for (const r of results) addQuestions(questions, r.questions || []);
    // The AI can overlook questions: where numbers (or whole pages) are skipped, read those pages again.
    const gaps = findGaps(questions, scanned).slice(0, 5);
    if (gaps.length) {
      let checked = 0;
      let wait = 0;
      const show = () => log(progressHtml(`Checking for missed questions… ${checked}/${gaps.length}`, wait));
      show();
      const found = await pool(gaps, 2, async ({ from, to }) => {
        const onWait = (w) => ((wait = w), show());
        const list = Array.from({ length: Math.min(4, to - from + 1) }, (_, k) => from + k);
        try {
          const r = scanned
            ? await aiCall("/api/extractImage", { images: await Promise.all(list.map((p) => pageToDataUrl(doc, p, 1300))), pages: list, next: 0, totalPages, examHint }, onWait)
            : await aiCall("/api/extract", { text: list.map((p) => `--- Page ${p} ---\n${pages[p - 1].join("\n")}`).join("\n"), partLabel: `pages ${from}-${to}`, totalPages, examHint }, onWait);
          return r.questions || [];
        } catch (err) {
          console.warn("Could not re-read pages", from, to, err);
          return [];
        } finally {
          checked++;
          show();
        }
      });
      // Last gap first, so the earlier positions stay right.
      for (let g = gaps.length - 1; g >= 0; g--) addQuestions(questions, found[g], gaps[g].after);
    }
    // Papers that restart numbering in each section (1-25, 1-25 …): parts read separately can name the
    // same section differently, so give each numbering run the name most of its questions got.
    const runs = [];
    questions.forEach((q, i) => (i === 0 || Number(q.number) <= Number(questions[i - 1].number) ? runs.push([q]) : runs[runs.length - 1].push(q)));
    if (runs.length > 1 && runs.every((r) => r.length >= 3))
      runs.forEach((run, k) => {
        const count = {};
        run.forEach((q) => q.section && !/^general$/i.test(q.section) && (count[q.section] = (count[q.section] || 0) + 1));
        const name = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] || `Section ${k + 1}`;
        run.forEach((q) => (q.section = name));
      });
    // One numbering run: parts can call the same general-knowledge section by different names.
    if (runs.length === 1) {
      const isGk = (n) => /^(gk|gs|general (studies|awareness|knowledge))$/i.test(String(n || "").trim());
      const count = {};
      questions.forEach((q) => isGk(q.section) && (count[q.section] = (count[q.section] || 0) + 1));
      const name = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
      const general = questions.filter((q) => /^general$/i.test(String(q.section || "").trim()));
      const mostlyGk = general.filter((q) => !["math", "reasoning", "english"].includes(q.subject_type)).length > general.length / 2;
      if (name) questions.forEach((q) => (isGk(q.section) || (mostlyGk && general.includes(q))) && (q.section = name));
    }
    // Parts are read separately, so an answer key printed at the end can't reach the questions above it.
    if (!scanned && questions.some((q) => !q.answer)) keyText = findKeyText(pages, meta.answer_key_in_document);
    // Photo-read papers: the key is usually on the last pages, which hold no questions.
    if (scanned && questions.some((q) => !q.answer) && meta.answer_key_in_document) {
      const keyPages = [];
      for (let i = jobs.length - 1; i >= 0 && keyPages.length < 3; i--) {
        if ((results[i].questions || []).length && keyPages.length) break;
        if (!(results[i].questions || []).length || results[i].answer_key_in_document) keyPages.unshift(...jobs[i].pages);
      }
      for (const pg of keyPages.length ? keyPages.slice(-4) : [totalPages]) keyImages.push(await pageToDataUrl(doc, pg, 1400));
    }
    // Answers listed in a key at the end of the paper may come back as separate entries with no options; fold them in.
    if (!scanned) {
      const real = questions.filter((q) => q.type === "numeric" || q.options?.length);
      if (real.length) questions = real;
    }
  } else {
    log(progressHtml("Reading text from the PDF…", 0));
    const pages = await extractPageTexts(doc);
    questions = parseQuestionsFromText(pages);
    const head = (pages[0] || []).slice(0, 3);
    meta = { exam_title: (head[0] || "").slice(0, 120), exam_name: head.join(" ") };
    if (!questions.length) throw new Error("The basic reader could not find questions in this PDF (it may be scanned or have a complex layout). Use the AI reader instead.");
  }
  if (!questions.length) throw new Error("No questions were found in this PDF.");

  const presetId = presetChoice !== "auto" ? presetChoice : guessPreset(meta.exam_name || meta.exam_title || file.name);
  const preset = presetById(presetId);
  const sections = [...new Set(questions.map((q) => q.section || "General"))];
  const test = {
    id: uid(),
    createdAt: Date.now(),
    title: meta.exam_title || file.name.replace(/\.pdf$/i, ""),
    examName: meta.exam_name || "",
    fileName: file.name,
    preset: presetId,
    durationMin: meta.duration_minutes || (presetId === "custom" ? Math.max(10, Math.round(questions.length * 0.9)) : preset.duration),
    marking: {
      correct: meta.marks_correct || preset.correct,
      wrong: meta.marks_correct ? meta.marks_wrong || 0 : preset.wrong,
    },
    sections,
    sectional: buildSectional(preset, sections),
    keySource: questions.some((q) => q.answer) ? "pdf" : null,
    pdfId: uid(),
    questions: questions.map(fixScripts).map(abcdLabels).map((q, i) => ({
      ...q,
      id: `q${i + 1}`,
      idx: i + 1,
      section: q.section || "General",
      subject_type: q.subject_type || subjectTypeFor(q.section),
      keyFrom: q.answer ? "pdf" : "",
    })),
  };
  if (keyText || keyImages.length) {
    log(progressHtml("Reading the answer key in the paper…", 0));
    try {
      const onWait = (w) => log(progressHtml("Reading the answer key in the paper…", w));
      if (keyText) await applyAnswerKeyText(test, keyText, onWait, "pdf");
      else await applyAnswerKeyImages(test, keyImages, onWait, "pdf");
    } catch (err) {
      console.warn("Answer key in the paper could not be read:", err);
    }
  }
  await db.put("pdfs", { id: test.pdfId, blob: new Blob([buf], { type: "application/pdf" }) });
  return test;
}

/** Text of the answer-key section of a paper: after an "Answer key" heading, else the last pages if the AI saw a key. */
function findKeyText(pages, aiSawKey) {
  const lines = pages.flatMap((pl) => pl);
  let at = -1;
  lines.forEach((l, i) => {
    if (/^\s*(answer\s*key|answers|key\s*answers?|उत्तर\s*(सूची|तालिका|पत्रिका)|उत्तरे)\b/i.test(l)) at = i;
  });
  if (at >= 0) return lines.slice(at).join("\n").slice(0, 12000);
  return aiSawKey ? pages.slice(-2).map((pl) => pl.join("\n")).join("\n").slice(0, 8000) : "";
}

function buildSectional(preset, sections) {
  const times = {};
  const per = preset.sectional ? null : 0;
  sections.forEach((s) => {
    const match = preset.sectional && Object.entries(preset.sectional).find(([k]) => k.toLowerCase().split(/\s+/)[0] === s.toLowerCase().split(/\s+/)[0]);
    times[s] = match ? match[1] : per || Math.round(preset.duration / sections.length);
  });
  return { enabled: Boolean(preset.sectional) && sections.length > 1, times };
}

// ---------- Answer key helpers ----------
/** The AI sometimes types a look-alike letter from another script inside a Marathi/Hindi word
 *  (Bengali, Oriya or Tamil vowel signs, Arabic alif): turn those back into Devanagari. */
function fixScripts(q) {
  const fix = (t) =>
    String(t ?? "")
      .replace(/([\u0900-\u097F])([\u0980-\u0D7F]+)/g, (_, a, b) => a + [...b].map((c) => String.fromCharCode(0x0900 + (c.charCodeAt(0) & 0x7f))).join(""))
      .replace(/([\u0900-\u097F])\u0627/g, "$1\u093E")
      .replace(/([\u0900-\u097F])\u06D4/g, "$1.");
  return { ...q, text: fix(q.text), passage: fix(q.passage), options: (q.options || []).map((o) => ({ ...o, text: fix(o.text) })) };
}

/** Options always show as A, B, C, D… (papers print 1-4, a-d or (i)-(iv)); the answer follows its option. */
function abcdLabels(q) {
  if (!q.options?.length) return q;
  const clean = (x) => String(x ?? "").trim().replace(/^\(|\)$/g, "").replace(/[.)]$/, "").toUpperCase();
  const map = new Map();
  const options = q.options.map((o, i) => ({ ...o, label: String.fromCharCode(65 + i) }));
  options.forEach((o, i) => map.set(String(i + 1), o.label)); // "Ans: 3" means the third option
  q.options.forEach((o, i) => map.set(clean(o.label), options[i].label)); // printed labels win
  const answer = String(q.answer || "")
    .split(/\s*,\s*/)
    .filter(Boolean)
    .map((a) => map.get(clean(a)) || (/^[a-z]$/i.test(clean(a)) ? clean(a) : a.trim()))
    .join(",");
  return { ...q, options, answer };
}

const brief = (q) => ({ idx: q.idx, number: q.number, section: q.section, type: q.type, options: q.options, text: q.text });

function applyAiAnswers(test, answers, source) {
  let n = 0;
  for (const a of answers) {
    const q = test.questions.find((x) => x.idx === a.index);
    if (!q || !a.answer) continue;
    q.answer = a.answer.trim();
    if (a.solution && !q.solution) q.solution = a.solution;
    q.keyFrom = source;
    n++;
  }
  if (n) test.keySource = source;
  return n;
}

export async function applyAnswerKeyFile(test, file, onProgress) {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (isPdf) {
    const doc = await loadPdf(await file.arrayBuffer());
    const text = (await extractPageTexts(doc)).map((p) => p.join("\n")).join("\n").trim();
    if (text.replace(/\s/g, "").length > 40) return applyAnswerKeyText(test, text, onProgress, "uploaded");
    if (!aiReady()) throw new Error("This answer key is a scanned PDF, which needs the AI. Paste the key as text instead.");
    const images = [];
    for (let p = 1; p <= Math.min(doc.numPages, 4); p++) images.push(await pageToDataUrl(doc, p, 1200));
    return applyAnswerKeyImages(test, images, onProgress);
  }
  if (!aiReady()) throw new Error("Reading a photo of the answer key needs the AI. Paste the key as text instead.");
  return applyAnswerKeyImages(test, [await imageFileToDataUrl(file)], onProgress);
}

async function applyAnswerKeyImages(test, images, onProgress, source = "uploaded") {
  const res = await aiCall("/api/answer-key", { images, questions: test.questions.map(brief) }, onProgress);
  const n = applyAiAnswers(test, res.answers, source);
  toast(`Answer key applied to ${n} questions.${res.notes ? " " + res.notes : ""}`, n ? "success" : "error", 6000);
  return n;
}

export async function applyAnswerKeyText(test, text, onProgress, source = "manual") {
  // Try the offline parser first; use the AI when it can't map everything cleanly.
  const map = parseAnswerKeyText(text);
  const nums = test.questions.map((q) => q.number);
  const unique = new Set(nums).size === nums.length;
  const keys = Object.keys(map).map(Number);
  const simple = keys.length >= test.questions.length * 0.9 && (unique || keys.length === test.questions.length);
  if (simple || !aiReady()) {
    let n = 0;
    test.questions.forEach((q) => {
      const a = unique ? map[q.number] : map[q.idx];
      if (a) {
        q.answer = a;
        q.keyFrom = source;
        n++;
      }
    });
    if (n) test.keySource = source;
    toast(`Answer key applied to ${n} questions.`, n ? "success" : "error");
    return n;
  }
  const res = await aiCall("/api/answer-key", { text: text.slice(0, 12000), questions: test.questions.map(brief) }, onProgress);
  const n = applyAiAnswers(test, res.answers, source);
  toast(`Answer key applied to ${n} questions.${res.notes ? " " + res.notes : ""}`, n ? "success" : "error", 6000);
  return n;
}

/** Solve questions with the AI. onBatch runs after each batch, so finished work can be saved even if a later one fails. */
export async function solveWithAi(test, onProgress, onlyMissing = true, { onWait, onBatch } = {}) {
  const todo = test.questions.filter((q) => !onlyMissing || !q.answer);
  const batches = [];
  for (let i = 0; i < todo.length; i += 10) batches.push(todo.slice(i, i + 10));
  let done = 0;
  let failed = null;
  await pool(batches, 2, async (b) => {
    if (failed) return;
    try {
      const res = await aiCall("/api/solve", { questions: b.map((q) => ({ ...brief(q), subject_type: q.subject_type, topic: q.topic, passage: q.passage, has_figure: q.has_figure })) }, onWait);
      for (const a of res.answers) {
        const q = b.find((x) => x.idx === a.index);
        const answer = String(a.answer || "").trim().replace(/^\(|[).]+$/g, "");
        // For options, only accept a label the question really has.
        const ok = q?.options?.length ? q.options.some((o) => o.label === answer.toUpperCase()) : /\d/.test(answer);
        if (!q || !ok) continue;
        q.answer = q.options?.length ? answer.toUpperCase() : answer;
        q.keyFrom = "ai";
        q.aiConfidence = q.has_figure ? "low" : a.confidence; // the AI can't see the figure
      }
      b.forEach((q) => (q.aiTried = true));
      test.keySource = test.keySource || "ai";
      done += b.length;
      onProgress?.(done, todo.length);
      await onBatch?.();
    } catch (err) {
      failed = err;
    }
  });
  if (failed) throw failed;
}

// ---------- Original page viewer ----------
const pdfCache = new Map();
export async function showPage(test, page) {
  const m = modal(`<div class="row between wrap"><h3 style="margin:0">Original paper — page <span id="pg">${page}</span></h3><div class="row" style="margin-right:44px"><button class="btn" id="pp" aria-label="Previous page">${icon("left")}</button><button class="btn" id="pn" aria-label="Next page">${icon("right")}</button></div></div><div class="page-view"><canvas></canvas></div>`, { wide: true });
  try {
    let doc = pdfCache.get(test.pdfId);
    if (!doc) {
      const rec = await db.get("pdfs", test.pdfId);
      if (!rec) throw new Error("The original PDF is not stored for this test.");
      doc = await loadPdf(await rec.blob.arrayBuffer());
      pdfCache.set(test.pdfId, doc);
    }
    let p = page;
    const draw = async () => {
      $("#pg", m.el).textContent = p;
      await renderPage(doc, p, $("canvas", m.el), Math.min(1000, window.innerWidth - 80));
    };
    $("#pp", m.el).onclick = () => p > 1 && (p--, draw());
    $("#pn", m.el).onclick = () => p < doc.numPages && (p++, draw());
    await draw();
  } catch (err) {
    $(".page-view", m.el).innerHTML = `<p class="banner error">${esc(err.message)}</p>`;
  }
}

// ---------- Test setup ----------
async function renderSetup(id) {
  const test = await db.get("tests", id);
  if (!test) throw new Error("Test not found.");
  const attempts = (await db.byIndex("attempts", "testId", id)).sort((a, b) => b.startedAt - a.startedAt);
  const open = attempts.find((a) => !a.submittedAt);
  const done = attempts.filter((a) => a.submittedAt);
  const keyCount = test.questions.filter((q) => q.answer).length;
  const save = () => db.put("tests", test);
  const bySection = test.sections.map((s) => [s, test.questions.filter((q) => q.section === s)]);

  const missing = test.questions.length - keyCount;
  const keySrc = { pdf: "from the PDF", uploaded: "uploaded key", manual: "entered by you", ai: "solved by AI" }[test.keySource] || "";
  view.innerHTML = `
  <div class="page-head">
    <div style="min-width:0">
      <a href="#/" class="back">${icon("left", 16)} Test series</a>
      <h1 class="editable" contenteditable="true" id="title" spellcheck="false" aria-label="Test title">${esc(test.title)}</h1>
      <p class="muted">${test.questions.length} questions · ${test.sections.length} section${test.sections.length > 1 ? "s" : ""}${test.examName ? ` · detected: ${esc(test.examName.slice(0, 60))}` : ""}</p>
    </div>
    <div class="row wrap">
      ${open ? `<a class="btn big" href="#/exam/${id}">${icon("play", 14)} Resume</a>` : ""}
      <button class="btn primary big" id="start">${open ? "Start fresh" : `${icon("play", 14)} Start test`}</button>
    </div>
  </div>

  <div class="two-col">
    <section class="card">
      <h2>Exam format</h2>
      <div class="form-grid" style="grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr))">
        <label>Preset
          <select id="preset">${PRESETS.map((p) => `<option value="${p.id}" ${p.id === test.preset ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
        </label>
        <label>Duration (minutes)<input type="number" inputmode="numeric" id="dur" min="1" value="${test.durationMin}"></label>
        <label>Marks for correct<input type="number" inputmode="decimal" id="mc" step="0.01" value="${round2(test.marking.correct)}"></label>
        <label>Negative marks for wrong<input type="number" inputmode="decimal" id="mw" step="0.01" value="${round2(test.marking.wrong)}"></label>
      </div>
      ${test.sections.length > 1 ? `
      <label class="toggle"><input type="checkbox" id="sect" ${test.sectional.enabled ? "checked" : ""}><span class="track"></span><span><strong>Sectional timing</strong><span class="hint">Each section has its own timer and locks when it ends (IBPS, CAT style)</span></span></label>
      <div id="sectTimes" class="${test.sectional.enabled ? "" : "hidden"} form-grid" style="margin-top:14px">
        ${test.sections.map((s) => `<label>${esc(s)} (min)<input type="number" inputmode="numeric" min="1" data-sect="${esc(s)}" value="${test.sectional.times[s] || 20}"></label>`).join("")}
      </div>` : ""}
    </section>

    <section class="card">
      <h2>Answer key</h2>
      <div class="key-bar big ${missing ? "part" : ""}"><div style="width:${(keyCount / test.questions.length) * 100}%"></div></div>
      <p class="key-count"><strong>${keyCount} / ${test.questions.length}</strong> questions have an answer${keySrc ? ` <span class="muted">· ${keySrc}</span>` : ""}</p>
      ${missing ? `<div class="banner warn">${icon("alert")}<span>Add the rest so every question can be marked. You can also add it after the test — your result updates automatically.</span></div>` : ""}
      <div class="action-list">
        <button class="action" id="kFile">${icon("clip")}<span><strong>Upload answer key</strong><span>PDF or photo of the printed key</span></span></button>
        <button class="action" id="kText">${icon("keyboard")}<span><strong>Paste answer key text</strong><span>"1-B 2-C", tables, option numbers…</span></span></button>
        <button class="action ai" id="kAi">${icon("sparkle")}<span><strong>${missing ? `Let AI solve the ${missing} missing` : "Let AI re-check every answer"}</strong><span>Marked "AI" so you know they're not official</span></span></button>
        <button class="action" id="kEdit">${icon("edit")}<span><strong>Set answers one by one</strong><span>In the question list below</span></span></button>
      </div>
      <input type="file" id="kFileInput" accept="application/pdf,image/*" class="hidden">
      <div id="kProg" class="progress-box hidden" role="status" aria-live="polite"></div>
    </section>
  </div>

  ${done.length ? `<section class="card"><h2>Your attempts</h2><div class="list">${done.map((a) => {
    const s = scoreAttempt(test, a).total;
    return `<a class="list-item" href="#/attempt/${a.id}"><span><strong>${round2(s.score)} / ${round2(s.max)}</strong><br><span class="muted small">${new Date(a.submittedAt).toLocaleString()}</span></span><span class="muted small">${Math.round(s.accuracy)}% · ${fmtTime(s.time)}</span></a>`;
  }).join("")}</div></section>` : ""}

  <section class="card">
    <div class="row between wrap"><h2 style="margin:0">Check the questions</h2><span class="muted small">Set or fix any answer here. "Page" opens the original paper.</span></div>
    ${bySection.map(([s, qs]) => `
      <details class="sect" ${test.sections.length === 1 ? "open" : ""}>
        <summary><strong>${esc(s)}</strong> <span class="muted">· ${qs.length} questions</span></summary>
        ${qs.map((q) => {
          const keys = String(q.answer || "").toUpperCase().split(/\s*,\s*/);
          return `
        <div class="q-preview ${q.answer ? "" : "missing"}" data-q="${q.id}">
          <div class="row between wrap">
            <span class="row wrap"><span class="q-num">Q${q.idx}</span>${q.topic ? `<span class="chip">${esc(q.topic)}</span>` : ""}${q.has_figure ? `<span class="chip gray">Has figure</span>` : ""}${String(q.text || "").trim().length < 3 ? `<span class="small warn-text" style="font-weight:600">Question text missing: check the page</span>` : ""}</span>
            <span class="row">
              <button class="link" data-page="${q.page || 1}">Page ${q.page || "?"}</button>
              <button class="icon-btn" data-delq="${q.id}" aria-label="Remove question ${q.idx}" title="Remove question">${icon("trash", 16)}</button>
            </span>
          </div>
          ${q.passage ? `<details class="passage"><summary>Passage / directions</summary>${rich(q.passage)}</details>` : ""}
          <div class="q-text">${rich(q.text)}</div>
          ${q.options.length ? `<ul class="opts-preview">${q.options.map((o) => `<li class="${keys.includes(o.label) ? (q.keyFrom === "ai" ? "is-ai" : "is-key") : ""}"><b>${esc(o.label)}.</b> ${rich(o.text)}</li>`).join("")}</ul>` : `<p class="muted small" style="margin:0">Numeric answer</p>`}
          <label class="ans-row">Answer ${q.options.length
            ? `<select data-ans="${q.id}"><option value="">— not set —</option>${q.options.map((o) => `<option ${q.answer === o.label ? "selected" : ""}>${esc(o.label)}</option>`).join("")}<option value="BONUS" ${q.answer === "BONUS" ? "selected" : ""}>Bonus (all get marks)</option></select>`
            : `<input data-ans="${q.id}" value="${esc(q.answer)}" inputmode="decimal">`}
            ${q.keyFrom === "ai" ? `<span class="chip ai">AI${q.aiConfidence ? " · " + q.aiConfidence + " confidence" : ""}</span>` : q.answer ? `<span class="small ok" style="font-weight:500">${q.keyFrom === "pdf" ? "from the PDF" : q.keyFrom === "uploaded" ? "from your key" : "set by you"}</span>` : `<span class="small warn-text" style="font-weight:500">No answer yet</span>`}
          </label>
        </div>`;
        }).join("")}
      </details>`).join("")}
  </section>`;
  typeset(view);

  // Format
  $("#title").onblur = () => ((test.title = $("#title").textContent.trim() || test.title), save());
  $("#preset").onchange = () => {
    const p = presetById($("#preset").value);
    test.preset = p.id;
    test.durationMin = p.duration;
    test.marking = { correct: p.correct, wrong: p.wrong };
    test.sectional = buildSectional(p, test.sections);
    save().then(() => renderSetup(id));
  };
  $("#dur").onchange = () => ((test.durationMin = Math.max(1, Number($("#dur").value))), save());
  $("#mc").onchange = () => ((test.marking.correct = Number($("#mc").value)), save());
  $("#mw").onchange = () => ((test.marking.wrong = Math.abs(Number($("#mw").value))), save());
  if ($("#sect")) {
    $("#sect").onchange = () => {
      test.sectional.enabled = $("#sect").checked;
      $("#sectTimes").classList.toggle("hidden", !test.sectional.enabled);
      if (test.sectional.enabled) test.durationMin = Object.values(test.sectional.times).reduce((a, b) => a + b, 0);
      $("#dur").value = test.durationMin;
      save();
    };
    $$("[data-sect]").forEach((inp) =>
      (inp.onchange = () => {
        test.sectional.times[inp.dataset.sect] = Math.max(1, Number(inp.value));
        test.durationMin = Object.values(test.sectional.times).reduce((a, b) => a + b, 0);
        $("#dur").value = test.durationMin;
        save();
      })
    );
  }

  // Answers
  $$("[data-ans]").forEach((el) =>
    (el.onchange = () => {
      const q = test.questions.find((x) => x.id === el.dataset.ans);
      q.answer = el.value.trim();
      q.keyFrom = q.answer ? "manual" : "";
      if (q.answer && !test.keySource) test.keySource = "manual";
      save();
    })
  );
  $$("[data-page]").forEach((b) => (b.onclick = () => showPage(test, Number(b.dataset.page))));
  $$("[data-delq]").forEach((b) =>
    (b.onclick = async () => {
      if (!(await confirmBox("Remove this question from the test?", "Remove"))) return;
      test.questions = test.questions.filter((q) => q.id !== b.dataset.delq);
      test.questions.forEach((q, i) => (q.idx = i + 1));
      test.sections = [...new Set(test.questions.map((q) => q.section))];
      await save();
      renderSetup(id);
    })
  );

  const kProg = $("#kProg");
  const busy = async (label, fn) => {
    kProg.classList.remove("hidden");
    kProg.innerHTML = progressHtml(label, 0);
    try {
      await fn((c) => (kProg.innerHTML = progressHtml(label, c)));
      await save();
      renderSetup(id);
    } catch (err) {
      kProg.innerHTML = `<div class="banner error" style="margin:0;flex:1">${icon("alert")}<span>${esc(err.message)}</span></div>`;
    }
  };
  $("#kFile").onclick = () => $("#kFileInput").click();
  $("#kFileInput").onchange = () => {
    const f = $("#kFileInput").files[0];
    if (f) busy("Reading the answer key…", (p) => applyAnswerKeyFile(test, f, p));
  };
  $("#kText").onclick = () => {
    const m = modal(`<h3>Paste answer key</h3><p class="muted small">Any format works: "1-B 2-C", "1. (a)", a copied table, or full solutions${aiReady() ? "" : " (simple formats only while the AI is offline)"}.</p><textarea id="kt" rows="10"></textarea><div class="row end"><button class="btn primary" id="kOk">Apply</button></div>`);
    $("#kOk", m.el).onclick = () => {
      const t = $("#kt", m.el).value.trim();
      m.close();
      if (t) busy("Reading the answer key…", (p) => applyAnswerKeyText(test, t, p));
    };
  };
  $("#kAi").onclick = async () => {
    if (!aiReady()) return toast("The AI is not connected right now. Please try again later.", "error");
    const missing = test.questions.filter((q) => !q.answer).length;
    const onlyMissing = missing > 0;
    if (!(await confirmBox(onlyMissing ? `The AI will solve ${missing} question(s) that have no answer. AI answers are marked so you know they did not come from an official key.` : "Every question already has an answer. The AI will re-solve all of them and replace the current answers. Continue?", "Solve"))) return;
    busy("AI is solving questions…", () => solveWithAi(test, (d, t) => (kProg.innerHTML = progressHtml(`AI is solving questions… ${d}/${t}`, 0)), onlyMissing, { onBatch: save }));
  };
  $("#kEdit").onclick = () => {
    $$("details.sect").forEach((d) => (d.open = true));
    $(".q-preview")?.scrollIntoView({ behavior: "smooth" });
  };

  $("#start").onclick = async () => {
    if (open && !(await confirmBox("Discard the unfinished attempt and start again?", "Start fresh"))) return;
    if (open) await db.del("attempts", open.id);
    if (keyCount === 0 && !(await confirmBox("This test has no answer key yet. You can still take it: when you submit, the AI works out the answers and marks your test. If you have the official key, add it for an exact score. Start now?", "Start"))) return;
    location.hash = `#/exam/${id}`;
  };
}

// ---------- Settings ----------
async function renderSettings() {
  view.innerHTML = `
  <div class="narrow">
  <div class="page-head"><div><h1>Settings</h1><p class="muted">Appearance and your saved tests.</p></div></div>
  <section class="card">
    <h2>Appearance</h2>
    <div class="row wrap between">
      <span><strong>Theme</strong><br><span class="muted small">Auto follows your phone or computer setting.</span></span>
      <div class="seg" role="group" aria-label="Theme">
        <button type="button" data-theme-opt="light">Light</button>
        <button type="button" data-theme-opt="dark">Dark</button>
        <button type="button" data-theme-opt="auto">Auto</button>
      </div>
    </div>
  </section>
  <section class="card">
    <h2>Your data</h2>
    <p class="muted small">Tests, attempts and PDFs are saved in this browser. Export a backup to move them to another device.</p>
    <div class="row wrap"><button class="btn" id="exp">Export backup</button><label class="btn" style="flex-direction:row">Import backup<input type="file" id="imp" accept="application/json" class="hidden"></label></div>
  </section>
  </div>`;
  const markTheme = () => $$("[data-theme-opt]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.themeOpt === getTheme()));
  $$("[data-theme-opt]").forEach((b) => (b.onclick = () => (setTheme(b.dataset.themeOpt), markTheme())));
  markTheme();
  $("#exp").onclick = async () => {
    const tests = await db.all("tests");
    const attempts = await db.all("attempts");
    const blob = new Blob([JSON.stringify({ version: 1, tests, attempts })], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `examinator-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  $("#imp").onchange = async () => {
    try {
      const data = JSON.parse(await $("#imp").files[0].text());
      for (const t of data.tests || []) await db.put("tests", t);
      for (const a of data.attempts || []) await db.put("attempts", a);
      toast(`Imported ${data.tests?.length || 0} tests (original PDFs are not included in backups).`, "success");
    } catch {
      toast("That file is not a valid backup.", "error");
    }
  };
}

// ---------- Boot ----------
route();
