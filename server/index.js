/* ════════════════════════════════════════
   TIMELINE LOCAL SERVER
   Serves the static frontend (public/) and a small REST API backed
   by a local JSON file (server/data/db.json). This is the single
   source of truth for the app, the MCP server, and (later) the AI
   assistant -- all three talk to this one process/data file, which
   is what lets "ask Claude to add a task" keep working without any
   cloud backend.

   Run with: npm start   (from the repo root)
════════════════════════════════════════ */
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { readDb, withDb } from "./db.js";
import { hashPassword, verifyPassword, newToken, newId } from "./auth.js";
import * as ollamaProvider from "./providers/ollama.js";
import * as anthropicProvider from "./providers/anthropic.js";
import * as openaiProvider from "./providers/openai.js";
import { buildTiviSystemPrompt, loadTiviIdentity } from "./tivi.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env") });

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = process.env.PORT || 4100;
const PROVIDERS = { ollama: ollamaProvider, anthropic: anthropicProvider, openai: openaiProvider };
function providerCreds(name) {
  if (name === "anthropic") return { apiKey: process.env.ANTHROPIC_API_KEY };
  if (name === "openai") return { apiKey: process.env.OPENAI_API_KEY };
  return { baseUrl: process.env.OLLAMA_BASE_URL };
}

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

/* ─── WORKFLOW MIGRATION ───
   Phase 4 moved Projects from a flat `tasks` array to `phases: [{id,
   title, order, tasks}]`, and introduced the standalone `WorkItem`
   type. Anything created before this still has the old flat shape
   (no `type` field) -- convert it in place, putting its tasks into a
   single default "Tasks" phase so nothing is lost. */
function migrateLegacyProject(p) {
  if (p.type === "project") return p;
  const phases = (p.tasks && p.tasks.length)
    ? [{ id: newId(), title: "Tasks", order: 0, tasks: p.tasks }]
    : [];
  return {
    id: p.id, type: "project", name: p.name, description: p.description || "",
    deadline: p.deadline || null, pinned: !!p.pinned,
    phases, references: p.references || [], createdAt: p.createdAt || Date.now(),
  };
}
async function runMigrations() {
  await withDb(async (db) => {
    for (const uid of Object.keys(db.projects || {})) {
      db.projects[uid] = (db.projects[uid] || []).map(migrateLegacyProject);
    }
    db.workItems = db.workItems || {};
    db.memory = db.memory || {};
    db.reminders = db.reminders || {};
    for (const uid of Object.keys(db.users || {})) {
      if (!db.workItems[uid]) db.workItems[uid] = [];
      if (!db.memory[uid]) db.memory[uid] = [];
      if (!db.reminders[uid]) db.reminders[uid] = [];
    }
  });
}

/* ─── AUTH HELPERS ─── */
function userPublic(u) {
  return { id: u.id, email: u.email, displayName: u.displayName, prefs: u.prefs || {} };
}
async function authUser(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return null;
  const db = await readDb();
  const session = db.sessions[token];
  if (!session) return null;
  const user = db.users[session.userId];
  return user ? { user, token } : null;
}
async function requireAuth(req, res, next) {
  const auth = await authUser(req);
  if (!auth) return res.status(401).json({ error: "Not signed in." });
  req.user = auth.user;
  next();
}

/* ─── AUTH ROUTES ─── */
app.post("/api/auth/signup", async (req, res) => {
  const { email, password, displayName } = req.body || {};
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
  if (!password || password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters." });

  const result = await withDb(async (db) => {
    const existing = Object.values(db.users).find(u => u.email.toLowerCase() === email.toLowerCase());
    if (existing) return { error: "An account with that email already exists." };
    const { salt, hash } = hashPassword(password);
    const id = newId();
    const user = {
      id, email, passwordSalt: salt, passwordHash: hash,
      displayName: displayName || email.split("@")[0],
      prefs: {}, createdAt: Date.now(),
    };
    db.users[id] = user;
    db.projects[id] = [];
    db.notes[id] = [];
    db.workItems = db.workItems || {};
    db.workItems[id] = [];
    db.memory = db.memory || {};
    db.memory[id] = [];
    db.reminders = db.reminders || {};
    db.reminders[id] = [];
    const token = newToken();
    db.sessions[token] = { userId: id, createdAt: Date.now() };
    return { token, user: userPublic(user) };
  });
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: "Enter your email and password." });

  const result = await withDb(async (db) => {
    const user = Object.values(db.users).find(u => u.email.toLowerCase() === email.toLowerCase());
    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      return { error: "Incorrect email or password." };
    }
    const token = newToken();
    db.sessions[token] = { userId: user.id, createdAt: Date.now() };
    return { token, user: userPublic(user) };
  });
  if (result.error) return res.status(401).json(result);
  res.json(result);
});

