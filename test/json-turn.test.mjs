import { test } from "node:test";
import assert from "node:assert/strict";
import { turnSchema, createJsonTurnAdapter } from "../server/providers/json-turn.js";
import { createLineParser } from "../server/tivi-protocol.js";

/* Run a JSON reply through adapter → line parser, in random-sized chunks
   like a token stream, and collect what the parser sees. */
function run(json, seed = 7) {
  const got = { text: "", steps: [], proposals: [], memory: [], deltas: 0 };
  const parser = createLineParser({
    onText: (d) => { got.text += d; got.deltas++; },
    onStep: (s) => got.steps.push(s),
    onProposal: (p) => got.proposals.push(p),
    onMemory: (m) => got.memory.push(m),
    onLegacyActions: () => assert.fail("no legacy actions expected"),
  });
  const adapter = createJsonTurnAdapter((s) => parser.push(s));
  let r = seed;
  for (let i = 0; i < json.length;) {
    r = (r * 1103515245 + 12345) % 2147483648;
    const n = 1 + (r % 6);
    adapter.push(json.slice(i, i + n));
    i += n;
  }
  adapter.end(); parser.end();
  return got;
}

test("structured turn: steps, streamed say, proposals and memory reach the line parser", () => {
  const reply = {
    steps: ["Check what's due before Friday", "Move low-stakes work off Thursday"],
    say: "Your quiz is **Friday**, so I've front-loaded revision.\nThe essay moves to Saturday — \"draft\" only.",
    proposals: [
      { type: "update_work", id: "w2", deadline: "2026-12-19", why: "Not graded" },
      { type: "create_task", projectId: "p1", phase: "Revision", title: "Past paper 1 {hard}", due: "2026-12-17", priority: "high", why: "Quiz Friday" },
      { type: "complete_task", id: "t3", done: false, why: "Reopen" },
      { type: "ask_choice", question: "Which day?", choices: [
        { label: "Sat", proposal: { type: "update_work", id: "w1", deadline: "2026-12-19", why: "a" } },
        { label: "Sun", proposal: { type: "update_work", id: "w1", deadline: "2026-12-20", why: "b" } },
      ] },
    ],
    memory: "Studies best before noon ☀",
  };
  for (const seed of [1, 7, 42, 99]) {
    const got = run(JSON.stringify(reply, null, seed % 2 ? 0 : 2), seed);
    assert.deepEqual(got.steps, reply.steps);
    assert.equal(got.text.replace(/\n+/g, "\n").trim(), reply.say);
    assert.ok(got.deltas > 3, "say streams in pieces");
    assert.deepEqual(got.proposals, reply.proposals);
    assert.deepEqual(got.memory, [{ text: reply.memory }]);
  }
});

test("structured turn: empty steps and proposals, no memory", () => {
  const got = run(JSON.stringify({ steps: [], say: "Nothing is due today.", proposals: [] }));
  assert.deepEqual(got.steps, []);
  assert.equal(got.text.trim(), "Nothing is due today.");
  assert.deepEqual(got.proposals, []);
  assert.deepEqual(got.memory, []);
});

test("schema: existing-item ids are limited to the live short ids", () => {
  const aliases = { byAlias: { w1: {}, w2: {}, p1: {}, ph1: {}, t1: {} } };
  const s = turnSchema(aliases);
  const change = s.properties.proposals.items.anyOf[0];
  assert.deepEqual(change.properties.id.enum, ["w1", "w2", "p1", "ph1", "t1"]);
  assert.equal(change.properties.phaseId, undefined, "phase is one field: id or new title");
  assert.equal(change.properties.phase.type, "string");
  assert.equal(change.additionalProperties, false);
  assert.deepEqual(s.required, ["steps", "proposals", "say"]);
  assert.deepEqual(Object.keys(s.properties), ["steps", "proposals", "say", "memory"], "say is generated after the proposals");
  assert.equal(s.properties.proposals.maxItems, 10);
  // With no data yet, ids fall back to a plain string (an empty enum is invalid).
  const empty = turnSchema({ byAlias: {} }).properties.proposals.items.anyOf[0];
  assert.deepEqual(empty.properties.id, { type: "string" });
});

test("live ids are scrubbed from the streamed answer, other words untouched", () => {
  let out = "";
  const a = createJsonTurnAdapter((s) => (out += s), { ids: ["w4", "t2"] });
  const json = JSON.stringify({ steps: [], proposals: [], say: "Pay the fee (w4) and finish t2 now; w9 and the t2000 GPU stay." });
  for (const c of json.match(/.{1,3}/g)) a.push(c);
  a.end();
  assert.equal(out, "SAY: Pay the fee and finish now; w9 and the t2000 GPU stay.\n");
});

test("scrubbing an id inside bold keeps the Markdown intact", () => {
  let out = "";
  const a = createJsonTurnAdapter((s) => (out += s), { ids: ["w2"] });
  const json = JSON.stringify({ steps: [], proposals: [], say: "1. **CUDA kickoff (w2)** is overdue." });
  for (const c of json.match(/.{1,2}/g)) a.push(c);
  a.end();
  assert.equal(out, "SAY: 1. **CUDA kickoff** is overdue.\n");
});

test("an id that was the whole bold text leaves no empty ****", () => {
  let out = "";
  const a = createJsonTurnAdapter((s) => (out += s), { ids: ["w3"] });
  for (const c of JSON.stringify({ steps: [], proposals: [], say: "1. **w3** (High): Collect deadlines." }).match(/.{1,4}/g)) a.push(c);
  a.end();
  assert.equal(out, "SAY: 1. (High): Collect deadlines.\n");
});
