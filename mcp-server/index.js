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

async function ensureSignedIn() {
  if (token) return;
  let res;
  try {
    res = await fetch(`${SERVER_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: TIMELINE_EMAIL, password: TIMELINE_PASSWORD }),
    });
  } catch (e) {
    console.error(`Couldn't reach the TIMELINE server at ${SERVER_URL}. Is it running? (npm start in the project root)`);
    process.exit(1);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`Sign-in failed: ${data.error || res.status}. Make sure you've signed up with this email in the app first.`);
    process.exit(1);
  }
  token = data.token;
}

/* ─── HELPERS ─── */
const today = () => new Date().toISOString().slice(0, 10);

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
const server = new McpServer({ name: "timeline-planner", version: "1.0.0" });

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
  "Add a new task to a project.",
  {
    project: z.string().describe("Name of the project to add the task to."),
    title: z.string().describe("Task title."),
    due: z.string().optional().describe("Due date as YYYY-MM-DD. Optional."),
    priority: z.enum(["low", "med", "high"]).optional().describe("Priority. Defaults to med."),
  },
  async ({ project, title, due, priority = "med" }) => {
    const projects = await fetchProjects();
    const p = findProject(projects, project);
    const newTask = { id: uid(), title, done: false, due: due || null, priority, doneAt: null };
    const phases = (p.phases && p.phases.length) ? [...p.phases] : [{ id: uid(), title: "Tasks", order: 0, tasks: [] }];
    phases[0] = { ...phases[0], tasks: [...(phases[0].tasks || []), newTask] };
    await api(`/api/projects/${p.id}`, { method: "PUT", body: { phases } });
    return text({ created: newTask, project: p.name, phase: phases[0].title });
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

/* ─── START ─── */
async function main() {
  await ensureSignedIn();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
main().catch(err => { console.error("Fatal error starting MCP server:", err); process.exit(1); });
