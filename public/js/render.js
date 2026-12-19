// Shared UI helpers: escaping, rich text (markdown-lite + KaTeX), toasts, modals, grading.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Markdown-lite: tables, **bold**, *italic*, newlines; maths left for KaTeX. */
export function rich(text) {
  const src = String(text ?? "");
  const lines = src.split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (/^\s*\|.*\|\s*$/.test(lines[i])) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      const cells = rows
        .filter((r) => !/^\s*\|[\s:\-|]+\|\s*$/.test(r))
        .map((r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim())));
      if (cells.length) {
        out.push(
          `<table class="md-table"><thead><tr>${cells[0].map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${cells
            .slice(1)
            .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
            .join("")}</tbody></table>`
        );
      }
      continue;
    }
    out.push(inline(lines[i]));
    i++;
  }
  return out.join("<br>").replace(/(<\/table>)<br>/g, "$1").replace(/<br>(<table)/g, "$1");
}

function inline(s) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w$])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1<em>$2</em>");
}

export function typeset(root) {
  if (window.renderMathInElement) {
    try {
      window.renderMathInElement(root, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "\\[", right: "\\]", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\(", right: "\\)", display: false },
        ],
        throwOnError: false,
      });
    } catch {}
  }
}

export function toast(msg, kind = "info", ms = 3500) {
  let box = $("#toasts");
  if (!box) {
    box = document.createElement("div");
    box.id = "toasts";
    document.body.appendChild(box);
  }
  const t = document.createElement("div");
  t.className = `toast toast-${kind}`;
  t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

/** Show a modal; returns { el, close }. */
export function modal(html, { wide = false, onClose } = {}) {
  const wrap = document.createElement("div");
  wrap.className = "modal-backdrop";
  wrap.innerHTML = `<div class="modal ${wide ? "modal-wide" : ""}" role="dialog" aria-modal="true"><button class="icon-btn modal-x" aria-label="Close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>${html}</div>`;
  document.body.appendChild(wrap);
  const close = () => {
    wrap.remove();
    document.removeEventListener("keydown", onKey);
    onClose?.();
  };
  const onKey = (e) => e.key === "Escape" && close();
  setTimeout(() => wrap.querySelector(".modal button:not(.modal-x), .modal input, .modal textarea, .modal select")?.focus(), 0);
  document.addEventListener("keydown", onKey);
  wrap.addEventListener("click", (e) => e.target === wrap && close());
  wrap.querySelector(".modal-x").onclick = close;
  return { el: wrap.querySelector(".modal"), close };
}

export function confirmBox(message, okText = "OK") {
  return new Promise((resolve) => {
    const m = modal(`<p class="confirm-msg">${message}</p><div class="row end"><button class="btn ghost" data-a="no">Cancel</button><button class="btn primary" data-a="yes">${esc(okText)}</button></div>`, {
      onClose: () => resolve(false),
    });
    m.el.querySelector('[data-a="no"]').onclick = () => m.close();
    m.el.querySelector('[data-a="yes"]').onclick = () => {
      resolve(true);
      m.close();
    };
  });
}

export function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(s).padStart(2, "0")}`;
}

export const round2 = (n) => Math.round(n * 100) / 100;

// ---------- Grading ----------
function normalizeAns(a) {
  return String(a ?? "").trim().toUpperCase().replace(/^\(|\)$/g, "");
}

/** Returns "correct" | "wrong" | "skipped" | "nokey". */
export function judge(q, userAnswer) {
  const ua = normalizeAns(userAnswer);
  if (!ua) return "skipped";
  const key = normalizeAns(q.answer);
  if (!key) return "nokey";
  if (key === "BONUS" || key === "*") return "correct";
  const accepted = key.split(/\s*(?:,|\/|\bOR\b)\s*/).filter(Boolean);
  if (q.type === "numeric") {
    const u = parseFloat(ua);
    if (Number.isNaN(u)) return "wrong";
    return accepted.some((k) => {
      const range = k.match(/^(-?[\d.]+)\s*(?:TO|-)\s*(-?[\d.]+)$/);
      if (range) return u >= parseFloat(range[1]) - 1e-9 && u <= parseFloat(range[2]) + 1e-9;
      const v = parseFloat(k);
      return !Number.isNaN(v) && Math.abs(v - u) <= Math.max(1e-6, Math.abs(v) * 0.001);
    })
      ? "correct"
      : "wrong";
  }
  return accepted.includes(ua) ? "correct" : "wrong";
}

export function scoreAttempt(test, attempt) {
  const m = test.marking;
  const sec = {};
  const tot = { correct: 0, wrong: 0, skipped: 0, nokey: 0, score: 0, max: 0, time: 0 };
  test.questions.forEach((q) => {
    const r = attempt.responses[q.id] || {};
    const v = judge(q, r.answer);
    const s = (sec[q.section] ||= { correct: 0, wrong: 0, skipped: 0, nokey: 0, score: 0, max: 0, time: 0, total: 0 });
    for (const o of [s, tot]) {
      o[v]++;
      o.max += m.correct;
      o.time += r.time || 0;
      if (v === "correct") o.score += m.correct;
      if (v === "wrong") o.score -= m.wrong;
    }
    s.total++;
  });
  tot.total = test.questions.length;
  tot.attempted = tot.correct + tot.wrong + tot.nokey;
  tot.accuracy = tot.correct + tot.wrong ? (tot.correct / (tot.correct + tot.wrong)) * 100 : 0;
  return { total: tot, sections: sec };
}
