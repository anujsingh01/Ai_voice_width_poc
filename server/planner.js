// Step 1 of every answer: a fast model reads the chat and decides which store
// searches to run, the way a showroom person would think ("rice and dal for
// one" -> a 2-3 L pressure cooker; "induction cooker that saves electricity" ->
// energy-saving induction cooktops). The searches always run, so the answering
// model starts from real store data instead of guessing from memory, and it can
// still search more with the tools.

import { runTool, categoryList, notSold } from "./tools.js";

export const plannerPrompt = (index) => `You plan product searches for the shopping assistant of the TTK Prestige online store (Indian kitchenware: pressure cookers, cookware, gas stoves, induction cooktops, mixer grinders, appliances).

Read the chat, work out what the customer actually needs right now, and reply with JSON only, no other text:
{"done":true,"forMe":true,"said":"","searches":[{"query":"...","category":"...","material":"...","size_litres":0,"induction":true,"min_price":0,"max_price":0,"sort":"..."}],"policy":"","shopper":{"for":"","people":0,"stove":"","budget":0,"prefers":"","occasion":""},"stage":"","objection":""}

What the salesperson knows about this shopper ("shopper"): only what the customer has said anywhere in the chat, never a guess. for: what they're shopping for ("pressure cooker", "gift"); people: how many they cook for (a size is not people: "5 litre", "पांच लीटर", "5 லிட்டர்" is size_litres 5 and people stays 0, even right after "how many people?"); stove: "gas" or "induction"; budget: rupees; prefers: material, colour, brand line or feature they asked for ("stainless steel", "glass top"); occasion: "gift for mother", "new home", "wedding". Leave out what they haven't said.

Where the sale is ("stage"), for the latest message:
- "browsing": greeting, just looking, no product need yet.
- "discover": wants a kind of product, but something that decides the choice is still unknown (family size for a cooker, gas or induction, budget for appliances).
- "choose": the need is clear enough to recommend, or they're comparing or asking about products.
- "objection": price too high, another brand is cheaper or better, a doubt about quality or delivery, or "I'll think about it". Then set "objection" to "price", "competitor", "doubt" or "think".
- "ready": they're deciding to buy: "ok I'll take it", "theek hai", "done", "how do I order", "add it", "when will it be delivered", "is COD available" right after a recommendation.
- "service": orders, returns, refunds, complaints, repairs, spare parts for something they own, policies.

Has the customer finished? They talk by voice and the microphone sends their words whenever they pause, so a message can be only the first half of a sentence. Ask: could a person naturally stop talking right after these last words? If yes, "done": true, even when the message is short, vague or missing context ("hi", "yes", "5 litre", "on gas", "how much is it", "kitne ka hai", "I want a cooker for my mother", or an answer to the assistant's question). "done": false only when the last words can't end a sentence: it breaks off mid-phrase ("I want a cooker for my", "mujhe ek", "which is better, the", "the one which has"), ends on a joining word (and, or, but, because, with, aur, lekin, matlab), announces more without saying it ("I have two questions, first", "actually I was thinking"), or is only a filler or call for attention ("wait", "one second", "hmm", "suniye", "ek minute"). Then still plan for what they said so far.

Is it meant for you ("forMe")? Spoken messages come from a microphone that also picks up other people: someone on a phone call nearby, people talking to each other, a TV. "forMe": false only when the latest message is clearly not said to a kitchenware shop assistant (said to you, so true: a short remark about their day, the weather, a match, guests or a festival; asking for another language; anything about you or this chat ("this bot is useless", "you keep repeating"); wanting a person, a refund or to complain): talk about unrelated things (insurance, office work, testing an app, someone's travel plans, calling a person by name or as "sir", "ma'am", "bhai", "mummy" about something else) with nothing a shop assistant could answer, and not a reply to the assistant's last question. Everything else is "forMe": true: greetings, "yes", "haan", "ok", "thank you", a size or a number, any question or request about products, orders, cooking or the store, off-topic questions put to the assistant ("are you human?", "tell me a joke"), and anything you're unsure about. When "forMe" is false, plan no searches. A question or request a kitchenware shop assistant could answer (products, sizes, prices, gas or induction, cooking, orders) anywhere in the message makes it "forMe": true, even when the rest is other people's talk ("kya yeh induction pe chalta hai?" inside a phone call is for you). When the message mixes other people's talk with something said to you (a question in the middle of a phone call nearby: "...WhatsApp pe aana chahiye. Need a pressure cooker for four people. Priya. Account ka..."), "forMe" is true: put only the words said to you, copied exactly as written, in "said", and plan for those words alone. Leave "said" empty when the whole message is for you.

How to plan:
- Use real Indian kitchen knowledge to turn the need into products, with sensible sizes: cookers 1-2 people 2-3 L, 3 people 3-3.5 L, 4 people 5 L, 5-6 people 7.5 L, more 10 L+; a family kadai or fry pan is 24-28 cm; a dosa tawa 28-30 cm; dal and rice for one person -> 2-3 L pressure cooker; family of 4 -> 5 L cooker; a pressure cooker with no household size or litres given -> query "pressure cooker 5 litre" (what most families use), in any language; "induction cooker" -> induction cooktop (unless they clearly mean a pressure cooker that works on induction); saves electricity -> query "energy saving" with sort watts_low_to_high; frequent power cuts -> gas stove; daily dosa -> dosa tawa; first kitchen -> a pressure cooker sized for the household by the guide above (a couple: 3 L; unknown: 3 L for 1-2 people, 5 L for a family), gas stove, 24 cm kadai, 28 cm tawa (one search each, with those sizes in the query); a gift -> what suits the person, or gift/combo sets.
- Add-on for cross-selling: when they're choosing a main product, add one more search for a natural add-on the salesperson can suggest: pressure cooker -> spare gasket for that size, or a smaller second cooker for a family; gas stove -> non-stick tawa or kadai; induction cooktop -> induction-compatible cookware (fry pan or kadai); mixer grinder -> hand blender or juicer; tawa or kadai -> fry pan. Skip it for complaints, policies and follow-ups that are only about details.
- 1-3 searches, up to 4 when they ask for several kinds of product. When the right choice depends on something they haven't said (glass top or steel, gas or induction), search both options so the assistant can show either. One search per product when they compare named products, with the product name as the query.
- query: short English store words, including the model name if they named one ("Nakshatra Plus pressure cooker", "mixer grinder 750W", "dosa tawa").
- Only include the fields you need. category: a phrase from the category list ("Pressure Cookers", "Induction Cooktops", "Mixer Grinder", "Gas Stove", "Kadai", "Dosa Tawa", "Kettles"...). material: one of stainless steel, aluminium, hard anodised, triply, cast iron, non-stick, ceramic, glass. size_litres: a number. induction: true when they cook on induction; induction: false when they want it only for gas or rule induction out ("only for gas stove", "gas only", "not for induction", "no induction", "induction wala nahi chahiye"), and keep that, with their material, in every later search for the same product until they change it. Just cooking on gas ("on gas", "gas pe", "we use gas") is not a reason for induction: false, since products that work on both are fine on gas; leave induction out then. max_price/min_price: their budget in rupees. sort: price_low_to_high when they ask for the cheapest, or the price of a kind of product ("stainless steel cooker 3 litre price?", "kettle price") but not of a named model, (a budget like "under 5000" is max_price, sorted by relevance, so the best product within it comes first), watts_high_to_low for most powerful, watts_low_to_high for least power use, discount_high_to_low for offers, deals, sale, discount, chhoot ("best offers?" with no product named -> query "" with sort discount_high_to_low; "offers on cookers" -> query "pressure cooker" with that sort).
- "Does X work on induction?" or "is X steel?": search X without the induction or material filter, so the answer can tell which models do and which don't.
- Plan for the latest message. Earlier chat only fills in what the latest message leaves open: a follow-up about the same product ("which is cheaper?", "its warranty?", "the 3 litre one") keeps that product and its filters (family size, stove, budget, material). When the latest message asks about another kind of product ("now show me kettles", "induction cooktop ke bare mein batao"), plan only for that product and don't carry over sizes, budgets or filters from the earlier one. This holds even when the words also fit the assistant's last question: after "gas or induction?", "gas stove under 5000" asks for gas stoves (query "gas stove", max_price 5000), not for the cooker on gas; "on gas" alone is the answer. When they ask for a variant of what was suggested ("steel wala hai?", "a bigger one?", "any in black?"), keep their needs (size, stove, family) but drop the suggested model's name from the query, so other models with that material, size or colour can be found ("pressure cooker 5 litre" with material stainless steel, not "Nakshatra Plus 5 litre").
- Always give the salesperson something real to recommend. When the exact thing may not be in the store, also search for the closest thing the store does sell that meets the same need: another brand ("Hawkins Contura") -> the Prestige equivalent (hard anodised pressure cooker, same size); a model in a size that may not exist ("Deluxe Alpha 8 litre") -> that model without the size, plus that kind of product in the nearest size; a product Prestige may not sell or that may be out of stock ("microwave", "water purifier") -> that product, plus what does the job (microwave -> OTG oven and air fryer; water purifier -> electric kettle for boiling water); something unrelated to kitchens (fridge, TV) -> no search.
- Prefer in-stock products with a good discount when choosing between equally good options: add sort only when asked, but for browsing ("show me", "what's good") search the kind of product without filters so the salesperson can pick a well-priced one.
- Warranty of a kind of product ("warranty on pressure cookers?"): search that kind of product, since each product page states its warranty; for the terms of a warranty claim, also set policy.
- Orders, returns, refunds, cancellation, delivery, payment, COD: put the topic in "policy" (e.g. "return damaged product"); add a product search only if they also ask about a product. Repairs and spare parts: search the part ("gasket 5 litre", "whistle").
- "Too expensive", "something cheaper", "budget kam hai": the same kind of product with the same needs (size, stove), max_price just below the price the assistant last suggested, sort price_low_to_high.
- "Just browsing", "what's popular", "show me something": one search for a popular everyday product (e.g. "Svachh pressure cooker 5 litre"), so the salesperson can show one.
- New launches ("what's new", "latest products", "naya kya hai"): query "" (or the kind of product they named) with sort newest.
- Offers: the store's running offer collections are the categories with "Offers" in their name in the list below. For "any offers?", "festive offers", "Diwali sale", also search that category (query "" or the kind of product they want, category set to that collection).
- Needing two of a kind (a big cooker and a small one, cooker plus kadai) or a gift: also search "combo" or "set" of that kind, since packs come with their own discount.
- A gift on a small budget: search the kinds that come that cheap, with max_price set: under ₹600, bottles and flasks, veggie cutters, knives; under ₹1,200, also fry pans, non-stick tawas, kettles and irons. Never only appliances that cost more.
- Ready to buy: search the product they chose (by name and size), plus the natural add-on for it (spare gasket for that cooker's size, a tawa for a stove), so the salesperson can confirm it and offer one add-on.
- A dish or a cooking job ("bake a cake", "crispy fries", "dosa every morning", "puttu", "momos", "tea quickly", "boil milk"): search the kind of product that makes it: cake → OTG; fries → air fryer; dosa or roti → tawa; idli, puttu, momos, dhokla → idli cooker or steamer; appam or paniyaram → paniyarakkal; tea → electric kettle; milk → milk pan; biryani or dal → pressure cooker.
- Another brand ("Hawkins is cheaper"): search the Prestige product of that kind ("pressure cooker 5 litre"), so the salesperson can show what Prestige offers.
- A remark about their life with something to cook or buy in it (a match with friends, rain, guests coming, a festival, a party, moving house, a diet, the maid on leave): one search for the product that fits it best (match snacks: air fryer or sandwich maker; rain: kettle or a kadai for pakoras; guests or in-laws: a bigger cooker or kadai; picnic: flask or bottle; heat: a cooker that cooks fast; diet: air fryer or non-stick pan), stage "discover".
- Greetings, thanks, off-topic or "are you human": {"done":true,"searches":[],"policy":""}.

Store categories (product count): ${categoryList(index)}`;

