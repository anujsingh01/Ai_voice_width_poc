// Counts what the pilot needs to replace the published 1–3% reference with our
// own numbers: visitors who saw the chat button, who opened it, who chatted,
// and what each reply cost. One JSON line per event in data/usage/<date>.jsonl.
// Visitors are a random id the widget makes; no names, no message text.
// The one exception is data/failures/: voice turns that went wrong (asked
// again, "no, I said...", an error, a long wait) keep the question and the
// start of the reply, with numbers and e-mails taken out, for 30 days, so
// they can be read and fixed. FAILURE_TEXT=off keeps only the flags.

import fs from "node:fs";
import path from "node:path";

// US dollars per million tokens (Anthropic list prices). Cache reads cost 10%
// of input, cache writes 125%.
const PRICES = {
  "claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
  "claude-opus-5-5": { in: 4, out: 20 },
};
const CLI_ALIASES = { sonnet: "claude-sonnet-5-5", haiku: "claude-haiku-5-5", opus: "claude-opus-5-5" };

export function costOf(model, u = {}) {
  const p = PRICES[CLI_ALIASES[model] ?? model];
  if (!p) return 0;
  const inTok = (u.input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0) + 1.25 * (u.cache_creation_input_tokens ?? 0);
  return (inTok * p.in + (u.output_tokens ?? 0) * p.out) / 1e6;
}

const day = (t = Date.now()) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10); // India time
const ID = /^[a-z0-9]{8,40}$/;
export const WARMUP = "warmupnightly";

const FLAGS = ["asked_again", "correction", "error", "slow", "cut_in_early", "scribe_off"];
const KEEP_FAILURES_DAYS = 30;
// Phone numbers, order numbers, PIN codes and e-mails out of the kept words.
const scrub = (t) => String(t ?? "").slice(0, 300).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").replace(/(?:\d[\s-]?){6,}/g, "[number] ").replace(/[\u0000-\u001f]/g, " ").trim();
const ms = (x) => (Number.isFinite(x) && x >= 0 && x < 120000 ? Math.round(x) : null);

export class Usage {
  constructor(dir) {
    this.dir = dir;
    this.failDir = path.join(dir, "..", "failures");
    fs.mkdirSync(dir, { recursive: true });
    this.monthKey = day().slice(0, 7);
    const month = this.read(31).filter((e) => (e.type === "msg" || e.type === "review") && day(e.t).startsWith(this.monthKey));
    this.monthSpend = month.reduce((s, e) => s + e.cost, 0);
    // What the smart model (Sonnet) has used, for its own monthly budget.
    this.monthSmartSpend = month.filter((e) => e.tier === "smart").reduce((s, e) => s + e.cost, 0);
  }

  // Widget events: "view" (chat button shown, once a visitor a day), "open",
  // "cart" (something added to the cart from the chat) and "order" (an order
  // placed in the chat's checkout).
  event(type, visitor) {
    if (!["view", "open", "cart", "order"].includes(type) || !ID.test(String(visitor))) return false;
    this.write({ t: Date.now(), type, v: visitor });
    return true;
  }

  // One reply: which model, how many tokens, what it cost, how long it took.
  message({ visitor, tier, model, mode, usage, firstMs, totalMs, stage, style }) {
    const cost = costOf(model, usage);
    this.spent(cost);
    const month = day().slice(0, 7);
    if (month !== this.monthKey) Object.assign(this, { monthKey: month, monthSpend: 0, monthSmartSpend: 0 });
    this.monthSpend += cost;
    if (tier === "smart") this.monthSmartSpend += cost;
    this.write({
      t: Date.now(), type: "msg", v: ID.test(String(visitor)) ? visitor : "unknown", tier, model, mode,
      in: usage?.input_tokens ?? 0, cacheRead: usage?.cache_read_input_tokens ?? 0,
      cacheWrite: usage?.cache_creation_input_tokens ?? 0, out: usage?.output_tokens ?? 0,
      cost: Math.round(cost * 1e6) / 1e6, firstMs, totalMs, stage, style,
    });
  }

