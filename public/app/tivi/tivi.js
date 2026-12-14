/* ════════════════════════════════════════
   TIVI CLIENT — streams a turn over SSE (AG-UI event names), keeps every
   turn's proposals, and applies / rejects / undoes them through the
   server, which re-checks each one against its hash.
════════════════════════════════════════ */
import { useEffect, useState, useRef } from "preact/hooks";
import { getToken, post } from "../api.js";
import { reloadData } from "../store.js";
import { toast, announce } from "../ui.js";
import { markOffline, markOnline } from "../offline.js";
import { route } from "../router.js";

/* ─── Offline: a message to TIVI is kept and sent when the server answers ─── */
const OUTBOX = "tl_tivi_outbox";
const readQ = () => { try { return JSON.parse(localStorage.getItem(OUTBOX) || "[]"); } catch { return []; } };
const writeQ = (q) => localStorage.setItem(OUTBOX, JSON.stringify(q));
const QUEUED_SAY = "I've saved this. I'll work on it as soon as I can reach Timeline, and the changes will wait here for you to keep.";
function queueTurn(id, message, hadFiles) {
  writeQ([...readQ().filter((x) => x.id !== id), { id, message, at: Date.now() }]);
  patchTurn(id, () => ({
    queued: true, live: false, sayDone: true, error: null, say: QUEUED_SAY + (hadFiles ? " Attachments can't be saved offline, so add them again then." : ""),
    status: { text: "Waiting for a connection", phase: "queued" },
  }));
}
let sendingQueued = false;
/** Send TIVI messages written offline, oldest first. */
export async function sendQueued() {
  if (sendingQueued || t.busy) return;
  sendingQueued = true;
  try {
    for (const q of readQ()) {
      writeQ(readQ().filter((x) => x.id !== q.id));
      set((s) => ({ turns: s.turns.filter((x) => x.id !== q.id) }));
      const ok = await send(q.message);
      if (ok === "queued") break; // still offline: it went back in the queue
    }
  } finally { sendingQueued = false; }
}
/* Restore the placeholders of waiting messages after a reload. */
function restoreQueued(turns) {
  const have = new Set(turns.map((x) => x.id));
  const extra = readQ().filter((q) => !have.has(q.id)).map((q) => ({
    id: q.id, turnId: null, message: q.message, files: [], status: { text: "Waiting for a connection", phase: "queued" }, thinking: "", plan: [], say: QUEUED_SAY, sayDone: true,
    proposals: [], dropped: [], memory: null, error: null, live: false, aborted: false, queued: true, at: q.at,
  }));
  return [...turns, ...extra];
}

const STORE_KEY = "tl_tivi_turns";
let t = {
  turns: restoreQueued(restore()), busy: null, mood: "idle", files: [], draft: "",
};
const subs = new Set();
export const tiviState = () => t;
function set(p) { t = { ...t, ...(typeof p === "function" ? p(t) : p) }; subs.forEach((f) => f(t)); persist(); }
export function useTivi(sel = (s) => s) {
  const [, force] = useState(0);
  const selRef = useRef(sel); selRef.current = sel;
  const v = useRef(); v.current = sel(t);
  useEffect(() => { const f = (s) => { const n = selRef.current(s); if (n !== v.current) { v.current = n; force((x) => x + 1); } }; subs.add(f); return () => subs.delete(f); }, []);
  return v.current;
}
function restore() {
  try { return (JSON.parse(sessionStorage.getItem(STORE_KEY) || "[]") || []).map((x) => ({ ...x, live: false })); } catch { return []; }
}
let persistTimer;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(t.turns.slice(-12).map(({ ctrl, ...x }) => x))); } catch { /* quota */ }
  }, 300);
}
function patchTurn(id, fn) {
  set((s) => ({ turns: s.turns.map((x) => (x.id === id ? { ...x, ...fn(x) } : x)) }));
}
const getTurn = (id) => t.turns.find((x) => x.id === id);

