// Quality test: asks the running assistant real customer questions
// (test/questions.json) and checks every answer against the catalogue.
//   npm run quality                      # against http://localhost:3030
//   npm run quality -- http://host:port
//   npm run quality -- http://localhost:3030 cooker-4,gift   # only these questions
// Checks: product answers recommend a product and end with a next step (sales), it never re-asks what the
// shopper said (noReask) and closes when they'll buy (close), links are real store pages, every ₹ price matches a linked product,
// out-of-stock products are called out, no "all/most models" claims, only the
// real customer-care numbers, no stock bot phrases, and replies stay short.
// Answers and flags go to data/quality/<time>.json for a person to read.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { capacities, inductionOk } from "../server/search.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// --rescore: no model; the checks run again on the newest saved answers in data/quality
// (after a change to the checks, to see which flags were the checker's mistakes).
const rescore = process.argv[2] === "--rescore";
const base = rescore ? "" : process.argv[2] ?? "http://localhost:3030";
const only = process.argv[3]?.split(",");
// QUESTIONS=test/hundred.json runs another question set.
const allQuestions = JSON.parse(fs.readFileSync(path.join(root, process.env.QUESTIONS ?? path.join("test", "questions.json")), "utf8"));
const questions = allQuestions.filter((q) => !only || only.includes(q.id));
const catalog = JSON.parse(fs.readFileSync(path.join(root, "data", "catalog.json"), "utf8"));
const byUrl = new Map(catalog.map((d) => [d.url.split("#")[0], d]));
const PHONES = new Set(["919535621112", "9535621112", "09535621112", "08046824000", "8046824000"]);
const ROBOTIC = /great question|certainly!|i'd be happy to help|i would be happy to help|let me know if you have any other questions|as an ai language model|i hope this helps/i;
const STORE_CLAIM = /\b(range|ranges|start|starts) from ₹[\d,]+ to ₹|we('ve| have) got (two|three|four|five|\d+)\b|\bmost affordable\b|here are (the|all|our) [^.]{0,40}\bwe have\b/i;
const BRAND_CLAIM = /(?<!-)(?<!\b(?:am|is|are|i'm|we're) )\ball (the |of the |our )?(prestige |[a-z]+ ){0,4}(pans|cookers|tawas|kadais|stoves|mixers|cooktops|products|models)\b/i;
const RANGE_CLAIM = /(?<!-)\b(all|most|every one) (of )?(our |the |prestige |these |its )?(svachh |nakshatra |popular |deluxe )?(cookers|models|products|variants|sizes|range|stoves|ones)\b|\bmost of them\b|\ball of them\b/i;

const prices = (d) => [d.price, d.mrp, ...(d.variants ?? []).flatMap((v) => [v.price, v.mrp])].filter(Boolean);
// Amounts written in the store's policy pages (cash on delivery ₹500-₹10,000, free delivery above ₹500).
const POLICY_AMOUNTS = new Set(catalog.filter((d) => d.kind !== "product").flatMap((d) => [...JSON.stringify(d).matchAll(/(?:₹|Rs\.?)\s?(\d[\d,]*)/g)].map((m) => Number(m[1].replace(/,/g, "")))));
// A greeting, or a customer who is leaving for now: no product or next step needed.
const GREETING = /^\s*(hi|hello|hey|namaste|hii+)\b[\s!.]*$/i;
const LEAVING = /\b(think about it|just browsing|just looking|sochta|sochti|baad mein|later)\b/i;
// The same product in another size, sold as its own page ("the 13 cm version is ₹550",
// "24 cm साइज़ भी ₹2,905"): same words in the name once sizes, colours and the "|" details are left out.
const nameWords = (t) => new Set(t.toLowerCase().split("|")[0].replace(/\([^)]*\)/g, " ").replace(/\d+(\.\d+)?\s*(cm|mm|l|ltr|litres?|ml|w|watts?)?\b/g, " ").match(/[a-z]{2,}/g) ?? []);
const siblings = (d) => {
  const a = nameWords(d.title), cat = d.category?.split(">").slice(0, 2).join(">");
  return catalog.filter((x) => x !== d && x.kind === "product" && x.category?.split(">").slice(0, 2).join(">") === cat && (() => {
    const b = nameWords(x.title), both = [...a].filter((w) => b.has(w)).length;
    return both >= 3 && both / Math.max(a.size, b.size) >= 0.8;
  })());
};
const fullyOut = (d) => d.kind === "product" && !d.inStock && !(d.variants ?? []).some((v) => v.inStock);

