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
import os from "os";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { readDb, withDb } from "./db.js";
import { hashPassword, verifyPassword, newToken, newId } from "./auth.js";
import * as ollamaProvider from "./providers/ollama.js";
import * as anthropicProvider from "./providers/anthropic.js";
import * as openaiProvider from "./providers/openai.js";
import * as lmstudioProvider from "./providers/lmstudio.js";
import * as mockProvider from "./providers/mock.js";
import { buildTiviPromptParts, loadTiviIdentity, loadTiviRules, migrateLegacyTiviFiles } from "./tivi.js";
import { registerTiviRoutes } from "./tivi-routes.js";
import { encryptSecret, decryptSecret, keyHint } from "./secrets.js";
import { validateAttachments, addPdfText } from "./attachments.js";
import { vapidKeys, validSubscription, sendPush } from "./push.js";
import { startNotifier, notifyPrefs } from "./notify.js";
import { registerWidgetRoutes } from "./widget.js";
import { effectiveRules, timetableList, cleanClasses, dayKey } from "./timetable.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env") });

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = process.env.PORT || 4100;
const PROVIDERS = { ollama: ollamaProvider, anthropic: anthropicProvider, openai: openaiProvider, lmstudio: lmstudioProvider };
// Scripted replies for tests and offline demos; only with TIVI_MOCK=1.
if (process.env.TIVI_MOCK === "1") PROVIDERS.mock = mockProvider;
const KEY_PROVIDERS = ["anthropic", "openai"];
const LOCAL_PROVIDERS = ["ollama", "lmstudio"]; // run on this machine, no key needed
const ENV_KEYS = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };

/* A user's own linked key wins; the server owner's .env key is the
   fallback (handy for a single-user local install). */
async function providerCreds(name, user) {
  if (KEY_PROVIDERS.includes(name)) {
    const own = await decryptSecret(((user && user.aiKeys) || {})[name]);
    return { apiKey: own || process.env[ENV_KEYS[name]] || null };
  }
  if (name === "lmstudio") return { baseUrl: process.env.LMSTUDIO_BASE_URL };
  return { baseUrl: process.env.OLLAMA_BASE_URL };
}
async function keyStatus(user, name) {
  const own = await decryptSecret(((user && user.aiKeys) || {})[name]);
  if (own) return { source: "yours", hint: keyHint(own) };
  if (process.env[ENV_KEYS[name]]) return { source: "server", hint: null };
  return { source: "none", hint: null };
}

const app = express();
// Chat requests can carry attached images/PDFs (base64), so they get a
// bigger body limit; everything else keeps express's small default.
app.use("/api/chat", express.json({ limit: "40mb" }));
app.use("/api/tivi/stream", express.json({ limit: "40mb" }));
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

/* Things made offline arrive with the id the device gave them, so edits
   queued after the create still point at the right item. Anything else
   (or an id already in use) gets a fresh server id. */
function clientId(body, list) {
  const id = body && body.id;
  return typeof id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(id) && !(list || []).some((x) => x.id === id) ? id : newId();
}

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
      id: clientId(req.body, db.projects[req.user.id]), type: "project", name: name.trim(), description: description || "",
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
      id: clientId(req.body, (db.workItems || {})[req.user.id]), type: "work", title: title.trim(), notes: notes || "",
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
    const n = { id: clientId(req.body, db.notes[req.user.id]), text: text.trim(), at: Date.now() };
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
  res.json({ identity: await loadTiviIdentity(req.user.id) });
});

/* Personal planning rules (first class per weekday, class blocks) used by
   the client to check TIVI's proposed actions. tivi/rules.local.json holds
   the real values and stays out of git; rules.example.json is the fallback. */
app.get("/api/tivi/rules", requireAuth, async (req, res) => {
  res.json(effectiveRules(await readDb(), req.user.id, await loadTiviRules(req.user.id)));
});