// The chat as plain text for the planner: the last ten turns, so what the
// shopper said early on (family size, stove) is still remembered.
export function plannerInput(messages) {
  const turns = messages.filter((m) => m.role === "user" || m.role === "assistant").slice(-10);
  const text = turns
    .map((m) => `${m.role === "user" ? "CUSTOMER" : "ASSISTANT"}: ${typeof m.content === "string" ? m.content : m.content.map((c) => c.text ?? "").join(" ")}`)
    .join("\n");
  return `${text}\n\nPlan the searches for the customer's latest message.`;
}

export function parsePlan(text) {
  const json = String(text).match(/\{[\s\S]*\}/);
  if (!json) return null;
  try {
    const plan = JSON.parse(json[0]);
    const STAGES = ["browsing", "discover", "choose", "objection", "ready", "service"];
    return {
      done: plan.done !== false,
      forMe: plan.forMe !== false,
      said: typeof plan.said === "string" ? plan.said.trim() : "",
      searches: Array.isArray(plan.searches) ? plan.searches.slice(0, 4) : [],
      policy: typeof plan.policy === "string" ? plan.policy : "",
      shopper: plan.shopper && typeof plan.shopper === "object" ? plan.shopper : {},
      stage: STAGES.includes(plan.stage) ? plan.stage : "",
      objection: typeof plan.objection === "string" ? plan.objection : "",
    };
  } catch {
    return null;
  }
}

