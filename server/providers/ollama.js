/* ════════════════════════════════════════
   OLLAMA PROVIDER -- local model, no API key.
   Unified interface: chat({ model, systemPrompt, messages, baseUrl })
   -> { text } or { error }
════════════════════════════════════════ */
import { withOllamaAttachments, isNoVisionError } from "../attachments.js";
import { readNDJSON } from "./stream-util.js";

export async function chat({ model, systemPrompt, messages, baseUrl, attachments }) {
  messages = withOllamaAttachments(messages, attachments, { maxChars: 20000 });
  const hasImages = (attachments || []).some(a => a.kind === "image");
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
  if (!res.ok) {
    if (hasImages && isNoVisionError(data.error)) return { error: `"${useModel}" can't read images. Pull a vision model (e.g. "ollama pull qwen2.5vl") or attach a PDF/text file instead.` };
    return { error: data.error || `Ollama request failed (${res.status}).` };
  }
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

/* Streaming chat for TIVI's live reply (Ollama streams NDJSON lines). */
export async function stream({ model, systemPrompt, messages, baseUrl, attachments }, { onText, onReasoning, signal } = {}) {
  messages = withOllamaAttachments(messages, attachments, { maxChars: 20000 });
  const base = baseUrl || "http://localhost:11434";
  const useModel = model || "llama3.2";
  let res;
  try {
    res = await fetch(`${base}/api/chat`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: useModel, messages: [{ role: "system", content: systemPrompt }, ...messages], stream: true, options: { num_ctx: 16384 } }),
    });
  } catch (e) {
    if (signal && signal.aborted) return { aborted: true, text: "" };
    return { error: `Couldn't reach Ollama at ${base}. Is it running? Start it with "ollama serve", then make sure the model is pulled ("ollama pull ${useModel}").` };
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if ((attachments || []).some(a => a.kind === "image") && isNoVisionError(data.error)) return { error: `"${useModel}" can't read images. Pull a vision model (e.g. "ollama pull qwen2.5vl") or attach a PDF/text file instead.` };
    return { error: data.error || `Ollama request failed (${res.status}).` };
  }
  let text = "", err = null;
  try {
    await readNDJSON(res, (chunk) => {
      if (chunk.error) { err = chunk.error; return false; }
      const thinking = chunk.message?.thinking;
      if (thinking && onReasoning) onReasoning(thinking);
      const d = chunk.message?.content;
      if (d) { text += d; onText && onText(d); }
      if (chunk.done) return false;
    });
  } catch {
    if (signal && signal.aborted) return { aborted: true, text };
    return { error: "The connection to Ollama dropped mid-reply. Try again." };
  }
  if (err) return { error: String(err) };
  return { text };
}
