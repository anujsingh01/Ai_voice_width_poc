# Moving from Claude to a local model

**The promise:** everything we teach the assistant moves to any new model as it is. We never train the same thing twice.

## Quick start: the whole move in five commands

```bash
sudo MODEL=<model> bash deploy/local-llm/setup.sh
```

```bash
LOCAL_LLM_URL=<url>/v1 LOCAL_LLM_MODEL=prestige-local npm run llm-check
```

Then set `MODE=local`, `LOCAL_LLM_URL`, `LOCAL_LLM_MODEL` in `app.env` (or on `/admin.html` → Mode → Local model), and prove it:

```bash
node test/model-exam.mjs --base https://<site>
```

Going back: `MODE=live`. The sections below explain each step.

## Why does nothing need to be trained again?

- We never trained Claude itself. Claude's own model was never changed and stores nothing of ours.
- Each training round ended as one of three things, all in this repository:
  1. **Rules:** plain English instructions the model reads on every answer.
  2. **Code:** checks and fixes that run before and after the model, whatever model it is.
  3. **Test questions:** the exam that proves it still works.
- A new model gets the same rules, the same code around it, and the same exam.

## Where does every piece of learning live?

| What was learned | Where it lives | Moves to a new model? |
|---|---|---|
| How to talk: tone, selling, short answers, no dead ends, call back | `SYSTEM`, `VOICE_NOTE`, `REMINDER` in `server/server.js` | Yes, read by any model |
| What to search for each question | `server/planner.js` (planner prompt) | Yes, read by any model |
| Instant answers for common questions (no model used) | `server/fastlane.js`, `server/fastreply.js` | Yes, no model involved |
| Store search, sizes, induction, prices, discounts, stock | `server/search.js`, `server/tools.js`, `data/catalog.json` | Yes, no model involved |
| Which language to answer in (fillers, "haan", switching) | `replyLanguage` in `server/server.js` | Yes, no model involved |
| Real product links only, cards, one product name, cart wording | `linkFixer`, `cardTrailer`, `tidyCart`, `oneName` in `server/server.js` | Yes, no model involved |
| Prices spoken in words, GST letter by letter, voice speed | `public/widget.js` | Yes, no model involved |
| Mishearing, echo, interruptions in voice | `public/widget.js` | Yes, no model involved |
| Policies: returns, warranty, delivery, COD | Store pages in `data/catalog.json` + the `store_policy` tool | Yes |
| The exam: 354 customer questions + automatic checks | `test/*.json`, `test/quality.mjs`, `test/model-exam.mjs` | Yes, this is how we prove it |
| Claude's score on that exam | `test/baseline/claude.json` | It's the bar a new model must reach |
| Saved answers (answer cache) | `data/cache/answers.json` | **No, on purpose:** each model's answers are kept apart and the new model is judged on its own words |

## What is the one rule from now on?

**Every fix goes into rules, code or a test question, and is committed.** Never only into the answer cache, a server setting, or a prompt typed on the live server. If a fix isn't in the repository, it would be lost in the move.

`CONVERSATION-CHECKLIST.md` lists what has been fixed and where.

## What is Claude-specific, and how is it handled?

There are only three places that call a model:
- writing the answer;
- the planning step;
- the answer check on the review page.

Each has three ways to run, chosen by one setting, `MODE`:

| `MODE` | Who writes the words | Cost | Use |
|---|---|---|---|
| `live` | Claude through the API key | Billed per reply | The website today |
| `demo` | The Claude app on the Mac, signed in | No API cost | Training on the Mac |
| `local` | A model on our own machine (`server/local-llm.js`) | No API cost; the cost is the machine | The future |

- Local mode uses the standard chat API that every local model server offers: Ollama, llama.cpp, vLLM, LM Studio. Hosted servers with the same API work too (set `LOCAL_LLM_KEY`).
- Any model with tool calling works: Qwen, Llama, Mistral, Gemma, DeepSeek and others.
- Changing the model is one setting (`LOCAL_LLM_MODEL`). No code change.

## How do we switch? Steps on the Mac first

1. Get the model ready: `MODEL=<model> bash deploy/local-llm/setup.sh`. It downloads the model and makes `prestige-local` with room for our rules plus search results (`deploy/local-llm/Modelfile`).
2. Check it can do the job: `LOCAL_LLM_MODEL=prestige-local npm run llm-check`. Five checks: the server is up, a short reply, tool calling (the store search), a full-size prompt, and a clean voice reply. A model that fails tool calling can't be used.

3. Start the server in local mode:

   ```bash
   MODE=local LOCAL_LLM_MODEL=prestige-local npm start
   ```

4. Check it: `curl localhost:3030/api/health` should show `"mode":"local"`.
5. Run the exam on all 354 questions:

   ```bash
   npm run model-exam
   ```

6. Read the scoreboard. It shows each set: this model against Claude, then a list "Claude passed, this model didn't".
7. Fix those like any training round: rules, code or test. Run the exam again.
8. The model is ready when it passes at least as many questions as Claude. The exam exits with an error until then.

Two quicker runs:
- `npm run model-exam -- --first 5` asks the first 5 questions of each set;
- `--sets price-ai,language-ai` asks only some sets.

