// The fast lane: clear, common product requests ("5 litre cooker for
// induction", "mixer grinder under 4000", "dosa tawa chahiye") are planned here
// by rules instead of by the planner model, which saves the 1.5-2.3 s the
// planner takes before the first word. The answer is still written by the AI,
// from the same store searches the planner would have asked for.
//
// The rules never guess. Every word must be one they know; any other word (a
// model name, another brand, "why", "or", "this", "aur", a gasket, an offer, a
// script other than English letters) returns null, and the request goes to the
// planner exactly as before. So an unusual request is never worse off, only
// slower.

// Kinds of product, longest names first so "rice cooker" isn't read as "cooker".
// query/category: the search the planner would run; addOn: the cross-sell
// search it adds once the need is clear; decides: what must be known before
// recommending (else the sale is still at "discover").
const KINDS = [
  { names: ["rice cookers", "rice cooker"], label: "rice cooker", query: "rice cooker", category: "Rice Cooker", decides: "budget" },
  { names: ["induction cooktops", "induction cooktop", "induction stoves", "induction stove", "induction chulha", "induction plate"], label: "induction cooktop", query: "induction cooktop", category: "Induction Cooktops", decides: "budget", addOn: { query: "fry pan", category: "Fry Pan", induction: true } },
  { names: ["pressure cookers", "pressure cooker", "pressure kukar", "cookers", "cooker", "kukar"], label: "pressure cooker", query: "pressure cooker", category: "Pressure Cookers", decides: "size", addOn: (n) => n.size && { query: `gasket ${n.size} litre`, category: "Accessories > Gaskets" } },
  { names: ["mixer grinders", "mixer grinder", "mixers", "mixer", "mixies", "mixie", "mixi", "mixy"], label: "mixer grinder", query: "mixer grinder", category: "Mixer Grinder", decides: "budget", addOn: { query: "hand blender", category: "Hand Blender" } },
  { names: ["gas stoves", "gas stove", "gas chulha", "gas chulhas", "chulha", "stoves", "stove"], label: "gas stove", query: "gas stove", category: "Gas Stove", decides: "budget", addOn: { query: "non-stick dosa tawa", category: "Dosa Tawa" } },
  { names: ["dosa tawas", "dosa tawa", "dosa tava", "tawas", "tawa", "tava"], label: "tawa", query: "tawa", category: "", decides: "stove", addOn: { query: "fry pan", category: "Fry Pan" } },
  { names: ["kadais", "kadai", "kadhai", "kadhais", "karahi", "kadhayi"], label: "kadai", query: "kadai", category: "Kadai", decides: "stove", addOn: { query: "fry pan", category: "Fry Pan" } },
  { names: ["frying pans", "frying pan", "fry pans", "fry pan", "frypan"], label: "fry pan", query: "fry pan", category: "Fry Pan", decides: "stove", addOn: { query: "kadai", category: "Kadai" } },
  { names: ["electric kettles", "electric kettle", "kettles", "kettle"], label: "electric kettle", query: "electric kettle", category: "Kettles", decides: "" },
  { names: ["air fryers", "air fryer"], label: "air fryer", query: "air fryer", category: "Air Fryer", decides: "" },
  { names: ["otg ovens", "otg oven", "otg"], label: "OTG", query: "otg", category: "OTG", decides: "" },
  { names: ["kitchen chimneys", "kitchen chimney", "chimneys", "chimney"], label: "chimney", query: "chimney", category: "Chimney", decides: "budget" },
  { names: ["sandwich makers", "sandwich maker"], label: "sandwich maker", query: "sandwich maker", category: "Sandwich Maker", decides: "" },
  { names: ["hand blenders", "hand blender"], label: "hand blender", query: "hand blender", category: "Hand Blender", decides: "" },
];
const COOKWARE = new Set(["pressure cooker", "tawa", "kadai", "fry pan"]);

