/* End-to-end test of a TIVI turn against the real server, using the
   scripted mock provider (TIVI_MOCK=1) and a throwaway data folder. */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4300 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
let server, dataDir, token;

async function api(path, { method, body } = {}) {
  const res = await fetch(BASE + path, {
    method: method || (body ? "POST" : "GET"),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function streamTurn(message) {
  const res = await fetch(BASE + "/api/tivi/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message, history: [] }),
  });
  assert.equal(res.status, 200);
  const raw = await res.text();
  return raw.split("\n\n").filter(b => b.includes("data:")).map(b => JSON.parse(b.split("\n").find(l => l.startsWith("data:")).slice(5)));
}

test.before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "timeline-test-"));
  server = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), TIMELINE_DATA_DIR: dataDir, TIVI_MOCK: "1", TIVI_MOCK_FAST: "1", TIVI_SECRET: "test-secret-test-secret" },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + "/api/health")).ok) break; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 100));
  }
  const s = await api("/api/auth/signup", { body: { email: "t@example.com", password: "secret12", displayName: "T" } });
  token = s.data.token;
  await api("/api/work-items", { body: { title: "Essay draft", deadline: "2030-01-01" } });
  const p = await api("/api/projects", { body: { name: "Game Jam" } });
  await api(`/api/projects/${p.data.project.id}`, { method: "PUT", body: { phases: [{ id: "ph", title: "Build", order: 0, tasks: [{ id: "tk", title: "Player movement", done: false, due: null, priority: "med" }] }] } });
});

test.after(() => { server?.kill(); rmSync(dataDir, { recursive: true, force: true }); });

test("a streamed turn: status, text, plan, validated proposals, then apply / undo / restore", async () => {
  const events = await streamTurn("plan my week");
  const types = events.map(e => e.type);
  assert.equal(types[0], "RUN_STARTED");
  assert.equal(types.at(-1), "RUN_FINISHED");
  assert.ok(types.includes("STATUS"));
  assert.ok(types.includes("REASONING_MESSAGE_CONTENT"));
  assert.ok(types.indexOf("TEXT_MESSAGE_CONTENT") < types.indexOf("PROPOSAL_ADDED"), "text streams before proposals");
  const text = events.filter(e => e.type === "TEXT_MESSAGE_CONTENT").map(e => e.delta).join("");
  assert.match(text, /lighter week/);
  const plan = events.filter(e => e.type === "STATE_SNAPSHOT").at(-1).plan;
  assert.equal(plan.length, 3);
  assert.ok(plan.every(s => s.status === "completed"));

  const proposals = events.filter(e => e.type === "PROPOSAL_ADDED").map(e => e.proposal);
  assert.deepEqual(proposals.map(p => p.type), ["update_work", "create_work", "create_task", "delete_task", "create_reminder"]);
  assert.equal(events.filter(e => e.type === "PROPOSAL_DROPPED").length, 1, "the bad id is dropped");
  const del = proposals.find(p => p.type === "delete_task");
  assert.equal(del.tier, 2);
  const turnId = events[0].turnId;

  // Approval is bound to the exact proposal.
  const tampered = await api("/api/tivi/apply", { body: { turnId, items: [{ pid: proposals[0].pid, hash: "nope" }] } });
  assert.equal(tampered.data.applied.length, 0);

  // Accept all tier-1 proposals.
  const tier1 = proposals.filter(p => p.tier === 1);
  const applied = await api("/api/tivi/apply", { body: { turnId, items: tier1.map(p => ({ pid: p.pid, hash: p.hash })) } });
  assert.equal(applied.status, 200);
  assert.deepEqual(applied.data.applied, tier1.map(p => p.pid));
  let work = (await api("/api/work-items")).data.workItems;
  assert.ok(work.some(w => w.title === "Focus block: revision"));
  const essay = work.find(w => w.title === "Essay draft");
  assert.notEqual(essay.deadline, "2030-01-01");
  const project = (await api("/api/projects")).data.projects[0];
  assert.ok(project.phases.some(ph => ph.title === "Polish"));

  // Undo the batch: everything is back.
  const undo = await api("/api/tivi/undo", { body: { batchId: applied.data.batchId } });
  assert.equal(undo.status, 200);
  work = (await api("/api/work-items")).data.workItems;
  assert.deepEqual(work.map(w => [w.title, w.deadline]), [["Essay draft", "2030-01-01"]]);
  assert.equal((await api("/api/reminders")).data.reminders.length, 0);

  // Reject the delete; apply one item again and restore the whole turn.
  await api("/api/tivi/reject", { body: { turnId, pids: [del.pid] } });
  const again = await api("/api/tivi/apply", { body: { turnId, items: [{ pid: proposals[1].pid, hash: proposals[1].hash }] } });
  assert.deepEqual(again.data.applied, [proposals[1].pid]);
  const restored = await api("/api/tivi/restore-turn", { body: { turnId } });
  assert.equal(restored.status, 200);
  assert.equal((await api("/api/work-items")).data.workItems.length, 1);

  const logEvents = (await api("/api/tivi/log")).data.log.map(l => l.event);
  for (const e of ["turn", "applied", "undone", "rejected", "restored_turn"]) assert.ok(logEvents.includes(e), `log has ${e}`);
});

