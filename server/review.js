// Answer review (/review.html): every answer the assistant gives is kept for
// 30 days with the question before it, scored 0-100, and listed lowest first,
// so the team can see which questions weren't answered well and mark the
// ones to fix.
//
// The score comes from three things:
// - checks on the answer itself, against the catalogue: a price no product
//   has, a link that isn't a store page, an out-of-stock product offered as
//   available, an error, a dead end ("I couldn't find…"), a call back offered
//   because it had no answer;
// - what the customer said next: "no, I said…", the same question again,
//   "this is useless", asking for a person;
// - an AI check (REVIEW_AI, on by default): a cheap model reads the question,
//   the answer and the product pages it used, and says in a line what was
//   wrong. Its cost counts towards the monthly budget.
//
// Phone numbers and e-mails are taken out before anything is written.
// ANSWER_LOG=off (or FAILURE_TEXT=off) keeps no words at all.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { formatDoc } from "./search.js";
import { offeredCallback } from "./callbacks.js";

const KEEP_DAYS = 30;
const day = (t = Date.now()) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10); // India time
// The real customer-care numbers; any other phone number in an answer is made up.
const PHONES = new Set(["919535621112", "9535621112", "08046824000", "8046824000"]);
// The customer's phone numbers and e-mails come out; the store's own stay.
const scrub = (t, n) => String(t ?? "").slice(0, n)
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, (m) => (/@ttkprestige\.com$/i.test(m) ? m : "[email]"))
  .replace(/(?<![₹\d,])(?:\+?\d[\s-]?){8,}\d/g, (m) => (PHONES.has(m.replace(/\D/g, "")) ? m : "[number]"))
  .replace(/[\u0000-\u0009\u000b-\u001f]/g, "").trim();
// A tester's name from the widget's ?tester=Name: letters, digits, space, dot, dash.
const testerName = (t) => (/^[\w .-]{1,30}$/.test(String(t ?? "").trim()) ? String(t).trim() : undefined);
const ROBOTIC = /great question|certainly!|i'd be happy to help|i would be happy to help|let me know if you have any other questions|as an ai language model|i hope this helps/i;
const POPULAR = /best[- ]?sell|customer favou?rite|flying off|most popular|top[- ]selling|fast[- ]selling|bestseller|sabse zyada bik/i;
const ERROR = /having trouble answering|something went wrong|not available right now|all the questions i can answer today/i;
const DEAD_END = /couldn'?t find|could not find|didn'?t find|unable to find|not able to find|no (?:information|details|data) (?:on|about|for)|i (?:searched|checked|looked) (?:the|our|on|through)|i'?m not sure|i don'?t know|नहीं मिल|nahi mil(?:a|i)|pata nahi/i;
const CARD_PROMISED = /\bon the card\b|card (?:below|above)|कार्ड पर|card par|card pe/i;
// What the customer says next when the answer was wrong or missed.
const CORRECTION = /^\s*(?:no+|nope|nahi|nahin|नहीं|na)\b[\s,.!]|not what i (?:asked|said|meant|want)|i (?:said|asked|meant) |that'?s (?:wrong|not right|incorrect|not true)|\bwrong\b|galat|गलत|you didn'?t (?:answer|understand|get)|answer my question|didn'?t understand|samjhe nahi|samjha nahi|समझ नहीं|मैंने .*(?:कहा|पूछा)/i;
const FRUSTRATED = /useless|not helpful|no help|stupid|bakwas|bekaar|bekar|faltu|बकवास|बेकार|waste of (?:my )?time|ridiculous|annoying|irritat/i;
const WANTS_PERSON = /\b(?:talk|speak|connect) (?:to|with) (?:a |an |some )?(?:human|person|agent|someone|executive|representative)|real person|customer care number|insaan|kisi se baat/i;

