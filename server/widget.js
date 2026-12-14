/* ════════════════════════════════════════
   WIDGETS — "today at a glance" for the iPhone widget (Scriptable) and
   the desktop widget window.
   - GET /api/widget/today: what's due today, what's overdue, the next
     reminder. Read-only.
   - It accepts your normal sign-in (desktop widget, same browser) or a
     widget key in the X-Widget-Key header (iPhone). A widget key can only
     read this summary: it can't change anything or see anything else.
     Only its SHA-256 is stored; Settings can replace or revoke it.
════════════════════════════════════════ */
import crypto from "crypto";
import { localDay } from "./notify.js";
import { effectiveRules } from "./timetable.js";

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const RANK = { high: 0, med: 1, low: 2 };

/** The widget's data for one user (pure, so it's easy to test). */
export function widgetSummary(db, uid, now = new Date(), rules = null) {
  const today = localDay(now);
  const items = [];
  for (const w of (db.workItems || {})[uid] || []) {
    if (!w.done && w.deadline) items.push({ title: w.title, due: w.deadline, priority: w.priority || "med" });
  }
  for (const p of (db.projects || {})[uid] || []) for (const ph of p.phases || []) for (const t of ph.tasks || []) {
    if (!t.done && t.due) items.push({ title: t.title, due: t.due, priority: t.priority || "med", project: p.name });
  }
  const order = (a, b) => (RANK[a.priority] ?? 1) - (RANK[b.priority] ?? 1) || a.due.localeCompare(b.due) || a.title.localeCompare(b.title);
  const dueToday = items.filter((i) => i.due === today).sort(order);
  const overdue = items.filter((i) => i.due < today).sort(order);
  const t = now.getTime();
  const next = ((db.reminders || {})[uid] || []).filter((r) => !r.fired && r.at > t).sort((a, b) => a.at - b.at)[0];
  const doneOn = (x) => typeof x === "number" && localDay(new Date(x)) === today;
  let doneToday = 0;
  for (const w of (db.workItems || {})[uid] || []) if (w.done && doneOn(w.completedAt)) doneToday++;
  for (const p of (db.projects || {})[uid] || []) for (const ph of p.phases || []) for (const tk of ph.tasks || []) if (tk.done && doneOn(tk.doneAt)) doneToday++;
  const pick = (list) => list.slice(0, 6).map(({ title, priority, due, project }) => ({ title, priority, due, ...(project ? { project } : {}) }));
  // The day as a timeline: today's classes (from the timetable) and today's reminders.
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][now.getDay()];
  // Your timetable for today (names and rooms), falling back to the rules file's time blocks.
  const classes = rules ? (effectiveRules(db, uid, rules).classes[dow] || []).map(({ from, to, name, room }) => ({ from, to, name, ...(room ? { room } : {}) })) : [];
  const reminders = ((db.reminders || {})[uid] || []).filter((r) => localDay(new Date(r.at)) === today)
    .sort((a, b) => a.at - b.at).slice(0, 8).map((r) => ({ at: r.at, text: r.text }));
  return {
    date: today, updatedAt: t,
    counts: { today: dueToday.length, overdue: overdue.length, doneToday },
    today: pick(dueToday), overdue: pick(overdue),
    nextReminder: next ? { text: next.text, at: next.at } : null,
    day: { classes, reminders },
  };
}

/** Which user a widget key belongs to, or null. */
export function userForWidgetKey(db, key) {
  if (typeof key !== "string" || !/^tlw_[A-Za-z0-9_-]{30,80}$/.test(key)) return null;
  const h = Buffer.from(sha(key), "hex");
  for (const [uid, k] of Object.entries(db.widgetKeys || {})) {
    if (k && k.hash && crypto.timingSafeEqual(Buffer.from(k.hash, "hex"), h)) return db.users[uid] ? uid : null;
  }
  return null;
}

export function registerWidgetRoutes(app, { requireAuth, authUser, readDb, withDb, loadRules = async () => null }) {
  app.get("/api/widget/today", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const db = await readDb();
    let uid = userForWidgetKey(db, req.get("X-Widget-Key"));
    if (!uid) { const auth = await authUser(req); uid = auth && auth.user.id; }
    if (!uid) return res.status(401).json({ error: "This widget isn't linked. Copy a fresh widget script from Settings → Widgets." });
    res.json(widgetSummary(db, uid, new Date(), await loadRules(uid)));
  });
  app.get("/api/widget/key", requireAuth, async (req, res) => {
    const db = await readDb();
    const k = (db.widgetKeys || {})[req.user.id];
    res.json({ exists: !!k, createdAt: k ? k.createdAt : null });
  });
  // Make (or replace) the key. The plain key is shown once; only its hash is kept.
  app.post("/api/widget/key", requireAuth, async (req, res) => {
    const key = "tlw_" + crypto.randomBytes(32).toString("base64url");
    await withDb(async (db) => {
      db.widgetKeys = db.widgetKeys || {};
      db.widgetKeys[req.user.id] = { hash: sha(key), createdAt: Date.now() };
    });
    res.json({ key });
  });
  app.delete("/api/widget/key", requireAuth, async (req, res) => {
    await withDb(async (db) => { if (db.widgetKeys) delete db.widgetKeys[req.user.id]; });
    res.json({ ok: true });
  });
}
