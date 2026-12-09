// Opens the locked summary the "Live log check" workflow puts on its run page
// (.github/workflows/logs.yml). Needs the private key that matches
// .github/logs-public.pem; it is kept off GitHub, by default in
// ~/.config/prestige-logs/logs_key.pem (LOGS_KEY points elsewhere).
//   node deploy/read-logs.mjs              newest successful run
//   node deploy/read-logs.mjs <run id>     that run
//   pbpaste | node deploy/read-logs.mjs -  the locked text, pasted
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const REPO = process.env.LOGS_REPO ?? "anujsingh01/Ai_voice_width_poc";
const KEY = process.env.LOGS_KEY ?? path.join(os.homedir(), ".config", "prestige-logs", "logs_key.pem");
const arg = process.argv[2];

const text = async (url) => { const r = await fetch(url, { headers: { "user-agent": "prestige-logs-reader", accept: "text/html,application/json" } }); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.text(); };
// The summary is folded across lines, and the page may wrap it in markup.
const findBlob = (s) => { const m = s.replace(/<[^>]*>|\s+/g, "").match(/PRESTIGE-LOGS:([A-Za-z0-9+/=]+):([A-Za-z0-9+/=]+):END/g); return m ? m[m.length - 1] : null; };

async function blobFromRun(id) {
  // Annotations can be read without signing in: the locked text comes as
  // numbered notes ("prestige-logs 2/4").
  const jobs = JSON.parse(await text(`https://api.github.com/repos/${REPO}/actions/runs/${id}/jobs`)).jobs ?? [];
  for (const job of jobs) {
    const notes = JSON.parse(await text(`https://api.github.com/repos/${REPO}/check-runs/${job.id}/annotations?per_page=100`));
    const parts = notes.map((n) => ({ m: /^prestige-logs (\d+)\/(\d+)$/.exec(n.title || ""), body: n.message })).filter((x) => x.m);
    if (parts.length) {
      parts.sort((x, y) => x.m[1] - y.m[1]);
      if (parts.length < Number(parts[0].m[2])) throw new Error(`Only ${parts.length} of ${parts[0].m[2]} pieces of the summary arrived.`);
      return findBlob(parts.map((x) => x.body).join(""));
    }
  }
  const page = await text(`https://github.com/${REPO}/actions/runs/${id}`);
  let blob = findBlob(page);
  // The job summaries are loaded into the page separately.
  for (const u of new Set([...page.matchAll(/data-url="([^"]+)"/g)].map((m) => m[1]))) {
    if (blob) break;
    if (!/summary|step|job/i.test(u)) continue;
    try { blob = findBlob(await text(`https://github.com${u.replace(/&amp;/g, "&")}`)); } catch {}
  }
  return blob;
}

async function newestRun() {
  const j = JSON.parse(await text(`https://api.github.com/repos/${REPO}/actions/workflows/logs.yml/runs?status=success&per_page=1`));
  const r = j.workflow_runs?.[0];
  if (!r) throw new Error("No successful Live log check run yet.");
  console.error(`Run ${r.id}, ${r.event}, ${r.updated_at}`);
  return r.id;
}

function open(blob) {
  const [, k, data] = blob.match(/PRESTIGE-LOGS:([^:]+):([^:]+):END/);
  const pass = crypto.privateDecrypt({ key: fs.readFileSync(KEY), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(k, "base64"));
  const enc = Buffer.from(data, "base64");
  if (enc.subarray(0, 8).toString() !== "Salted__") throw new Error("Not an OpenSSL salted file");
  // openssl enc -aes-256-cbc -pbkdf2 -iter 100000: PBKDF2-SHA256 gives the key and the IV.
  const kiv = crypto.pbkdf2Sync(pass, enc.subarray(8, 16), 100000, 48, "sha256");
  const d = crypto.createDecipheriv("aes-256-cbc", kiv.subarray(0, 32), kiv.subarray(32));
  const plain = Buffer.concat([d.update(enc.subarray(16)), d.final()]);
  return (plain[0] === 0x1f && plain[1] === 0x8b ? zlib.gunzipSync(plain) : plain).toString("utf8");
}

let blob;
if (arg === "-") blob = findBlob(fs.readFileSync(0, "utf8"));
else blob = await blobFromRun(arg ?? (await newestRun()));
if (!blob) { console.error("No locked summary found on the run page. Paste it instead: pbpaste | node deploy/read-logs.mjs -"); process.exit(1); }
console.log(open(blob));
