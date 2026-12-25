// The reply language, decided from the customer's words (server.js
// replyLanguage; CONVERSATION-CHECKLIST.md part 1). No AI: node test/language.mjs
import { replyLanguage } from "../server/server.js";

const u = (...turns) => turns.map((content) => ({ role: "user", content }));
const cases = [
  // [what it checks, user turns, options, expected]
  ["1.1 Hindi speech (Devanagari transcript) -> Hinglish", u("मुझे प्रेशर कुकर चाहिए"), { voice: true, spoken: "hindi" }, "hinglish"],
  ["1.2 Hinglish speech written in Devanagari -> Hinglish", u("मुझे कुकर चाहिए पांच लीटर का"), { voice: true, spoken: "hindi" }, "hinglish"],
  ["1.3 Heard as Hindi, written in English letters -> Hinglish", u("mujhe cooker chahiye"), { voice: true, spoken: "hindi" }, "hinglish"],
  ["1.4 English with accent, labelled Hindi, Latin -> English", u("I want a mixer grinder for my kitchen"), { voice: true, spoken: "hindi" }, "english"],
  ["1.4 English written in Devanagari -> English", u("आई वांट मिक्सर ग्राइंडर प्लीज़"), { voice: true, spoken: "hindi" }, "english"],
  ["1.5 'haan' in an English chat stays English", u("I need a pressure cooker", "haan"), { voice: true, spoken: "hindi" }, "english"],
  ["1.5 'theek hai' in an English chat stays English", u("show me an electric kettle", "theek hai"), {}, "english"],
  ["1.6 'yes' after Hinglish stays Hinglish", u("mujhe kettle chahiye", "yes"), { voice: true }, "hinglish"],
  ["1.6 '60 cm' after Hinglish stays Hinglish", u("chimney batao kitchen ke liye", "60 cm"), { voice: true, spoken: "hindi" }, "hinglish"],
  ["1.6 'paanch litre' after Hinglish stays Hinglish", u("pressure cooker chahiye", "paanch litre"), { voice: true, spoken: "hindi" }, "hinglish"],
  ["1.5 'haan 60 cm' in an English chat stays English", u("I need a chimney for my kitchen", "haan 60 cm"), { voice: true, spoken: "hindi" }, "english"],
  ["1.6 '5 litre' after Hinglish stays Hinglish", u("mujhe cooker chahiye", "5 litre"), { voice: true }, "hinglish"],
  ["1.6 'okay' after English stays English", u("I need a non stick fry pan", "okay"), {}, "english"],
  ["1.7 Old Hindi label, now English words -> English", u("mujhe cooker chahiye", "do you have a bigger one in steel"), { voice: true, spoken: "hindi" }, "english"],
  ["1.8 'English mein bolo' switches and stays", u("mujhe cooker chahiye", "English mein bolo", "5 litre"), { voice: true }, "english"],
  ["1.8 'Hindi mein batao' typed -> Hinglish", u("I need a cooker", "Hindi mein batao"), {}, "hinglish"],
  ["1.8 'हिंदी में बताओ' typed -> Hindi script", u("I need a cooker", "हिंदी में बताओ"), {}, "hindi"],
  ["1.8 'talk to me in Tamil' -> Tamil", u("talk to me in Tamil"), {}, "tamil"],
  ["1.9 Menu Hindi -> Hindi", u("कुकर चाहिए"), { chosen: "hindi" }, "hindi"],
  ["1.9 Menu Hindi but a plainly English question -> English", u("which one is the best for a family of four?"), { chosen: "hindi" }, "english"],
  ["1.10 Typed Hindi script -> Hindi script", u("मुझे डीप फ्राई के लिए कढ़ाई चाहिए"), {}, "hindi"],
  ["1.10 Typed Hinglish -> Hinglish", u("mujhe 4 burner chahiye"), {}, "hinglish"],
  ["1.10 Typed English -> English", u("I want a non stick fry pan"), {}, "english"],
  ["1.11 Marathi -> Marathi", u("पाच लोकांसाठी कुकर कोणता घ्यावा?"), {}, "marathi"],
  ["1.11 Marathi by voice -> Marathi", u("मला तीन बर्नरचा गॅस स्टोव्ह हवा आहे"), { voice: true, spoken: "marathi" }, "marathi"],
  ["1.12 Tamil -> Tamil", u("எனக்கு 3 லிட்டர் குக்கர் வேண்டும்"), {}, "tamil"],
  ["1.12 Gujarati -> Gujarati", u("મને કઢાઈ જોઈએ છે"), {}, "gujarati"],
  ["1.12 Tamil speech, short follow-up stays Tamil", u("எனக்கு 3 லிட்டர் குக்கர் வேண்டும்", "ok"), { voice: true, spoken: "tamil" }, "tamil"],
  ["1.6 'yes' after 'dosa tawa batao' stays Hinglish", u("dosa tawa batao", "yes"), { voice: true }, "hinglish"],
  ["'induction pe chalega?' is Hinglish", u("induction pe chalega?"), {}, "hinglish"],
  // The language they started in stays (TTK spec, 24 Dec): fillers and single words don't switch it.
  ["Filler 'a' at the end: 'I am going to a' -> English", u("I am going to a"), { voice: true, spoken: "hindi" }, "english"],
  ["'umm' after English stays English", u("I need a pressure cooker", "umm"), { voice: true, spoken: "hindi" }, "english"],
  ["'ah okay 5 litre' after English stays English", u("I need a pressure cooker", "ah okay 5 litre"), { voice: true }, "english"],
  ["Hindi-script filler 'अ' after English stays English", u("I need a pressure cooker", "अ"), { voice: true, spoken: "hindi" }, "english"],
  ["'umm' after Hinglish stays Hinglish", u("mujhe cooker chahiye", "umm"), { voice: true }, "hinglish"],
  ["'dosa tawa batao' after English stays English", u("I need something for breakfast", "dosa tawa batao"), {}, "english"],
  ["A whole Hinglish sentence after English switches", u("I need a pressure cooker", "mujhe 5 litre wala chahiye"), { voice: true }, "hinglish"],
  ["A whole English sentence after Hinglish switches", u("mujhe cooker chahiye", "which one is best for four people"), { voice: true }, "english"],
  ["Tamil started, 'ok' stays Tamil", u("எனக்கு குக்கர் வேண்டும்", "ok"), { voice: true, spoken: "tamil" }, "tamil"],
  ["First word 'hi' -> English", u("hi"), {}, "english"],
  ["Only heard Hindi, nothing else to go on -> Hinglish", u("ok"), { voice: true, spoken: "hindi" }, "hinglish"],
];

let bad = 0;
for (const [what, msgs, opts, want] of cases) {
  const got = replyLanguage(msgs, opts);
  if (got !== want) bad++;
  console.log(`${got === want ? "ok  " : "FAIL"} ${what}${got === want ? "" : `: got ${got}, want ${want}`}`);
}
console.log(bad ? `\n${bad} of ${cases.length} language checks failed.` : `\nAll ${cases.length} language checks passed.`);
process.exit(bad ? 1 : 0);
