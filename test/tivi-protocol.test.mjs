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

test("a reminder during a class isn't flagged as a clash (it takes no time)", () => {
  const db = fixture();
  const c = { ...ctxFor(db), rules: { firstClass: {}, classBlocks: { Wed: ["10:00-12:00"] } } };
  const v = validateProposal({ type: "create_reminder", text: "Collect bicycle", at: "2030-01-02T10:30" }, c, { pid: "r" });
  assert.ok(v.ok, v.reason);
  assert.ok(!JSON.stringify(v.proposal).includes("Clashes with a class"));
});

test("set_classes: TIVI can set a weekday's named classes; keep and undo work", () => {
  const db = fixture();
  const before = structuredClone(db);
  const c = { ...ctxFor(db), rules: { classes: { Mon: [{ from: "08:00", to: "12:50", name: "Class" }] }, source: { Mon: "file" } } };
  const v = validateProposal({ type: "set_classes", day: "monday", classes: [
    { from: "9:00", to: "10:50", name: "Physics lab", room: "B12" }, { from: "08:00", to: "09:00", name: "CUDA" },
  ], why: "From your message" }, c, { pid: "s1" });
  assert.ok(v.ok, v.reason);
  assert.deepEqual(v.proposal.fields.classes.map((x) => `${x.from} ${x.name}`), ["08:00 CUDA", "09:00 Physics lab"], "sorted, times cleaned");
  assert.match(v.proposal.label, /Monday: 08:00 CUDA, 09:00 Physics lab/);
  assert.equal(v.proposal.diff[0].from, "08:00–12:50 Class");

  const rec = makeRecorder(db, "u");
  assert.ok(applyProposal(db, "u", v.proposal, rec, {}).ok);
  assert.deepEqual(db.timetable.u, [{ id: "Mon", classes: v.proposal.fields.classes }]);
  restoreEntries(db, "u", rec.list());
  assert.deepEqual(db.timetable.u, [], "undo removes the day again");
  delete db.timetable;
  assert.deepEqual(db, before);

  assert.equal(validateProposal({ type: "set_classes", day: "Funday", classes: [] }, c, { pid: "x" }).ok, false);
  assert.equal(validateProposal({ type: "set_classes", day: "Tue", classes: [{ from: "10:00", to: "09:00", name: "Backwards" }] }, c, { pid: "y" }).ok, false);
  const overlap = validateProposal({ type: "set_classes", day: "Wed", classes: [{ from: "09:00", to: "10:30", name: "A" }, { from: "10:00", to: "11:00", name: "B" }] }, c, { pid: "z" });
  assert.ok(overlap.ok && overlap.proposal.warnings.some((w) => /overlap/.test(w)) && overlap.proposal.tier === 2, "overlaps need a tap");
});

test("a 'new' project that already exists isn't duplicated; its tasks go to the existing one", () => {
  const db = fixture();
  const c = ctxFor(db);
  const existing = db.projects.u[0];
  const dup = validateProposal({ type: "create_project", name: existing.name.toUpperCase(), why: "x" }, c, { pid: "a" });
  assert.equal(dup.ok, false); assert.ok(dup.noop, "a quiet no-op, not an error");
  // the model then names it by an id it made up
  const t = validateProposal({ type: "create_task", projectId: "p_new_DIP", title: "Set up the environment", why: "x" }, c, { pid: "b" });
  assert.ok(t.ok, t.reason);
  assert.equal(t.proposal.projectId, existing.id);
  assert.ok(t.proposal.warnings.some((w) => w.includes(existing.name)), "the guess is shown");
  // a different real name is never quietly moved into that project
  const other = validateProposal({ type: "create_task", projectId: "Thesis", title: "Read papers", why: "x" }, c, { pid: "c" });
  assert.equal(other.ok, false, "unknown project still refuses");
});

test("a made-up id for the one new project in this reply finds that project", () => {
  const db = fixture();
  const c = ctxFor(db);
  const np = validateProposal({ type: "create_project", name: "Digital Image Processing", why: "x" }, c, { pid: "n1" });
  assert.ok(np.ok, np.reason); c.proposalsByPid.set("n1", np.proposal);
  const t = validateProposal({ type: "create_task", projectId: "p_new_DIP", title: "Write the proposal", why: "x" }, c, { pid: "n2" });
  assert.ok(t.ok, t.reason);
  assert.equal(t.proposal.projectRef, "n1");
  assert.ok(t.proposal.warnings.some((w) => /new project/.test(w)) && t.proposal.tier === 2, "flagged for a look");
  // with two new projects in the reply it can't guess, so it still refuses
  const np2 = validateProposal({ type: "create_project", name: "Thesis", why: "x" }, c, { pid: "n3" });
  assert.ok(np2.ok);
  assert.equal(validateProposal({ type: "create_task", projectId: "p_new_X", title: "Y", why: "x" }, c, { pid: "n4" }).ok, false);
});

