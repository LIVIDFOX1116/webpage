/* ════════════════════════════════════════
   SHARED DATA LAYER for the agent API (Vercel serverless functions)
   Same business logic as mcp-server/index.js, ported so both the
   local MCP server and this remote HTTP API stay consistent.
════════════════════════════════════════ */
import { createClient } from "@supabase/supabase-js";

// Public values -- same as supabase-config.js, safe to inline (RLS, not
// secrecy, is what protects this project's data).
const SUPABASE_URL = "https://tyfsfedvledftfxqmlac.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_eV6PMZyPc1b3QR_0u56n-g_zjursN0r";

let cachedClient = null;
let cachedAt = 0;
const SESSION_REUSE_MS = 30 * 60 * 1000; // reuse within a warm invocation

/** Signs in as TIMELINE_EMAIL/TIMELINE_PASSWORD (Vercel env vars, never
 *  hard-coded) so every call is scoped by RLS to that one account --
 *  same approach as the local MCP server, deliberately not using the
 *  more powerful service_role key here. */
export async function getClient() {
  const now = Date.now();
  if (cachedClient && now - cachedAt < SESSION_REUSE_MS) return cachedClient;
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { error } = await sb.auth.signInWithPassword({
    email: process.env.TIMELINE_EMAIL,
    password: process.env.TIMELINE_PASSWORD,
  });
  if (error) throw new Error(`Supabase sign-in failed: ${error.message}`);
  cachedClient = sb;
  cachedAt = now;
  return sb;
}

export function computeStatus(tasks) {
  if (!tasks.length) return "not-started";
  return tasks.some(t => !t.done) ? "in-progress" : "done";
}
export function completion(tasks) {
  const total = tasks.length, done = tasks.filter(t => t.done).length;
  return { total, done, left: total - done, pct: total ? Math.round((done / total) * 100) : 0 };
}

export async function fetchProjects(sb) {
  const { data, error } = await sb.from("projects").select("*").order("created_at", { ascending: false });
  if (error) throw new Error(`Couldn't load projects: ${error.message}`);
  return data;
}

export function findProject(projects, query) {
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

export function findTaskIndex(tasks, query) {
  if (!query) throw new Error("Which task? Please provide a task title.");
  const q = query.trim().toLowerCase();
  const exact = [];
  const partial = [];
  tasks.forEach((t, i) => {
    const title = t.title.toLowerCase();
    if (title === q) exact.push(i);
    else if (title.includes(q)) partial.push(i);
  });
  const candidates = exact.length ? exact : partial;
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    const titles = candidates.map(i => `"${tasks[i].title}"`).join(", ");
    throw new Error(`Multiple tasks match "${query}": ${titles}. Be more specific.`);
  }
  const titles = tasks.map(t => `"${t.title}"`).join(", ") || "(no tasks in this project)";
  throw new Error(`No task found matching "${query}". Tasks in this project: ${titles}`);
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
