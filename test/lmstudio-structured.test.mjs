import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { stream } from "../server/providers/lmstudio.js";

/* A fake LM Studio: records each request body and streams `reply` as SSE
   content deltas. With rejectSchema, a request carrying response_format gets
   a 400 like an engine without grammar support. */
function fakeLmStudio({ reply, rejectSchema = false }) {
  const bodies = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      bodies.push(body);
      if (rejectSchema && body.response_format) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "response_format json_schema is not supported" } }));
      }
      const text = typeof reply === "function" ? reply(body) : reply;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (let i = 0; i < text.length; i += 5) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 5) } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, bodies, base: `http://127.0.0.1:${server.address().port}/v1` })));
}

const aliases = { byAlias: { w1: {}, w2: {}, p1: {}, ph1: {}, t1: {} } };

test("lmstudio: sends a strict json_schema and streams the JSON back as the line protocol", async () => {
  const json = JSON.stringify({ steps: ["Check today"], say: "Two things today.", proposals: [{ type: "update_work", id: "w2", deadline: "2026-12-15", why: "Frees Monday" }] });
  const { server, bodies, base } = await fakeLmStudio({ reply: json });
  let out = "";
  const r = await stream({ model: "qwen/qwen3.5-9b", systemPrompt: "SYS", messages: [{ role: "user", content: "Plan my day" }], baseUrl: base, structured: { aliases } }, { onText: (d) => (out += d) });
  server.close();
  assert.ok(!r.error, r.error);
  const b = bodies[0];
  assert.equal(b.response_format.type, "json_schema");
  assert.equal(b.response_format.json_schema.strict, true);
  assert.deepEqual(b.response_format.json_schema.schema.properties.proposals.items.anyOf[0].properties.id.enum, ["w1", "w2", "p1", "ph1", "t1"]);
  assert.equal(b.reasoning_effort, "none", "thinking stays off");
  assert.ok(b.max_tokens > 0 && b.max_tokens <= 4000, "reply is capped");
  assert.match(b.messages[0].content, /OUTPUT FORMAT \(structured\)/);
  assert.match(out, /^STEP: Check today\n/m);
  assert.match(out, /^SAY: Two things today\.$/m);
  assert.match(out, /^PROPOSE: \{"type":"update_work","id":"w2"/m);
});

test("lmstudio: falls back to the line protocol when response_format is rejected", async () => {
  const lines = "SAY: Plain mode.\nSTEP: Look\n";
  const { server, bodies, base } = await fakeLmStudio({ reply: lines, rejectSchema: true });
  let out = "";
  const r = await stream({ model: "m", systemPrompt: "SYS", messages: [{ role: "user", content: "hi" }], baseUrl: base, structured: { aliases } }, { onText: (d) => (out += d) });
  server.close();
  assert.ok(!r.error, r.error);
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].response_format && !bodies[1].response_format);
  assert.equal(bodies[1].messages[0].content, "SYS", "no JSON note in plain mode");
  assert.equal(out, lines);
});

test("lmstudio: without `structured` (chat, other callers) nothing changes", async () => {
  const { server, bodies, base } = await fakeLmStudio({ reply: "SAY: hi\n" });
  let out = "";
  await stream({ model: "m", systemPrompt: "SYS", messages: [{ role: "user", content: "hi" }], baseUrl: base }, { onText: (d) => (out += d) });
  server.close();
  assert.equal(bodies[0].response_format, undefined);
  assert.equal(out, "SAY: hi\n");
});