app.post("/api/auth/logout", requireAuth, async (req, res) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  await withDb(async (db) => { delete db.sessions[token]; });
  res.json({ ok: true });
});

app.get("/api/me", requireAuth, (req, res) => res.json({ user: userPublic(req.user) }));

app.patch("/api/me", requireAuth, async (req, res) => {
  const { displayName, prefs } = req.body || {};
  const updated = await withDb(async (db) => {
    const user = db.users[req.user.id];
    if (displayName !== undefined) user.displayName = displayName;
    if (prefs !== undefined) user.prefs = Object.assign({}, user.prefs, prefs);
    return user;
  });
  res.json({ user: userPublic(updated) });
});

/* ─── PROJECTS (type:"project", multi-phase) ─── */
app.get("/api/projects", requireAuth, async (req, res) => {
  const db = await readDb();
  res.json({ projects: db.projects[req.user.id] || [] });
});

app.post("/api/projects", requireAuth, async (req, res) => {
  const { name, description, deadline } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: "Project name is required." });
  const project = await withDb(async (db) => {
    const p = {
      id: newId(), type: "project", name: name.trim(), description: description || "",
      deadline: deadline || null, pinned: false, phases: [], references: [],
      createdAt: Date.now(),
    };
    db.projects[req.user.id] = db.projects[req.user.id] || [];
    db.projects[req.user.id].unshift(p);
    return p;
  });
  res.json({ project });
});

app.put("/api/projects/:id", requireAuth, async (req, res) => {
  const ok = await withDb(async (db) => {
    const list = db.projects[req.user.id] || [];
    const p = list.find(x => x.id === req.params.id);
    if (!p) return false;
    const patch = req.body || {};
    for (const key of ["name", "description", "deadline", "pinned", "phases", "references"]) {
      if (key in patch) p[key] = patch[key];
    }
    return true;
  });
  if (!ok) return res.status(404).json({ error: "Project not found." });
  res.json({ ok: true });
});

app.delete("/api/projects/:id", requireAuth, async (req, res) => {
  await withDb(async (db) => {
    db.projects[req.user.id] = (db.projects[req.user.id] || []).filter(x => x.id !== req.params.id);
  });
  res.json({ ok: true });
});

/* Bulk replace -- used by Export/Import and "Clear all data". Runs
   imported rows through the same legacy migration, so restoring an
   old export still lands in the current (phases) shape. */
app.put("/api/projects", requireAuth, async (req, res) => {
  const incoming = Array.isArray((req.body || {}).projects) ? req.body.projects : [];
  const projects = await withDb(async (db) => {
    const fresh = incoming.map(p => {
      const m = migrateLegacyProject(p);
      return {
        id: newId(), type: "project", name: m.name, description: m.description || "",
        deadline: m.deadline || null, pinned: !!m.pinned,
        phases: m.phases || [], references: m.references || [],
        createdAt: Date.now(),
      };
    });
    db.projects[req.user.id] = fresh;
    return fresh;
  });
  res.json({ projects });
});

/* ─── WORK ITEMS (type:"work", standalone chores/tasks) ─── */
app.get("/api/work-items", requireAuth, async (req, res) => {
  const db = await readDb();
  res.json({ workItems: (db.workItems || {})[req.user.id] || [] });
});

app.post("/api/work-items", requireAuth, async (req, res) => {
  const { title, notes, deadline, priority } = req.body || {};
  if (!title || !title.trim()) return res.status(400).json({ error: "Title is required." });
  const item = await withDb(async (db) => {
    const w = {
      id: newId(), type: "work", title: title.trim(), notes: notes || "",
      deadline: deadline || null, priority: priority || "med",
      done: false, completedAt: null, createdAt: Date.now(),
    };
    db.workItems = db.workItems || {};
    db.workItems[req.user.id] = db.workItems[req.user.id] || [];
    db.workItems[req.user.id].unshift(w);
    return w;
  });
  res.json({ workItem: item });
});

