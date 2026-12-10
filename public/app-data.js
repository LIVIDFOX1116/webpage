/* ════════════════════════════════════════
   SHARED LOCAL-SERVER DATA LAYER
   Loaded by every page. Talks to the local server (server/index.js)
   over fetch instead of Supabase -- same exported function names as
   before, so index.html/project.html didn't need to change at all.

   Auth is a bearer token stored in localStorage, purely to identify
   "who's signed in" on this one device -- there's no cloud account
   and no real security boundary to defend, this is a personal tool
   running on your own machine.
════════════════════════════════════════ */
const TOKEN_KEY = "timeline_token";

function getToken() { return localStorage.getItem(TOKEN_KEY); }
function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }

async function api(path, { method = "GET", body } = {}) {
  const headers = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty body */ }
  return { ok: res.status >= 200 && res.status < 300, status: res.status, data: data || {} };
}

/* ─── AUTH ─── */
async function getSession() {
  if (!getToken()) return null;
  const { ok, data } = await api("/api/me");
  if (!ok) { setToken(null); return null; }
  return { user: { id: data.user.id, email: data.user.email, user_metadata: { display_name: data.user.displayName, prefs: data.user.prefs } } };
}
async function requireSession(redirectTo) {
  const session = await getSession();
  if (!session) { location.href = redirectTo || "login.html"; return null; }
  return session;
}
function sessionDisplayName(session) {
  return (session && session.user && session.user.user_metadata && session.user.user_metadata.display_name)
    || (session && session.user && session.user.email && session.user.email.split("@")[0])
    || "there";
}
async function signOutUser() {
  await api("/api/auth/logout", { method: "POST" });
  setToken(null);
}
async function signInUser(email, password) {
  const { ok, data } = await api("/api/auth/login", { method: "POST", body: { email, password } });
  if (!ok) return { error: data.error || "Sign in failed." };
  setToken(data.token);
  return { error: null };
}
async function signUpUser(email, password, displayName) {
  const { ok, data } = await api("/api/auth/signup", { method: "POST", body: { email, password, displayName } });
  if (!ok) return { error: data.error || "Sign up failed." };
  setToken(data.token);
  return { error: null };
}

/* ─── PREFS + DISPLAY NAME ─── */
async function getPrefs() {
  const { ok, data } = await api("/api/me");
  return ok ? (data.user.prefs || {}) : {};
}
async function savePrefs(patch) {
  const { ok } = await api("/api/me", { method: "PATCH", body: { prefs: patch } });
  return ok;
}
async function setDisplayNameRemote(name) {
  const { ok } = await api("/api/me", { method: "PATCH", body: { displayName: name } });
  return ok;
}

/* ─── PROJECTS ─── */
function rowToProject(p) { return p; }
async function listProjects() {
  const { ok, data } = await api("/api/projects");
  return ok ? data.projects : [];
}
async function createProject({ name, description, deadline }) {
  const { ok, data } = await api("/api/projects", { method: "POST", body: { name, description, deadline } });
  return ok ? data.project : null;
}
async function updateProject(id, patch) {
  const { ok } = await api(`/api/projects/${id}`, { method: "PUT", body: patch });
  return ok;
}
async function deleteProjectRemote(id) {
  const { ok } = await api(`/api/projects/${id}`, { method: "DELETE" });
  return ok;
}
async function replaceAllProjects(projects) {
  const { ok, data } = await api("/api/projects", { method: "PUT", body: { projects } });
  return ok ? data.projects : [];
}

/* ─── WORK ITEMS (standalone chores/tasks, separate from Projects) ─── */
async function listWorkItems() {
  const { ok, data } = await api("/api/work-items");
  return ok ? data.workItems : [];
}
async function createWorkItem({ title, notes, deadline, priority }) {
  const { ok, data } = await api("/api/work-items", { method: "POST", body: { title, notes, deadline, priority } });
  return ok ? data.workItem : null;
}
async function updateWorkItem(id, patch) {
  const { ok } = await api(`/api/work-items/${id}`, { method: "PUT", body: patch });
  return ok;
}
async function deleteWorkItemRemote(id) {
  const { ok } = await api(`/api/work-items/${id}`, { method: "DELETE" });
  return ok;
}
async function replaceAllWorkItems(workItems) {
  const { ok, data } = await api("/api/work-items", { method: "PUT", body: { workItems } });
  return ok ? data.workItems : [];
}

