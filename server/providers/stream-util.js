/* ════════════════════════════════════════
   Shared readers for streamed HTTP responses.
   readSSE: OpenAI-compatible "data: {...}" server-sent events (OpenAI, LM Studio).
   readNDJSON: one JSON object per line (Ollama).
════════════════════════════════════════ */
async function readLines(res, onLine) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (onLine(line) === false) { reader.cancel().catch(() => {}); return; }
    }
  }
  if (buf.trim()) onLine(buf);
}

export async function readSSE(res, onData) {
  await readLines(res, (line) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload) return;
    if (payload === "[DONE]") return false;
    try { onData(JSON.parse(payload)); } catch { /* ignore a malformed chunk */ }
  });
}

export async function readNDJSON(res, onData) {
  await readLines(res, (line) => {
    if (!line.trim()) return;
    try { return onData(JSON.parse(line)); } catch { /* ignore a malformed line */ }
  });
}
