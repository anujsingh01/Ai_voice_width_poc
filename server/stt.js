// Speech to text with Whisper (whisper.cpp's whisper-server), free and on
// this machine. Chrome's own recognizer still runs in the widget, because it
// hears words as they're spoken: that's what tells when the customer has
// finished and lets them interrupt. When their turn ends, the widget sends the
// recorded audio here, and Whisper's text replaces Chrome's guess. Whisper
// detects the language by itself (Hindi, Hinglish, English, Malayalam,
// Tamil...) and is primed with the store's own words so product names come out right.
//
// On when the model file is there and whisper-server is installed:
//   brew install whisper-cpp
//   models/ggml-large-v3-turbo-q5_0.bin  (huggingface.co/ggerganov/whisper.cpp)
// WHISPER_MODEL / WHISPER_BIN / WHISPER_PORT change the defaults;
// WHISPER_URL uses a Whisper server that is already running elsewhere;
// WHISPER=off turns it off.

import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";

// Words Whisper should expect, so "Svachh" isn't written "swatch".
// Only product words: an example sentence in one language (Hinglish) made
// Whisper write every language in English letters, so Tamil lost its script.
const PROMPT = "Prestige, TTK Prestige, pressure cooker, Svachh, Nakshatra, Popular Plus, Deluxe Alpha, kadai, tawa, dosa tawa, mixer grinder, induction cooktop, gas stove, chimney, OTG, air fryer, litre, rupees.";

export function startWhisper(root) {
  if (process.env.WHISPER === "off") return null;
  if (process.env.WHISPER_URL) return { url: process.env.WHISPER_URL.replace(/\/$/, ""), ready: true, child: null };
  const model = path.resolve(root, process.env.WHISPER_MODEL ?? "models/ggml-large-v3-turbo-q5_0.bin");
  const bin = process.env.WHISPER_BIN ?? "whisper-server";
  if (!fs.existsSync(model)) return null;
  try { execFileSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" }); } catch { return null; }
  const port = Number(process.env.WHISPER_PORT ?? 8178);
  // Whisper always works on a 30-second window; a 15-second one (768) halves
  // the time (3.5 s -> 1.7 s on an M4) with the same words. The widget sends
  // longer turns to Chrome's recognizer instead.
  const window = String(Number(process.env.WHISPER_AUDIO_CTX ?? 768));
  const stt = { url: `http://127.0.0.1:${port}`, ready: false, child: null };
  stt.child = spawn(bin, ["-m", model, "-l", "auto", "--host", "127.0.0.1", "--port", String(port), "-nt", "-sns", "-t", "6", "-ac", window, "--prompt", PROMPT], { stdio: ["ignore", "ignore", "pipe"] });
  stt.child.stderr.on("data", (c) => { if (!stt.ready && /listening|server is listening|HTTP server/i.test(String(c))) { stt.ready = true; console.log(`Whisper speech-to-text ready on ${stt.url}`); } });
  stt.child.on("exit", (code) => { stt.ready = false; if (code) console.error(`Whisper stopped (exit ${code})`); });
  // Some versions don't announce themselves: ask until it answers.
  const poll = setInterval(async () => {
    if (stt.ready || stt.child.exitCode !== null) return clearInterval(poll);
    try { await fetch(stt.url, { signal: AbortSignal.timeout(1000) }); stt.ready = true; console.log(`Whisper speech-to-text ready on ${stt.url}`); clearInterval(poll); } catch {}
  }, 1000);
  poll.unref();
  return stt;
}

// WAV audio in, { text, language } out. Throws when Whisper doesn't answer in time.
export async function transcribe(stt, wav, signal) {
  const form = new FormData();
  form.append("file", new Blob([wav], { type: "audio/wav" }), "turn.wav");
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");
  const r = await fetch(`${stt.url}/inference`, { method: "POST", body: form, signal });
  if (!r.ok) throw new Error(`Whisper said ${r.status}`);
  const j = await r.json();
  return { text: String(j.text ?? "").replace(/\s+/g, " ").trim(), language: j.language ?? j.detected_language ?? "" };
}