/* Streaming turns, per-proposal review, checkpoints and undo (server/tivi-routes.js). */
registerTiviRoutes(app, { requireAuth, readDb, withDb, PROVIDERS, providerCreds, validateAttachments, addPdfText });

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
    const r = { id: clientId(req.body, (db.reminders || {})[req.user.id]), text: text.trim(), at: when, fired: false, createdAt: Date.now() };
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
    for (const key of ["text", "at", "fired", "synced"]) if (key in patch) r[key] = patch[key];
    if ("at" in patch) r.pushed = false; // a moved reminder notifies again
    return true;
  });
  if (!ok) return res.status(404).json({ error: "Reminder not found." });
  res.json({ ok: true });
});

/* ─── PHONE BRIDGE: an iOS Shortcut pulls upcoming reminders into Apple
   Reminders (so they alert with TIMELINE closed), then acks them. ─── */
function localStamp(ms) {
  const d = new Date(ms), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
app.get("/api/reminders/phone", requireAuth, async (req, res) => {
  const db = await readDb();
  const now = Date.now();
  const list = ((db.reminders || {})[req.user.id] || [])
    .filter(r => !r.fired && !r.synced && r.at > now)
    .sort((a, b) => a.at - b.at)
    .map(r => ({ id: r.id, text: r.text, when: localStamp(r.at) }));
  res.json(list);
});
app.post("/api/reminders/phone/ack", requireAuth, async (req, res) => {
  const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.map(String) : null;
  if (!ids) return res.status(400).json({ error: "Send { \"ids\": [...] }." });
  const synced = await withDb(async (db) => {
    let n = 0;
    for (const r of (db.reminders || {})[req.user.id] || []) {
      if (ids.includes(r.id) && !r.synced) { r.synced = true; n++; }
    }
    return n;
  });
  res.json({ ok: true, synced });
});
app.delete("/api/reminders/:id", requireAuth, async (req, res) => {
  await withDb(async (db) => {
    db.reminders = db.reminders || {};
    db.reminders[req.user.id] = (db.reminders[req.user.id] || []).filter(x => x.id !== req.params.id);
  });
  res.json({ ok: true });
});

/* Which AI powers TIVI for this user, and whether it's linked. Never
   returns key material -- only where the key comes from and "…last4". */
app.get("/api/ai/config", requireAuth, async (req, res) => {
  const prefs = req.user.prefs || {};
  const provider = prefs.aiProvider || "anthropic";
  const keys = {};
  for (const name of KEY_PROVIDERS) keys[name] = await keyStatus(req.user, name);
  res.json({
    provider,
    model: prefs.aiModel || "",
    keys,
    linked: process.env.TIVI_MOCK === "1" || LOCAL_PROVIDERS.includes(provider) ? true : keys[provider]?.source !== "none",
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || "http://localhost:11434",
  });
});

app.patch("/api/ai/config", requireAuth, async (req, res) => {
  const { provider, model } = req.body || {};
  if (provider && !PROVIDERS[provider]) return res.status(400).json({ error: `Unknown provider "${provider}".` });
  const updated = await withDb(async (db) => {
    const user = db.users[req.user.id];
    user.prefs = Object.assign({}, user.prefs, { aiProvider: provider, aiModel: (model || "").trim() });
    return user;
  });
  res.json({ provider: updated.prefs.aiProvider, model: updated.prefs.aiModel });
});

/* Link / unlink the user's own API key for a provider. */
app.put("/api/ai/key", requireAuth, async (req, res) => {
  const { provider, apiKey } = req.body || {};
  if (!KEY_PROVIDERS.includes(provider)) return res.status(400).json({ error: "That provider doesn't use an API key." });
  const key = (apiKey || "").trim();
  if (key.length < 20 || /\s/.test(key)) return res.status(400).json({ error: "That doesn't look like a valid API key." });
  const enc = await encryptSecret(key);
  await withDb(async (db) => {
    const user = db.users[req.user.id];
    user.aiKeys = Object.assign({}, user.aiKeys, { [provider]: enc });
  });
  res.json({ ok: true, provider, hint: keyHint(key) });
});
app.delete("/api/ai/key/:provider", requireAuth, async (req, res) => {
  await withDb(async (db) => {
    const user = db.users[req.user.id];
    if (user.aiKeys) delete user.aiKeys[req.params.provider];
  });
  res.json({ ok: true });
});

/* Models a local provider can serve right now (fills the model picker). */
app.get("/api/ai/models", requireAuth, async (req, res) => {
  const name = req.query.provider;
  if (name !== "lmstudio") return res.json({ models: [] });
  try {
    res.json({ models: await lmstudioProvider.listModels(await providerCreds(name, req.user)) });
  } catch {
    res.json({ models: [], error: "LM Studio's server isn't running." });
  }
});

app.get("/api/ai/test", requireAuth, async (req, res) => {
  const prefs = req.user.prefs || {};
  const providerName = prefs.aiProvider || "anthropic";
  const provider = PROVIDERS[providerName];
  if (!provider) return res.json({ ok: false, error: `Unknown provider "${providerName}".` });
  const result = await provider.testConnection({ ...(await providerCreds(providerName, req.user)), model: prefs.aiModel });
  res.json(result);
});

app.post("/api/chat", requireAuth, async (req, res) => {
  const { history } = req.body || {};
  const checked = validateAttachments((req.body || {}).attachments);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const attachments = checked.attachments;
  let message = String((req.body || {}).message || "").trim();
  if (!message && !attachments.length) return res.status(400).json({ error: "Message is required." });
  if (!message) message = attachments.length > 1 ? "Here are some files." : "Here's a file.";
  const db = await readDb();
  const prefs = req.user.prefs || {};
  const providerName = prefs.aiProvider || "anthropic";
  const provider = PROVIDERS[providerName];
  if (!provider) return res.status(400).json({ error: `Unknown provider "${providerName}".` });
  // Claude reads PDFs natively; every other provider gets their extracted text.
  if (providerName !== "anthropic" && attachments.some(a => a.kind === "pdf")) await addPdfText(attachments);

  const { stable, live } = await buildTiviPromptParts(req.user.id, db);
  const systemPrompt = `${stable}\n\n${live}`;
  // Only plain user/assistant text turns from the client, starting with a user turn.
  let messages = [...(Array.isArray(history) ? history : []), { role: "user", content: message }]
    .filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20);
  while (messages.length && messages[0].role !== "user") messages.shift();

  const result = await provider.chat({
    ...(await providerCreds(providerName, req.user)),
    model: prefs.aiModel, systemPrompt, systemParts: { stable, live }, messages,
    attachments, // belong to the last (current) user message
  });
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

/* ─── PUSH: notifications with TIMELINE closed ─── */
app.get("/api/push/key", requireAuth, async (req, res) => {
  res.json({ key: (await vapidKeys()).publicKey, notify: notifyPrefs(req.user) });
});
app.post("/api/push/subscribe", requireAuth, async (req, res) => {
  const sub = (req.body || {}).subscription;
  if (!validSubscription(sub)) return res.status(400).json({ error: "That push subscription isn't valid." });
  const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, device: String((req.body || {}).device || "").slice(0, 60), at: Date.now() };
  await withDb(async (db) => {
    db.pushSubs = db.pushSubs || {};
    db.pushSubs[req.user.id] = [...(db.pushSubs[req.user.id] || []).filter((s) => s.endpoint !== clean.endpoint), clean];
  });
  res.json({ ok: true });
});
app.post("/api/push/unsubscribe", requireAuth, async (req, res) => {
  const endpoint = String((req.body || {}).endpoint || "");
  await withDb(async (db) => {
    db.pushSubs = db.pushSubs || {};
    db.pushSubs[req.user.id] = (db.pushSubs[req.user.id] || []).filter((s) => s.endpoint !== endpoint);
  });
  res.json({ ok: true });
});
app.post("/api/push/test", requireAuth, async (req, res) => {
  const db = await readDb();
  const endpoint = String((req.body || {}).endpoint || "");
  const subs = ((db.pushSubs || {})[req.user.id] || []).filter((s) => !endpoint || s.endpoint === endpoint);
  if (!subs.length) return res.status(400).json({ error: "This device isn't set up for notifications yet." });
  const results = await Promise.all(subs.map((s) => sendPush(s, { title: "Timeline", body: "Notifications work on this device.", tag: "test", url: "/settings/reminders" })));
  if (!results.some((r) => r.ok)) return res.status(502).json({ error: `The push service refused it (${results.map((r) => r.status).join(", ")}).` });
  res.json({ ok: true });
});

/* ─── TIMETABLE: your classes per weekday (Settings → Classes; TIVI uses set_classes) ─── */
app.get("/api/timetable", requireAuth, async (req, res) => {
  const r = effectiveRules(await readDb(), req.user.id, await loadTiviRules(req.user.id));
  res.json({ classes: r.classes, source: r.source });
});
app.put("/api/timetable/:day", requireAuth, async (req, res) => {
  const day = dayKey(req.params.day);
  if (!day) return res.status(400).json({ error: "That isn't a weekday." });
  const c = cleanClasses((req.body || {}).classes);
  if (c.error) return res.status(400).json({ error: c.error });
  await withDb(async (db) => {
    const list = timetableList(db, req.user.id);
    const e = list.find((x) => x.id === day);
    if (e) e.classes = c.classes; else list.push({ id: day, classes: c.classes });
  });
  res.json({ ok: true, day, classes: c.classes, warnings: c.warnings });
});
// Forget a day you set, so it comes from tivi/rules.local.json again.
app.delete("/api/timetable/:day", requireAuth, async (req, res) => {
  const day = dayKey(req.params.day);
  if (!day) return res.status(400).json({ error: "That isn't a weekday." });
  await withDb(async (db) => { db.timetable = db.timetable || {}; db.timetable[req.user.id] = timetableList(db, req.user.id).filter((x) => x.id !== day); });
  res.json({ ok: true });
});

/* ─── WIDGETS: today at a glance (iPhone via Scriptable, desktop window) ─── */
registerWidgetRoutes(app, { requireAuth, authUser, readDb, withDb, loadRules: loadTiviRules });

app.get("/api/health", (req, res) => res.json({ ok: true }));

/* Every app file, for the service worker to keep a copy (offline use). */
app.get("/precache.json", async (req, res) => {
  const { promises: fsp } = await import("fs");
  const files = ["/", "/index.html"];
  const walk = async (dir, rel) => {
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      const r = rel + "/" + e.name;
      if (e.isDirectory()) await walk(path.join(dir, e.name), r);
      else if (!/.(map|md|txt)$/i.test(e.name) && r !== "/sw.js" && r !== "/index.html") files.push(r);
    }
  };
  await walk(PUBLIC_DIR, "");
  res.set("Cache-Control", "no-store").json({ files });
});

