// The model exam: every training question we have, asked of whichever model
// the server is running on (Claude, or a local model with MODE=local), and
// compared question by question with Claude's results (test/baseline/claude.json).
// A new model is ready when it passes at least as many questions as Claude,
// and the ones it fails that Claude passed have been read and fixed.
// See LOCAL-LLM.md.
//
//   node test/model-exam.mjs                         all sets, http://localhost:3030
//   node test/model-exam.mjs --sets price-ai,language-ai
//   node test/model-exam.mjs --first 5               the first 5 questions of each set (a quick look)
//   node test/model-exam.mjs --base http://host:port
//   node test/model-exam.mjs --save-baseline         this run becomes the new baseline
//   node test/model-exam.mjs --baseline-from-results build the baseline from the
//                                                    newest saved answers in data/quality
//                                                    (no questions asked)
//
// Each set is run by test/quality.mjs, the same checks as in training. The
// scoreboard goes to data/quality/model-exam-<model>-<time>.json.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// Every set of questions with real answers to check, in the order they were made.
export const SETS = ["questions", "hundred", "website", "website2", "language-ai", "price-ai", "demo", "testers", "tester-cases", "shopper-cases"];

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const has = (name) => args.includes(`--${name}`);
const base = opt("base") ?? "http://localhost:3030";
const sets = (opt("sets")?.split(",") ?? SETS).filter((s) => SETS.includes(s));
const first = Number(opt("first")) || 0;
const BASELINE = path.join(root, "test", "baseline", "claude.json");
const questionsOf = (set) => JSON.parse(fs.readFileSync(path.join(root, "test", `${set}.json`), "utf8"));

function save(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 1) + "\n");
}

// The newest saved result of every question, from the training runs in data/quality.
function fromResults() {
  const dir = path.join(root, "data", "quality");
  const latest = {};
  for (const f of fs.readdirSync(dir).filter((f) => /^\d{4}-.*\.json$/.test(f)).sort()) {
    let rows;
    try { rows = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { continue; }
    for (const r of rows) if (r?.id) latest[r.id] = { ok: !r.flags?.length, flags: r.flags ?? [], from: f.slice(0, 10) };
  }
  const results = {};
  for (const set of SETS) for (const q of questionsOf(set)) if (latest[q.id]) results[q.id] = { set, ...latest[q.id] };
  return results;
}

// One set through quality.mjs; "ok   id ..." or "CHECK  id ... flags" per question.
function runSet(set) {
  const ids = first ? questionsOf(set).slice(0, first).map((q) => q.id).join(",") : undefined;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, "test", "quality.mjs"), base, ...(ids ? [ids] : [])], { cwd: root, env: { ...process.env, QUESTIONS: path.join("test", `${set}.json`) } });
    const out = {};
    let buf = "";
    child.stdout.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        const m = /^(ok   |CHECK)  (\S+)\s+(\S+)\s*(.*)$/.exec(line);
        if (!m) continue;
        out[m[2]] = { set, ok: m[1] === "ok   ", flags: m[4] ? m[4].split(" | ") : [], times: m[3] };
        console.log(`  ${m[1]} ${set.padEnd(12)} ${m[2].padEnd(20)} ${m[3]}  ${m[4]}`);
      }
    });
    child.stderr.on("data", (c) => process.stderr.write(c));
    child.on("close", () => resolve(out));
  });
}

function score(results, only) {
  const rows = {};
  for (const [id, r] of Object.entries(results)) {
    if (only && !only.has(id)) continue;
    rows[r.set] ??= { passed: 0, total: 0 };
    rows[r.set].total++;
    if (r.ok) rows[r.set].passed++;
  }
  return rows;
}

if (has("baseline-from-results")) {
  const results = fromResults();
  const dates = [...new Set(Object.values(results).map((r) => r.from))].sort();
  save(BASELINE, { engine: "claude (demo: Claude app, Sonnet)", made: new Date().toISOString(), answersFrom: `${dates[0]} to ${dates.at(-1)}`, results });
  console.log(`Baseline: ${Object.keys(results).length} questions, answers from ${dates[0]} to ${dates.at(-1)} -> ${path.relative(root, BASELINE)}`);
  for (const [set, s] of Object.entries(score(results))) console.log(`  ${set.padEnd(12)} ${s.passed}/${s.total}`);
  process.exit(0);
}

const health = await fetch(`${base}/api/health`).then((r) => r.json()).catch(() => null);
if (!health?.ok) { console.error(`No assistant answering at ${base}. Start the server first.`); process.exit(2); }
const engine = `${health.mode}:${health.model}`;
console.log(`Model exam on ${engine} (${base}), sets: ${sets.join(", ")}${first ? `, first ${first} of each` : ""}\n`);

const results = {};
for (const set of sets) Object.assign(results, await runSet(set));

const run = { engine, made: new Date().toISOString(), results };
const file = path.join(root, "data", "quality", `model-exam-${engine.replace(/[^\w.-]+/g, "_")}-${run.made.replace(/[:.]/g, "-")}.json`);
save(file, run);

// The scoreboard: this model against Claude, on the same questions.
const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, "utf8")) : null;
const asked = new Set(Object.keys(results));
const now = score(results), was = baseline ? score(baseline.results, asked) : {};
console.log(`\n${"set".padEnd(12)} ${"this model".padStart(11)} ${"Claude".padStart(8)}`);
let nowP = 0, wasP = 0, total = 0;
for (const set of sets) {
  const n = now[set] ?? { passed: 0, total: 0 }, w = was[set];
  nowP += n.passed; wasP += w?.passed ?? 0; total += n.total;
  console.log(`${set.padEnd(12)} ${`${n.passed}/${n.total}`.padStart(11)} ${(w ? `${w.passed}/${w.total}` : "-").padStart(8)}`);
}
console.log(`${"all".padEnd(12)} ${`${nowP}/${total}`.padStart(11)} ${(baseline ? `${wasP}/${total}` : "-").padStart(8)}`);
if (baseline) {
  const worse = [...asked].filter((id) => baseline.results[id]?.ok && !results[id].ok);
  const better = [...asked].filter((id) => baseline.results[id] && !baseline.results[id].ok && results[id].ok);
  if (worse.length) console.log(`\nClaude passed, this model didn't (${worse.length}) - read these first:\n${worse.map((id) => `  ${id}: ${results[id].flags.join(" | ")}`).join("\n")}`);
  if (better.length) console.log(`\nThis model passed where Claude didn't (${better.length}): ${better.join(", ")}`);
}
console.log(`\nScoreboard: ${path.relative(root, file)} (answers in data/quality, one file per set)`);
if (has("save-baseline")) { save(BASELINE, { ...run, answersFrom: run.made.slice(0, 10) }); console.log(`Saved as the baseline: ${path.relative(root, BASELINE)}`); }
// The gate: fewer passes than Claude on the same questions is not ready.
process.exit(baseline && nowP < wasP ? 1 : 0);
