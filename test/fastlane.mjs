// The fast lane (server/fastlane.js), tested without the AI: requests it must
// plan itself, with what the plan must contain, and requests it must hand to
// the planner (why-questions, comparisons, named models, other brands, offers,
// follow-ups, half sentences, other scripts). Takes a second; no AI is used.
//   npm run fastlane

import path from "node:path";
import { fastPlan } from "../server/fastlane.js";
import { fastReply } from "../server/fastreply.js";
import { ProductIndex, inductionOk } from "../server/search.js";

// [what the customer said (earlier turns first), what the plan must have]
const FAST = [
  [["5 litre pressure cooker for induction"], { query: "pressure cooker 5 litre", size_litres: 5, induction: true, stage: "choose", addOn: "gasket 5 litre" }],
  [["I need a cooker for 4 people"], { query: "pressure cooker 5 litre", size_litres: 5, stage: "choose", people: 4 }],
  [["mujhe 3 litre cooker chahiye"], { query: "pressure cooker 3 litre", size_litres: 3 }],
  [["chaar logon ke liye cooker chahiye"], { size_litres: 5, people: 4 }],
  [["Which pressure cooker is best for a family of four?"], { size_litres: 5, people: 4 }],
  // Hindi speech written in Devanagari by the listener: plain shopping words take the fast lane.
  [["चार लोगों के लिए कुकर चाहिए"], { query: "pressure cooker 5 litre", size_litres: 5, people: 4 }],
  [["मुझे 3 लीटर का कुकर चाहिए"], { size_litres: 3 }],
  [["इंडक्शन के लिए कढ़ाई चाहिए"], { query: "kadai", induction: true }],
  [["मिक्सर 4000 तक"], { query: "mixer grinder", max_price: 4000 }],
  [["सबसे सस्ती केतली दिखाओ"], { query: "electric kettle", sort: "price_low_to_high" }],
  [["मुझे डीप फ्राई के लिए कढ़ाई चाहिए"], null], // "deep fry" isn't a word it knows: planner
  [["मला कुकर हवा आहे"], null], // Marathi: planner
  [["we are 3 of us, which cooker"], { size_litres: 3.5, people: 3 }],
  [["teen logon ke liye cooker batao"], { size_litres: 3.5, people: 3 }],
  [["pressure cooker"], { query: "pressure cooker", stage: "discover", searches: 1 }],
  [["stainless steel cooker 5 litre"], { material: "stainless steel", size_litres: 5 }],
  [["mixer grinder under 4000"], { query: "mixer grinder", max_price: 4000, stage: "choose", addOn: "hand blender" }],
  [["750 watt mixer grinder"], { query: "mixer grinder 750W" }],
  [["mixie chahiye 5000 tak"], { query: "mixer grinder", max_price: 5000 }],
  [["dosa tawa"], { query: "dosa tawa", category: "Dosa Tawa", stage: "discover" }],
  [["non stick tawa for induction"], { material: "non-stick", induction: true, stage: "choose" }],
  [["kadai for gas"], { query: "kadai", stage: "choose", stove: "gas" }],
  [["28 cm kadai"], { query: "kadai 28 cm" }],
  [["cast iron kadai"], { material: "cast iron" }],
  [["3 burner gas stove"], { query: "3 burner gas stove", stage: "choose" }],
  [["glass top gas stove under 6000"], { query: "glass top gas stove", max_price: 6000 }],
  [["gas stove"], { query: "gas stove", stage: "discover" }],
  [["induction cooktop under 3000"], { query: "induction cooktop", max_price: 3000 }],
  [["cheapest electric kettle"], { query: "electric kettle", sort: "price_low_to_high" }],
  [["kettle price"], { sort: "price_low_to_high" }],
  [["do you have air fryer?"], { query: "air fryer" }],
  [["which rice cooker is best"], { query: "rice cooker", category: "Rice Cooker" }],
  [["Hi, I am looking for a chimney under 15k"], { query: "chimney", max_price: 15000 }],
  [["show me fry pans"], { query: "fry pan" }],
  [["I need a cooker for 4 people", "now show me a kadai"], null], // "now" isn't a known word: planner
  [["I need a cooker for 4 people", "kadai for induction"], { query: "kadai", induction: true, people: 4 }],
  [["kadai for induction"], { addOnInduction: true }],
  [["I want a pressure cooker for 4 people", "I have an induction cooktop"], null], // their stove, not a request
  [["mere paas gas stove hai"], null],
  [["we already have a mixer, need a kettle"], null],
  [["do you have induction cooktop"], { query: "induction cooktop" }],
];

