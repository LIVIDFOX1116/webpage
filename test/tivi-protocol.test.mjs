/* Unit tests for TIVI's line protocol, validation, apply and undo.
   Run: npm test */
import test from "node:test";
import assert from "node:assert/strict";
import {
  createLineParser, createThinkSplitter, buildAliases, validateProposal,
  applyProposal, makeRecorder, restoreEntries,
} from "../server/tivi-protocol.js";

function collect(chunks) {
  const out = { text: "", steps: [], proposals: [], memory: [], legacy: [] };
  const p = createLineParser({
    onText: (d) => { out.text += d; },
    onStep: (s) => out.steps.push(s),
    onProposal: (o) => out.proposals.push(o),
    onMemory: (m) => out.memory.push(m),
    onLegacyActions: (a) => out.legacy.push(...a),
  });
  chunks.forEach(c => p.push(c));
  p.end();
  return out;
}
const chunked = (s, n = 3) => s.match(new RegExp(`.{1,${n}}`, "gs"));

test("parses tagged lines from tiny chunks", () => {
  const reply = 'SAY: Moved two things.\nSTEP: Check deadlines\nSTEP: Move work\nPROPOSE: {"type":"update_work","id":"w1","deadline":"2030-01-02"}\nMEMORY: {"text":"Prefers evenings"}\n';
  const out = collect(chunked(reply, 2));
  assert.equal(out.text, "Moved two things.");
  assert.deepEqual(out.steps, ["Check deadlines", "Move work"]);
  assert.equal(out.proposals.length, 1);
  assert.equal(out.proposals[0].id, "w1");
  assert.equal(out.memory[0].text, "Prefers evenings");
});

test("SAY text streams before its line ends", () => {
  const seen = [];
  const p = createLineParser({ onText: (d) => seen.push(d), onStep() {}, onProposal() {}, onMemory() {}, onLegacyActions() {} });
  p.push("SAY: Hel");
  p.push("lo the");
  assert.equal(seen.join(""), "Hello the");
  p.push("re\n"); p.end();
  assert.equal(seen.join(""), "Hello there");
});

test("multi-line JSON, markdown-wrapped tags and untagged text", () => {
  const reply = '**SAY:** Hi there\nPlain line the model added\nPROPOSE: {"type":"create_note",\n  "text":"x"}\n- STEP: Do it\n';
  const out = collect([reply]);
  assert.equal(out.text, "Hi there\nPlain line the model added");
  assert.equal(out.proposals[0].text, "x");
  assert.deepEqual(out.steps, ["Do it"]);
});

test("legacy fenced actions block still works", () => {
  const reply = 'Sure.\n```actions\n[{"type":"create_work","title":"A"},{"type":"create_note","text":"B"},]\n```\n';
  const out = collect(chunked(reply, 5));
  assert.equal(out.text, "Sure.");
  assert.equal(out.legacy.length, 2);
});

test("unreadable proposal is reported, not dropped silently", () => {
  const out = collect(["PROPOSE: not json at all\n"]);
  assert.equal(out.proposals[0].invalid, true);
});

test("think splitter routes <think> content across chunk borders", () => {
  let text = "", think = "";
  const s = createThinkSplitter(t => { text += t; }, r => { think += r; });
  ["<thi", "nk>plan</th", "ink>SAY: ok"].forEach(c => s.push(c));
  s.end();
  assert.equal(think, "plan");
  assert.equal(text, "SAY: ok");
});

/* ─── validation + apply ─── */
function fixture() {
  return {
    users: { u: { id: "u" } },
    workItems: { u: [
      { id: "W-A", type: "work", title: "Essay draft", deadline: "2030-01-01", priority: "med", done: false },
      { id: "W-B", type: "work", title: "Lab report", deadline: "2030-01-03", priority: "high", done: false },
    ] },
    projects: { u: [{ id: "P-1", type: "project", name: "Game Jam", deadline: null, phases: [
      { id: "PH-1", title: "Build", order: 0, tasks: [{ id: "T-1", title: "Player movement", done: false, due: "2030-01-05", priority: "med" }] },
    ], references: [] }] },
    notes: { u: [] }, reminders: { u: [] },
  };
}
const ctxFor = (db) => ({ db, userId: "u", aliases: buildAliases("u", db), rules: { firstClass: {}, classBlocks: {} }, now: new Date(2029, 11, 30, 9), pendingProjects: new Map(), proposalsByPid: new Map() });