test("honesty helpers: change claims and date facts", async () => {
  const { claimsChange, dateHelp } = await import("../server/tivi-routes.js");
  assert.equal(claimsChange("Done. I've moved the CUDA kickoff to Wednesday."), true);
  assert.equal(claimsChange("I added two focus blocks."), true);
  assert.equal(claimsChange("Keep this draft and I'll move it."), false);
  assert.equal(claimsChange("Three things are slipping."), false);
  const h = dateHelp({ classBlocks: { Mon: ["08:00-12:50"] } }, new Date(2026, 11, 14, 9));
  assert.equal(h.today, "Monday 2026-12-14");
  assert.deepEqual(h.classesToday, ["08:00-12:50"]);
  assert.equal(h.week[0], "Tue 2026-12-15 (no classes)");
  assert.equal(h.week[1], "Wed 2026-12-16 (no classes)");
  assert.equal(h.week[6], "Mon 2026-12-21 (classes 08:00-12:50)");
});

test("undo never erases a later edit, and a discarded change can't be kept", async () => {
  const events = await streamTurn("Plan my week");
  const proposals = events.filter(e => e.type === "PROPOSAL_ADDED").map(e => e.proposal);
  const turnId = events.find(e => e.type === "RUN_FINISHED").turnId;
  const move = proposals.find(p => p.type === "update_work");
  const other = proposals.find(p => p !== move && p.tier !== 2 && p.type !== "ask_choice");
  assert.ok(move && other, "mock turn offers an update and another change");

  // Keep the update, then edit the same item by hand: undo must refuse.
  const applied = await api("/api/tivi/apply", { body: { turnId, items: [{ pid: move.pid, hash: move.hash }] } });
  assert.deepEqual(applied.data.applied, [move.pid]);
  const essay = (await api("/api/work-items")).data.workItems.find(w => w.id === move.targetId);
  await api(`/api/work-items/${essay.id}`, { method: "PUT", body: { title: "Essay draft v2" } });
  const undo = await api("/api/tivi/undo", { body: { batchId: applied.data.batchId } });
  assert.equal(undo.status, 409);
  assert.match(undo.data.error, /Can't undo/);
  const after = (await api("/api/work-items")).data.workItems.find(w => w.id === essay.id);
  assert.equal(after.title, "Essay draft v2", "the later edit survived");

  // Discard another change, then try to keep it (a stale second tab): refused.
  await api("/api/tivi/reject", { body: { turnId, pids: [other.pid] } });
  const stale = await api("/api/tivi/apply", { body: { turnId, items: [{ pid: other.pid, hash: other.hash }] } });
  assert.deepEqual(stale.data.applied, []);
  assert.match(stale.data.failed[0].error, /discarded/);
});
