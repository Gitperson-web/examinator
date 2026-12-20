# Examinator

Turn any exam question paper PDF into a timed mock test series, with automatic marking and AI explanations.

**Live app:** https://gitperson-web.github.io/examinator/ — works on phones and computers. On a phone, use your browser's "Add to Home Screen" to install it like an app.

## Features

- **Upload any exam PDF.** The AI reader handles any layout: maths, tables, comprehension passages, bilingual papers and scanned pages. Long papers are read in parts. A basic offline reader handles simple text PDFs without internet.
- **Exam formats.** Presets for SSC, IBPS/SBI, RRB, UPSC, State PSC, CAT, JEE, NEET, CTET and NDA/CDS, plus custom duration, marks per question, negative marking and sectional timing.
- **Answer keys.** Read automatically if it's inside the paper; or upload it as a PDF or photo, paste it as text in any format, let the AI solve the questions, or set answers one by one. Add the key after the test and the result updates.
- **Exam mode** like the real computer-based test: timer, section tabs, question palette, mark for review, keyboard shortcuts, text size, full screen, and the original page for figures. Answers save automatically.
- **Results:** score with negative marking, accuracy, time, section-wise table, weak topics, slowest questions and progress across attempts.
- **AI explanations:** step-by-step solution, why each option is right or wrong, and for Maths and Reasoning a **shortcut trick** and **memory trick**.
- **Shortcut sheet:** printable revision sheets for the Maths and Reasoning topics in each test.
- **Light and dark mode**, and everything is saved on your device. Export a backup from Settings.

## AI (Gemini first, free; then OpenAI and Groq as backups)

Nobody needs their own key. The app sends AI requests to a small relay on Cloudflare Workers (`worker/`), which holds the Gemini, OpenAI and Groq keys as secrets. The keys are never in the website or on GitHub, and the relay only answers requests from the app's own addresses.

- Relay: https://examinator-ai.lohitaksha-business.workers.dev (set in `public/js/config.js`)
- **Google Gemini Flash-Lite first** (`gemini-flash-lite-latest`, free tier, set by `GEMINI_MODEL` in `worker/wrangler.toml`). It reads text papers, page images (scanned papers and old Marathi/Hindi fonts), answer-key photos, and writes explanations.
- **Backups, in order:** OpenAI `gpt-5.4-mini` (only if the OpenAI account has credit), then Groq's free `gpt-oss` and `qwen` models. The relay moves on whenever one is busy, out of quota or down.
- Gemini's free tier allows about 500 requests a day and about 10-15 a minute, shared by everyone (check the real numbers for your project in Google AI Studio). Daily counts reset at midnight Pacific time.
- Each device can make 30 AI requests a minute, so one visitor can't use up the shared quota.

Update the relay (from the `worker` folder):

```powershell
npx wrangler deploy
```

Change a key:

```powershell
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put GROQ_API_KEY
```

When you add a custom domain, add it to `ALLOWED_ORIGINS` in `worker/wrangler.toml` and run `npx wrangler deploy`.

## Run it on your computer

You need Node.js 20 or newer.

```powershell
npm install
npm start
```

Open http://localhost:5173.

## Deploying

Every push to `main` rebuilds and publishes the site with GitHub Actions (`.github/workflows/deploy.yml`) to GitHub Pages. `npm run build` makes the same site in `dist/`.

### Adding your own domain later

1. Buy a domain from any registrar.
2. On GitHub: repository **Settings → Pages → Custom domain**, enter it (e.g. `examinator.example.com`) and save. Tick **Enforce HTTPS** once it's offered.
3. At your registrar, add DNS records:
   - for a subdomain like `www` or `app`: a `CNAME` record pointing to `gitperson-web.github.io`
   - for the bare domain: `A` records to `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
4. Add a file `public/CNAME` containing just the domain, so each deploy keeps it.
5. Add `https://your-domain` to `ALLOWED_ORIGINS` in `worker/wrangler.toml` and redeploy the relay, or the AI will refuse requests from the new address.

The app uses relative paths, so it works the same on the custom domain.

## Project layout

- `public/js/ai/client.js`: AI calls through the relay; `prompts.js` and `schemas.js` hold the prompts and output formats
- `public/js/app.js`: dashboard, upload, test setup and answer keys, settings
- `public/js/exam.js`: exam mode
- `public/js/results.js`: results, review, explanations and shortcut sheets
- `public/js/localparser.js`: offline question and answer-key parsers
- `build.mjs`: bundles the site into `dist/`; `server.js` previews it locally
- `worker/`: the Cloudflare relay that holds the AI keys
- `sample-papers/`: a small sample paper to try
