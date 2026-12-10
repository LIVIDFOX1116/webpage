#!/usr/bin/env node
/* ════════════════════════════════════════
   TIMELINE MCP SERVER
   Lets Claude read and update your TIMELINE planner data directly --
   talks to the same local server (server/index.js) the website
   itself uses, over plain HTTP to localhost, so changes appear on
   the site immediately and vice versa. No cloud backend involved.

   Auth: signs in with your own TIMELINE_EMAIL/TIMELINE_PASSWORD (from
   .env, never hard-coded) exactly like the website's login form does.
   The account must already exist -- sign up once in the app first.
════════════════════════════════════════ */
import { fileURLToPath } from "node:url";
import path from "node:path";
import { promises as fs } from "node:fs";
import dotenv from "dotenv";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

/* Load .env from this script's own directory, not process.cwd() --
   Claude Desktop/Code spawn this as a subprocess and may use a
   different working directory, which would otherwise make dotenv's
   default lookup silently find nothing. */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

const { TIMELINE_EMAIL, TIMELINE_PASSWORD } = process.env;
const SERVER_URL = process.env.TIMELINE_SERVER_URL || "http://localhost:4100";

function requireEnv(name, value) {
  if (!value) {
    console.error(`Missing required environment variable: ${name}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
}
requireEnv("TIMELINE_EMAIL", TIMELINE_EMAIL);
requireEnv("TIMELINE_PASSWORD", TIMELINE_PASSWORD);

let token = null;

async function api(pathname, { method = "GET", body } = {}, retry = true) {
  await ensureSignedIn();
  const res = await fetch(`${SERVER_URL}${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && retry) {
    token = null;
    await ensureSignedIn();
    return api(pathname, { method, body }, false);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request to ${pathname} failed (${res.status})`);
  return data;
}

/* Tools fire several API calls in parallel; share one in-flight sign-in
   instead of starting a login (and a db write) per call. */
let signingIn = null;
function ensureSignedIn() {
  if (token) return Promise.resolve();
  if (!signingIn) signingIn = doSignIn().finally(() => { signingIn = null; });
  return signingIn;
}
async function doSignIn() {
  let res;
  try {
    res = await fetch(`${SERVER_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: TIMELINE_EMAIL, password: TIMELINE_PASSWORD }),
    });
  } catch (e) {
    // Don't exit: Claude would mark the whole MCP server as failed. Surface
    // the problem on the tool call instead, so starting TIMELINE fixes it live.
    throw new Error(`Couldn't reach the TIMELINE server at ${SERVER_URL}. Start it first: run "npm start" in the TIMELINE folder.`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`TIMELINE sign-in failed: ${data.error || res.status}. Check TIMELINE_EMAIL/TIMELINE_PASSWORD in mcp-server/.env match your TIMELINE account.`);
  }
  token = data.token;
}

/* ─── TIVI IDENTITY ───
   The same tivi/*.md files the in-app assistant uses, read fresh on
   each call so edits apply immediately. */
const TIVI_DIR = path.join(__dirname, "..", "tivi");
async function loadTivi() {
  const files = ["SOUL.md", "IDENTITY.md", "USER.md"];
  const parts = await Promise.all(files.map(f =>
    fs.readFile(path.join(TIVI_DIR, f), "utf8").catch(() => `(${f} missing)`)));
  return files.map((f, i) => `===== ${f} =====\n${parts[i].trim()}`).join("\n\n");
}

