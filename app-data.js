/* ════════════════════════════════════════
   SHARED SUPABASE CLIENT + DATA LAYER
   Loaded by every page after supabase-config.js and the supabase-js
   CDN bundle. Pure async CRUD wrappers -- each page keeps its own
   in-memory cache and decides how to surface errors (toast, etc).

   NOTE: the client is named `sb`, not `supabase` -- the supabase-js
   UMD bundle itself declares a top-level global called `supabase`
   (the library namespace, window.supabase), and classic <script>
   tags share one global lexical scope, so a second top-level
   `const supabase = ...` collides with it (SyntaxError: Identifier
   'supabase' has already been declared), silently aborting this
   entire file. */
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* ─── AUTH ─── */
async function getSession() {
  const { data } = await sb.auth.getSession();
  return data.session;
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
async function signOutUser() { await sb.auth.signOut(); }

/* ─── PREFS + DISPLAY NAME (stored in Supabase user_metadata) ─── */
async function getPrefs() {
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) return {};
  return (data.user.user_metadata && data.user.user_metadata.prefs) || {};
}
async function savePrefs(patch) {
  const { data, error: getErr } = await sb.auth.getUser();
  if (getErr || !data.user) return false;
  const metadata = Object.assign({}, data.user.user_metadata);
  metadata.prefs = Object.assign({}, metadata.prefs, patch);
  const { error } = await sb.auth.updateUser({ data: metadata });
  if (error) console.error("savePrefs failed:", error);
  return !error;
}
async function setDisplayNameRemote(name) {
  const { data, error: getErr } = await sb.auth.getUser();
  if (getErr || !data.user) return false;
  const metadata = Object.assign({}, data.user.user_metadata, { display_name: name });
  const { error } = await sb.auth.updateUser({ data: metadata });
  if (error) console.error("setDisplayNameRemote failed:", error);
  return !error;
}

/* ─── PROJECTS ───
   DB row: {id,user_id,name,description,deadline,pinned,tasks,refs,created_at,updated_at}
   App shape (matches the old localStorage shape): {id,name,description,deadline,pinned,tasks,references,createdAt} */
function rowToProject(r) {
  return {
    id: r.id, name: r.name, description: r.description || "",
    deadline: r.deadline, pinned: r.pinned,
    tasks: r.tasks || [], references: r.refs || [],
    createdAt: new Date(r.created_at).getTime(),
  };
}
async function listProjects() {
  const { data, error } = await sb.from("projects").select("*").order("created_at", { ascending: false });
  if (error) { console.error("listProjects failed:", error); return []; }
  return data.map(rowToProject);
}
async function createProject({ name, description, deadline }) {
  const { data: userData, error: userErr } = await sb.auth.getUser();
  if (userErr || !userData.user) return null;
  const { data, error } = await sb.from("projects").insert({
    user_id: userData.user.id, name, description: description || "", deadline: deadline || null,
  }).select().single();
  if (error) { console.error("createProject failed:", error); return null; }
  return rowToProject(data);
}
async function updateProject(id, patch) {
  const dbPatch = {};
  if ("name" in patch) dbPatch.name = patch.name;
  if ("description" in patch) dbPatch.description = patch.description;
  if ("deadline" in patch) dbPatch.deadline = patch.deadline;
  if ("pinned" in patch) dbPatch.pinned = patch.pinned;
  if ("tasks" in patch) dbPatch.tasks = patch.tasks;
  if ("references" in patch) dbPatch.refs = patch.references;
  const { error } = await sb.from("projects").update(dbPatch).eq("id", id);
  if (error) console.error("updateProject failed:", error);
  return !error;
}
async function deleteProjectRemote(id) {
  const { error } = await sb.from("projects").delete().eq("id", id);
  if (error) console.error("deleteProjectRemote failed:", error);
  return !error;
}
async function replaceAllProjects(projects) {
  const { data: userData, error: userErr } = await sb.auth.getUser();
  if (userErr || !userData.user) return [];
  await sb.from("projects").delete().eq("user_id", userData.user.id);
  if (!projects.length) return [];
  const rows = projects.map(p => ({
    user_id: userData.user.id, name: p.name, description: p.description || "",
    deadline: p.deadline || null, pinned: !!p.pinned,
    tasks: p.tasks || [], refs: p.references || [],
  }));
  const { data, error } = await sb.from("projects").insert(rows).select();
  if (error) { console.error("replaceAllProjects failed:", error); return []; }
  return data.map(rowToProject);
}

/* ─── NOTES ─── */
async function listNotes() {
  const { data, error } = await sb.from("notes").select("*").order("created_at", { ascending: false });
  if (error) { console.error("listNotes failed:", error); return []; }
  return data.map(n => ({ id: n.id, text: n.text, at: new Date(n.created_at).getTime() }));
}
async function createNote(text) {
  const { data: userData, error: userErr } = await sb.auth.getUser();
  if (userErr || !userData.user) return null;
  const { data, error } = await sb.from("notes").insert({ user_id: userData.user.id, text }).select().single();
  if (error) { console.error("createNote failed:", error); return null; }
  return { id: data.id, text: data.text, at: new Date(data.created_at).getTime() };
}
async function deleteNoteRemote(id) {
  const { error } = await sb.from("notes").delete().eq("id", id);
  if (error) console.error("deleteNoteRemote failed:", error);
  return !error;
}
async function replaceAllNotes(notes) {
  const { data: userData, error: userErr } = await sb.auth.getUser();
  if (userErr || !userData.user) return [];
  await sb.from("notes").delete().eq("user_id", userData.user.id);
  if (!notes.length) return [];
  const rows = notes.map(n => ({ user_id: userData.user.id, text: n.text }));
  const { data, error } = await sb.from("notes").insert(rows).select();
  if (error) { console.error("replaceAllNotes failed:", error); return []; }
  return data.map(n => ({ id: n.id, text: n.text, at: new Date(n.created_at).getTime() }));
}

/* ─── ONE-TIME LOCAL -> CLOUD MIGRATION ───
   Looks for data saved by the pre-Supabase (localStorage-only) version
   of this app on this same browser/device, so it isn't silently lost
   the first time someone signs in to their new cloud account. */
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