const MATERIALS = [
  [/\b(stainless steel|steel|ss)\b/, "stainless steel"],
  [/\bhard anodi[sz]ed\b/, "hard anodised"],
  [/\b(tri-?ply)\b/, "triply"],
  [/\b(aluminium|aluminum)\b/, "aluminium"],
  [/\b(non-? ?stick)\b/, "non-stick"],
  [/\bceramic\b/, "ceramic"],
  [/\bcast iron\b|\biron (?=tawa|tava|kadai|kadhai|pan|skillet)|\blohe (?:ki|ka) (?=tawa|tava|kadai|kadhai)/, "cast iron"],
];

const WORDS_FOR_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7 };
const PEOPLE = /\b(?:for|family of|we are|hum|ham)?\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|ek|do|teen|chaar|char|paanch|panch|chhe|chhah|saat)\s*(?:people|persons?|members?|log|logon|logo)\b/;
// "a family of four", "we are 4", "4 of us": the household with no "people" after it
// (a cooker for "a family of four" was answered "How many people do you cook for?").
const HOUSEHOLD = /\b(?:family of|we are|we're|there are)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight)\b(?!\s*(?:l|ltr|ltrs|litres?|liters?|cm|w|watts?|burners?|k|rs|rupees)\b)|\b(\d{1,2}|two|three|four|five|six|seven|eight) of us\b/;
const SIZE = /\b(\d{1,2}(?:\.\d)?)\s*-?\s*(?:l|ltr|ltrs|litre|litres|liter|liters)\b/;
// "teen litre", "five litre": the size in words, as a number.
const SIZE_WORDS = new RegExp(`\\b(${Object.keys(WORDS_FOR_NUMBERS).join("|")})\\s*-?\\s*(ltrs?|litres?|liters?)\\b`, "g");
const sizeInDigits = (t) => t.replace(SIZE_WORDS, (m, w, u) => `${WORDS_FOR_NUMBERS[w]} ${u}`);
const CM = /\b(\d{2})\s*-?\s*cm\b/;
const WATTS = /\b(\d{3,4})\s*-?\s*(?:w|watt|watts)\b/;
const BURNERS = /\b([2-5]|two|three|four|five)\s*-?\s*burners?\b/;
const BUDGET = [
  /\b(?:under|below|within|less than|upto|up to|max|maximum|budget(?: is| of)?|around)\s*(?:rs\.?|inr|₹)?\s*(\d[\d,]*)\s*(k)?\b(?:\s*(?:rs|rupees|rupaye|rupay))?/,
  /(?:rs\.?|₹)?\s*\b(\d[\d,]*)\s*(k)?\s*(?:rs|rupees|rupaye|rupay)?\s*(?:tak|ke andar|ke under|se kam|ke neeche|ke niche|ka budget|budget)\b/,
];
const CHEAPEST = /\b(cheapest|cheap|lowest price|low price|sasta|sasti|saste|price|prices|cost|rate)\b/;
const INDUCTION = /\b(?:for|on|to use on|ke liye|wala|wali)?\s*induction\b/;
const GAS = /\b(?:for|on)?\s*gas\b/;

// Words that carry no need of their own: requests, fillers, Hinglish glue.
const KNOWN = new Set(`i i'm im am we we're are want wanted need needed looking look searching search for a an the some any me my our us show suggest recommend
please pls plz can you could would like to buy get purchase which what is one ones best good great nice top quality do have has there available in with of on
family people person persons members member home house kitchen cooking daily use size good hi hello hey ok okay so just electric burner burners litre litres
liter liters l ltr ltrs cm w watt watts rs inr rupees rupaye rupay k under below within less than upto up max maximum budget around price prices cost rate
cheap cheapest lowest low sasta sasti saste mujhe muje mujhko hume humein hamein hum ham ek koi chahiye chaiye chahie chaahiye chahte chahta chahti dikhao dikha
dikhaiye batao bataiye bataye suggest karo kijiye kariye ke ka ki liye lie wala wali wale hai hain kya acha accha achha achchha badhiya sabse bahut apne mere mera
meri hamare ghar log logon logo tak andar se kam neeche niche pe par induction gas dosa two three four five six seven eight one ek do teen char chaar paanch panch
chhe chhah saat`.split(/\s+/));
// Words a sentence can't end on: the customer is still talking.
const JOINERS = new Set("for of with a an the my our under below within and or but to in on from ke ka ki mere mera meri aur ya lekin".split(" "));

// The needs a message states, from any user turn.
export function needsIn(text) {
  const t = ` ${sizeInDigits(text.toLowerCase())} `;
  const n = {};
  const p = t.match(PEOPLE);
  const h = p ? null : t.match(HOUSEHOLD);
  if (p) n.people = WORDS_FOR_NUMBERS[p[1]] ?? Number(p[1]);
  else if (h) n.people = WORDS_FOR_NUMBERS[h[1] ?? h[2]] ?? Number(h[1] ?? h[2]);
  const s = t.match(SIZE);
  if (s) n.size = Number(s[1]);
  for (const re of BUDGET) {
    const b = t.match(re);
    if (b) { n.budget = Number(b[1].replace(/,/g, "")) * (b[2] ? 1000 : 1); break; }
  }
  if (INDUCTION.test(t) && !/\binduction (cooktop|stove|chulha|plate)/.test(t)) n.stove = "induction";
  else if (GAS.test(t) && !/\bgas (stove|chulha)/.test(t)) n.stove = "gas";
  for (const [re, m] of MATERIALS) if (re.test(t)) { n.material = m; break; }
  return n;
}

export function kindIn(text) {
  for (const k of KINDS) for (const name of k.names) {
    const re = new RegExp(`\\b${name.replace(/ /g, "\\s+")}\\b`);
    if (re.test(text)) return { kind: k, rest: text.replace(re, " ") };
  }
  return null;
}

// The questions the fast lane's replies end with (fastreply.js), so the answer
// to one is understood as a follow-up, and the closes that ask "this one?",
// where a plain yes means they'll take it.
export const ASKS = {
  size: { en: "How many people do you usually cook for?", hi: "Ghar mein kitne log hain?" },
  stove: { en: "Do you cook on gas or induction?", hi: "Aap gas pe banate hain ya induction pe?" },
  budget: { en: "What budget do you have in mind?", hi: "Aapka budget kitna hai?" },
};
export const TAKE_IT = ["Shall we go with this one?", "Does that sound right for you?", "Sound good?", "Yeh theek rahega?", "Yeh chalega?"];
export const CLOSES = {
  en: ["If it suits you, tap Add to cart on the card. Want to see another option?", "You can add it from the card right here. Shall I show you a different one too?", "Tap the card to add it to your cart, or tell me if you'd like something else."],
  hi: ["Pasand aaye toh card pe Add to cart dabaiye, ya koi aur option dikhaun?", "Theek lage toh card se cart mein daal dijiye. Kuch aur dekhna hai?", "Card pe Add to cart dabake le sakte hain. Koi aur size ya model dekhna hai?"],
  // Spoken: only "this one?" questions, so a plain yes clearly means they'll take it.
  voiceEn: TAKE_IT.slice(0, 3),
  voiceHi: TAKE_IT.slice(3),
};
const ALL_CLOSES = Object.values(CLOSES).flat();
// "I'll take it", "le lunga", "this one": they've decided.
const READY = /^(?:(?:ok|okay|haan|ha|ji|yes|theek hai|thik hai|sure|great|perfect|accha|achha)\s+)*(?:i'?ll take (?:it|this|this one|that one)|i will take (?:it|this)|i want this(?: one)?|this one|book it|order it|add it|le lunga|le lungi|le lenge|le leta hoon|le leti hoon|yahi chahiye|yehi chahiye|yahi lunga|chalega)(?:\s+(?:please|pls|ji|then))?$/;
// A plain yes, which means "I'll take it" only after "Shall we go with this one?".
const YES = /^(?:yes|yeah|yep|ok|okay|sure|haan|haan ji|ha|ji|ji haan|theek hai|thik hai|perfect|great|done|chalega|bilkul)(?:\s+(?:please|pls|ji|sure))?$/;
const ANSWER_NUMBER = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|ek|do|teen|chaar|char|paanch|panch|chhe|chhah|saat)";

// A plan like the planner's ({done, searches, policy, shopper, stage,
// objection}), or null to use the planner. userTurns: what the customer typed
// or said, oldest first, the latest last (without notes the server adds).
// lastReply: the assistant's previous reply, for follow-ups.
// Hindi speech comes back from the listener in Devanagari ("मुझे पांच लीटर का कुकर
// चाहिए"), and went to the planning step (a second or more) even when it's a plain
// request the fast lane answers at once in English letters. Everyday shopping words
// are written the Hinglish way first; a message with any other Devanagari word is
// left as it is, so it still goes to the planner. Nuktas are dropped (ज़/ज, ढ़/ढ).
const DEV_WORDS = Object.fromEntries(Object.entries({
  "मुझे": "mujhe", "मुझको": "mujhko", "हमें": "hume", "हमको": "humko", "मेरे": "mere", "मेरा": "mera", "मेरी": "meri", "हमारे": "hamare",
  "चाहिए": "chahiye", "चाहिये": "chahiye", "चाहिएं": "chahiye", "एक": "ek", "कोई": "koi", "अच्छा": "accha", "अच्छी": "accha", "अच्छे": "accha", "बढ़िया": "badhiya", "बढिया": "badhiya",
  "सबसे": "sabse", "सस्ता": "sasta", "सस्ती": "sasti", "सस्ते": "saste", "दिखाओ": "dikhao", "दिखाइए": "dikhaiye", "दिखाइये": "dikhaiye", "बताओ": "batao", "बताइए": "bataiye", "बताइये": "bataiye",
  "के": "ke", "का": "ka", "की": "ki", "को": "ko", "लिए": "liye", "लिये": "liye", "वाला": "wala", "वाली": "wali", "वाले": "wale", "है": "hai", "हैं": "hain", "क्या": "kya", "कौनसा": "which", "कौनसी": "which",
  "में": "mein", "पर": "par", "पे": "pe", "तक": "tak", "से": "se", "कम": "kam", "नीचे": "neeche", "अंदर": "andar", "अन्दर": "andar", "घर": "ghar", "लोग": "log", "लोगों": "logon", "बहुत": "bahut",
  "दो": "do", "तीन": "teen", "चार": "char", "पांच": "paanch", "पाँच": "paanch", "छह": "chhe", "छः": "chhe", "सात": "saat", "आठ": "eight",
  "लीटर": "litre", "लिटर": "litre", "वाट": "watt", "बर्नर": "burner", "रुपये": "rupaye", "रुपए": "rupaye", "रुपया": "rupaye", "सेंटीमीटर": "cm",
  "प्रेशर": "pressure", "कुकर": "cooker", "मिक्सर": "mixer", "ग्राइंडर": "grinder", "मिक्सी": "mixie", "कढ़ाई": "kadai", "कढाई": "kadai", "कड़ाही": "kadai", "कढ़ाही": "kadai",
  "तवा": "tawa", "तावा": "tawa", "डोसा": "dosa", "दोसा": "dosa", "गैस": "gas", "चूल्हा": "chulha", "स्टोव": "stove", "इंडक्शन": "induction", "केतली": "kettle", "केटल": "kettle", "इलेक्ट्रिक": "electric",
  "कुकटॉप": "cooktop", "चिमनी": "chimney", "फ्राई": "fry", "पैन": "pan", "स्टील": "steel", "स्टेनलेस": "stainless", "नॉन": "non", "स्टिक": "stick", "नॉनस्टिक": "non-stick",
}).map(([k, v]) => [k.normalize("NFC").replace(/\u093C/g, ""), v]));
export function romanHindi(text) {
  const t = String(text).normalize("NFC").replace(/\u093C/g, "");
  if (!/[\u0900-\u097F]/.test(t)) return text;
  let unknown = false;
  const out = t.replace(/[\u0900-\u097F]+/g, (w) => {
    const r = DEV_WORDS[w.replace(/[।॥]/g, "")];
    if (r === undefined && !/^[।॥]+$/.test(w)) unknown = true;
    return r ?? " ";
  }).replace(/\s+/g, " ").trim();
  return unknown ? text : out;
}

export function fastPlan(userTurns, { spoken = "", lastReply = "" } = {}) {
  userTurns = userTurns.map((t) => romanHindi(t));
  const latest = String(userTurns.at(-1) ?? "").trim();
  if (!latest || latest.length > 120) return null;
  if (spoken && !/^(english|hindi)$/i.test(spoken)) return null; // the rules speak English and Hinglish only
  if (/[^\x00-\x7F₹]/.test(latest)) return null; // another script
  // Punctuation goes, but not the point in "7.5 litre".
  const text = sizeInDigits(latest.toLowerCase().replace(/[?!,]+|\.(?!\d)/g, " ").replace(/\s+/g, " ").trim());
  const last = String(lastReply).trim();

  // They've decided, right after a fast reply: the closing reply (fastreply.js).
  if (ALL_CLOSES.some((c) => last.endsWith(c)) && (READY.test(text) || (YES.test(text) && TAKE_IT.some((c) => last.endsWith(c))))) {
    const all = needsIn(userTurns.join(" \n "));
    return { done: true, searches: [], policy: "", shopper: shopperFrom(all, kindIn(String(userTurns.slice(0, -1).reverse().find((t) => kindIn(String(t).toLowerCase())) ?? "").toLowerCase())?.kind), stage: "ready", objection: "", fast: true, ready: true };
  }
  // The answer to the question a fast reply just asked ("4", "gas pe", "5000
  // tak"): the earlier request with this detail added.
  const asked = Object.entries(ASKS).find(([, q]) => last.endsWith(q.en) || last.endsWith(q.hi))?.[0];
  if (asked && !kindIn(text)) {
    const before = userTurns.slice(0, -1).reverse().find((t) => kindIn(String(t).toLowerCase()));
    if (!before || /[^\x00-\x7F₹]/.test(before)) return null;
    let answer = "";
    if (asked === "size") {
      const n = text.match(new RegExp(`^(?:(?:we are|we're|hum|ham|total|about)\\s+)?${ANSWER_NUMBER}(?:\\s+(?:hain|hai|log|logon|people|persons|members|of us|ka family|family))*$`));
      const l = text.match(SIZE);
      answer = n ? `for ${n[1]} people` : l && text.replace(SIZE, "").trim() === "" ? `${l[1]} litre` : "";
    } else if (asked === "stove") {
      const m = text.match(/^(?:on |for )?(gas|induction)(?: (?:pe|par|stove|chulha|hai|pe banate hain|par banate hain))*$/);
      answer = m ? `for ${m[1]}` : "";
    } else if (asked === "budget") {
      const m = text.match(/^(?:around |about |under |below |within |max |upto |up to )?(?:rs\.? ?|₹ ?)?(\d[\d,]*)\s*(k)?(?: (?:rs|rupees|tak|ke andar|max|maximum))*$/);
      answer = m ? `under ${m[1]}${m[2] ? "k" : ""}` : "";
    }
    if (!answer) return null;
    return planFor(`${String(before).toLowerCase().replace(/[?!,]+|\.(?!\d)/g, " ").replace(/\s+/g, " ").trim()} ${answer}`, [...userTurns.slice(0, -1), `${before} ${answer}`]);
  }

  const words = text.split(" ");
  if (words.length > 14 || JOINERS.has(words.at(-1))) return null;
  // What they own or already use ("I have an induction cooktop", "mere paas
  // gas stove hai") describes their kitchen, not what they want: the planner.
  if (/\b(i|we)\s+(have|has|own|use|got|bought|already)\b|\b(mere|mera|hamare|humare) paas\b|\balready\b|\bpurana\b|\bold\b/.test(text)) return null;
  const found = kindIn(text);
  // A follow-up about the same kind of product carries earlier needs (the
  // planner keeps the family size from three turns ago): the planner.
  if (found && userTurns.slice(0, -1).some((t) => kindIn(String(t).toLowerCase())?.kind === found.kind)) return null;
  return planFor(text, userTurns);
}

function shopperFrom(all, kind) {
  const shopper = kind ? { for: kind.label } : {};
  if (all.people) shopper.people = all.people;
  if (all.stove) shopper.stove = all.stove;
  if (all.budget) shopper.budget = all.budget;
  if (all.material) shopper.prefers = all.material;
  return shopper;
}

// The plan for one clear request (text: lower case, no punctuation).
function planFor(text, userTurns) {
  const found = kindIn(text);
  if (!found) return null;
  const { kind } = found;
  // "induction cooker" may mean a cooktop or a cooker for induction: the planner decides.
  if (kind.label === "pressure cooker" && /\binduction\s+cookers?\b/.test(text) && !/\bpressure\b/.test(text)) return null;
  // Two kinds in one request ("cooker and kadai", "gas stove tawa"): the planner.
  if (kindIn(found.rest)) return null;
  // Every other word must be known; numbers only as sizes, people, watts or budgets.
  const leftover = found.rest
    .replace(new RegExp(PEOPLE.source, "g"), " ").replace(new RegExp(HOUSEHOLD.source, "g"), " ").replace(new RegExp(SIZE.source, "g"), " ").replace(new RegExp(CM.source, "g"), " ")
    .replace(new RegExp(WATTS.source, "g"), " ").replace(new RegExp(BURNERS.source, "g"), " ")
    .replace(new RegExp(BUDGET[0].source, "g"), " ").replace(new RegExp(BUDGET[1].source, "g"), " ")
    .replace(/\bglass top\b/g, " ")
    .replace(new RegExp(MATERIALS.map(([re]) => re.source).join("|"), "g"), " ")
    .split(/\s+/).filter((w) => w && !KNOWN.has(w));
  if (leftover.length) return null;

  const now = needsIn(text);
  const t = ` ${text} `;
  // Search: the kind with what this message asks for.
  const search = { query: kind.query, category: kind.category };
  let size = now.size;
  if (!size && now.people && kind.label === "pressure cooker") size = now.people <= 2 ? 3 : now.people === 3 ? 3.5 : now.people === 4 ? 5 : now.people <= 6 ? 7.5 : 10;
  if (size && kind.label === "pressure cooker") { search.query = `pressure cooker ${size} litre`; search.size_litres = size; }
  else if (size) search.size_litres = size;
  if (kind.label === "tawa" && /\bdosa\b/.test(t)) { search.query = "dosa tawa"; search.category = "Dosa Tawa"; }
  const cm = t.match(CM);
  if (cm) search.query += ` ${cm[1]} cm`;
  const w = t.match(WATTS);
  if (w) search.query = `${search.query} ${w[1]}W`;
  const burners = t.match(BURNERS);
  if (burners && kind.label === "gas stove") search.query = `${WORDS_FOR_NUMBERS[burners[1]] ?? burners[1]} burner gas stove`;
  if (/\bglass top\b/.test(t) && kind.label === "gas stove") search.query = `glass top ${search.query}`;
  if (now.material) search.material = now.material;
  if (now.stove === "induction" && COOKWARE.has(kind.label)) search.induction = true;
  if (now.budget) search.max_price = now.budget;
  if (CHEAPEST.test(t) && !now.budget) search.sort = "price_low_to_high";
  if (!search.category) delete search.category;

  // What the salesperson knows so far, from every turn.
  const all = needsIn(userTurns.join(" \n "));
  const shopper = shopperFrom(all, kind);
  const known = { size: size || all.people, budget: now.budget || w || burners, stove: all.stove || kind.label === "pressure cooker" };
  const stage = kind.decides && !known[kind.decides] ? "discover" : "choose";

  const searches = [search];
  const addOn = typeof kind.addOn === "function" ? kind.addOn({ size }) : kind.addOn;
  // The add-on suits the same stove: a fry pan for an induction kadai works on induction.
  if (stage === "choose" && addOn) searches.push(search.induction && !addOn.induction && COOKWARE.has(kind.label) ? { ...addOn, induction: true } : addOn);
  return { done: true, searches, policy: "", shopper, stage, objection: "", fast: true };
}