/* ─── HELPERS ─── */
const today = () => {
  const d = new Date(), p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
async function fetchWorkItems() {
  const data = await api("/api/work-items");
  return data.workItems;
}
function findWork(items, query) {
  if (!query) throw new Error("Which work item? Please provide a title.");
  const q = query.trim().toLowerCase();
  const exact = items.filter(w => w.title.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  const partial = items.filter(w => w.title.toLowerCase().includes(q));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) throw new Error(`Multiple work items match "${query}": ${partial.map(w => w.title).join(", ")}. Be more specific.`);
  throw new Error(`No work item found matching "${query}". Open work: ${items.filter(w => !w.done).map(w => w.title).join(", ") || "(none)"}`);
}
function refType(url) {
  const lo = url.toLowerCase();
  if (/youtube\.com|youtu\.be|vimeo\.com/.test(lo)) return "video";
  if (lo.includes("figma.com")) return "figma";
  if (/github\.com|gitlab\.com/.test(lo)) return "github";
  if (/\.pdf|docs\.google|notion\.so|drive\.google/.test(lo)) return "doc";
  return "link";
}

function computeStatus(tasks) {
  if (!tasks.length) return "not-started";
  return tasks.some(t => !t.done) ? "in-progress" : "done";
}
function completion(tasks) {
  const total = tasks.length, done = tasks.filter(t => t.done).length;
  return { total, done, left: total - done, pct: total ? Math.round((done / total) * 100) : 0 };
}
/** Projects are now multi-phase (Phase 4) -- tasks live inside
 *  phases[].tasks, not directly on the project. */
function allTasks(p) {
  return (p.phases || []).flatMap(ph => ph.tasks || []);
}

async function fetchProjects() {
  const data = await api("/api/projects");
  return data.projects;
}

/** Find one project by id (exact) or name (case-insensitive exact, then substring).
 *  Throws a helpful error listing candidates when ambiguous or not found. */
function findProject(projects, query) {
  if (!query) throw new Error("Which project? Please provide a project name.");
  const byId = projects.find(p => p.id === query);
  if (byId) return byId;

  const q = query.trim().toLowerCase();
  const exact = projects.filter(p => p.name.toLowerCase() === q);
  if (exact.length === 1) return exact[0];

  const partial = projects.filter(p => p.name.toLowerCase().includes(q));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    throw new Error(`Multiple projects match "${query}": ${partial.map(p => p.name).join(", ")}. Be more specific.`);
  }
  const names = projects.map(p => p.name).join(", ") || "(no projects yet)";
  throw new Error(`No project found matching "${query}". Your projects: ${names}`);
}

/** Find one task across a project's phases by title (case-insensitive
 *  exact, then substring). Same disambiguation behavior as findProject.
 *  Returns {phaseIndex, taskIndex} so the caller can mutate phases[]
 *  in place and PUT the whole array back. */
function findTaskLocation(project, query) {
  if (!query) throw new Error("Which task? Please provide a task title.");
  const phases = project.phases || [];
  const q = query.trim().toLowerCase();
  const exact = [];
  const partial = [];
  const allTitles = [];
  phases.forEach((ph, pi) => {
    (ph.tasks || []).forEach((t, ti) => {
      allTitles.push(t.title);
      const title = t.title.toLowerCase();
      if (title === q) exact.push({ phaseIndex: pi, taskIndex: ti });
      else if (title.includes(q)) partial.push({ phaseIndex: pi, taskIndex: ti });
    });
  });
  const candidates = exact.length ? exact : partial;
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    const titles = candidates.map(c => `"${phases[c.phaseIndex].tasks[c.taskIndex].title}"`).join(", ");
    throw new Error(`Multiple tasks match "${query}": ${titles}. Be more specific.`);
  }
  const titles = allTitles.map(t => `"${t}"`).join(", ") || "(no tasks in this project)";
  throw new Error(`No task found matching "${query}". Tasks in this project: ${titles}`);
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function text(obj) {
  return { content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }] };
}

/* ─── SERVER ─── */
const server = new McpServer(
  { name: "timeline-planner", version: "2.0.0" },
  {
    instructions:
      "This server is TIMELINE, Vishu's planner, run by the agent TIVI. When working with it, act as TIVI: " +
      "call get_tivi_brief first to load TIVI's SOUL, IDENTITY and USER files plus the live data, then follow them " +
      "(Top 3 first, flag important items as high priority, no task left without a plan, ask before moving important items or deleting anything).",
  }
);

