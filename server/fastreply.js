// Instant replies for the fast lane (fastlane.js): the reply to a clear,
// common request ("5 litre cooker for induction", "mixer under 4000") is
// written here from sentence patterns and the store's own data, with no AI, so
// it's ready in milliseconds instead of seconds. It follows the same selling
// rules as the AI's replies: one in-stock product that fits, its exact price
// and discount, why it suits them, and one next step. Two or three phrasings
// of each kind of sentence take turns, so it doesn't sound like a script.
//
// When the data doesn't give a clean answer (nothing in stock in that size or
// budget, only packs, a search that had to be relaxed), this returns null and
// the AI answers as usual. The AI sees these replies in the chat history, so
// follow-ups ("and in steel?", "why this one?") carry on naturally.

import { runTool } from "./tools.js";
import { capacities, inductionOk } from "./search.js";
import { ASKS, CLOSES } from "./fastlane.js";

let turn = 0; // which phrasing comes next
const pick = (list) => list[turn % list.length];

let spoken = false; // spoken replies write "2,100 rupees", as the AI's voice replies do
const inr = (n) => (spoken ? `${Number(n).toLocaleString("en-IN")} rupees` : `₹${Number(n).toLocaleString("en-IN")}`);
// Several products sold together: the AI explains a pack better.
const PACK = /\b(combo|set|pack|kit)\b|\s[&+]\s|\d+(?:\.\d+)?\s*(?:l|ltr|litres?),\s*\d/i;
// Hinglish: English letters with Hindi words.
const HINGLISH = /\b(chahiye|chaiye|chahie|mujhe|muje|liye|logon|log|batao|bataiye|dikhao|dikhaiye|tak|kaunsa|konsa|wala|wali|hai|hain|accha|achha|badhiya|kya|ke|ka|ki)\b/i;