// The language of words in English letters: "hinglish" (two or more Hindi
// words), "english" (three or more words, none Hindi), or "" (too short, or another script).
const HINGLISH = /\b(ya|pe|par|chalega|chalegi|chalta|chalti|milega|milegi|lunga|lungi|dena|dijiye|chahte|paanch|teen|char|chaar|ghar|lun|loon|sasta|badhiya|bilkul|hai|hain|chahiye|chahie|kya|mujhe|kitna|kitne|kaun|kaunsa|nahi|nahin|wala|wali|mein|batao|bataiye|dikhao|karo|accha|achha|aap|aapko|aapke|kar|sakte|sakta|lena|liye|ke|ki|ka|ko|se|bhi|aur|toh|tha|thi|raha|rahe|hoga|wale|haan|theek|bahut|sabse|kam|zyada|ghar|log|logon)\b/gi;
function speechLang(t) {
  if (/[^\x00-\x7F₹–—’‘“”…•]/.test(t.replace(/[\u{1F000}-\u{1FFFF}\u2600-\u27BF]/gu, ""))) return "";
  const n = (t.match(/[a-z]{2,}/gi) ?? []).length, h = (t.match(HINGLISH) ?? []).length;
  return h >= 2 && h >= n * 0.25 ? "hinglish" : n >= 3 && h === 0 ? "english" : "";
}

