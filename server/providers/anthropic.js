/* ════════════════════════════════════════
   ANTHROPIC (CLAUDE) PROVIDER -- your own API key.
   Unified interface: chat({ model, systemPrompt, messages, apiKey })
   -> { text } or { error }
════════════════════════════════════════ */
export async function chat({ model, systemPrompt, messages, apiKey }) {
  if (!apiKey) return { error: "No ANTHROPIC_API_KEY set. Add one to your .env (copy .env.example) and restart the server." };
  let res;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: model || "claude-sonnet-5",
        max_tokens: 4096, // TIVI day plans carry an actions block; 1024 truncated them
        system: systemPrompt,
        messages,
      }),
    });
  } catch (e) {
    return { error: "Couldn't reach the Anthropic API. Check your internet connection." };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { error: data.error?.message || `Anthropic request failed (${res.status}).` };
  const text = (data.content || []).map(b => b.text || "").join("");
  return { text };
}

export async function testConnection({ apiKey, model }) {
  if (!apiKey) return { ok: false, error: "No ANTHROPIC_API_KEY set in your .env." };
  const result = await chat({ model, systemPrompt: "Reply with exactly: ok", messages: [{ role: "user", content: "ping" }], apiKey });
  if (result.error) return { ok: false, error: result.error };
  return { ok: true };
}