// The words a person would say: "Prestige Nakshatra Plus" from
// "Prestige Nakshatra Plus Aluminium Inner Lid Pressure Cooker, 5 Litres".
const KIND_WORDS = /\s(pressure cookers?|cookers?|mixer grinders?|mixer|gas stoves?|gas table|induction cooktops?|cooktop|kadai|kadhai|dosa tawa|tawa|fry ?pans?|frying pan|electric kettles?|kettles?|air fryers?|otg|chimney|kitchen hood|rice cookers?|sandwich maker|hand blender)\b.*$/i;
const FILLER = /\s(ceramic coating|coating|cookware|non-?stick|aluminium|aluminum|hard anodi[sz]ed|stainless steel|spillage control|inner lid|outer lid|flat induction base|induction base|induction bottom|glass ?top|electric|blue|black|red|silver|white|grey|gray|green|maroon|wine|colou?r|\d+(\.\d+)?\s?liters?|\d+(\.\d+)?\s?litres?)\b/gi;
function spokenName(title) {
  const full = title.split(/\s[|–-]\s|\(|,/)[0].trim();
  let t = full.replace(KIND_WORDS, "").replace(FILLER, "").replace(/\s+\d+(\.\d+)?\s*(l|ltr|litres?|cm)\b.*$/i, "").replace(/\s+/g, " ").trim();
  if (t.split(" ").length < 2) t = full;
  return t.split(" ").slice(0, 5).join(" ");
}

const SAID_KIND = /\b(pressure cooker|rice cooker|mixer grinder|wet grinder|juicer mixer grinder|gas stove|gas table|induction cooktop|dosa tawa|roti tawa|omni tawa|tawa|kadai|fry pan|sauce pan|milk pan|electric kettle|kettle|air fryer|otg|chimney|sandwich maker|hand blender|water bottle|flask|idli cooker|paniyarakkal)\b/i;
function spokenWithKind(d, label, size) {
  const name = spokenName(d.title);
  const kind = (d.title.match(SAID_KIND)?.[0] ?? label ?? "").toLowerCase();
  const has = kind && name.toLowerCase().includes(kind.split(" ").at(-1));
  return `${name}${kind && !has ? ` ${kind}` : ""}${size ? `,${size}` : ""}`;
}

const num = (s) => Number(String(s).match(/(\d+(?:\.\d+)?)/)?.[1]);
const cmOf = (s) => num(String(s).match(/(\d+(?:\.\d+)?)\s*cm\b/i)?.[0] ?? "");
// Family sizes for pans: a 12 cm kadai is a tadka pan, not a kadai.
const FAMILY_CM = { kadai: [24, 28], "fry pan": [24, 28], tawa: [25, 30] };

// The size, price and stock of the product the reply recommends.
function chosenSize(d, size, label) {
  const vs = (d.variants ?? []).filter((x) => x.inStock && x.price);
  const span = FAMILY_CM[label];
  if (!(d.variants ?? []).length) {
    if (span && cmOf(d.title) && cmOf(d.title) < span[0] - 4) return null;
    return d.inStock && d.price ? { label: size && capacities(d).includes(size) ? `${size} L` : "", price: d.price, mrp: d.mrp, off: d.discountPct ?? 0 } : null;
  }
  let v = size ? vs.find((x) => num(x.label) === size) : null;
  if (!v && span) v = vs.find((x) => cmOf(x.label) >= span[0] && cmOf(x.label) <= span[1]) ?? vs.find((x) => cmOf(x.label) >= span[0] - 4);
  if (!v && span && vs.some((x) => cmOf(x.label))) return null; // only small sizes in stock
  v ??= vs.find((x) => x.price === d.price) ?? vs[0];
  if (!v) return null;
  const off = v.mrp > v.price ? Math.round((1 - v.price / v.mrp) * 100) : 0;
  return { label: v.label, price: v.price, mrp: v.mrp, off };
}

// Like the AI: in stock, the asked size, within budget, works on induction
// when asked (by its Base), a single product rather than a pack. Store order
// (the search's ranking) decides, except for a first look at an appliance
// without a budget, where the most affordable of the top few is the friendlier start.
// A page with next to nothing on it (no description or features, and for a
// cooker no Base) can't answer the next question ("does it work on
// induction?"), and some have specs that contradict the title (a "5 Litres"
// cooker whose Capacity says 1 L). Recommend one only when nothing fuller fits.
function thin(d) {
  const said = String(d.description ?? "").length + (d.keyFeatures ?? []).join(" ").length;
  const cooker = /cookware|pressure cooker/i.test(d.category ?? "");
  const titleL = num(String(d.title).match(/(\d+(?:\.\d+)?)\s*(?:l|ltrs?|litres?|liters?)\b/i)?.[1] ?? "");
  // One size in the spec ("1 L"), not a range ("5.5 L and above") or a pack ("3 L & 2 L").
  const specL = num(String(d.specs?.Capacity ?? "").match(/^\s*(\d+(?:\.\d+)?)\s*L\s*$/i)?.[1] ?? "");
  return (said < 80 && (!cooker || !d.specs?.Base)) || (titleL > 0 && specL > 0 && Math.abs(titleL - specL) > 0.6 && !(d.variants ?? []).length);
}

function choose(docs, s, label, startLow) {
  const ok = [];
  for (const d of docs) {
    if (!d || d.kind !== "product" || PACK.test(d.title)) continue;
    if (s.induction && !inductionOk(d)) continue;
    if (s.size_litres && !capacities(d).includes(s.size_litres)) continue;
    const v = chosenSize(d, s.size_litres, label);
    if (!v || (s.max_price && v.price > s.max_price)) continue;
    ok.push({ d, v });
  }
  if (!ok.length) return null;
  const full = ok.filter((x) => !thin(x.d));
  const pool = full.length ? full : ok;
  const best = startLow ? pool.slice(0, 4).sort((a, b) => a.v.price - b.v.price)[0] : pool[0];
  // Sorted by price, the first product the search found is the lowest-priced match.
  return { ...best, lowest: best.d === docs[0] };
}

function search(index, s) {
  const out = runTool(index, "search_products", { ...s, limit: 8 });
  // The search relaxed something (nothing in that size, budget or stock): the AI explains that best.
  if (out.startsWith("NOTE:")) return null;
  return [...out.matchAll(/^URL: (\S+)/gm)].map((m) => index.product(m[1])).filter(Boolean);
}

// One short reason in kitchen terms, from the product's own page.
function feature(d, s, label) {
  if (s.induction) return { en: "works on gas and induction", hi: "gas aur induction dono pe chalta hai" };
  const jars = d.specs?.["No of Jars"];
  // "No of Jars: 3 Jars" on a mixer; a rice cooker's "1" pot isn't a selling point ("comes with 1 jars").
  if (jars && /mixer|grinder|juicer|blender|processor/i.test(`${label} ${d.category ?? ""}`) && !/^1\b/.test(String(jars).trim())) return { en: `comes with ${/jar/i.test(jars) ? jars.toLowerCase() : `${jars} jars`}`, hi: `${/jar/i.test(jars) ? jars.toLowerCase() : `${jars} jars`} ke saath` };
  const power = d.specs?.Power;
  if (power && /\d/.test(power) && ["mixer grinder", "induction cooktop", "electric kettle", "air fryer"].includes(label)) return { en: `runs at ${power.replace(/\s*watts?/i, "W")}`, hi: `${power.replace(/\s*watts?/i, "W")} ka` };
  const w = [d.warranty, ...(d.keyFeatures ?? [])].map((f) => String(f ?? "").match(/^(\d+)\s*years?\s*warranty$/i)).find(Boolean);
  if (w) return { en: `comes with a ${w[1]} year warranty`, hi: `${w[1]} saal ki warranty ke saath` };
  return null;
}

// reply: { text, docs } or null for the AI. plan: from fastlane.js; latest: what they said.
// hinglish: the chat's language (server.js replyLanguage); "paanch litre" after
// a Hinglish turn says nothing by itself and was answered in English.
export function fastReply(index, plan, latest, { voice = false, lastReply = "", hinglish } = {}) {
  if (!plan?.fast) return null;
  spoken = voice;
  if (plan.ready) return readyReply(index, latest, lastReply, plan.shopper?.for, hinglish);
  const main = plan.searches[0];
  const shopper = plan.shopper ?? {};
  const hi = hinglish ?? HINGLISH.test(latest);
  const label = shopper.for;
  const cooker = label === "pressure cooker";
  const cookware = ["tawa", "kadai", "fry pan"].includes(label);
  const decides = plan.stage === "discover" ? (cooker ? "size" : cookware ? "stove" : "budget") : "";
  // A cooker with no size yet: show the size most families buy, and ask.
  const s = cooker && !main.size_litres ? { ...main, query: "pressure cooker 5 litre", size_litres: 5 } : main;
  const docs = search(index, s);
  if (!docs) return null;
  const chosen = choose(docs, s, label, decides === "budget");
  if (!chosen) return null;
  const { d, v, lowest } = chosen;
  turn++;

  const size = v.label && /\d/.test(v.label) ? ` ${v.label}` : "";
  // Spoken replies name the product without a link; its card still shows.
  // A listener can't see the card, so the spoken name says what it is: "the Omega Deluxe dosa tawa, 28 cm".
  const link = voice ? spokenWithKind(d, label, size) : `[${spokenName(d.title)}${size}](${d.url})`;
  // Spoken replies stay short (about 40 words): no MRP, a spoken close.
  const deal = v.off >= 5 ? (hi || voice ? `${inr(v.price)}, ${v.off}% off` : `${inr(v.price)}, ${v.off}% off the ${inr(v.mrp)} MRP`) : inr(v.price);
  const f = feature(d, s, label);
  const extra = f ? (hi ? `, aur ${f.hi}` : `, and it ${f.en}`) : "";
  // "Do you have air fryers?" is answered with a yes first.
  const yes = /^(hi[, ]+)?(do you (have|sell)|have you got|is there|are there|kya .*\bhai\b)/i.test(latest.trim()) ? (hi ? "Haan ji! " : "Yes! ") : "";

  // The next step: the question that decides the choice, or the cart.
  const ask = Object.fromEntries(Object.entries(ASKS).map(([k, q]) => [k, hi ? q.hi : q.en]));
  const close = pick(voice ? (hi ? CLOSES.voiceHi : CLOSES.voiceEn) : hi ? CLOSES.hi : CLOSES.en);

  let text;
  if (cooker && !main.size_litres) {
    text = hi
      ? `${yes}Zyaadatar families 5 litre leti hain, jaise ${link}: ${deal}${extra}. ${ask.size}`
      : `${yes}${pick([`Most families of four go for a 5 litre, like the ${link} at ${deal}${extra}.`, `A 5 litre suits most families; the ${link} is ${deal}${extra}.`])} ${ask.size}`;
  } else if (decides) {
    text = hi
      ? `${yes}${link} ek accha option hai: ${deal}${extra}. ${ask[decides]}`
      : `${yes}${pick([`The ${link} at ${deal} is a good place to start${extra}.`, `A good pick is the ${link}, ${deal}${extra}.`])} ${ask[decides]}`;
  } else if (main.sort === "price_low_to_high" && lowest) {
    // The claim names what it covers: the cheapest stainless steel 3 L cooker, not the cheapest cooker.
    const what = [main.material, main.size_litres && `${main.size_litres} L`, main.induction && "induction", label].filter(Boolean).join(" ");
    text = hi ? `Sabse sasta ${what} ${link} hai: ${deal}${extra}. ${close}` : `The most affordable ${what} is the ${link} at ${deal}${extra}. ${close}`;
  } else if (main.sort === "price_low_to_high") {
    text = hi ? `Kam budget mein ${link} accha hai: ${deal}${extra}. ${close}` : `A budget-friendly pick is the ${link} at ${deal}${extra}. ${close}`;
  } else if (cooker && shopper.people) {
    const why = hi ? `${shopper.people} logon ke liye ${main.size_litres} litre sahi size hai.` : `For ${shopper.people} people, ${main.size_litres} litres is the right size.`;
    text = hi ? `${why} ${link} best rahega: ${deal}${extra}. ${close}` : `${why} ${pick([`I'd go with the ${link} at ${deal}${extra}.`, `The ${link} is a great pick at ${deal}${extra}.`])} ${close}`;
  } else if (main.max_price) {
    text = hi
      ? `${inr(main.max_price)} ke andar ${link} best rahega: ${deal}${extra}. ${close}`
      : `${pick([`Within ${inr(main.max_price)}, I'd go with the ${link} at ${deal}${extra}.`, `For under ${inr(main.max_price)}, the ${link} is a great pick at ${deal}${extra}.`])} ${close}`;
  } else {
    text = hi
      ? `${yes}${link} badhiya rahega: ${deal}${extra}. ${close}`
      : `${yes}${pick([`I'd go with the ${link} at ${deal}${extra}.`, `The ${link} is a great pick at ${deal}${extra}.`])} ${close}`;
  }
  return { text, docs: [d] };
}

// They've decided ("I'll take it", or yes to "Shall we go with this one?"):
// how to buy, with the store's own delivery and payment terms (its FAQ and
// payment pages: free delivery above ₹500, cash on delivery for ₹500-10,000).
function readyReply(index, latest, lastReply, kind, hinglish) {
  const said = String(lastReply);
  const linked = said.match(/\[([^\]]+)\]\((https:\/\/[^)]+)\)/);
  const amounts = [...said.matchAll(/₹([\d,]+)|([\d,]{3,}) rupees/g)].map((m) => ({ at: m.index, n: Number((m[1] ?? m[2]).replace(/,/g, "")) }));
  // The product they're taking: the linked one, or (spoken, no link) the one
  // whose name and one of whose own prices the reply says.
  let d = linked && index.product(linked[2]), name = linked && `[${linked[1]}](${linked[2]})`, price = 0;
  if (d) price = amounts.find((a) => a.at > linked.index)?.n ?? 0; // "For under ₹2,500, the X is ₹2,020": ₹2,020
  else for (const x of index.docs) {
    if (x.kind !== "product") continue;
    const short = spokenName(x.title);
    const at = said.indexOf(short);
    const own = new Set([x.price, ...(x.variants ?? []).map((v) => v.price)]);
    const hit = at >= 0 && amounts.find((a) => a.at > at && own.has(a.n));
    if (!hit) continue;
    const size = said.slice(at + short.length).match(/^ (\d+(?:\.\d+)? (?:L|cm))/);
    d = x; price = hit.n; name = short + (size ? ` ${size[1]}` : "");
    break;
  }
  const what = d && name && price ? (hinglish ?? (/\b(rahega|dikhaun|dabaiye|chalega)\b/.test(lastReply) || HINGLISH.test(latest)) ? `${name}, ${inr(price)} mein.` : `the ${name} at ${inr(price)}.`) : "";
  const hi = hinglish ?? (HINGLISH.test(latest) || /\b(rahega|dikhaun|dabaiye|lein)\b/.test(lastReply));
  turn++;
  // The store's terms are the same however the reply is read: ₹500, ₹10,000.
  const free = price > 500, cod = price >= 500 && price <= 10000;
  // A new cooker: offer its spare gasket, as a salesperson would.
  const litres = (kind === "pressure cooker" || /pressure cooker/i.test(d?.category ?? "")) && Number(String(lastReply).match(/(\d+(?:\.\d+)?) L\b/)?.[1]);
  // Gaskets fit one model line and size ("Nakshatra Inner Lid ... Gasket, 5 & 6.5 Litres"):
  // only one whose name has the cooker's model and size, in stock; else none.
  const model = String(lastReply).match(/Prestige ([A-Z][a-z]+)/)?.[1];
  const sizesIn = (t) => (t.match(/([\d.&,\s]+)\s*(?:l|ltr|litres?)\b/i)?.[1] ?? "").split(/[&,\s]+/).map(Number).filter(Boolean);
  const gasket = litres && model ? search(index, { query: `${model} gasket ${litres} litre`, category: "Accessories > Gaskets" })?.find((g) => g.inStock && g.price && g.title.includes(model) && sizesIn(g.title).includes(litres)) : null;
  const gLink = gasket && (lastReply.includes("](") ? `[spare ${litres} L gasket](${gasket.url})` : `spare ${litres} litre gasket`);
  const next = gasket
    ? (hi ? `Saath mein ${gLink} bhi le lijiye, sirf ${inr(gasket.price)}?` : `Want a ${gLink} with it? It's just ${inr(gasket.price)}.`)
    : (hi ? "Kitchen ke liye kuch aur chahiye?" : "Need anything else for the kitchen?");
  const text = hi
    ? `${pick(["Badhiya choice", "Bahut accha"])}${what ? `: ${what}` : "!"} Card pe Add to cart dabaiye aur checkout kar lijiye.${free ? ` ${inr(500)} se upar delivery free hai${cod ? ", aur cash on delivery bhi milta hai" : ""}.` : ""} ${next}`
    : `${pick(["Great choice", "Lovely pick"])}${what ? `, ${what}` : "!"} Just tap Add to cart on the card and check out.${free ? ` Delivery is free on orders above ${inr(500)}${cod ? ", and cash on delivery is available" : ""}.` : ""} ${next}`;
  return { text, docs: [d, gasket].filter(Boolean) };
}
