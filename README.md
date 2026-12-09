# Prestige voice + text chat widget

A chat button for shop.ttkprestige.com. Clicking it opens a chat window where visitors can type or talk. Answers come from Claude, using product information scraped from the store.

```
scraper/scrape.js   crawls the store sitemaps, saves each page's HTML to data/raw/
scraper/clean.js    turns the saved pages into a clean, structured data/catalog.json
server/search.js    search over the catalogue (understands mixie, kadai, chulha, Hindi, "under 5000")
server/server.js    /api/chat: finds the relevant products, asks Claude, streams the reply
public/widget.js    the embeddable chat bubble (text, mic input, spoken replies)
public/index.html   demo page
```

## Setup

```bash
npm install
cp .env.example .env      # then put your Anthropic API key in .env
```

## 1. Scrape the store

```bash
npm run scrape
```

The store's robots.txt asks crawlers to wait 10 seconds between requests, so a full crawl of about 1,715 pages takes around 5 hours. The crawl saves as it goes and resumes where it stopped, so you can stop it and run it again. Since this is your own site, you can lower the delay with `--delay 2` (about 1 hour) if your web team is fine with it.

- `npm run scrape -- --limit 20` scrapes 20 pages for a quick test.
- Run `npm run scrape -- --fresh` every week or so to pick up new products and price changes. The server reloads the catalogue on its own, so there's no need to restart it.
- If the site sends "too many requests" or "blocked" responses, the scraper waits a minute or more before trying again instead of hammering the site.

### Data cleaning

`npm run scrape` runs the cleaner automatically every 25 pages. To re-run it on its own, for example after changing `scraper/clean.js`, run `npm run clean`. It doesn't touch the website. For each product it keeps:

- name, category, price, MRP and discount, and whether it's in stock;
- every size, colour or burner option with its own price, stock and specs (for example 2.5 L / 3 L / 5 L);
- key features, description, a tidy spec table, warranty and care tips.

It removes menus, empty review boxes, the factory and customer-care addresses repeated on every page, duplicate pages, and spec rows that just repeat the title. It also fixes spacing and spelling slips like "Alumunium".

## 2. Run the chat server

```bash
npm start
```

Open http://localhost:3030 and click the red button in the bottom-right corner.

Without `ANTHROPIC_API_KEY` (local testing only), replies come from the Claude Code CLI installed on this Mac (`claude`, signed in with your Claude account), so you can try real answers before you have a key. Set `CLAUDE_CLI_MODEL` (default `sonnet`; `opus` for the larger model). The live website needs `ANTHROPIC_API_KEY`.

## 3. Put it on the website

Deploy this folder to any Node 22 host (Render, Railway, an EC2 box, etc.) with `ANTHROPIC_API_KEY` and `ALLOWED_ORIGINS=https://shop.ttkprestige.com` set. Then add this line to the Magento theme before `</body>`:

```html
<script src="https://YOUR-SERVER/widget.js" data-server="https://YOUR-SERVER" defer></script>
```

Optional attributes: `data-title`, `data-color` (default `#c8102e`), `data-lang` (speech language, default `en-IN`; use `hi-IN` for Hindi), `data-greeting`, `data-voice` (part of a browser voice name to prefer; default `Google हिन्दी`, Chrome's Hindi voice, and browsers without it get their most natural voice; try them all at `/voices.html`).

## Shopping inside the widget

On shop.ttkprestige.com the customer never has to leave the chat:

- **Product view**: product cards and links open full details inside the chat (photo, sizes with prices, features, specs, warranty).
- **Add to cart**: pick a size and quantity; the item goes into the customer's real store cart (the store's header cart updates too).
- **Cart**: change quantities or remove items from the cart icon in the chat header.
- **Checkout**: opens the store's own secure checkout page inside the widget (address, delivery, payment). When the order is placed, the chat says so and the conversation carries on.
- **Comparing:** when the customer weighs two or three products ("Nakshatra vs Svachh", "kaunsa lu", "வித்தியாசம்"), or the answer recommends one of several, the cards get a **My pick** badge on the recommended one and a small table underneath with what tells them apart (size, material, base, power, jars, warranty), from the website's own specs.
- **Staying on the product:** "tell me more about this", "its price", "does it work on induction?", "the one you suggested" are answered from the page of the product recommended last (the widget sends its card), without a new search that could switch products. "Another", "cheaper" or "compare" search again.
- **Gas only:** once the customer says "only for gas", "not induction" or "don't suggest induction ones", every cookware search leaves out what works on induction for the rest of the chat; when nothing fits, the reply says so and asks before offering others.
- **Several products at once (a catalogue):** "show me several", "multiple", "list", "catalogue", "sab dikhao", "सारे … दिखाओ", or a price range ("between 3,000 and 6,000", "3000 se 6000 tak", "3000 से 5000 के बीच") shows up to 8 in-stock products of that kind as cards you can swipe, cheapest first, each with its picture, price, sizes and Add to cart. A text reply lists them one per line with link, price and one key fact; a spoken reply doesn't read them out: two sentences with how many there are, the price range, the one it would pick, and a question to narrow it down. "This price range" with no numbers means ±25% around the product shown last. Nothing in the range: it says so and shows the nearest ones. **Narrowing down** ("which of these have 3 jars?", "इनमें से 750 watt वाले", "only the ones for induction"): the widget sends the products just shown (`shown`), and the answer comes only from them, with cards for the ones that fit.
- **Message box:** grows with the text up to 7 lines, then scrolls inside; Enter sends on a computer (Shift+Enter for a new line), Enter is a new line on a phone; line breaks are kept.
- The conversation is saved for 7 days in the browser, shared by all tabs, with a "Welcome back!" bubble when a customer returns.

