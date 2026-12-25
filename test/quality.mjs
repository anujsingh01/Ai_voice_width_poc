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
const base = process.argv[2] ?? "http://localhost:3030";
const only = process.argv[3]?.split(",");
// QUESTIONS=test/hundred.json runs another question set.
const questions = JSON.parse(fs.readFileSync(path.join(root, process.env.QUESTIONS ?? path.join("test", "questions.json")), "utf8")).filter((q) => !only || only.includes(q.id));
const catalog = JSON.parse(fs.readFileSync(path.join(root, "data", "catalog.json"), "utf8"));
const byUrl = new Map(catalog.map((d) => [d.url.split("#")[0], d]));
const PHONES = new Set(["919535621112", "9535621112", "08046824000", "8046824000"]);
const ROBOTIC = /great question|certainly!|i'd be happy to help|i would be happy to help|let me know if you have any other questions|as an ai language model|i hope this helps/i;
const STORE_CLAIM = /\b(range|ranges|start|starts) from ₹[\d,]+ to ₹|we('ve| have) got (two|three|four|five|\d+)\b|\bmost affordable\b|here are (the|all|our) [^.]{0,40}\bwe have\b/i;
const BRAND_CLAIM = /(?<!-)\ball (the |of the |our )?(prestige |[a-z]+ ){0,4}(pans|cookers|tawas|kadais|stoves|mixers|cooktops|products|models)\b/i;
const RANGE_CLAIM = /(?<!-)\b(all|most|every one) (of )?(our |the |prestige |these |its )?(svachh |nakshatra |popular |deluxe )?(cookers|models|products|variants|sizes|range|stoves|ones)\b|\bmost of them\b|\ball of them\b/i;

const prices = (d) => [d.price, d.mrp, ...(d.variants ?? []).flatMap((v) => [v.price, v.mrp])].filter(Boolean);
// Amounts written in the store's policy pages (cash on delivery ₹500-₹10,000, free delivery above ₹500).
const POLICY_AMOUNTS = new Set(catalog.filter((d) => d.kind !== "product").flatMap((d) => [...JSON.stringify(d).matchAll(/(?:₹|Rs\.?)\s?(\d[\d,]*)/g)].map((m) => Number(m[1].replace(/,/g, "")))));
// A greeting, or a customer who is leaving for now: no product or next step needed.
const GREETING = /^\s*(hi|hello|hey|namaste|hii+)\b[\s!.]*$/i;
const LEAVING = /\b(think about it|just browsing|just looking|sochta|sochti|baad mein|later)\b/i;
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
    const recommends = voice ? /₹|rupees?|rupaye|rupay|रुपये|रुपए/i.test(reply) : /\]\(https:\/\/shop\.ttkprestige\.com\/[^)]+\)/.test(reply) || cards.some((u) => byUrl.has(u.split("#")[0]));
    // "Prestige doesn't make dishwashers": an honest no needs no product.
    const notSold = /\b(do(?:es)?n't|do not|does not) (?:actually |currently |really )?(make|sell|have|carry|stock)\b|\bwe don't have\b|\bnot something (we|I) (sell|carry)\b|\bnahi (milta|bechte|hai)\b/i.test(reply);
    if (!recommends && !notSold && !/add to cart/i.test(reply)) flags.push("sales: no product recommended");
    const end = reply.trim().split(/(?<=[.!?।])\s+/).slice(-2).join(" ");
    if (!/cart/i.test(reply) && !/\?|add it|tap the|checkout|let me know|tell me|help me (point|pick|suggest)|batayei?n|bataiye|bata(o|na)|boliye|add kar|कार्ट|बताइ|बोलिए/i.test(end)) flags.push("sales: no next step at the end");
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
  let sums = new Set([0]);
  for (const d of new Set(linked)) sums = new Set([...sums, ...[...sums].flatMap((s) => prices(d).map((p) => s + p))]);
  for (const s of sums) allowed.add(s);
  for (const t of turns) for (const m of t.matchAll(/(\d[\d,]{2,})/g)) allowed.add(Number(m[1].replace(/,/g, "")));
  for (const m of reply.matchAll(/₹\s?(\d[\d,]*)/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    // A total rounded the way people say it ("together that's under ₹4,800" for ₹4,765): within 3%.
    const rounded = /\b(under|about|around|roughly|nearly|almost|just over|just under|close to|lagbhag|qareeb)\s*$/i.test(reply.slice(Math.max(0, m.index - 20), m.index))
      && [...allowed].some((x) => x > 0 && Math.abs(x - n) / x <= 0.03);
    if (!allowed.has(n) && !rounded) {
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
    if (digits.length >= 10 && !PHONES.has(digits)) flags.push(`unknown phone number: ${m[1]}`);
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
  const provenCheapest = /\bmost affordable\b/i.test(reply) && linked.length === 1 && priceAt(linked[0]) && !catalog.some((x) => x.kind === "product" && x.inStock && priceAt(x) && priceAt(x) < priceAt(linked[0])
    && x.category.split(">").slice(0, 2).join(">") === linked[0].category.split(">").slice(0, 2).join(">") && !/\b(combo|set|pack)\b|\s[&+]\s|\d\s*l,\s*\d/i.test(x.title)
    && (!askedMaterial || materialOf(x).includes(askedMaterial)) && (!/induction/i.test(sofar) || inductionOk(x)));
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
  if (POPULAR.test(reply)) flags.push(`popularity claim: "${reply.match(POPULAR)[0]}"`);
  // The customer's script: English letters in, English letters out.
  // (Voice replies may use Devanagari: the Hindi voice reads it best.)
  // (Only for a turn in English letters; "।" is also the full stop in Bengali.)
  if (!voice && !/[^\x00-\x7F₹]/.test(turn) && /[\u0900-\u0963\u0966-\u097F]/.test(reply) && /[a-z]{3}/i.test(reply.replace(/\[[^\]]*\]\([^)]*\)/g, ""))) flags.push("mixed scripts (Devanagari in a reply to English letters)");
  // Wrong language (the guide's first fault): a Hinglish question answered in
  // English, or a plain English question answered in Hindi.
  const lang = speechLang(turn), said = reply.replace(/\[[^\]]*\]\([^)]*\)/g, "");
  if (lang === "hinglish" && !/[\u0900-\u097F]/.test(said) && speechLang(said) === "english") flags.push("wrong language (Hinglish question, English reply)");
  if (lang === "english" && (said.match(/[\u0900-\u097F]+/g) ?? []).length > 3) flags.push("wrong language (English question, Hindi reply)");
  if (lang === "english" && speechLang(said) === "hinglish") flags.push("wrong language (English question, Hinglish reply)");
  const words = reply.split(/\s+/).filter(Boolean).length;
  if (voice) {
    if (/\]\(|https?:|\*\*|^\s*[-•]/m.test(reply)) flags.push("voice reply has links or formatting");
    // Spoken: about 50 words is a person's turn on a call; past 60 it's a speech.
    if (words > 60) flags.push(`voice reply long (${words} words)`);
  } else if (words > 170) flags.push(`long reply (${words} words)`);
  if (/having trouble answering|something went wrong|not available right now/i.test(reply)) flags.push("error reply");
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

