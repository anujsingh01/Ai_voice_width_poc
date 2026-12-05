// Runs test/voice.html in headless Chrome and prints the result, so the voice
// test doesn't depend on a browser window: a hidden or background tab slows
// its timers and makes scenarios fail that pass in a real visit.
//   npm run voice                       all scenarios
//   npm run voice -- interrupt,phoneEcho only these
// CHROME points at Chrome when it isn't in the usual macOS place.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [only = "", base = "http://localhost:3030"] = process.argv.slice(2);
// The test page comes from the chat server: say so at once if it isn't running.
try { await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(3000) }); } catch { console.error(`The chat server isn't answering at ${base}; start it with npm start.`); process.exit(1); }
const bin = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "voice-test-"));
// Port 0: Chrome picks a free port and writes it into its own profile, so this
// never attaches to another app that uses a fixed debugging port.
const chrome = spawn(bin, ["--headless=new", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--autoplay-policy=no-user-gesture-required", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = (code) => {
  chrome.once("exit", () => { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); process.exit(code); });
  chrome.kill();
};

let ws;
for (let i = 0; i < 40 && !ws; i++) {
  await sleep(250);
  try {
    const port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0].trim();
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
    if (page) ws = new WebSocket(page.webSocketDebuggerUrl);
  } catch {}
}
if (!ws) { console.error(`Chrome didn't start (${bin}); set CHROME to its path.`); done(1); }
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const waiting = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); waiting.delete(m.id); });
const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const read = async (expr) => (await Promise.race([send("Runtime.evaluate", { expression: expr, returnByValue: true }), sleep(10000).then(() => ({ result: {} }))]))?.result?.value;

await send("Page.navigate", { url: `${base}/test/voice.html${only ? `?only=${only}` : ""}` });
const started = Date.now();
let text = "";
while (Date.now() - started < 15 * 60000) {
  await sleep(3000);
  text = (await read("document.body.innerText")) ?? "";
  if (/\d+ of \d+ passed/.test(text)) break;
}
const rows = (await read(`[...document.querySelectorAll("tr")].slice(1).map((t) => t.innerText.replace(/\\s+/g, " "))`)) ?? [];
const result = text.match(/(\d+) of (\d+) passed/);
console.log(result ? result[0] : "Didn't finish in 15 minutes", `(${Math.round((Date.now() - started) / 1000)} s)`);
for (const r of rows) if (!r.startsWith("PASS")) console.log(" ", r.slice(0, 500));
done(result && result[1] === result[2] ? 0 : 1);