// Must go to the planner (null).
const PLANNER = [
  "why is the Svachh cooker more expensive?",
  "Nakshatra Plus vs Deluxe Alpha",
  "cooker or kadai, which should I buy first",
  "Hawkins cooker is cheaper",
  "any offers on cookers?",
  "warranty on pressure cookers?",
  "I want to return my cooker",
  "5 litre cooker gasket",
  "cooker whistle not working",
  "does this work on induction?",
  "is it available in 3 litre?",
  "I want a cooker for my",
  "mujhe ek",
  "cooker aur kadai dono chahiye",
  "induction cooker",
  "मुझे 5 लीटर कुकर चाहिए, steel वाला नहीं", // a Devanagari word it doesn't know ("नहीं"): planner
  "எனக்கு குக்கர் வேண்டும்",
  "Svachh pressure cooker 5 litre",
  "new cookers",
  "something cheaper",
  "too expensive",
  "ok I'll take it",
  "hi",
  "what is the delivery time for cooker",
  "cooker 5",
  "wet grinder",
  "juicer mixer grinder",
  "microwave oven",
  "electric iron",
  "big cooker",
];

// Follow-ups to a fast reply: [earlier turns, the assistant's last reply, what they say, what must happen]
const FOLLOW = [
  [["pressure cooker"], "Most families of four go for a 5 litre, like the X. How many people do you usually cook for?", "4", { size_litres: 5, people: 4 }],
  [["cooker chahiye"], "Zyaadatar families 5 litre leti hain. Ghar mein kitne log hain?", "hum 3 log hain", { size_litres: 3.5 }],
  [["pressure cooker"], "A 5 litre suits most families. How many people do you usually cook for?", "2 people", { size_litres: 3 }],
  [["dosa tawa"], "The X is a good place to start. Do you cook on gas or induction?", "induction", { induction: true, query: "dosa tawa" }],
  [["kadai"], "A good pick is the X. Do you cook on gas or induction?", "gas pe", { stove: "gas", stage: "choose" }],
  [["mixer grinder"], "The X is a good place to start. What budget do you have in mind?", "4000", { max_price: 4000, stage: "choose" }],
  [["gas stove"], "A good pick is the X. What budget do you have in mind?", "around 6k", { max_price: 6000 }],
  [["5 litre cooker"], "The X is a great pick at ₹2,790. Shall we go with this one?", "yes", { ready: true }],
  [["5 litre cooker"], "The X is ₹2,790. If it suits you, tap Add to cart on the card. Want to see another option?", "I'll take it", { ready: true }],
  [["5 litre cooker"], "The X is ₹2,790. If it suits you, tap Add to cart on the card. Want to see another option?", "yes", null], // yes = show another: the AI
  [["pressure cooker"], "How many people do you usually cook for?", "4 people and on induction", null],
  [["pressure cooker"], "How many people do you usually cook for?", "we are 4 but my mother visits often", null],
  [["pressure cooker"], "Something the AI wrote. What do you think?", "4", null],
  [["mixer grinder"], "What budget do you have in mind?", "not sure", null],
];