/* ─── Mood → the aurora (gfx/aurora.js listens) ─── */
export function setMood(mood) {
  if (t.mood === mood) return;
  set({ mood });
  window.dispatchEvent(new CustomEvent("tivi:mood", { detail: { mood } }));
}
export const pulse = (strength = 1) => window.dispatchEvent(new CustomEvent("tivi:pulse", { detail: { strength } }));
export function settleMood() {
  if (t.busy) return;
  setMood(openProposals().length ? "awaiting" : "idle");
}

/* ─── Open proposals across turns (for ghosts in the views) ─── */
export function openProposals(s = t) {
  const out = [];
  for (const turn of s.turns) for (const p of turn.proposals || []) if (p.state === "proposed" && turn.turnId) out.push({ turn, p });
  return out;
}

/* ─── Status line: each text stays readable for at least 600 ms ─── */
const statusQ = new Map();
function setStatus(id, status) {
  const q = statusQ.get(id) || { last: 0, timer: null };
  statusQ.set(id, q);
  const apply = () => { q.last = Date.now(); q.timer = null; patchTurn(id, () => ({ status })); };
  const wait = 600 - (Date.now() - q.last);
  clearTimeout(q.timer);
  if (wait <= 0) apply(); else q.timer = setTimeout(apply, wait);
}

/* ─── History sent to the model (last 20 messages) ─── */
let history = [];
try { history = JSON.parse(sessionStorage.getItem("tl_tivi_hist") || "[]"); } catch {}
const saveHist = () => { history = history.slice(-20); try { sessionStorage.setItem("tl_tivi_hist", JSON.stringify(history)); } catch {} };

/* ─── Attachments ─── */
export async function addFiles(fileList) {
  const files = [...fileList];
  const room = 5 - t.files.length;
  if (files.length > room) toast(`You can attach up to 5 files at a time.`, { tone: "warn" });
  for (const f of files.slice(0, Math.max(0, room))) {
    try { set((s) => ({ files: [...s.files, null] })); const a = await readFile(f); set((s) => ({ files: [...s.files.filter(Boolean), a] })); }
    catch (e) { set((s) => ({ files: s.files.filter(Boolean) })); toast(e.message || `Couldn't read "${f.name}".`, { tone: "danger" }); }
  }
}
export const removeFile = (i) => set((s) => ({ files: s.files.filter((_, j) => j !== i) }));
async function readFile(f) {
  if (f.type.startsWith("image/")) {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.86 });
    const data = await b64(blob);
    return { kind: "image", name: f.name, mediaType: "image/jpeg", data, preview: URL.createObjectURL(blob) };
  }
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
    if (f.size > 20 * 1024 * 1024) throw new Error(`"${f.name}" is too large (max 20 MB).`);
    return { kind: "pdf", name: f.name, mediaType: "application/pdf", data: await b64(f) };
  }
  if (f.size > 2 * 1024 * 1024) throw new Error(`"${f.name}" is too large to read as text.`);
  const text = await f.text();
  if (/[\u0000-\u0008]/.test(text.slice(0, 2000))) throw new Error(`"${f.name}" isn't a file TIVI can read (images, PDFs and text files only).`);
  return { kind: "text", name: f.name, data: text };
}
const b64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = () => rej(new Error("Couldn't read the file.")); r.readAsDataURL(blob); });

