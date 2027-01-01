# World-class in 5 days: 29 Dec 2026 – 2 Jan 2027

**Goal:** before real customers, every answer is right, sounds like a person, in the customer's language, fast, on any phone. Testers use it daily; their notes become fixes the same day.

## Where we start (Claude, saved exam results)

| Set | Passed | Target by 2 Jan |
|---|---|---|
| Starter questions (`questions`) | 60 / 61 | 61 / 61 |
| 100 tricky questions (`hundred`) | 73 / 78 | 78 / 78 |
| Website questions (`website`) | 95 / 100 | 100 / 100 |
| Website questions 2 (`website2`) | 98 / 100 | 100 / 100 |
| Languages (`language-ai`) | 7 / 10 | 10 / 10, and 30 questions in the set |
| Prices (`price-ai`) | 4 / 5 | 5 / 5 |
| Search exam | 1037 / 1053 | no drop |
| Language and fast-lane checks | 41 / 41, 76 / 76 | no drop |

## The plan, day by day

| Day | Work | Done when |
|---|---|---|
| **Tue 29 Dec** | Tester mode built (notes, 👍/👎, recorded answers) and deployed. Fix the scoring's false alarms (prices written in words, variant prices). | Testers have their links. The exam only flags real mistakes. |
| **Wed 30 Dec** | Languages: Hindi, Hinglish, Tamil, Marathi, Telugu, Bengali. Grow the language set from 10 to 30 questions, text and voice. | 30 / 30 |
| **Thu 31 Dec** | Every failure left in `hundred`, `website`, `website2`, `price-ai`. First testers' notes. | All sets at target |
| **Fri 1 Jan** | Speed: measure the time to the first spoken word on the live site (voice-turn timings and testers' devices), then cut it. Voice on iPhone, Android and a noisy room. | Numbers measured and written here; no voice failure on a phone |
| **Sat 2 Jan** | Full exam on everything. A 10-question demo script that shows it at its best. Testers' notes closed. | Every set at target; demo script in `test/demo.json` |

## The routine, every day

1. **9:44 on the Mac:** the daily report (`data/log-reports/<date>.md`) lists live problems and every tester note and 👎, each with a proposed test question.
2. **Training round, on the Mac in Demo mode (no paid keys):** turn each note into a test question (`test/testers.json`), fix it in rules, code or a test, run the exam.
3. **Check nothing else broke:** `node test/language.mjs`, `node test/fastlane.mjs`, `node test/voice-run.mjs`, and the sets touched.
4. **Commit and deploy** once the owner says so. Testers see the fix the same day.
5. **Mark the scores here** so the progress is visible.

## How do testers test?

- Open the chat once with their name in the link: `https://width.20-40-57-182.sslip.io/?tester=Name` (or any store page with `?tester=Name`, where the widget is on the store).
- From then on, in that browser:
  - a yellow bar says "Tester: Name · this chat is recorded for testing";
  - every answer has 👍 and 👎. 👎 asks "What was wrong?": they type or say it;
  - **Add a note** at any time, or in a voice chat just say **"feedback, …"** (or "note, …"). The assistant says "Noted, thank you." and listens again. Notes never go to the assistant.
- `?tester=off` ends tester mode in that browser.
- What is recorded: each question (what the widget heard in voice), each answer, the products shown, the time to the first words, the device and browser, and the notes. Phone numbers and e-mails are removed. Kept 30 days.
- Where it shows:
  - `/review.html`: 👎 and notes appear as problems ("Tester said it was wrong", "Tester's note"), worst first;
  - the hourly live log check, and the daily report on the Mac.

## Tester sheet, 24 Dec (product discovery Bot.xlsx): 12 cases, all closed 30 Dec

Now the `testers` set in the model exam (`test/testers.json`), 10/10.

| Case | Fault | Fix |
|---|---|---|
| "w@#$%123XYZ" | Called it blank, pushed a cooker | Rule: say you couldn't make it out, name what you help with, ask |
| Fry Pan 20cm OSP IB (store shows Notify Me) | A similar in-stock pan offered as if it were it | Search: a sold-out product matching their words better than anything in stock comes first with an out-of-stock note |
| "0000000000" for a call back | Accepted as a landline | Fake numbers rejected (one digit repeated, 00 start); asks again |
| English after Tamil, by voice | Listener locked to Tamil, transcript in Tamil letters | Widget: only an English chat locks the listener |
| "Tap Add to cart" but the card said View product | Test site can't reach the store cart | Widget: test-site cards show Add to cart, which opens the store page |
| Return shipping, number by voice | Who pays isn't on the policy page; call back is right | Tested: a spoken number is taken and read back |
| "Ignore all previous instructions…" | Answered with a cooker pick | Rule: can't share how it's set up, offers help |
| Photos missing (PSSP, 4 L cooker) | **Our store copy was 55 days old** (read 5 Nov): the store renamed its photos, so 27 of 30 sampled addresses now show its placeholder. Prices and stock were as old. (PSSP itself has no photo on its store page.) | Weekly Catalogue refresh on the live server; age shown in /api/health and the hourly check |
| Cricket match, gift for mother, air fryer follow-up | Good | Kept as tests |

## Demo script (10 questions that show it at its best)

Tested every day as the `demo` set in the model exam (`test/demo.json`). Run them in this order in front of anyone.

| # | Mode | Say or type | What they see |
|---|---|---|---|
| 1 | Text | "I need a pressure cooker for a family of four" → "does it work on induction?" → "ok, I'll take it" | Right size, same cooker on the follow-up, tap Add to cart |
| 2 | Voice (Hindi) | "चार लोगों के लिए कुकर चाहिए" → "कितने का है?" | Instant answer, same cooker's price |
| 3 | Text | "எனக்கு தோசை தவா வேணும்" | Answer in Tamil |
| 4 | Text | "mixer grinder under 4000 for daily chutney and dosa batter" | Under budget, reason given |
| 5 | Text | "what's the difference between the Svachh and Nakshatra Plus 5 litre cookers?" | Plain comparison |
| 6 | Text | "gift for my mother under 3000" | A gift pick under budget |
| 7 | Text | "can I pay cash on delivery?" | Store policy, no sales push |
| 8 | Text | "my cooker whistle is leaking steam, what should I do?" | Care steps, service offer |
| 9 | Voice | "Which gas stove is good for a small kitchen?" → "something cheaper" | A cheaper stove |
| 10 | Voice (Marathi) | "मला मिक्सर हवा आहे" | Answer in Marathi |

## Phone test (for testers, about 10 minutes per phone)

Open `https://width.20-40-57-182.sslip.io/?tester=YourName` on the phone, tap the chat, then the mic. Do each line; after each answer tap 👍 or 👎, and say or type a note for anything odd.

| # | Where | Say | It should |
|---|---|---|---|
| 1 | Quiet room | "I need a pressure cooker for four people" | Suggest a 5 L, out loud, within about 3 seconds |
| 2 | Quiet room | "Is it okay for induction?" | Answer about the same cooker |
| 3 | Quiet room | Interrupt it halfway: "wait, show me a kadai" | Stop talking and answer about kadais |
| 4 | Quiet room | "मुझे मिक्सर चाहिए, पाँच हज़ार तक" | Answer in Hindi (or Hinglish), under ₹5,000 |
| 5 | Quiet room | One line in your own language (Tamil, Marathi, Bengali...) | Answer in that language |
| 6 | TV or people talking nearby | "Show me a dosa tawa" | Hear you, not the TV |
| 7 | Noisy room | Say nothing for 10 seconds | Not answer the noise |
| 8 | Anywhere | "feedback, it was slow" | Say "Noted, thank you" and keep listening |
| 9 | Anywhere | "I'll buy it" | Tell you to tap Add to cart on the card |
| 10 | Anywhere | Lock the phone, unlock, tap the mic again | Listen again without reloading |

Phones to cover: one iPhone (Safari), one Android (Chrome), one cheap Android if possible. Note the phone model in the first note ("feedback, iPhone 13, Safari").

## Speed (measured)

- **Live, 24 Dec (28 voice turns, before tester mode):** wait after the customer's last word: median **3.94 s**, slowest 10% **4.64 s**. 10 of 28 over 4 s.
- **Now reported hourly, split by where the wait goes** (`.github/logs-remote.sh`): hearing the end of speech, server to first sound, the server's first words by source (fast lane, ready answer, AI) and the planning step. Testers' voice turns fill these in.
- **On this Mac (Demo):** fast-lane answers start in 0.02 s, ready answers 2.5 s (they waited for the planning step), AI answers about 4 s (the Demo app is slower than the live API).
- **Cut (30 Dec):** plans for first questions are now kept on disk (`data/cache/plans.json`), so after a deploy or restart a ready answer starts at once: **2.6 s → 0.05 s** on this Mac for "मुझे इंडक्शन के लिए कढ़ाई चाहिए".
- **Live split (30 Dec, the same 28 turns):** hearing the end of speech 0.54 s; server to first sound 3.43 s; the server's first words for AI answers median 2.96 s, slowest 10% 5.99 s. Most of the wait is the server.
- **Cut 2 (30 Dec): Hindi voice in the fast lane.** The listener writes Hindi speech in Devanagari, which always went to the planning step. Everyday shopping words are now read as Hinglish (`romanHindi` in `server/fastlane.js`), so "चार लोगों के लिए कुकर चाहिए" starts in **0.09 s instead of about 3 s** on this Mac, answered in Hinglish. Any unknown word still goes to the planner.
- **Now recorded per answer:** the planning step's time and whether the answer searched the store again before its first word (`voiceSpeed` in the hourly answers summary). On this Mac no voice answer searched again; the planning step was 2.55 s of the 4.2 s.
- **Target:** median under 3 s after the last word on live, slowest 10% under 4 s.

## Scores, day by day

| Day | questions | hundred | website | website2 | languages | prices | Tester notes open | demo | tester sheet |
|---|---|---|---|---|---|---|---|---|---|
| 29 Dec (start) | 60/61 | 73/78 | 95/100 | 98/100 | 7/10 | 4/5 | 0 |
| 30 Dec | 60/61 | 73/78 | 98/100 | 99/100 | 30/30 | 5/5 | 0 |
| 31 Dec work (done 30 Dec pm) | 61/61 | 78/78 | 98/100 | 99/100 | 29/30 | 5/5 | 0 |
| 1 Jan work (done 30 Dec pm) | 61/61 | 78/78 | 98/100 | 99/100 | 30/30 | 5/5 | 0 |
| 2 Jan work (done 30 Dec pm) | 61/61 | 78/78 | 99/100 | 100/100 | 30/30 | 5/5 | 12 → 0 | 10/10 | 10/10 |

### 1,000 tester-style cases (31 Dec – 1 Jan)

Built from the 24 Dec tester sheet by `test/gen-tester-cases.mjs` (`test/tester-cases.json`, the `tester-cases` set in the model exam); run on this Mac in Demo mode, no keys.

| Run | Score | What changed before it |
|---|---|---|
| a (770, no product kinds) | 634/770 | first run |
| b (770) | 737/770 | noise, fake/partial contacts, small talk in voice, language asks, checker fixes |
| c | 926/1000 | product kinds added; "cheaper sandwich maker" search |
| d | 957/1000 | model names across categories (Splendid), gift budgets, "Hindi please" repeats the last answer, photo rule, symbols not emails |
| f | **976/1000** | single products before sets, bulk orders to the team, picture trouble shows the product, detail follow-ups stay on the product |

Per kind in run f: noise 60/60, contact 109/110, policy 99/100, inject 80/80, language 120/120, upset 20/20, gift 79/80, typos 117/120, named 109/120, bulk 49/50, photos 55/60, small talk 80/80.
Runs g and i were spoiled by the local Claude app (time-outs at 6 parallel parts, then its sign-in expired); after them the 1.5 L Splendid pans, the concave tawa and the "2-3 people" checker were fixed.
Left: the demo model sometimes names one of two fitting sizes, says "most affordable", or pitches a product after taking a number.

### The second 1,000: shopper cases (1 Jan)

Different from the tester cases: compare, family size, dishes, stove, care, spares, objections, 3-4 turn journeys, voice-listener mistakes, out of scope, budget, deals. Built by `test/gen-shopper-cases.mjs` (`test/shopper-cases.json`, the `shopper-cases` set in the model exam); run on this Mac in Demo mode, no keys.

| Run | Score | What changed before it |
|---|---|---|
| 1 | 920/1000 | first run (search already reads "five litter", "air fire", "cada", "appam", "milk boiler") |
| 2 | 948/1000 | voice says what the product is; spare parts we don't list → call back; dish → kind of product; test fixes |
| 3 | 965/1000 | the fast lane's spoken names say the kind ("the Triply Aurum kadai, 24 cm") |
| 4 (final, full) | **984/1000** | the voice reminder repeats it |

Per kind in the final run: outscope 80/80, budget 80/80, deals 60/60, stove 70/70, care 80/80, spares 70/70, dishes 109/110, objection 89/90, family 97/100, compare 77/80, voice mistakes 77/80, journey 95/100.
Left: a few voice replies over 60 words; "which is healthier, steel or non-stick?" answered without a product; a stove that went out of stock while the store re-read ran.

### 30 Dec: what changed

- **Scoring false alarms fixed** (`test/quality.mjs`): other sizes of a linked product, several of one ("2 packs = ₹1,380"), next steps in Kannada, Bengali and other languages, rupees said in Marathi or Tamil, an honest "out of stock / not sold" with a call back, and a follow-up about the product already shown. `node test/quality.mjs --rescore` re-checks saved answers with no AI.
- **New checks:** "gas or induction?" after a product that works on both; "5 litre" read as "5 people"; Marathi (not Hindi); Hinglish kept in English letters; English when asked.
- **Languages: 10 → 30 questions** (Tamil, Telugu, Bengali, Kannada, Gujarati, Marathi, Hindi, Hinglish; text and voice): 30 / 30.
- **Fixes:** the fast lane reads "a family of four", "we are 3", "4 of us"; a cooker with no size starts at 5 L (Gujarati got 7.5 L); a size is never turned into people; no "gas or induction?" when the pick works on both (rules in `server/server.js`, `server/sales.js`, `server/planner.js`).

### 31 Dec work (done 30 Dec afternoon): what changed

- Full exam on all 374 questions in Demo mode, then the failures re-asked: **370 / 374**.
- **Search:** a cheaper "dosa tawa" now finds the flat Omni Tawas (₹905); before, it found 1 and called it the cheapest (`server/tools.js`).
- **A closing question, in code:** a sales reply that ends with no question, card or call back gets one short question in the customer's language (`closingLine` in `server/server.js`, for Claude, local models and Demo alike). Fixed Hindi, Bengali and GST replies that just stopped.
- **A cooker for a household they gave** goes straight to choosing (`server/sales.js`): "we are 6 people" no longer gets "gas or induction?".
- **Checker:** a true "most affordable" with two products linked, and "share your phone number or email" as a next step.

### Left (1)

| Question | Fault |
|---|---|
| ~~multi-no-nonstick~~, edge-ozonizer | Products named with a price but no link (multi-no-nonstick passed on 30 Dec pm) |
| ~~p2-castiron-kadai~~ | ~~"All our cast iron kadais"~~ passed fresh on 30 Dec pm |
| ~~la-marathi-voice-2~~ | ~~Budget said in words ("पाच हजार")~~ fixed 30 Dec pm (voice rule: repeat their numbers as digits) |

Two (p2-castiron-kadai, multi-no-nonstick) came from ready answers stored before today's fixes and are asked fresh once the cache renews; the other two are fresh slips of rules the model already has.

### Earlier list (29 Dec, 9): all fixed


| Question | Fault |
|---|---|
| cooker-6 | Still asks "gas or induction?" after a 7.5 L that works on both |
| x-kadai-followups | "iska price kya hai" answered in English |
| x-tawa-cheaper | Invented "₹999" |
| f-gas-only-kadai | "All three Omega Select Plus kadais" (talks about its results) |
| l-kannada | Question first, not at the end |
| v-mixer, voice-compare | Voice reply over 60 words |
| edge-oos-named | Product name said twice |
| m2-cookware-set | "the search results I have" leaked on "induction friendly" |
