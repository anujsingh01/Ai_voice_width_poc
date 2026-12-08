# Microphone permission: browser limits, states and test cases

## Who decides whether the mic is asked for again?

The browser, not the website. A page can only:
- check the current state
- ask for the mic
- react to the answer

A page can't save "Allow", stop the question, or change the customer's settings.

## Browser limits

| Browser | Asks again on a new visit? | How the customer stops it |
|---|---|---|
| Chrome / Edge on a computer | No, if they chose **Allow while visiting the site**. Yes, if they chose **Allow this time**. | Choose "Allow while visiting the site" |
| Chrome on Android | No, if they chose **While using the site**. Yes, if they chose **Only this time**. | Choose "While using the site" |
| Safari on iPhone / iPad | **Yes.** Safari's default is "Ask", and it asks again on new visits. | **aA** in the address bar → **Website Settings** → **Microphone** → **Allow** (the widget shows this tip) |
| Safari on Mac | Can ask again on a later visit (default "Ask") | Safari → **Settings for this website** → **Microphone** → **Allow** |
| Chrome / Firefox / Edge on iPhone | Usually yes; they use Safari's engine | Use Safari, or allow the mic for that app in iPhone **Settings** |
| Private / Incognito window | Yes. Everything is forgotten when the window closes. | Use a normal window |
| In-app browsers (Instagram, Facebook, LinkedIn links) | Usually yes, or the mic is blocked | Open the page in Safari or Chrome |
| After clearing site data or history | Yes, once | Allow again |

**What about a different web address?**
Permission belongs to one web address only.
- "Allow" given on the test site (`width.20-40-57-182.sslip.io`) doesn't carry over to `shop.ttkprestige.com`, and the other way round.
- Test each address separately.

**What has to be on for the mic to work at all?**
- **The device:** the phone's own mic permission for the browser app must be on. On Android: Settings → Apps → Chrome → Permissions → Microphone. On iPhone: Settings → Safari (or the app) → Microphone.
- **The site:** it must be HTTPS (it is).

## Permission states (what the customer sees)

| State | When | Status line / message | Mic button |
|---|---|---|---|
| **Granted** | Allowed before and the browser kept it | Listens straight away: "Listening… take your time". Nothing is asked. | Lit |
| **Asking** | The browser's Allow / Cancel question is on screen | "Tap Allow to use the microphone…" (never "Listening…") | Not listening yet |
| **Cancelled** | They tapped Cancel; the browser will ask again | "No microphone access. Tap the mic again and choose Allow." | Off |
| **Blocked** | Turned off for the site ("Never allow", or set to Deny) | "Microphone is off for this site." plus a message with the steps for that phone or computer | Off |
| **Revoked** | Allowed, then turned off in settings while the chat is open | Listening stops: "Microphone is off for this site." plus the steps | Off |
| **No microphone** | The device has no mic | "No microphone found on this device. Please type your question." | Off |
| **Busy** | Another app has the mic (a call, a recording) | "The microphone is in use by another app (a call or a recording). Close it, then tap the mic again." | Off |
| **iPhone, asked again** | Allowed on an earlier visit, Safari asks again | Works after Allow; then one tip, shown twice at most: aA → Website Settings → Microphone → Allow | Lit |
| **iPhone Dictation off** | Safari's own recognizer is off | "Speech recognition is off on this iPhone: turn on Settings › General › Keyboard › Enable Dictation, or type your question." | Off |
| **No voice in this browser** | Very old browser, or not HTTPS | No mic button; typing only | — |

Every refusal is logged as `mic_blocked` with the browser's reason, so the testers' phone problems show up in the logs.

## Test cases

### Chrome on a computer or Android

| # | Steps | Expected |
|---|---|---|
| 1 | First visit → mic → **Allow while visiting the site** | While the question is open: "Tap Allow to use the microphone…". After Allow: "Listening…". Voice works. |
| 2 | Close the browser completely, reopen, visit again → mic | **No question.** Listens straight away. |
| 3 | Repeat 2 the next day | Same as 2 |
| 4 | First visit → mic → **Allow this time** → close → visit again → mic | Asked again. This is Chrome's rule for "this time", not a fault. |
| 5 | Mic → **Cancel** (or close the question) | "Tap the mic again and choose Allow". Not "Listening…". Tapping the mic asks again. |
| 6 | Site settings → Microphone → **Block** → mic | "Microphone is off for this site." plus the steps. Following the steps and tapping the mic works. |
| 7 | While listening, set Microphone to **Block** in site settings | Listening stops; the steps are shown |
| 8 | Start a phone or Meet call that uses the mic → mic in the chat | "In use by another app…". End the call → tap the mic → works. |
| 9 | Incognito window → allow → close → new Incognito → mic | Asked again (Incognito forgets) |

### Safari on iPhone

| # | Steps | Expected |
|---|---|---|
| 10 | First visit → mic → **Allow** | "Tap Allow…" while asking, then "Listening…" |
| 11 | Close Safari (swipe away), open, visit again → mic | Safari asks again (Safari's rule). After Allow, the widget shows the tip **once**: aA → Website Settings → Microphone → Allow. |
| 12 | Follow the tip, close Safari, visit again → mic | **No question.** Listens straight away. |
| 13 | aA → Website Settings → Microphone → **Deny** → mic | "Microphone is off for this site." plus the iPhone steps |
| 14 | Mic → **Cancel** | "Tap the mic again and choose Allow" |
| 15 | Open the link from Instagram or WhatsApp → mic | May ask each time or be blocked. Opening it in Safari fixes it. |

### Automated tests (`npm run voice`)

| Test | State covered |
|---|---|
| `scribeMicAsking` | Asking: "Tap Allow…", then listens and answers |
| `scribeMicRevisit` | Granted on an earlier visit: listens at once, no question, no tip |
| `scribeMicCancelled` | Cancelled |
| `scribeMicBlocked` | Blocked, then works once allowed |
| `scribeMicRevoked` | Revoked while listening |
| `scribeMicNoDevice` | No microphone |
| `scribeMicBusy` | Busy, then works |
| `scribeIphoneMicTip` | iPhone asked again: one tip |