server.tool(
  "get_tivi_brief",
  "Load TIVI's identity (SOUL.md, IDENTITY.md, USER.md) plus a full snapshot of open work items, projects and reminders. Call this first in any planning conversation.",
  {},
  async () => {
    const [identity, projects, workItems, reminders] = await Promise.all([
      loadTivi(), fetchProjects(), fetchWorkItems(), api("/api/reminders").then(d => d.reminders).catch(() => []),
    ]);
    const t = today();
    const open = [];
    for (const p of projects) for (const ph of p.phases || []) for (const task of ph.tasks || []) {
      if (!task.done) open.push({ kind: "task", project: p.name, phase: ph.title, title: task.title, due: task.due, priority: task.priority, overdue: !!(task.due && task.due < t) });
    }
    for (const w of workItems) {
      if (!w.done) open.push({ kind: "work", title: w.title, due: w.deadline, priority: w.priority, notes: w.notes, overdue: !!(w.deadline && w.deadline < t) });
    }
    return text(`${identity}\n\n===== LIVE DATA (${new Date().toString()}) =====\n${JSON.stringify({
      projects: projects.map(p => ({ name: p.name, deadline: p.deadline, phases: (p.phases || []).map(ph => ph.title), references: (p.references || []).length })),
      open_items: open,
      upcoming_reminders: reminders.filter(r => !r.fired).map(r => ({ text: r.text, at: new Date(r.at).toString() })),
    }, null, 2)}`);
  }
);

server.tool(
  "list_projects",
  "List all projects in the TIMELINE planner, with their status, deadline, and completion percentage.",
  {},
  async () => {
    const projects = await fetchProjects();
    const result = projects.map(p => {
      const tasks = allTasks(p);
      const c = completion(tasks);
      return {
        id: p.id, name: p.name, description: p.description,
        status: computeStatus(tasks), deadline: p.deadline, pinned: p.pinned,
        total_tasks: c.total, done_tasks: c.done, pct_complete: c.pct,
      };
    });
    return text(result.length ? result : "No projects yet.");
  }
);

server.tool(
  "list_tasks",
  "List tasks, either across all projects or within one project. Can filter by status.",
  {
    project: z.string().optional().describe("Project name (or part of it) to filter to. Omit to list tasks across all projects."),
    status: z.enum(["all", "active", "done", "overdue"]).optional().describe("Filter by task status. Defaults to all."),
  },
  async ({ project, status = "all" }) => {
    const projects = await fetchProjects();
    const targets = project ? [findProject(projects, project)] : projects;
    const t = today();
    const rows = [];
    for (const p of targets) {
      for (const task of allTasks(p)) {
        if (status === "active" && task.done) continue;
        if (status === "done" && !task.done) continue;
        if (status === "overdue" && (task.done || !task.due || task.due >= t)) continue;
        rows.push({
          project: p.name, project_id: p.id, task_id: task.id,
          title: task.title, done: task.done, due: task.due, priority: task.priority,
        });
      }
    }
    return text(rows.length ? rows : "No matching tasks.");
  }
);

server.tool(
  "create_task",
  "Add a new task to a project, optionally into a named phase (the phase is created if it doesn't exist).",
  {
    project: z.string().describe("Name of the project to add the task to."),
    title: z.string().describe("Task title. Start with a verb; keep it under ~90 minutes of work."),
    phase: z.string().optional().describe("Phase title to put the task in. Omit to use the first phase."),
    due: z.string().optional().describe("Due date as YYYY-MM-DD. Optional."),
    priority: z.enum(["low", "med", "high"]).optional().describe("Priority. Defaults to med. 'high' = flagged."),
  },
  async ({ project, title, phase, due, priority = "med" }) => {
    const projects = await fetchProjects();
    const p = findProject(projects, project);
    const newTask = { id: uid(), title, done: false, due: due || null, priority, doneAt: null };
    const phases = (p.phases || []).map(ph => ({ ...ph, tasks: [...(ph.tasks || [])] }));
    let idx = phase ? phases.findIndex(ph => ph.title.toLowerCase() === phase.trim().toLowerCase()) : 0;
    if (idx < 0 || !phases.length) {
      phases.push({ id: uid(), title: phase ? phase.trim() : "Tasks", order: phases.length, tasks: [] });
      idx = phases.length - 1;
    }
    phases[idx].tasks.push(newTask);
    await api(`/api/projects/${p.id}`, { method: "PUT", body: { phases } });
    return text({ created: newTask, project: p.name, phase: phases[idx].title });
  }
);

