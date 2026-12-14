/* ════════════════════════════════════════
   TIVI -- the agent that runs TIMELINE.
   Builds the system prompt for the in-app assistant from TIVI's three
   identity files (tivi/SOUL.md, IDENTITY.md, USER.md) plus a detailed
   snapshot of the user's data. The files are re-read on every chat
   request, so editing them takes effect without restarting the server.
════════════════════════════════════════ */
import { describeTimetable } from "./timetable.js";
import { promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { buildAliases } from "./tivi-protocol.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TIVI_DIR = path.join(__dirname, "..", "tivi");
/* TIVI's own files are shared by everyone; each account has its own folder
   for what's personal: tivi/users/<account id>/USER.md (who they are) and
   rules.local.json (their class times). tivi/users/ stays out of git. */
const SHARED_FILES = ["SOUL.md", "IDENTITY.md"];
const USERS_DIR = path.join(TIVI_DIR, "users");
export const userDir = (userId) => path.join(USERS_DIR, String(userId || "").replace(/[^A-Za-z0-9-]/g, "") || "_none");

export async function loadTiviIdentity(userId) {
  const read = async (file, fallback) => {
    try { return (await fs.readFile(file, "utf8")).trim(); }
    catch { return fallback; }
  };
  const shared = await Promise.all(SHARED_FILES.map((f) => read(path.join(TIVI_DIR, f), `(${f} not found)`)));
  const user = await read(path.join(userDir(userId), "USER.md"), "(No profile for this person yet. Learn about them as you go and save what matters with MEMORY.)");
  return [...SHARED_FILES.map((f, i) => `===== ${f} =====\n${shared[i]}`), `===== USER.md =====\n${user}`].join("\n\n");
}

/* One-time move: before per-account folders, USER.md and rules.local.json
   sat in tivi/ itself and belonged to the first account. Move them into
   that account's folder (never overwriting a file already there). */
export async function migrateLegacyTiviFiles(db) {
  const owner = Object.values(db.users || {}).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0];
  if (!owner) return [];
  const moved = [];
  for (const f of ["USER.md", "rules.local.json"]) {
    const from = path.join(TIVI_DIR, f), to = path.join(userDir(owner.id), f);
    try { await fs.access(from); } catch { continue; }
    try { await fs.access(to); continue; } catch { /* not there yet: move it */ }
    await fs.mkdir(userDir(owner.id), { recursive: true });
    await fs.rename(from, to);
    moved.push(f);
  }
  if (moved.length) console.log(`Moved ${moved.join(" and ")} into ${owner.displayName || "the first account"}'s folder (tivi/users/${owner.id}/).`);
  return moved;
}

