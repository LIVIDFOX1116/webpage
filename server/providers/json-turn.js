/* ════════════════════════════════════════
   STRUCTURED TURNS for local models (LM Studio json_schema).

   Small local models slip on the line protocol (SAY:/STEP:/PROPOSE:).
   With a JSON schema, LM Studio constrains generation with a grammar, so
   the reply is always well-formed and every existing-item id is one of
   the real ids in the live data (an enum), so the model can't make one up.

   The schema's property order is the generation order:
     steps → proposals → say → memory
   "say" comes after the proposals on purpose: written first, a small
   model promises changes ("I'm breaking down your project…") and then
   doesn't draft them. Written last, it can only sum up what it proposed.
   The plan, status line and ghost cards still stream before it.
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
  "add_reference", "create_note", "create_reminder", "set_classes",
];
const TIME = "^\\d{2}:\\d{2}$";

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
      // One field for the phase: an existing phase id, or the exact title of a
      // phase added in this same reply (an enum-only id can't name a new phase).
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
      // set_classes: one weekday's whole timetable
      day: { type: "string", enum: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] },
      classes: {
        type: "array", maxItems: 12,
        items: { type: "object", properties: { from: { type: "string", pattern: TIME }, to: { type: "string", pattern: TIME }, name: { type: "string", maxLength: 60 }, room: { type: "string", maxLength: 40 } }, required: ["from", "to", "name"], additionalProperties: false },
      },
      why: { type: "string", maxLength: 200 },
    },
    required: ["type", "why"],
    additionalProperties: false,
  };
}

/** The per-turn schema. `aliases` comes from buildAliases(). */
export function turnSchema(aliases, { planOnly = false } = {}) {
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
  // A whole project plan in one go: tasks in order with effort; the app picks the dates.
  const planProject = {
    type: "object",
    properties: {
      type: { type: "string", enum: ["plan_project"] },
      ...(projectIds.length ? { projectId: { type: "string", enum: projectIds } } : {}),
      name: { type: "string", maxLength: 120 },
      deadline: { type: "string", pattern: DATE },
      description: { type: "string", maxLength: 300 },
      milestones: { type: "array", maxItems: 3, items: { type: "object", properties: { title: { type: "string", maxLength: 100 }, date: { type: "string", pattern: DATE } }, required: ["title", "date"], additionalProperties: false } },
      phases: {
        type: "array", minItems: 1, maxItems: 6,
        items: {
          type: "object",
          properties: {
            title: { type: "string", maxLength: 80 },
            tasks: { type: "array", minItems: 1, maxItems: 8, items: { type: "object", properties: { title: { type: "string", maxLength: 140 }, hours: { type: "number" }, priority: { type: "string", enum: ["low", "med", "high"] } }, required: ["title", "hours"], additionalProperties: false } },
          },
          required: ["title", "tasks"], additionalProperties: false,
        },
      },
      assumptions: { type: "array", maxItems: 3, items: { type: "string", maxLength: 160 } },
      why: { type: "string", maxLength: 200 },
    },
    required: ["type", "deadline", "phases", "why"],
    additionalProperties: false,
  };
  return {
    type: "object",
    properties: {
      steps: { type: "array", maxItems: 5, items: { type: "string", maxLength: 160 } },
      // Planning a project: only a plan (or nothing, when asking questions first).
      proposals: planOnly ? { type: "array", maxItems: 1, items: planProject } : { type: "array", maxItems: 10, items: { anyOf: [change, askChoice, planProject] } },
      say: { type: "string", maxLength: 1200 },
      memory: { type: "string", maxLength: 300 },
    },
    required: ["steps", "proposals", "say"],
    additionalProperties: false,
  };
}

