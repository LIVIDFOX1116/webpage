/* ════════════════════════════════════════
   OPENAI (CHATGPT) PROVIDER -- your own API key.
   Unified interface: chat({ model, systemPrompt, messages, apiKey })
   -> { text } or { error }
════════════════════════════════════════ */
import { withOpenAIAttachments } from "../attachments.js";
import { readSSE } from "./stream-util.js";

export async function chat({ model, systemPrompt, messages, apiKey, attachments }) {
  messages = withOpenAIAttachments(messages, attachments);
  if (!apiKey) return { error: "No OPENAI_API_KEY set. Add one to your .env (copy .env.example) and restart the server." };
  let res;
  try {
    res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || "gpt-4o-mini",
        messages: [{ role: "system", content: systemPrompt }, ...messages],
      }),
    });
  } catch (e) {
    return { error: "Couldn't reach the OpenAI API. Check your internet connection." };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { error: data.error?.message || `OpenAI request failed (${res.status}).` };
  return { text: data.choices?.[0]?.message?.content || "" };
}

export async function testConnection({ apiKey, model }) {
  if (!apiKey) return { ok: false, error: "No OPENAI_API_KEY set in your .env." };
  const result = await chat({ model, systemPrompt: "Reply with exactly: ok", messages: [{ role: "user", content: "ping" }], apiKey });
  if (result.error) return { ok: false, error: result.error };
  return { ok: true };
}

/* Streaming chat for TIVI's live reply (content deltas → onText). */
export async function stream({ model, systemPrompt, messages, apiKey, attachments }, { onText, signal } = {}) {
  messages = withOpenAIAttachments(messages, attachments);
  if (!apiKey) return { error: "TIVI isn't linked to ChatGPT yet. Add your OpenAI API key in Settings → AI." };
  let res;
  try {
    res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
      body: JSON.stringify({ model: model || "gpt-4o-mini", messages: [{ role: "system", content: systemPrompt }, ...messages], stream: true }),
    });
  } catch (e) {
    if (signal && signal.aborted) return { aborted: true, text: "" };
    return { error: "Couldn't reach the OpenAI API. Check your internet connection." };
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    return { error: data.error?.message || `OpenAI request failed (${res.status}).` };
  }
  let text = "";
  try {
    await readSSE(res, (chunk) => {
      const d = chunk.choices?.[0]?.delta?.content;
      if (d) { text += d; onText && onText(d); }
    });
  } catch {
    if (signal && signal.aborted) return { aborted: true, text };
    return { error: "The connection to OpenAI dropped mid-reply. Try again." };
  }
  return { text };
}