/* ─── One streamed turn ─── */
export const setDraft = (draft) => set({ draft });
export async function send(text) {
  const message = (text ?? t.draft).trim();
  const files = t.files.filter(Boolean);
  if (t.busy) { toast("TIVI is still replying. Stop it or wait a moment.", { tone: "warn" }); return; }
  if (!message && !files.length) return;
  const id = `L${Date.now()}`;
  const ctrl = new AbortController();
  const turn = {
    id, turnId: null, message, files: files.map((f) => ({ name: f.name, kind: f.kind, preview: f.preview })),
    status: { text: "Reading your timeline…", phase: "reading" }, thinking: "", plan: [], say: "", sayDone: false,
    proposals: [], dropped: [], memory: null, error: null, live: true, aborted: false, at: Date.now(),
  };
  set((s) => ({ turns: [...s.turns, turn], busy: id, draft: "", files: [] }));
  if (navigator.onLine === false) { queueTurn(id, message, files.length > 0); set({ busy: null }); markOffline(); return "queued"; }
  setMood("thinking");
  announce("TIVI is working on it.");

  let finished = null, errorMsg = null, unreachable = false;
  controllers.set(id, ctrl);
  try {
    const res = await fetch("/api/tivi/stream", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ message, history, attachments: files.map(({ preview, ...f }) => f), view: (({ name, id }) => ({ name, id }))(route()) }),
    });
    if (!res.ok || !res.body) {
      let err = "TIVI couldn't start.";
      try { err = (await res.json()).error || err; } catch {}
      throw new Error(err);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i;
      while ((i = buf.indexOf("\n\n")) !== -1) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const line = block.split("\n").find((l) => l.startsWith("data:"));
        if (!line) continue;
        let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
        handle(id, ev, (f) => (finished = f), (e) => (errorMsg = e));
      }
    }
  } catch (e) {
    if (e.name === "AbortError") patchTurn(id, () => ({ aborted: true }));
    // fetch itself failed before any reply: no connection, or the server is off
    else if (e instanceof TypeError && !getTurn(id)?.turnId) unreachable = true;
    else errorMsg = e.message || "TIVI couldn't reply.";
  }
  controllers.delete(id);
  if (unreachable) { queueTurn(id, message, files.length > 0); set({ busy: null }); markOffline(); settleMood(); return "queued"; }
  markOnline();
  const cur = getTurn(id);
  patchTurn(id, (x) => ({
    live: false, sayDone: true, error: errorMsg,
    status: x.aborted ? { text: "Stopped", phase: "stopped" } : errorMsg ? { text: "Couldn't finish", phase: "error" }
      : { text: x.proposals.length ? `${x.proposals.length} ${x.proposals.length === 1 ? "change" : "changes"} ready` : "Done", phase: "done" },
    plan: x.plan.map((s) => ({ ...s, status: s.status === "completed" ? "completed" : x.aborted ? "canceled" : "completed" })),
  }));
  history.push({ role: "user", content: message || "(files)" }, { role: "assistant", content: finished ? finished.historyText : (cur?.say.trim() || "(stopped)") });
  saveHist();
  set({ busy: null });
  if (errorMsg) { setMood("error"); setTimeout(settleMood, 1600); announce(`TIVI: ${errorMsg}`); return; }
  settleMood();
  const fin = getTurn(id);
  const n = fin.proposals.length;
  announce(`TIVI: ${fin.say.trim().slice(0, 240)} ${n ? `${n} ${n === 1 ? "change" : "changes"} proposed for your review.` : ""}`.trim());
}
const controllers = new Map();
export function stop() {
  const c = controllers.get(t.busy);
  if (c) c.abort();
}

function handle(id, ev, onFinish, onError) {
  switch (ev.type) {
    case "RUN_STARTED": patchTurn(id, () => ({ turnId: ev.turnId })); break;
    case "STATUS": setStatus(id, { text: ev.text, phase: ev.phase }); break;
    case "REASONING_MESSAGE_CONTENT": patchTurn(id, (x) => ({ thinking: (x.thinking + ev.delta).slice(-12000) })); break;
    case "TEXT_MESSAGE_CONTENT": patchTurn(id, (x) => ({ say: x.say + ev.delta })); break;
    case "TEXT_MESSAGE_END": patchTurn(id, () => ({ sayDone: true })); break;
    case "STATE_SNAPSHOT": if (Array.isArray(ev.plan)) patchTurn(id, () => ({ plan: ev.plan })); break;
    case "PROPOSAL_ADDED":
      patchTurn(id, (x) => ({ proposals: [...x.proposals, { ...ev.proposal, state: "proposed", isNew: true }] }));
      setMood("proposing"); pulse(1);
      setTimeout(() => seen(id, ev.proposal.pid), 1200);
      break;
    case "PROPOSAL_DROPPED": patchTurn(id, (x) => ({ dropped: [...x.dropped, ev.reason] })); break;
    case "CUSTOM": if (ev.name === "memory_saved") patchTurn(id, () => ({ memory: ev.value })); break;
    case "RUN_ERROR": onError(ev.message); break;
    case "RUN_FINISHED": onFinish(ev); break;
  }
}