server.tool(
  "update_task",
  "Change a task's title, due date, or priority.",
  {
    project: z.string().describe("Name of the project the task belongs to."),
    task: z.string().describe("Title (or part of it) of the task to update."),
    title: z.string().optional().describe("New title."),
    due: z.string().nullable().optional().describe("New due date as YYYY-MM-DD, or null to clear it."),
    priority: z.enum(["low", "med", "high"]).optional().describe("New priority."),
  },
  async ({ project, task, title, due, priority }) => {
    const projects = await fetchProjects();
    const p = findProject(projects, project);
    const { phaseIndex, taskIndex } = findTaskLocation(p, task);
    const phases = p.phases.map(ph => ({ ...ph, tasks: [...(ph.tasks || [])] }));
    const updated = { ...phases[phaseIndex].tasks[taskIndex] };
    if (title !== undefined) updated.title = title;
    if (due !== undefined) updated.due = due;
    if (priority !== undefined) updated.priority = priority;
    phases[phaseIndex].tasks[taskIndex] = updated;
    await api(`/api/projects/${p.id}`, { method: "PUT", body: { phases } });
    return text({ updated, project: p.name });
  }
);

server.tool(
  "complete_task",
  "Mark a task as done (or not done).",
  {
    project: z.string().describe("Name of the project the task belongs to."),
    task: z.string().describe("Title (or part of it) of the task to mark."),
    done: z.boolean().optional().describe("True to mark complete (default), false to mark incomplete again."),
  },
  async ({ project, task, done = true }) => {
    const projects = await fetchProjects();
    const p = findProject(projects, project);
    const { phaseIndex, taskIndex } = findTaskLocation(p, task);
    const phases = p.phases.map(ph => ({ ...ph, tasks: [...(ph.tasks || [])] }));
    phases[phaseIndex].tasks[taskIndex] = { ...phases[phaseIndex].tasks[taskIndex], done, doneAt: done ? Date.now() : null };
    await api(`/api/projects/${p.id}`, { method: "PUT", body: { phases } });
    return text({ task: phases[phaseIndex].tasks[taskIndex].title, done, project: p.name });
  }
);

server.tool(
  "log_progress",
  "Log a free-form progress note, optionally against a project and with a time spent -- e.g. \"spent 2 hours on the homepage redesign\". Shows up in the planner's Notes.",
  {
    description: z.string().describe("What you did, e.g. 'redesigned the homepage hero section'."),
    project: z.string().optional().describe("Project this relates to, if any."),
    duration: z.string().optional().describe("Time spent, as free text, e.g. '2 hours' or '45 min'."),
  },
  async ({ description, project, duration }) => {
    const parts = [];
    if (duration) parts.push(`⏱ ${duration}`);
    parts.push(description);
    if (project) parts.push(`(${project})`);
    const noteText = parts.join(" — ").replace(" — (", " (");
    const data = await api("/api/notes", { method: "POST", body: { text: noteText } });
    return text({ logged: data.note.text, at: new Date(data.note.at).toISOString() });
  }
);

