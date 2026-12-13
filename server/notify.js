/* ════════════════════════════════════════
   NOTIFIER — sends push notifications on a schedule, with TIMELINE closed.
   - Reminders: when their time comes (once each; up to 6 hours late if
     the server was off when they were due).
   - Morning summary: once a day at the user's chosen time, what's due
     today and what's overdue.
   `plan()` is pure (easy to test); `startNotifier()` runs it every 30 s.
════════════════════════════════════════ */
import { sendPush } from "./push.js";

const LATE_LIMIT = 6 * 3600 * 1000;
const pad = (n) => String(n).padStart(2, "0");
export const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export const DEFAULT_NOTIFY = { reminders: true, digest: "08:00" };
export const notifyPrefs = (user) => ({ ...DEFAULT_NOTIFY, ...((user && user.prefs && user.prefs.notify) || {}) });

function openItems(db, uid) {
  const out = [];
  for (const w of (db.workItems || {})[uid] || []) if (!w.done && w.deadline) out.push({ title: w.title, due: w.deadline });
  for (const p of (db.projects || {})[uid] || []) for (const ph of p.phases || []) for (const t of ph.tasks || []) if (!t.done && t.due) out.push({ title: t.title, due: t.due });
  return out;
}
const list = (items) => items.slice(0, 3).map((i) => i.title).join(", ") + (items.length > 3 ? ` and ${items.length - 3} more` : "");

/** What to send for one user right now: [{ kind, id?, data }]. */
export function plan(db, uid, now = new Date()) {
  const prefs = notifyPrefs(db.users[uid]);
  const out = [];
  const t = now.getTime();
  if (prefs.reminders) {
    for (const r of (db.reminders || {})[uid] || []) {
      if (r.fired || r.pushed || r.at > t || t - r.at > LATE_LIMIT) continue;
      out.push({ kind: "reminder", id: r.id, data: { title: "Reminder", body: r.text, tag: `rem-${r.id}`, url: "/today" } });
    }
  }
  const today = localDay(now);
  const last = ((db.pushState || {})[uid] || {}).digest;
  if (prefs.digest && hhmm(now) >= prefs.digest && last !== today) {
    const items = openItems(db, uid);
    const due = items.filter((i) => i.due === today), late = items.filter((i) => i.due < today);
    let body = null;
    if (due.length && late.length) body = `${due.length} due today (${list(due)}), ${late.length} overdue.`;
    else if (due.length) body = `${due.length} due today: ${list(due)}.`;
    else if (late.length) body = `Nothing due today. ${late.length} overdue: ${list(late)}.`;
    // Always mark the day as handled, so an empty day doesn't retry every 30 s.
    out.push({ kind: "digest", day: today, data: body && { title: "Your day", body, tag: "digest", url: "/today" } });
  }
  return out;
}

/** Run `plan` for every user with a device subscribed, send, and record what went out. */
export async function tick({ readDb, withDb }, now = new Date()) {
  const db = await readDb();
  for (const uid of Object.keys(db.pushSubs || {})) {
    const subs = db.pushSubs[uid] || [];
    if (!subs.length || !db.users[uid]) continue;
    const jobs = plan(db, uid, now);
    if (!jobs.length) continue;
    const gone = new Set(), sent = [];
    for (const job of jobs) {
      let delivered = !job.data; // an empty digest counts as done
      if (job.data) for (const s of subs) {
        const r = await sendPush(s, job.data);
        if (r.ok) delivered = true;
        if (r.gone) gone.add(s.endpoint);
      }
      if (delivered) sent.push(job);
    }
    await withDb(async (d) => {
      for (const job of sent) {
        if (job.kind === "reminder") { const r = ((d.reminders || {})[uid] || []).find((x) => x.id === job.id); if (r) r.pushed = true; }
        if (job.kind === "digest") { d.pushState = d.pushState || {}; d.pushState[uid] = { ...(d.pushState[uid] || {}), digest: job.day }; }
      }
      if (gone.size) d.pushSubs[uid] = (d.pushSubs[uid] || []).filter((s) => !gone.has(s.endpoint));
    });
  }
}

let timer = null;
export function startNotifier(dbApi, everyMs = 30000) {
  if (timer) return;
  let running = false;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await tick(dbApi); } catch (e) { console.error("Notifier:", e.message); } finally { running = false; }
  }, everyMs);
  timer.unref?.();
}
