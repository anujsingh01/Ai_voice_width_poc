// Store tools Claude can call while answering, so it isn't limited to the few
// products the first search guessed: it can search again with better words,
// a category, a price range or cheapest-first, and open a product's full page.
// Used by the API tool loop in server.js and, for Demo mode, by mcp.js.

import { formatDoc, capacities, inductionOk, tokenize, isNew, rewriteQuery } from "./search.js";

export const TOOLS = [
  {
    name: "search_products",
    description:
      "Search the Prestige online store's catalogue. Use it whenever the products already shown don't fit what the customer actually wants: a different product type, a feature, a budget, cheapest/most powerful, or to compare. Search again with other words or another category if the results miss. Returns up to `limit` products with price, sizes, stock, key features and specs.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look for, in English store words, e.g. 'induction cooktop energy saving', 'stainless steel pressure cooker 5 litre', 'mixer grinder 750W'. Can be empty when a category is given." },
        category: { type: "string", description: "Only products whose category contains this text, from the category list, e.g. 'Induction Cooktops', 'Mixer Grinder', 'Pressure Cookers', 'Gas Stove'." },
        material: { type: "string", enum: ["stainless steel", "aluminium", "hard anodised", "triply", "cast iron", "non-stick", "ceramic", "glass"], description: "Only products of this material." },
        size_litres: { type: "number", description: "Only products available in this size, in litres (cookers, kadais, kettles, rice cookers)." },
        induction: { type: "boolean", description: "true: only products that work on induction; false: only ones that don't say so." },
        min_price: { type: "number", description: "Lowest price in rupees." },
        max_price: { type: "number", description: "Highest price in rupees." },
        in_stock_only: { type: "boolean", description: "Only products that can be bought now. Default true." },
        sort: { type: "string", enum: ["relevance", "price_low_to_high", "price_high_to_low", "discount_high_to_low", "watts_high_to_low", "watts_low_to_high", "size_high_to_low", "size_low_to_high", "newest"], description: "Default relevance. discount_high_to_low is for offers, deals and sales (an empty query searches the whole store). Watts sorting is for appliances (most powerful, lowest power draw). Size sorting is for \"a bigger / smaller one\" (tawas and pans by cm, cookers and kadais by litres). newest is for new launches (only products added in the last 45 days; an empty query searches the whole store)." },
        limit: { type: "integer", description: "How many products, 1-10. Default 6." },
      },
      required: ["query"],
    },
  },
  {
    name: "get_product",
    description: "Full details of one product by its URL: every size and price, stock, features, specs, description, warranty terms and care instructions. Use for detailed questions about one product.",
    input_schema: {
      type: "object",
      properties: { url: { type: "string", description: "The product's URL from a search result." } },
      required: ["url"],
    },
  },
  {
    name: "store_policy",
    description: "The store's own pages on returns, refunds, cancellation, delivery/shipping, payment, warranty registration, service and FAQs. Use for any question about orders or policies.",
    input_schema: {
      type: "object",
      properties: { topic: { type: "string", description: "e.g. 'return damaged product', 'delivery time', 'cancel order', 'cash on delivery'." } },
      required: ["topic"],
    },
  },
];

// Product categories with how many products each has, for the system prompt,
// so Claude knows what the store sells and the exact names to filter by.
export function categoryList(index) {
  const counts = new Map();
  for (const d of index.docs) if (d.kind === "product" && d.category && !/^Shubhutsav/i.test(d.category)) counts.set(d.category, (counts.get(d.category) ?? 0) + 1);
  return [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([c, n]) => `${c} (${n})`).join("; ");
}