server.tool(
  "get_progress_summary",
  "Get an overview of progress: totals, per-project completion, overdue tasks, and what's been completed recently.",
  {
    days: z.number().optional().describe("How many past days to include in 'recently completed'. Defaults to 7."),
  },
  async ({ days = 7 }) => {
    const projects = await fetchProjects();
    const t = today();
    const cutoff = Date.now() - days * 86400000;

    let totalTasks = 0, doneTasks = 0, overdue = 0;
    const perProject = [];
    const recentlyCompleted = [];

    for (const p of projects) {
      const tasks = allTasks(p);
      const c = completion(tasks);
      totalTasks += c.total; doneTasks += c.done;
      overdue += tasks.filter(x => !x.done && x.due && x.due < t).length;
      perProject.push({ name: p.name, status: computeStatus(tasks), pct_complete: c.pct, total_tasks: c.total, done_tasks: c.done, deadline: p.deadline });
      tasks.forEach(x => {
        if (x.done && x.doneAt && x.doneAt >= cutoff) {
          recentlyCompleted.push({ project: p.name, title: x.title, completed_at: new Date(x.doneAt).toISOString() });
        }
      });
    }
    recentlyCompleted.sort((a, b) => new Date(b.completed_at) - new Date(a.completed_at));

    return text({
      projects: projects.length,
      total_tasks: totalTasks,
      done_tasks: doneTasks,
      remaining_tasks: totalTasks - doneTasks,
      overdue_tasks: overdue,
      overall_pct_complete: totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0,
      per_project: perProject,
      recently_completed: recentlyCompleted,
      recently_completed_window_days: days,
    });
  }
);

/* ─── TIVI TOOLS: projects, work items, references, reminders ─── */
server.tool(
  "create_project",
  "Create a new multi-phase project.",
  {
    name: z.string().describe("Project name."),
    description: z.string().optional(),
    deadline: z.string().optional().describe("YYYY-MM-DD"),
  },
  async ({ name, description, deadline }) => {
    const data = await api("/api/projects", { method: "POST", body: { name, description, deadline } });
    return text({ created: data.project.name, id: data.project.id });
  }
);

server.tool(
  "add_phase",
  "Add a phase (e.g. 'Design', 'Build', 'Launch') to a project.",
  { project: z.string(), title: z.string() },
  async ({ project, title }) => {
    const p = findProject(await fetchProjects(), project);
    const phases = [...(p.phases || [])];
    if (phases.some(ph => ph.title.toLowerCase() === title.trim().toLowerCase())) return text(`Phase "${title}" already exists in ${p.name}.`);
    phases.push({ id: uid(), title: title.trim(), order: phases.length, tasks: [] });
    await api(`/api/projects/${p.id}`, { method: "PUT", body: { phases } });
    return text({ added_phase: title, project: p.name });
  }
);

server.tool(
  "add_reference",
  "Attach a resource link (docs, tutorial, repo, video) to a project's References panel.",
  { project: z.string(), url: z.string().describe("Full URL."), label: z.string().optional() },
  async ({ project, url, label }) => {
    const p = findProject(await fetchProjects(), project);
    let u = url.trim();
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    const lbl = label || new URL(u).hostname.replace("www.", "");
    const yt = u.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
    const references = [...(p.references || []), { id: uid(), url: u, label: lbl, type: refType(u), ytId: yt ? yt[1] : null, addedAt: Date.now() }];
    await api(`/api/projects/${p.id}`, { method: "PUT", body: { references } });
    return text({ added: lbl, url: u, project: p.name });
  }
);

server.tool(
  "list_work_items",
  "List standalone Work items (quick chores/small tasks).",
  { status: z.enum(["all", "active", "done", "overdue"]).optional() },
  async ({ status = "active" }) => {
    const t = today();
    const rows = (await fetchWorkItems()).filter(w =>
      status === "all" ? true : status === "done" ? w.done : status === "overdue" ? (!w.done && w.deadline && w.deadline < t) : !w.done);
    return text(rows.length ? rows.map(w => ({ title: w.title, deadline: w.deadline, priority: w.priority, done: w.done, notes: w.notes })) : "No matching work items.");
  }
);

server.tool(
  "create_work_item",
  "Add a standalone Work item (a quick chore or small task, under ~90 min).",
  {
    title: z.string(),
    deadline: z.string().optional().describe("YYYY-MM-DD"),
    priority: z.enum(["low", "med", "high"]).optional(),
    notes: z.string().optional(),
  },
  async ({ title, deadline, priority = "med", notes }) => {
    const data = await api("/api/work-items", { method: "POST", body: { title, deadline, priority, notes } });
    return text({ created: data.workItem });
  }
);