/* ─── Review ─── */
let lastBatch = null;
function applyStates(id, states) {
  patchTurn(id, (x) => ({ proposals: x.proposals.map((p) => (states[p.pid] ? { ...p, state: states[p.pid], isNew: false } : p)) }));
}
export async function keep(id, pids, choices = {}) {
  const turn = getTurn(id);
  if (!turn || !turn.turnId) return;
  const items = turn.proposals.filter((p) => pids.includes(p.pid) && p.state === "proposed").map((p) => ({ pid: p.pid, hash: p.hash, choice: choices[p.pid] }));
  if (!items.length) return;
  patchTurn(id, (x) => ({ proposals: x.proposals.map((p) => (pids.includes(p.pid) && p.state === "proposed" ? { ...p, busy: true } : p)) }));
  const r = await post("/api/tivi/apply", { turnId: turn.turnId, items });
  patchTurn(id, (x) => ({ proposals: x.proposals.map((p) => ({ ...p, busy: false })) }));
  if (!r.ok) { toast(r.data.error || "Couldn't apply that.", { tone: "danger" }); return; }
  applyStates(id, r.data.states || {});
  if (r.data.failed?.length) {
    patchTurn(id, (x) => ({ proposals: x.proposals.map((p) => { const f = r.data.failed.find((y) => y.pid === p.pid); return f ? { ...p, error: f.error } : p; }) }));
    toast(r.data.failed[0].error, { tone: "warn" });
  }
  if (r.data.batchId) {
    lastBatch = { batchId: r.data.batchId, id };
    await reloadData();
    setMood("applied"); pulse(0.6);
    setTimeout(settleMood, 900);
    const n = r.data.applied.length;
    toast(n === 1 ? `Applied: ${turn.proposals.find((p) => p.pid === r.data.applied[0])?.label || "1 change"}` : `${n} changes applied`, {
      tone: "ok", action: { label: "Undo", run: () => undo(r.data.batchId, id) },
    });
  }
}
export async function discard(id, pids) {
  const turn = getTurn(id);
  if (!turn || !turn.turnId) return;
  applyStates(id, Object.fromEntries(pids.map((p) => [p, "rejected"])));
  const r = await post("/api/tivi/reject", { turnId: turn.turnId, pids });
  if (r.ok) applyStates(id, r.data.states || {});
  settleMood();
  announce(pids.length === 1 ? "Change discarded." : `${pids.length} changes discarded.`);
}
export async function undo(batchId, id) {
  const r = await post("/api/tivi/undo", { batchId });
  if (!r.ok) { toast(r.data.error || "Couldn't undo that.", { tone: "danger" }); return; }
  applyStates(id, r.data.states || {});
  if (lastBatch && lastBatch.batchId === batchId) lastBatch = null;
  await reloadData();
  settleMood();
  toast("Undone", { tone: "info", ms: 3000 });
}
export async function undoLast() {
  if (!lastBatch) return false;
  await undo(lastBatch.batchId, lastBatch.id);
  return true;
}
export async function restoreTurn(id) {
  const turn = getTurn(id);
  const r = await post("/api/tivi/restore-turn", { turnId: turn.turnId });
  if (!r.ok) { toast(r.data.error || "Nothing to restore.", { tone: "warn" }); return; }
  applyStates(id, r.data.states || {});
  await reloadData();
  settleMood();
  toast(`Restored: everything this turn changed is back as it was.`, { tone: "info" });
}
export function clearConversation() {
  history = []; saveHist();
  set({ turns: [] });
  settleMood();
}
/** Mark new-proposal flags as seen so their entrance animation doesn't replay. */
export function seen(id, pid) {
  const turn = getTurn(id);
  if (turn && turn.proposals.some((p) => p.pid === pid && p.isNew)) {
    t = { ...t, turns: t.turns.map((x) => (x.id === id ? { ...x, proposals: x.proposals.map((p) => (p.pid === pid ? { ...p, isNew: false } : p)) } : x)) };
  }
}