/* ─── AI ASSISTANT ─── */
async function getAiConfig() {
  const { ok, data } = await api("/api/ai/config");
  return ok ? data : null;
}
async function setAiConfig(provider, model) {
  const { ok, data } = await api("/api/ai/config", { method: "PATCH", body: { provider, model } });
  return ok ? data : null;
}
/* Link the user's own API key (stored encrypted server-side; the key
   is never sent back to the browser, only a "…last4" hint). */
async function linkAiKey(provider, apiKey) {
  const { ok, data } = await api("/api/ai/key", { method: "PUT", body: { provider, apiKey } });
  return ok ? { hint: data.hint } : { error: data.error || "Couldn't save the key." };
}
async function unlinkAiKey(provider) {
  const { ok } = await api(`/api/ai/key/${provider}`, { method: "DELETE" });
  return ok;
}
async function testAiConnection() {
  const { data } = await api("/api/ai/test");
  return data;
}
async function sendChatMessage(message, history, attachments) {
  const { ok, data } = await api("/api/chat", { method: "POST", body: { message, history, attachments: attachments || [] } });
  return ok ? { text: data.text } : { error: data.error || "Something went wrong." };
}

/* ─── AI MEMORY ("What the AI knows about me") ─── */
async function listMemory() {
  const { ok, data } = await api("/api/memory");
  return ok ? data.memory : [];
}
async function createMemory(text) {
  const { ok, data } = await api("/api/memory", { method: "POST", body: { text } });
  return ok ? data.memory : null;
}
async function deleteMemoryRemote(id) {
  const { ok } = await api(`/api/memory/${id}`, { method: "DELETE" });
  return ok;
}
async function clearAllMemory() {
  const { ok } = await api("/api/memory", { method: "DELETE" });
  return ok;
}

/* ─── REMINDERS (set by TIVI or you; fired by the open browser tab) ─── */
async function listReminders() {
  const { ok, data } = await api("/api/reminders");
  return ok ? data.reminders : [];
}
async function createReminder(text, at) {
  const { ok, data } = await api("/api/reminders", { method: "POST", body: { text, at } });
  return ok ? data.reminder : null;
}
async function markReminderFired(id) {
  const { ok } = await api(`/api/reminders/${id}`, { method: "PUT", body: { fired: true } });
  return ok;
}

/* ─── NOTES ─── */
async function listNotes() {
  const { ok, data } = await api("/api/notes");
  return ok ? data.notes : [];
}
async function createNote(text) {
  const { ok, data } = await api("/api/notes", { method: "POST", body: { text } });
  return ok ? data.note : null;
}
async function deleteNoteRemote(id) {
  const { ok } = await api(`/api/notes/${id}`, { method: "DELETE" });
  return ok;
}
async function replaceAllNotes(notes) {
  const { ok, data } = await api("/api/notes", { method: "PUT", body: { notes } });
  return ok ? data.notes : [];
}

/* ─── ONE-TIME LOCAL -> ACCOUNT MIGRATION ───
   Looks for data saved by the original pre-login (localStorage-only)
   version of this app on this same browser, so it isn't silently
   lost the first time someone signs in. */
function findLegacyLocalData() {
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    const m = k && k.match(/^projects_(.+)$/);
    if (m) {
      try {
        const projects = JSON.parse(localStorage.getItem(k) || "[]");
        if (projects.length) {
          out.push({ username: m[1], projects, notes: JSON.parse(localStorage.getItem(`notes_${m[1]}`) || "[]") });
        }
      } catch (e) { /* ignore malformed legacy entries */ }
    }
  }
  return out;
}
