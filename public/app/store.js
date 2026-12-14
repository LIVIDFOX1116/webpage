/* ════════════════════════════════════════
   STORE — one plain state object, subscribers, and optimistic actions.
   Every mutation updates the UI first, then the server; a failure
   reverts and says so.
════════════════════════════════════════ */
import { useEffect, useState, useRef } from "preact/hooks";
import { api, get, post, put, patch, del } from "./api.js";
import { today } from "./dates.js";
import { toast } from "./ui.js";
import { saveSnapshot, loadSnapshot, flush, netState } from "./offline.js";

let state = {
  ready: false, user: null, prefs: {},
  work: [], projects: [], notes: [], reminders: [], memory: [],
  rules: null, ai: null,
  ui: { inspector: null, palette: false, rail: (() => { try { const v = localStorage.getItem("tl_rail"); return v === "min" ? "min" : v === "closed" ? false : true; } catch { return true; } })(), side: true, sheet: false, quickAdd: null },
};
const subs = new Set();
export const getState = () => state;
export function setState(next) {
  state = { ...state, ...(typeof next === "function" ? next(state) : next) };
  subs.forEach((f) => f(state));
}
export const setUi = (patchUi) => setState((s) => ({ ui: { ...s.ui, ...(typeof patchUi === "function" ? patchUi(s.ui) : patchUi) } }));
export function subscribe(f) { subs.add(f); return () => subs.delete(f); }

/** Re-render when the selected slice changes (shallow compare for arrays/objects). */
export function useStore(sel = (s) => s) {
  const [, force] = useState(0);
  const selRef = useRef(sel); selRef.current = sel;
  const valRef = useRef(); valRef.current = sel(state);
  useEffect(() => subscribe((s) => {
    const v = selRef.current(s);
    if (!shallowEq(v, valRef.current)) { valRef.current = v; force((n) => n + 1); }
  }), []);
  return valRef.current;
}
function shallowEq(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.is(a[k], b[k]));
}

/* ─── Loading ─── */
/** true, false (signed out), or "offline" (no server; the saved copy is used). */
export async function loadSession() {
  const me = await get("/api/me");
  if (me.status === 0) {
    const snap = loadSnapshot();
    if (!snap) return false;
    setState({ user: snap.user, prefs: snap.prefs || {} });
    return "offline";
  }
  if (!me.ok) return false;
  setState({ user: me.data.user, prefs: me.data.user.prefs || {} });
  return true;
}
export async function loadAll() {
  const [p, w, n, r, rules, ai] = await Promise.all([
    get("/api/projects"), get("/api/work-items"), get("/api/notes"), get("/api/reminders"), get("/api/tivi/rules"), get("/api/ai/config"),
  ]);
  if ([p, w, n, r].some((x) => x.status === 0)) {
    const snap = loadSnapshot();
    if (snap) return setState({ projects: snap.projects || [], work: snap.work || [], notes: snap.notes || [], reminders: snap.reminders || [], rules: snap.rules || null, ai: snap.ai || null, ready: true });
  }
  setState({
    projects: p.data.projects || [], work: w.data.workItems || [], notes: n.data.notes || [],
    reminders: r.data.reminders || [], rules: rules.ok ? rules.data : null, ai: ai.ok ? ai.data : null, ready: true,
  });
}
/** Data only (after TIVI applies or undoes something). */
export async function reloadData() {
  const [p, w, n, r, rules] = await Promise.all([get("/api/projects"), get("/api/work-items"), get("/api/notes"), get("/api/reminders"), get("/api/tivi/rules")]);
  if ([p, w, n, r].some((x) => x.status === 0)) return;
  // rules carries the timetable, which TIVI can change (set_classes).
  setState({ projects: p.data.projects || state.projects, work: w.data.workItems || state.work, notes: n.data.notes || state.notes, reminders: r.data.reminders || state.reminders, ...(rules.ok ? { rules: rules.data } : {}) });
}

