// "Someone from our team will get back to you": when the assistant can't
// answer, it offers a call back and asks for a phone number or email. The
// customer's reply is caught here, by rules, not left to the model: the number
// is checked, saved for the team (data/callbacks.json, shown on
// /report.html), and the answer is told to confirm it.
//
// Phone numbers and emails are kept only here, for the team to call back.
// Entries the team has marked done are deleted after 30 days.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

let FILE = "";
let list = [];
const DONE_KEEP_MS = 30 * 86400e3;

export function load(dataDir) {
  FILE = path.join(dataDir, "callbacks.json");
  try {
    list = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    list = [];
  }
  prune();
}

function prune() {
  const now = Date.now();
  list = list.filter((c) => !c.doneAt || now - Date.parse(c.doneAt) < DONE_KEEP_MS).slice(-5000);
}

function persist() {
  if (!FILE) return;
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1));
  fs.renameSync(tmp, FILE);
}

// Spoken numbers come through as words ("nine eight seven…", "नौ आठ सात…",
// "double five"). Runs of digit words become digits; nothing else changes.
const DIGIT_WORDS = {
  zero: "0", oh: "0", o: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
  shunya: "0", sunya: "0", ek: "1", teen: "3", char: "4", chaar: "4", paanch: "5", panch: "5", chhe: "6", chhah: "6", che: "6", saat: "7", sat: "7", aath: "8", ath: "8", nau: "9", no: "9",
  "शून्य": "0", "जीरो": "0", "ज़ीरो": "0", "एक": "1", "दो": "2", "तीन": "3", "चार": "4", "पांच": "5", "पाँच": "5", "छह": "6", "छः": "6", "छे": "6", "सात": "7", "आठ": "8", "नौ": "9",
};
const REPEAT = { double: 2, triple: 3, "डबल": 2, "ट्रिपल": 3 };
const DEVANAGARI_DIGITS = "०१२३४५६७८९";

function spokenDigits(text) {
  const words = String(text).replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d))).split(/(\s+|[,.;।-])/);
  // Only a run of 5+ number words is a phone number being read out ("do" and
  // "no" are everyday words on their own).
  const out = [];
  let run = [];
  const flush = () => {
    const digits = run.filter((w) => /^\d+$/.test(w.d)).length;
    if (digits >= 5) out.push(run.map((w) => w.d).join(""));
    else out.push(...run.map((w) => w.raw));
    run = [];
  };
  let repeat = 0;
  for (const raw of words) {
    const w = raw.toLowerCase();
    if (/^(\s+|[,.;।-])$/.test(raw) || raw === "") {
      if (run.length) run.push({ raw, d: "" });
      else out.push(raw);
      continue;
    }
    if (REPEAT[w]) { repeat = REPEAT[w]; run.push({ raw, d: "" }); continue; }
    const d = /^\d+$/.test(w) ? w : DIGIT_WORDS[w];
    if (d) {
      run.push({ raw, d: repeat ? d.repeat(repeat) : d });
      repeat = 0;
      continue;
    }
    repeat = 0;
    if (run.length) flush();
    out.push(raw);
  }
  if (run.length) flush();
  return out.join("");
}

// Indian numbers: a 10-digit mobile (6-9 first), with or without +91 / 0, or a
// landline with its STD code (10-11 digits starting 0).
function phoneIn(text) {
  const runs = spokenDigits(text).match(/\+?\d[\d\s-]{4,}\d/g) ?? [];
  let partial = "";
  for (const r of runs) {
    const d = r.replace(/\D/g, "");
    const mobile = d.replace(/^(91|0)(?=[6-9]\d{9}$)/, "");
    // Not a real number: one digit over and over ("0000000000", "9999999999"),
    // counting up or down ("0123456789"), or a landline whose code starts 00. Treated as a number that's not right,
    // so the customer is asked again.
    const fake = /^(\d)\1+$/.test(d.replace(/^(91|0)/, "")) || /(\d)\1{6,}/.test(d) || /^00/.test(d) || (d.length >= 8 && ("01234567890123".includes(d) || "98765432109876".includes(d)));
    if (!fake && /^[6-9]\d{9}$/.test(mobile)) return { phone: mobile };
    if (!fake && /^0[1-9]\d{8,9}$/.test(d)) return { phone: d };
    if (d.length >= 6 && d.length <= 12 && d.length > partial.length) partial = d;
  }
  // Part of a number, only when it's clearly a number being given (mostly
  // digits, or "my number is…"), not "under 10000".
  const t = spokenDigits(text);
  // A message that is only a few digits ("98765"): part of a number, if a call back was offered.
  if (!partial && /^[\d\s-]+$/.test(t.trim()) && (t.match(/\d/g) ?? []).length >= 3) partial = t.replace(/\D/g, "");
  const digits = (t.match(/\d/g) ?? []).length, letters = (t.match(/[^\d\s\p{P}]/gu) ?? []).length;
  return partial && (digits >= letters || /number|mobile|phone|नंबर|मोबाइल|फ़ोन|फोन/i.test(text)) ? { partial } : {};
}

