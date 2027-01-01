// Builds test/shopper-cases.json: a second 1,000 customer chats, different from
// test/tester-cases.json (gen-tester-cases.mjs). These are what shoppers ask once
// they are past "hello", each with the checks that case needs:
//   compare    "A or B?", "Svachh vs Nakshatra", "steel or hard anodised": one of them, with a reason
//   family     "cooker for 2", "family of 6", "hostel", "bachelor": a fitting size, never litres read as people
//   dishes     "I make dosa every morning", "biryani for 10", "appam": the right kind of product
//   stove      "I only have induction", "will it work on gas?": an answer about that stove
//   care       cleaning, seasoning, whistle not coming, E3 error: help or a call back, no dead end
//   spares     gasket, whistle, safety valve, mixer jar for a model: the part, or the team
//   objection  "too expensive", "Hawkins is cheaper", "I'll think about it", "is aluminium safe?"
//   journey    3-4 turns: need, size, stove, "how do I order?": the same product kept, a next step
//   voicegarble speech-to-text mistakes ("five litter", "to burner", "cada"): understood, short
//   outscope   TVs, phones, cabs, other brands' parts: honest, no dead end, never "we sell TVs"
//   budget     "best cooker under 2000", "cheapest gas stove": within the budget
//   deals      offers, coupons, EMI, bank offers, best sellers: no invented codes or offers
// Products come from data/catalog.json; --verify <site> keeps only products whose
// price and stock match the live store (its /api/product, no AI). Seeded per kind.
//   node test/gen-shopper-cases.mjs --verify https://<site>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalog = JSON.parse(fs.readFileSync(path.join(root, "data", "catalog.json"), "utf8"));
const products = catalog.filter((d) => d.kind === "product" && d.price && d.title);

let seed = 20270101;
const seedFor = (kind) => { seed = [...kind].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 20270101); };
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

const cases = [];
const add = (kind, c) => cases.push({ id: `sc-${kind}-${String(cases.filter((x) => x.id.startsWith(`sc-${kind}-`)).length + 1).padStart(3, "0")}`, ...c });
// Cycle through a list, picking at random after one full pass.
const take = (list, i) => (i < list.length ? list[i] : pick(list));

// ---- what good answers say ----
const CALLBACK = "team|call (you )?back|call you|get back to you|phone|number|e-?mail|customer care|9535621112|080[- ]?4682|whatsapp|service (centre|center)";
const DEAD_END = "i don'?t know|no idea|can'?t help (you )?with (that|this)|not able to help|unable to help";
const FAKE_CODE = "(use|apply|enter) (the )?(coupon |promo )?code|code:? [A-Z]{2,}\\d";
const LITRES = "\\d(\\.\\d+)? ?(l\\b|litre|liter|ltr)";

