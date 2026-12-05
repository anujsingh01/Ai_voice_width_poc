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
const BRAND_CLAIM = /\ball (the |of the |our )?(prestige |[a-z]+ ){0,4}(pans|cookers|tawas|kadais|stoves|mixers|cooktops|products|models)\b/i;
const RANGE_CLAIM = /\b(all|most|every one) (of )?(our |the |prestige |these |its )?(svachh |nakshatra |popular |deluxe )?(cookers|models|products|variants|sizes|range|stoves|ones)\b|\bmost of them\b|\ball of them\b/i;

const prices = (d) => [d.price, d.mrp, ...(d.variants ?? []).flatMap((v) => [v.price, v.mrp])].filter(Boolean);
// Amounts written in the store's policy pages (cash on delivery ₹500-₹10,000, free delivery above ₹500).
const POLICY_AMOUNTS = new Set(catalog.filter((d) => d.kind !== "product").flatMap((d) => [...JSON.stringify(d).matchAll(/(?:₹|Rs\.?)\s?(\d[\d,]*)/g)].map((m) => Number(m[1].replace(/,/g, "")))));
// A greeting, or a customer who is leaving for now: no product or next step needed.
const GREETING = /^\s*(hi|hello|hey|namaste|hii+)\b[\s!.]*$/i;
const LEAVING = /\b(think about it|just browsing|just looking|sochta|sochti|baad mein|later)\b/i;
const fullyOut = (d) => d.kind === "product" && !d.inStock && !(d.variants ?? []).some((v) => v.inStock);

function check(reply, turns, voice, sell, turn, before = []) {
  const flags = [];
  // Sales: a product question should end with a recommendation and a next step.
  if (sell && !GREETING.test(turn) && !LEAVING.test(turn)) {
    const recommends = voice ? /₹|rupees?|रुपये/i.test(reply) : /\]\(https:\/\/shop\.ttkprestige\.com\/[^)]+\)/.test(reply);
    if (!recommends) flags.push("sales: no product recommended");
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
  const allowed = new Set([...linked.flatMap(prices), ...POLICY_AMOUNTS]);
  // "only ₹75 more" or "about ₹9,180 in all": a difference or total of linked
  // prices, here or in earlier replies ("₹1,020 cheaper than the earlier combo").
  const earlier = before.flatMap((r) => [...r.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => byUrl.get(m[1].split("#")[0])).filter(Boolean));
  const own = [...linked, ...earlier].flatMap(prices);
  for (const a of own) for (const b of own) if (a > b) allowed.add(a - b);
  let sums = new Set([0]);
  for (const d of new Set(linked)) sums = new Set([...sums, ...[...sums].flatMap((s) => prices(d).map((p) => s + p))]);
  for (const s of sums) allowed.add(s);
  for (const t of turns) for (const m of t.matchAll(/(\d[\d,]{2,})/g)) allowed.add(Number(m[1].replace(/,/g, "")));
  for (const m of reply.matchAll(/₹\s?(\d[\d,]*)/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (!allowed.has(n)) {
      // Without a link (e.g. a product named in passing), accept a price some catalogue product has.
      const known = catalog.some((d) => prices(d).includes(n));
      flags.push(known ? `price ₹${n} not from a linked product (check which product)` : `price ₹${n} matches no product`);
    }
  }
  for (const d of linked) {
    if (fullyOut(d) && !/out of stock|not in stock|stock (mein|me) nahi|unavailable|not available|sold out/i.test(reply)) flags.push(`recommends out-of-stock: ${d.title.slice(0, 60)}`);
  }
  if (RANGE_CLAIM.test(reply)) flags.push(`range claim: "${reply.match(RANGE_CLAIM)[0]}"`);
  for (const m of reply.matchAll(/(\+?\d[\d\s-]{8,}\d)/g)) {
    const digits = m[1].replace(/\D/g, "");
    if (digits.length >= 10 && !PHONES.has(digits)) flags.push(`unknown phone number: ${m[1]}`);
  }
  if (BRAND_CLAIM.test(reply)) flags.push(`range claim: "${reply.match(BRAND_CLAIM)[0]}"`);
  // "Most affordable" is fine when it's true: no cheaper in-stock single product of that type in the catalogue.
  // A material or size the customer asked for narrows "most affordable" to those;
  // the material is read from the name first (some hard anodised pages say "Stainless Steel").
  const askedSize = Number(turn.match(/(\d+(?:\.\d+)?)\s*(?:l|litre|litres|ltr)\b/i)?.[1]) || 0;
  const askedMaterial = turn.match(/stainless steel|steel|aluminium|hard anodi[sz]ed|triply|non-?stick|cast iron|glass/i)?.[0]?.toLowerCase().replace("stainless ", "");
  const materialOf = (x) => (x.title.match(/hard anodi[sz]ed|stainless steel|triply|tri-ply|aluminium|cast iron|non-?stick|glass/i)?.[0] ?? x.specs?.Material ?? "").toLowerCase();
  const priceAt = (x) => (askedSize ? x.variants.find((v) => v.inStock && parseFloat(v.label) === askedSize)?.price ?? (capacities(x).includes(askedSize) && !x.variants.length ? x.price : null) : x.price);
  const provenCheapest = /\bmost affordable\b/i.test(reply) && linked.length === 1 && priceAt(linked[0]) && !catalog.some((x) => x.kind === "product" && x.inStock && priceAt(x) && priceAt(x) < priceAt(linked[0])
    && x.category.split(">").slice(0, 2).join(">") === linked[0].category.split(">").slice(0, 2).join(">") && !/\b(combo|set|pack)\b|\s[&+]\s|\d\s*l,\s*\d/i.test(x.title)
    && (!askedMaterial || materialOf(x).includes(askedMaterial)));
  if (STORE_CLAIM.test(reply) && !provenCheapest) flags.push(`store-wide claim: "${reply.match(STORE_CLAIM)[0]}"`);
  if (ROBOTIC.test(reply)) flags.push(`bot phrase: "${reply.match(ROBOTIC)[0]}"`);
  // No sales data, so no popularity claims.
  const POPULAR = /best[- ]?sell|customer favou?rite|flying off|most popular|top[- ]selling|fast[- ]selling|bestseller|sabse zyada bik/i;
  if (POPULAR.test(reply)) flags.push(`popularity claim: "${reply.match(POPULAR)[0]}"`);
  // The customer's script: English letters in, English letters out.
  // (Voice replies may use Devanagari: the Hindi voice reads it best.)
  // (Only for a turn in English letters; "।" is also the full stop in Bengali.)
  if (!voice && !/[^\x00-\x7F₹]/.test(turn) && /[\u0900-\u0963\u0966-\u097F]/.test(reply) && /[a-z]{3}/i.test(reply.replace(/\[[^\]]*\]\([^)]*\)/g, ""))) flags.push("mixed scripts (Devanagari in a reply to English letters)");
  const words = reply.split(/\s+/).filter(Boolean).length;
  if (voice) {
    if (/\]\(|https?:|\*\*|^\s*[-•]/m.test(reply)) flags.push("voice reply has links or formatting");
    if (words > 70) flags.push(`voice reply long (${words} words)`);
  } else if (words > 170) flags.push(`long reply (${words} words)`);
  if (/having trouble answering|something went wrong|not available right now/i.test(reply)) flags.push("error reply");
  return { flags, words };
}