/* ─── Unified items: work items and project tasks in one shape ─── */
export function allItems(s = state) {
  const out = [];
  for (const w of s.work) out.push({ key: `w:${w.id}`, kind: "work", id: w.id, title: w.title, due: w.deadline, priority: w.priority, done: !!w.done, doneAt: w.completedAt, notes: w.notes });
  for (const p of s.projects) for (const ph of p.phases || []) for (const t of ph.tasks || []) {
    out.push({ key: `t:${t.id}`, kind: "task", id: t.id, title: t.title, due: t.due, priority: t.priority, done: !!t.done, doneAt: t.doneAt, notes: t.notes || "", projectId: p.id, projectName: p.name, phaseId: ph.id, phaseTitle: ph.title });
  }
  return out;
}
export const findItem = (key, s = state) => allItems(s).find((i) => i.key === key);

async function guarded(apply, revert, req, failMsg = "Couldn't save that change.") {
  apply();
  const r = await req();
  if (!r.ok) { revert(); toast(r.data.error || failMsg, { tone: "danger" }); }
  return r;
}

/* ─── Work items ─── */
/* Creates get their id on this device, so a create made offline (and any
   edits after it) can wait in the outbox and still line up later. */
async function create(listKey, local, path, respKey) {
  setState((s) => ({ [listKey]: listKey === "reminders" ? [...s[listKey], local] : [local, ...s[listKey]] }));
  const r = await post(path, local);
  if (!r.ok) { setState((s) => ({ [listKey]: s[listKey].filter((x) => x.id !== local.id) })); toast(r.data.error || "Couldn't save that.", { tone: "danger" }); return null; }
  if (r.queued) return local;
  const saved = r.data[respKey];
  setState((s) => ({ [listKey]: s[listKey].map((x) => (x.id === local.id ? saved : x)) }));
  return saved;
}
export function addWork({ title, deadline = null, priority = "med", notes = "" }) {
  return create("work", { id: uid(), type: "work", title, notes, deadline, priority, done: false, completedAt: null, createdAt: Date.now() }, "/api/work-items", "workItem");
}
export function updateWork(id, p) {
  const before = state.work.find((w) => w.id === id);
  if (!before) return;
  return guarded(
    () => setState((s) => ({ work: s.work.map((w) => (w.id === id ? { ...w, ...p } : w)) })),
    () => setState((s) => ({ work: s.work.map((w) => (w.id === id ? before : w)) })),
    () => put(`/api/work-items/${id}`, p),
  );
}

