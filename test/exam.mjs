// The catalogue exam: questions made from every product type on the website,
// each answer checked against the website's own data (data/catalog.json).
//
// Part 1, search (no AI, free, a few seconds): every in-stock product is
// found by its own name, and every product type by the names people use for
// it ("mixie", "kadhai", "gas chulha", "iron box").
// Part 2, answers (through the running server): three questions per product
// type: what do you suggest, under a budget, and one product's price and
// warranty. English, Hinglish and Malayalam.
//
//   npm run exam                                  # both parts, against http://localhost:3030
//   npm run exam -- search                        # only the search part
//   npm run exam -- answers http://localhost:3030 3   # only the answers, 3 at a time
//   npm run exam -- answers http://localhost:3030 3 kadai,rice   # only types matching these words
//   npm run exam -- languages                     # the same three questions in 8 Indian languages
//   npm run exam -- everything                    # every product type, asked in each of the 8 languages
// Results go to data/quality/exam-<time>.json.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ProductIndex } from "../server/search.js";
import { runTool } from "../server/tools.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const [part = "all", base = "http://localhost:3030", conc = "3", only = ""] = process.argv.slice(2);
const catalog = JSON.parse(fs.readFileSync(path.join(root, "data", "catalog.json"), "utf8"));
const products = catalog.filter((d) => d.kind === "product");
const byUrl = new Map(catalog.map((d) => [d.url.split("#")[0], d]));
const index = new ProductIndex(path.join(root, "data", "catalog.json"));

// How a customer says each kind of product. Categories not listed get their own last part.
const PHRASE = {
  "Accessories > Bottles and Flasks > Bottle": "water bottle", "Accessories > Bottles and Flasks > Flask": "flask",
  "Accessories > Bottles and Flasks > Stainless Steel": "stainless steel bottle", "Accessories > Gaskets": "pressure cooker gasket",
  "Accessories > Knife/Knife sets": "knife set", "Accessories > Cleaning Tools": "mop or cleaning tool",
  "Breakfast and Snacks > Kettles > Glass": "glass kettle", "Breakfast and Snacks > Kettles > Stainless Steel": "electric kettle",
  "Breakfast and Snacks > Toasters > Interchangeable Plates": "sandwich maker with interchangeable plates",
  "Chimney/ Kitchen Hood > Auto Clean": "auto clean chimney", "Chimney/ Kitchen Hood > Curved": "curved glass chimney",
  "Chimney/ Kitchen Hood > Motion Sensor": "motion sensor chimney", "Chimney/ Kitchen Hood > Slant": "slant chimney",
  "Chimney/ Kitchen Hood > T-Type": "T-type chimney", "Cooking Appliances > Gas Stove > Covertible Hob": "convertible hob",
  "Cooking Appliances > Gas Stove > Glass Top": "glass top gas stove", "Cooking Appliances > Gas Stove > Stainless Steel": "stainless steel gas stove",
  "Cooking Appliances > Induction/Infrared Cooktops > Induction Cooktops": "induction cooktop",
  "Cooking Appliances > Induction/Infrared Cooktops > Infrared": "infrared cooktop", "Cooking Appliances > OTG": "OTG oven",
  "Cookware > Cast Iron": "cast iron cookware", "Cookware > Ceramic Non-stick": "ceramic non-stick pan", "Cookware > Cookware Combo": "cookware set",
  "Cookware > Hard Anodised": "hard anodised cookware", "Cookware > Non-stick": "non-stick cookware", "Cookware > Stainless Steel": "stainless steel cookware",
  "Cookware > Triply": "triply cookware", "Cookware > Casseroles": "casserole", "Cookware > Sauce Pans": "sauce pan", "Cookware > Paniyarakkal": "paniyarakkal (paniyaram pan)",
  "Food Preparation > Mixer Grinders > Mixer Grinder": "mixer grinder", "Food Preparation > Mixer Grinders > Juicer Mixer Grinder": "juicer mixer grinder",
  "Food Preparation > Wet Grinders": "wet grinder", "Home Appliances > Irons": "electric iron", "Home Appliances > Vaccum Cleaners": "vacuum cleaner",
  "Pressure Cookers > Aluminium": "aluminium pressure cooker", "Pressure Cookers > Clip On/Flip On": "clip-on pressure cooker",
  "Pressure Cookers > Inner Lid": "inner lid pressure cooker", "Pressure Cookers > Outer Lid": "outer lid pressure cooker",
  "Pressure Cookers > Pressure Cookers Combo": "pressure cooker combo",
};
// Names people use, and the category each should find.
const SYNONYMS = {
  "induction stove": "Induction", "istri": "Irons", "mop": "Cleaning Tools", "mixie": "Mixer Grinder", "mixer": "Mixer Grinder", "kadhai": "Kadai", "kadai": "Kadai", "dosa tawa": "Dosa Tawa", "roti tawa": "Roti tawa",
  "gas chulha": "Gas Stove", "gas stove": "Gas Stove", "induction chulha": "Induction", "induction stove": "Induction", "chimney": "Chimney",
  "kitchen hood": "Chimney", "sandwich toaster": "Sandwich Maker", "electric kettle": "Kettles", "iron box": "Irons", 
  "vacuum cleaner": "Vaccum Cleaners", "water bottle": "Bottle", "otg": "OTG", "oven": "OTG", "air fryer": "Air Fryer", "rice cooker": "Rice Cooker",
  "hand blender": "Hand Blender", "chopper": "Chopper", "wet grinder": "Wet Grinders", "pressure cooker": "Pressure Cookers", "cooker": "Pressure Cookers",
  "fry pan": "Fry Pan", "frying pan": "Fry Pan", "tawa": "Tawa", "gasket": "Gaskets", "roti maker": "Roti Maker", "coffee maker": "Coffee Maker",
  "juicer": "Juicer", "egg boiler": "Egg Boiler", "knife": "Knife", "lighter": "Gas Lighter", "flask": "Flask", "casserole": "Casseroles",
};

