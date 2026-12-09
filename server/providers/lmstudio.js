/* ════════════════════════════════════════
   LM STUDIO PROVIDER -- local models, no API key.
   Talks to LM Studio's built-in OpenAI-compatible server
   (Developer tab → Start Server, or `lms server start`), default
   http://localhost:1234/v1. Runs entirely on this machine's GPU.
   Unified interface: chat({ model, systemPrompt, messages, baseUrl })
   -> { text } or { error }
════════════════════════════════════════ */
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

export async function chat({ model, systemPrompt, messages, baseUrl }) {
  const base = baseUrl || DEFAULT_BASE;
  let useModel = model;
  if (!useModel) {
    try { useModel = (await listModels({ baseUrl: base }))[0]; }
    catch { return { error: NOT_RUNNING(base) }; }
    if (!useModel) return { error: "LM Studio is running but no chat model is loaded. Load one in LM Studio, then try again." };
  }
  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: useModel,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        temperature: 0.4,
        stream: false,
      }),
    });
  } catch {
    return { error: NOT_RUNNING(base) };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error?.message || data.error || `LM Studio request failed (${res.status}).`;
    if (/context|n_ctx|too long|exceed/i.test(String(msg))) {
      return { error: `The model's context window is too small for TIVI. In LM Studio, reload "${useModel}" with a context length of at least 16384 tokens.` };
    }
    return { error: String(msg) };
  }
  const choice = data.choices?.[0] || {};
  const text = stripThinking(choice.message?.content);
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