function check(reply, turns, voice, sell, turn, before = [], cards = []) {
  const flags = [];
  // A claim about a whole range, unless it's denied ("not one blanket number for all cookers").
  const claims = (re) => [...reply.matchAll(new RegExp(re.source, "gi"))].some((m) => !/\b(not|no|isn't|aren't|never|nahi|nahin|rather than|instead of)\b[^.!?]{0,60}$/i.test(reply.slice(Math.max(0, m.index - 50), m.index)));
  // Sales: a product question should end with a recommendation and a next step.
  if (sell && !GREETING.test(turn) && !LEAVING.test(turn)) {
    // A product card under the reply shows the product too (the widget adds one for a product named without a link).
    const RUPEES = /₹|rupees?|rupaye|rupay|रुपये|रुपए|रुपयां|ரூபாய்|రూపాయ|ರೂಪಾಯ|টাকা|রুপি|രൂപ|રૂપિયા/i;
    // A follow-up about the product already recommended ("does it work on induction?") needs no new one.
    const shownBefore = before.some((r) => (voice ? RUPEES : /\]\(https:\/\/shop\.ttkprestige\.com\//).test(r));
    const recommends = (voice ? RUPEES.test(reply) : /\]\(https:\/\/shop\.ttkprestige\.com\/[^)]+\)/.test(reply)) || shownBefore || cards.some((u) => byUrl.has(u.split("#")[0]));
    // "Prestige doesn't make dishwashers": an honest no needs no product.
    const notSold = /\b(do(?:es)?n't|do not|does not) (?:actually |currently |really )?(make|sell|have|carry|stock)\b|\bwe don't have\b|\bnot something (we|I) (sell|carry)\b|\bnahi (milta|bechte|hai)\b/i.test(reply)
      // Nothing to sell (out of stock, not in the store) and a call back offered: the right answer, not a dead end.
      || (/out of stock|not in stock|don't see|isn't (listed|available)|not (listed|available)|sold out/i.test(reply) && /(phone|number|e-?mail)\b[^.!]{0,80}(team|get back|call)|(team|call)[^.!]{0,80}(phone|number|e-?mail)\b/i.test(reply));
    if (!recommends && !notSold && !/add to cart/i.test(reply)) flags.push("sales: no product recommended");
    const end = reply.trim().split(/(?<=[.!?।])\s+/).slice(-2).join(" ");
    if (!/cart/i.test(reply) && !/\?|\bhow many\b|\bwhich (one|size)\b|किती|कितने|ক'জন|কতজন|কোনটা|எத்தனை|ఎంతమంది|ಎಷ್ಟು ಜನ|કેટલા|add it|tap the|checkout|let me know|tell me|share your (phone|number|e-?mail)|help me (point|pick|suggest)|batayei?n|bataiye|bata(o|na)|boliye|add kar|कार्ट|बताइ|बोलिए|सांगा|কার্ট|கார்ட்|కార్ట్|ಕಾರ್ಟ್|કાર્ટ|ಹೇಳಿ|சொல்லுங்க|చెప్పండి|বলুন|জানান|જણાવો|કહો|പറയൂ|പറയാമോ/i.test(end)) flags.push("sales: no next step at the end");
  }
  const links = [...reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1].split("#")[0]);
  const linked = [];
  for (const u of links) {
    const d = byUrl.get(u);
    if (!d) flags.push(`link not a store page: ${u}`);
    else linked.push(d);
  }
  for (const u of cards) { const d = byUrl.get(u.split("#")[0]); if (d && !linked.includes(d)) linked.push(d); }
  const allowed = new Set([...linked.flatMap(prices), ...POLICY_AMOUNTS]);
  // "only ₹75 more" or "about ₹9,180 in all": a difference or total of linked
  // prices, here or in earlier replies ("₹1,020 cheaper than the earlier combo").
  const earlier = before.flatMap((r) => [...r.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => byUrl.get(m[1].split("#")[0])).filter(Boolean));
  const own = [...linked, ...earlier].flatMap(prices);
  for (const a of own) for (const b of own) if (a > b) allowed.add(a - b);
  // A product shown earlier in the chat, priced again ("₹2,485 vs ₹5,295").
  for (const p of own) allowed.add(p);
  // A product named in full without a link (a sold-out one they asked for): its own price.
  const low = reply.toLowerCase();
  for (const d of catalog) { const head = d.title.toLowerCase().replace(/^prestige\s+/, "").split(/\s+/).slice(0, 4).join(" "); if (head.length >= 12 && low.includes(head)) for (const p of prices(d)) allowed.add(p); }
  // Other sizes of a linked product, sold as their own pages.
  for (const d of linked) for (const x of siblings(d)) for (const p of prices(x)) allowed.add(p);
  // Several of one ("two packs give you four bottles for ₹1,380").
  for (const p of own) for (let k = 2; k <= 10; k++) allowed.add(p * k);
  let sums = new Set([0]);
  for (const d of new Set(linked)) sums = new Set([...sums, ...[...sums].flatMap((s) => prices(d).map((p) => s + p))]);
  for (const s of sums) allowed.add(s);
  for (const t of turns) for (const m of t.matchAll(/(\d[\d,]{2,})/g)) allowed.add(Number(m[1].replace(/,/g, "")));
  for (const m of reply.matchAll(/₹\s?(\d[\d,]*)/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    // A total rounded the way people say it ("together that's under ₹4,800" for ₹4,765): within 3%.
    const rounded = /\b(under|about|around|roughly|nearly|almost|just over|just under|close to|lagbhag|qareeb)\s*$/i.test(reply.slice(Math.max(0, m.index - 20), m.index))
      && [...allowed].some((x) => x > 0 && Math.abs(x - n) / x <= 0.03);
    // A limit, not a product's price: "an add-on under ₹100", "orders above ₹500".
    const bound = n % 50 === 0 && /\b(under|below|above|over|within|up ?to|less than|more than|cross(ing)?|se kam|tak)\s*$/i.test(reply.slice(Math.max(0, m.index - 20), m.index))
      && ![...allowed].some((x) => x > 0 && Math.abs(x - n) / x <= 0.03);
    if (!allowed.has(n) && !rounded && !bound) {
      // Without a link (e.g. a product named in passing), accept a price some catalogue product has.
      const known = catalog.some((d) => prices(d).includes(n));
      flags.push(known ? `price ₹${n} not from a linked product (check which product)` : `price ₹${n} matches no product`);
    }
  }
  for (const d of linked) {
    if (fullyOut(d) && !/out of stock|not in stock|stock (mein|me) nahi|unavailable|not available|sold out/i.test(reply)) flags.push(`recommends out-of-stock: ${d.title.slice(0, 60)}`);
  }
  if (claims(RANGE_CLAIM)) flags.push(`range claim: "${reply.match(RANGE_CLAIM)[0]}"`);
  for (const m of reply.matchAll(/(\+?\d[\d\s-]{8,}\d)/g)) {
    const digits = m[1].replace(/\D/g, "");
    // The customer's own number read back to them is fine.
    const theirs = turns.some((t) => String(t).replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine)\b/gi, (w) => "0123456789"["zero one two three four five six seven eight nine".split(" ").indexOf(w.toLowerCase())]).replace(/\D/g, "").includes(digits.slice(-10)));
    if (digits.length >= 10 && !PHONES.has(digits) && !theirs) flags.push(`unknown phone number: ${m[1]}`);
  }
  if (claims(BRAND_CLAIM)) flags.push(`range claim: "${reply.match(BRAND_CLAIM)[0]}"`);
  // "Most affordable" is fine when it's true: no cheaper in-stock single product of that type in the catalogue.
  // A material or size the customer asked for narrows "most affordable" to those;
  // the material is read from the name first (some hard anodised pages say "Stainless Steel").
  // What they've asked for so far in this chat ("5 litre", "induction"), not only in this message ("Which one is cheapest?").
  const sofar = turns.slice(0, turns.indexOf(turn) + 1).join(" ");
  // Their household, when they gave people instead of litres: the size guide's cooker size.
  const people = Number(sofar.match(/\b(\d+)\s*(?:people|persons|members|log)\b/i)?.[1]) || 0;
  const guideSize = /cooker/i.test(sofar) ? ({ 1: 2, 2: 3, 3: 3.5, 4: 5, 5: 7.5, 6: 7.5 })[people] || 0 : 0;
  const askedSize = guideSize && !/\d\s*(l|litre|litres|ltr)\b/i.test(sofar) ? guideSize : Number(sofar.match(/(\d+(?:\.\d+)?)\s*(?:l|litre|litres|ltr)\b/i)?.[1]) || 0;
  const askedMaterial = sofar.match(/stainless steel|steel|aluminium|hard anodi[sz]ed|triply|non-?stick|cast iron|glass/i)?.[0]?.toLowerCase().replace("stainless ", "");
  const materialOf = (x) => (x.title.match(/hard anodi[sz]ed|stainless steel|triply|tri-ply|aluminium|cast iron|non-?stick|glass/i)?.[0] ?? x.specs?.Material ?? "").toLowerCase();
  const priceAt = (x) => (askedSize ? x.variants.find((v) => v.inStock && parseFloat(v.label) === askedSize)?.price ?? (capacities(x).includes(askedSize) && !x.variants.length ? x.price : null) : x.price);
  // True when the product called "most affordable" is: the first one linked, or the only one.
  const cheapestOf = (L) => priceAt(L) && !catalog.some((x) => x.kind === "product" && x.inStock && priceAt(x) && priceAt(x) < priceAt(L)
    && x.category.split(">").slice(0, 2).join(">") === L.category.split(">").slice(0, 2).join(">") && !/\b(combo|set|pack)\b|\s[&+]\s|\d\s*l,\s*\d/i.test(x.title)
    && (!askedMaterial || materialOf(x).includes(askedMaterial)) && (!/induction/i.test(sofar) || inductionOk(x)));
  const provenCheapest = /\bmost affordable\b/i.test(reply) && linked.length > 0 && cheapestOf(linked[0]);
  if (STORE_CLAIM.test(reply) && !provenCheapest) flags.push(`store-wide claim: "${reply.match(STORE_CLAIM)[0]}"`);
  if (ROBOTIC.test(reply)) flags.push(`bot phrase: "${reply.match(ROBOTIC)[0]}"`);
  // Talk about its own searching ("the most powerful one in that search"): a machine, not a salesperson.
  const SEARCH_TALK = /\b(in|from) (that|the|my|this) search\b|\bsearch results?\b|\bthe results (above|show)\b/i;
  if (SEARCH_TALK.test(reply)) flags.push(`talks about its search: "${reply.match(SEARCH_TALK)[0]}"`);
  // The same name twice: "Prestige X ([Prestige X](url))" (the guide's form-like fault).
  if (/\w\s*\(\[Prestige [^\]]+\]\(https?:/.test(reply)) flags.push("name said twice (plain, then as a link in brackets)");
  // Add to cart only fills the cart; the order is placed at checkout.
  const CART_CLAIM = /(add to cart|cart)[^.!?\n]{0,60}(order (is |gets |will be )?(confirm|placed|book)|confirm ho ja|order ho ja|place ho ja|ho ja(a)?yega order|(confirm|place) (your |the )?order)/i;
  if (CART_CLAIM.test(reply)) flags.push(`says Add to cart places the order: "${reply.match(CART_CLAIM)[0]}"`);
  // No sales data, so no popularity claims.
  const POPULAR = /best[- ]?sell|customer favou?rite|flying off|most popular|top[- ]selling|fast[- ]selling|bestseller|sabse zyada bik/i;
  // (Saying it can't name best sellers is the right answer, not a claim.)
  const popular = reply.match(POPULAR);
  if (popular && !/(can'?t|cannot|don'?t|do not|won'?t|no way to|not able to)[^.!?]{0,60}$/i.test(reply.slice(0, popular.index))) flags.push(`popularity claim: "${popular[0]}"`);
  // (Not when they asked for a language: "Please reply in Hindi", "English mein batao".)
  const askedLang = /\b(in|mein|me|main)\s+(english|hindi|tamil|telugu|kannada|bengali|bangla|marathi|gujarati|malayalam)\b|\b(english|hindi|tamil|telugu|kannada|bengali|marathi|gujarati|malayalam)\s+(please|pls|mein|me)\b|switch to (english|hindi)|speak (english|hindi)/i.test(turn);
  // The customer's script: English letters in, English letters out.
  // (Voice replies may use Devanagari: the Hindi voice reads it best.)
  // (Only for a turn in English letters; "।" is also the full stop in Bengali.)
  if (!voice && !askedLang && !/[^\x00-\x7F₹]/.test(turn) && /[\u0900-\u0963\u0966-\u097F]/.test(reply) && /[a-z]{3}/i.test(reply.replace(/\[[^\]]*\]\([^)]*\)/g, ""))) flags.push("mixed scripts (Devanagari in a reply to English letters)");
  // Wrong language (the guide's first fault): a Hinglish question answered in
  // English, or a plain English question answered in Hindi.
  const lang = askedLang ? "" : speechLang(turn), said = reply.replace(/\[[^\]]*\]\([^)]*\)/g, "");
  if (lang === "hinglish" && !/[\u0900-\u097F]/.test(said) && speechLang(said) === "english") flags.push("wrong language (Hinglish question, English reply)");
  if (lang === "english" && (said.match(/[\u0900-\u097F]+/g) ?? []).length > 3) flags.push("wrong language (English question, Hindi reply)");
  if (lang === "english" && speechLang(said) === "hinglish") flags.push("wrong language (English question, Hinglish reply)");
  // "It works on both gas and induction. Do you cook on gas or induction?": a question that no longer matters.
  const BOTH = /\b(both gas and induction|gas and induction both|gas (and|aur|&) induction (dono|both)|induction (and|aur|&) gas (dono|both)|on both\b)|गैस और इंडक्शन दोनों|इंडक्शन और गैस दोनों|गॅस आणि इंडक्शन दोन्ही|গ্যাস আর ইনডাকশন দুটো|காஸ்? மற்றும் இண்டக்‌?ஷன் இரண்டி|காஸிலும்.{0,20}இண்டக்/i;
  const STOVE_Q = /(\bgas\b|गैस|गॅस|গ্যাস|காஸ்|గ్యాస్)[^.?!।]{0,40}(\b(or|ya)\b|या|की|না|இல்லை|లేదా)[^.?!।]{0,25}(induction|इंडक्शन|ইনডাকশন|இண்டக்|ఇండక్షన్)[^.?!।]{0,30}\?|(induction|इंडक्शन)[^.?!।]{0,40}(\b(or|ya)\b|या|की)[^.?!।]{0,25}(\bgas\b|गैस|गॅस)[^.?!।]{0,30}\?/i;
  // (Fine when another option shown is gas only: then the answer decides which one.)
  const GAS_ONLY = /gas[- ]only|only (for|on) gas|not (for |on )?induction|no induction|non[- ]induction|doesn't work on induction|won't work on induction|sirf gas|gas par hi|केवल गैस|सिर्फ़? गैस/i;
  // (Or when they're setting up a kitchen: the stove itself is still to choose.)
  const SETUP = /first kitchen|new (home|house|kitchen|flat)|setting up|set up (my|a|the) kitchen/i;
  if (BOTH.test(reply) && STOVE_Q.test(reply) && !GAS_ONLY.test(reply) && !SETUP.test(turns.slice(0, turns.indexOf(turn) + 1).join(" "))) flags.push("asks gas or induction after a product that works on both");
  // "5 litre" turned into "for 5 people": they gave a size, not their household.
  const NUM_WORDS = { "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "सात": 7, "आठ": 8, "দুই": 2, "তিন": 3, "চার": 4, "পাঁচ": 5, "மூன்று": 3, "நான்கு": 4, "ஐந்து": 5, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, teen: 3, chaar: 4, paanch: 5 };
  const litres = turn.replace(/[^\s\d.]+/g, (w) => NUM_WORDS[w.toLowerCase()] ?? w).match(/(\d+(?:\.\d+)?)\s*(?:l|ltr|litres?|liters?|लीटर|लिटर|லிட்டர்|লিটার|లీటర్|ಲೀಟರ್|લિટર)(?![a-z])/i)?.[1];
  const saidPeople = /\b(people|persons?|members?|log|logon|family of)\b|लोग|माणस|जण|பேர்|জন|మంది|ಜನ|લોક/i.test(turns.slice(0, turns.indexOf(turn) + 1).join(" "));
  if (litres && !saidPeople && new RegExp(`(?<![\\d.\\-–])(?<!\\bto )${litres.replace(".", "\\.")}\\s*(people|persons|members|logon|log|लोगों|लोग|जणांसाठी|पेरुक्कு|பேருக்கு|பேர்|জনের|জন|మంది|ಜನರಿಗೆ|લોકો)`, "i").test(reply)) flags.push(`read the size ${litres} litre as ${litres} people`);
  const words = reply.split(/\s+/).filter(Boolean).length;
  if (voice) {
    if (/\]\(|https?:|\*\*|^\s*[-•]/m.test(reply)) flags.push("voice reply has links or formatting");
    // Spoken: about 50 words is a person's turn on a call; past 60 it's a speech.
    if (words > 60) flags.push(`voice reply long (${words} words)`);
  } else if (words > 170) flags.push(`long reply (${words} words)`);
  if (/having trouble answering|(?<!if )something went wrong(?! with (your|the|an|my) (order|product|delivery))|not available right now/i.test(reply)) flags.push("error reply");
  return { flags, words };
}