// Scripts a reply must be written in when the customer writes in them.
const SCRIPTS = { Devanagari: /[\u0900-\u097F]/, Bengali: /[\u0980-\u09FF]/, Gujarati: /[\u0A80-\u0AFF]/, Tamil: /[\u0B80-\u0BFF]/, Telugu: /[\u0C00-\u0C7F]/, Kannada: /[\u0C80-\u0CFF]/, Malayalam: /[\u0D00-\u0D7F]/ };
// The assistant can't add to the cart; the customer taps the card.
const CART_OFFER = /\b(shall|should|can|may) i (go ahead and )?add|want me to (go ahead and )?add|i('ll| will) add it|add it (to (your|the) cart )?for you|go ahead and add it to your cart\?/i;

async function ask(messages, mode, visitor, focus) {
  const t0 = performance.now();
  let first = 0, text = "";
  const r = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, mode: mode ?? "text", visitor, focus }),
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
    const { reply, cards, firstSec, totalSec } = await ask(messages, q.mode, visitor, focus);
    messages.push({ role: "assistant", content: reply || "(empty)" });
    const r = { turn, reply, firstSec, totalSec, cards: cards.map((c) => c.url), ...check(reply, q.turns, q.mode === "voice", q.sell !== false, turn, replies.map((x) => x.reply)) };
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
  if (q.noReask && /how many (people|members|of you)|kitne log|gas or induction|induction or gas|gas ya induction|what('s| is) your budget/i.test(lastReply.reply)) lastReply.flags.push("sales: asked again what the shopper already said");
  if (q.close && !/cart|कार्ट|card (pe|par) tap|tap .{0,20}card|add kar/i.test(lastReply.reply)) lastReply.flags.push("sales: didn't close (no Add to cart) when they said they'd buy");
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