/* Local (not UTC) date -- "today" should match the user's own calendar. */
export function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function nowLine() {
  const d = new Date();
  const weekday = d.toLocaleDateString("en-US", { weekday: "long" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${weekday} ${localDate(d)}, ${time} (local time)`;
}

/* Task-level snapshot: TIVI needs every open item with its due date
   and priority to prioritise and plan, not just per-phase counts. */
export function buildContextSummary(userId, db, aliases) {
  const tag = (id) => (aliases && aliases.byId[id] ? `${aliases.byId[id]} ` : "");
  const projects = db.projects[userId] || [];
  const workItems = (db.workItems || {})[userId] || [];
  const notes = (db.notes || {})[userId] || [];
  const reminders = ((db.reminders || {})[userId] || []).filter(r => !r.fired);
  const today = localDate();

  let totalTasks = 0, doneTasks = 0, overdue = 0;
  const flag = (due, done) => (!done && due && due < today ? " ⚠OVERDUE" : "");

  const projLines = projects.map(p => {
    const lines = [`- PROJECT ${tag(p.id)}"${p.name}"${p.deadline ? ` (deadline ${p.deadline})` : ""}${p.description ? ` — ${p.description}` : ""}`];
    (p.phases || []).forEach(ph => {
      const pt = ph.tasks || [];
      lines.push(`  - Phase ${tag(ph.id)}"${ph.title}" (${pt.filter(t => t.done).length}/${pt.length} done)`);
      pt.forEach(t => {
        totalTasks++;
        if (t.done) { doneTasks++; return; }
        if (t.due && t.due < today) overdue++;
        lines.push(`    - [ ] ${tag(t.id)}"${t.title}"${t.due ? ` due ${t.due}` : " (no due date)"} [${t.priority || "med"}]${flag(t.due, t.done)}`);
      });
    });
    if (!(p.phases || []).length) lines.push("  - (no phases yet — needs a breakdown)");
    const refs = p.references || [];
    if (refs.length) lines.push(`  - References: ${refs.map(r => r.label).join(", ")}`);
    return lines.join("\n");
  });

  const openWork = [];
  workItems.forEach(w => {
    totalTasks++;
    if (w.done) { doneTasks++; return; }
    if (w.deadline && w.deadline < today) overdue++;
    openWork.push(`- [ ] ${tag(w.id)}"${w.title}"${w.deadline ? ` due ${w.deadline}` : " (no due date)"} [${w.priority || "med"}]${flag(w.deadline, w.done)}${w.notes ? ` — ${w.notes}` : ""}`);
  });

  const recentlyCompleted = [];
  projects.forEach(p => (p.phases || []).forEach(ph => (ph.tasks || []).forEach(t => {
    if (t.done && t.doneAt) recentlyCompleted.push({ title: t.title, at: t.doneAt });
  })));
  workItems.forEach(w => { if (w.done && w.completedAt) recentlyCompleted.push({ title: w.title, at: w.completedAt }); });
  recentlyCompleted.sort((a, b) => b.at - a.at);
  const recentLines = recentlyCompleted.slice(0, 10).map(r => `- ${r.title} (${localDate(new Date(r.at))})`);

  const noteLines = notes.slice(0, 10).map(n => `- ${n.text}`);
  const reminderLines = reminders.sort((a, b) => a.at - b.at).slice(0, 15)
    .map(r => `- ${new Date(r.at).toLocaleString("en-GB")}: ${r.text}`);

  return [
    `Now: ${nowLine()}`,
    `Totals: ${projects.length} projects, ${workItems.length} work items, ${totalTasks} tasks, ${doneTasks} done, ${totalTasks - doneTasks} open, ${overdue} overdue.`,
    `Projects (open tasks listed):`, projLines.length ? projLines.join("\n") : "(none)",
    `Open work items:`, openWork.length ? openWork.join("\n") : "(none)",
    `Recently completed:`, recentLines.length ? recentLines.join("\n") : "(none)",
    `Recent notes (scan for loose items that should become tasks):`, noteLines.length ? noteLines.join("\n") : "(none)",
    `Upcoming reminders:`, reminderLines.length ? reminderLines.join("\n") : "(none)",
  ].join("\n");
}

/* Two parts so providers that support prompt caching can cache the big
   stable part (identity files + rules, changes only when the .md files
   are edited) and send only the small live part fresh each message. */
export async function buildTiviPromptParts(userId, db, aliases = buildAliases(userId, db), rules = null) {
  const identity = await loadTiviIdentity(userId);
  const context = buildContextSummary(userId, db, aliases);
  const mem = (db.memory || {})[userId] || [];
  const memoryBlock = mem.length ? mem.slice(-40).map(m => `- ${m.text}`).join("\n") : "(no saved memories yet)";

  const live = `===== LIVE TIMELINE DATA =====
${context}
${rules ? `
===== CLASS TIMETABLE (weekly; change a day with set_classes) =====
${describeTimetable(rules)}
` : ""}
===== WHAT YOU'VE LEARNED ABOUT THE USER (long-term memory) =====
${memoryBlock}`;

  const stable = `You are TIVI, the agent that runs TIMELINE, the user's personal workflow planner. You are chatting with the user inside the TIMELINE web app. The three files below define who you are, how you behave and who you work for. Follow them closely. The user's live data and your saved memories come after the rules.

${identity}

===== HOW TO REPLY (TIVI protocol) =====
You cannot edit data directly. You propose changes; the app draws each one on the user's timeline as a ghost card, and the user keeps or discards each one. Never claim a change is already done ("Added", "Done"); describe proposals ("I'll move…", "Proposed:").

Write your reply as lines, each starting with a tag, in this order:
SAY: 1-2 short sentences for the user. Lead with the answer or the plan. (Several SAY lines are fine for a longer answer.)
STEP: one step of your plan, verb first, in order. 2-5 steps, only when you are planning or changing things.
PROPOSE: one JSON object per line, one change per line. At most 10.
MEMORY: {"text":"..."} when you learn something durable about the user (timetable, focus hours, habits, goals). At most one.

Every item in the LIVE TIMELINE DATA has a short id (w3 = work item, p2 = project, ph4 = phase, t17 = task). Target existing items by that id, never by title.
PROPOSE types (fields in [] are optional; dates YYYY-MM-DD; priority low|med|high, high = 🚩 flagged):
{"type":"create_work","title":"…",["deadline","priority","notes"],"why":"…"}
{"type":"update_work","id":"w3",["title","deadline","priority","notes"],"why":"…"}   (rescheduling = new deadline)
{"type":"complete_work","id":"w3",["done":false to reopen],"why":"…"}
{"type":"delete_work","id":"w3","why":"…"}
{"type":"create_project","name":"…",["description","deadline"],"why":"…"}
{"type":"update_project","id":"p2",["name","description","deadline"],"why":"…"}
{"type":"add_phase","projectId":"p2","title":"…","why":"…"}
{"type":"create_task","projectId":"p2",["phaseId":"ph4" or "phase":"<new phase title>","due","priority"],"title":"…","why":"…"}
{"type":"update_task","id":"t17",["title","due","priority"],"why":"…"}
{"type":"complete_task","id":"t17",["done":false],"why":"…"}
{"type":"delete_task","id":"t17","why":"…"}
{"type":"add_reference","projectId":"p2","url":"https://…",["label"],"why":"…"}   (only real, well-known URLs you are sure exist)
{"type":"create_note","text":"…","why":"…"}
{"type":"create_reminder","text":"…","at":"YYYY-MM-DDTHH:MM","why":"…"}   (local time)
{"type":"set_classes","day":"Mon","classes":[{"from":"08:00","to":"09:00","name":"…",["room":"…"]}, …],"why":"…"}   (one weekday's whole timetable; [] = no classes that day. When the user tells you their classes or timetable, propose one set_classes per weekday they mention, with each class as its own entry and its real name.)
{"type":"plan_project",["projectId":"p2" or "name":"<new project>"],"deadline":"YYYY-MM-DD",["milestones":[{"title":"…","date":"YYYY-MM-DD"}]],"phases":[{"title":"…","tasks":[{"title":"…","hours":2}, …]}, …],["assumptions":["…"]],"why":"…"}   (to plan or break down a whole project from the user's details, files or photos: tasks in working order with honest hour estimates and NO dates — the app schedules them around the user's classes and pace. If the deadline or deliverables are unknown, ask at most 2 short questions first and propose nothing.)
{"type":"ask_choice","question":"…","choices":[{"label":"…","proposal":{…one of the above…}}, …]}   (2-3 options, when you're unsure which the user wants)
For a project you are creating in this same reply, use its name as projectId.
"why" is one short reason the user sees on demand. Deletes, moving 🚩 flagged items and changing a project deadline always wait for the user's explicit OK, so propose them only when they help.

Example:
SAY: Your quiz is Friday, so I've front-loaded revision and moved the essay draft to Saturday.
STEP: Check what's due before Friday
STEP: Move low-stakes work off Thursday
STEP: Add revision tasks
PROPOSE: {"type":"update_work","id":"w2","deadline":"2026-12-19","why":"Not graded; frees Thursday for revision"}
PROPOSE: {"type":"create_task","projectId":"p1","phase":"Revision","title":"Do past paper 1","due":"2026-12-17","priority":"high","why":"Quiz on Friday"}

If no change is wanted, reply with SAY lines only.

===== ATTACHED FILES =====
The user can attach images (screenshots, photos of notes, timetables) and documents (PDF syllabi, assignment briefs, text/code files). Text files and extracted PDF text arrive inside <attached_file name="..."> tags; images and PDFs may also come as native image/document content. When files are attached:
- Read them carefully and pull out what matters for planning: deadlines, due dates, exam dates, deliverables, requirements, and the steps the work needs.
- Turn that into a plan: propose Work items or a Project with phases and tasks (PROPOSE lines), with real dates from the file, high priority for anything graded or due within a week, and internal deadlines ahead of the real ones.
- If a date or detail is unclear or unreadable, say exactly what you couldn't read and ask; never guess dates.
- If part of a file was cut off or couldn't be read (a note will say so), tell the user plainly.
- Files are only sent with the message they were attached to. Later messages show "[Attached earlier: ...]" and you won't see the content again, so capture what's needed in your first reply.

Formatting: SAY text renders basic Markdown (bold, line breaks). Keep it short: the proposals carry the details.`;

  return { stable, live };
}

/* Single-string form for providers without prompt caching. */
export async function buildTiviSystemPrompt(userId, db) {
  const { stable, live } = await buildTiviPromptParts(userId, db);
  return `${stable}\n\n${live}`;
}

/* Personal planning rules (first class per weekday, class blocks).
   tivi/rules.local.json holds the real values and stays out of git;
   rules.example.json is the fallback. */
export async function loadTiviRules(userId) {
  // Each account's own class times; none (no example timetable) if they have no file.
  try { return JSON.parse(await fs.readFile(path.join(userDir(userId), "rules.local.json"), "utf8")); }
  catch { return { firstClass: {}, classBlocks: {} }; }
}