## How does it go live? Deployment process

The chat server stays as it is: same docker image, same deploy, same site. Only the model's place changes.

1. **A machine with a GPU.** It can be the Azure VM resized to a GPU size, a second GPU VM, or a machine in our own office or data centre.
   - The model must answer in about 1–3 seconds.
   - On this Mac (no GPU) a full answer takes over a minute.
   - The model size decides the GPU memory needed. The exam decides which model is good enough.
2. **Install the model server on it.**
   - Ollama is the simplest: `sudo MODEL=<model> bash deploy/local-llm/setup.sh` installs it, makes `prestige-local`, serves it on the Docker bridge only (like Whisper), and runs the readiness check.
   - Use vLLM for many customers at once; then check it with `LOCAL_LLM_URL=<vllm url>/v1 LOCAL_LLM_MODEL=<name> npm run llm-check`.
   - A hosted model (Azure OpenAI, Groq, Together, OpenRouter) works the same way: its URL, model name, and `LOCAL_LLM_KEY`. Settings a host refuses are dropped by `server/local-llm.js` on its own.
3. **Point the chat at it.** In the VM's `app.env` (or on `/admin.html` → Mode → Local model), set:

   ```
   MODE=local
   LOCAL_LLM_URL=http://host.docker.internal:11434/v1
   LOCAL_LLM_MODEL=prestige-local
   ```

   - Use that URL when the model runs on the same VM, as Whisper does today.
   - If it runs on another machine, use that machine's private address.
   - Never open the model server to the internet.
4. **Check it.** "Check local model" on the admin page. Then `/api/health` shows `"mode":"local"` and the model name.
5. **Run the exam against the live server** before customers use it:

   ```bash
   node test/model-exam.mjs --base https://<site>
   ```

6. **Going back is one setting:** `MODE=live` returns to Claude at once. No redeploy.

## What if a check fails?

| Message | Fix |
|---|---|
| "no tool call" | This model can't use the store search. Pick another model. |
| "lost the start of the prompt" / "prompt is longer than the context length" | Raise `num_ctx` in `deploy/local-llm/Modelfile` and run `setup.sh` again. |
| "Insufficient Memory" / out of memory | One model in memory at a time (`ollama ps`, `ollama stop <name>`), a smaller `num_ctx`, or a bigger GPU. Seen on this Mac when two models were loaded. |
| "model 400: Unsupported parameter" | Handled on its own: `server/local-llm.js` drops settings a host refuses. If it still fails, the message names the setting. |
| An answer times out | The machine is too slow (no GPU), or raise `LOCAL_LLM_TIMEOUT_MS` for tests. |

## What does not move by itself?

- **Saved answers:** kept per model on purpose, and they fill again as customers ask.
- **Speed:** depends on the GPU, not on our code.
- **The voice:**
  - Speech-to-text can already run on our machine (Whisper, `server/stt.js`).
  - Text-to-speech still uses ElevenLabs or Google. A fully local voice is a separate step.
- **Claude-only extras:** these are left out in local mode and are not needed:
  - prompt caching;
  - server-side fallback;
  - the "effort" and "thinking" settings.

## Tested on this Mac (25 Dec 2026)

- Model: `qwen3.5:9b` (Ollama), with a 32k context window (`prestige-qwen`, made from `deploy/local-llm/Modelfile`). No keys in the server.
- "Mixer grinder for 4, budget 4000": answered by the fast lane, with no model involved. It's the same instant answer as with Claude.
- "Dal spits from the whistle + which 5 L induction cooker": the local model planned the searches and used the store search. It answered with a real product at the right price (Popular Plus 5 L, ₹3,260) and the card showed. It took about 90 seconds on this Mac's chip (8,200 words of rules and results to read).
- **Price questions exam** (`npm run model-exam -- --sets price-ai`): the 9B model passed 2 of 5; Claude passed 4 of 5.
  - **Carried over:** every answer kept the GST rule ("GST included, no extra tax") and the Iris discount fix, without retraining.
  - **Failed:** in voice it wrote web links, against the voice rules. A small model doesn't follow every rule, so code now strips links from any voice reply, whatever the model (`linkFixer`, `spoken`). It also picked an out-of-stock mixer once: a model-quality gap that a bigger model or a rule fix must close before going live.
- **Conclusion:** the move works and carries everything learned. Two things remain: choosing a model strong enough to match Claude's score, and a GPU for speed.

## Setup and readiness check tested on this Mac (27 Dec 2026)

- `MODEL=qwen3.5:9b npm run llm-setup` downloaded the newer `qwen3.5:9b`, made `prestige-local` and ran the check.
- `npm run llm-check` on `prestige-local`: all 5 checks passed. It called the store search on its own, and it read a 13,771-token prompt in 137 s (no GPU).
- The first run failed step 4 with "Insufficient Memory" while another model was still loaded. The setup script now unloads other models before its check.
- A fake strict OpenAI-style server, which refuses `think`, `stream_options` and `max_tokens`, was answered after three automatic retries, and the fix was remembered for the next call. Hosted servers need no code change.