const inStock = (d) => d.inStock || (d.variants ?? []).some((v) => v.inStock);
const prices = (d) => [d.price, d.mrp, ...(d.variants ?? []).flatMap((v) => [v.price, v.mrp])].filter(Boolean);
const shortName = (t) => t.split(/\s[|–-]\s|\s\||,|\(/)[0].trim();
const singular = (w) => w.replace(/ies$/i, "y").replace(/(s|x|ch|sh)es$/i, "$1").replace(/([^s])s$/i, "$1");
const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];

// The product types to examine: every category with something in stock.
const types = [];
for (const [cat, list] of Object.entries(Object.groupBy(products, (d) => d.category ?? ""))) {
  const leaf = cat.split(">").pop().trim();
  if (!cat || /offers?$/i.test(leaf) || !cat.includes(">")) continue; // offer collections and bare groups aren't kinds of product
  if (/Interchangeable Plates/.test(cat)) continue; // on the website this category holds ladders and bins
  const buy = list.filter((d) => inStock(d) && d.price);
  if (!buy.length) continue;
  types.push({ cat, phrase: PHRASE[cat] ?? singular(leaf).toLowerCase(), list, buy, noun: (PHRASE[cat] ?? singular(leaf)).toLowerCase().replace(/\s*\(.*\)/, "").split(" ").pop() });
}
const ofType = (t, d) => d.category === t.cat || `${d.title} ${d.category}`.toLowerCase().includes(t.noun);

