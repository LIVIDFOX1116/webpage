/* ════════════════════════════════════════
   LM STUDIO PROVIDER -- local models, no API key.
   Talks to LM Studio's built-in OpenAI-compatible server
   (Developer tab → Start Server, or `lms server start`), default
   http://localhost:1234/v1. Runs entirely on this machine's GPU.
   Unified interface: chat({ model, systemPrompt, messages, baseUrl })
   -> { text } or { error }
════════════════════════════════════════ */
import { withOpenAIAttachments, isNoVisionError } from "../attachments.js";
import { readSSE } from "./stream-util.js";
import { turnSchema, jsonProtocolNote, createJsonTurnAdapter } from "./json-turn.js";

// Structured output (json_schema) is on by default; LMSTUDIO_STRUCTURED=0 turns it off.
const STRUCTURED = process.env.LMSTUDIO_STRUCTURED !== "0";

const DEFAULT_BASE = "http://localhost:1234/v1";

const NOT_RUNNING = (base) =>
  `Couldn't reach LM Studio at ${base}. Open LM Studio → Developer tab → Start Server (or run "lms server start"), and make sure a model is loaded.`;

/** Chat-capable models LM Studio can serve (embedding models filtered out). */
export async function listModels({ baseUrl }) {
  const base = baseUrl || DEFAULT_BASE;
  const res = await fetch(`${base}/models`);
  if (!res.ok) throw new Error(`LM Studio responded with status ${res.status}.`);
  const data = await res.json();
  return (data.data || []).map(m => m.id).filter(id => !/embed/i.test(id));
}

/* Reasoning models (Qwen "thinking" distills, etc.) may put their
   chain of thought in <think> tags; TIVI's chat only shows the answer. */
function stripThinking(text) {
  return (text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/^[\s\S]*?<\/think>/i, "").trim();
}

// Local models usually run with a ~16k context and TIVI's prompt uses ~7k
// tokens, so cap inlined document text at roughly 5k tokens.
const DOC_CHAR_BUDGET = 20000;

// Cap the reply so a model that keeps "thinking" can't eat the whole context.
const MAX_TOKENS = Number(process.env.LMSTUDIO_MAX_TOKENS) || 3000;
const RETRY_MAX_TOKENS = 2000;

/* One non-streaming request. Only message.content is read: if LM Studio
   splits reasoning into message.reasoning_content, that is ignored. */
async function complete(base, model, messages, maxTokens, extra = {}) {
  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.4,
        max_tokens: maxTokens,
        // LM Studio switches a model's thinking off with reasoning_effort
        // "none" (tested with qwen3.5-9b: 0 reasoning tokens). It ignores
        // chat_template_kwargs; that is kept for servers that honor it.
        reasoning_effort: "none",
        chat_template_kwargs: { enable_thinking: false },
        stream: false,
        ...extra,
      }),
    });
  } catch {
    return { error: "network", network: true };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { error: data.error?.message || data.error || `LM Studio request failed (${res.status}).` };
  const choice = data.choices?.[0] || {};
  return { text: stripThinking(choice.message?.content), finish: choice.finish_reason };
}

/* Qwen's soft switch: "/no_think" at the end of the last user message. */
function withNoThink(messages) {
  const out = messages.slice();
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].role !== "user") continue;
    const m = out[i];
    if (typeof m.content === "string") {
      out[i] = { ...m, content: `${m.content} /no_think` };
    } else if (Array.isArray(m.content)) {
      // Attachments make content an array of parts; add a final text part.
      out[i] = { ...m, content: [...m.content, { type: "text", text: "/no_think" }] };
    }
    break;
  }
  return out;
}

/* Turn an LM Studio error message into advice the user can act on. */
function friendly(msg, { base, useModel, hasImages, network }) {
  if (network) return NOT_RUNNING(base);
  if (hasImages && isNoVisionError(msg)) {
    return `"${useModel}" can't read images. Load a vision model in LM Studio (one with an eye icon, e.g. Gemma or Qwen VL), or attach a PDF/text file instead.`;
  }
  if (/context|n_ctx|too long|exceed/i.test(String(msg))) {
    return `The model's context window is too small for TIVI. In LM Studio, reload "${useModel}" with a context length of at least 16384 tokens.`;
  }
  return String(msg);
}

/* Streaming chat for TIVI's live reply: content deltas go to onText,
   reasoning_content (when LM Studio splits it out) to onReasoning. If the
   stream ends with no answer (a thinking model ran out of room), it falls
   back to one non-streamed retry with thinking switched off. */
