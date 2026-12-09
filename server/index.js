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
import { readDb, withDb } from "./db.js";
import { hashPassword, verifyPassword, newToken, newId } from "./auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = process.env.PORT || 4100;

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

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

/* ─── PROJECTS ─── */
app.get("/api/projects", requireAuth, async (req, res) => {
  const db = await readDb();
  res.json({ projects: db.projects[req.user.id] || [] });
});

app.post("/api/projects", requireAuth, async (req, res) => {
  const { name, description, deadline } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: "Project name is required." });
  const project = await withDb(async (db) => {
    const p = {
      id: newId(), name: name.trim(), description: description || "",
      deadline: deadline || null, pinned: false, tasks: [], references: [],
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
    for (const key of ["name", "description", "deadline", "pinned", "tasks", "references"]) {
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

/* Bulk replace -- used by Export/Import and "Clear all data" */
app.put("/api/projects", requireAuth, async (req, res) => {
  const incoming = Array.isArray((req.body || {}).projects) ? req.body.projects : [];
  const projects = await withDb(async (db) => {
    const fresh = incoming.map(p => ({
      id: newId(), name: p.name, description: p.description || "",
      deadline: p.deadline || null, pinned: !!p.pinned,
      tasks: p.tasks || [], references: p.references || [],
      createdAt: Date.now(),
    }));
    db.projects[req.user.id] = fresh;
    return fresh;
  });
  res.json({ projects });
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

app.get("/api/health", (req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`TIMELINE running at http://localhost:${PORT}`);
});