test("short ids resolve and diffs are computed", () => {
  const db = fixture();
  const v = validateProposal({ type: "update_work", id: "w1", deadline: "2030-01-04", why: "x" }, ctxFor(db), { pid: "q1" });
  assert.ok(v.ok, v.reason);
  assert.equal(v.proposal.targetId, "W-A");
  assert.deepEqual(v.proposal.diff.map(d => [d.field, d.from, d.to]), [["deadline", "2030-01-01", "2030-01-04"]]);
  assert.equal(v.proposal.tier, 1);
  assert.equal(v.proposal.ghost.oldDate, "2030-01-01");
});

test("fails closed on unknown ids, types and bad dates", () => {
  const db = fixture();
  assert.equal(validateProposal({ type: "update_task", id: "t99", due: "2030-01-01" }, ctxFor(db), { pid: "q" }).ok, false);
  assert.equal(validateProposal({ type: "launch_rocket" }, ctxFor(db), { pid: "q" }).ok, false);
  assert.equal(validateProposal({ type: "create_work", title: "x", deadline: "2030-02-30" }, ctxFor(db), { pid: "q" }).ok, false);
  assert.equal(validateProposal({ type: "update_work", id: "w1", deadline: "2030-01-01" }, ctxFor(db), { pid: "q" }).ok, false, "no-op change");
});

test("risk tiers: deletes, flagged moves, past dates and name matches need a tap", () => {
  const db = fixture();
  const c = ctxFor(db);
  assert.equal(validateProposal({ type: "delete_task", id: "t1" }, c, { pid: "a" }).proposal.tier, 2);
  assert.equal(validateProposal({ type: "update_work", id: "w2", deadline: "2030-01-09" }, c, { pid: "b" }).proposal.tier, 2);
  assert.equal(validateProposal({ type: "create_work", title: "x", deadline: "2029-01-01" }, c, { pid: "c" }).proposal.tier, 2);
  const legacy = validateProposal({ type: "update_work", title: "essay", deadline: "2030-01-04" }, c, { pid: "d" });
  assert.ok(legacy.ok, legacy.reason);
  assert.equal(legacy.proposal.targetId, "W-A");
  assert.equal(legacy.proposal.tier, 2);
  assert.equal(validateProposal({ type: "create_note", text: "hi" }, c, { pid: "e" }).proposal.tier, 1);
});

test("apply then undo restores every touched entity exactly", () => {
  const db = fixture();
  const before = structuredClone(db);
  const c = ctxFor(db);
  const props = [
    { type: "update_work", id: "w1", deadline: "2030-01-04", title: "Essay v2" },
    { type: "complete_task", id: "t1" },
    { type: "create_project", name: "Thesis" },
    { type: "create_task", projectId: "Thesis", phase: "Research", title: "Read papers" },
    { type: "delete_work", id: "w2" },
    { type: "create_reminder", text: "Go", at: "2030-01-02T18:00" },
  ].map((raw, i) => { const v = validateProposal(raw, c, { pid: `q${i + 1}` }); assert.ok(v.ok, v.reason); c.proposalsByPid.set(`q${i + 1}`, v.proposal); return v.proposal; });
  const rec = makeRecorder(db, "u");
  const created = {};
  for (const p of props) { const r = applyProposal(db, "u", p, rec, created); assert.ok(r.ok, r.error); if (r.createdId) created[p.pid] = r.createdId; }
  assert.equal(db.workItems.u.length, 1);
  assert.equal(db.projects.u[0].name, "Thesis");
  assert.equal(db.projects.u[0].phases[0].tasks[0].title, "Read papers");
  assert.equal(db.reminders.u.length, 1);
  restoreEntries(db, "u", rec.list());
  assert.deepEqual(db, before);
});

test("task into a new project fails cleanly if the project wasn't kept", () => {
  const db = fixture();
  const c = ctxFor(db);
  const proj = validateProposal({ type: "create_project", name: "Thesis" }, c, { pid: "q1" }).proposal;
  c.proposalsByPid.set("q1", proj);
  const task = validateProposal({ type: "create_task", projectId: "thesis", title: "Read" }, c, { pid: "q2" });
  assert.ok(task.ok, task.reason);
  const r = applyProposal(db, "u", task.proposal, makeRecorder(db, "u"), {});
  assert.ok(r.error);
});

test("ask_choice validates its options", () => {
  const db = fixture();
  const v = validateProposal({ type: "ask_choice", question: "When?", choices: [
    { label: "Tomorrow", proposal: { type: "update_task", id: "t1", due: "2029-12-31" } },
    { label: "Bogus", proposal: { type: "update_task", id: "t42", due: "2029-12-31" } },
  ] }, ctxFor(db), { pid: "q1" });
  assert.ok(v.ok, v.reason);
  assert.equal(v.proposal.choices.length, 1);
  assert.equal(v.proposal.tier, 2);
});
