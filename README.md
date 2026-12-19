# Examinator

Turn any exam question paper PDF into a timed mock test series, with automatic marking and AI explanations.

## Features

- **Upload any exam PDF.** The AI reader (Claude) handles any layout: maths, tables, comprehension passages, bilingual papers and scanned pages. Long papers are read in parts. A basic offline reader handles simple text PDFs when no API key is set.
- **Exam formats.** Presets for SSC, IBPS/SBI, RRB, UPSC, State PSC, CAT, JEE, NEET, CTET and NDA/CDS, plus custom duration, marks per question, negative marking and sectional timing.
- **Answer keys.** The key is read automatically if it's inside the paper. You can also upload it as a separate PDF or photo, paste it as text in any format, let the AI solve the questions, or set answers one by one. You can add the key after taking the test and the result updates.
- **Exam mode** works like the real computer-based test: timer, section tabs, a question palette (answered, not answered, marked for review), mark for review, clear response, keyboard shortcuts, larger or smaller text, full screen and a view of the original page for figures. Answers are saved automatically, and if you close the tab the timer pauses until you come back.
- **Results:** your score with negative marking, accuracy, time, a section-wise table, weak topics, the slowest questions, and progress across attempts.
- **AI explanations:** a step-by-step solution, why each option is right or wrong, and for Maths and Reasoning a **shortcut trick** and **memory trick**, plus a time tip and the common mistake. The AI also flags answers that look wrong in the key. General Knowledge answers can be checked with web search.
- **Shortcut sheet:** printable revision sheets for the Maths and Reasoning topics in each test, with your weakest topics first.
- Everything is saved in your browser (IndexedDB). You can export a backup from Settings.

## Run it

You need Node.js 20 or newer.

```powershell
npm install
npm start
```

Open http://localhost:5173.

## AI key (Claude or OpenAI)

The AI features work with either provider. You need one key:

| Provider | Key starts with | Get it at | `.env` line | Default model |
|---|---|---|---|---|
| Claude (Anthropic) | `sk-ant-` | https://console.anthropic.com → API keys | `ANTHROPIC_API_KEY=` | `claude-opus-5-5` |
| OpenAI | `sk-` | https://platform.openai.com/api-keys | `OPENAI_API_KEY=` | `gpt-5.5` |

Put the key in a file named **`.env`** in this folder (copy `.env.example`; never put real keys in `.env.example`), then restart with `npm start`. Or paste it in the app under **Settings → AI provider**, where it's stored only in your browser.

With both keys set, **Settings → AI provider → Use** picks one: Auto prefers Claude, or choose Claude or OpenAI. You can also set `AI_PROVIDER=openai` in `.env`. Change models with `EXAMINATOR_MODEL` (Claude) or `OPENAI_MODEL` (OpenAI).

## Project layout

- `server.js`: Express server and the AI calls for both providers (`/api/extract`, `/api/answer-key`, `/api/solve`, `/api/explain`, `/api/tricks`)
- `server/prompts.js`, `server/schemas.js`: prompts and the structured-output schemas
- `public/js/app.js`: dashboard, upload, test setup and answer keys, settings
- `public/js/exam.js`: exam mode
- `public/js/results.js`: results, review, explanations and shortcut sheets
- `public/js/localparser.js`: offline question and answer-key parsers
- `sample-papers/`: a small sample paper to try
