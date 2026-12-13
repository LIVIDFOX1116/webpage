/* ════════════════════════════════════════
   STRUCTURED TURNS for local models (LM Studio json_schema).

   Small local models slip on the line protocol (SAY:/STEP:/PROPOSE:).
   With a JSON schema, LM Studio constrains generation with a grammar, so
   the reply is always well-formed and every existing-item id is one of
   the real ids in the live data (an enum), so the model can't make one up.

   The schema's property order is the generation order:
     steps → say → proposals → memory
   createJsonTurnAdapter reads that JSON as it streams and re-emits the
   line protocol (STEP:/SAY:/PROPOSE:/MEMORY:), so the existing parser,
   server validation, ghosts and undo stay the single path for every model.
════════════════════════════════════════ */

const DATE = "^\\d{4}-\\d{2}-\\d{2}$";
const DATETIME = "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$";
const TYPES = [
  "create_work", "update_work", "complete_work", "delete_work",
  "create_project", "update_project", "add_phase",
  "create_task", "update_task", "complete_task", "delete_task",
  "add_reference", "create_note", "create_reminder",
];

/** A string field limited to `ids` when there are any (an empty enum is invalid JSON Schema). */
const idField = (ids) => (ids.length ? { type: "string", enum: ids } : { type: "string" });

function changeSchema({ ids, phaseIds, projectIds }) {
  return {
    type: "object",
    properties: {
      type: { type: "string", enum: TYPES },
      // Existing items: only the live short ids (w3, p2, ph4, t17).
      id: idField(ids),
      // A project created in this same reply is named by its title, so projectId stays open
      // when it isn't one of the live ids; the server resolves or rejects it.
      projectId: projectIds.length ? { anyOf: [{ type: "string", enum: projectIds }, { type: "string", maxLength: 120 }] } : { type: "string", maxLength: 120 },
      phaseId: idField(phaseIds),
      phase: { type: "string", maxLength: 80 },
      title: { type: "string", maxLength: 160 },
      name: { type: "string", maxLength: 120 },
      description: { type: "string", maxLength: 400 },
      notes: { type: "string", maxLength: 400 },
      deadline: { type: "string", pattern: DATE },
      due: { type: "string", pattern: DATE },
      priority: { type: "string", enum: ["low", "med", "high"] },
      done: { type: "boolean" },
      url: { type: "string", maxLength: 400 },
      label: { type: "string", maxLength: 120 },
      text: { type: "string", maxLength: 400 },
      at: { type: "string", pattern: DATETIME },
      why: { type: "string", maxLength: 200 },
    },
    required: ["type", "why"],
    additionalProperties: false,
  };
}

/** The per-turn schema. `aliases` comes from buildAliases(). */
export function turnSchema(aliases) {
  const all = Object.keys(aliases?.byAlias || {});
  const ids = all.filter((a) => /^(w|p|ph|t)\d+$/.test(a));
  const phaseIds = all.filter((a) => /^ph\d+$/.test(a));
  const projectIds = all.filter((a) => /^p\d+$/.test(a));
  const change = changeSchema({ ids, phaseIds, projectIds });
  const askChoice = {
    type: "object",
    properties: {
      type: { type: "string", enum: ["ask_choice"] },
      question: { type: "string", maxLength: 200 },
      choices: {
        type: "array", minItems: 2, maxItems: 3,
        items: { type: "object", properties: { label: { type: "string", maxLength: 80 }, proposal: change }, required: ["label", "proposal"], additionalProperties: false },
      },
    },
    required: ["type", "question", "choices"],
    additionalProperties: false,
  };
  return {
    type: "object",
    properties: {
      steps: { type: "array", maxItems: 5, items: { type: "string", maxLength: 160 } },
      say: { type: "string", maxLength: 1200 },
      proposals: { type: "array", maxItems: 10, items: { anyOf: [change, askChoice] } },
      memory: { type: "string", maxLength: 300 },
    },
    required: ["steps", "say", "proposals"],
    additionalProperties: false,
  };
}

/** Appended to the system prompt in structured mode: same content, JSON shape. */
export const JSON_PROTOCOL_NOTE = `

===== OUTPUT FORMAT (structured) =====
This server enforces a JSON reply instead of tagged lines. Same rules, mapped like this:
- "steps": your STEP lines (2-5, verb first; [] when you are only answering).
- "say": your SAY text for the user (1-2 short sentences; Markdown allowed).
- "proposals": your PROPOSE objects, exactly the types and fields above (at most 10; [] when nothing should change).
- "memory": the MEMORY text, only when you learned something durable; otherwise leave it out.
Target existing items only by their short id from the LIVE TIMELINE DATA. Never invent an id.`;