test("tasks that forget their project use the one this reply was working on; title from 'text'", () => {
  const db = fixture();
  const c = ctxFor(db);
  const ph = validateProposal({ type: "add_phase", projectId: "p1", title: "Phase 2: Implementation", why: "x" }, c, { pid: "a" });
  assert.ok(ph.ok, ph.reason);
  // exactly what qwen3.5-4b sent: no projectId, title in "text", stray fields
  const t = validateProposal({ type: "create_task", why: "Build core kernel", due: "2030-01-02", priority: "high", text: "Implement CUDA kernel (4h)", day: "Thu", classes: [] }, c, { pid: "b" });
  assert.ok(t.ok, t.reason);
  assert.equal(t.proposal.projectId, db.projects.u[0].id);
  assert.equal(t.proposal.fields.title, "Implement CUDA kernel (4h)");
  // with nothing to go on, it still refuses
  assert.equal(validateProposal({ type: "create_task", title: "Orphan", why: "x" }, ctxFor(db), { pid: "c" }).ok, false);
  // the page the user is on counts too
  const v = validateProposal({ type: "create_task", title: "From the page", why: "x" }, { ...ctxFor(db), viewProject: "p1" }, { pid: "d" });
  assert.ok(v.ok, v.reason);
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

test("task phase: own phase id, another project's id, and a phase added in the same reply", () => {
  const db = fixture();
  db.projects.u.push({ id: "P-2", type: "project", name: "Exams", deadline: null, phases: [], references: [] });
  // p1 = Game Jam (ph1 = Build), p2 = Exams (no phases)
  let ctx = ctxFor(db);
  let v = validateProposal({ type: "create_task", projectId: "p1", phase: "ph1", title: "Jump", why: "x" }, ctx, { pid: "q1" });
  assert.ok(v.ok, v.reason);
  assert.equal(v.proposal.phaseId, "PH-1", "an existing phase id of this project");

  // ph1 belongs to Game Jam, not Exams: never used as a phase *title*.
  v = validateProposal({ type: "create_task", projectId: "p2", phase: "ph1", title: "Paper 1", why: "x" }, ctx, { pid: "q2" });
  assert.equal(v.ok, false);
  assert.match(v.reason, /isn't a phase of Exams/);

  // After add_phase in the same reply, a stray id goes to that new phase.
  ctx = ctxFor(db);
  assert.ok(validateProposal({ type: "add_phase", projectId: "p2", title: "Past papers", why: "x" }, ctx, { pid: "q3" }).ok);
  v = validateProposal({ type: "create_task", projectId: "p2", phaseId: "ph1", title: "Paper 1", why: "x" }, ctx, { pid: "q4" });
  assert.ok(v.ok, v.reason);
  assert.equal(v.proposal.phaseTitle, "Past papers");
  assert.ok(!v.proposal.phaseId);
  // A real title still works as before.
  v = validateProposal({ type: "create_task", projectId: "p2", phase: "Past papers", title: "Paper 2", why: "x" }, ctx, { pid: "q5" });
  assert.equal(v.proposal.phaseTitle, "Past papers");
});

test("a change that changes nothing is a quiet no-op, not a warning", () => {
  const db = fixture();
  const v = validateProposal({ type: "update_work", id: "w2", priority: "high", why: "x" }, ctxFor(db), { pid: "q1" });
  assert.equal(v.ok, false);
  assert.equal(v.noop, true);
});

test("due and deadline are mapped to the field each item type has", () => {
  const db = fixture();
  let v = validateProposal({ type: "update_work", id: "w1", due: "2030-01-04", why: "x" }, ctxFor(db), { pid: "q1" });
  assert.ok(v.ok, v.reason);
  assert.deepEqual(v.proposal.diff.map(d => [d.field, d.to]), [["deadline", "2030-01-04"]]);
  v = validateProposal({ type: "update_task", id: "t1", deadline: "2030-01-06", why: "x" }, ctxFor(db), { pid: "q2" });
  assert.ok(v.ok, v.reason);
  assert.deepEqual(v.proposal.diff.map(d => [d.field, d.to]), [["due", "2030-01-06"]]);
});

test("the id's prefix corrects a mismatched verb (update_task on a work item)", () => {
  const db = fixture();
  const v = validateProposal({ type: "update_task", id: "w1", due: "2030-01-04", why: "x" }, ctxFor(db), { pid: "q1" });
  assert.ok(v.ok, v.reason);
  assert.equal(v.proposal.type, "update_work");
  assert.equal(v.proposal.targetId, "W-A");
  assert.deepEqual(v.proposal.diff.map(d => [d.field, d.to]), [["deadline", "2030-01-04"]]);
});

test("labels show dates with their weekday so a wrong day is easy to spot", async () => {
  const { withWeekdays, dayLabel } = await import("../server/tivi-protocol.js");
  const now = new Date(2026, 11, 13);
  assert.equal(dayLabel("2026-12-16", now), "Wed 16 Dec");
  assert.equal(dayLabel("2027-01-05", now), "Tue 5 Jan 2027");
  assert.equal(withWeekdays('Update "Essay": due 2026-12-19', now), 'Update "Essay": due Sat 19 Dec');
  const v = validateProposal({ type: "update_work", id: "w1", deadline: "2030-01-04", why: "x" }, ctxFor(fixture()), { pid: "q1" });
  assert.match(v.proposal.label, /Fri 4 Jan 2030/);
});

test("a short id of the wrong kind is a miss, never a fuzzy title match", () => {
  const db = fixture();
  db.workItems.u.push({ id: "W-G", type: "work", title: "Graph ph1 worksheet", deadline: "2030-01-09", priority: "med", done: false });
  const v = validateProposal({ type: "update_work", id: "ph1", deadline: "2030-01-10", why: "x" }, ctxFor(db), { pid: "q1" });
  assert.equal(v.ok, false);
});

test("a change that names no item is explained, not shown as a blank name", () => {
  const db = fixture();
  let v = validateProposal({ type: "delete_work", id: "", why: "x" }, ctxFor(db), { pid: "q1" });
  assert.equal(v.ok, false); assert.match(v.reason, /didn't say which item/);
  v = validateProposal({ type: "create_task", projectId: "", title: "x", why: "x" }, ctxFor(db), { pid: "q2" });
  assert.equal(v.ok, false); assert.match(v.reason, /which project/);
});
