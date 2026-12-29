// Local mode (MODE=local): answers from a model running on our own machine
// instead of Claude, through the OpenAI-style chat API that every local
// model server speaks: Ollama, llama.cpp (llama-server), vLLM, LM Studio.
//
// Nothing the assistant has learned lives in the model. The rules (SYSTEM,
// VOICE_NOTE, REMINDER, the planner prompt), the store tools, the search, the
// language and price handling, and the tests are all in this repository and
// are given to whichever model answers. This file only translates our
// messages and tools into that API. See LOCAL-LLM.md.
//
//   LOCAL_LLM_URL         default http://127.0.0.1:11434/v1 (Ollama)
//   LOCAL_LLM_MODEL       the answering model, e.g. qwen3.5:9b
//   LOCAL_LLM_FAST_MODEL  planning step and answer check (default: the same)
//   LOCAL_LLM_KEY         only if the model server asks for one (sent as a
//                         Bearer token and as "api-key", so hosted servers such
//                         as Azure OpenAI, Groq, Together or OpenRouter work too)
//   LOCAL_LLM_TIMEOUT_MS  give up on a silent model after this long (default 60000)

export const localUrl = () => (process.env.LOCAL_LLM_URL || "http://127.0.0.1:11434/v1").replace(/\/+$/, "");
export const localModel = () => process.env.LOCAL_LLM_MODEL || "qwen3.5:9b";
export const localFastModel = () => process.env.LOCAL_LLM_FAST_MODEL || localModel();