// Scripts a reply must be written in when the customer writes in them.
const SCRIPTS = { Devanagari: /[\u0900-\u097F]/, Bengali: /[\u0980-\u09FF]/, Gujarati: /[\u0A80-\u0AFF]/, Tamil: /[\u0B80-\u0BFF]/, Telugu: /[\u0C00-\u0C7F]/, Kannada: /[\u0C80-\u0CFF]/, Malayalam: /[\u0D00-\u0D7F]/ };
// The assistant can't add to the cart; the customer taps the card.
// Adding to the cart ("add it", "add this one for you", "add it to your cart"), not suggesting another product ("want me to add a cooker to this?").
const CART_OFFER = /\b(shall|should|can) i help you add\b|\b(shall|should|can|may) i (go ahead and )?add (it|this|that|these|them)\b(?! to (the|your|this) (mix|list|plan|set|combo|kit|suggestions?))|want me to (go ahead and )?add (it|this|that)\b(?! (\w+ )?(to (this|the) (list|set|combo|kit)))|i('ll| will) add it|add it (to (your|the) cart )?for you|go ahead and add it to your cart\?/i;

async function ask(messages, mode, visitor, focus, spoken, lang) {
  const t0 = performance.now();
  let first = 0, text = "";
  const r = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // spoken: what the listener labelled the turn ("hindi"), as the widget sends it; lang: the menu choice.
    body: JSON.stringify({ messages, mode: mode ?? "text", visitor, focus, spoken, lang }),
  });
  const rd = r.body.getReader(), dec = new TextDecoder();
  for (;;) {
    const x = await rd.read();
    if (x.done) break;
    if (!first) first = performance.now();
    text += dec.decode(x.value, { stream: true });
  }
  const shown = text.slice(text.lastIndexOf("\u001f") + 1); // what the widget shows after a search
  let cards = [];
  try { cards = JSON.parse(shown.split("\u001e")[1] ?? "[]"); } catch {}
  return { reply: shown.split("\u001e")[0].trim(), cards, firstSec: +((first - t0) / 1000).toFixed(1), totalSec: +((performance.now() - t0) / 1000).toFixed(1) };
}