export async function stream({ model, systemPrompt, messages, baseUrl, attachments, structured }, { onText, onReasoning, signal } = {}) {
  messages = withOpenAIAttachments(messages, attachments, { maxChars: DOC_CHAR_BUDGET });
  const hasImages = (attachments || []).some(a => a.kind === "image");
  const base = baseUrl || DEFAULT_BASE;
  let useModel = model;
  if (!useModel) {
    try { useModel = (await listModels({ baseUrl: base }))[0]; }
    catch { return { error: NOT_RUNNING(base) }; }
    if (!useModel) return { error: "LM Studio is running but no chat model is loaded. Load one in LM Studio, then try again." };
  }
  // Structured mode: a strict per-turn JSON schema (live ids as enums), and the
  // streamed JSON is turned back into the line protocol before it reaches onText.
  let json = structured && STRUCTURED ? {
    prompt: systemPrompt + jsonProtocolNote(structured),
    format: { type: "json_schema", json_schema: { name: "tivi_turn", strict: true, schema: turnSchema(structured.aliases, { planOnly: !!structured.planOnly }) } },
  } : null;
  const t0 = Date.now();
  const request = () => fetch(`${base}/chat/completions`, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: useModel, messages: [{ role: "system", content: json ? json.prompt : systemPrompt }, ...messages],
      temperature: json ? 0.3 : 0.4, max_tokens: MAX_TOKENS,
      reasoning_effort: "none", chat_template_kwargs: { enable_thinking: false },
      stream: true,
      ...(json ? { response_format: json.format } : {}),
    }),
  });
  let res;
  try {
    res = await request();
    // An older LM Studio (or a model/engine without grammar support) rejects
    // response_format: fall back to the plain line protocol once.
    if (!res.ok && json) {
      const data = await res.clone().json().catch(() => ({}));
      const msg = String(data.error?.message || data.error || "");
      if (/response_format|json_schema|grammar|schema/i.test(msg) || res.status === 400) {
        console.log(`[lmstudio] structured output rejected (${res.status}: ${msg.slice(0, 120)}); using the line protocol`);
        json = null;
        res = await request();
      }
    }
  } catch (e) {
    if (signal && signal.aborted) return { aborted: true, text: "" };
    return { error: NOT_RUNNING(base) };
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    return { error: friendly(data.error?.message || data.error || `LM Studio request failed (${res.status}).`, { base, useModel, hasImages }) };
  }
  const adapter = json && onText ? createJsonTurnAdapter(onText, { ids: Object.keys(structured.aliases?.byAlias || {}) }) : null;
  const out = adapter ? (d) => adapter.push(d) : onText;
  let text = "", finish = null;
  try {
    await readSSE(res, (chunk) => {
      const choice = chunk.choices?.[0];
      if (!choice) return;
      const d = choice.delta || {};
      const reasoning = d.reasoning_content || d.reasoning;
      if (reasoning && onReasoning) onReasoning(reasoning);
      if (d.content) { text += d.content; out && out(d.content); }
      if (choice.finish_reason) finish = choice.finish_reason;
    });
  } catch (e) {
    if (signal && signal.aborted) return { aborted: true, text };
    return { error: "The connection to LM Studio dropped mid-reply. Try again." };
  }
  let retried = false;
  if (!stripThinking(text) && !(signal && signal.aborted)) {
    retried = true;
    const r = await complete(base, useModel, [{ role: "system", content: json ? json.prompt : systemPrompt }, ...withNoThink(messages)], RETRY_MAX_TOKENS, json ? { response_format: json.format } : {});
    if (r.error) return { error: friendly(r.error, { base, useModel, hasImages, network: r.network }) };
    if (!r.text) {
      return { error: finish === "length" || r.finish === "length"
        ? `The model ran out of room before answering (context window full). In LM Studio, reload "${useModel}" with a larger context length (16384 or more).`
        : "LM Studio returned an empty reply. Try again, or pick a different model." };
    }
    text = r.text; out && out(r.text);
  }
  adapter && adapter.end();
  console.log(`[lmstudio] stream model=${useModel} ms=${Date.now() - t0} finish=${finish || "-"} retried=${retried ? "yes" : "no"} structured=${json ? "yes" : "no"}`);
  // Cut off by the length limit: what arrived is kept, but the plan is incomplete
  // (often the context window is too small for TIVI's prompt). Say so and how to fix it.
  if (finish === "length" && !retried) {
    return { text, error: `The reply was cut short (the model ran out of room). In LM Studio, reload "${useModel}" with a context length of 16384 or more, or use a model that doesn't think out loud.` };
  }
  return { text };
}

export async function chat({ model, systemPrompt, messages, baseUrl, attachments }) {
  messages = withOpenAIAttachments(messages, attachments, { maxChars: DOC_CHAR_BUDGET });
  const hasImages = (attachments || []).some(a => a.kind === "image");
  const base = baseUrl || DEFAULT_BASE;
  let useModel = model;
  if (!useModel) {
    try { useModel = (await listModels({ baseUrl: base }))[0]; }
    catch { return { error: NOT_RUNNING(base) }; }
    if (!useModel) return { error: "LM Studio is running but no chat model is loaded. Load one in LM Studio, then try again." };
  }
  const t0 = Date.now();
  let r = await complete(base, useModel, [{ role: "system", content: systemPrompt }, ...messages], MAX_TOKENS);
  let retried = false;
  // Retry once with thinking switched off in the prompt itself if the model
  // ran out of room or produced nothing but thinking.
  if (!r.error && (!r.text || r.finish === "length")) {
    retried = true;
    r = await complete(base, useModel, [{ role: "system", content: systemPrompt }, ...withNoThink(messages)], RETRY_MAX_TOKENS);
  }
  console.log(`[lmstudio] model=${useModel} ms=${Date.now() - t0} finish=${r.finish || "-"} retried=${retried ? "yes" : "no"}`);
  if (r.error) return { error: friendly(r.error, { base, useModel, hasImages, network: r.network }) };
  const choice = { finish_reason: r.finish };
  const text = r.text;
  if (!text) {
    // Reasoning models can spend the whole context window thinking and get
    // cut off before answering (finish_reason "length").
    if (choice.finish_reason === "length") {
      return { error: `The model ran out of room before answering (context window full). In LM Studio, reload "${useModel}" with a larger context length (16384 or more).` };
    }
    return { error: "LM Studio returned an empty reply. Try again, or pick a different model." };
  }
  return { text };
}

export async function testConnection({ baseUrl, model }) {
  const base = baseUrl || DEFAULT_BASE;
  let models;
  try { models = await listModels({ baseUrl: base }); }
  catch { return { ok: false, error: NOT_RUNNING(base) }; }
  if (!models.length) return { ok: false, error: "LM Studio is running but has no chat model available. Load one first." };
  if (model && !models.includes(model)) {
    return { ok: false, error: `LM Studio doesn't have "${model}". Available: ${models.join(", ")}` };
  }
  return { ok: true };
}