// ---------- part 1: search ----------
function searchExam() {
  const missed = [];
  for (const d of products.filter(inStock)) {
    const q = shortName(d.title);
    const out = runTool(index, "search_products", { query: q, limit: 5 });
    const urls = [...out.matchAll(/^URL: (\S+)/gm)].map((m) => m[1]);
    // Several pages can carry the very same name (sizes, colours); any of them counts.
    if (!urls.some((u) => u === d.url || shortName(byUrl.get(u)?.title ?? "") === q)) missed.push({ query: q, want: d.url, got: urls.slice(0, 2) });
  }
  const wrongType = [];
  const names = [...types.map((t) => [t.phrase, t.cat]), ...Object.entries(SYNONYMS)];
  for (const [q, want] of names) {
    const out = runTool(index, "search_products", { query: q, limit: 3 });
    const top = [...out.matchAll(/^URL: (\S+)/gm)].map((m) => byUrl.get(m[1])).filter(Boolean)[0];
    const text = top ? `${top.category} ${top.title} ${(top.keyFeatures ?? []).join(" ")}`.toLowerCase() : "";
    const fits = top && (text.includes(want.toLowerCase().split(">").pop().trim().replace(/s$/, "")) ||
      q.toLowerCase().split(/\s+/).every((w) => text.includes(w.replace(/s$/, ""))) ||
      (/set|combo/.test(q) && /combo|set of|\bset\b|pack|\+|,\s*\d/i.test(top.title)));
    if (!fits) wrongType.push({ query: q, want, got: top ? `${top.title.slice(0, 50)} (${top.category})` : "nothing" });
  }
  const found = products.filter(inStock).length - missed.length;
  console.log(`\nSEARCH: ${found} of ${found + missed.length} in-stock products found by their own name; ${names.length - wrongType.length} of ${names.length} product names lead to the right kind of product.`);
  for (const m of missed.slice(0, 15)) console.log(`  not found: "${m.query}"`);
  for (const w of wrongType) console.log(`  wrong kind: "${w.query}" (wanted ${w.want}) -> ${w.got}`);
  return { found, total: found + missed.length, missed, namesRight: names.length - wrongType.length, names: names.length, wrongType };
}

// ---------- part 2: answers ----------
function questionsFor(t, i) {
  const budgetRaw = median(t.buy.map((d) => d.price));
  const budget = budgetRaw < 1000 ? Math.ceil(budgetRaw / 100) * 100 : Math.ceil(budgetRaw / 500) * 500;
  const fact = t.buy.slice().sort((a, b) => a.price - b.price)[Math.floor(t.buy.length / 2)];
  const lang = i % 6 === 5 ? "ml" : i % 3 === 1 ? "hinglish" : "en";
  const ask = {
    en: `I want to buy a ${t.phrase}. What do you suggest?`,
    hinglish: `${t.phrase} chahiye, kaunsa achha rahega?`,
    ml: `എനിക്ക് ഒരു ${t.phrase} വേണം, ഏതാണ് നല്ലത്?`,
  }[lang];
  return [
    { kind: "suggest", lang, q: ask },
    { kind: "budget", lang: "en", q: `${t.phrase} under ₹${budget.toLocaleString("en-IN")}?`, budget },
    // The full name up to any "|" (a pack's "(3 L) + Kadai" is part of its name).
    { kind: "fact", lang: "en", q: `What is the price and warranty of the ${fact.title.split(/\s[|–]\s|\s\|/)[0].trim().slice(0, 140)}?`, product: fact },
  ];
}