// "iPhone · iOS 17.4 · Safari", "Android 14 · Samsung Internet": enough to
// reproduce a phone-only problem, nothing that identifies the person.
export function deviceOf(ua) {
  ua = String(ua ?? "");
  const ios = ua.match(/(iPhone|iPad|iPod).*? OS (\d+)[_.](\d+)/);
  const android = ua.match(/Android (\d+(?:\.\d+)?)/);
  const app = /FBAN|FBAV|FB_IAB/.test(ua) ? "Facebook app" : /Instagram/.test(ua) ? "Instagram app" : /WhatsApp/.test(ua) ? "WhatsApp" : /Line\//.test(ua) ? "LINE" : "";
  const browser = app || (/EdgA?\/|EdgiOS/.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /OPR\/|OPiOS/.test(ua) ? "Opera" : /Firefox\/|FxiOS/.test(ua) ? "Firefox"
    : /CriOS/.test(ua) ? "Chrome" : android && /; wv\)/.test(ua) ? "in-app browser" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "other browser");
  const ver = (ua.match(/(?:Chrome|CriOS|Version|Firefox|FxiOS|SamsungBrowser|EdgA?|EdgiOS)\/(\d+)/) ?? [])[1];
  const b = ver && !app && browser !== "in-app browser" ? `${browser} ${ver}` : browser;
  if (ios) return `${ios[1]} · iOS ${ios[2]}.${ios[3]} · ${b}`;
  // iPads ask for the desktop site and say "Macintosh"; they have touch.
  if (android) return `Android ${android[1]} · ${/Mobile/.test(ua) ? "phone" : "tablet"} · ${b}`;
  if (/Macintosh/.test(ua)) return `Mac · ${b}`;
  if (/Windows/.test(ua)) return `Windows · ${b}`;
  if (/Linux/.test(ua)) return `Linux · ${b}`;
  return b;
}

// Problems the widget reported from the shopper's browser (widget.js problem()).
export const PROBLEMS = {
  mic_blocked: "Microphone blocked or missing",
  recognizer_error: "Speech recognition error",
  scribe_failed: "Speech service (Scribe) failed",
  voice_blocked: "Phone blocked the spoken answer",
  voice_failed: "Spoken answer didn't arrive",
  voice_audio_failed: "Spoken answer couldn't play",
  voice_audio_stalled: "Spoken answer never started",
  browser_voice_failed: "Browser's own voice failed",
  chat_failed: "Answer didn't arrive (connection)",
  script_error: "Chat script error",
  misheard: "Speech misheard (Urdu script, stuck word, stray letters): heard again",
};

const WEIGHT = { critical: 80, serious: 40, major: 25, minor: 10 };
// Plain names for the problem list and its filters.
export const KINDS = {
  error: "Error or no answer",
  unanswered: "Couldn't answer (offered a call back)",
  dead_end: "Dead end (\"couldn't find\")",
  wrong_price: "Price no product has",
  price_unlinked: "Price of a product it didn't link",
  bad_link: "Link isn't a store page",
  out_of_stock: "Offered an out-of-stock product",
  fake_phone: "Phone number that isn't ours",
  no_card: "Said \"on the card\" but showed none",
  corrected: "Customer said it was wrong",
  asked_again: "Customer had to ask again",
  frustrated: "Customer sounded unhappy",
  wants_person: "Customer asked for a person",
  tester_down: "Tester said it was wrong (👎)",
  tester_note: "Tester's note",
  ai: "AI check found a problem",
  slow: "Slow to start",
  long: "Too long",
  voice_format: "Voice answer had links or formatting",
  mixed_script: "Hindi letters in an English-letters reply",
  bot_phrase: "Sounds like a bot",
  popular: "Claimed it's popular (no sales data)",
};

const prices = (d) => [d.price, d.mrp, ...(d.variants ?? []).flatMap((v) => [v.price, v.mrp])].filter(Boolean);
const fullyOut = (d) => d.kind === "product" && !d.inStock && !(d.variants ?? []).some((v) => v.inStock);
const words = (t) => new Set(String(t).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2));
function similar(a, b) {
  const x = words(a), y = words(b);
  if (x.size < 3 || y.size < 3) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size) >= 0.7;
}

export class Review {
  // grade(input) -> Promise<{ score, problem, cost }> | null, from server.js (API in Live, the Claude app in Demo).
  constructor(dir, index, grade) {
    this.dir = dir;
    this.index = index;
    this.grade = grade;
    this.marksFile = path.join(dir, "marks.json");
    fs.mkdirSync(dir, { recursive: true });
    try { this.marks = JSON.parse(fs.readFileSync(this.marksFile, "utf8")); } catch { this.marks = {}; }
    this.queue = [];
    this.grading = false;
    this.gradedToday = { day: day(), n: 0 };
  }

