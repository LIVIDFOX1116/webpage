/* ════════════════════════════════════════
   OLLAMA PROVIDER -- local model, no API key.
   Unified interface: chat({ model, systemPrompt, messages, baseUrl })
   -> { text } or { error }
════════════════════════════════════════ */
export async function chat({ model, systemPrompt, messages, baseUrl }) {
  const base = baseUrl || "http://localhost:11434";
  const useModel = model || "llama3.2";
  let res;
  try {
    res = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: useModel,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        stream: false,
        // TIVI's identity files + data snapshot exceed Ollama's small default
        // context window, which would silently cut off the start of the prompt.
        options: { num_ctx: 16384 },
      }),
    });
  } catch (e) {
    return { error: `Couldn't reach Ollama at ${base}. Is it running? Start it with "ollama serve", then make sure the model is pulled ("ollama pull ${useModel}").` };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { error: data.error || `Ollama request failed (${res.status}).` };
  return { text: data.message?.content || "" };
}

export async function testConnection({ baseUrl, model }) {
  const base = baseUrl || "http://localhost:11434";
  try {
    const res = await fetch(`${base}/api/tags`);
    if (!res.ok) return { ok: false, error: `Ollama responded with status ${res.status}.` };
    const data = await res.json().catch(() => ({}));
    const names = (data.models || []).map(m => m.name);
    const useModel = model || "llama3.2";
    const hasModel = names.some(n => n === useModel || n.startsWith(`${useModel}:`));
    if (!hasModel) {
      return { ok: false, error: `Ollama is running, but "${useModel}" isn't pulled yet. Run: ollama pull ${useModel}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Couldn't reach Ollama at ${base}. Is it running? Start it with "ollama serve".` };
  }
}