/* ─── Streaming JSON → line protocol ───
   A small incremental scanner for exactly this schema. It tracks the
   container stack and the current key, streams the characters of "say"
   as they arrive, and emits each step, proposal and memory when its
   value closes. Unknown keys are skipped. */
export function createJsonTurnAdapter(emit) {
  const stack = [];          // { t: "obj" | "arr", key: string|null, i: number }
  let inStr = false, esc = false, uni = null; // string state; uni collects \uXXXX digits
  let strBuf = "";           // decoded text of the current string
  let isKey = false;         // the current string is an object key
  let lastKey = null;        // key waiting for its value
  let capture = null;        // { depth, raw } while collecting a proposal object
  let sayOpen = false, sayDone = false;

  const path = () => stack.map((s) => (s.t === "obj" ? s.key : s.i));
  const at = (...want) => { const p = path(); return p.length === want.length && want.every((w, k) => w === "*" || p[k] === w); };

  function valueStart() {
    // Called when a value (not a key) begins: bind the pending key.
    const top = stack[stack.length - 1];
    if (top && top.t === "obj") top.key = lastKey;
  }
  function valueEnd() {
    const top = stack[stack.length - 1];
    if (top && top.t === "arr") top.i++;
  }
  function onStringDone() {
    if (isKey) { lastKey = strBuf; isKey = false; return; }
    if (at("steps", "*")) { const s = strBuf.trim(); if (s) emit(`STEP: ${s.replace(/\s*\n\s*/g, " ")}\n`); }
    else if (at("say")) { if (sayOpen) emit("\n"); sayOpen = false; sayDone = true; }
    else if (at("memory")) { const m = strBuf.trim(); if (m) emit(`MEMORY: ${JSON.stringify({ text: m })}\n`); }
    valueEnd();
  }
  function sayChars(s) {
    if (!s) return;
    if (!sayOpen) { emit("SAY: "); sayOpen = true; }
    // A newline inside the answer starts a new SAY line, keeping one paragraph per line.
    emit(s.replace(/\n/g, "\nSAY: "));
  }

  function feedChar(ch) {
    if (capture) capture.raw += ch;
    if (inStr) {
      let out = "";
      if (uni !== null) {
        uni += ch;
        if (uni.length === 4) { out = String.fromCharCode(parseInt(uni, 16) || 0x3f); uni = null; }
      } else if (esc) {
        esc = false;
        if (ch === "u") uni = "";
        else out = { n: "\n", t: "\t", r: "", b: "", f: "", '"': '"', "\\": "\\", "/": "/" }[ch] ?? ch;
      } else if (ch === "\\") esc = true;
      else if (ch === '"') { inStr = false; onStringDone(); return; }
      else out = ch;
      if (out) { strBuf += out; if (!isKey && !capture && at("say") && !sayDone) sayChars(out); }
      return;
    }
    if (ch === '"') {
      inStr = true; strBuf = "";
      const top = stack[stack.length - 1];
      isKey = !!(top && top.t === "obj" && top.expectKey);
      if (top && top.t === "obj") top.expectKey = false;
      if (!isKey) valueStart();
      return;
    }
    if (ch === "{" || ch === "[") {
      valueStart();
      if (!capture && ch === "{" && at("proposals", "*")) capture = { depth: stack.length, raw: "{" };
      stack.push({ t: ch === "{" ? "obj" : "arr", key: null, i: 0, expectKey: ch === "{" });
      return;
    }
    if (ch === "}" || ch === "]") {
      stack.pop();
      if (capture && stack.length === capture.depth) {
        const raw = capture.raw; capture = null;
        let obj; try { obj = JSON.parse(raw); } catch { obj = null; }
        emit(obj ? `PROPOSE: ${JSON.stringify(obj)}\n` : `PROPOSE: ${raw.replace(/\n/g, " ")}\n`);
      }
      valueEnd();
      return;
    }
    if (ch === ",") { const top = stack[stack.length - 1]; if (top && top.t === "obj") top.expectKey = true; return; }
    if (ch === ":" || /\s/.test(ch)) return;
    // Bare literals (true/false/null/numbers): only their end matters, at the next , } or ].
    const top = stack[stack.length - 1];
    if (top && top.t === "obj" && !top.literal) { valueStart(); top.literal = true; }
  }

  return {
    push(chunk) { for (const ch of chunk) { const top = stack[stack.length - 1]; if (top && top.literal && /[,}\]]/.test(ch)) top.literal = false; feedChar(ch); } },
    end() { if (sayOpen) { emit("\n"); sayOpen = false; } },
  };
}
