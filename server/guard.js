// Keeps bots and scripts from running up the bills (Anthropic, ElevenLabs).
//
// - The voice (ElevenLabs text to speech) only speaks what this assistant
//   said: a reply this server sent in the last 20 minutes, or one of the
//   widget's own fixed lines ("One second…"). Anything else is refused, so the
//   voice can't be used as a free text-to-speech service. Audio already made
//   is kept and costs nothing to send again.
// - Budgets per address and per day: characters spoken, listening sessions
//   (ElevenLabs Scribe), questions asked.
// - Obvious scripts (curl, python, headless browsers, no browser name) are
//   turned away from the paid endpoints.

import fs from "node:fs";

// The widget's speakable() (public/widget.js), so a sentence read aloud
// matches the reply it came from.
export function speakableText(t) {
  return String(t)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_#`>•]/g, "")
    .replace(/₹\s?([\d,]+)(\.\d+)?/g, "$1 rupees")
    .replace(/₹/g, "rupees")
    .replace(/(\d(?:\.\d+)?)\s?(?:L|ltr|litres?)\b/g, "$1 litre")
    .replace(/(\d)\s?W\b/g, "$1 watt")
    .replace(/(\d)\s?mm\b/g, "$1 millimetre")
    .replace(/(\d)\s?cm\b/g, "$1 centimetre")
    .replace(/(\d+)\s?%/g, "$1 percent")
    .replace(/\s&\s/g, " and ")
    .replace(/([a-z])\/([a-z])/gi, "$1 or $2");
}
// Letters only: spacing, punctuation, digits and emoji don't decide a match.
const letters = (t) => speakableText(t).toLowerCase().replace(/[^\p{L}\p{M}]/gu, "");

const BOT_UA = /^$|curl|wget|python|requests|httpx|aiohttp|go-http|java\/|okhttp|axios|node-fetch|undici|libwww|scrapy|headless|phantom|selenium|puppeteer|playwright|[a-z]bot\/|\bbot\b|crawler|spider|postman|insomnia/i;
// No browser name at all is a script too ("Mozilla/5.0" is in every browser's).
export const looksLikeBot = (ua) => BOT_UA.test(String(ua ?? "")) || !/mozilla\//i.test(String(ua ?? ""));

const day = (t = Date.now()) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10); // India time
const REPLY_KEEP_MS = 20 * 60e3;

export class Guard {
  constructor(fixedFiles) {
    // Every quoted line in the widget (and the voice sample in Settings) may be
    // spoken, whole: parts of them don't count, or the widget's code could be read out bit by bit.
    this.fixed = new Set();
    for (const f of fixedFiles) {
      let src = "";
      try { src = fs.readFileSync(f, "utf8"); } catch {}
      for (const m of src.matchAll(/"((?:[^"\\\n]|\\.){2,400})"|'((?:[^'\\\n]|\\.){2,400})'/g)) {
        const n = letters(m[1] ?? m[2]);
        if (n.length >= 2) this.fixed.add(n);
      }
    }
    this.replies = [];
    this.windows = new Map(); // "bucket:key" -> [[time, amount]]
    this.days = new Map(); // "bucket:day" -> total
    setInterval(() => this.tidy(), 60e3).unref();
  }

  // A reply being written: what it says is added as it streams, because the
  // widget speaks each sentence as soon as it arrives.
  reply() {
    const r = { t: Date.now(), raw: "", n: "", at: 0 };
    this.replies.push(r);
    return r;
  }

  // Whether this text is something the assistant said.
  said(text) {
    const n = letters(text);
    if (n.length < 2) return true;
    const now = Date.now();
    for (let i = this.replies.length - 1; i >= 0; i--) {
      const r = this.replies[i];
      if (now - r.t > REPLY_KEEP_MS) break;
      if (r.at !== r.raw.length) { r.n = letters(r.raw.replace(/[\u0000-\u0009\u000b-\u001f]/g, " ")); r.at = r.raw.length; }
      if (r.n.includes(n)) return true;
    }
    return this.fixed.has(n);
  }

  // Adds `amount` to a sliding window; false (and nothing added) when it would pass `limit`.
  take(bucket, key, amount, limit, windowMs) {
    const k = `${bucket}:${key}`, now = Date.now();
    const list = (this.windows.get(k) ?? []).filter(([t]) => now - t < windowMs);
    const used = list.reduce((s, [, a]) => s + a, 0);
    this.windows.set(k, list);
    if (used + amount > limit) return false;
    list.push([now, amount]);
    return true;
  }

  // Adds to today's total; false when it would pass `limit`.
  takeToday(bucket, amount, limit) {
    const k = `${bucket}:${day()}`;
    const used = this.days.get(k) ?? 0;
    if (used + amount > limit) return false;
    this.days.set(k, used + amount);
    return true;
  }
  today(bucket) {
    return this.days.get(`${bucket}:${day()}`) ?? 0;
  }

  tidy() {
    const now = Date.now();
    while (this.replies.length && now - this.replies[0].t > REPLY_KEEP_MS) this.replies.shift();
    for (const [k, list] of this.windows) if (!list.length || now - list.at(-1)[0] > 24 * 3600e3) this.windows.delete(k);
    for (const k of this.days.keys()) if (!k.endsWith(day())) this.days.delete(k);
  }
}
