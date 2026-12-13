/* ════════════════════════════════════════
   MOCK PROVIDER -- for tests and offline demos only.
   Enabled when the server runs with TIVI_MOCK=1 (never otherwise). Streams
   a scripted TIVI reply in the line protocol, built from the ids it finds
   in the data snapshot, so the whole streaming → ghost → keep → undo flow
   can be exercised without a real model.
════════════════════════════════════════ */
const sleep = (ms, signal) => new Promise((ok) => {
  const t = setTimeout(ok, ms);
  signal && signal.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true });
});

function addDays(n) {
  const d = new Date(); d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function script(systemPrompt, lastUser) {
  const work = [...systemPrompt.matchAll(/- \[ \] (w\d+) "([^"]*)"/g)].map(m => ({ id: m[1], title: m[2] }));
  const tasks = [...systemPrompt.matchAll(/- \[ \] (t\d+) "([^"]*)"/g)].map(m => ({ id: m[1], title: m[2] }));
  const project = (systemPrompt.match(/- PROJECT (p\d+) "([^"]*)"/) || [])[1];
  if (/hello|hi\b|thanks/i.test(lastUser)) return ["SAY: Hey! Ask me to plan your day or reshuffle the week."];
  const lines = [
    "SAY: Here's a lighter week: I've moved what isn't urgent and added **two focus blocks** for the deadline that matters.",
    "STEP: Check what's due in the next 3 days",
    "STEP: Push low-stakes work to the weekend",
    "STEP: Add focus time before the deadline",
  ];
  if (work[0]) lines.push(`PROPOSE: {"type":"update_work","id":"${work[0].id}","deadline":"${addDays(3)}","why":"Not graded, so it can wait until the weekend"}`);
  lines.push(`PROPOSE: {"type":"create_work","title":"Focus block: revision","deadline":"${addDays(1)}","priority":"high","why":"You have a deadline in two days"}`);
  if (project) lines.push(`PROPOSE: {"type":"create_task","projectId":"${project}","phase":"Polish","title":"Write the README","due":"${addDays(2)}","why":"The last open step before you can ship"}`);
  if (tasks[0]) lines.push(`PROPOSE: {"type":"delete_task","id":"${tasks[0].id}","why":"It duplicates another task"}`);
  lines.push(`PROPOSE: {"type":"create_reminder","text":"Start revision","at":"${addDays(1)}T18:30","why":"Evening is your usual focus time"}`);
  lines.push(`PROPOSE: {"type":"update_task","id":"t999","due":"${addDays(1)}","why":"This one points at an item that doesn't exist"}`);
  return lines;
}

export async function stream({ systemPrompt, messages }, { onText, onReasoning, signal } = {}) {
  const last = [...(messages || [])].reverse().find(m => m.role === "user");
  const lastUser = typeof last?.content === "string" ? last.content : "";
  const fast = process.env.TIVI_MOCK_FAST === "1";
  const think = "Looking at what's due soon and what's flagged. The essay isn't graded, so it can move.";
  for (const w of think.split(/(?<= )/)) { if (signal?.aborted) return { aborted: true, text: "" }; onReasoning && onReasoning(w); await sleep(fast ? 0 : 25, signal); }
  let text = "";
  for (const line of script(systemPrompt || "", lastUser)) {
    for (const piece of (line + "\n").match(/.{1,6}/gs)) {
      if (signal?.aborted) return { aborted: true, text };
      text += piece; onText && onText(piece);
      await sleep(fast ? 0 : 18, signal);
    }
    await sleep(fast ? 0 : 220, signal);
  }
  return { text };
}

export async function chat(opts) {
  let text = "";
  const r = await stream(opts, { onText: (d) => { text += d; } });
  return r.error ? r : { text };
}

export async function testConnection() { return { ok: true }; }