const results = [];
for (const [i, q] of questions.entries()) {
  const visitor = `qualitytest${String(i).padStart(3, "0")}`;
  const messages = [];
  const replies = [];
  let focus; // the product the widget would send: the last reply's "My pick" card, else its first
  for (const [n, turn] of q.turns.entries()) {
    messages.push({ role: "user", content: turn });
    const { reply, cards, firstSec, totalSec } = await ask(messages, q.mode, visitor, focus, [].concat(q.spoken ?? [])[n] ?? [].concat(q.spoken ?? []).at(-1), q.lang);
    messages.push({ role: "assistant", content: reply || "(empty)" });
    const r = { turn, reply, firstSec, totalSec, cards: cards.map((c) => c.url), ...check(reply, q.turns, q.mode === "voice", q.sell !== false, turn, replies.map((x) => x.reply), cards.map((c) => c.url)) };
    const want = q.expect?.[n] ?? {};
    // Stays on the product already being discussed.
    if (want.same && focus && !(cards.some((c) => c.url === focus) || reply.includes(focus))) r.flags.push("switched product on a follow-up about the same one");
    // Gas only: nothing that works on induction.
    if (want.noInduction) {
      const shown = [...new Set([...cards.map((c) => c.url), ...[...reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1].split("#")[0])])].map((u) => byUrl.get(u)).filter(Boolean);
      const bad = shown.filter((d) => inductionOk(d));
      if (bad.length) r.flags.push(`recommended an induction product after gas-only: ${bad[0].title.slice(0, 50)}`);
    }
    if (want.script && !SCRIPTS[want.script].test(reply.replace(/\[[^\]]*\]\([^)]*\)/g, ""))) r.flags.push(`not answered in ${want.script} script`);
    if (CART_OFFER.test(reply)) r.flags.push("offers to add to cart itself (it can't; the customer taps the card)");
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