Cart and checkout only work when the widget runs on the store itself (same site, same cart). On other pages, like the local demo, the product view shows a "Buy on website" link instead.

## How voice works

- **Listening with ElevenLabs Scribe (when an ElevenLabs key is saved):** the page records the mic itself (with the device's echo cancellation) and streams it to Scribe realtime (`scribe_v3_live`, `ELEVENLABS_STT_MODEL` changes it). Words appear in the box as they're spoken; Scribe detects the language (Hindi, Tamil, English… in one conversation) and predicts when the customer has finished, so there are no recognizer restarts and it works the same on iPhone and Android. The server hands out a single-use token (`POST /api/listen/token`), so the key never reaches the browser. One connection serves the conversation; audio is sent only during the customer's turn (Scribe bills the audio it gets), with a tenth of a second of silence every ~9 s to keep it open. If Scribe hasn't ended the turn 3 s after the words stop, the widget ends it. **Room voices:** with Scribe the mic's automatic gain is off, and only a voice near the device reaches Scribe (everything else is sent as silence). The gate opens on about 0.4 s at RMS 0.008 or more, includes the half second before so the first word isn't cut, closes after about 0.9 s of quiet, and after each turn re-sets itself to a bit under half the customer's own level. Measured in an office: a voice near the laptop 0.012–0.03, a conversation across the room mostly under 0.008. A stray word that never becomes a turn is cleared from the box, and if someone keeps talking too quietly the status asks them to come closer. **Someone else talking close by** (a phone call at the next desk, people talking to each other) is loud enough to pass the gate, so the planner also says whether each spoken turn was meant for the shop assistant (`forMe`). If it wasn't, the server answers `\u0018` instead of a reply: nothing is said or kept (not even "one second", which waits for the server's go-ahead `\u0011`), the words aren't counted as a question or saved, a "That was me" chip can still send them, and the voice level isn't learnt from them. The gate's level is learnt only from turns that were answered; a quieter voice that wasn't for the assistant raises it. Three such turns in a row turn the mic off ("lots of talking nearby"). Long voice turns with no product word skip the follow-up shortcut so the planner judges them. When the customer's question is caught inside other people's talk ("…WhatsApp pe aana chahiye. Need a pressure cooker for four people. Priya…"), the planner copies out only the words said to the assistant (`said`; used only if every word of it was heard), the server answers just those and sends `\u0012<words>\u0011`, and the widget shows and remembers only them. While a turn is still being judged, what the mic hears next is held, not stitched onto it: once the turn is confirmed it can cut in as usual ("I want a cooker… for six people" is one question); if the turn was someone else's, the held words become their own turn. This stops a long nearby conversation from being re-sent every few seconds. The report counts them as "Room talk ignored". Key refused, no credit, token or connection failing: Chrome's recognizer listens instead. `LISTEN=off` in `.env` switches Scribe listening off.
- **Talking over the answer (Scribe):** the mic keeps streaming while the answer is spoken. Chrome's echo cancellation and the near-voice gate keep the answer's own sound out (in a real-Chrome test the gate stayed shut for the whole answer); words that still get through count as the customer only when they aren't the answer's own (`isCustomer`). Then the voice stops and their words become the next question. `data-talk-over="off"` keeps the mic paused while it speaks.
- **Interrupting and pauses (all phones):** "stop", "wait", "ruko", "bas", "band karo", "chup", "रुको", "बस", "बंद करो", "बंद कीजिए", "चुप" stop the voice. Said alone, it just stops and listens ("Listening… I've stopped, go ahead"), it isn't asked as a question; "रुको, मुझे सबसे महंगा बताओ" stops it and asks the rest. Carrying on within 5 s of a question going off ("…5 लीटर के कुकर के बारे में बताइए. [pause] थोड़ा उसके फीचर्स भी बताइए") joins the two halves into one question (was 3.5 s). A sentence that ends unfinished ("…चाहिए और", "for my", "…") waits up to 4 s more for the rest instead of being sent. A lone "hmm", "umm", "ah", "हम्म" is never shown or sent. There's no fixed 5-second silence before every answer: every answer would start 5 s late. **Hold to talk:** pressing and holding the mic (with Scribe listening) keeps listening through any pause; letting go sends everything said as one question.
- **Stop button:** while an answer is being written or read out, the send button turns into a ■ Stop button (Esc too, on a computer). It stops the text where it is (kept, with "…"), stops the voice, and stops the server writing the rest. In a voice chat the mic then listens ("Listening… I've stopped, go ahead"). Typing a new question and pressing Enter while it answers stops the old answer and asks the new one (the button stays usable while typing; before, Enter pressed straight after a keystroke was sometimes ignored). This matters most on iPhone, where a spoken "stop" can't be heard while the voice plays.
- **Microphone permission:** Chrome (computer and Android) remembers "Allow" for the site. Safari on iPhone asks again on every new visit unless the site is set to Allow in Safari; that's Safari's rule and a page can't change it. So a customer who allowed the mic on an earlier visit and is asked again gets one tip (twice at most): "tap **aA** → **Website Settings** → **Microphone** → **Allow**". In-app browsers (Instagram, Facebook) also ask each visit. If the mic is refused, the widget never shows "Listening…" without a mic: after Cancel it says "Tap the mic again and choose Allow"; when the site's mic is turned off it shows the steps to turn it on for that phone or computer. While the browser's Allow/Cancel question is open it says "Tap Allow to use the microphone…", never "Listening…". No microphone, a mic busy in a call, and a mic taken away while the chat is open each get their own message. Each refusal is logged as a phone problem (`mic_blocked`). Browser limits, every state and the test cases: [MICROPHONE.md](MICROPHONE.md).
- **iPhone: the mic is let go while it speaks.** While a page holds the mic, an iPhone plays every sound through the quiet call earpiece, whatever the volume. So on iPhone and iPad the widget releases the mic just before the voice plays (full loudspeaker volume, and its own voice can't be heard back as the customer) and takes it back when it starts listening; there the customer taps the mic, or anywhere on the talking cooker, to interrupt, or the ■ Stop button ("Speaking… tap ■ or here to stop"). So a customer can carry on a sentence after a pause, the voice waits until about 3 s after their last word (`IOS_WAIT_MS`), and words in that time join the question they just asked. **Trial:** opening the page with `?talkover=1` on an iPhone keeps the mic open while it speaks (Safari's `play-and-record` audio session), so they can talk over it as on Android; `?talkover=0` turns it off. It stays off for everyone until a real iPhone shows the loudspeaker stays loud with it. A lone "Hello" written down while it speaks (noise, the phone moving) no longer cuts the answer, and words carried over from cutting in are cleared from the box if nothing more comes within 4 s.
- **Leaving the page stops the mic.** When the page goes to the background (another app, the phone locked, another tab), the mic stops, the voice goes quiet and the mic stays off until it's tapped again; the answer still arrives on screen.
- **Phones and the keyboard:** on a phone the panel takes the part of the screen the keyboard leaves free (`visualViewport`), so the box stays above the keyboard and the chat above it still scrolls; the box uses 16 px text so iPhones don't zoom in. New words scroll the chat only while the customer is at the bottom of it. When the keyboard closes (for example tapping the mic with it open), the panel goes back to full screen and is fitted again while the keyboard animates, and a white cover sits behind it on phones, so the shop page never shows above the header (QA 08-12 #6).
- **Sounds with no words in them** ("Hmm.", "हम्म।", "Uh", and a lone "Hello." once the chat has begun) that Scribe writes down from noise are never shown in the box, never sent, and never cut into an answer. If something does cut in just after a question went off and nothing more comes, the question is asked as it was; it's never left without an answer.
- **Only what was heard:** when the customer cuts in, the assistant remembers only the part of the answer they heard (finished sentences, plus about 2.5 words a second of the one playing), marked as interrupted, so the next answer doesn't assume the rest.
- **Timing and failures on /report.html:** each voice turn reports how long the customer waited from their last word (as Scribe heard it) to the first sound, how long it took to notice they'd stopped, and whether they cut in. Turns that went wrong (asked again, "no, I said…", an error, a wait over 4 s, cut in within 3 s, Scribe not used) are listed with their words, kept 30 days in `data/failures/` with numbers and e-mails removed. `FAILURE_TEXT=off` keeps only the flags. In a browser, `localStorage["prestige-debug"]="1"` shows the listening state as `prestigeDebug()`.
- **Mic button:** starts a hands-free conversation. It listens, sends what you said, reads the answer aloud, then listens again. Tap it again to stop.
- **Knowing when you've finished:** a pause alone doesn't end your turn. About 0.65 s into a pause, the widget quietly sends what you've said so far with `turnCheck: true`. The planner reads it with the chat and decides `done`: "I want a cooker for my" or "mujhe cooker chahiye lekin" isn't finished; "5 litre" answering a question is. Finished: the server sends `\u0006` and streams the answer, which the widget uses at once, so the reply starts sooner too (about 3.2–3.6 s after you stop). Not finished: the server sends `\u0015` and the widget waits up to 4.5 s more. If you speak again before the verdict, that request is dropped and a new one starts. If the server can't judge, a pause of your learned length ends the turn.
- **Learning each customer:** if you carry on after it has started answering, it takes back the half question and answers the whole sentence. It also waits longer for you next time (stored in the browser: `prestige-check-ms`, `prestige-pause-ms`).
- **Talking over it:** while it thinks or speaks, just talk (or say "wait", "ruko") and it stops and listens.
- **"One second":** when the answer hasn't started 0.7 s after the customer stops, it says a short "Sure, one second" / "Achha, ek second" / "சரி, ஒரு நிமிஷம்" in their language, never twice in a row, and the answer then skips its own "Sure,".
- **The right voice for each language:** each sentence is read by a voice for its script (Hindi, Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada, Malayalam). Android phones usually have all eight; a Mac has Hindi and Tamil; iPhones vary by iOS version (not yet checked on one). With no voice for that language on the device, the server voice (ElevenLabs) reads it; with neither, the sentence stays on screen rather than being read out wrong. ElevenLabs' fast model (Flash v2.5) speaks only Hindi and Tamil of these, so Bengali, Telugu, Gujarati, Kannada and Malayalam sentences go to Eleven v3 (`ELEVENLABS_MODEL_WIDE` changes it).
- **Language picker** (header): Auto, English or one of 8 Indian languages. It sets the language Chrome's recogniser listens in and the reply's language.
- **The mic pauses while the assistant speaks** and comes back about a second after; the customer taps the mic to interrupt. Tested on real speakers, matching the mic's words against the reply kept missing its own voice ("4" heard as "four", "aluminium" as "aluminum 21", "Prestige" as "प्रेस्टीज"). Talking over it to interrupt can be switched on with `data-talk-over="on"` on the widget's script tag.
- **Holding lines:** if the answer still hasn't started about 2.5 s after "one second", a short line in their language ("Still checking the options for you."), at most twice, so it never goes quiet.
- **Streamed voice (ElevenLabs):** the widget asks for a sentence (`POST /api/tts/start`, an id back at once) and plays `GET /api/tts/play/<id>` while ElevenLabs is still sending it, instead of downloading the whole sentence first. Measured with a stand-in voice service sending 128 kbps audio over 1.5 s: sound after 0.62 s instead of at least 1.5 s. Later sentences are started ahead. Safari (Mac and iPhone) keeps whole-sentence audio, which its player handles best; a stream that fails or doesn't start in 8 s is read by the browser voice.
- **The cooker's lid moves with the words** the browser voice says.
- **Speaker button (header):** also reads typed answers aloud.
- **Google voice everywhere (recommended):** Chrome and Edge already have a human-sounding voice for free. Set `GOOGLE_TTS_API_KEY` in `.env` and Safari, iPhone and Firefox get the same Google Hindi voice (`hi-IN-Wavenet-A`) from Google Cloud Text-to-Speech, at about $4 per million characters. The server calls Google, so the key never reaches the browser, and repeated sentences are cached so each is paid for once.
- **ElevenLabs (optional, costly at high traffic):** save the key on `/admin.html` and every browser uses it. Pick the voice and model there too (add more voices from the [ElevenLabs voice library](https://elevenlabs.io/app/voice-library), then press Test again). Open pages pick up the new voice when reloaded. Each sentence's audio is requested as soon as Claude writes it, so speech starts before the full answer is finished.
- **Fallback:** without a voice key, or if a request fails, the widget uses the browser's built-in voice for free.
- Voice input (the mic) works in Chrome, Edge and Safari. Firefox gets text chat only.

## Quality test

`npm run quality` (with the server running) asks the assistant 51 real customer questions, 12 of them open-ended and 6 sales situations ("too expensive", "I'll think about it", "Hawkins is cheaper", "just browsing", "I'll take it") ("induction cooker that saves electricity", "first kitchen under 10000") from `test/questions.json`: sizes, induction, budgets, Hindi and Hinglish, follow-ups, returns, complaints, voice and more. It checks every answer against the catalogue:
- product answers recommend a product and end with a next step (a question or "add it to your cart")
- links are real store pages
- every ₹ price belongs to the product it's quoted for
- out-of-stock products are named as out of stock
- no "all / most models" claims, and no store-wide claims ("we've got four", "range from ₹A to ₹B") made from the few products the assistant was shown
- only the real customer-care numbers
- no stock bot phrases, and replies stay short

The answers go to `data/quality/` so a person can read them. Run it after any change to the prompt, search or catalogue.

## 100-question test

`QUESTIONS=test/hundred.json npm run quality` asks 100 questions in 78 conversations: every kind of product, follow-ups about "this" product (must stay on it), gas-only requests (no induction products, checked against the catalogue), comparisons, objections, store policies, 8 Indian languages (reply in that script), voice turns, and things the store doesn't sell. The quality test now sends the last product card the way the widget does, and also flags a reply that offers to add to the cart itself. Last run (5 Dec 2026): 73 of 78 conversations passed every automatic check, 22 of the 100 answered instantly by the fast lane, median 2.5 s to the first words for the rest; the flagged ones were read and fixed or found harmless.

## Catalogue exam

`npm run exam` (with the server running) tests every kind of product on the website, not just cookers. Part 1 needs no AI and takes seconds: every in-stock product must be found by its own name, and every product type by the names people use ("mixie", "kadhai", "gas chulha", "induction stove", "iron box", "frying pan"). Part 2 asks three questions for each of the 57 product types with something in stock (what do you suggest, one under a budget, and one product's price and warranty), in English, Hinglish and Malayalam, and checks each answer against the website's data. Results go to `data/quality/exam-<time>.json`. `npm run exam -- search` runs only part 1; `npm run exam -- answers http://localhost:3030 3 kadai,iron` only those types. `npm run exam -- languages` asks the same three questions (a cooker for 4 on gas, a mixer under ₹4,000, a dosa tawa) in Hindi, Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada and Malayalam, and checks each answer is in that language's script with the right products.

## Speech to text (Whisper)

The widget's voice input uses Whisper (OpenAI's large-v3-turbo model) running on the server through whisper.cpp: free, no API key, any language (Hindi, Hinglish, English, Malayalam, Tamil...). It starts by itself with the server when it's installed:

```
brew install whisper-cpp
curl -L -o models/ggml-large-v3-turbo-q5_0.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
```

`/api/health` then shows `"stt":"whisper"`. On a computer, Chrome's own recognizer still decides when the customer has finished and lets them interrupt; Whisper writes down what they said. On iPhone and Android, Whisper does all the listening: the widget hears speech and pauses from the microphone's loudness, and the customer taps the mic to interrupt. About 1.5 s per sentence on an Apple M4. `localStorage["prestige-listen"] = "whisper"` tries the phone way on a computer. `WHISPER=off` turns it off; `WHISPER_URL` uses a Whisper server elsewhere.

## Voice test

Run `npm run voice` (with the server running) after any change to `public/widget.js`. It opens http://localhost:3030/test/voice.html (this computer only) in a headless Chrome; in a normal tab that is hidden or in the background, the browser slows the page's timers and scenarios fail that would pass for a real customer. It runs the real widget with a pretend microphone, speaker and server, so nothing plays and nothing goes to Claude, and plays 53 situations, including ElevenLabs audio with speaker echo (late by up to 2 s), turning the mic off and on, a slow first mic start, a blocked speech service and a chosen language: answering straight after a question ("gas"), the speaker's echo reaching the mic, interrupting with "wait", Chrome stopping the mic mid-sentence or its voice never saying it finished, the voice service not answering, a slow answer ("one second" first), Hindi and Tamil replies, a pause mid-sentence, talking while it thinks, a quiet minute, and three turns in a row. It takes about 3 minutes; every row should say PASS. `?s=basic` runs one situation with the widget visible.

## Speed

**Fast lane** (`server/fastlane.js`, `server/fastreply.js`): clear, common requests in English or Hinglish ("5 litre cooker for induction", "mixer grinder under 4000", "teen logon ke liye cooker", "3 burner gas stove", "cheapest kettle") are answered without the AI, in 1-80 ms instead of about 3 s, as in the Vaani fast-lane guide. Rules plan the store search; the reply is written from two or three rotating sentence patterns with the store's own data: one in-stock product that fits (right size, within budget, works on induction by its Base, a family-size kadai, a single product rather than a pack), its exact price and discount, one reason, and one next step. Spoken replies are shorter and say "rupees". The two common follow-ups are instant too: the answer to the question it just asked ("4", "gas pe", "5000 tak") and "I'll take it" / "le lunga" (the product named again with its price, plus the store's own delivery and cash-on-delivery terms). The AI sees these replies in the chat history and takes over for anything else.

The rules never guess. Every word must be one they know, so a model name, another brand, "why", "or", "this", "aur", offers, spare parts, what the customer already owns ("I have an induction cooktop"), a follow-up about the same product, a half sentence or another script go to the AI as before. So does a reply the data can't give cleanly: nothing within the budget, only packs, a search that had to be relaxed. Measured on the same requests: fast lane median 39 ms to the whole reply, AI 3.1 s to its first words. `npm run fastlane` checks 76 requests that must be fast or must go to the AI, and 158 written replies against the catalogue (one real link, prices of that product only, induction only when its Base says so, "most affordable" only when true, a next step, English letters, spoken replies under 45 words, the closing reply's price). `FAST_LANE=off` turns it all off; `FAST_REPLY=off` keeps the fast planning but lets the AI write every reply.


First words arrive in about 2–3 s; a full answer takes 4–8 s. What matters:
- **No thinking.** Sonnet 5.5 and Haiku 5.5 think before answering unless told not to, which delayed some replies by up to 49 s and, in a test, made no answer more accurate. The API call sends `thinking: between_tools` (Sonnet) or `disabled` (Haiku); Demo mode turns it off in the Claude app's settings.
- **Medium effort** for the answer (low effort skipped searches it needed), low effort for the planning step.
- **A stalled answer gives up after 30 s** (Demo mode): if the Claude app writes nothing for that long (in a test it once waited 15 minutes, likely held back by the account's usage limit), the reply ends with "sorry, I lost my connection there" instead of leaving the customer waiting. `CLI_STALL_MS` changes it.
- **Demo mode keeps a Claude app started and waiting** for each job, so a reply doesn't wait for the app to start, and the reply ends as soon as the text is done rather than when the app exits.

## Ready answers (instant replies)

First questions that customers ask again and again ("best offers?", "5 litre cooker") are answered at once from stored answers (`server/cache.js`):
- **Never out of date:** each stored answer keeps a fingerprint of the store search results it was written from: products, prices, MRP, discounts and stock. Every request runs the searches again on the current catalogue (a couple of milliseconds). If anything changed, such as a new price, a new offer or a product going out of stock, a fresh answer is written and stored in its place. Answers older than a day are dropped too.
- **Only safe questions:** the first message of a chat (follow-ups depend on the chat so far), only when Sonnet is answering, and only answers that used no extra search. Messages that are long or look personal (emails, phone or order numbers) are never stored.
- **Search plans** are stored for any chat seen before, so a repeated question skips the planning step. Plans hold searches, not prices.
- **ElevenLabs audio** is stored per voice and model; sentences heard twice are kept on disk (`data/cache/tts`) and cost no credits again.
- **Nightly warm-up:** `npm run warm` asks the questions in `server/starters.json`, plus those customers asked more than once, in text and voice. `deploy/refresh.sh` runs it after each price refresh, so tomorrow's answers use tonight's prices. Unchanged ones come back from the store and cost nothing.
- The pilot report shows how many replies were ready answers. The warm-up's own chats aren't counted as visitors, but their cost is.
- The catalogue is only as fresh as the last scrape (nightly). A price changed on the website at noon reaches stored and fresh answers alike after the next refresh.

## WhatsApp number check

Stops one person from running up the bill with an endless chat (`server/verify.js`).

| Question | Answer |
|---|---|
| When does it ask? | After `FREE_QUESTIONS` (default 5) questions a day per browser, or 40 a day from one network address. |
| What then? | The widget shows a number form. The shopper gets a 6-digit code on WhatsApp, and the question waiting is answered once they confirm. |
| After confirming? | `VERIFIED_DAILY` (default 50) questions a day per number for 30 days, then the customer-care number. |
| What's stored? | A keyed hash of the number, never the number. Codes are hashed, last 5 minutes and allow 5 tries. |
| Abuse limits | A 30 s wait between codes, 3 an hour per number, 6 an hour per address, `WHATSAPP_DAILY_CAP` (default 1,000) a day. |
| Cost | About ₹0.115 + GST per code delivered in India (Meta authentication rate; check Meta's INR rate card). |
| Turn on | /admin.html → WhatsApp number check: access token, phone number ID, the approved Authentication template (copy-code button) and its language. Off until saved. |
| Test locally | `WHATSAPP_DEV=on` prints codes to the server console instead of sending them. |

The nightly warm-up and `npm run quality`, run on the server itself, are not counted.

## "Someone will get back to you" (call-back requests)

When the store's information doesn't answer a question (a spec the page doesn't give, new launches, when something is back in stock, bulk or corporate orders, a problem with an order), the assistant says plainly that it doesn't have that detail, gives what it can, and offers a call back: "I'll ask someone from our team to get back to you on this. Could you share your phone number or email?" (by voice it asks for a number). It never says it searched or couldn't find a page.

The reply is caught by rules (`server/callbacks.js`), not left to the model: a 10-digit Indian mobile (with or without +91 / 0), a landline with its STD code, or an email, typed or spoken ("nine eight seven…", "नौ आठ सात…", Devanagari digits, "anu dot k at gmail dot com"). A whole number or email is always saved; part of a number heard after the offer is asked for again ("only 7 digits came through"), and at a voice pause it keeps listening for the rest. The answer then reads the number back (digit by digit by voice) and says the team will get back to them, without promising a time.

Requests are kept in `data/callbacks.json` (the data volume in Docker, not in git) with the conversation that led to them, and listed at the top of `/report.html` ("Customers waiting for a call back") with tap-to-call and mailto links and a Done button. Done requests are deleted after 30 days. Someone has to check that list: nothing is emailed or messaged to the team yet.

## Answer review (which questions weren't answered well)

`/review.html` (same password as the report; linked from Settings and the report) lists every answer the assistant gave in the last 1-30 days, scored out of 100, lowest first, with the question, the conversation before it, the answer as the customer saw it, the product cards, and what the customer said next. Tiles and problem chips filter it: Need review (under 70), Couldn't answer, Customer unhappy, Marked to fix, or one kind of problem.

The score (`server/review.js`) starts at 100 and drops for:
- checks on the answer, against the catalogue: an error or nothing shown, a call back offered because it had no answer, a dead end ("I couldn't find…"), a ₹ price no product has (or one of a product it didn't link), a link that isn't a store page, an out-of-stock product offered as available, a phone number that isn't the store's, "tap Add to cart on the card" with no card, bot phrases, popularity claims, too long, links read aloud, Hindi letters in an English-letters reply, slow first words;
- what the customer said next: "no, I said…", the same question again, "this is useless", asking for a person;
- the AI check (on by default, Settings → Answer review): Haiku reads the conversation, the answer and the product pages it used, scores it 1-5 and says in a line what was wrong. Well under $0.001 an answer, counted in the monthly budget, skipped near the hard limit, at most `REVIEW_AI_DAILY` (default 3000) a day. In Demo mode it uses the Claude app.

Mark an answer **Needs fixing**, **Fine** or **Fixed**, and add a note ("it should have said…"; a note on its own marks it to fix). **Copy the answers marked "Needs fixing"** puts them on the clipboard as plain text, ready to paste to the developer.

**Conversations** lists every chat, newest first, with the phone or computer it came from ("iPhone · iOS 18.1 · Safari 18", "Android 14 · phone · Samsung Internet 25"); open one to read it start to end, with any phone problems in their place, and **Copy this whole chat** to send it to the developer. To find a tester's chat, look for their phone and the time they tested.

**Phone problems** lists what went wrong in the shopper's browser, reported by the widget: the microphone blocked or missing, a speech-recognition error, the speech service (Scribe) failing, the phone blocking the spoken answer, a spoken answer that didn't arrive, couldn't play or never started, the browser's own voice failing, an answer that didn't arrive (connection or timeout), and script errors in the widget. No words are sent; at most 30 a page, and the same problem once a minute.

Answers are kept in `data/answers/` (the data volume, not in git or the image) for 30 days, with customers' phone numbers and e-mails taken out (the store's own customer-care contacts stay). `ANSWER_LOG=off` (or `FAILURE_TEXT=off`) keeps no words at all.

## Pilot report and spending guard

The widget counts, with a random id per browser and no personal data:
- visitors who saw the chat button
- visitors who opened it
- visitors who chatted

The server logs every reply's model, tokens and cost to `data/usage/`. `/report.html` turns that into the real chat share, replies per chat, cost per chat and a monthly forecast, next to the figures the cost plan assumed. It needs the `REPORT_TOKEN` password when opened from anywhere but the server. Without the password: the **Live log check** workflow (`.github/workflows/logs.yml`) runs every hour on the VM, reads the container log and these reports there, and locks the summary with `.github/logs-public.pem` before anything leaves the server; the run's summary page shows only the locked text. `node deploy/read-logs.mjs` opens the newest one with the private key, kept off GitHub in `~/.config/prestige-logs/logs_key.pem` on the computer that reads it. Phone numbers and e-mails are removed even before it's locked.

**Spending guard:**
- When Sonnet has used `SONNET_BUDGET_USD` (default $500) in a month, Haiku answers everything until the 1st, so the chat keeps working.
- `MONTHLY_BUDGET_USD` (default $600) is the hard limit. When it's reached, the assistant pauses and gives the customer-care number. Set the same amount as the spend limit in the Anthropic console.
- `HOURLY_LIMIT_USD` (default 1/40 of the monthly limit, $15 of $600): if more than that is spent in any hour, the chat says it's busy and gives the customer-care number until the hour's spend drops. A flood of questions can't use up the month in one night.

**Bots and scripts** (`server/guard.js`). The chat is open to anyone, so the paid services are protected:
- **The voice only speaks what the assistant said.** ElevenLabs reads a sentence only if it's part of a reply this server sent in the last 20 minutes, or one of the widget's own lines ("Sure, one second."). Anything else is refused, so nobody can use our account as a free text-to-speech service. Refusals are logged ("Voice refused…"). If a real reply were ever refused, the widget reads it in the phone's own voice and the review page shows it under Phone problems.
- **Voice budgets:** `VOICE_CHARS_PER_ADDRESS_HOUR` (default 15,000 characters, about 50 spoken answers) and `VOICE_CHARS_PER_DAY` (default 300,000, everyone together). Audio already made is sent again for free and doesn't count. Past the limit, the browser voice takes over.
- **Listening (Scribe) budgets:** `LISTENING_PER_ADDRESS_HOUR` (default 40 sessions) and `LISTENING_PER_DAY` (default 3,000). Past them, the browser's own recognizer listens.
- **Questions per day:** `QUESTIONS_PER_ADDRESS_DAY` (default 300) and `QUESTIONS_PER_VISITOR_DAY` (default 150). After that, the customer-care number. On top of the per-minute limits that were already there.
- **Scripts are turned away:** requests from curl, Python, headless browsers, crawlers (Googlebot…) or with no browser name get a 403 from the chat, the voice and the listening token.
- The address used for all limits is the one our proxy saw, so a script can't dodge them by faking `X-Forwarded-For`.
- Tests and the nightly warm-up run on the server itself and skip these limits.

A script that copies a real browser and asks real questions still gets answers, within these limits, so the most it can cost is the hourly limit. Stopping that too needs a "are you human" check (Cloudflare Turnstile), which needs a free Cloudflare account.

**Settings page:** `/admin.html` switches between **Demo** (answers through the Claude app on this computer, free) and **Live** (through the API key). It also takes the Anthropic, Google and ElevenLabs keys and tests them. For ElevenLabs it lists your voices (Indian-accent ones first), shows the credits left, picks the speech model and plays a sample. It also sets both budgets. Changes apply without a restart and are saved to `.env`. Keys are never shown again, only their last 4 characters. The page opens only on this computer, or anywhere with the `REPORT_TOKEN` password.

Going live (server, HTTPS, nightly price refresh, the line for the Magento theme) is in [deploy/DEPLOY.md](deploy/DEPLOY.md).

## How answers are generated

The assistant is written as a **salesperson**, not an information desk:
- It leads with a pick and upsells when the step up is worth it.
- It cross-sells one add-on: the planner searches for it, for example a gasket with a cooker or a kadai with a stove.
- It handles "too expensive" and "I'll think about it".
- It uses only real discounts and stock as urgency. The offer it quotes is the product's own discount (sale price vs MRP); it never invents coupons or bank offers.
- When the exact thing isn't there (another brand, a size or model the store lacks, out of stock, something Prestige doesn't sell), it says so briefly and recommends the closest product instead of offering to "check".
- It answers the latest message. After 15 minutes away the earlier chat stays on screen under a "New conversation" divider, but it isn't sent to the assistant, so an old topic can't steer a new question.
- Searches relax the way a salesperson would (server/tools.js): nothing under the budget, so show the cheapest; no such size, so show the sizes there are and that size in other models; no stock, so show it as out of stock. A NOTE tells the assistant what was relaxed. A named kind of product ("pressure cooker", "knife") only returns that kind, cooker spare parts appear only when asked for, and "750 watt", "750-watt" and "750W" match the same products.
- A short rules reminder goes next to each question (`REMINDER` in server.js), since long chats drift from rules at the top of the prompt.
- It closes with "tap the card and add it to your cart".

Every link is checked while the reply streams. A link Claude wrote from memory is pointed at the real product page, or removed, and each case is logged.

Every answer takes two steps, so Claude answers from real store data and not from memory:
1. **Plan** (`server/planner.js`, Haiku, about a second): read the chat and decide which store searches to run, the way a showroom person thinks. For example, "rice and dal for one" becomes a 2–3 L pressure cooker, "induction cooker that saves electricity" becomes energy-saving induction cooktops sorted by lowest power, and "which one is cheapest?" keeps the size and stove from earlier in the chat. The searches always run.
2. **Answer** (Sonnet): writes the reply from those results. It can search again with the store tools (`server/tools.js`), filtering by category, material, size, induction, price range, or sorting by price or wattage. It can also open a product's full page or the store's policy pages. Anything it wrote before a search is cleared from the widget.

Demo mode gives the Claude app the same tools through a small MCP server (`server/mcp.js`). The system prompt in `server/server.js` sets the tone and the rules: never invent prices or specs, no claims about a whole range, no offers to "check later". Set `DEBUG=1` to print each plan and search in the server log.

**Models:** Sonnet writes every answer, since every answer is a sales conversation. Haiku (`claude-haiku-5-5`, about 1/20 of Sonnet's price) plans the searches, and takes over the answers when the month's Sonnet budget runs out. `ROUTING=on` in `.env` sends greetings and simple price or stock questions to Haiku again (rules in `server/router.js`). That is cheaper, but in testing Haiku over-generalised ("most Svachh cookers work on induction", when 43 don't).