  get on() {
    return process.env.ANSWER_LOG !== "off" && process.env.FAILURE_TEXT !== "off";
  }

  // One finished answer. `raw` is everything the chat sent back, control characters included.
  record({ visitor, test, tester, mode, lang, page, device, messages, asked, raw, firstMs, totalMs, info }) {
    if (!this.on || visitor === "warmupnightly") return;
    // Not an answer: "still talking" (\u0015), not meant for the assistant
    // (\u0018), the WhatsApp check (\u0007).
    if (/[\u0015\u0018\u0007]/.test(raw)) return;
    const shown = raw.slice(raw.lastIndexOf("\u001f") + 1);
    const [text, cardJson] = shown.split("\u001e");
    let cards = [];
    try { cards = JSON.parse(cardJson ?? "[]").map((c) => c?.url).filter(Boolean); } catch {}
    const reply = text.replace(/\u0012[^\u0011]*\u0011/g, "").replace(/[\u0000-\u0009\u000b-\u001f]/g, "").trim();
    const prev = messages.slice(0, -1).slice(-4).map((m) => ({ role: m.role, text: scrub(typeof m.content === "string" ? m.content.replace(/^\(The customer has this product page open:[^\n]*\n/, "") : "", 400) }));
    const e = {
      id: crypto.randomUUID(), t: Date.now(), v: String(visitor ?? "").slice(0, 40), test: !!test || undefined, tester: testerName(tester),
      mode, lang: lang || undefined, page: page || undefined, device: device || undefined, q: scrub(asked, 600), prev, reply: scrub(reply, 2500), cards,
      firstMs, totalMs, source: info.source, stage: info.stage, callback: info.callback || undefined,
      planMs: info.planMs ?? undefined, searched: info.searched || undefined,
    };
    e.issues = this.check(e, reply, messages);
    fs.appendFile(path.join(this.dir, `${day(e.t)}.jsonl`), JSON.stringify(e) + "\n", (err) => err && console.error("Answer log write failed:", err.message));
    this.prune();
    // The AI check reads the answer once it's written; a few seconds later is fine.
    if (this.grade && process.env.REVIEW_AI !== "off" && reply && !info.callback) {
      this.queue.push(e);
      if (this.queue.length > 200) this.queue.shift();
      this.next();
    }
  }

  // A problem in the shopper's browser (widget.js problem()), kept with the answers.
  problem(b, device) {
    if (!this.on || !b || !PROBLEMS[b.what] || !/^[a-z0-9]{8,40}$/.test(String(b.visitor))) return false;
    const e = { t: Date.now(), v: b.visitor, what: b.what, detail: scrub(b.detail, 300), voice: !!b.voice, stt: String(b.stt ?? "").replace(/[^a-z]/g, "").slice(0, 12), page: String(b.page ?? "").slice(0, 200), device };
    fs.appendFile(path.join(this.dir, `problems-${day(e.t)}.jsonl`), JSON.stringify(e) + "\n", (err) => err && console.error("Problem log write failed:", err.message));
    this.prune();
    return true;
  }

  // A tester's 👍 / 👎 or note on an answer (widget.js tester mode). Kept with
  // the answers: the review page shows 👎 and notes as problems, and the daily
  // report on the Mac turns them into test questions.
  feedback(b, device) {
    const tester = testerName(b?.tester);
    if (!this.on || !tester || !["up", "down", "note"].includes(b.rating) || !/^[a-z0-9]{8,40}$/.test(String(b.visitor))) return false;
    const e = { t: Date.now(), v: b.visitor, tester, rating: b.rating, note: scrub(b.note, 1000) || undefined, q: scrub(b.q, 600), reply: scrub(b.reply, 1500), mode: b.mode === "voice" ? "voice" : "text", page: String(b.page ?? "").slice(0, 200), device };
    if (e.rating === "note" && !e.note) return false;
    fs.appendFile(path.join(this.dir, `feedback-${day(e.t)}.jsonl`), JSON.stringify(e) + "\n", (err) => err && console.error("Feedback write failed:", err.message));
    this.prune();
    return true;
  }