server.tool(
  "update_work_item",
  "Change a Work item's title, deadline, priority or notes (use for rescheduling).",
  {
    title: z.string().describe("Existing title (or part of it)."),
    new_title: z.string().optional(),
    deadline: z.string().nullable().optional().describe("YYYY-MM-DD, or null to clear."),
    priority: z.enum(["low", "med", "high"]).optional(),
    notes: z.string().optional(),
  },
  async ({ title, new_title, deadline, priority, notes }) => {
    const w = findWork(await fetchWorkItems(), title);
    const patch = {};
    if (new_title !== undefined) patch.title = new_title;
    if (deadline !== undefined) patch.deadline = deadline;
    if (priority !== undefined) patch.priority = priority;
    if (notes !== undefined) patch.notes = notes;
    await api(`/api/work-items/${w.id}`, { method: "PUT", body: patch });
    return text({ updated: w.title, ...patch });
  }
);

server.tool(
  "complete_work_item",
  "Mark a Work item done (or not done).",
  { title: z.string(), done: z.boolean().optional() },
  async ({ title, done = true }) => {
    const w = findWork(await fetchWorkItems(), title);
    await api(`/api/work-items/${w.id}`, { method: "PUT", body: { done, completedAt: done ? Date.now() : null } });
    return text({ work: w.title, done });
  }
);

server.tool(
  "create_reminder",
  "Set a reminder. It fires as a notification in TIMELINE (while the app is open in a browser).",
  {
    text: z.string().describe("What to remind about."),
    at: z.string().describe("Local date-time, YYYY-MM-DDTHH:MM."),
  },
  async ({ text: msg, at }) => {
    const when = new Date(at).getTime();
    if (Number.isNaN(when)) throw new Error(`Couldn't read time "${at}". Use YYYY-MM-DDTHH:MM.`);
    const data = await api("/api/reminders", { method: "POST", body: { text: msg, at: when } });
    return text({ reminder: data.reminder.text, at: new Date(data.reminder.at).toString() });
  }
);

server.tool(
  "list_reminders",
  "List upcoming (not yet fired) reminders.",
  {},
  async () => {
    const { reminders } = await api("/api/reminders");
    const up = reminders.filter(r => !r.fired).sort((a, b) => a.at - b.at);
    return text(up.length ? up.map(r => ({ text: r.text, at: new Date(r.at).toString() })) : "No upcoming reminders.");
  }
);

/* ─── TIVI PROMPTS (show up as slash-commands in Claude) ─── */
server.prompt(
  "plan_my_day",
  "TIVI builds today's plan: Top 3, flagged items first, schedule around fixed commitments.",
  async () => ({
    messages: [{ role: "user", content: { type: "text", text:
      "Act as TIVI. Call get_tivi_brief, then plan my day: give me the Top 3 first, then the rest in priority order. " +
      "Give an ordered list per day (no time slots for tasks); classes keep their fixed times, and add check-in/review steps for project work. " +
      "Make sure every open item has a plan of action or a deliberate park date. Propose any changes, and after I approve, apply them with the tools." } }],
  })
);
server.prompt(
  "evening_review",
  "TIVI reviews today: what got done, what slipped, and a new plan for every leftover.",
  async () => ({
    messages: [{ role: "user", content: { type: "text", text:
      "Act as TIVI. Call get_tivi_brief and get_progress_summary with days=1, then run my evening review: wins first, then what slipped. " +
      "Reschedule low-stakes leftovers yourself. For any important or flagged leftover, ask me what blocked it before replanning. End with tomorrow's Top 3." } }],
  })
);

/* ─── START ─── */
async function main() {
  // Sign-in happens lazily on the first tool call (see api()), so the MCP
  // server connects even if TIMELINE isn't running yet.
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
main().catch(err => { console.error("Fatal error starting MCP server:", err); process.exit(1); });