// Lowest in-stock price, or the price of the size asked for.
const lowest = (d, size) => {
  const vs = (d.variants ?? []).filter((v) => v.inStock && (!size || parseFloat(v.label) === size));
  const ps = (vs.length ? vs.map((v) => v.price) : [d.price]).filter(Boolean);
  return ps.length ? Math.min(...ps) : Infinity;
};
// Motor or heating power in watts, from the specs or the name ("750W", "Wattage: 1600 W").
const watts = (d) => {
  const t = `${Object.entries(d.specs ?? {}).filter(([k]) => /watt|power/i.test(k)).map(([, v]) => v).join(" ")} ${d.title}`;
  const m = t.match(/(\d{3,4})\s*-?\s*(?:w|watts?)\b/i);
  return m ? Number(m[1]) : 0;
};
// How a product shows a material: in its name, Material spec or features. Some
// hard anodised pages list "Stainless Steel" as the material, so the name wins.
const UNCOATED = new Set(["stainless steel", "cast iron", "triply"]);
const COATED = /non[- ]?stick|ceramic|ceraglide|granite|honeycomb|hexa ?magic|teflon|\bomega\b/i;
const MATERIAL = {
  // "Non-stick Stainless Steel Kadai" is coated: not what someone giving up non-stick asked for.
  "stainless steel": [/stainless|\bsteel\b/i, /hard[- ]?anodi|alumin|non[- ]?stick|ceramic|honeycomb|hexa ?magic/i],
  aluminium: [/alumin/i],
  "hard anodised": [/hard[- ]?anodi/i],
  triply: [/tri[- ]?ply/i],
  "cast iron": [/cast[- ]?iron/i],
  "non-stick": [/non[- ]?stick/i],
  ceramic: [/ceramic/i],
  glass: [/glass/i],
};
const sizes = (d) => {
  const v = (d.variants ?? []).filter((x) => !Number.isNaN(parseFloat(x.label)));
  return v.length ? v.filter((x) => x.inStock).map((x) => parseFloat(x.label)) : capacities(d);
};
// Words that name a kind of product rather than a model, so "Deluxe Plus
// pressure cooker" leaves the model name "deluxe plus".
const GENERIC = new Set(["prestige", "ttk", "pressure", "cooker", "cookers", "mixer", "grinder", "grinders", "gas", "stove", "stoves", "cooktop", "cooktops", "induction", "kettle", "electric", "tawa", "kadai", "pan", "fry", "litre", "litres", "liter", "l", "ltr", "burner", "burners", "with", "and", "for", "the", "a", "of", "set", "best", "good", "energy", "saving", "cheap", "cheapest", "price"]);
const buyable = (d) => d.inStock || (d.variants ?? []).some((v) => v.inStock);
// A sold-out product that matches the customer's words better than anything in
// stock: all but one of at least 4 words, and more of them than any buyable one.
const FILLER = new Set(["i", "want", "need", "this", "that", "product", "one", "please", "buy", "show", "me", "the", "a", "chahiye", "mujhe"]);
function soldOutNamed(index, query) {
  const q = [...new Set(tokenize(query).filter((t) => !FILLER.has(t)))];
  if (q.length < 4) return null;
  let best = null, bestHits = 0, inStockHits = 0;
  for (const d of index.docs) {
    if (d.kind !== "product") continue;
    const t = new Set(tokenize(d.title));
    const hits = q.filter((x) => t.has(x)).length;
    if (buyable(d)) inStockHits = Math.max(inStockHits, hits);
    else if (hits > bestHits) { best = d; bestHits = hits; }
  }
  return best && bestHits >= q.length - 1 && bestHits > inStockHits ? best : null;
}

// Cooker spare parts (gaskets, separators) only show up
// when the customer asks for a part, so "pressure cooker under 800" doesn't
// come back as a list of gaskets.
const PART_WORDS = /gasket|separator|whistle|valve|spare|accessor|part|handle|lid|knob|jar|blade|burner cap|sealing|ring|filter/i;
const NONE = "No products match";
const COOKER_PART = /gasket|cooker separator|spare/i; // categories of cooker spare parts
// Kinds of product. When the words name one ("pressure cooker", "induction
// cooktop"), every result must be that kind, so a loose word match can't
// bring back an OTG for "9 litre pressure cooker".
const KINDS = ["pressure cooker", "induction cooktop", "gas stove", "mixer grinder", "wet grinder", "juicer mixer grinder", "air fryer", "rice cooker", "hand blender", "sandwich maker", "water purifier", "kettle", "toaster", "chimney", "kadai", "tawa", "fry pan", "otg", "oven", "juicer", "idli", "hob", "flask", "bottle", "lunch box", "casserole", "tope", "handi", "cookware set", "wok", "sauce pan", "iron", "vacuum cleaner", "dishwasher", "gasket", "whistle", "safety valve", "knife", "mop", "ladder", "dust bin", "gas lighter", "lighter", "cutter", "barbeque", "dispenser", "cooker separator", "separator"].map((k) => k.split(" "));
const stem = (t) => t.replace(/(es|s)$/, "");
const KIND_WORDS = new Set(KINDS.flatMap((k) => k));
// A title's words with "tri-ply" written "triply", kept per title (asked thousands of times in a search).
const FLAT = new Map();
function flatWords(text) {
  let w = FLAT.get(text);
  if (!w) { w = tokenize(String(text).toLowerCase().replace(/\btri[\s-]?ply\b/g, "triply")); if (FLAT.size > 20000) FLAT.clear(); FLAT.set(text, w); }
  return w;
}

function kindOf(query) {
  // An induction cooktop's "whistle counter" is a feature, not a cooker whistle.
  const q = tokenize(query).map(stem).join(" ").replace(/\bwhistle (counter|count|counting)\b/g, "whistlecounter");
  // "gasket for pressure cooker" asks for the gasket: a part beats the product it fits.
  const part = (k) => PART_WORDS.test(k.join(" "));
  return KINDS.filter((k) => ` ${q} `.includes(` ${k.map(stem).join(" ")} `)).sort((a, b) => part(b) - part(a) || b.length - a.length)[0];
}