app.put("/api/work-items/:id", requireAuth, async (req, res) => {
  const ok = await withDb(async (db) => {
    const list = (db.workItems || {})[req.user.id] || [];
    const w = list.find(x => x.id === req.params.id);
    if (!w) return false;
    const patch = req.body || {};
    for (const key of ["title", "notes", "deadline", "priority", "done", "completedAt"]) {
      if (key in patch) w[key] = patch[key];
    }
    return true;
  });
  if (!ok) return res.status(404).json({ error: "Work item not found." });
  res.json({ ok: true });
});

app.delete("/api/work-items/:id", requireAuth, async (req, res) => {
  await withDb(async (db) => {
    db.workItems[req.user.id] = (db.workItems[req.user.id] || []).filter(x => x.id !== req.params.id);
  });
  res.json({ ok: true });
});

app.put("/api/work-items", requireAuth, async (req, res) => {
  const incoming = Array.isArray((req.body || {}).workItems) ? req.body.workItems : [];
  const workItems = await withDb(async (db) => {
    const fresh = incoming.map(w => ({
      id: newId(), type: "work", title: w.title, notes: w.notes || "",
      deadline: w.deadline || null, priority: w.priority || "med",
      done: !!w.done, completedAt: w.completedAt || null, createdAt: Date.now(),
    }));
    db.workItems = db.workItems || {};
    db.workItems[req.user.id] = fresh;
    return fresh;
  });
  res.json({ workItems });
});

/* ─── NOTES ─── */
app.get("/api/notes", requireAuth, async (req, res) => {
  const db = await readDb();
  res.json({ notes: db.notes[req.user.id] || [] });
});

app.post("/api/notes", requireAuth, async (req, res) => {
  const { text } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: "Note text is required." });
  const note = await withDb(async (db) => {
    const n = { id: newId(), text: text.trim(), at: Date.now() };
    db.notes[req.user.id] = db.notes[req.user.id] || [];
    db.notes[req.user.id].unshift(n);
    return n;
  });
  res.json({ note });
});

app.delete("/api/notes/:id", requireAuth, async (req, res) => {
  await withDb(async (db) => {
    db.notes[req.user.id] = (db.notes[req.user.id] || []).filter(x => x.id !== req.params.id);
  });
  res.json({ ok: true });
});

app.put("/api/notes", requireAuth, async (req, res) => {
  const incoming = Array.isArray((req.body || {}).notes) ? req.body.notes : [];
  const notes = await withDb(async (db) => {
    const fresh = incoming.map(n => ({ id: newId(), text: n.text, at: Date.now() }));
    db.notes[req.user.id] = fresh;
    return fresh;
  });
  res.json({ notes });
});

/* ─── AI ASSISTANT = TIVI ───
   The system prompt is built in server/tivi.js from TIVI's identity
   files (tivi/*.md) plus a task-level snapshot of the user's data.
   The model proposes changes as a fenced ```actions block; the client
   renders it as a confirm/cancel preview, never applying silently. */

/* Raw identity files, for the MCP server / export. */
app.get("/api/tivi", requireAuth, async (req, res) => {
  res.json({ identity: await loadTiviIdentity() });
});

/* ─── REMINDERS (set by TIVI or the user; the browser fires them) ─── */
app.get("/api/reminders", requireAuth, async (req, res) => {
  const db = await readDb();
  res.json({ reminders: (db.reminders || {})[req.user.id] || [] });
});
app.post("/api/reminders", requireAuth, async (req, res) => {
  const { text, at } = req.body || {};
  const when = typeof at === "number" ? at : Date.parse(at);
  if (!text || !text.trim()) return res.status(400).json({ error: "Reminder text is required." });
  if (!when || Number.isNaN(when)) return res.status(400).json({ error: "Reminder time is invalid." });
  const reminder = await withDb(async (db) => {
    const r = { id: newId(), text: text.trim(), at: when, fired: false, createdAt: Date.now() };
    db.reminders = db.reminders || {};
    db.reminders[req.user.id] = db.reminders[req.user.id] || [];
    db.reminders[req.user.id].push(r);
    return r;
  });
  res.json({ reminder });
});
app.put("/api/reminders/:id", requireAuth, async (req, res) => {
  const ok = await withDb(async (db) => {
    const r = ((db.reminders || {})[req.user.id] || []).find(x => x.id === req.params.id);
    if (!r) return false;
    const patch = req.body || {};
    for (const key of ["text", "at", "fired"]) if (key in patch) r[key] = patch[key];
    return true;
  });
  if (!ok) return res.status(404).json({ error: "Reminder not found." });
  res.json({ ok: true });
});
app.delete("/api/reminders/:id", requireAuth, async (req, res) => {
  await withDb(async (db) => {
    db.reminders = db.reminders || {};
    db.reminders[req.user.id] = (db.reminders[req.user.id] || []).filter(x => x.id !== req.params.id);
  });
  res.json({ ok: true });
});