/* ─── Projects, phases, tasks ─── */
export function addProject({ name, description = "", deadline = null }) {
  return create("projects", { id: uid(), type: "project", name, description, deadline, pinned: false, phases: [], references: [], createdAt: Date.now() }, "/api/projects", "project");
}
export function updateProject(id, p) {
  const before = state.projects.find((x) => x.id === id);
  if (!before) return;
  return guarded(
    () => setState((s) => ({ projects: s.projects.map((x) => (x.id === id ? { ...x, ...p } : x)) })),
    () => setState((s) => ({ projects: s.projects.map((x) => (x.id === id ? before : x)) })),
    () => put(`/api/projects/${id}`, p),
  );
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
export const newId = uid;
/** Edit a project's phases with a pure function on a deep copy. */
export function editPhases(projectId, fn) {
  const p = state.projects.find((x) => x.id === projectId);
  if (!p) return;
  const phases = structuredClone(p.phases || []);
  fn(phases);
  return updateProject(projectId, { phases });
}
export function addTask(projectId, phaseId, { title, due = null, priority = "med" }) {
  const task = { id: uid(), title, done: false, due, priority, doneAt: null };
  editPhases(projectId, (phases) => {
    let ph = phases.find((x) => x.id === phaseId) || phases[0];
    if (!ph) { ph = { id: uid(), title: "Tasks", order: 0, tasks: [] }; phases.push(ph); }
    (ph.tasks = ph.tasks || []).push(task);
  });
  return task;
}
/** Move a task to `toPhaseId`, in front of `beforeId` (null = the end). One save, undoable like any edit. */
export function moveTask(projectId, taskId, toPhaseId, beforeId = null) {
  if (taskId === beforeId) return;
  return editPhases(projectId, (phases) => {
    const dest = phases.find((x) => x.id === toPhaseId);
    if (!dest) return;
    let task;
    for (const ph of phases) { const i = (ph.tasks || []).findIndex((t) => t.id === taskId); if (i >= 0) { task = ph.tasks.splice(i, 1)[0]; break; } }
    if (!task) return;
    dest.tasks = dest.tasks || [];
    const k = beforeId ? dest.tasks.findIndex((t) => t.id === beforeId) : -1;
    if (k < 0) dest.tasks.push(task); else dest.tasks.splice(k, 0, task);
  });
}
export function updateTask(projectId, taskId, p) {
  return editPhases(projectId, (phases) => {
    for (const ph of phases) for (const t of ph.tasks || []) if (t.id === taskId) Object.assign(t, p);
  });
}

/* ─── Generic item helpers (work or task) ─── */
export function toggleItem(item) {
  const done = !item.done;
  if (item.kind === "work") return updateWork(item.id, { done, completedAt: done ? Date.now() : null });
  return updateTask(item.projectId, item.id, { done, doneAt: done ? Date.now() : null });
}
export function updateItem(item, p) {
  if (item.kind === "work") {
    const map = { ...p };
    if ("due" in map) { map.deadline = map.due; delete map.due; }
    return updateWork(item.id, map);
  }
  return updateTask(item.projectId, item.id, p);
}

/** Delete with a grace period: hidden at once, removed after the Undo window.
    - Undo puts back only the deleted thing, so edits made meanwhile survive.
    - The commit reads the state as it is then (never a snapshot from the click).
    - Pending deletes are sent if the tab hides or closes (keepalive), so a quick
      close doesn't bring the item back. */
const pendingDeletes = new Set();
function deferredDelete({ hide, restore, commit, label }) {
  hide();
  let undone = false, done = false;
  const run = async (opts) => {
    if (undone || done) return;
    done = true; pendingDeletes.delete(run);
    const r = await commit(opts);
    if (r && !r.ok) { restore(); toast("Couldn't delete that.", { tone: "danger" }); }
  };
  pendingDeletes.add(run);
  toast(`Deleted ${label}`, {
    action: { label: "Undo", run: () => { if (done) return; undone = true; pendingDeletes.delete(run); restore(); } },
    onClose: () => run(),
  });
}
const flushDeletes = () => { for (const run of [...pendingDeletes]) run({ keepalive: true }); };
addEventListener("pagehide", flushDeletes);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushDeletes(); });

/** Put `item` back into `list` at `index` unless it's already there. */
const reinsert = (list, item, index) => (list.some((x) => x.id === item.id) ? list : [...list.slice(0, index), item, ...list.slice(index)]);

export function deleteItem(item) {
  if (item.kind === "work") {
    const index = state.work.findIndex((w) => w.id === item.id);
    const removed = state.work[index];
    deferredDelete({
      label: `"${item.title}"`,
      hide: () => setState((s) => ({ work: s.work.filter((w) => w.id !== item.id) })),
      restore: () => setState((s) => ({ work: reinsert(s.work, removed, index) })),
      commit: (opts) => api(`/api/work-items/${item.id}`, { method: "DELETE", ...opts }),
    });
  } else {
    const pid = item.projectId;
    const p0 = state.projects.find((x) => x.id === pid);
    const phIndex = (p0.phases || []).findIndex((ph) => (ph.tasks || []).some((t) => t.id === item.id));
    const ph0 = p0.phases[phIndex];
    const tIndex = ph0.tasks.findIndex((t) => t.id === item.id);
    const removed = structuredClone(ph0.tasks[tIndex]);
    const without = (phases) => phases.map((ph) => ({ ...ph, tasks: (ph.tasks || []).filter((t) => t.id !== item.id) }));
    deferredDelete({
      label: `"${item.title}"`,
      hide: () => setState((s) => ({ projects: s.projects.map((x) => (x.id === pid ? { ...x, phases: without(x.phases || []) } : x)) })),
      restore: () => setState((s) => ({
        projects: s.projects.map((x) => (x.id !== pid ? x : { ...x, phases: (x.phases || []).map((ph) => (ph.id === ph0.id ? { ...ph, tasks: reinsert(ph.tasks || [], removed, tIndex) } : ph)) })),
      })),
      // The project as it is at commit time, minus the task: edits made during the grace period stay.
      commit: (opts) => {
        const cur = state.projects.find((x) => x.id === pid);
        return cur ? api(`/api/projects/${pid}`, { method: "PUT", body: { phases: without(cur.phases || []) }, ...opts }) : null;
      },
    });
  }
  if (state.ui.inspector === item.key) setUi({ inspector: null });
}
export function deleteProject(id) {
  const index = state.projects.findIndex((x) => x.id === id);
  const p = state.projects[index];
  deferredDelete({
    label: `project "${p.name}"`,
    hide: () => setState((s) => ({ projects: s.projects.filter((x) => x.id !== id) })),
    restore: () => setState((s) => ({ projects: reinsert(s.projects, p, index) })),
    commit: (opts) => api(`/api/projects/${id}`, { method: "DELETE", ...opts }),
  });
}

