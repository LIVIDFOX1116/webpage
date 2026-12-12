/* ════════════════════════════════════════
   ANTHROPIC (CLAUDE) PROVIDER -- the user's own API key, official SDK.
   Unified interface: chat({ model, systemPrompt, systemParts, messages, apiKey })
   -> { text } or { error }

   - Default model: claude-opus-5-5 (the user can pick another in Settings).
   - TIVI's stable prompt (identity files + rules) is sent as a cached
     system block; the live data/memory block follows it uncached, so
     repeat messages only pay full price for the small live part.
   - Server-side refusal fallbacks ("default") are on, so a rare policy
     decline is retried on a fallback model inside the same call.
════════════════════════════════════════ */
import Anthropic from "@anthropic-ai/sdk";
import { attachmentsAsText } from "../attachments.js";

export const DEFAULT_MODEL = "claude-opus-5-5";

function friendlyError(e) {
  if (e instanceof Anthropic.AuthenticationError) return "Your Claude API key was rejected. Re-link it in Settings → AI.";
  if (e instanceof Anthropic.PermissionDeniedError) return "This API key doesn't have access to that model. Pick another model in Settings → AI.";
  if (e instanceof Anthropic.NotFoundError) return "That Claude model wasn't found. Check the model name in Settings → AI.";
  if (e instanceof Anthropic.RateLimitError) return "Claude is rate-limiting this key right now. Try again in a minute.";
  if (e instanceof Anthropic.BadRequestError) return `Claude rejected the request: ${e.message}`;
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach the Claude API. Check your internet connection.";
  if (e instanceof Anthropic.APIError) return `Claude API error (${e.status}). Try again shortly.`;
  return "Something went wrong talking to Claude.";
}

/* Turn the current message + its attachments into Claude content blocks:
   PDFs as base64 document blocks, images as base64 image blocks (both
   before the text, as the API recommends), text files inlined. */
function withAttachments(messages, attachments) {
  if (!attachments || !attachments.length) return messages;
  const last = messages[messages.length - 1];
  const blocks = [];
  for (const a of attachments) {
    if (a.kind === "pdf") {
      blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: a.data }, title: a.name });
    } else if (a.kind === "image") {
      blocks.push({ type: "image", source: { type: "base64", media_type: a.mediaType, data: a.data } });
    }
  }
  const textFiles = attachmentsAsText(attachments.filter(a => a.kind === "text"));
  const names = attachments.map(a => a.name).join(", ");
  blocks.push({ type: "text", text: `${textFiles ? textFiles + "\n\n" : ""}[Attached: ${names}]\n\n${last.content}` });
  return [...messages.slice(0, -1), { role: "user", content: blocks }];
}

export async function chat({ model, systemPrompt, systemParts, messages, apiKey, attachments }) {
  if (!apiKey) return { error: "TIVI isn't linked to Claude yet. Add your Anthropic API key in Settings → AI." };
  const client = new Anthropic({ apiKey });

  const system = systemParts
    ? [
        { type: "text", text: systemParts.stable, cache_control: { type: "ephemeral" } },
        { type: "text", text: systemParts.live },
      ]
    : systemPrompt;

  try {
    const stream = client.beta.messages.stream({
      model: model || DEFAULT_MODEL,
      max_tokens: 16000,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      messages: withAttachments(messages, attachments),
    });
    const response = await stream.finalMessage();

    if (response.stop_reason === "refusal") {
      return { error: "Claude declined to answer that one. Try rephrasing your request." };
    }
    const text = response.content.filter(b => b.type === "text").map(b => b.text).join("");
    if (!text.trim()) return { error: "Claude returned an empty reply. Try again." };
    return { text };
  } catch (e) {
    return { error: friendlyError(e) };
  }
}

/* Streaming chat for TIVI's live reply. Adaptive thinking with summarized
   display, so the "TIVI's thinking" disclosure has readable content:
   thinking deltas → onReasoning, text deltas → onText. */
export async function stream({ model, systemParts, systemPrompt, messages, apiKey, attachments }, { onText, onReasoning, signal } = {}) {
  if (!apiKey) return { error: "TIVI isn't linked to Claude yet. Add your Anthropic API key in Settings → AI." };
  const client = new Anthropic({ apiKey });
  const system = systemParts
    ? [
        { type: "text", text: systemParts.stable, cache_control: { type: "ephemeral" } },
        { type: "text", text: systemParts.live },
      ]
    : systemPrompt;
  let text = "";
  try {
    const s = client.beta.messages.stream({
      model: model || DEFAULT_MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      messages: withAttachments(messages, attachments),
    }, { signal });
    for await (const event of s) {
      if (event.type !== "content_block_delta") continue;
      if (event.delta.type === "text_delta") { text += event.delta.text; onText && onText(event.delta.text); }
      else if (event.delta.type === "thinking_delta" && onReasoning) onReasoning(event.delta.thinking);
    }
    const response = await s.finalMessage();
    if (response.stop_reason === "refusal") return { error: "Claude declined to answer that one. Try rephrasing your request." };
    if (!text.trim()) return { error: "Claude returned an empty reply. Try again." };
    return { text };
  } catch (e) {
    if (signal && signal.aborted) return { aborted: true, text };
    return { error: friendlyError(e) };
  }
}

export async function testConnection({ apiKey, model }) {
  if (!apiKey) return { ok: false, error: "No Claude API key linked yet." };
  try {
    const client = new Anthropic({ apiKey });
    await client.models.retrieve(model || DEFAULT_MODEL);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: friendlyError(e) };
  }
}
