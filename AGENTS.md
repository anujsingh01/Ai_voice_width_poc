# Prestige voice + text chat widget: instructions for any AI or developer working here

Read this first. It is loaded automatically by Claude Code (through `CLAUDE.md`) and read by other coding assistants (`AGENTS.md`).

## What is this?

- A voice and text shopping assistant for shop.ttkprestige.com.
- `server/` answers questions; `public/widget.js` is the widget; `scraper/` builds `data/catalog.json`; `test/` is the exam.
- Live site: https://width.20-40-57-182.sslip.io (Azure VM, docker). Deploy steps: `deploy/DEPLOY.md`.

## The most important rule: nothing learned may live only in a model

- The assistant will move from Claude to a local or other model. **We never train the same thing twice.**
- Every fix goes into the repository as **rules** (`SYSTEM`, `VOICE_NOTE`, `REMINDER` in `server/server.js`, the planner prompt in `server/planner.js`), **code**, or a **test question** (`test/*.json`), and is committed.
- Never fix something only in the answer cache, a server setting, or a prompt typed on the live server.
- Keep rules model-neutral: no Claude-only feature may be the fix.
- After adding a test set: add it to `SETS` in `test/model-exam.mjs` and refresh the bar with `node test/model-exam.mjs --baseline-from-results`.
- Record what was fixed in `CONVERSATION-CHECKLIST.md`.

## Switching the model (Claude → local or any other LLM)

Full runbook: **`LOCAL-LLM.md`**. The short version:

| Step | Command or setting |
|---|---|
| 1. Get a model server ready on the GPU machine | `sudo MODEL=<model> bash deploy/local-llm/setup.sh` (Ollama; makes `prestige-local`) |
| 2. Check it's usable (5 checks: up, reply, tool calling, long prompt, clean voice text) | `LOCAL_LLM_URL=<url>/v1 LOCAL_LLM_MODEL=prestige-local npm run llm-check` |
| 3. Point the chat at it | `MODE=local`, `LOCAL_LLM_URL`, `LOCAL_LLM_MODEL` (+ `LOCAL_LLM_KEY` for a hosted server) in `app.env`, or `/admin.html` → Mode → Local model |
| 4. Prove it matches Claude | `npm run model-exam` (local) or `node test/model-exam.mjs --base https://<site>`; bar is `test/baseline/claude.json` |
| 5. Go back if needed | `MODE=live` — no redeploy |

- Any OpenAI-style chat server works with no code change: Ollama, llama.cpp, vLLM, LM Studio, and hosted ones (Azure OpenAI, Groq, Together, OpenRouter). The client is `server/local-llm.js`; it drops settings a host refuses.
- The three places that call a model are all in `server/server.js`: the answer (`answerWithLocal` / API / demo), `askPlanner`, `gradeAnswer`. A new kind of model API means one new branch in each, nothing else.

## Current work: world-class before real customers

- `WORLD-CLASS-PLAN.md`: the day-by-day plan, the daily routine and the scores. Update its score table after each training round.
- Testers use tester mode (`?tester=Name`, in `public/widget.js`): 👍/👎 and notes on each answer, typed or said ("feedback, …"). Notes are in `data/answers/feedback-<date>.jsonl` on the server, on `/review.html`, and in the daily report on the Mac. Each note becomes a test question in `test/testers.json` and a fix in rules or code.

## Training and testing rules (cost and safety)

- **Train and test on this Mac in Demo mode (Claude app, no API key) or local mode.** Never call the live site's chat, voice or listen routes during training; `/api/health` is fine.
- Never use the server's Claude or ElevenLabs keys from the Mac unless the owner asks.
- Start the local server without keys:

  ```bash
  pkill -f "node --env-file-if-exists=.env server/server.js"; sleep 1; (env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN DEBUG=1 nohup node --env-file-if-exists=.env server/server.js > /tmp/srv3030.log 2>&1 &); sleep 7
  ```

  Then `curl -s localhost:3030/api/health` must show `"mode":"demo"`. For local mode add `MODE=local LOCAL_LLM_MODEL=<model> LOCAL_LLM_TIMEOUT_MS=400000` before `DEBUG=1`.
- Tests with no model: `node test/language.mjs`, `node test/fastlane.mjs`, `node test/noise.mjs`, `node test/exam.mjs search`.
- The 1,000 tester-style cases: `node test/gen-tester-cases.mjs --verify https://<site>` rebuilds `test/tester-cases.json` from the catalogue (run after a store re-read); they run in the model exam as the `tester-cases` set.
- The second 1,000 (compare, family size, dishes, stove, care, spares, objections, journeys, voice mistakes, out of scope, budget, deals): `node test/gen-shopper-cases.mjs --verify https://<site>` rebuilds `test/shopper-cases.json`; the `shopper-cases` set in the model exam.
- Never print or commit keys, passwords or `~/.config/prestige-logs/logs_key.pem`.

## Committing and deploying

- Commit only code, tests and docs. Never `data/cache`, `data/raw`, `data/scrape.log`, `data/cache/tts`, `data/first-seen.json`, `data/quality`, `data/log-reports`.
- Commit, push and deploy only when the owner says so.
- Deploy: `git push origin whisper-exam`, `git push origin whisper-exam:main`, `git branch -f main HEAD`; GitHub Actions "Deploy" builds and ships it.
- Live problems: the hourly "Live log check" workflow; read on the Mac with `node deploy/read-logs.mjs`.

## How the owner wants answers

- Short question → answer lines, no long paragraphs.
- Decide and build; don't hand back a menu of choices.
- Customer replies must sound like a person, never a dead end (offer a call back), and be tested end to end in voice.