/* ─── Notes ─── */
export function addNote(text) {
  return create("notes", { id: uid(), text, at: Date.now() }, "/api/notes", "note");
}
export function deleteNote(id) {
  const index = state.notes.findIndex((n) => n.id === id);
  const note = state.notes[index];
  deferredDelete({
    label: "note",
    hide: () => setState((s) => ({ notes: s.notes.filter((n) => n.id !== id) })),
    restore: () => setState((s) => ({ notes: reinsert(s.notes, note, index) })),
    commit: (opts) => api(`/api/notes/${id}`, { method: "DELETE", ...opts }),
  });
}

/* ─── Reminders ─── */
export function addReminder(text, at) {
  return create("reminders", { id: uid(), text, at, fired: false, createdAt: Date.now() }, "/api/reminders", "reminder");
}
export async function deleteReminder(id) {
  setState((s) => ({ reminders: s.reminders.filter((x) => x.id !== id) }));
  await del(`/api/reminders/${id}`);
}
export async function markReminderFired(id) {
  setState((s) => ({ reminders: s.reminders.map((x) => (x.id === id ? { ...x, fired: true } : x)) }));
  await put(`/api/reminders/${id}`, { fired: true });
}

/* ─── Prefs + account ─── */
export async function savePrefs(p) {
  setState((s) => ({ prefs: { ...s.prefs, ...p } }));
  const r = await patch("/api/me", { prefs: p });
  if (!r.ok) toast("Couldn't save your settings.", { tone: "danger" });
}
export async function saveDisplayName(displayName) {
  const r = await patch("/api/me", { displayName });
  if (r.ok) setState({ user: r.data.user });
  return r.ok;
}

/* ─── The day plan: which items sit in "This Evening", which are pulled into Today ─── */
export function dayPlan(s = state) {
  const d = s.prefs.dayPlan;
  return d && d.date === today() ? d : { date: today(), evening: [], pinned: [], shutdown: false };
}
export function setDayPlan(fn) {
  const next = fn(structuredClone(dayPlan()));
  return savePrefs({ dayPlan: next });
}

/* ─── Offline: keep a copy of the data; send queued changes when the server answers ─── */
let snapTimer;
subscribe((s) => { clearTimeout(snapTimer); snapTimer = setTimeout(() => saveSnapshot(s), 800); });
export async function syncNow({ refresh = false } = {}) {
  const wasOffline = !netState().online;
  const ok = await flush(api, {
    onRefused: (n) => toast(`${n} offline ${n === 1 ? "change was" : "changes were"} refused by the server.`, { tone: "warn" }),
    onDone: (n) => toast(`Synced ${n} offline ${n === 1 ? "change" : "changes"}.`, { tone: "ok", ms: 3000 }),
  });
  if (!ok || !state.ready) return ok;
  // Back from offline, changes just went up, or the app came back to the front:
  // take the server's copy, which has what you added on your other devices.
  if (wasOffline || ok === "sent") { const me = await get("/api/me"); if (me.ok) await loadAll(); }
  else if (refresh) await reloadData();
  return ok;
}
// Try again when the device reconnects, when the app comes back to the front, and every 20 s while offline.
addEventListener("online", () => syncNow());
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncNow({ refresh: true }); });
setInterval(() => { const n = netState(); if (!n.online || n.pending) syncNow(); }, 20000);