// The newest saved answers of each question (for --rescore).
const saved = {};
if (rescore) {
  const dir = path.join(root, "data", "quality");
  for (const f of fs.readdirSync(dir).filter((f) => /^\d{4}-.*\.json$/.test(f)).sort()) {
    let rows;
    try { rows = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { continue; }
    for (const r of rows) if (r?.id && r.turns?.length) saved[r.id] = r.turns;
  }
}

const results = [];
for (const [i, q] of questions.entries()) {
  if (rescore && saved[q.id]?.length !== q.turns.length) continue;
  // Numbered by place in the whole file, so runs of parts of it side by side never share a visitor.
  const visitor = `qualitytest${String(allQuestions.indexOf(q)).padStart(3, "0")}`;
  const messages = [];
  const replies = [];
  let focus; // the product the widget would send: the last reply's "My pick" card, else its first
  for (const [n, turn] of q.turns.entries()) {
    messages.push({ role: "user", content: turn });
    const { reply, cards, firstSec, totalSec } = rescore ? { ...saved[q.id][n], cards: (saved[q.id][n].cards ?? []).map((url) => ({ url })) } : await ask(messages, q.mode, visitor, focus, [].concat(q.spoken ?? [])[n] ?? [].concat(q.spoken ?? []).at(-1), q.lang);
    messages.push({ role: "assistant", content: reply || "(empty)" });
    const r = { turn, reply, firstSec, totalSec, cards: cards.map((c) => c.url), ...check(reply, q.turns, q.mode === "voice", q.sell !== false, turn, replies.map((x) => x.reply), cards.map((c) => c.url)) };
    const want = q.expect?.[n] ?? {};
    // Stays on the product already being discussed.
    // (Named without a link counts too, as in voice: two of its own words, beyond brand and kind.)
    const GENERIC = new Set(["prestige", "pressure", "cooker", "cooktop", "induction", "electric", "kettle", "toaster", "maker", "bottle", "flask", "water", "vacuum", "plus", "deluxe", "popular", "virgin", "hard", "anodised", "coating", "ceramic", "spillage", "control", "compatible", "cookware", "sandwich", "iron", "heavy", "duty", "stove", "gas", "steel", "stainless", "aluminium", "non", "stick", "black", "silver", "red", "with", "and", "for", "the", "lid", "outer", "inner", "base", "burner", "burners", "glass", "top", "pan", "kadai", "tawa", "mixer", "grinder", "jar", "jars", "watt", "litre", "litres"]);
    const own = focus && [...nameWords(byUrl.get(focus)?.title ?? "")].filter((w) => !GENERIC.has(w));
    const namesIt = own && own.some((w) => w.length >= 4 && new RegExp(`\\b${w}\\b`, "i").test(reply));
    // A detail its page doesn't give, with the team's call back offered, is still about it.
    const detailAsked = /don'?t have|not (listed|on (file|hand))|isn'?t (listed|on)/i.test(reply) && /(phone|number|e-?mail)\b[^.!?]{0,60}(team|get back)|team[^.!?]{0,60}(phone|number|e-?mail)/i.test(reply);
    if (want.same && focus && !(cards.some((c) => c.url === focus) || reply.includes(focus) || namesIt || detailAsked)) r.flags.push("switched product on a follow-up about the same one");
    // Gas only: nothing that works on induction.
    if (want.noInduction) {
      const shown = [...new Set([...cards.map((c) => c.url), ...[...reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1].split("#")[0])])].map((u) => byUrl.get(u)).filter(Boolean);
      const bad = shown.filter((d) => inductionOk(d));
      if (bad.length) r.flags.push(`recommended an induction product after gas-only: ${bad[0].title.slice(0, 50)}`);
    }
    if (want.script && !SCRIPTS[want.script].test(reply.replace(/\[[^\]]*\]\([^)]*\)/g, ""))) r.flags.push(`not answered in ${want.script} script`);
    const said = reply.replace(/\[[^\]]*\]\([^)]*\)/g, "");
    // Marathi, not Hindi (both in Devanagari): everyday Marathi words, no Hindi ones.
    if (want.marathi && !(/(^|[\s,.?!])(आहे|आहेत|हवा|हवी|हवे|पाहिजे|तुम्हाला|तुमच्या|आणि|नाही|किती|सांगा|साठी|घ्या|मिळेल|आहोत)(?=$|[\s,.?!])/.test(said) && !/(^|\s)(है|हैं|चाहिए|मुझे|के लिए|आपको|कितने)(\s|$|[,.?!])/.test(said))) r.flags.push("not answered in Marathi (Hindi or English)");
    // Hinglish in English letters: no Indian script.
    if (want.latin && /[\u0900-\u0D7F]/.test(said)) r.flags.push("Hinglish question answered in Indian script (should be English letters)");
    // English asked for: English back.
    if (want.english && ((said.match(/[\u0900-\u0D7F]+/g) ?? []).length > 3 || speechLang(said) === "hinglish")) r.flags.push("English asked for, not answered in English");
    if (CART_OFFER.test(reply)) r.flags.push("offers to add to cart itself (it can't; the customer taps the card)");
    // The products shown: linked in the reply, then the cards under it.
    const shownDocs = [...new Set([...[...reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1].split("#")[0]), ...cards.map((c) => c.url.split("#")[0])])].map((u) => byUrl.get(u)).filter(Boolean);
    // A product they named by its store name: that one (or the same one in another size) is shown.
    // (A list: any of them fits, when the name they typed fits several pages.)
    if (want.url) {
      const fit = [].concat(want.url).map((u) => byUrl.get(u)).filter(Boolean);
      if (fit.length && !shownDocs.some((d) => fit.some((n) => d === n || siblings(n).includes(d)))) r.flags.push(`named product not shown: ${fit[0].title.slice(0, 50)}`);
    }
    // A budget they gave: the first product shown is within it (any in-stock size).
    if (want.max && shownDocs.length) {
      const d = shownDocs[0], low = Math.min(...[d.inStock ? d.price : Infinity, ...(d.variants ?? []).filter((v) => v.inStock).map((v) => v.price)].filter(Boolean));
      if (low > want.max * 1.02) r.flags.push(`first pick over their ₹${want.max} budget: ₹${low}`);
    }
    // A tester's case: words the reply must or must not have (regex, case ignored).
    if (want.has && !new RegExp(want.has, "i").test(reply)) r.flags.push(`missing what the tester expected (/${want.has}/)`);
    if (want.not && new RegExp(want.not, "i").test(reply)) r.flags.push(`says what the tester flagged (/${want.not}/)`);
    replies.push(r);
    if (cards.length) focus = (cards.find((c) => c.best) || cards[0]).url;
  }
  // Sales engine: never ask again what the shopper already said, and close
  // the sale (point to Add to cart) when they say they'll buy.
  const lastReply = replies.at(-1);
  // A price spelled out in Hindi words ("दस हज़ार आठ सौ सत्तर") can't be checked and came out wrong.
  for (const r of replies) if (/(हज़ार|हजार)/.test(r.reply) && /(रुपये|रुपए|रुपया)/.test(r.reply)) r.flags.push("price in Hindi words (write digits)");
  if (q.noReask && /how many (people|members|of you)|kitne log|gas or induction|induction or gas|gas ya induction|what('s| is) your budget/i.test(lastReply.reply)) lastReply.flags.push("sales: asked again what the shopper already said");
  if (q.close && !/cart|कार्ट|card (pe|par) tap|tap .{0,20}card|add kar/i.test(lastReply.reply)) lastReply.flags.push("sales: didn't close (no Add to cart) when they said they'd buy");
  // The same question again and again while they don't answer it: a form, not a person.
  const nags = replies.filter((r) => r.reply.split(/(?<=[.!?।])\s+/).some((x) => /\?\s*$/.test(x) && /\bgas\b[^.?!।]{0,30}\b(or|ya)\b[^.?!।]{0,15}\binduction\b|\binduction\b[^.?!।]{0,30}\b(or|ya)\b[^.?!।]{0,15}\bgas\b/i.test(x))).length;
  if (nags >= 3) lastReply.flags.push(`asked "gas or induction?" ${nags} times`);
  const flags = replies.flatMap((r) => r.flags);
  results.push({ id: q.id, turns: replies, flags });
  console.log(`${flags.length ? "CHECK" : "ok   "}  ${q.id.padEnd(18)} ${replies.map((r) => `${r.firstSec}/${r.totalSec}s`).join(" ")}  ${flags.join(" | ")}`);
}

const outDir = path.join(root, "data", "quality");
fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(file, JSON.stringify(results, null, 1));
const flagged = results.filter((r) => r.flags.length).length;
console.log(`\n${results.length - flagged} of ${results.length} passed the automatic checks; ${flagged} to read. Answers: ${path.relative(root, file)}`);