// A search that comes back empty is retried the way a good salesperson
// would: over budget -> the cheapest without the limit; no such size -> the
// sizes there are (and that size in other models); no such material, stove
// type or stock -> the nearest matches. A NOTE says what was relaxed, so the
// answer can say "nothing under ₹800, the cheapest is...".
// Things customers ask for that the store doesn't sell. Without this a search
// returns whatever mentions the word (kitchen wipes for "fridge", a multi-pan
// for "lunch box") and the answer once said Prestige has "great tiffin options".
const NOT_SOLD = [
  [/\b(fridge|refrigerator)s?\b/i, "fridges", ""],
  [/\bwashing machines?\b/i, "washing machines", ""],
  [/\b(air conditioners?|\bac\b)/i, "air conditioners", ""],
  [/\b(television|tv)s?\b/i, "TVs", ""],
  [/\b(geysers?|water heaters?)\b/i, "geysers", ""],
  [/\b(ceiling|table|pedestal|wall|standing) fans?\b|^\W*(a |any )?fans?\W*$/i, "fans", ""],
  [/\bexhaust fans?\b/i, "exhaust fans", "kitchen chimney"],
  [/\b(lunch ?box(es)?|tiffins?)\b/i, "lunch boxes or tiffins", "steel water bottle"],
  [/\bmicrowave(?! (safe|coffee|pressure))( ovens?)?\b/i, "microwave ovens", "otg"],
  [/\bdish ?washers?\b(?! safe)/i, "dishwashers", ""],
];
export function notSold(query) {
  const hit = NOT_SOLD.find(([re]) => re.test(query));
  return hit ? { what: hit[1], alt: hit[2] } : null;
}

function searchWithFallbacks(index, input) {
  input = { ...input };
  const query = String(input.query ?? "");
  // "Exhaust fan or chimney?": they asked for something we do sell too.
  const none = /chimney|hood/i.test(query) ? null : notSold(query);
  if (none) {
    const alt = none.alt ? searchProducts(index, { query: none.alt, limit: 2, max_price: input.max_price }) : "";
    return `NOTE: The store doesn't sell ${none.what}: no product here is one. Say so plainly in one short line, never suggest that it does.${alt && !alt.startsWith(NONE) ? ` If it truly fits their need, offer the nearest thing we do sell, below; otherwise offer our team's call back.\n\n${alt}` : " Then offer our team's call back, or ask what else they need for the kitchen."}`;
  }
  // "Deluxe Alpha 8 litre" names a size in the words: use it as a size filter.
  const said = query.match(/(\d+(?:\.\d+)?)\s*-?\s*(?:l|ltr|litres?|liters?)\b/i);
  // Not for parts: a "gasket 5 litre" fits a 5 L cooker; its page lists the models instead.
  if (said && !input.size_litres && !PART_WORDS.test(query)) input.size_litres = Number(said[1]);
  let out = searchProducts(index, input);
  if (!out.startsWith(NONE)) {
    // The exact product they named is sold out, but similar ones are in stock
    // ("Prestige Non-stick Fry Pan 20cm OSP IB": the store shows Notify Me). The
    // in-stock pans used to come back alone and were offered as if they were it.
    const gone = input.in_stock_only !== false && soldOutNamed(index, query);
    return gone ? `NOTE: The exact product they named, ${gone.title}, is out of stock right now (the store shows "Notify me"). Say that first, plainly, then offer the nearest in-stock option below, or our team's call back when it's back.\n${formatDoc(gone)}\n\n======\n\nNEAREST IN STOCK INSTEAD:\n${out}` : out;
  }
  // Exactly what they asked for, but sold out (the 5 L separator): that comes
  // first, so the answer doesn't say the store has no such thing.
  let soldOut = "";
  if (input.in_stock_only !== false) {
    const o = searchProducts(index, { ...input, in_stock_only: false, limit: 2 });
    // Only when the sold-out product is the thing asked for: "fridge" once
    // matched kitchen wipes that mention a fridge, and was called out of stock.
    const first = `${(o.match(/^PRODUCT: (.*)$/m) ?? [])[1] ?? ""} ${(o.match(/^CATEGORY: (.*)$/m) ?? [])[1] ?? ""}`;
    const kind = kindOf(query);
    const titled = ` ${tokenize(first).map(stem).join(" ")} `;
    const isIt = kind ? titled.includes(` ${kind.map(stem).join(" ")} `) : tokenize(query).some((t) => t.length >= 4 && !GENERIC.has(t) && titled.includes(` ${stem(t)} `));
    if (!o.startsWith(NONE) && isIt) soldOut = `NOTE: Exactly this is out of stock right now. Say so plainly, and offer the nearest in-stock option below if one fits, or our team's call back when it's back.\n${o}`;
  }
  const withSoldOut = (alt) => (soldOut ? `${soldOut}${alt ? `\n\n======\n\nNEAREST IN STOCK INSTEAD:\n${alt}` : ""}` : alt);
  const notes = [];
  let cur = input;
  const steps = [
    // "What discount is there on the Iris mixer grinder?": none of them is on
    // offer right now, which isn't the same as not selling them.
    ["sort", (i) => i.sort === "discount_high_to_low" ? "None of these has a discount right now; they sell at the full price shown (say so plainly, never that we don't sell them):" : "", (i) => ({ ...i, sort: "relevance" })],
    ["max_price", (i) => `Nothing matches at or under ₹${i.max_price}; the cheapest ones without that limit:`, (i) => ({ ...i, max_price: 0, sort: "price_low_to_high" })],
    ["size_litres", (i) => `Nothing matches in ${i.size_litres} L; the same products in the sizes there are:`, (i) => ({ ...i, size_litres: 0 })],
    // Asked for steel or cast iron (often "no more non-stick"): the nearest other
    // material is still an uncoated one; a non-stick tawa isn't "nearest".
    ["material", (i) => `Nothing matches in ${i.material}; the nearest matches in other materials:`, (i) => ({ ...i, material: "", uncoated: i.uncoated || UNCOATED.has(i.material) })],
    ["induction", (i) => i.induction ? `Nothing like this works on induction. These are the nearest matches, and none of them is for induction (Base: Non Induction, or not stated): say so plainly, never say they work on induction:` : `Nothing matches as a non-induction model; the nearest matches:`, (i) => ({ ...i, induction: undefined })],
    ["min_price", () => `Nothing matches above that price; the nearest matches:`, (i) => ({ ...i, min_price: 0 })],
    // Everything filed under "Idli Cookers" is sold out, while a Multi-Kadai
    // with idli plates, filed elsewhere, is in stock: look across the store.
    ["category", (i) => `Nothing in stock under ${i.category}; matching products filed elsewhere in the store:`, (i) => ({ ...i, category: "" })],
  ];
  for (const [key, note, relax] of steps) {
    if (!cur[key] && cur[key] !== false) continue;
    if (key === "sort" && cur.sort !== "discount_high_to_low") continue;
    notes.push(note(cur));
    const size = key === "size_litres" ? cur.size_litres : 0;
    cur = relax(cur);
    out = searchProducts(index, cur);
    if (out.startsWith(NONE)) continue;
    // A named model without that size: also show that size in other models.
    const kind = tokenize(query).filter((t) => GENERIC.has(t) && !/^(prestige|ttk|best|good|cheap|cheapest|price|with|and|for|the|a|of|set)$/.test(t)).join(" ");
    if (size && kind && kind !== tokenize(query).join(" ")) {
      const other = searchProducts(index, { ...input, query: kind, size_litres: size, limit: 2, max_price: 0 });
      if (!other.startsWith(NONE)) out += `\n\n---\n\nOTHER MODELS IN ${size} L:\n${other}`;
    }
    return withSoldOut(`NOTE: ${notes.join(" ")}\n${out}`);
  }
  if (soldOut) return soldOut;
  if (input.in_stock_only !== false) {
    out = searchProducts(index, { ...cur, in_stock_only: false });
    if (!out.startsWith(NONE)) return `NOTE: ${[...notes, "None of these are in stock right now; out-of-stock matches:"].join(" ")}\n${out}`;
  }
  return out;
}