const headers = () => {
  const key = process.env.LOCAL_LLM_KEY;
  return { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}`, "api-key": key } : {}) };
};

// Model servers differ in which optional settings they accept. Ollama wants
// think:false; OpenAI-style hosts refuse unknown fields, some newer models want
// max_completion_tokens or no temperature. A refused setting is dropped and
// remembered for this server, so no code change is needed for a new host.
const adjust = new Map(); // url -> Set of adjustments that server needed
const TWEAKS = [
  ["no-think", /think|reasoning_effort|reasoning|unrecognized|unknown|extra (field|input)|not permitted|additional properties/i, (b) => { delete b.think; delete b.reasoning_effort; }],
  ["no-stream-options", /stream_options/i, (b) => { delete b.stream_options; }],
  ["max-completion", /max_tokens/i, (b) => { b.max_completion_tokens = b.max_tokens; delete b.max_tokens; }],
  ["no-temperature", /temperature/i, (b) => { delete b.temperature; }],
];

const textOf = (content) =>
  typeof content === "string" ? content : (content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n\n");

// Our messages are in Claude's shape (content blocks, tool_use, tool_result);
// the OpenAI shape puts tool calls on the assistant message and each tool
// result in its own "tool" message.
export function toOpenAI(system, messages) {
  const out = system ? [{ role: "system", content: system }] : [];
  for (const m of messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content }); continue; }
    if (m.role === "assistant") {
      const calls = m.content.filter((b) => b.type === "tool_use");
      out.push({
        role: "assistant",
        content: textOf(m.content) || (calls.length ? null : ""),
        ...(calls.length ? { tool_calls: calls.map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } })) } : {}),
      });
      continue;
    }
    const results = m.content.filter((b) => b.type === "tool_result");
    for (const r of results) out.push({ role: "tool", tool_call_id: r.tool_use_id, content: typeof r.content === "string" ? r.content : textOf(r.content) });
    const text = textOf(m.content);
    if (text || !results.length) out.push({ role: "user", content: text });
  }
  return out;
}

export const toOpenAITools = (tools) =>
  tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }));

// One model call. Streams text to onText as it's written; returns the whole
// text, any tool calls (in Claude's tool_use shape, so the tool loop in
// server.js stays the same), the token counts and why it stopped.
export async function localChat({ model, system, messages, tools, maxTokens = 2048, signal, onText }) {
  const timeout = AbortSignal.timeout(Number(process.env.LOCAL_LLM_TIMEOUT_MS) || 60000);
  const url = localUrl();
  const done = adjust.get(url) ?? new Set();
  const body = () => {
    const b = {
      model,
      messages: toOpenAI(system, messages),
      ...(tools?.length ? { tools: toOpenAITools(tools) } : {}),
      max_tokens: maxTokens,
      temperature: 0.3,
      stream: true,
      stream_options: { include_usage: true },
      // Thinking models (Qwen 3, DeepSeek R1) would think before every word;
      // like Claude here, they answer straight away.
      reasoning_effort: "none",
      think: false,
    };
    for (const [name, , fix] of TWEAKS) if (done.has(name)) fix(b);
    return b;
  };
  let res;
  for (let tries = 0; ; tries++) {
    res = await fetch(`${url}/chat/completions`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body()),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (res.ok) break;
    const err = await res.text();
    const tweak = res.status === 400 && tries < TWEAKS.length && TWEAKS.find(([name, when]) => !done.has(name) && when.test(err));
    if (!tweak) throw new Error(`local model ${res.status}: ${err.slice(0, 300)}`);
    done.add(tweak[0]);
    adjust.set(url, done);
  }

  let text = "", raw = "", buf = "", finish = null, usage = null;
  const calls = [];
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let ev;
      try { ev = JSON.parse(data); } catch { continue; }
      if (ev.usage) usage = ev.usage;
      const choice = ev.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) finish = choice.finish_reason;
      for (const tc of choice.delta?.tool_calls ?? []) {
        const i = tc.index ?? calls.length;
        calls[i] ??= { id: tc.id || `call_${i}_${Date.now()}`, name: "", args: "" };
        if (tc.id) calls[i].id = tc.id;
        if (tc.function?.name) calls[i].name += tc.function.name;
        if (tc.function?.arguments) calls[i].args += tc.function.arguments;
      }
      const delta = choice.delta?.content;
      if (!delta) continue;
      // A model that thinks anyway writes <think>...</think> first: never
      // shown. A tag still arriving ("<thi") is held back until it's whole.
      raw += delta;
      const shown = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").replace(/<\/?[a-z]*$/, "");
      if (shown.length > text.length) {
        const add = shown.slice(text.length);
        text = shown;
        onText?.(add);
      }
    }
  }
  // A held-back "<" that wasn't a tag after all.
  const rest = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").slice(text.length);
  if (rest) { text += rest; onText?.(rest); }
  const toolUses = calls.filter((c) => c?.name).map((c) => {
    let input = {};
    try { input = c.args ? JSON.parse(c.args) : {}; } catch {}
    return { type: "tool_use", id: c.id, name: c.name, input };
  });
  return {
    text,
    toolUses,
    stop: toolUses.length ? "tool_use" : finish === "length" ? "max_tokens" : "end_turn",
    usage: { input_tokens: usage?.prompt_tokens ?? 0, output_tokens: usage?.completion_tokens ?? 0 },
  };
}

// Is the model server up, and does it have the model? For /api/health and the
// admin page. Some hosts don't list their models; then one short reply decides.
export async function localCheck() {
  let ids = [];
  try {
    const r = await fetch(`${localUrl()}/models`, { signal: AbortSignal.timeout(5000), headers: headers() });
    if (r.ok) ids = ((await r.json()).data ?? []).map((m) => m.id);
  } catch {}
  // Ollama lists "prestige-local:latest" for "prestige-local".
  if (ids.some((id) => id === localModel() || id === `${localModel()}:latest`)) return ids;
  try {
    await localChat({ model: localModel(), messages: [{ role: "user", content: "Say OK." }], maxTokens: 5 });
    return ids.length ? ids : [localModel()];
  } catch (e) {
    throw new Error(`model ${localModel()} doesn't answer at ${localUrl()} (${e.message.slice(0, 160)})${ids.length ? `; the server has: ${ids.slice(0, 8).join(", ")}` : ""}`);
  }
}