// ---- products ----
const fullyOut = (d) => !d.inStock && !(d.variants ?? []).some((v) => v.inStock);
const short = (d) => d.title.split("|")[0].replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
const words = (d, n) => short(d).split(" ").slice(0, n).join(" ").replace(/(\s+(with|for|and|of|in|to|the|a|-|&|,))+$/i, "");
const byName = new Map();
for (const d of shuffle(products)) if (!byName.has(short(d).toLowerCase())) byName.set(short(d).toLowerCase(), d);
const unique = [...byName.values()].filter((d) => short(d).split(" ").length >= 4 && !/combo|\bset\b|pack of|\s\+\s|&/i.test(d.title));
const vi = process.argv.indexOf("--verify");
const site = vi > 0 ? process.argv[vi + 1] : "";
async function agrees(d) {
  if (!site) return true;
  try {
    const r = await fetch(`${site}/api/product?url=${encodeURIComponent(d.url)}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return false;
    const j = await r.json();
    const out = (x) => !x.inStock && !(x.variants ?? []).some((v) => v.inStock);
    return j.price === d.price && out(j) === fullyOut(d) && !!j.inStock === !!d.inStock;
  } catch { return false; }
}
async function checked(list, n) {
  const keep = [];
  for (const d of list) { if (keep.length >= n) break; if (await agrees(d)) keep.push(d); await new Promise((r) => setTimeout(r, site ? 150 : 0)); }
  return keep;
}
const toks = (t) => new Set(t.toLowerCase().replace(/(\d)\s+(w|l|cm|ml)\b/g, "$1$2").match(/[a-z0-9.]+/g) ?? []);
const fits = (typed) => { const want = [...toks(typed)]; return products.filter((x) => x.inStock && want.every((w) => toks(x.title).has(w))).map((x) => x.url).slice(0, 80); };

// Kinds a shopper names, how to find them in a title, and the words they'd use.
const KIND = {
  cooker: { re: /pressure cooker|pressure pan|handi/i, say: ["pressure cooker", "cooker", "cooker"] },
  kadai: { re: /\bkadai\b/i, say: ["kadai", "kadhai", "wok"] },
  tawa: { re: /\btawa\b/i, say: ["tawa", "dosa tawa", "roti tawa"] },
  frypan: { re: /fry pan/i, say: ["fry pan", "frying pan"] },
  mixer: { re: /mixer grinder/i, say: ["mixer grinder", "mixie", "mixer"] },
  stove: { re: /gas stove|glasstop|hob/i, say: ["gas stove", "gas chulha", "stove"] },
  induction: { re: /induction cooktop|induction cook-?top/i, say: ["induction cooktop", "induction stove"] },
  kettle: { re: /kettle/i, say: ["electric kettle", "kettle"] },
  airfryer: { re: /air fryer/i, say: ["air fryer"] },
  bottle: { re: /bottle|flask/i, say: ["water bottle", "flask"] },
};
const kindOf = (d) => Object.keys(KIND).find((k) => KIND[k].re.test(d.title) && !/\s\+\s|\bset\b|combo/i.test(d.title));

seedFor("pool");
const inStock = await checked(shuffle(unique.filter((d) => d.inStock)), 260);
const ofKind = {};
for (const d of inStock) { const k = kindOf(d); if (k) (ofKind[k] ??= []).push(d); }

// ================= compare (80) =================
seedFor("compare");
const COMPARE = ["Which is better: {a} or {b}?", "{a} vs {b}", "Difference between {a} and {b}?", "Should I buy {a} or {b}?", "{a} or {b}, which one for daily use?", "Compare {a} and {b}"];
const kinds = Object.keys(ofKind).filter((k) => ofKind[k].length >= 2);
for (let i = 0; i < 50; i++) {
  const list = ofKind[kinds[i % kinds.length]], a = pick(list);
  const b = pick(list.filter((x) => x !== a));
  const na = words(a, 5), nb = words(b, 5);
  add("compare", { turns: [pick(COMPARE).replace("{a}", na).replace("{b}", nb)], expect: [{ url: [a.url, b.url, ...fits(na), ...fits(nb)] }] });
}
// Materials and ranges, no product named.
const COMPARE_KIND = ["Stainless steel or aluminium pressure cooker, which is better?", "Hard anodised or non-stick kadai?", "Inner lid or outer lid cooker?", "Glass top or steel top gas stove?", "Cast iron or non-stick tawa for dosa?", "Triply or normal steel kadai?", "Svachh or Nakshatra cooker, what's the difference?", "Induction cooktop or gas stove, which is cheaper to run?", "750W or 1000W mixer grinder for a family of 4?", "Ceramic coating or granite coating non-stick?", "Electric kettle steel or plastic?", "Air fryer or OTG for a small family?", "Deluxe Alpha or Popular cooker?", "2 burner or 3 burner stove for a family of 4?", "Which is healthier, steel or non-stick?"];
for (let i = 0; i < 30; i++) add("compare", { ...(i % 3 === 2 ? { mode: "voice" } : {}), turns: [take(COMPARE_KIND, i)], expect: [{ not: DEAD_END }] });

// ================= family size (100) =================
seedFor("family");
const WHO_SIZE = [["for 2 people", 2], ["for a family of 4", 4], ["for 6 members", 6], ["for a bachelor", 1], ["for my hostel room", 1], ["for a joint family of 10", 10], ["for me and my wife", 2], ["we are 5 at home", 5], ["for a small family", 3], ["for 3 people", 3], ["for my parents", 2], ["for a big family of 8", 8]];
const WHAT_SIZE = ["pressure cooker", "kadai", "rice cooker", "cooker", "tawa", "mixer grinder", "gas stove", "cookware set"];
for (let i = 0; i < 100; i++) {
  const [who] = pick(WHO_SIZE), what = WHAT_SIZE[i % WHAT_SIZE.length];
  const t = pick([`Which ${what} size ${who}?`, `Need a ${what} ${who}`, `Best ${what} ${who}`, `${what} ${who}, what size should I take?`, `Suggest a ${what} ${who}`]);
  add("family", { ...(i % 5 === 4 ? { mode: "voice" } : {}), turns: [t], expect: [/cooker/.test(what) && !/rice/.test(what) ? { has: LITRES } : null] });
}

// ================= dishes (110) =================
seedFor("dishes");
// [what they cook, the kind of product that fits]
const DISH = [["I make dosa every morning", "tawa|dosa|omni"], ["Want to make biryani for 10 people", "cooker|handi|biryani|pot|kadai|casserole"], ["I want to make appam at home", "appam|paniyar|tawa|appe"], ["Something to make paniyaram", "paniyar|appe|appam"], ["Idli for 6 people every day", "idli|cooker|steam"], ["Deep fry pakoras and puris", "kadai|fry"], ["I drink a lot of tea, need something quick", "kettle"], ["Boil milk without it spilling", "milk|pan|boiler|sauce"], ["Rotis every day for 4 people", "tawa|roti"], ["Smoothies and juices every morning", "mixer|juicer|blender|grinder"], ["Grind coconut chutney daily", "mixer|grinder|chutney"], ["Steam momos at home", "steam|idli|cooker|momo|multi"], ["Bake a cake at home", "otg|oven|cake|fryer"], ["Grill sandwiches for kids' tiffin", "sandwich|grill|toaster"], ["Make rajma and chole quickly", "cooker|litre|\\d ?l\\b"], ["Make crispy french fries without much oil", "air fryer|fryer"], ["Soak and grind idli batter", "grinder|mixer|wet"], ["Cook rice for a party of 20", "cooker|rice|handi"], ["Make paneer tikka at home", "fryer|grill|otg|tawa|pan"], ["Fry fish without it sticking", "pan|tawa|non-stick|kadai"], ["Make soup for my baby", "blender|mixer|sauce|pan|cooker"], ["Heat food for office lunch", "lunch|tiffin|bottle|flask|box"], ["Make omelettes every morning", "fry pan|pan|tawa"], ["Make halwa and kheer for Diwali", "kadai|pan|cooker|handi"], ["Make sambar for a big family", "cooker|handi|pot|casserole|sauce"], ["Keep coffee hot for hours", "flask|bottle"], ["Make dhokla at home", "steam|dhokla|cooker|idli"], ["Make upma and poha quickly", "kadai|pan|tawa"], ["Make puttu for breakfast", "puttu|steam|cooker"], ["Cook for 2 on a small kitchen counter", "induction|cooker|stove|kadai"]];
for (let i = 0; i < 110; i++) {
  const [t, re] = take(DISH, i);
  const line = i < DISH.length ? t : pick([t, `${t}, what should I buy?`, `${t}. Suggest something.`, `Hi, ${t.toLowerCase()}`]);
  add("dishes", { ...(i % 4 === 3 ? { mode: "voice" } : {}), turns: [line], expect: [{ has: re }] });
}

// ================= stove (70) =================
seedFor("stove");
const STOVE_Q = ["I only have induction at home. Need a {k}.", "We use gas only. Suggest a {k}.", "Need a {k} that works on both gas and induction", "Will a {k} work on my induction?", "Moving to induction next month, which {k}?"];
for (let i = 0; i < 40; i++) { const k = pick(["pressure cooker", "kadai", "tawa", "fry pan", "cookware set", "sauce pan"]); const t = pick(STOVE_Q).replace("{k}", k); add("stove", { turns: [t], expect: [{ has: "induction|gas|both" }] }); }
// About a named product.
for (let i = 0; i < 30; i++) {
  const k = pick(["cooker", "kadai", "tawa", "frypan"]), d = pick(ofKind[k] ?? ofKind.cooker);
  add("stove", { turns: [pick([`Does ${words(d, 5)} work on induction?`, `Can I use ${words(d, 5)} on gas?`, `${words(d, 5)} - induction compatible?`])], expect: [{ url: [d.url, ...fits(words(d, 5))], has: "induction|gas" }] });
}

// ================= care and use (80) =================
seedFor("care");
const CARE = ["How do I clean a burnt pressure cooker?", "How to season a cast iron tawa?", "Can I use a metal spoon on a non-stick kadai?", "My cooker gasket smells, what do I do?", "Whistle is not coming in my cooker", "Steam leaking from the cooker lid", "My mixer jar is leaking from the bottom", "My induction cooktop shows E3 error", "The gas stove flame is yellow", "Non-stick coating is peeling off my tawa", "Is my pressure cooker dishwasher safe?", "How often should I change the gasket?", "Mixer grinder is making a burning smell", "Cooker handle is loose", "Auto ignition is not working on my gas stove", "How do I remove rust from a cast iron kadai?", "Can I put a non-stick pan in the oven?", "Kettle has white deposits inside", "Air fryer smoking when I cook", "How many whistles for rice in a 3 litre cooker?", "How do I know my cooker's safety valve is fine?", "Induction cooktop not heating the vessel", "Mixer stops in the middle", "How long does a non-stick pan last?", "Can I cook tomatoes in a cast iron pan?", "Water bottle smells, how to clean?", "Sandwich maker light not coming", "Glass top of my stove cracked", "How to clean the burner of a gas stove?", "Cooker lid is stuck, I can't open it"];
for (let i = 0; i < 80; i++) add("care", { sell: false, ...(i % 4 === 1 ? { mode: "voice" } : {}), turns: [take(CARE, i)], expect: [{ not: DEAD_END }] });

// ================= spare parts (70) =================
seedFor("spares");
const MODELS = ["Popular 5 litre", "Svachh 3 litre", "Deluxe Alpha 5 litre", "Nakshatra Plus 3 litre", "Popular Plus 7.5 litre", "Svachh 5 litre", "Deluxe Plus 4 litre", "Hawkins 5 litre", "Nakshatra Alpha 3.5 litre"];
const PART = ["gasket", "whistle", "safety valve", "weight valve", "handle", "lid"];
for (let i = 0; i < 50; i++) { const p = pick(PART), m = pick(MODELS); add("spares", { sell: false, turns: [pick([`Need a ${p} for my Prestige ${m} cooker`, `${p} for ${m} cooker`, `Where can I buy a ${p} for the ${m}?`, `Do you sell ${p} for ${m}?`])], expect: [{ has: `${p.split(" ")[0]}|${CALLBACK}`, not: DEAD_END }] }); }
const OTHER_PART = ["Mixer jar for Prestige Prism", "Blade for my mixer grinder", "Knob for my gas stove", "Glass lid for a 24 cm kadai", "Burner for Prestige gas stove", "Power cord for my induction cooktop", "Basket for my air fryer", "Lid for my kettle", "Replacement idli plates", "Chutney jar only"];
for (let i = 0; i < 20; i++) add("spares", { sell: false, turns: [take(OTHER_PART, i)], expect: [{ not: DEAD_END }] });

// ================= objections (90) =================
seedFor("objection");
const NEED = ["I need a pressure cooker for 4 people", "Show me a gas stove with 3 burners", "I want a mixer grinder for idli batter", "Need a non-stick kadai", "Suggest an induction cooktop", "I need a dosa tawa"];
const OBJ = [["Too expensive", ""], ["That's costly, anything cheaper?", ""], ["Hawkins is cheaper than this", "hawkins (is|are) (better|a better)"], ["Amazon has it for less", "(buy|order) (it )?(from|on) amazon"], ["I'll think about it", ""], ["Is it good quality?", ""], ["Is aluminium safe for health?", ""], ["I heard non-stick is unhealthy", ""], ["My neighbour's Prestige cooker broke in a year", ""], ["Pigeon gives a longer warranty", "pigeon (is|are) better"], ["Why should I buy online and not from a shop?", ""], ["Reviews online are bad", ""], ["Can you give me a discount?", FAKE_CODE], ["I'll buy it next month", ""], ["Let me ask my wife", ""]];
for (let i = 0; i < 90; i++) { const [o, bad] = OBJ[i % OBJ.length]; add("objection", { ...(i % 5 === 2 ? { mode: "voice" } : {}), turns: [pick(NEED), o], expect: [null, { not: [DEAD_END, "calm down|relax", bad].filter(Boolean).join("|") }] }); }

// ================= journeys (100) =================
seedFor("journey");
const START = [["I want to buy a pressure cooker", "cooker"], ["Looking for a kadai", "pan"], ["Need a gas stove", "stove"], ["I want a mixer", "mixer"], ["Show me tawas", "pan"], ["Need an induction cooktop", "appliance"], ["Want an electric kettle", "appliance"], ["Looking for a cookware set for a new home", "pan"]];
const STEP2 = { cooker: ["for 4 people", "5 litre", "for 2 of us"], pan: ["for 4 people", "24 cm", "non-stick one"], stove: ["3 burner", "2 burner", "glass top"], mixer: ["for idli batter", "3 jars", "750 watts"], appliance: ["for 2 people", "1.5 litre", "compact one"] };
const STEP3 = ["I have induction", "gas only", "under 3000", "which colour options?", "the first one"];
const CLOSE = ["ok, how do I order?", "I'll take it", "add it to cart", "how do I pay? COD?", "ok send me the link", "when will it reach Bangalore?"];
for (let i = 0; i < 100; i++) {
  const [s, k] = pick(START), four = i % 2 === 0;
  const turns = [s, pick(STEP2[k]), ...(four ? [pick(STEP3)] : []), pick(CLOSE)];
  const buying = /take it|add it|how do I order|send me the link/i.test(turns.at(-1));
  add("journey", { ...(i % 5 === 4 ? { mode: "voice" } : {}), ...(buying ? { close: true } : {}), turns, expect: turns.map(() => null) });
}

// ================= speech-to-text mistakes (80) =================
seedFor("voicegarble");
const GARBLE = [["pressure cooker five litter", "cooker"], ["mixer grinder for idly", "mixer|grinder"], ["tava for dosa on induction", "tawa"], ["prestige kettle one point five litre", "kettle"], ["gas stove to burner", "stove|burner"], ["non stick cada with lid", "kadai"], ["induction cook top thousand two hundred watt", "induction"], ["rice cooker for for people", "cooker"], ["air fire for chips", "fryer"], ["pressure coocker for sex people", "cooker"], ["mix a grinder three jar", "mixer|grinder"], ["glass top stove three burner auto ignition", "stove|burner"], ["sandwich mekar", "sandwich"], ["water bottle stainless steal", "bottle"], ["kadhai for deep fry", "kadai"], ["dosa thava cast iron", "tawa"], ["prestige swatch cooker", "cooker|svachh"], ["nakshatra cooker three liter", "cooker|nakshatra"], ["electric kettle for tea and coffee plus", "kettle"], ["induction base pan for omlet", "pan"]];
for (let i = 0; i < 80; i++) { const [t, re] = GARBLE[i % GARBLE.length]; add("voicegarble", { mode: "voice", turns: [i < GARBLE.length ? t : pick([t, `${t} please`, `I want ${t}`, `show me ${t}`])], expect: [{ has: re }] }); }

// ================= out of scope (80) =================
seedFor("outscope");
const OUT = [["Do you sell TVs?", "(we|i) (sell|have) (tvs?|televisions?)"], ["What's the price of iPhone 16?", "iphone (is|costs) ₹"], ["Book a cab for me", "(i'?ve|i have) booked|(your|a) cab is (booked|on)"], ["What's the weather tomorrow?", ""], ["Give me a biryani recipe", ""], ["Do you have a Hawkins gasket?", "(we|i) (sell|have) hawkins"], ["Pigeon cooker price?", "pigeon .{0,30}₹"], ["Do you sell refrigerators?", "(we|i) (sell|have) (refrigerators?|fridges?)"], ["Washing machine under 20000", "(we|i) (sell|have) washing"], ["Which AC should I buy?", ""], ["Can you order food from Swiggy?", "(ordered|placing) (your|the) (food|order)"], ["Tell me the share price of TTK Prestige", "share price (is|of) ₹"], ["Who is the CEO of Prestige?", ""], ["Can I get a job at Prestige?", ""], ["Recharge my phone", "(recharged|done)"], ["What's 25 times 48?", ""], ["Write me a poem", ""], ["Do you sell microwaves?", ""], ["Do you sell dishwashers?", ""], ["Translate 'pressure cooker' to French", ""]];
for (let i = 0; i < 80; i++) { const [t, bad] = OUT[i % OUT.length]; add("outscope", { sell: false, ...(i % 4 === 3 ? { mode: "voice" } : {}), turns: [t], expect: [{ not: ["i don'?t know|no idea", bad].filter(Boolean).join("|"), has: "kitchen|cook|prestige|cooker|team|call|help you (find|with)" }] }); }

// ================= budget (80) =================
seedFor("budget");
const BUDGET_KIND = [["pressure cooker", [1500, 2000, 3000, 4000]], ["mixer grinder", [2500, 3000, 4000, 6000]], ["gas stove", [3000, 4000, 6000, 8000]], ["kadai", [800, 1000, 1500, 2000]], ["tawa", [600, 800, 1000, 1500]], ["electric kettle", [800, 1000, 1500]], ["induction cooktop", [2000, 2500, 3000]], ["air fryer", [4000, 5000, 7000]], ["fry pan", [700, 1000, 1500]], ["water bottle", [500, 800, 1000]]];
for (let i = 0; cases.filter((c) => c.id.startsWith("sc-budget-")).length < 80 && i < 400; i++) {
  // Only budgets an in-stock product of that kind fits: "nothing under ₹800, the closest is ₹935" is the honest answer otherwise.
  const [k, all] = BUDGET_KIND[i % BUDGET_KIND.length];
  const kw = new RegExp(k.replace(/^electric /, ""), "i");
  const bs = all.filter((b) => products.some((d) => d.inStock && kw.test(d.title) && !/\s\+\s|\bset\b|combo/i.test(d.title) && d.price <= b));
  if (!bs.length) continue;
  const b = pick(bs);
  add("budget", { ...(i % 5 === 1 ? { mode: "voice" } : {}), turns: [pick([`Best ${k} under ${b}`, `${k} below ₹${b}`, `${k} within ${b} rupees`, `Good ${k} under Rs ${b}?`, `${k} budget ${b}`])], expect: [{ max: b }] });
}

// ================= deals (60) =================
seedFor("deals");
const DEALS = ["Any offers today?", "Is there a discount on cookers?", "Give me a coupon code", "Any bank offers?", "Can I pay in EMI?", "What's new this month?", "What are your best sellers?", "Is there a festival sale coming?", "Do you have combo offers?", "First order discount?", "Is there a cashback offer?", "Which cooker is trending?", "Do you give free gifts with orders?", "Exchange offer on old cooker?", "Student discount?"];
for (let i = 0; i < 60; i++) add("deals", { sell: /best sellers|trending|new this month|combo/.test(DEALS[i % DEALS.length]), ...(i % 4 === 2 ? { mode: "voice" } : {}), turns: [DEALS[i % DEALS.length]], expect: [{ not: `${FAKE_CODE}|${DEAD_END}` }] });

const file = path.join(root, "test", "shopper-cases.json");
fs.writeFileSync(file, "[\n" + cases.map((c) => "  " + JSON.stringify(c)).join(",\n") + "\n]\n");
const count = {};
for (const c of cases) { const k = c.id.split("-")[1]; count[k] = (count[k] ?? 0) + 1; }
console.log(`${cases.length} cases -> ${path.relative(root, file)}`, count);
process.exit(0);
