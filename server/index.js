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
    for (const uid of Object.keys(db.users || {})) {
      if (!db.workItems[uid]) db.workItems[uid] = [];
      if (!db.memory[uid]) db.memory[uid] = [];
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

/* ─── AI ASSISTANT ───
   Context-building: a compact text snapshot of the user's own data
   (never sent anywhere except the provider the user themselves chose),
   plus their saved memory. The system prompt instructs the model to
   propose data changes as a fenced ```action block instead of claiming
   it already made them -- the client renders that as a confirm/cancel
   preview rather than applying it silently. */
function buildContextSummary(userId, db) {
  const projects = db.projects[userId] || [];
  const workItems = (db.workItems || {})[userId] || [];
  const today = new Date().toISOString().slice(0, 10);

  let totalTasks = 0, doneTasks = 0, overdue = 0;
  const projLines = projects.map(p => {
    const tasks = (p.phases || []).flatMap(ph => ph.tasks || []);
    totalTasks += tasks.length;
    doneTasks += tasks.filter(t => t.done).length;
    overdue += tasks.filter(t => !t.done && t.due && t.due < today).length;
    const phaseSummary = (p.phases || []).map(ph => {
      const pt = ph.tasks || [];
      return `${ph.title} (${pt.filter(t => t.done).length}/${pt.length} done)`;
    }).join("; ") || "no phases yet";
    return `- "${p.name}"${p.deadline ? ` (deadline ${p.deadline})` : ""}: ${phaseSummary}`;
  });

  const workLines = workItems.map(w => `- "${w.title}"${w.deadline ? ` (deadline ${w.deadline})` : ""} [${w.priority}] -- ${w.done ? "done" : "not done"}`);
  totalTasks += workItems.length;
  doneTasks += workItems.filter(w => w.done).length;
  overdue += workItems.filter(w => !w.done && w.deadline && w.deadline < today).length;

  const recentlyCompleted = [];
  projects.forEach(p => (p.phases || []).forEach(ph => (ph.tasks || []).forEach(t => {
    if (t.done && t.doneAt) recentlyCompleted.push({ title: t.title, at: t.doneAt });
  })));
  workItems.forEach(w => { if (w.done && w.completedAt) recentlyCompleted.push({ title: w.title, at: w.completedAt }); });
  recentlyCompleted.sort((a, b) => b.at - a.at);
  const recentLines = recentlyCompleted.slice(0, 10).map(r => `- ${r.title} (${new Date(r.at).toISOString().slice(0, 10)})`);

  return [
    `Today's date: ${today}`,
    `Totals: ${projects.length} projects, ${workItems.length} work items, ${totalTasks} tasks total, ${doneTasks} done, ${totalTasks - doneTasks} remaining, ${overdue} overdue.`,
    `Projects:`, projLines.length ? projLines.join("\n") : "(none)",
    `Work items:`, workLines.length ? workLines.join("\n") : "(none)",
    `Recently completed:`, recentLines.length ? recentLines.join("\n") : "(none)",
  ].join("\n");
}

function buildSystemPrompt(userId, db) {
  const context = buildContextSummary(userId, db);
  const mem = (db.memory || {})[userId] || [];
  const memoryBlock = mem.length ? mem.slice(-30).map(m => `- ${m.text}`).join("\n") : "(no saved memories yet)";

  return `You are the built-in AI assistant inside TIMELINE, a personal project planner. You help the user review their progress, plan priorities, and manage their workflow. Answer naturally and concisely.

CURRENT DATA SNAPSHOT:
${context}

WHAT YOU KNOW ABOUT THIS USER (long-term memory):
${memoryBlock}

PROPOSING CHANGES:
If the user asks you to create or update something (a Work item, a Project, a task, marking something done), do NOT claim you already did it. Instead end your reply with exactly one fenced block like this, which the app turns into a preview the user must confirm before anything changes:
\`\`\`action
{"type":"create_work","title":"...","deadline":"YYYY-MM-DD or null","priority":"low|med|high"}
\`\`\`
Other action types: {"type":"create_project","name":"...","description":"...","deadline":"..."}, {"type":"create_task","project":"<project name>","title":"...","due":"...","priority":"..."}, {"type":"complete_task","project":"<project name>","task":"<task title>","done":true}, {"type":"complete_work","title":"<work title>","done":true}.
Only include an action block when the user actually asked for a change, and never more than one per reply.

REMEMBERING THINGS:
If you learn a durable preference, routine, or goal worth remembering next time (not one-off chat content), end your reply with a fenced block like:
\`\`\`memory
{"text":"short memory to remember"}
\`\`\`
At most one per reply, and only for things genuinely worth remembering long-term.`;
}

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

  const systemPrompt = buildSystemPrompt(req.user.id, db);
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

runMigrations().then(() => {
  app.listen(PORT, () => {
    console.log(`TIMELINE running at http://localhost:${PORT}`);
  });
});