// In the category asked for. The website files its festive-offer products only
// under the offer collection ("Shubhutsav Offers"): they still count as what
// they are (a cooker in "Pressure Cookers"), by the words in their title.
const GROUPS = /^(cookware|cooking appliance|food preparation|accessorie|breakfast and snack|home appliance|kitchen appliance)$/;
function inCategory(d, want) {
  const cat = (d.category ?? "").toLowerCase();
  if (cat.includes(want)) return true;
  if (!/\boffers?\b/.test(cat)) return false;
  const title = d.title.toLowerCase();
  // Every level: a glass-top stove on offer isn't under "Gas Stove > Stainless Steel".
  const parts = want.split(">").map((s) => s.trim().replace(/s$/, "")).filter((s) => s && !GROUPS.test(s));
  return parts.length > 0 && parts.every((s) => title.includes(s));
}

// A product's size for "a bigger one": its diameter in cm (tawas, pans), or
// else its capacity in litres (cookers, kadais), from the title or specs.
function sizeOf(d) {
  // Sizes sold as options on one page ("25 cm", "28 cm"): the biggest in stock.
  const opts = (d.variants ?? []).filter((v) => v.inStock !== false).map((v) => sizeOf({ title: v.label ?? "", specs: {} })).filter(Boolean);
  if (opts.length) return Math.max(...opts);
  const text = `${d.title} ${Object.entries(d.specs ?? {}).map(([k, v]) => `${k} ${v}`).join(" ")}`;
  const cm = text.match(/(\d+(?:\.\d+)?)\s*cm\b/i);
  if (cm) return Number(cm[1]);
  const l = text.match(/(\d+(?:\.\d+)?)\s*(?:l|ltr|ltrs|litres?|liters?)\b/i);
  return l ? Number(l[1]) : 0;
}