// Emails, typed or spoken ("anu dot k at gmail dot com").
function emailIn(text) {
  const spoken = String(text)
    .replace(/\s+(?:at the rate(?: of)?|at|@)\s+/gi, "@")
    .replace(/\s+(?:dot|डॉट)\s+/gi, ".")
    .replace(/(\S+@)(gmail|yahoo|hotmail|outlook|rediffmail)\s*(?:\.|dot)?\s*(com|co\.in|in)\b/gi, "$1$2.$3");
  const m = spoken.match(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i);
  return m ? m[0].toLowerCase() : "";
}

// An email that isn't complete ("priya at gmail", "ravi@", "ravi.gmail.com"): asked again, never taken.
const PARTIAL_MAIL = /^[a-z][\w.-]*@[a-z.-]*$|^@[a-z]+\.(?:com|in)$|\b[\w.]+\s+(?:at|@)\s+(?:gmail|yahoo|hotmail|outlook|rediffmail|icloud)\b|\b[\w.]+\.(?:gmail|yahoo|hotmail|outlook|rediffmail)\.(?:com|in)\b|^[a-z][\w.-]*@@[\w.-]+$/i;
export function contactIn(text) {
  const email = emailIn(text);
  const { phone, partial } = phoneIn(email ? String(text).replace(/\S+@\S+/g, " ") : text);
  const t = String(text ?? "").trim();
  const partialEmail = !email && !phone && t.length <= 60 && PARTIAL_MAIL.test(t) ? t : "";
  return { phone: phone ?? "", email, partial: phone || email ? "" : partial ?? "", partialEmail };
}

// The assistant's last reply offered a call back.
const OFFER = /get back to you|call you back|reach out to you|contact you|(?:share|give|send|type|tell)(?: me)? your (?:phone|mobile|number|email|e-mail|contact)|phone number or (?:your )?e-?mail|e-?mail or (?:your )?(?:phone|mobile)|aapko (?:call|contact|phone)|aapka (?:number|phone|mobile|email)|आपको (?:कॉल|संपर्क|फ़ोन|फोन)|आपसे संपर्क|आपका (?:नंबर|फ़ोन|फोन|मोबाइल|ईमेल)|नंबर (?:या|और) ईमेल|(?:your|apna|apni|aapka|aapki) (?:phone |mobile |contact )?(?:number|no\.?|email|e-mail)|(?:अपना|अपनी|आपका|आपकी) (?:फ़ोन |फोन |मोबाइल |कॉन्टैक्ट )?(?:नंबर|नम्बर|ईमेल|number|email)|टीम से (?:पता|बात|संपर्क|कॉल)|team (?:se|will|can) /i;
export const offeredCallback = (reply) => OFFER.test(String(reply ?? ""));

// The customer asks for a call themselves ("call me on 98…", "mujhe call karo").
const ASKS = /\b(call|ring|phone|contact|whatsapp|message|email|mail)\s+me\b|\bmy (?:number|phone|mobile|email|e-mail)\b|\bmera (?:number|phone|mobile|email)\b|मेरा (?:number|phone|mobile|email)|\bcall (?:karo|kar do|kijiye|karna)|mujhe (?:call|phone)|मुझे (?:कॉल|फ़ोन|फोन)|मेरा (?:नंबर|फ़ोन|फोन|मोबाइल|ईमेल)|कॉल (?:करो|कीजिए|करें)/i;
export const asksCallback = (text) => ASKS.test(String(text ?? ""));

// Read a number back the way it's easiest to check: "98765 43210" in text,
// one digit at a time when spoken.
export const showPhone = (p) => (p.length === 10 ? `${p.slice(0, 5)} ${p.slice(5)}` : p);
export const sayPhone = (p) => p.split("").join(" ");

export function save({ visitor, phone, email, messages, lang, page, mode }) {
  prune();
  const now = new Date().toISOString();
  // What they were asking about: the conversation so far, minus the turn that gave the contact.
  const chat = messages.slice(0, -1).slice(-8).map((m) => ({ role: m.role, text: String(typeof m.content === "string" ? m.content : "").replace(/^\(The customer has this product page open:[^\n]*\n/, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[\u0000-\u001f]/g, " ").slice(0, 600) }));
  // The same visitor giving another number or an email too (or correcting
  // it) within an hour updates their request instead of adding one.
  const open = list.find((c) => c.visitor && c.visitor === visitor && !c.doneAt && Date.now() - Date.parse(c.at) < 3600e3);
  if (open) {
    if (phone) open.phone = phone;
    if (email) open.email = email;
    open.chat = chat;
    open.updatedAt = now;
  } else {
    list.push({ id: crypto.randomUUID(), at: now, visitor: String(visitor ?? "").slice(0, 80), phone, email, lang: lang || "", mode: mode || "text", page: page || "", chat });
  }
  persist();
  return open ?? list.at(-1);
}

export const pending = () => list.filter((c) => !c.doneAt).length;
export const all = () => [...list].reverse();

export function markDone(id) {
  const c = list.find((x) => x.id === id);
  if (!c) return false;
  c.doneAt = c.doneAt ? undefined : new Date().toISOString();
  persist();
  return true;
}