function check(t, item, reply) {
  const flags = [];
  const linked = [...reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => byUrl.get(m[1].split("#")[0])).filter(Boolean);
  for (const m of reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) if (!byUrl.get(m[1].split("#")[0])) flags.push(`link isn't a store page: ${m[1]}`);
  if (/having trouble answering|couldn't connect|something went wrong/i.test(reply)) flags.push("error reply");
  if (/best[- ]?sell|customer favou?rite|flying off|most popular/i.test(reply)) flags.push("popularity claim");
  const amounts = [...reply.matchAll(/₹\s?(\d[\d,]*)/g)].map((m) => Number(m[1].replace(/,/g, "")));
  const known = new Set([...linked.flatMap(prices), ...(item.product ? prices(item.product) : [])]);
  // "only ₹140 more", "you save ₹1,000": differences between the quoted prices.
  for (const a of [...known]) for (const b of [...known]) if (a > b) known.add(a - b);
  for (const a of amounts) if (!known.has(a) && a !== item.budget && a > 99 && !products.some((d) => prices(d).includes(a))) flags.push(`price ₹${a} matches no product`);
  if (item.lang === "ml" && !/[ഀ-ൿ]/.test(reply)) flags.push("asked in Malayalam, answered in another language");
  if (item.kind === "suggest") {
    const good = linked.filter((d) => ofType(t, d) && inStock(d));
    if (!good.length) flags.push(linked.length ? `recommended no in-stock ${t.phrase} (linked: ${linked.map((d) => d.title.slice(0, 40)).join("; ")})` : `no product linked for "${t.phrase}"`);
  }
  if (item.kind === "budget") {
    const within = linked.some((d) => ofType(t, d) && prices(d).some((p) => p <= item.budget));
    const saidNone = /nothing (under|below|within)|no .{0,30}(under|below|within)|not .{0,20}(under|below|within)|above your budget|over your budget|cheapest/i.test(reply);
    if (!within && !saidNone) flags.push(`no ${t.phrase} within ₹${item.budget} recommended, and didn't say there's none`);
  }
  if (item.kind === "fact") {
    const p = item.product;
    const said = amounts.some((a) => prices(p).includes(a)) || prices(p).some((x) => reply.replace(/,/g, "").includes(String(x)));
    if (!said) flags.push(`didn't give the price of ${shortName(p.title)} (₹${p.price})`);
    const years = String(p.warranty ?? "").match(/(\d+)\s*years?/i)?.[1];
    // The website sometimes says both ("Lifetime (2 Years) Manufacturer Warranty"); either is fine.
    const lifetime = /lifetime/i.test(p.warranty ?? "") && /lifetime/i.test(reply);
    if (years && !lifetime && !new RegExp(`\\b${years}[\\s-]*(year|yr|saal)`, "i").test(reply)) flags.push(`didn't give the ${years}-year warranty`);
  }
  return flags;
}

async function ask(text, visitor) {
  const t0 = performance.now();
  const r = await fetch(`${base}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: text }], mode: "text", visitor }) });
  const raw = await r.text();
  const shown = raw.slice(raw.lastIndexOf("\u001f") + 1);
  return { reply: shown.split("\u001e")[0].trim(), secs: +((performance.now() - t0) / 1000).toFixed(1) };
}

async function answersExam() {
  const words = only.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean);
  const chosen = types.filter((t) => !words.length || words.some((w) => `${t.cat} ${t.phrase}`.toLowerCase().includes(w)));
  const jobs = chosen.flatMap((t, i) => questionsFor(t, i).map((item) => ({ t, item })));
  console.log(`\nANSWERS: ${jobs.length} questions about ${chosen.length} kinds of product, ${conc} at a time…`);
  let next = 0, n = 0;
  const results = [];
  await Promise.all(Array.from({ length: Number(conc) || 1 }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      const { reply, secs } = await ask(job.item.q, `examtest${String(n++).padStart(4, "0")}`);
      const flags = check(job.t, job.item, reply);
      results.push({ type: job.t.cat, phrase: job.t.phrase, kind: job.item.kind, lang: job.item.lang, question: job.item.q, reply, secs, flags });
      process.stdout.write(flags.length ? "x" : ".");
    }
  }));
  const failed = results.filter((r) => r.flags.length);
  console.log(`\n${results.length - failed.length} of ${results.length} answers passed.`);
  const byType = Object.groupBy(failed, (r) => r.phrase);
  for (const [phrase, list] of Object.entries(byType)) console.log(`  ${phrase}: ${list.map((r) => `[${r.kind}${r.lang !== "en" ? "/" + r.lang : ""}] ${r.flags.join("; ")}`).join(" | ")}`);
  return { passed: results.length - failed.length, total: results.length, results };
}

// ---------- part 3: Indian languages ----------
// The same three questions, written as a customer would in each language. The
// answer must come back in that language's script, with real products.
const SCRIPTS = { hi: /[\u0900-\u097F]/g, mr: /[\u0900-\u097F]/g, bn: /[\u0980-\u09FF]/g, ta: /[\u0B80-\u0BFF]/g, te: /[\u0C00-\u0C7F]/g, gu: /[\u0A80-\u0AFF]/g, kn: /[\u0C80-\u0CFF]/g, ml: /[\u0D00-\u0D7F]/g };
const NAMES = { hi: "Hindi", bn: "Bengali", ta: "Tamil", te: "Telugu", mr: "Marathi", gu: "Gujarati", kn: "Kannada", ml: "Malayalam" };
const LANG_QS = {
  hi: ["मुझे 4 लोगों के लिए प्रेशर कुकर चाहिए, हम गैस पर खाना बनाते हैं। कौन सा अच्छा रहेगा?", "4000 रुपये से कम में मिक्सर ग्राइंडर दिखाइए।", "डोसा बनाने के लिए नॉन-स्टिक तवा है क्या?"],
  bn: ["আমাদের পরিবারে ৪ জন, গ্যাসে রান্না করি। কোন প্রেশার কুকারটা ভালো হবে?", "৪০০০ টাকার মধ্যে একটা মিক্সার গ্রাইন্ডার দেখান।", "দোসা বানানোর জন্য নন-স্টিক তাওয়া আছে?"],
  ta: ["எங்கள் வீட்டில் 4 பேர், கேஸ் அடுப்பில் சமைக்கிறோம். எந்த பிரஷர் குக்கர் நல்லது?", "4000 ரூபாய்க்குள் ஒரு மிக்ஸர் கிரைண்டர் காட்டுங்கள்.", "தோசை சுட நான்-ஸ்டிக் தவா இருக்கிறதா?"],
  te: ["మా ఇంట్లో 4 మంది ఉన్నారు, గ్యాస్ మీద వంట చేస్తాం. ఏ ప్రెషర్ కుక్కర్ బాగుంటుంది?", "4000 రూపాయల లోపు మిక్సర్ గ్రైండర్ చూపించండి.", "దోశ వేయడానికి నాన్-స్టిక్ పెనం (తవా) ఉందా?"],
  mr: ["आमच्या घरी 4 जण आहोत, गॅसवर स्वयंपाक करतो. कोणता प्रेशर कुकर चांगला आहे?", "4000 रुपयांच्या आत मिक्सर ग्राइंडर दाखवा.", "डोसा करण्यासाठी नॉन-स्टिक तवा आहे का?"],
  gu: ["અમારા ઘરમાં 4 લોકો છીએ, ગેસ પર રસોઈ કરીએ છીએ. કયું પ્રેશર કુકર સારું રહેશે?", "4000 રૂપિયાની અંદર મિક્સર ગ્રાઇન્ડર બતાવો.", "ઢોસા બનાવવા માટે નોન-સ્ટિક તવી છે?"],
  kn: ["ನಮ್ಮ ಮನೆಯಲ್ಲಿ 4 ಜನ ಇದ್ದೇವೆ, ಗ್ಯಾಸ್ ಮೇಲೆ ಅಡುಗೆ ಮಾಡುತ್ತೇವೆ. ಯಾವ ಪ್ರೆಶರ್ ಕುಕ್ಕರ್ ಒಳ್ಳೆಯದು?", "4000 ರೂಪಾಯಿಯೊಳಗೆ ಮಿಕ್ಸರ್ ಗ್ರೈಂಡರ್ ತೋರಿಸಿ.", "ದೋಸೆ ಮಾಡಲು ನಾನ್-ಸ್ಟಿಕ್ ತವಾ ಇದೆಯಾ?"],
  ml: ["ഞങ്ങളുടെ വീട്ടിൽ 4 പേരുണ്ട്, ഗ്യാസിലാണ് പാചകം. ഏത് പ്രഷർ കുക്കറാണ് നല്ലത്?", "4000 രൂപയ്ക്കുള്ളിൽ ഒരു മിക്സർ ഗ്രൈൻഡർ കാണിക്കൂ.", "ദോശ ചുടാൻ നോൺ-സ്റ്റിക് തവ ഉണ്ടോ?"],
};
async function languagesExam() {
  const jobs = Object.entries(LANG_QS).flatMap(([lang, qs]) => qs.map((q, i) => ({ lang, q, kind: ["cooker", "mixer", "tawa"][i] })));
  const langs = only.split(",").map((w) => w.trim()).filter(Boolean);
  const chosen = jobs.filter((j) => !langs.length || langs.includes(j.lang));
  console.log(`\nLANGUAGES: ${chosen.length} questions in ${new Set(chosen.map((j) => j.lang)).size} languages, ${conc} at a time…`);
  let next = 0, n = 0;
  const results = [];
  await Promise.all(Array.from({ length: Number(conc) || 1 }, async () => {
    while (next < chosen.length) {
      const job = chosen[next++];
      const { reply, secs } = await ask(job.q, `examtest${String(9000 + n++)}`);
      const flags = [];
      const linked = [...reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => byUrl.get(m[1].split("#")[0])).filter(Boolean);
      // Its own script, at least a sentence of it; Hindi and Marathi share Devanagari.
      const mine = (reply.replace(/\[[^\]]*\]\([^)]*\)/g, "").match(SCRIPTS[job.lang]) ?? []).length;
      if (mine < 20) flags.push(`not answered in ${NAMES[job.lang]} script`);
      for (const [other, re] of Object.entries(SCRIPTS)) if (other !== job.lang && !(["hi", "mr"].includes(other) && ["hi", "mr"].includes(job.lang)) && (reply.match(re) ?? []).length > 5) flags.push(`has ${NAMES[other]} script in it`);
      if (/having trouble answering|couldn't connect/i.test(reply)) flags.push("error reply");
      const of = (re) => linked.filter((d) => re.test(`${d.title} ${d.category}`) && inStock(d));
      if (job.kind === "cooker") {
        const cookers = of(/pressure cooker/i);
        if (!cookers.length) flags.push("no in-stock pressure cooker recommended");
        else if (!cookers.some((d) => /\b5(\.0)?\s?(l|ltr|litre)/i.test(d.title) || (d.variants ?? []).some((v) => /^5(\.0)?\s?l/i.test(v.label)))) flags.push("no 5 L cooker for 4 people");
      }
      if (job.kind === "mixer" && !of(/mixer|grinder/i).some((d) => prices(d).some((p) => p <= 4000)) && !/4,?000/.test(reply)) flags.push("no mixer grinder within ₹4,000");
      if (job.kind === "tawa" && !of(/tawa|tava/i).length) flags.push("no in-stock tawa recommended");
      for (const m of reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) if (!byUrl.get(m[1].split("#")[0])) flags.push(`link isn't a store page: ${m[1]}`);
      results.push({ lang: job.lang, kind: job.kind, question: job.q, reply, secs, flags });
      process.stdout.write(flags.length ? "x" : ".");
    }
  }));
  console.log("");
  for (const lang of Object.keys(LANG_QS)) {
    const mine = results.filter((r) => r.lang === lang);
    if (!mine.length) continue;
    const bad = mine.filter((r) => r.flags.length);
    console.log(`  ${NAMES[lang].padEnd(10)} ${mine.length - bad.length} of ${mine.length}${bad.length ? "   " + bad.map((r) => `[${r.kind}] ${r.flags.join("; ")}`).join(" | ") : ""}`);
  }
  const passed = results.filter((r) => !r.flags.length).length;
  console.log(`${passed} of ${results.length} language answers passed.`);
  return { passed, total: results.length, results };
}