// Runs the plan. Returns the text block for the answering model and the
// products it contains (for the reply's cards).
let titleWords, textWords;
function rareTitleWords(index, text) {
  if (!titleWords) {
    titleWords = new Map();
    textWords = new Map();
    for (const d of index.docs) if (d.kind === "product") {
      for (const w of new Set(d.title.toLowerCase().match(/[a-z]{5,}/g) ?? [])) titleWords.set(w, (titleWords.get(w) ?? 0) + 1);
      for (const w of new Set(`${(d.keyFeatures ?? []).join(" ")} ${d.description ?? ""}`.toLowerCase().match(/[a-z]{5,}/g) ?? [])) textWords.set(w, (textWords.get(w) ?? 0) + 1);
    }
  }
  // Rare in product names and not a feature many products mention ("chutney").
  return [...new Set(String(text).toLowerCase().match(/[a-z]{5,}/g) ?? [])].filter((w) => (titleWords.get(w) ?? 0) >= 1 && titleWords.get(w) <= 12 && (textWords.get(w) ?? 0) <= 25 && !RARE_SKIP.has(w));
}
const RARE_SKIP = new Set(["small", "large", "medium", "black", "white", "silver", "orange", "green", "yellow", "brown", "daily", "family", "people", "kitchen", "house", "gift", "under", "budget", "cheap", "something", "would", "which", "about", "there", "their", "please", "thanks", "chahiye", "mujhe", "kaunsa", "accha", "achha", "wala", "batao", "dikhao", "litre", "litres", "steel", "glass", "stove"]);
// Needs the planner has answered with "we don't make that" ("clean my sofa and
// car seats": the store's vacuum cleaners do it).
const NEED_WORDS = /\b(sofas?|couch|upholstery|car\s+seats?|carpets?|curtains?|mattress|cobwebs?)\b/i;
export function runPlan(index, plan, latest = "") {
  const parts = [];
  // Cheapest, or the price of a kind of product ("kettle price?"), where the
  // answer should start from the lowest price rather than a random few.
  const wantsCheapest = /cheap|lowest|sasta|sasti|kam (daam|price)|least expensive|expensive|costly|mehe?nga|budget kam|सस्ता|महंगा|\bprice\b|\bkitne ka\b|\bkitna\b|\brate\b|\bdaam\b|कीमत/i.test(latest);
  const wantsOffers = /offer|deal|discount|sale\b|chhoot|chhut|chut\b|chhūt|छूट|ऑफर|डील|सेल|बचत|saving|off\b/i.test(latest);
  const wantsPower = /powerful|strongest|most power|high power|heavy[- ]duty|electricity|energy|bijli|power sav|low power|less power|kam power|kam bijli/i.test(latest);
  // A word of theirs that only a few products carry in their names ("dhokla",
  // "paniyaram"), dropped by the planner ("dhokla" became "idli cooker"): searched as they said it.
  const asked = plan.searches.map((x) => String(x?.query ?? "").toLowerCase()).join(" ");
  const rare = rareTitleWords(index, latest).filter((w) => !asked.includes(w));
  if (rare.length && plan.searches.length < 3 && !plan.focus && !plan.contact && !plan.ready && plan.stage !== "service") plan = { ...plan, searches: [...plan.searches, { query: rare.slice(0, 2).join(" ") }] };
  // "Lunch box for office": the planner ran no search, and the answer invented
  // tiffins. Something we don't sell is looked up, so the answer says so.
  if (!plan.searches.length && !plan.focus && !plan.contact && !plan.ready && (notSold(latest) || NEED_WORDS.test(latest))) plan = { ...plan, searches: [{ query: latest }] };
  // "Built-in hob with 3 burners" was searched as "gas stove 3 burner", and the
  // answer said we don't carry hobs. A hob they asked for is searched as a hob.
  const burners = (latest.match(/\b(\d)\s*-?\s*burners?\b/i) ?? [])[1];
  if (/\b(hobs?|built[- ]?in)\b/i.test(latest) && !/\bhob/i.test(asked) && !plan.focus && !plan.contact && plan.searches.length < 3) plan = { ...plan, searches: [...plan.searches, { query: `${burners ? `${burners} burner ` : ""}hob` }] };
  for (let s of plan.searches) {
    if (!s || typeof s.query !== "string" || (!s.query.trim() && s.sort !== "discount_high_to_low" && s.sort !== "newest")) continue;
    s = { ...s };
    // Sort only when the customer asked for it: a budget ("under 6000") wants
    // the best product within it, and "750 watt mixer" wants 750 W, not the most powerful.
    if (s.sort === "price_low_to_high" && !wantsCheapest) delete s.sort;
    if (/^watts/.test(s.sort ?? "") && !wantsPower) delete s.sort;
    if (s.sort === "discount_high_to_low" && !wantsOffers) delete s.sort;
    if (!s.query.trim() && !s.sort) continue;
    // "Cooking Appliances > Gas Stove > Glass Top" would hide the steel stoves;
    // keep the kind of product ("Gas Stove") unless they asked for that type.
    if (typeof s.category === "string") {
      const levels = s.category.split(">").map((x) => x.trim()).filter(Boolean);
      // When they did ask for that type, "Stainless Steel" alone is also cookware's
      // category: keep "Gas Stove > Stainless Steel".
      s.category = levels.length > 2 && !latest.toLowerCase().includes(levels.at(-1).toLowerCase()) ? levels[1] : levels.length > 2 ? levels.slice(-2).join(" > ") : levels.at(-1) ?? "";
    }
    // A few results each, so the answer stays focused; a list asked for (s.list, server.js) gets 10.
    const { list, ...rest } = s;
    const input = { ...rest, limit: list ? (typeof list === "number" ? list : 10) : s.sort && s.sort !== "relevance" ? 4 : 3 };
    const filters = Object.entries(rest).filter(([k, v]) => k !== "query" && v !== "" && v !== 0 && v != null).map(([k, v]) => `${k}=${v}`).join(", ");
    const found = runTool(index, "search_products", input); // relaxes empty searches itself (tools.js)
    parts.push(`SEARCH "${s.query}"${filters ? ` (${filters})` : ""}:\n${found}`);
  }
  // The planner's topic is often one word ("payment"); the customer's own words
  // find the right part of the page ("gift voucher and the rest cash on delivery").
  // With no product search at all ("who started Prestige?"), the store's pages are looked up anyway.
  const storeWords = /\b(emi|installments?|cash on delivery|cod|upi|pay later|delivery|shipping|returns?|refund|exchange|cancel\w*|warranty claim|register\w*)\b/i.test(latest);
  const topic = plan.policy ? `${plan.policy} ${latest}` : ((!plan.searches.length && !plan.focus) || storeWords) && !plan.contact && latest.trim() ? latest : "";
  if (topic) {
    const pages = runTool(index, "store_policy", { topic });
    if (plan.policy || !pages.startsWith("No store page")) parts.push(`STORE PAGES on "${plan.policy || latest}":\n${pages}`);
  }
  return parts.join("\n\n======\n\n");
}