  // Testers' feedback for the last `days` days, oldest first.
  feedbackList(days = 7) {
    const out = [];
    for (let i = Math.min(days, KEEP_DAYS) - 1; i >= 0; i--) out.push(...this.lines(`feedback-${day(Date.now() - i * 86400e3)}.jsonl`));
    return out;
  }

  // Checks on the answer alone, against the catalogue.
  check(e, reply, messages) {
    const out = [];
    const add = (kind, level, detail) => out.push({ kind, level, detail });
    if (!reply || ERROR.test(reply)) add("error", "critical", reply ? `"${reply.slice(0, 80)}"` : "nothing was shown");
    if (e.callback) return out; // confirming a number they left: nothing else to check
    if (offeredCallback(reply) && /\?/.test(reply.split(/(?<=[.!?।])\s+/).slice(-2).join(" "))) add("unanswered", "major", "it didn't have the answer and asked for a number");
    else if (DEAD_END.test(reply)) add("dead_end", "serious", `"${reply.match(DEAD_END)[0]}"`);
    const links = [...reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1].split("#")[0]);
    const linked = [];
    for (const u of links) {
      const d = this.index.product(u);
      if (d) linked.push(d);
      else if (!/^https:\/\/shop\.ttkprestige\.com\//.test(u)) add("bad_link", "serious", u);
      else if (!this.index.docs.some((x) => x.url.split("#")[0] === u)) add("bad_link", "major", u);
    }
    const carded = e.cards.map((u) => this.index.product(String(u).split(/[?#]/)[0])).filter(Boolean);
    const products = [...new Set([...linked, ...carded])];
    // Prices: each ₹ amount should be a price of a product it linked or showed,
    // a difference or a sum of them, a number the customer gave, or a policy amount.
    const allowed = new Set(this.policyAmounts());
    const own = products.flatMap(prices);
    for (const a of own) { allowed.add(a); for (const b of own) { if (a > b) allowed.add(a - b); allowed.add(a + b); } }
    // Amounts the customer said ("5000 se 10000 tak"), this question included.
    for (const m of [...messages.filter((x) => x.role === "user").map((x) => String(x.content)), String(e.q ?? e.asked ?? "")].join(" ").matchAll(/(\d[\d,]{2,})/g)) allowed.add(Number(m[1].replace(/,/g, "")));
    // Earlier answers' products too ("₹300 cheaper than the one before").
    for (const m of messages.filter((x) => x.role === "assistant").map((x) => String(x.content)).join(" ").matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) {
      const d = this.index.product(m[1].split("#")[0]);
      if (d) for (const a of prices(d)) for (const b of own) { allowed.add(a); allowed.add(Math.abs(a - b)); }
    }
    for (const m of reply.matchAll(/(?:₹|Rs\.?\s?|rupees?\s)(\d[\d,]*)/gi)) {
      const n = Number(m[1].replace(/,/g, ""));
      if (!n || allowed.has(n)) continue;
      if (this.index.docs.some((d) => d.kind === "product" && prices(d).includes(n))) add("price_unlinked", "minor", `₹${n.toLocaleString("en-IN")}`);
      else add("wrong_price", "serious", `₹${n.toLocaleString("en-IN")}`);
    }
    for (const d of linked) {
      if (fullyOut(d) && !/out of stock|not in stock|stock (?:mein|me) nahi|unavailable|not available|sold out|स्टॉक में नहीं/i.test(reply)) add("out_of_stock", "major", d.title.slice(0, 70));
    }
    for (const m of reply.matchAll(/(\+?\d[\d\s-]{8,}\d)/g)) {
      const digits = m[1].replace(/\D/g, "");
      if (digits.length >= 10 && !PHONES.has(digits)) add("fake_phone", "serious", m[1]);
    }
    if (CARD_PROMISED.test(reply) && !e.cards.length) add("no_card", "major", "no product card came with it");
    if (ROBOTIC.test(reply)) add("bot_phrase", "minor", `"${reply.match(ROBOTIC)[0]}"`);
    if (POPULAR.test(reply)) add("popular", "minor", `"${reply.match(POPULAR)[0]}"`);
    const voice = e.mode === "voice";
    const n = reply.split(/\s+/).filter(Boolean).length;
    if (voice && /\]\(|https?:|\*\*|^\s*[-•]/m.test(reply)) add("voice_format", "minor", "links or bullet points read aloud");
    if (n > (voice ? 70 : 170)) add("long", "minor", `${n} words`);
    if (!voice && !/[^\x00-\x7F₹]/.test(e.q) && /[ऀ-ॣ०-ॿ]/.test(reply) && /[a-z]{3}/i.test(reply.replace(/\[[^\]]*\]\([^)]*\)/g, ""))) add("mixed_script", "minor", "");
    if (e.firstMs > 9000) add("slow", "minor", `first words after ${(e.firstMs / 1000).toFixed(1)} s`);
    return out;
  }

  policyAmounts() {
    if (this._policy?.size === this.index.size) return this._policy.amounts;
    const amounts = new Set(this.index.docs.filter((d) => d.kind !== "product").flatMap((d) => [...JSON.stringify(d).matchAll(/(?:₹|Rs\.?)\s?(\d[\d,]*)/g)].map((m) => Number(m[1].replace(/,/g, "")))));
    this._policy = { size: this.index.size, amounts };
    return amounts;
  }

  // AI check, one answer at a time, at most REVIEW_AI_DAILY (default 3000) a day.
  async next() {
    if (this.grading || !this.queue.length) return;
    const today = day();
    if (this.gradedToday.day !== today) this.gradedToday = { day: today, n: 0 };
    if (this.gradedToday.n >= Number(process.env.REVIEW_AI_DAILY ?? 3000)) { this.queue = []; return; }
    this.grading = true;
    const e = this.queue.shift();
    try {
      const docs = [...new Set([...[...e.reply.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1].split("#")[0]), ...e.cards, e.page].filter(Boolean))]
        .map((u) => this.index.product(String(u).split(/[?#]/)[0])).filter(Boolean).slice(0, 8); // a list shows up to 8
      const r = await this.grade({
        chat: [...e.prev, { role: "user", text: e.q }].map((m) => `${m.role === "user" ? "Customer" : "Assistant"}: ${m.text}`).join("\n"),
        reply: e.reply, mode: e.mode,
        facts: docs.map((d) => formatDoc(d, { warranty: true }).slice(0, docs.length > 4 ? 1100 : 1800)).join("\n\n") || "(no product page was used)",
      });
      if (r) {
        this.gradedToday.n++;
        fs.appendFileSync(path.join(this.dir, `ai-${day(e.t)}.jsonl`), JSON.stringify({ id: e.id, score: r.score, problem: r.problem, cost: r.cost }) + "\n");
      }
    } catch (err) {
      console.error("Answer check failed:", err.message);
    } finally {
      this.grading = false;
      setTimeout(() => this.next(), 200);
    }
  }

  prune() {
    const today = day();
    if (this.prunedOn === today) return;
    this.prunedOn = today;
    const oldest = day(Date.now() - KEEP_DAYS * 86400e3);
    for (const f of fs.readdirSync(this.dir)) {
      const d = f.match(/(\d{4}-\d{2}-\d{2})\.jsonl$/)?.[1];
      if (d && d < oldest) fs.rmSync(path.join(this.dir, f), { force: true });
    }
    const ids = new Set(this.read(KEEP_DAYS).map((e) => e.id));
    for (const id of Object.keys(this.marks)) if (!ids.has(id)) delete this.marks[id];
  }

  read(days, withProblems = null) {
    const out = [];
    for (let i = Math.min(days, KEEP_DAYS) - 1; i >= 0; i--) {
      const d = day(Date.now() - i * 86400e3);
      const ai = new Map();
      for (const line of this.lines(`ai-${d}.jsonl`)) ai.set(line.id, line);
      for (const e of this.lines(`${d}.jsonl`)) out.push({ ...e, ai: ai.get(e.id) });
      if (withProblems) for (const p of this.lines(`problems-${d}.jsonl`)) withProblems.push(p);
    }
    return out;
  }

  lines(name) {
    const file = path.join(this.dir, name);
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").split("\n").flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
  }

  // Everything the review page shows, scored.
  list({ days = 7, tests = false } = {}) {
    let phone = [];
    let all = this.read(days, phone);
    const testers = new Set(all.filter((e) => e.test).map((e) => e.v));
    if (!tests) { all = all.filter((e) => !e.test); phone = phone.filter((p) => !testers.has(p.v)); }
    const fb = new Map();
    for (const f of this.feedbackList(days)) (fb.get(f.v) ?? fb.set(f.v, []).get(f.v)).push(f);
    const byVisitor = new Map();
    for (const e of all) (byVisitor.get(e.v) ?? byVisitor.set(e.v, []).get(e.v)).push(e);
    // An answer prepared at a pause and then replaced by the longer question
    // the customer went on to ask isn't one they saw.
    const replaced = new Set();
    for (const list of byVisitor.values()) {
      for (let i = 0; i + 1 < list.length; i++) {
        const a = list[i], b = list[i + 1];
        if (b.t - a.t < 60e3 && a.q && b.q !== a.q && b.q.toLowerCase().includes(a.q.toLowerCase()) && b.prev.length === a.prev.length) replaced.add(a.id);
      }
    }
    all = all.filter((e) => !replaced.has(e.id));
    const items = [];
    for (const list of byVisitor.values()) {
      const seen = list.filter((e) => !replaced.has(e.id));
      seen.forEach((e, i) => {
        const issues = [...(e.issues ?? [])];
        const after = seen[i + 1] && seen[i + 1].t - e.t < 30 * 60e3 ? seen[i + 1] : null;
        if (after) {
          if (CORRECTION.test(after.q)) issues.push({ kind: "corrected", level: "serious", detail: `next: "${after.q.slice(0, 120)}"` });
          else if (similar(after.q, e.q)) issues.push({ kind: "asked_again", level: "major", detail: `next: "${after.q.slice(0, 120)}"` });
          if (FRUSTRATED.test(after.q)) issues.push({ kind: "frustrated", level: "serious", detail: `next: "${after.q.slice(0, 120)}"` });
          if (WANTS_PERSON.test(after.q)) issues.push({ kind: "wants_person", level: "major", detail: `next: "${after.q.slice(0, 120)}"` });
        }
        // A tester's verdict on this answer: same browser, same question, after it.
        const mine = (fb.get(e.v) ?? []).filter((f) => f.t >= e.t && f.q === e.q && (!seen[i + 1] || f.t < seen[i + 1].t || f.q !== seen[i + 1].q));
        if (mine.some((f) => f.rating === "down")) issues.push({ kind: "tester_down", level: "serious", detail: e.tester ?? "" });
        for (const f of mine.filter((f) => f.note)) issues.push({ kind: "tester_note", level: "major", detail: `${f.tester}: "${f.note.slice(0, 300)}"` });
        const liked = mine.some((f) => f.rating === "up") || undefined;
        let score = 100 - issues.reduce((s, x) => s + WEIGHT[x.level], 0);
        if (e.ai?.score && e.ai.score < 5) {
          issues.push({ kind: "ai", level: e.ai.score <= 2 ? "serious" : e.ai.score === 3 ? "major" : "minor", detail: e.ai.problem || "" });
          score -= { 4: 10, 3: 25, 2: 45, 1: 65 }[e.ai.score] ?? 0;
        }
        items.push({ ...e, issues, score: Math.max(0, score), next: after?.q, mark: this.marks[e.id], liked });
      });
    }
    items.sort((a, b) => a.score - b.score || b.t - a.t);
    const problems = {};
    for (const e of items) for (const k of new Set(e.issues.map((x) => x.kind))) problems[k] = (problems[k] ?? 0) + 1;
    const n = items.length;
    return {
      on: this.on, ai: Boolean(this.grade) && process.env.REVIEW_AI !== "off", kinds: KINDS, problemKinds: PROBLEMS,
      // Phone problems, newest first, with the device and the chat they happened in.
      phone: phone.reverse().slice(0, 500),
      summary: {
        answers: n,
        conversations: new Set(items.map((e) => e.v)).size,
        averageScore: n ? Math.round(items.reduce((s, e) => s + e.score, 0) / n) : null,
        needsReview: items.filter((e) => e.score < 70).length,
        unanswered: items.filter((e) => e.issues.some((x) => ["unanswered", "dead_end", "error"].includes(x.kind))).length,
        customerUnhappy: items.filter((e) => e.issues.some((x) => ["corrected", "asked_again", "frustrated", "wants_person"].includes(x.kind))).length,
        toFix: items.filter((e) => e.mark?.status === "fix").length,
        testers: [...new Set(items.map((e) => e.tester).filter(Boolean))],
        testerAnswers: items.filter((e) => e.tester).length,
        testerDown: items.filter((e) => e.issues.some((x) => x.kind === "tester_down")).length,
        testerNotes: items.reduce((s, e) => s + e.issues.filter((x) => x.kind === "tester_note").length, 0),
        phoneProblems: phone.length,
        // Voice speed: first words when the answer came straight from the plan's results,
        // and when it searched again first; and the planning step.
        voiceSpeed: (() => {
          const v = items.filter((e) => e.mode === "voice" && e.firstMs > 0 && (e.source ?? "model") === "model");
          const med = (l) => (l.length ? Math.round(l.slice().sort((a, b) => a - b)[Math.floor(l.length / 2)] / 100) / 10 : null);
          const plain = v.filter((e) => !e.searched).map((e) => e.firstMs), again = v.filter((e) => e.searched).map((e) => e.firstMs);
          const plans = items.filter((e) => e.planMs > 0).map((e) => e.planMs);
          return { fromPlan: { n: plain.length, medianSec: med(plain) }, searchedAgain: { n: again.length, medianSec: med(again) }, planStep: { n: plans.length, medianSec: med(plans) } };
        })(),
        aiChecked: items.filter((e) => e.ai).length,
        aiCost: Math.round(items.reduce((s, e) => s + (e.ai?.cost ?? 0), 0) * 1e4) / 1e4,
      },
      problems, items,
      // Every tester note, newest last, with the question and answer it's about.
      notes: this.feedbackList(days).filter((f) => f.note).slice(-200),
    };
  }

  // The team's verdict on an answer: "fix" (send it to the developer), "fine", or "fixed".
  mark(id, { status, note }) {
    if (!/^[\w-]{36}$/.test(String(id))) return false;
    if (!status && !note) delete this.marks[id];
    else this.marks[id] = { status: ["fix", "fine", "fixed"].includes(status) ? status : undefined, note: String(note ?? "").slice(0, 1000) || undefined, at: new Date().toISOString() };
    const tmp = this.marksFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.marks));
    fs.renameSync(tmp, this.marksFile);
    return true;
  }
}

// The AI check's instructions: short, so it stays cheap.
export const GRADER = `You check answers given by the sales assistant on the TTK Prestige online kitchenware store. You get the conversation, the assistant's latest answer, and the store's product pages the answer used.

Score the answer 1-5:
5 = answered what the customer actually asked, correctly, like a helpful person would.
4 = fine, with a small miss (a bit long, a little vague, a missed chance to help).
3 = partly answered, or one fact is doubtful, or it ignored part of the question.
2 = mostly missed the question, or states a fact the product pages contradict.
1 = wrong, unhelpful, rude, or makes something up.

Rules:
- A fact is wrong only when the product pages below contradict it (price, size, stock, induction/gas, warranty, material). If the pages don't say, don't mark it down for that.
- Saying it doesn't have a detail and offering a call back is honest, but the customer's question still went unanswered: score it 3 at most.
- The store's real customer care is +91 95356 21112 (Mon-Sat, 9:30 am-6 pm) and customercare@ttkprestige.com; giving those is correct.
- Judge in the customer's language; Hindi, Hinglish and other Indian languages are normal.
- Don't mark it down for being short, for asking one follow-up question, or for suggesting a product.

Reply with JSON only: {"score": n, "problem": "one short sentence naming what was wrong, or empty if 5"}`;

export function gradeInput({ chat, reply, facts, mode }) {
  return `CONVERSATION:\n${chat}\n\nASSISTANT'S ANSWER (${mode === "voice" ? "spoken" : "typed"}):\n${reply}\n\nPRODUCT PAGES:\n${facts}`;
}

export function parseGrade(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const score = Math.round(Number(j.score));
    if (!(score >= 1 && score <= 5)) return null;
    return { score, problem: String(j.problem ?? "").slice(0, 300) };
  } catch {
    return null;
  }
}