// ---------- part 4: every product type in every language ----------
// "I want to buy a {product}, which is good?" the way people ask: the product's
// name in English, the rest in their language.
const ASK_IN = {
  hi: "मुझे एक {p} खरीदना है, कौन सा अच्छा रहेगा?", bn: "আমি একটা {p} কিনতে চাই, কোনটা ভালো হবে?",
  ta: "நான் ஒரு {p} வாங்க விரும்புகிறேன், எது நல்லது?", te: "నేను ఒక {p} కొనాలనుకుంటున్నాను, ఏది బాగుంటుంది?",
  mr: "मला एक {p} घ्यायचा आहे, कोणता चांगला आहे?", gu: "મારે એક {p} ખરીદવું છે, કયું સારું રહેશે?",
  kn: "ನಾನು ಒಂದು {p} ಕೊಳ್ಳಬೇಕು, ಯಾವುದು ಒಳ್ಳೆಯದು?", ml: "എനിക്ക് ഒരു {p} വാങ്ങണം, ഏതാണ് നല്ലത്?",
};
async function everythingExam() {
  const langs = only.split(",").map((w) => w.trim()).filter(Boolean);
  const jobs = types.flatMap((t) => Object.entries(ASK_IN).filter(([l]) => !langs.length || langs.includes(l)).map(([lang, tpl]) => ({ t, lang, q: tpl.replace("{p}", t.phrase.replace(/\s*\(.*\)/, "")) })));
  console.log(`\nEVERYTHING: ${jobs.length} questions (${types.length} product types × ${new Set(jobs.map((j) => j.lang)).size} languages), ${conc} at a time…`);
  let next = 0, n = 0;
  const results = [];
  await Promise.all(Array.from({ length: Number(conc) || 1 }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      let reply = "", secs = 0;
      try { ({ reply, secs } = await ask(job.q, `examtest${String(20000 + n++)}`)); } catch (e) { reply = `(request failed: ${e.message})`; }
      const flags = check(job.t, { kind: "suggest", lang: "x" }, reply).filter((f) => !/Malayalam/.test(f));
      const mine = (reply.replace(/\[[^\]]*\]\([^)]*\)/g, "").match(SCRIPTS[job.lang]) ?? []).length;
      if (mine < 20) flags.push(`not answered in ${NAMES[job.lang]} script`);
      for (const [other, re] of Object.entries(SCRIPTS)) if (other !== job.lang && !(["hi", "mr"].includes(other) && ["hi", "mr"].includes(job.lang)) && (reply.match(re) ?? []).length > 5) flags.push(`has ${NAMES[other]} script in it`);
      results.push({ type: job.t.cat, phrase: job.t.phrase, lang: job.lang, question: job.q, reply, secs, flags });
      process.stdout.write(flags.length ? "x" : ".");
    }
  }));
  console.log("");
  for (const lang of Object.keys(ASK_IN)) {
    const mine = results.filter((r) => r.lang === lang);
    if (!mine.length) continue;
    const bad = mine.filter((r) => r.flags.length);
    console.log(`  ${NAMES[lang].padEnd(10)} ${mine.length - bad.length} of ${mine.length}${bad.length ? "   " + bad.map((r) => `${r.phrase}: ${r.flags.join("; ")}`).join(" | ") : ""}`);
  }
  const passed = results.filter((r) => !r.flags.length).length;
  console.log(`${passed} of ${results.length} passed.`);
  return { passed, total: results.length, results };
}

const out = { at: new Date().toISOString(), types: types.length };
if (part === "all" || part === "search") out.search = searchExam();
if (part === "all" || part === "answers") out.answers = await answersExam();
if (part === "all" || part === "languages") out.languages = await languagesExam();
if (part === "everything") out.everything = await everythingExam();
const dir = path.join(root, "data", "quality");
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `exam-${out.at.replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 1));
console.log(`\nResults: ${path.relative(root, file)}`);
process.exit(0);
