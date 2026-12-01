// The fast lane (server/fastlane.js), tested without the AI: requests it must
// plan itself, with what the plan must contain, and requests it must hand to
// the planner (why-questions, comparisons, named models, other brands, offers,
// follow-ups, half sentences, other scripts). Takes a second; no AI is used.
//   npm run fastlane

import { fastPlan } from "../server/fastlane.js";

// [what the customer said (earlier turns first), what the plan must have]
const FAST = [
  [["5 litre pressure cooker for induction"], { query: "pressure cooker 5 litre", size_litres: 5, induction: true, stage: "choose", addOn: "gasket 5 litre" }],
  [["I need a cooker for 4 people"], { query: "pressure cooker 5 litre", size_litres: 5, stage: "choose", people: 4 }],
  [["mujhe 3 litre cooker chahiye"], { query: "pressure cooker 3 litre", size_litres: 3 }],
  [["chaar logon ke liye cooker chahiye"], { size_litres: 5, people: 4 }],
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
  "मुझे 5 लीटर कुकर चाहिए",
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
for (const q of PLANNER) {
  const plan = fastPlan([q]);
  if (plan) fail(q, `should go to the planner, got ${JSON.stringify(plan.searches)}`);
}
console.log(failed ? `\n${failed} problem(s).` : `All ${FAST.length + PLANNER.length} fast-lane checks passed.`);
process.exit(failed ? 1 : 0);