  // One voice turn: how long the customer waited from their last word to the
  // first sound (Scribe knows when they stopped), how long the reply took to
  // start, which listener heard them, whether they cut in. No words.
  turn(b) {
    if (!ID.test(String(b?.visitor))) return false;
    const flags = (Array.isArray(b.flags) ? b.flags : []).filter((f) => FLAGS.includes(f));
    const e = {
      t: Date.now(), type: "turn", v: b.visitor, stt: ["scribe", "chrome", "whisper"].includes(b.stt) ? b.stt : "other",
      lang: String(b.lang ?? "").toLowerCase().replace(/[^a-z]/g, "").slice(0, 20), waitMs: ms(b.waitMs), detectMs: ms(b.detectMs), replyMs: ms(b.replyMs),
      acked: !!b.acked, cutIn: !!b.cutIn, flags,
    };
    this.write(e);
    if (flags.length) this.failure(e, b);
    return true;
  }

  // Voice words that weren't for the assistant (someone else talking nearby): counted, never kept.
  ignored(visitor) {
    this.write({ t: Date.now(), type: "ignored", v: ID.test(String(visitor)) ? visitor : "unknown" });
  }

  // A turn that went wrong, with its words (unless FAILURE_TEXT=off), in data/failures/<date>.jsonl.
  failure(e, b) {
    const words = process.env.FAILURE_TEXT === "off" ? {} : { asked: scrub(b.asked), reply: scrub(b.reply), prevAsked: b.prevAsked ? scrub(b.prevAsked) : undefined, prevReply: b.prevReply ? scrub(b.prevReply) : undefined };
    fs.mkdirSync(this.failDir, { recursive: true });
    fs.appendFile(path.join(this.failDir, `${day(e.t)}.jsonl`), JSON.stringify({ ...e, ...words }) + "\n", (err) => { if (err) console.error("Failure log write failed:", err.message); });
    // Older than 30 days: deleted (checked once a day).
    const today = day();
    if (this.prunedOn === today) return;
    this.prunedOn = today;
    const oldest = day(Date.now() - KEEP_FAILURES_DAYS * 86400e3);
    for (const f of fs.readdirSync(this.failDir)) if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(0, 10) < oldest) fs.rmSync(path.join(this.failDir, f), { force: true });
  }

  failures(days, limit = 60) {
    const out = [];
    for (let i = 0; i < Math.min(days, KEEP_FAILURES_DAYS); i++) {
      const file = path.join(this.failDir, `${day(Date.now() - i * 86400e3)}.jsonl`);
      if (!fs.existsSync(file)) continue;
      const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).reverse();
      for (const line of lines) { try { out.push(JSON.parse(line)); } catch {} if (out.length >= limit) return out; }
    }
    return out;
  }

  // The WhatsApp number check: "gate" (asked to verify), "otp" (code sent),
  // "verified". Each code sent is a paid WhatsApp authentication message.
  verify(type, visitor) {
    this.write({ t: Date.now(), type, v: ID.test(String(visitor)) ? visitor : "unknown" });
  }

  // The answer review's AI check (review.js): what it cost, counted in the month's spend.
  review(cost) {
    this.spent(cost);
    const month = day().slice(0, 7);
    if (month !== this.monthKey) Object.assign(this, { monthKey: month, monthSpend: 0, monthSmartSpend: 0 });
    this.monthSpend += cost;
    this.write({ t: Date.now(), type: "review", cost: Math.round(cost * 1e6) / 1e6 });
  }

  // Spend in the last hour, for the hourly limit (server.js hourlyLimit).
  spent(cost) {
    (this.recent ??= []).push([Date.now(), cost]);
  }
  lastHourSpend() {
    const now = Date.now();
    this.recent = (this.recent ?? []).filter(([t]) => now - t < 3600e3);
    return this.recent.reduce((s, [, c]) => s + c, 0);
  }

  // A ready answer sent from the answer cache (cache.js): no model, no cost.
  ready({ visitor, mode, firstMs, stage, style }) {
    this.write({ t: Date.now(), type: "ready", v: ID.test(String(visitor)) ? visitor : "unknown", mode, firstMs, stage, style });
  }

  write(entry) {
    fs.appendFile(path.join(this.dir, `${day(entry.t)}.jsonl`), JSON.stringify(entry) + "\n", (err) => {
      if (err) console.error("Usage log write failed:", err.message);
    });
  }

  read(days) {
    const out = [];
    for (let i = days - 1; i >= 0; i--) {
      const file = path.join(this.dir, `${day(Date.now() - i * 86400e3)}.jsonl`);
      if (!fs.existsSync(file)) continue;
      for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        try { if (line) out.push(JSON.parse(line)); } catch {}
      }
    }
    return out;
  }

  // Per-day and total figures for the report page.
  report(days = 14, monthlyVisits = null) {
    const events = this.read(days);
    const byDay = new Map();
    const get = (d) => byDay.get(d) ?? byDay.set(d, { day: d, viewers: new Set(), openers: new Set(), chatters: new Set(), gated: new Set(), carts: 0, orders: 0, otp: 0, verified: 0, messages: 0, fast: 0, ready: 0, cost: 0, firstMs: [] }).get(d);
    for (const e of events) {
      // The nightly warm-up (npm run warm) isn't a customer; its cost still counts.
      if (e.v === WARMUP && e.type !== "msg") continue;
      const r = get(day(e.t));
      if (e.type === "view") r.viewers.add(e.v);
      else if (e.type === "open") r.openers.add(e.v);
      else if (e.type === "cart") r.carts++;
      else if (e.type === "order") r.orders++;
      else if (e.type === "gate") r.gated.add(e.v);
      else if (e.type === "otp") r.otp++;
      else if (e.type === "verified") r.verified++;
      else if (e.type === "ready") {
        r.chatters.add(e.v);
        r.messages++;
        r.ready++;
        if (e.firstMs) r.firstMs.push(e.firstMs);
      } else if (e.type === "msg" && e.v === WARMUP) {
        r.cost += e.cost;
      } else if (e.type === "msg") {
        r.chatters.add(e.v);
        r.messages++;
        if (e.tier === "fast") r.fast++;
        r.cost += e.cost;
        if (e.firstMs) r.firstMs.push(e.firstMs);
      }
    }
    const rows = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).map((r) => ({
      day: r.day, visitors: r.viewers.size, opened: r.openers.size, chatted: r.chatters.size,
      messages: r.messages, carts: r.carts, orders: r.orders, askedToVerify: r.gated.size, codesSent: r.otp, verified: r.verified, onHaiku: r.fast, ready: r.ready, cost: round(r.cost, 2), medianFirstWordsSec: median(r.firstMs) / 1000,
    }));
    // The sales funnel over the whole period, per shopper: chatted, got a
    // recommendation, were ready to buy, added to cart. And the style test
    // (sales.js styleFor): cart adds per chat for each style.
    const funnel = { chatted: new Set(), recommended: new Set(), ready: new Set(), carted: new Set() };
    const styleOf = new Map();
    for (const e of events) {
      if (e.v === WARMUP || e.v === "unknown") continue;
      if (e.type === "cart") funnel.carted.add(e.v);
      if (e.type !== "msg" && e.type !== "ready") continue;
      funnel.chatted.add(e.v);
      if (["choose", "objection", "ready"].includes(e.stage)) funnel.recommended.add(e.v);
      if (e.stage === "ready") funnel.ready.add(e.v);
      if (e.style) styleOf.set(e.v, e.style);
    }
    const byStyle = {};
    for (const [v, st] of styleOf) {
      const b = (byStyle[st] ??= { chats: 0, addedToCart: 0 });
      b.chats++;
      if (funnel.carted.has(v)) b.addedToCart++;
    }
    const sales = {
      chatted: funnel.chatted.size, recommended: funnel.recommended.size, readyToBuy: funnel.ready.size,
      addedToCart: [...funnel.carted].filter((v) => funnel.chatted.has(v)).length, byStyle,
    };
    // Voice turns: the wait the customer heard, measured in their browser.
    const turns = events.filter((e) => e.type === "turn" && e.v !== WARMUP);
    const pick = (list, k) => list.map((e) => e[k]).filter((x) => x != null);
    const flagCounts = {};
    for (const e of turns) for (const f of e.flags ?? []) flagCounts[f] = (flagCounts[f] ?? 0) + 1;
    const byStt = {};
    for (const e of turns) byStt[e.stt] = (byStt[e.stt] ?? 0) + 1;
    const voice = {
      turns: turns.length,
      medianWaitSec: turns.length ? round(median(pick(turns, "waitMs")) / 1000, 2) : null,
      p90WaitSec: turns.length ? round(pct(pick(turns, "waitMs"), 0.9) / 1000, 2) : null,
      medianDetectSec: turns.length ? round(median(pick(turns, "detectMs")) / 1000, 2) : null,
      medianReplySec: turns.length ? round(median(pick(turns, "replyMs")) / 1000, 2) : null,
      cutInShare: turns.length ? round(turns.filter((e) => e.cutIn).length / turns.length, 4) : null,
      byStt, flags: flagCounts,
      // Where the wait goes, on the server: its first words for voice questions by
      // where the answer came from, and the planning step (Speed, WORLD-CLASS-PLAN.md).
      serverFirstSec: (() => {
        const msgs = events.filter((e) => (e.type === "msg" || e.type === "ready") && e.mode === "voice" && e.firstMs > 0 && e.tier !== "plan" && e.v !== WARMUP);
        const by = {};
        for (const e of msgs) (by[e.type === "ready" ? "ready" : e.tier === "fast" ? "fastlane" : "ai"] ??= []).push(e.firstMs);
        return Object.fromEntries(Object.entries(by).map(([k, l]) => [k, { n: l.length, median: round(median(l) / 1000, 2), p90: round(pct(l, 0.9) / 1000, 2) }]));
      })(),
      planSec: (() => { const l = events.filter((e) => e.type === "msg" && e.tier === "plan" && e.totalMs > 0).map((e) => e.totalMs); return l.length ? { n: l.length, median: round(median(l) / 1000, 2), p90: round(pct(l, 0.9) / 1000, 2) } : null; })(),
      ignored: events.filter((e) => e.type === "ignored" && e.v !== WARMUP).length,
    };
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    const t = { visitors: sum("visitors"), opened: sum("opened"), chatted: sum("chatted"), messages: sum("messages"), carts: sum("carts"), orders: sum("orders"), askedToVerify: sum("askedToVerify"), codesSent: sum("codesSent"), verified: sum("verified"), onHaiku: sum("onHaiku"), ready: sum("ready"), cost: round(sum("cost"), 2) };
    const chatShare = t.visitors ? t.chatted / t.visitors : null;
    const costPerChat = t.chatted ? t.cost / t.chatted : null;
    return {
      days: rows.length, rows, sales, voice, failures: this.failures(days),
      totals: {
        ...t,
        openShare: t.visitors ? round(t.opened / t.visitors, 4) : null,
        chatShare: chatShare == null ? null : round(chatShare, 4),
        messagesPerChat: t.chatted ? round(t.messages / t.chatted, 2) : null,
        haikuShare: t.messages ? round(t.onHaiku / t.messages, 4) : null,
        readyShare: t.messages ? round(t.ready / t.messages, 4) : null,
        costPerChat: costPerChat == null ? null : round(costPerChat, 4),
        // Our measured chat share and cost per chat applied to the Semrush
        // monthly average, the same traffic the cost plan used.
        forecastMonthly: chatShare != null && costPerChat != null && monthlyVisits ? round(monthlyVisits * chatShare * costPerChat, 0) : null,
        monthToDateSpend: round(this.monthSpend, 2),
        reviewCost: round(events.filter((e) => e.type === "review").reduce((s, e) => s + e.cost, 0), 2),
        sonnetMonthToDateSpend: round(this.monthSmartSpend, 2),
      },
    };
  }
}

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
const median = (a) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0);
const pct = (a, p) => (a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : 0);
