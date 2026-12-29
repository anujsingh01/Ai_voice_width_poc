// Is this model server ready for the chat? Five quick checks, in order:
//   1. the server answers and has the model;
//   2. a short reply, and how long it takes;
//   3. tool calling (the store search), which every answer needs;
//   4. a prompt as long as a real answer's (rules + search results);
//   5. no <think> or links leaking into a voice-style reply.
// Then run the full exam: npm run model-exam (LOCAL-LLM.md).
//
//   npm run llm-check                                   (Ollama on this machine, LOCAL_LLM_MODEL or qwen3.5:9b)
//   LOCAL_LLM_URL=http://10.0.0.5:11434/v1 LOCAL_LLM_MODEL=prestige-local npm run llm-check
//   LOCAL_LLM_URL=https://host/v1 LOCAL_LLM_KEY=... LOCAL_LLM_MODEL=... npm run llm-check   (a hosted server)
//
// It talks only to the model server named here; it never uses the Claude or
// ElevenLabs keys.
import { localChat, localCheck, localUrl, localModel } from "../../server/local-llm.js";

process.env.LOCAL_LLM_TIMEOUT_MS ||= "400000";
const model = localModel();
let failed = 0;
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const note = await fn();
    console.log(`ok     ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)${note ? ` — ${note}` : ""}`);
  } catch (e) {
    failed++;
    console.log(`FAIL   ${name} (${((Date.now() - t) / 1000).toFixed(1)} s) — ${e.message.slice(0, 300)}`);
    if (/memory/i.test(e.message)) console.log("       Out of GPU memory: unload other models (ollama ps, ollama stop <name>), lower num_ctx in deploy/local-llm/Modelfile, or use a bigger GPU.");
  }
};

console.log(`Model server: ${localUrl()}\nModel:        ${model}\n`);

await step("1. server is up and has the model", async () => {
  const ids = await localCheck();
  return `${ids.length} model(s) there`;
});

await step("2. short reply", async () => {
  const r = await localChat({ model, messages: [{ role: "user", content: "Reply with the single word: ready" }], maxTokens: 20 });
  if (!/ready/i.test(r.text)) throw new Error(`said "${r.text.slice(0, 80)}"`);
  return `"${r.text.trim().slice(0, 40)}"`;
});

const SEARCH = {
  name: "search_products",
  description: "Search the Prestige store catalogue. Use it for any product question.",
  input_schema: { type: "object", properties: { query: { type: "string", description: "what to search for" } }, required: ["query"] },
};
await step("3. calls the store search tool", async () => {
  const r = await localChat({
    model,
    system: "You are a shop assistant. Always search the catalogue before naming a product.",
    messages: [{ role: "user", content: "Which 5 litre pressure cooker works on induction?" }],
    tools: [SEARCH],
    maxTokens: 300,
  });
  const call = r.toolUses.find((t) => t.name === "search_products");
  if (!call) throw new Error("no tool call: this model can't use the store search, pick another model");
  return `searched "${call.input.query ?? ""}"`;
});

await step("4. reads a full-size prompt (about 9,000 tokens)", async () => {
  // Real answers carry about 8,200 tokens of rules and search results. A model
  // server with a small context window refuses or forgets the start of it.
  const filler = Array.from({ length: 450 }, (_, i) => `Product ${i}: Prestige item number ${i}, steel body, price ${1000 + i} rupees, in stock.`).join("\n");
  const r = await localChat({
    model,
    system: `The secret word is MANGO. Remember it.\n\nCatalogue:\n${filler}`,
    messages: [{ role: "user", content: "What is the secret word? One word only." }],
    maxTokens: 20,
  });
  if (!/mango/i.test(r.text)) throw new Error(`lost the start of the prompt (said "${r.text.slice(0, 60)}"). Give it a bigger context window: deploy/local-llm/Modelfile num_ctx`);
  return `${r.usage.input_tokens || "?"} tokens read`;
});

await step("5. clean voice-style reply", async () => {
  const r = await localChat({
    model,
    system: "You speak on the phone for a kitchen store. Plain spoken sentences only: no links, no markdown, no lists.",
    messages: [{ role: "user", content: "Tell me about a good non-stick tawa in two sentences." }],
    maxTokens: 200,
  });
  if (/<\/?think>/.test(r.text)) throw new Error("thinking text leaked");
  if (!r.text.trim()) throw new Error("empty reply");
  const links = /https?:\/\/|\]\(/.test(r.text);
  return links ? "wrote a link (the server strips it in voice, but note it)" : "no links";
});

console.log(failed
  ? `\n${failed} check(s) failed. Fix those first (LOCAL-LLM.md).`
  : `\nAll 5 checks passed. Next: start the server with MODE=local and run the full exam: npm run model-exam`);
process.exit(failed ? 1 : 0);