let failed = 0;
const fail = (what, why) => { failed++; console.log(`FAIL  ${what}\n      ${why}`); };
for (const [turns, want] of FAST) {
  const plan = fastPlan(turns);
  const what = turns.join(" / ");
  if (want === null) { if (plan) fail(what, `should go to the planner, got ${JSON.stringify(plan.searches)}`); continue; }
  if (!plan) { fail(what, "went to the planner"); continue; }
  const s = plan.searches[0];
  for (const [k, v] of Object.entries(want)) {
    const got = k === "stage" ? plan.stage : k === "people" ? plan.shopper.people : k === "stove" ? plan.shopper.stove
      : k === "addOn" ? plan.searches[1]?.query : k === "addOnInduction" ? plan.searches[1]?.induction : k === "searches" ? plan.searches.length : s[k];
    if (got !== v) fail(what, `${k}: wanted ${JSON.stringify(v)}, got ${JSON.stringify(got)} (${JSON.stringify(plan)})`);
  }
}
for (const [earlier, lastReply, said, want] of FOLLOW) {
  const plan = fastPlan([...earlier, said], { lastReply });
  const what = `${earlier.join(" / ")} -> "${said}"`;
  if (want === null) { if (plan) fail(what, `should go to the planner, got ${JSON.stringify(plan)}`); continue; }
  if (!plan) { fail(what, "went to the planner"); continue; }
  const s = plan.searches[0] ?? {};
  for (const [k, v] of Object.entries(want)) {
    const got = k === "ready" ? plan.ready : k === "stage" ? plan.stage : k === "people" ? plan.shopper.people : k === "stove" ? plan.shopper.stove : s[k];
    if (got !== v) fail(what, `${k}: wanted ${JSON.stringify(v)}, got ${JSON.stringify(got)} (${JSON.stringify(plan)})`);
  }
}
for (const q of PLANNER) {
  const plan = fastPlan([q]);
  if (plan) fail(q, `should go to the planner, got ${JSON.stringify(plan.searches)}`);
}
// The fast lane's own replies (fastreply.js), checked against the website's
// data the way the quality test checks the AI: a real product link, prices of
// that product only, induction only when its Base says so, a next step at the
// end, English letters, and short spoken replies.
const index = new ProductIndex(path.join(import.meta.dirname, "..", "data", "catalog.json"));
const SWEEP = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `cooker for ${n} people`),
  ...[2, 3, 5, 7.5].flatMap((l) => [`${l} litre cooker`, `${l} litre cooker for induction`, `${l} litre stainless steel cooker`]),
  ...[1500, 2500, 4000, 6000, 10000].flatMap((b) => [`mixer grinder under ${b}`, `gas stove under ${b}`, `induction cooktop under ${b}`]),
  "kadai", "kadai for induction", "tawa for gas", "dosa tawa for induction", "fry pan", "non stick fry pan for induction", "hard anodised kadai",
  "electric kettle", "cheapest mixer grinder", "air fryer", "otg", "chimney", "rice cooker", "sandwich maker", "hand blender",
  "2 burner gas stove", "4 burner gas stove", "mujhe 5 litre cooker chahiye", "do log ke liye cooker batao", "gas chulha 5000 tak", "mixie dikhao",
];
let replies = 0, handed = 0;
for (const q of [...FAST.filter(([, w]) => w).map(([t]) => t.at(-1)), ...SWEEP]) {
  const plan = fastPlan([q]);
  if (!plan) { fail(q, "sweep request went to the planner"); continue; }
  for (const voice of [false, true]) {
    const r = fastReply(index, plan, q, { voice });
    if (!r) { handed++; continue; }
    replies++;
    const t = r.text, what = `${q} (${voice ? "voice" : "text"}): ${t}`;
    const urls = [...t.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map((m) => m[1]);
    if (voice ? urls.length : urls.length !== 1) { fail(what, voice ? "a spoken reply has a link" : "needs exactly one store link"); continue; }
    const d = r.docs.length === 1 && index.product(r.docs[0].url);
    if (!d || (!voice && urls[0] !== d.url)) { fail(what, "the link isn't the product's store page"); continue; }
    if (/most affordable|sabse sasta/i.test(t)) {
      // Checked against the whole catalogue: no cheaper in-stock single product of that kind with the asked filters.
      const sp = plan.searches[0];
      const cheaper = index.docs.filter((x) => x.kind === "product" && x.inStock && x.category.split(">").slice(0, 2).join(">") === d.category.split(">").slice(0, 2).join(">") && x.price < d.price && !/\b(combo|set|pack)\b/i.test(x.title)
        && (!sp.material || (x.specs?.Material ?? x.title).toLowerCase().includes(sp.material.split(" ")[0])) && (!sp.size_litres || x.title.includes(String(sp.size_litres))));
      if (cheaper.length) fail(what, `says most affordable, but ${cheaper[0].title} is ₹${cheaper[0].price}`);
    }
    const own = new Set([d.price, d.mrp, ...d.variants.flatMap((v) => [v.price, v.mrp])]);
    for (const m of t.matchAll(/₹([\d,]+)|([\d,]{3,}) rupees/g)) {
      const n = Number((m[1] ?? m[2]).replace(/,/g, ""));
      if (!own.has(n) && n !== plan.searches[0].max_price) fail(what, `₹${n} isn't this product's price`);
    }
    if (/induction/i.test(t.replace(/\(.*?\)/g, "")) && /works on gas and induction|induction dono/.test(t) && !inductionOk(d)) fail(what, "says induction but its Base doesn't");
    if (plan.searches[0].induction && !inductionOk(d)) fail(what, "asked for induction, got a product that doesn't say so");
    const size = plan.searches[0].size_litres;
    if (size && !new RegExp(`\\b${size} L\\b`).test(t)) fail(what, `asked for ${size} L, the reply doesn't name that size`);
    if (!/\?$|cart|card/i.test(t.trim())) fail(what, "no next step at the end");
    if (/[^\x00-\x7F₹–]/.test(t)) fail(what, "not only English letters");
    if (voice && /₹/.test(t)) fail(what, "a spoken reply should say rupees, not ₹");
    if (voice && t.replace(/\]\([^)]*\)/g, "]").split(/\s+/).length > 45) fail(what, "spoken reply over 45 words");
    if (/\b(best[- ]?sell|most popular|customer favou?rite)/i.test(t)) fail(what, "popularity claim");
  }
}
// "I'll take it" after each reply: the closing reply names the same product at its real price.
for (const q of SWEEP) for (const voice of [false, true]) {
  const plan = fastPlan([q]);
  const first = plan && fastReply(index, plan, q, { voice });
  if (!first) continue;
  const lastReply = first.text.replace(/[^.?!]*[.?!]$/, voice ? "Shall we go with this one?" : "If it suits you, tap Add to cart on the card. Want to see another option?");
  const ready = fastReply(index, fastPlan([q, "I'll take it"], { lastReply }), "I'll take it", { voice, lastReply });
  const what = `${q} -> I'll take it (${voice ? "voice" : "text"}): ${ready?.text}`;
  if (!ready) { fail(what, "no closing reply"); continue; }
  const d = first.docs[0];
  const said = Number(ready.text.match(/₹([\d,]+)|([\d,]{3,}) rupees/)?.slice(1).find(Boolean)?.replace(/,/g, ""));
  const real = new Set([d.price, ...d.variants.map((v) => v.price)]);
  if (!real.has(said)) fail(what, `says ₹${said}, the product is ₹${[...real].join("/")}`);
}
console.log(`Replies written by the fast lane: ${replies}; handed to the AI: ${handed}.`);
console.log(failed ? `\n${failed} problem(s).` : `All ${FAST.length + FOLLOW.length + PLANNER.length} fast-lane checks and ${replies} replies passed.`);
process.exit(failed ? 1 : 0);
