/* ════════════════════════════════════════
   STORE — one plain state object, subscribers, and optimistic actions.
   Every mutation updates the UI first, then the server; a failure
   reverts and says so.
════════════════════════════════════════ */
import { useEffect, useState, useRef } from "preact/hooks";
import { get, post, put, patch, del } from "./api.js";
import { today } from "./dates.js";
import { toast } from "./ui.js";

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
export async function loadSession() {
  const me = await get("/api/me");
  if (!me.ok) return false;
  setState({ user: me.data.user, prefs: me.data.user.prefs || {} });
  return true;
}
export async function loadAll() {
  const [p, w, n, r, rules, ai] = await Promise.all([
    get("/api/projects"), get("/api/work-items"), get("/api/notes"), get("/api/reminders"), get("/api/tivi/rules"), get("/api/ai/config"),
  ]);
  setState({
    projects: p.data.projects || [], work: w.data.workItems || [], notes: n.data.notes || [],
    reminders: r.data.reminders || [], rules: rules.ok ? rules.data : null, ai: ai.ok ? ai.data : null, ready: true,
  });
}
/** Data only (after TIVI applies or undoes something). */
export async function reloadData() {
  const [p, w, n, r] = await Promise.all([get("/api/projects"), get("/api/work-items"), get("/api/notes"), get("/api/reminders")]);
  setState({ projects: p.data.projects || state.projects, work: w.data.workItems || state.work, notes: n.data.notes || state.notes, reminders: r.data.reminders || state.reminders });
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
export async function addWork({ title, deadline = null, priority = "med", notes = "" }) {
  const r = await post("/api/work-items", { title, deadline, priority, notes });
  if (!r.ok) { toast(r.data.error || "Couldn't add that.", { tone: "danger" }); return null; }
  setState((s) => ({ work: [r.data.workItem, ...s.work] }));
  return r.data.workItem;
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
export async function addProject({ name, description = "", deadline = null }) {
  const r = await post("/api/projects", { name, description, deadline });
  if (!r.ok) { toast(r.data.error || "Couldn't create the project.", { tone: "danger" }); return null; }
  setState((s) => ({ projects: [r.data.project, ...s.projects] }));
  return r.data.project;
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

/** Delete with a grace period: hidden at once, removed after the Undo window. */
function deferredDelete({ hide, restore, commit, label }) {
  hide();
  let undone = false;
  toast(`Deleted ${label}`, {
    action: { label: "Undo", run: () => { undone = true; restore(); } },
    onClose: async () => {
      if (undone) return;
      const r = await commit();
      if (r && !r.ok) { restore(); toast("Couldn't delete that.", { tone: "danger" }); }
    },
  });
}
export function deleteItem(item) {
  if (item.kind === "work") {
    const before = state.work;
    deferredDelete({
      label: `"${item.title}"`,
      hide: () => setState((s) => ({ work: s.work.filter((w) => w.id !== item.id) })),
      restore: () => setState({ work: before }),
      commit: () => del(`/api/work-items/${item.id}`),
    });
  } else {
    const p = state.projects.find((x) => x.id === item.projectId);
    const before = structuredClone(p.phases);
    const phases = structuredClone(p.phases);
    for (const ph of phases) ph.tasks = (ph.tasks || []).filter((t) => t.id !== item.id);
    deferredDelete({
      label: `"${item.title}"`,
      hide: () => setState((s) => ({ projects: s.projects.map((x) => (x.id === p.id ? { ...x, phases } : x)) })),
      restore: () => setState((s) => ({ projects: s.projects.map((x) => (x.id === p.id ? { ...x, phases: before } : x)) })),
      commit: () => put(`/api/projects/${p.id}`, { phases }),
    });
  }
  if (state.ui.inspector === item.key) setUi({ inspector: null });
}
export function deleteProject(id) {
  const before = state.projects;
  const p = before.find((x) => x.id === id);
  deferredDelete({
    label: `project "${p.name}"`,
    hide: () => setState((s) => ({ projects: s.projects.filter((x) => x.id !== id) })),
    restore: () => setState({ projects: before }),
    commit: () => del(`/api/projects/${id}`),
  });
}

/* ─── Notes ─── */
export async function addNote(text) {
  const r = await post("/api/notes", { text });
  if (!r.ok) { toast(r.data.error || "Couldn't save the note.", { tone: "danger" }); return null; }
  setState((s) => ({ notes: [r.data.note, ...s.notes] }));
  return r.data.note;
}
export function deleteNote(id) {
  const before = state.notes;
  deferredDelete({
    label: "note",
    hide: () => setState((s) => ({ notes: s.notes.filter((n) => n.id !== id) })),
    restore: () => setState({ notes: before }),
    commit: () => del(`/api/notes/${id}`),
  });
}

/* ─── Reminders ─── */
export async function addReminder(text, at) {
  const r = await post("/api/reminders", { text, at });
  if (!r.ok) { toast(r.data.error || "Couldn't set the reminder.", { tone: "danger" }); return null; }
  setState((s) => ({ reminders: [...s.reminders, r.data.reminder] }));
  return r.data.reminder;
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
