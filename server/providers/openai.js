/* ════════════════════════════════════════
   OPENAI (CHATGPT) PROVIDER -- your own API key.
   Unified interface: chat({ model, systemPrompt, messages, apiKey })
   -> { text } or { error }
════════════════════════════════════════ */
import { withOpenAIAttachments } from "../attachments.js";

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
