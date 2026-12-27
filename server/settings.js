// Settings that can be changed from /admin.html while the server runs: the mode
// (demo through the Claude app, or live through the API), the keys and the
// budgets. Saved to .env so a restart keeps them; keys are never sent back to
// the browser, only their last four characters.

import fs from "node:fs";

const FIELDS = {
  MODE: /^(demo|live|local)$/,
  LOCAL_LLM_URL: /^https?:\/\/[\w.\-]+(:\d{2,5})?(\/[\w.\-\/]*)?$/,
  LOCAL_LLM_MODEL: /^[\w.:\/\-]{1,100}$/,
  ANTHROPIC_API_KEY: /^sk-ant-[\w-]{20,200}$/,
  GOOGLE_TTS_API_KEY: /^[\w-]{20,200}$/,
  ELEVENLABS_API_KEY: /^[\w-]{20,200}$/,
  ELEVENLABS_VOICE_ID: /^[A-Za-z0-9]{10,40}$/,
  ELEVENLABS_MODEL: /^eleven_[a-z0-9_]{2,40}$/,
  SONNET_BUDGET_USD: /^\d{1,6}(\.\d{1,2})?$/,
  MONTHLY_BUDGET_USD: /^\d{1,6}(\.\d{1,2})?$/,
  REPORT_TOKEN: /^\S{8,200}$/,
  WHATSAPP_TOKEN: /^[\w-]{20,600}$/,
  WHATSAPP_PHONE_ID: /^\d{6,30}$/,
  WHATSAPP_TEMPLATE: /^[a-z0-9_]{1,512}$/,
  WHATSAPP_TEMPLATE_LANG: /^[a-z]{2,3}(_[A-Z]{2})?$/,
  FREE_QUESTIONS: /^\d{1,3}$/,
  VERIFIED_DAILY: /^\d{1,4}$/,
  REVIEW_AI: /^(on|off)$/,
};
const SECRET = new Set(["ANTHROPIC_API_KEY", "GOOGLE_TTS_API_KEY", "ELEVENLABS_API_KEY", "WHATSAPP_TOKEN", "REPORT_TOKEN"]);
// Keys copied from a website often bring a space, a line break, quotes or an
// invisible character along; none of these is ever part of a key.
const KEYS = new Set(["ANTHROPIC_API_KEY", "GOOGLE_TTS_API_KEY", "ELEVENLABS_API_KEY", "WHATSAPP_TOKEN"]);
const clean = (k, v) => (KEYS.has(k) ? String(v).replace(/[\s\u200B-\u200D\u2060\uFEFF"'`]/g, "") : String(v).trim());
// What to tell the person when a value doesn't fit.
const WHAT = {
  ANTHROPIC_API_KEY: "That isn't an Anthropic (Claude) key: those start with sk-ant-. This assistant runs on Claude, so an OpenAI or other key won't work here. Get one at console.anthropic.com → API keys.",
  GOOGLE_TTS_API_KEY: "The Google key doesn't look right. Copy it again from the Google Cloud console; it starts with AIza.",
  ELEVENLABS_API_KEY: "The ElevenLabs key doesn't look right. Copy it again from elevenlabs.io → Developers → API keys; it starts with sk_.",
  ELEVENLABS_VOICE_ID: "The ElevenLabs voice doesn't look right. Press Test next to the key and pick a voice from the list.",
  WHATSAPP_TOKEN: "The WhatsApp access token doesn't look right. Copy it again from Meta Business → WhatsApp → API setup.",
  WHATSAPP_PHONE_ID: "The WhatsApp phone number ID should be digits only (from Meta Business → WhatsApp → API setup).",
  REPORT_TOKEN: "The password needs at least 8 characters and no spaces.",
  SONNET_BUDGET_USD: "The Sonnet budget should be a number of dollars, like 500.",
  MONTHLY_BUDGET_USD: "The hard limit should be a number of dollars, like 600.",
};

export const mask = (v) => (v ? `••••${v.slice(-4)}` : null);

// Updates process.env and .env. A value of "" leaves a field as it is; null clears it.
// Returns { changed, warning }: warning when .env couldn't be written, so the
// settings apply now but won't survive a restart.
export function saveSettings(file, updates) {
  const changes = {};
  for (const [k, v] of Object.entries(updates)) {
    if (!(k in FIELDS) || v === undefined || v === "") continue;
    const value = v === null ? null : clean(k, v);
    if (value === "") continue;
    if (value !== null && !FIELDS[k].test(value)) throw new Error(WHAT[k] ?? `${k} doesn't look right.`);
    changes[k] = value;
  }
  if (!Object.keys(changes).length) return { changed: [], warning: "" };
  let lines = [];
  try { if (fs.existsSync(file)) lines = fs.readFileSync(file, "utf8").split("\n"); } catch {} // unreadable: the write below reports it
  const seen = new Set();
  const out = lines.flatMap((line) => {
    const k = line.match(/^\s*([A-Z_]+)\s*=/)?.[1];
    if (!k || !(k in changes)) return [line];
    seen.add(k);
    return changes[k] === null ? [] : [`${k}=${changes[k]}`];
  });
  for (const [k, v] of Object.entries(changes)) if (!seen.has(k) && v !== null) out.push(`${k}=${v}`);
  let warning = "";
  try {
    fs.writeFileSync(file, out.join("\n").replace(/\n*$/, "\n"), { mode: 0o600 });
  } catch (err) {
    console.error(`Could not write ${file}: ${err.message}`);
    warning = `Saved for now, but this server can't write its settings file (${err.code ?? err.message}), so the change will be lost when it restarts. Ask whoever runs the server to make that file writable.`;
  }
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) delete process.env[k];
    else process.env[k] = v;
  }
  return { changed: Object.keys(changes).map((k) => (SECRET.has(k) ? `${k} (${changes[k] ? mask(changes[k]) : "cleared"})` : `${k}=${changes[k]}`)), warning };
}
