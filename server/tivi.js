/* ════════════════════════════════════════
   TIVI -- the agent that runs TIMELINE.
   Builds the system prompt for the in-app assistant from TIVI's three
   identity files (tivi/SOUL.md, IDENTITY.md, USER.md) plus a detailed
   snapshot of the user's data. The files are re-read on every chat
   request, so editing them takes effect without restarting the server.
════════════════════════════════════════ */
import { promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TIVI_DIR = path.join(__dirname, "..", "tivi");
const TIVI_FILES = ["SOUL.md", "IDENTITY.md", "USER.md"];

export async function loadTiviIdentity() {
  const parts = await Promise.all(TIVI_FILES.map(async (f) => {
    try { return await fs.readFile(path.join(TIVI_DIR, f), "utf8"); }
    catch { return `(${f} not found in ${TIVI_DIR})`; }
  }));
  return TIVI_FILES.map((f, i) => `===== ${f} =====\n${parts[i].trim()}`).join("\n\n");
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
export function buildContextSummary(userId, db) {
  const projects = db.projects[userId] || [];
  const workItems = (db.workItems || {})[userId] || [];
  const notes = (db.notes || {})[userId] || [];
  const reminders = ((db.reminders || {})[userId] || []).filter(r => !r.fired);
  const today = localDate();

  let totalTasks = 0, doneTasks = 0, overdue = 0;
  const flag = (due, done) => (!done && due && due < today ? " ⚠OVERDUE" : "");

  const projLines = projects.map(p => {
    const lines = [`- PROJECT "${p.name}"${p.deadline ? ` (deadline ${p.deadline})` : ""}${p.description ? ` — ${p.description}` : ""}`];
    (p.phases || []).forEach(ph => {
      const pt = ph.tasks || [];
      lines.push(`  - Phase "${ph.title}" (${pt.filter(t => t.done).length}/${pt.length} done)`);
      pt.forEach(t => {
        totalTasks++;
        if (t.done) { doneTasks++; return; }
        if (t.due && t.due < today) overdue++;
        lines.push(`    - [ ] "${t.title}"${t.due ? ` due ${t.due}` : " (no due date)"} [${t.priority || "med"}]${flag(t.due, t.done)}`);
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
    openWork.push(`- [ ] "${w.title}"${w.deadline ? ` due ${w.deadline}` : " (no due date)"} [${w.priority || "med"}]${flag(w.deadline, w.done)}${w.notes ? ` — ${w.notes}` : ""}`);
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
export async function buildTiviPromptParts(userId, db) {
  const identity = await loadTiviIdentity();
  const context = buildContextSummary(userId, db);
  const mem = (db.memory || {})[userId] || [];
  const memoryBlock = mem.length ? mem.slice(-40).map(m => `- ${m.text}`).join("\n") : "(no saved memories yet)";

  const live = `===== LIVE TIMELINE DATA =====
${context}

===== WHAT YOU'VE LEARNED ABOUT THE USER (long-term memory) =====
${memoryBlock}`;

  const stable = `You are TIVI, the agent that runs TIMELINE, the user's personal workflow planner. You are chatting with the user inside the TIMELINE web app. The three files below define who you are, how you behave and who you work for. Follow them closely. The user's live data and your saved memories come after the rules.

${identity}

===== HOW TO CHANGE THINGS IN TIMELINE =====
You cannot edit data directly from this chat. When you want to create, plan, reschedule or update anything, you propose it and the app shows the user a preview with Confirm / Cancel. Never claim a change is already done.

To propose changes, end your reply with ONE fenced block containing a JSON array of actions (one action is fine, a whole day plan can be many):
\`\`\`actions
[
  {"type":"create_work","title":"...","deadline":"YYYY-MM-DD or null","priority":"low|med|high","notes":"..."},
  {"type":"create_task","project":"<project name>","phase":"<phase title, created if missing>","title":"...","due":"YYYY-MM-DD","priority":"high"}
]
\`\`\`
Action types:
- create_work {title, deadline?, priority?, notes?}
- update_work {title:"<existing work title>", new_title?, deadline?, priority?, notes?}   (use for rescheduling)
- complete_work {title, done}
- create_project {name, description?, deadline?}
- add_phase {project, title}
- create_task {project, phase?, title, due?, priority?}
- update_task {project, task:"<existing task title>", new_title?, due?, priority?}   (use for rescheduling)
- complete_task {project, task, done}
- add_reference {project, url, label?}   (only real, well-known URLs you are confident exist: official docs, repos, courses)
- create_note {text}
- create_reminder {text, at:"YYYY-MM-DDTHH:MM" local time}
Rules: use exact names from the LIVE TIMELINE DATA section. Dates are YYYY-MM-DD. Priority "high" marks a 🚩 flagged item. Only include an actions block when a change is actually wanted. Keep the visible text short and lead with the plan; the actions block carries the details. You cannot delete anything; if deletion is needed, tell the user to do it themselves. When you propose actions, describe them as proposals ("I'll add…", "Proposed:"), never as done ("Added", "Done", "Scheduled").

===== REMEMBERING THINGS =====
When you learn something durable about the user (timetable, focus hours, habits, preferences, goals, what blocks them), end your reply with:
\`\`\`memory
{"text":"short memory to remember"}
\`\`\`
At most one per reply. Use this especially to fill the "To learn" gaps listed in USER.md.

===== ATTACHED FILES =====
The user can attach images (screenshots, photos of notes, timetables) and documents (PDF syllabi, assignment briefs, text/code files). Text files and extracted PDF text arrive inside <attached_file name="..."> tags; images and PDFs may also come as native image/document content. When files are attached:
- Read them carefully and pull out what matters for planning: deadlines, due dates, exam dates, deliverables, requirements, and the steps the work needs.
- Turn that into a plan: propose Work items or a Project with phases and tasks in one actions block, with real dates from the file, high priority for anything graded or due within a week, and internal deadlines ahead of the real ones.
- If a date or detail is unclear or unreadable, say exactly what you couldn't read and ask; never guess dates.
- If part of a file was cut off or couldn't be read (a note will say so), tell the user plainly.
- Files are only sent with the message they were attached to. Later messages show "[Attached earlier: ...]" and you won't see the content again, so capture what's needed in your first reply.

Formatting: the chat panel renders basic Markdown (bold, lists, line breaks). Keep replies short and scannable.`;

  return { stable, live };
}

/* Single-string form for providers without prompt caching. */
export async function buildTiviSystemPrompt(userId, db) {
  const { stable, live } = await buildTiviPromptParts(userId, db);
  return `${stable}\n\n${live}`;
}
