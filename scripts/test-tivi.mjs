#!/usr/bin/env node
/* ════════════════════════════════════════
   TIVI test harness -- sends a fixed set of prompts to /api/chat and
   reports how the current AI provider/model handles them.

   Usage:  node scripts/test-tivi.mjs [label]
   Login comes from TIMELINE_EMAIL / TIMELINE_PASSWORD (environment
   variables first, then mcp-server/.env). TIMELINE_SERVER_URL is optional
   (default http://localhost:4100).

   Read-only: it never applies the proposed actions. The only write is the
   login session, which is removed again (logout) at the end.
════════════════════════════════════════ */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PROMPTS = [
  "Add a task to email my TA tomorrow, high priority",
  "Plan my day",
  "What's due this week?",
  "Break the Game Jam project into phases and tasks",
  "I have a quiz on Friday, help me prepare",
];
const TIMEOUT_MS = 300_000; // a hung model shouldn't hang the harness forever

function readEnvFile(path) {
  try {
    const out = {};
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
    return out;
  } catch { return {}; }
}

const fileEnv = readEnvFile(join(ROOT, "mcp-server", ".env"));
const env = (k) => process.env[k] || fileEnv[k];
const BASE = (env("TIMELINE_SERVER_URL") || "http://localhost:4100").replace(/\/+$/, "");
const EMAIL = env("TIMELINE_EMAIL");
const PASSWORD = env("TIMELINE_PASSWORD");
if (!EMAIL || !PASSWORD) {
  console.error("Set TIMELINE_EMAIL and TIMELINE_PASSWORD (env vars or mcp-server/.env).");
  process.exit(1);
}

async function api(path, { token, body, method } = {}) {
  // Explicit timer: it covers reading the body too, not just the headers.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error(`timed out after ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS);
  try {
    const res = await fetch(BASE + path, {
      method: method || (body ? "POST" : "GET"),
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}
    return { status: res.status, data };
  } finally { clearTimeout(timer); }
}

/* Same rule as parseAiReply() in public/index.html. */
function checkActions(text) {
  const m = (text || "").match(/```actions\s*([\s\S]*?)```/);
  if (!m) return { present: false, valid: false, count: 0 };
  try {
    const parsed = JSON.parse(m[1].trim());
    const list = Array.isArray(parsed) ? parsed : parsed && parsed.type ? [parsed] : [];
    return { present: true, valid: list.length > 0 && list.every(a => a && a.type), count: list.length };
  } catch { return { present: true, valid: false, count: 0 }; }
}

let login;
try { login = await api("/api/auth/login", { body: { email: EMAIL, password: PASSWORD } }); }
catch (e) { console.error(`Couldn't reach TIMELINE at ${BASE}: ${e.message}. Is "npm start" running?`); process.exit(1); }
if (login.status !== 200 || !login.data.token) {
  console.error(`Login failed (${login.status}): ${login.data.error || "no token"}`);
  process.exit(1);
}
const token = login.data.token;
const prefs = login.data.user?.prefs || {};
const label = process.argv[2] || "run";
console.log(`TIMELINE ${BASE} · provider ${prefs.aiProvider || "(default)"} · model ${prefs.aiModel || "(auto)"} · label "${label}"\n`);

const results = [];
for (const [i, prompt] of PROMPTS.entries()) {
  process.stdout.write(`[${i + 1}/${PROMPTS.length}] ${prompt} ... `);
  const t0 = Date.now();
  let status = 0, text = "", error = null;
  try {
    const r = await api("/api/chat", { token, body: { message: prompt, history: [] } });
    status = r.status;
    text = r.data.text || "";
    error = r.data.error || null;
  } catch (e) { error = (e.cause && e.cause.message) || e.message; }
  const ms = Date.now() - t0;
  const actions = checkActions(text);
  results.push({ prompt, ms, status, length: text.length, actions, error, preview: (text || error || "").slice(0, 200), text });
  console.log(`${(ms / 1000).toFixed(1)}s, ${status}`);
}

await api("/api/auth/logout", { token, body: {} }).catch(() => {});

const yn = (b) => (b ? "yes" : "no");
console.log("\n#  time(s)  HTTP  chars  actions  valid  first 200 chars");
for (const [i, r] of results.entries()) {
  const preview = r.preview.replace(/\s+/g, " ");
  console.log(
    `${String(i + 1).padEnd(2)} ${(r.ms / 1000).toFixed(1).padStart(7)}  ${String(r.status).padEnd(4)}  ${String(r.length).padStart(5)}  ` +
    `${yn(r.actions.present).padEnd(7)}  ${yn(r.actions.valid).padEnd(5)}  ${preview}`
  );
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(ROOT, "scripts", "test-results");
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `${stamp}-${label.replace(/[^\w-]/g, "_")}.json`);
writeFileSync(outFile, JSON.stringify({ label, at: new Date().toISOString(), base: BASE, provider: prefs.aiProvider, model: prefs.aiModel, results }, null, 2));
console.log(`\nFull replies saved to ${outFile}`);