const PACK_KINDS = /stove|hob|chimney|fryer|oven|mixer|grinder|kettle|cooktop|tawa|kadai|pan\b|cooker|iron|toaster|juicer|sandwich|blender|purifier/;
// Two words side by side in the query that also stand side by side in product
// titles, one of them not a generic word: "tadka pan", "milk pan", "biryani pot".
let titleTokens;
function titlePhraseHits(index, query) {
  const q = tokenize(query).filter((t) => t !== "prestige" && !/^\d/.test(t));
  const pairs = [];
  for (let i = 0; i + 1 < q.length; i++) if (!(GENERIC.has(q[i]) && GENERIC.has(q[i + 1])) && !PAIR_SKIP.test(q[i]) && !PAIR_SKIP.test(q[i + 1])) pairs.push(` ${q[i]} ${q[i + 1]} `);
  if (!pairs.length) return [];
  titleTokens ??= new Map(index.docs.filter((d) => d.kind === "product").map((d) => [d, ` ${tokenize(d.title).join(" ")} `]));
  const hits = [...titleTokens].filter(([, t]) => pairs.some((p) => t.includes(p))).map(([d]) => d);
  return hits.length <= 40 ? hits : [];
}
const PAIR_SKIP = /^(with|and|for|the|a|of|in|on|to|small|big|large|medium|best|good|cheap|cheapest|new|black|white|silver|blue|red|steel|stainless|aluminium|non|stick|hard|anodised|plus|deluxe)$/;
function searchProducts(index, input) {
  {
    const limit = Math.min(10, Math.max(1, Number(input.limit) || 6));
    const query = rewriteQuery(String(input.query ?? "").trim());
    let found = query ? index.search(query, 400, query) : index.docs;
    // Models made for the USA and Canada (110 V) aren't for Indian kitchens.
    const abroad = /usa|canada|110\s*v/i.test(query);
    found = found.filter((d) => d.kind === "product" && (abroad || !(d.specs?.Voltage === "110" || /usa\s*&\s*canada|110\s*v\s*ac/i.test((d.keyFeatures ?? []).join(" ")))));
    if (!PART_WORDS.test(`${query} ${input.category ?? ""}`)) found = found.filter((d) => !COOKER_PART.test(d.category ?? ""));
    // A pack led by another kind of product ("Gas Stove + 5 L Cooker" in a
    // cooker search, "Air Fryer + Mixer" in a mixer one): the answer led with
    // the stove. Left out unless they asked for a combo, a set or that product.
    const packKind = String(input.category ?? "").split(">").pop().trim().toLowerCase().split(/\s+/).pop().replace(/e?s$/, "");
    if (packKind && !/\bcombo|\bpack|\bset\b|\+|\bwith\b/i.test(query)) {
      found = found.filter((d) => {
        const first = d.title.split(/\s\+\s/);
        if (first.length < 2) return true;
        const lead = first[0].toLowerCase();
        const other = lead.match(PACK_KINDS)?.[0];
        return !other || lead.includes(packKind) || query.toLowerCase().includes(other);
      });
    }
    // A model they named comes first, in stock or not, so the answer can say
    // "the Deluxe Plus is out of stock" instead of quietly talking about another.
    // Words of the category asked for are the kind, not a model: "sandwich maker" in
    // Sandwich Maker is also the "Sandwich Toaster" and "Single Sandwich Fixed" pages
    // (a "cheaper one?" once found only the one titled Maker and called it the cheapest).
    const kindWords = new Set(tokenize(String(input.category ?? "")));
    const name = tokenize(query).filter((t) => !GENERIC.has(t) && !/^\d/.test(t) && !kindWords.has(t));
    let named = [];
    if (name.length && (!input.sort || input.sort === "relevance")) {
      named = index.docs.filter((d) => d.kind === "product" && name.every((t) => tokenize(d.title).includes(t)));
      named = found.filter((d) => named.includes(d)).concat(named.filter((d) => !found.includes(d)));
    } else if (name.length) {
      // Sorted ("PEC 4.0 chopper price", "cheapest Svachh cooker"): sorted among
      // the model they named, not every cheaper product that shares a word.
      // A dosa tawa is also the store's flat Omni Tawa (dosa and roti), not a concave roti tawa.
      const dosaFlat = (d) => name.join(" ") === "dosa" && /\b(omni|flat)\s+tawa\b/i.test(d.title);
      const own = found.filter((d) => name.every((t) => tokenize(d.title).includes(t)) || dosaFlat(d));
      if (own.some(buyable)) found = own;
    }
    if (input.category) {
      const want = String(input.category).toLowerCase();
      // A product they name in full ("...Cooker (3 L) + Platina Popular Kadai") is
      // found wherever the website files it; its categories aren't always right.
      const words = tokenize(query).filter((t) => t !== "prestige");
      // A name, not just kind words: "gas stove 3 burner" is in the Vectra's title too.
      const nameWords = words.filter((t) => !GENERIC.has(t) && !/^\d/.test(t)).length;
      const namedInFull = (d) => words.length >= 4 && nameWords >= 2 && words.every((t) => tokenize(d.title).includes(t));
      const before = found;
      found = found.filter((d) => inCategory(d, want) || namedInFull(d));
      // A model name they typed ("Splendid", "Typhoon"): every product of that model,
      // wherever the website files them ("Prestige Splendid
      // 1.6 litre" under Triply said the store has none; it's under Stainless Steel).
      const model = words.filter((t) => !GENERIC.has(t) && !KIND_WORDS.has(t) && !/^\d/.test(t) && !kindWords.has(t) && t.length >= 4 && !/^(litres?|liters?|ltrs?|inch(es)?|watts?|burners?|pieces?|black|silver|red|blue|green|white)$/.test(t));
      const hasModel = (d) => model.every((t) => tokenize(d.title).includes(t));
      // (A pack with one in it, "Svachh cooker + Splendid kadai", doesn't count.)
      const single = (d) => hasModel(d) && !/\s\+\s/.test(d.title);
      if (model.length) found = [...before.filter(single), ...found.filter((d) => !single(d))];
      // A sub-category that misses ("Toasters > Griller" for a pop-up toaster,
      // filed under "Toasters > Sandwich Maker"): the rest of its parent group
      // follows, so the customer isn't told the store has only one.
      const parent = want.includes(">") ? want.slice(0, want.lastIndexOf(">")).trim() : "";
      if (parent.includes(">") && found.filter(buyable).length < limit) {
        found = found.concat(before.filter((d) => !found.includes(d) && inCategory(d, parent)));
      }
      // Named products follow the category too: "iron" in Irons isn't a cast iron kadai.
      named = named.filter((d) => inCategory(d, want) || namedInFull(d));
    }
    // The kind of product the website writes in its titles ("tadka pan",
    // "biryani pot", "grill pan") is found wherever the planner looked:
    // "biryani pot" searched under Kadai said the store has none.
    // Only when the category holds none of them: "gas stove" under Gas Stove >
    // Stainless Steel already has steel gas stoves, and the glass ones jumped ahead.
    const phrased = titlePhraseHits(index, query);
    const typed = input.category && phrased.some((d) => found.includes(d)) ? [] : phrased.filter((d) => !found.includes(d));
    if (typed.length) found = [...typed, ...found];
    if (input.in_stock_only !== false) found = found.filter(buyable);
    if (named.length) {
      // "deluxe plus" written together beats "Deluxe Duo Plus".
      // Numbers count here: "PIC 31.0 V4" isn't the Swish V4.
      const full = tokenize(query).filter((t) => !GENERIC.has(t));
      const has = (p) => named.filter((d) => ` ${tokenize(d.title).join(" ")} `.includes(` ${p.join(" ")} `));
      const exact = full.length > name.length && has(full).length ? has(full) : has(name);
      const loose = named.filter((d) => !exact.includes(d));
      const keep = input.in_stock_only === false ? () => true : buyable;
      // A sold-out exact match stays only for a model's name ("PIC 31.0 V4"); "idli"
      // is a kind of product, and the in-stock Multi-Kadai with idli plates should come instead.
      const model = name.some((t) => !KIND_WORDS.has(t));
      found = [...exact.filter(buyable), ...exact.filter((d) => !buyable(d)).slice(0, input.in_stock_only === false ? 10 : model ? 2 : 0), ...loose.filter(keep), ...found.filter((d) => !named.includes(d))];
    }
    const kind = kindOf(query);
    if (kind) {
      // A cooker's name can say "Gasket Release System"; a part is a part by its category.
      const part = PART_WORDS.test(kind.join(" "));
      const isKind = (d) => {
        if (part && !COOKER_PART.test(d.category ?? "")) return false;
        // An Omni (flat) tawa is the store's dosa-and-roti tawa: "a cheaper dosa tawa for gas"
        // found 1 and called it the cheapest, with ₹905 Omni Tawas in stock.
        if (kind.join(" ") === "dosa tawa" && /\b(omni|flat)\s+tawa\b/i.test(d.title) && !/\b\d+\s*-?\s*(pc|pcs|piece)s?\b|\bset\b|\s\+\s/i.test(d.title)) return true;
        // A set is the kind only if it holds one: the store files a fry pan,
        // kadai and sauce pan set under "Dosa Tawa".
        const set = /\b\d+\s*-?\s*(pc|pcs|piece)s?\b|\bset\b/i.test(d.title) && !kind.includes("set");
        return ` ${tokenize(set ? d.title : `${d.title} ${d.category ?? ""}`).map(stem).join(" ")} `.includes(` ${kind.map(stem).join(" ")} `);
      };
      // Products filed under that kind come before ones that only mention it.
      const want = ` ${kind.map(stem).join(" ")} `;
      const filed = (d) => ` ${tokenize(d.category ?? "").map(stem).join(" ")} `.includes(want);
      // A product whose title has every word they typed ("Cast Iron Scratch
      // Resistant Round Base Kadai") stays on top wherever the store files it.
      // (Sizes aside: "28.5" is written "Dia 28.5 Cm" or "28.5cm".)
      const words = tokenize(query).filter((t) => t !== "prestige" && !/^\d/.test(t));
      const allIn = (d) => words.length >= 3 && words.every((t) => tokenize(d.title).includes(t));
      const same = found.filter(isKind).sort((a, b) => allIn(b) - allIn(a) || filed(b) - filed(a));
      // No such part in the store (whistles aren't sold online): say so rather than show cooktops.
      // The store has this kind, just none in stock ("water purifier"): nothing
      // here, so the fallback shows the sold-out ones and says so, rather than
      // a mixer grinder that mentions water.
      if (same.length || part || (input.in_stock_only !== false && index.docs.some((d) => d.kind === "product" && isKind(d)))) found = same;
    }
    // A set or pack ("Omega Deluxe Festive Pack 4 Pc Set (... Kadai ...)") after the single
    // products, unless they asked for one: "omega deluxe kadai" led with the 4-piece set.
    const SETLIKE = /\b\d+\s*-?\s*(pc|pcs|piece)s?\b|\bset\b|\bpack\b|\bcombo\b|\s\+\s/i;
    // Only when a single product has every word they typed, too.
    // (Sizes and units aside; "tri-ply" and "triply" are one word.)
    const typedWords = flatWords(query).filter((t) => t !== "prestige" && !/^\d/.test(t) && !/^(litres?|liters?|ltrs?|l|cm|ml|watts?|w)$/.test(t));
    const hasAll = (d) => typedWords.length >= 2 && typedWords.every((t) => flatWords(d.title).includes(t));
    if ((!input.sort || input.sort === "relevance") && !SETLIKE.test(query) && !/\bkit\b/i.test(query) && found.some((d) => hasAll(d) && !SETLIKE.test(d.title))) {
      found = [...found.filter((d) => !SETLIKE.test(d.title) || !hasAll(d)).filter((d) => hasAll(d)), ...found.filter((d) => SETLIKE.test(d.title) && hasAll(d)), ...found.filter((d) => !hasAll(d))];
    }
    if (input.material && MATERIAL[input.material]) {
      const [has, not] = MATERIAL[input.material];
      found = found.filter((d) => has.test(`${d.title} ${d.specs?.Material ?? ""} ${(d.keyFeatures ?? []).join(" ")}`) && !not?.test(d.title));
    }
    if (input.uncoated) found = found.filter((d) => !COATED.test(d.title));
    if (input.size_litres) found = found.filter((d) => sizes(d).includes(Number(input.size_litres)));
    if (input.induction === true) found = found.filter(inductionOk);
    if (input.induction === false) found = found.filter((d) => !inductionOk(d));
    const size = Number(input.size_litres) || 0;
    if (input.min_price) found = found.filter((d) => lowest(d, size) >= input.min_price);
    if (input.max_price) found = found.filter((d) => lowest(d, size) <= input.max_price);
    if (input.sort === "price_low_to_high") found = [...found].sort((a, b) => lowest(a, size) - lowest(b, size));
    if (input.sort === "price_high_to_low") found = [...found].sort((a, b) => lowest(b, size) - lowest(a, size));
    if (input.sort === "discount_high_to_low") {
      found = found.filter((d) => d.discountPct > 0).sort((a, b) => b.discountPct - a.discountPct);
      // Store-wide offers: the best deal in each kind of product, not five cookers.
      if (!query && !input.category) {
        const seen = new Set();
        input = { ...input, storeWide: true };
        found = found.filter((d) => { const c = d.category ?? ""; return !seen.has(c) && seen.add(c); });
      }
    }
    if (input.sort === "newest") found = found.filter(isNew).sort((a, b) => Date.parse(b.firstSeen) - Date.parse(a.firstSeen));
    if (input.sort?.startsWith("size")) {
      found = found.filter(sizeOf);
      found = [...found].sort((a, b) => (input.sort === "size_high_to_low" ? sizeOf(b) - sizeOf(a) : sizeOf(a) - sizeOf(b)));
    }
    if (input.sort?.startsWith("watts")) {
      // A pack of two different products ("Air Fryer + Mixer Grinder") shows the
      // power of only one of them: "the most powerful mixer grinder" led with an
      // air fryer's 1800 W. Packs count only when they asked for one.
      found = found.filter((d) => watts(d) && (!/\s\+\s/.test(d.title) || /\bcombo|\bpack|\+/i.test(query)));
      found = [...found].sort((a, b) => (input.sort === "watts_high_to_low" ? watts(b) - watts(a) : watts(a) - watts(b)));
    }
    if (!found.length && input.sort === "newest") {
      // New-product tracking starts with the first weekly scrape; until a product carries a date, nothing is known.
      return index.docs.some((d) => d.firstSeen)
        ? "No products were added to the store in the last 45 days. Say so in a few words and show a well-discounted everyday product of that kind instead, without calling it popular."
        // Nothing named ("anything new?"): a good offer on the store's main line, not a mop.
        : `Which products are new isn't known yet. These products are already searched for you, so don't search again; write one answer in this order: say you don't have the latest launches with you, show one of these well-discounted products (with its price and link) without calling it popular or new, and end with the offer to have our team get back to them about new launches, asking for their phone number or email as your last sentence.\n\n${searchProducts(index, { ...input, sort: "discount_high_to_low", limit: 3, ...(!String(input.query ?? "").trim() && !input.category ? { category: "Pressure Cookers" } : {}) })}`;
    }
    if (!found.length) return `${NONE}. Try other words, a broader category, or no price filter.`;
    // Facts about the whole line they named ("Svachh") or the whole category,
    // so the answer can say "most, but not all" instead of "all Svachh cookers",
    // and give warranty ranges that are real.
    let line = "";
    const cat = input.category ? String(input.category).toLowerCase() : "";
    let pool = named.length > 3 ? named : !name.length && cat ? index.docs.filter((d) => d.kind === "product") : [];
    if (cat) pool = pool.filter((d) => (d.category ?? "").toLowerCase().includes(cat));
    if (pool.length > 3) {
      const ind = pool.filter(inductionOk).length;
      const years = {};
      for (const d of pool) {
        const m = `${d.title} ${(d.keyFeatures ?? []).join(" ")}`.match(/(\d+)\s*-?\s*y(?:ea)?r?s?\.?\s*(?:product\s*)?warranty/i);
        const k = m ? `${m[1]} years` : "not stated";
        years[k] = (years[k] ?? 0) + 1;
      }
      const label = named.length > 3 ? `"${name.join(" ")}"` : "This category";
      line = `FACTS: ${label} has ${pool.length} products in the store${cat ? ` in ${input.category}` : ""}: ${ind} work on induction, ${pool.length - ind} don't say so or are non-induction; warranty: ${Object.entries(years).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} (${n})`).join(", ")}. Never say all of them share a feature.`;
    }
    const head = input.storeWide ? `The biggest discounts in the store, one per kind of product; showing ${Math.min(limit, found.length)}.` : input.sort && input.sort !== "relevance" ? `${found.length} matches in the store, sorted by ${input.sort.replace(/_/g, " ")}; showing ${Math.min(limit, found.length)}.` : `${found.length} matches; showing the best ${Math.min(limit, found.length)}.`;
    return [line ? `${head}\n${line}` : head, ...found.slice(0, limit).map((d) => formatDoc(d))].join("\n\n---\n\n");
  }
}

// The store's own pages (FAQ, returns, payment modes, terms), scored on their
// own: the general search filled its 40 places with products, so "order
// tracking" found the payment page and "exchange tawa" found nothing.
const POLICY_SAME = {
  track: ["status", "my orders", "sms"], exchange: ["wrong", "return", "replacement"], swap: ["wrong", "return"],
  register: ["registration", "qr"], registration: ["register", "qr"], distributor: ["dealer", "franchise", "branch"], dealer: ["distributor", "franchise"],
  history: ["founded", "1955", "mission"], founded: ["1955", "history"], started: ["founded", "1955"], emi: ["bajaj", "tenure", "zero cost"],
  installment: ["emi"], instalment: ["emi"], refund: ["return", "replacement"], cancel: ["cancellation"], spare: ["replacement of parts", "service center"],
  part: ["replacement of parts"], service: ["service center", "service centre"], abroad: ["international"], dubai: ["international"], usa: ["international"],
  loyalty: ["points", "rewards"], reward: ["loyalty", "points"], cod: ["cash on delivery"], upi: ["upi", "pay later"], tawa: ["tava"], tava: ["tawa"],
  voucher: ["gift voucher", "vouchergram"], offer: ["offers", "clubbed"], combine: ["clubbed", "combined"], price: ["selling price", "mrp"],
};
const POLICY_SKIP = new Set(["the", "a", "an", "of", "for", "to", "and", "or", "on", "in", "my", "i", "is", "it", "how", "what", "can", "do", "does", "policy", "prestige", "ttk", "product", "products", "order"]);
const pstem = (t) => t.replace(/(ations?|ing|ed|es|s)$/, "");
function policyPages(index, topic) {
  const pages = index.docs.filter((d) => d.kind !== "product");
  const text = (d) => ` ${`${d.title} ${d.description ?? d.text ?? ""}`.toLowerCase().replace(/[^a-z0-9₹ ]+/g, " ")} `;
  const words = tokenize(topic).filter((t) => !POLICY_SKIP.has(t));
  const terms = [...new Set(words.flatMap((w) => [pstem(w), ...(POLICY_SAME[w] ?? POLICY_SAME[pstem(w)] ?? [])]))].filter((t) => t.length > 1);
  if (!terms.length) return [];
  const hit = (d, t) => (t.includes(" ") ? text(d).includes(` ${t} `) : new RegExp(`\\b${t}`).test(text(d)));
  const df = new Map(terms.map((t) => [t, pages.filter((d) => hit(d, t)).length]));
  const scored = pages.map((d) => [d, terms.reduce((s, t) => s + (hit(d, t) ? Math.log(1 + pages.length / (1 + df.get(t))) : 0), 0)]);
  return scored.filter(([, sc]) => sc > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d]) => d);
}

export function runTool(index, name, input = {}) {
  if (name === "search_products") return searchWithFallbacks(index, input);
  if (name === "get_product") {
    const d = index.product(String(input.url ?? "").split("#")[0]);
    return d ? formatDoc(d, { care: true, warranty: true, size: true }) : "No product with that URL. Use a URL from a search result.";
  }
  if (name === "store_policy") {
    const pages = policyPages(index, String(input.topic ?? ""));
    return pages.length ? pages.map((d) => formatDoc(d)).join("\n\n---\n\n") : "No store page covers that. Say you don't have that detail right now, offer to have our team get back to them (ask for their phone number or email), and give the customer-care contact.";
  }
  return `Unknown tool ${name}.`;
}