/* ─── SINGLE-PAGE APP ───
   The front end routes on the client (/today, /projects/:id, ...), so any
   GET that isn't the API or a real file gets the shell. Old page URLs
   redirect to their new routes so bookmarks keep working. */
app.get("/login.html", (req, res) => res.redirect(301, "/login"));
app.get("/signup.html", (req, res) => res.redirect(301, "/signup"));
app.get("/project.html", (req, res) => {
  const id = typeof req.query.id === "string" ? req.query.id.replace(/[^\w-]/g, "") : "";
  res.redirect(301, id ? `/projects/${id}` : "/projects");
});
app.get(/^\/(?!api\/)[^.]*$/, (req, res) => res.sendFile(path.join(PUBLIC_DIR, "index.html")));

/* Express 4 doesn't catch errors thrown by async route handlers. Log
   them instead of letting one failed request take the server down. */
/* Oversized uploads → a clear JSON error instead of an HTML error page. */
app.use((err, req, res, next) => {
  if (err && err.type === "entity.too.large") return res.status(413).json({ error: "Those attachments are too large to send. Try fewer or smaller files." });
  if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "The request couldn't be read." });
  next(err);
});

process.on("unhandledRejection", (err) => {
  console.error("Request failed:", err && err.message ? err.message : err);
});

runMigrations().then(async () => {
  // Personal TIVI files live in a folder per account (tivi/users/<id>/).
  try { await migrateLegacyTiviFiles(await readDb()); } catch (e) { console.error("Couldn't move the TIVI files:", e.message); }
  startNotifier({ readDb, withDb });
  app.listen(PORT, () => {
    console.log(`TIMELINE running at http://localhost:${PORT}`);
    // LAN addresses, for opening TIMELINE on a phone on the same Wi-Fi.
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if ((a.family === "IPv4" || a.family === 4) && !a.internal) console.log(`On your phone: http://${a.address}:${PORT}`);
      }
    }
  });
});