app.get("/api/ai/config", requireAuth, (req, res) => {
  const prefs = req.user.prefs || {};
  res.json({
    provider: prefs.aiProvider || "ollama",
    model: prefs.aiModel || "",
    hasAnthropicKey: !!process.env.ANTHROPIC_API_KEY,
    hasOpenAIKey: !!process.env.OPENAI_API_KEY,
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || "http://localhost:11434",
  });
});

app.patch("/api/ai/config", requireAuth, async (req, res) => {
  const { provider, model } = req.body || {};
  const updated = await withDb(async (db) => {
    const user = db.users[req.user.id];
    user.prefs = Object.assign({}, user.prefs, { aiProvider: provider, aiModel: model });
    return user;
  });
  res.json({ provider: updated.prefs.aiProvider, model: updated.prefs.aiModel });
});

app.get("/api/ai/test", requireAuth, async (req, res) => {
  const prefs = req.user.prefs || {};
  const providerName = prefs.aiProvider || "ollama";
  const provider = PROVIDERS[providerName];
  if (!provider) return res.json({ ok: false, error: `Unknown provider "${providerName}".` });
  const result = await provider.testConnection({ ...providerCreds(providerName), model: prefs.aiModel });
  res.json(result);
});

app.post("/api/chat", requireAuth, async (req, res) => {
  const { message, history } = req.body || {};
  if (!message || !message.trim()) return res.status(400).json({ error: "Message is required." });
  const db = await readDb();
  const prefs = req.user.prefs || {};
  const providerName = prefs.aiProvider || "ollama";
  const provider = PROVIDERS[providerName];
  if (!provider) return res.status(400).json({ error: `Unknown provider "${providerName}".` });

  const systemPrompt = await buildTiviSystemPrompt(req.user.id, db);
  const messages = [...(Array.isArray(history) ? history : []), { role: "user", content: message }].slice(-20);

  const result = await provider.chat({ ...providerCreds(providerName), model: prefs.aiModel, systemPrompt, messages });
  if (result.error) return res.status(502).json({ error: result.error });
  res.json({ text: result.text });
});

/* ─── MEMORY ("What the AI knows about me") ─── */
app.get("/api/memory", requireAuth, async (req, res) => {
  const db = await readDb();
  res.json({ memory: (db.memory || {})[req.user.id] || [] });
});
app.post("/api/memory", requireAuth, async (req, res) => {
  const { text } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: "Memory text is required." });
  const entry = await withDb(async (db) => {
    const m = { id: newId(), text: text.trim(), createdAt: Date.now() };
    db.memory = db.memory || {};
    db.memory[req.user.id] = db.memory[req.user.id] || [];
    db.memory[req.user.id].push(m);
    return m;
  });
  res.json({ memory: entry });
});
app.delete("/api/memory/:id", requireAuth, async (req, res) => {
  await withDb(async (db) => {
    db.memory[req.user.id] = (db.memory[req.user.id] || []).filter(x => x.id !== req.params.id);
  });
  res.json({ ok: true });
});
app.delete("/api/memory", requireAuth, async (req, res) => {
  await withDb(async (db) => { db.memory = db.memory || {}; db.memory[req.user.id] = []; });
  res.json({ ok: true });
});

app.get("/api/health", (req, res) => res.json({ ok: true }));

/* Express 4 doesn't catch errors thrown by async route handlers. Log
   them instead of letting one failed request take the server down. */
process.on("unhandledRejection", (err) => {
  console.error("Request failed:", err && err.message ? err.message : err);
});

runMigrations().then(() => {
  app.listen(PORT, () => {
    console.log(`TIMELINE running at http://localhost:${PORT}`);
  });
});