/** Appended to the system prompt in structured mode: same content, JSON shape. */
export const jsonProtocolNote = ({ today, week = [], classesToday, planOnly } = {}) => `

===== OUTPUT FORMAT (structured) =====
This server enforces a JSON reply instead of tagged lines. Same rules, mapped like this:
- "steps": your STEP lines (2-5, verb first; [] when you are only answering).
- "proposals": your PROPOSE objects, exactly the types and fields above (at most 10; [] when nothing should change). Every step that changes something needs its proposals here.
- "say": written after the proposals: 1-2 short sentences for the user that sum up only the proposals above (or answer the question). Never mention a change you did not propose. Markdown allowed.
- "memory": the MEMORY text, only when you learned something durable; otherwise leave it out.
- create_task: "phase" is the phase's id (ph4) for an existing phase of that project, or the exact title of a phase you add in this reply.
- To plan or break down a whole project (from the user's details, files or photos), propose ONE plan_project instead of many create_task: every deliverable and requirement becomes tasks, phases in working order, tasks in the order they must happen, each with an honest "hours" estimate (0.5–8; split bigger work). Put NO dates on tasks: the app schedules them around the user's classes and pace. Set "deadline" to the real final deadline; fixed dates from the brief (demos, check-ins) go in "milestones". Use projectId for an existing project, or "name" for a new one.
${planOnly ? "- THIS TURN IS PROJECT PLANNING: \"proposals\" may only hold one plan_project (or nothing, if you must ask first).\n" : ""}- Before planning, if the deadline or what must be delivered is unknown, ask at most 2 short questions in "say" and leave "proposals" empty. Otherwise plan, and list any guesses in "assumptions".
Target existing items only by their short id from the LIVE TIMELINE DATA. Never invent an id.
In "say" and "steps", name items by their title. Never show an id (w3, t17) to the user.
Don't propose a change that sets a field to the value it already has.
If the user asks you to change something, "proposals" must contain that change, or "say" must explain why you didn't. Never write "Done" or "I've moved": the user still has to keep each change.${today ? `
Today is ${today}. Today's classes: ${classesToday && classesToday.length ? classesToday.join(", ") : "none"}.` : ""}${week.length ? `
Next 7 days: ${week.join(", ")}. Use these exact dates for weekday names ("Wednesday" = the Wed date listed here). Class times and names come only from the CLASS TIMETABLE; never invent a class. When the user tells you their classes, propose set_classes for each weekday they mention (that day's whole list).` : ""}`;

/* ─── Streaming JSON → line protocol ───
   A small incremental scanner for exactly this schema. It tracks the
   container stack and the current key, streams the characters of "say"
   as they arrive, and emits each step, proposal and memory when its
   value closes. Unknown keys are skipped. */
export function createJsonTurnAdapter(emit, { ids = [] } = {}) {
  // Live short ids must never reach the user's text: "(w4)" or a bare "t17".
  const idSet = new Set(ids.map((x) => x.toLowerCase()));
  const ID_RE = /\s?\(\s*((?:w|p|ph|t)\d+)\s*\)|\b((?:w|p|ph|t)\d+)\b/gi;
  const scrub = (s) => (idSet.size ? s.replace(ID_RE, (m, a, b) => (idSet.has((a || b).toLowerCase()) ? "" : m)) : s);
  let held = ""; // say text held back until a word ends, so an id is never split across chunks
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
    else if (at("say")) { sayFlush(); if (sayOpen) emit("\n"); sayOpen = false; sayDone = true; }
    else if (at("memory")) { const m = strBuf.trim(); if (m) emit(`MEMORY: ${JSON.stringify({ text: m })}\n`); }
    valueEnd();
  }
  let space = false; // a trailing space held back until the next text shows whether it belongs
  function sayOut(s) {
    // Removing an id can leave two spaces, or a space before "**" / punctuation
    // ("**Fee (w4)**" → "**Fee**"), also across a flush boundary.
    s = s.replace(/\*\*\s*\*\*/g, "").replace(/ {2,}/g, " ").replace(/ +(?=[.,;:!?)]|\*\*(?:\s|$))/g, "");
    if (!s) return;
    if (space && !/^(?:[ .,;:!?)]|\*\*(?:\s|$))/.test(s)) s = " " + s;
    space = / $/.test(s);
    if (space) s = s.slice(0, -1);
    if (!s) return;
    if (!sayOpen) { emit("SAY: "); sayOpen = true; }
    // A newline inside the answer starts a new SAY line, keeping one paragraph per line.
    emit(s.replace(/\n/g, "\nSAY: "));
  }
  function sayChars(s) {
    held += s;
    // Flush up to the last word boundary; keep a trailing partial word back.
    const cut = Math.max(held.lastIndexOf(" "), held.lastIndexOf("\n"), held.lastIndexOf(")"));
    if (cut < 0) return;
    sayOut(scrub(held.slice(0, cut + 1)));
    held = held.slice(cut + 1);
  }
  function sayFlush() { if (held) { sayOut(scrub(held)); held = ""; } }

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
    end() { sayFlush(); if (sayOpen) { emit("\n"); sayOpen = false; } },
  };
}
