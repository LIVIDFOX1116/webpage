/* ════════════════════════════════════════
   TIVI PROTOCOL -- how TIVI's replies become reviewable proposals.

   1. Short IDs. The data snapshot labels every item (w1, p2, ph3, t14),
      so the model targets items by ID instead of by fuzzy title.
   2. Line protocol. The model writes tagged lines (SAY / STEP / PROPOSE /
      MEMORY). createLineParser() reads them as they stream, so the reply
      text streams token by token and each proposal can be shown as soon
      as its line is complete.
   3. Server-side validation. Every proposal goes through validateProposal():
      the target must exist, dates must be real, unknown types are dropped
      (fail closed). It also works out the diff, a risk tier and the
      calendar "ghost" the client draws.
   4. Apply, checkpoints and undo. applyProposal() records a before-image of
      every entity it touches, so a batch, or a whole turn, can be undone.

   The legacy ```actions fenced block (title-based) is still accepted as a
   fallback and goes through the same validation.
════════════════════════════════════════ */
import { dayKey, cleanClasses, timetableList } from "./timetable.js";
import crypto from "crypto";
import { newId } from "./auth.js";

export const MAX_PROPOSALS = 10;

/* ─── small helpers ─── */
function ymd(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function isRealDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
const str = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : "");
const PRIORITY = { low: "low", med: "med", medium: "med", normal: "med", high: "high", urgent: "high" };
const lists = {
  work: (db, u) => ((db.workItems = db.workItems || {})[u] = db.workItems[u] || []),
  project: (db, u) => ((db.projects = db.projects || {})[u] = db.projects[u] || []),
  note: (db, u) => ((db.notes = db.notes || {})[u] = db.notes[u] || []),
  reminder: (db, u) => ((db.reminders = db.reminders || {})[u] = db.reminders[u] || []),
  classday: (db, u) => timetableList(db, u), // [{ id: "Mon", classes: [...] }]
};

/* ════════ 1. SHORT IDS ════════ */
export function buildAliases(userId, db) {
  const byAlias = {}, byId = {};
  let w = 0, p = 0, ph = 0, t = 0;
  const put = (alias, rec) => { byAlias[alias] = rec; byId[rec.id] = alias; };
  for (const x of (db.workItems || {})[userId] || []) put(`w${++w}`, { kind: "work", id: x.id });
  for (const pr of (db.projects || {})[userId] || []) {
    put(`p${++p}`, { kind: "project", id: pr.id });
    for (const phase of pr.phases || []) {
      put(`ph${++ph}`, { kind: "phase", id: phase.id, projectId: pr.id });
      for (const task of phase.tasks || []) put(`t${++t}`, { kind: "task", id: task.id, projectId: pr.id, phaseId: phase.id });
    }
  }
  return { byAlias, byId };
}

/* ─── lookups by real id ─── */
function getWork(db, u, id) { return lists.work(db, u).find(x => x.id === id) || null; }
function getProject(db, u, id) { return lists.project(db, u).find(x => x.id === id) || null; }
function getPhase(db, u, id) {
  for (const project of lists.project(db, u)) {
    const phase = (project.phases || []).find(x => x.id === id);
    if (phase) return { project, phase };
  }
  return null;
}
function getTask(db, u, id) {
  for (const project of lists.project(db, u)) {
    for (const phase of project.phases || []) {
      const task = (phase.tasks || []).find(x => x.id === id);
      if (task) return { project, phase, task };
    }
  }
  return null;
}

/* Resolve a reference (short id, real id or, for legacy replies, a title)
   to an entity of the wanted kind. byTitle marks a fuzzy match. */
function resolve(ref, kind, ctx, { projectHint } = {}) {
  const r = str(ref, 300);
  if (!r) return null;
  const { db, userId: u, aliases } = ctx;
  const alias = aliases.byAlias[r.toLowerCase()];
  // A known short id of another kind (ph1 given for a work item) is a miss,
  // never a title to fuzzy-match against.
  if (alias && alias.kind !== kind) return null;
  const realId = alias ? alias.id : r;
  const direct = kind === "work" ? getWork(db, u, realId)
    : kind === "project" ? getProject(db, u, realId)
    : kind === "phase" ? getPhase(db, u, realId)
    : getTask(db, u, realId);
  if (direct) return { id: realId, byTitle: false };

  // Fuzzy title match (legacy replies): exact first, then a unique substring.
  const q = r.toLowerCase();
  let pool = [];
  if (kind === "work") pool = lists.work(db, u).map(x => ({ id: x.id, name: x.title }));
  else if (kind === "project") pool = lists.project(db, u).map(x => ({ id: x.id, name: x.name }));
  else {
    let projects = lists.project(db, u);
    if (projectHint) {
      const hp = resolve(projectHint, "project", ctx);
      if (hp) projects = projects.filter(p => p.id === hp.id);
    }
    for (const p of projects) for (const ph of p.phases || []) {
      if (kind === "phase") pool.push({ id: ph.id, name: ph.title });
      else for (const t of ph.tasks || []) pool.push({ id: t.id, name: t.title });
    }
  }
  const exact = pool.filter(x => (x.name || "").toLowerCase() === q);
  if (exact.length === 1) return { id: exact[0].id, byTitle: true };
  const partial = pool.filter(x => (x.name || "").toLowerCase().includes(q));
  if (partial.length === 1) return { id: partial[0].id, byTitle: true };
  return null;
}

/* ════════ 2. LINE PROTOCOL ════════ */
const TAG_RE = /^\s*(?:[-*]\s+)?\**\s*(SAY|STEP|PROPOSE|MEMORY)\s*\**\s*:\s*\**\s*/i;
const TAG_WORDS = ["SAY:", "STEP:", "PROPOSE:", "MEMORY:"];

/* Could this unfinished line still turn into a tag or a fence? */
function mightBeTag(partial) {
  const s = partial.replace(/^[\s\-*]+/, "").toUpperCase();
  if (!s) return true;
  if (s.startsWith("`")) return true;
  return s.length < 10 && TAG_WORDS.some(t => t.startsWith(s.replace(/\s+/g, "")));
}

/* Brace balance outside strings: is this JSON object complete yet? */
function jsonComplete(s) {
  let depth = 0, inStr = false, esc = false, seen = false;
  for (const ch of s) {
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") { depth++; seen = true; }
    else if (ch === "}" || ch === "]") depth--;
  }
  return seen && depth <= 0;
}
function parseJsonLoose(s) {
  const t = s.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  // Trailing commas are the most common small-model slip.
  try { return JSON.parse(t.replace(/,\s*([}\]])/g, "$1")); } catch { return undefined; }
}

/* Incremental parser. Feed it chunks with push(), then call end().
   Handlers: onText(delta), onStep(text), onProposal(obj | {invalid, raw}),
   onMemory(obj), onLegacyActions(array). */
export function createLineParser(h) {
  let buf = "";
  let kind = null;      // current line: "say" | "text" | "hold" | null (not known yet)
  let streamedTo = 0;   // chars of the current line already sent as text
  let wroteText = false;
  let fence = null;     // { lang, lines }
  let pending = null;   // a PROPOSE/MEMORY whose JSON spans several lines

  let fresh = false;     // nothing of the current SAY line sent yet
  const text = (s) => {
    if (fresh) { s = s.replace(/^\s+/, ""); if (s) fresh = false; }
    if (!s) return;
    h.onText(s);
    wroteText = true;
  };
  const newTextLine = () => { if (wroteText) h.onText("\n"); };

  function emitTagged(tag, body) {
    tag = tag.toUpperCase();
    if (tag === "STEP") { const t = body.trim(); if (t) h.onStep(t.slice(0, 160)); return; }
    if (tag === "PROPOSE" || tag === "MEMORY") {
      if (!body.trim()) return;
      if (/^\s*[[{]/.test(body) && !jsonComplete(body)) { pending = { tag, body }; return; }
      const obj = parseJsonLoose(body);
      if (tag === "MEMORY") {
        const m = obj && typeof obj === "object" ? obj : { text: body.trim() };
        if (m.text) h.onMemory(m);
        return;
      }
      if (Array.isArray(obj)) obj.forEach(o => h.onProposal(o && typeof o === "object" ? o : { invalid: true, raw: String(o) }));
      else h.onProposal(obj && typeof obj === "object" ? obj : { invalid: true, raw: body.trim().slice(0, 300) });
    }
  }

  function closeFence() {
    const body = fence.lines.join("\n");
    const lang = fence.lang;
    fence = null;
    if (/^actions?$/.test(lang) || (lang === "json" && /"type"\s*:/.test(body))) {
      const v = parseJsonLoose(body);
      const arr = Array.isArray(v) ? v : v && v.type ? [v] : [];
      if (arr.length) { h.onLegacyActions(arr); return; }
    }
    if (lang === "memory") {
      const v = parseJsonLoose(body);
      if (v && v.text) h.onMemory(v);
      return;
    }
    newTextLine();
    text("```" + lang + "\n" + body + "\n```");
  }

  function finishLine(line) {
    if (fence) {
      if (/^\s*```\s*$/.test(line)) closeFence(); else fence.lines.push(line);
      return;
    }
    if (pending) {
      pending.body += "\n" + line;
      if (jsonComplete(pending.body)) { const p = pending; pending = null; emitTagged(p.tag, p.body); }
      return;
    }
    const fm = line.match(/^\s*```\s*([\w-]*)\s*$/);
    if (fm) { fence = { lang: fm[1].toLowerCase(), lines: [] }; return; }
    const tm = line.match(TAG_RE);
    if (tm) {
      const tag = tm[1].toUpperCase();
      const body = line.slice(tm[0].length);
      if (tag === "SAY") {
        if (kind !== "say") { newTextLine(); streamedTo = tm[0].length; fresh = true; }
        text(line.slice(streamedTo).replace(/\*+\s*$/, ""));
      } else emitTagged(tag, body);
      return;
    }
    // Untagged text (the model ignored the protocol, or wrote a list).
    if (kind !== "text") { if (!line.trim()) return; newTextLine(); streamedTo = 0; }
    text(line.slice(streamedTo));
  }

  function streamPartial() {
    if (fence || pending || !buf) return;
    if (kind === null) {
      const tm = buf.match(TAG_RE);
      if (tm) {
        if (tm[1].toUpperCase() === "SAY") { kind = "say"; newTextLine(); streamedTo = tm[0].length; fresh = true; }
        else kind = "hold";
      } else if (!mightBeTag(buf)) { kind = "text"; newTextLine(); streamedTo = 0; }
      else return;
    }
    if (kind === "say" || kind === "text") {
      // Keep a trailing "*" back: it may be closing markdown we strip.
      const upto = buf.replace(/\*+$/, "").length;
      if (upto > streamedTo) { text(buf.slice(streamedTo, upto)); streamedTo = upto; }
    }
  }

  return {
    push(chunk) {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        finishLine(line);
        kind = null; streamedTo = 0; fresh = false;
      }
      streamPartial();
    },
    end() {
      if (buf) { finishLine(buf); buf = ""; kind = null; streamedTo = 0; }
      if (fence) closeFence();
      if (pending) { const p = pending; pending = null; emitTagged(p.tag, p.body + "}"); }
    },
  };
}

/* Local reasoning models may put their chain of thought inside <think>
   tags in the content stream: route that to onReasoning instead. */
export function createThinkSplitter(onText, onReasoning) {
  let inThink = false, carry = "";
  return {
    push(chunk) {
      let s = carry + chunk; carry = "";
      while (s) {
        const tag = inThink ? "</think>" : "<think>";
        const i = s.indexOf(tag);
        if (i === -1) {
          // Hold back a possible partial tag at the end.
          let keep = 0;
          for (let k = Math.min(tag.length - 1, s.length); k > 0; k--) if (tag.startsWith(s.slice(-k))) { keep = k; break; }
          const out = s.slice(0, s.length - keep);
          carry = s.slice(s.length - keep);
          if (out) (inThink ? onReasoning : onText)(out);
          return;
        }
        if (i) (inThink ? onReasoning : onText)(s.slice(0, i));
        s = s.slice(i + tag.length);
        inThink = !inThink;
      }
    },
    end() { if (carry) (inThink ? onReasoning : onText)(carry); carry = ""; },
  };
}

/* ════════ 3. VALIDATION ════════ */
const FIELD_NAMES = { title: "Title", name: "Name", deadline: "Due", due: "Due", priority: "Priority", notes: "Notes", description: "Description", done: "Done" };

/* Accept the documented shape plus common variations ({targetId, changes},
   legacy {project, task, new_title}). */
export function normalizeProposal(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = { ...raw };
  if (o.changes && typeof o.changes === "object" && !Array.isArray(o.changes)) Object.assign(o, o.changes);
  delete o.changes;
  o.type = str(o.type || o.action, 40).toLowerCase();
  if (o.targetId && !o.id) o.id = o.targetId;
  if (o.target && !o.id) o.id = o.target;
  if (!o.why && (o.reason || o.because)) o.why = o.reason || o.because;
  if (o.project && !o.projectId) o.projectId = o.project;
  if (o.phase_id && !o.phaseId) o.phaseId = o.phase_id;
  if (o.project_id && !o.projectId) o.projectId = o.project_id;
  if (o.date && !o.due && !o.deadline) { if (/task/.test(o.type)) o.due = o.date; else o.deadline = o.date; }
  // Work items and projects use "deadline", tasks use "due": small models mix them up.
  if (/task/.test(o.type)) { if (o.deadline && !o.due) { o.due = o.deadline; delete o.deadline; } }
  else if (/work|project/.test(o.type) && o.due && !o.deadline) { o.deadline = o.due; delete o.due; }
  // Legacy shapes: the existing item was named by title.
  if (["update_work", "complete_work", "delete_work"].includes(o.type) && !o.id && o.title) {
    o.id = o.title; o.title = o.new_title; o.legacyTitle = true;
  }
  if (["update_task", "complete_task", "delete_task"].includes(o.type) && !o.id && o.task) {
    o.id = o.task; o.projectHint = o.project; o.legacyTitle = true;
  }
  if (o.new_title && !o.legacyTitle) o.title = o.new_title;
  if (o.type === "create_task" && o.phase && !o.phaseId) o.phaseTitle = o.phase;
  // Small models put a new item's title in "text" (the note/reminder field).
  if (/^create_(task|work)$/.test(o.type) && !str(o.title) && str(o.text)) o.title = o.text;
  return o;
}

function cleanDate(v, warnings, today, label = "Date") {
  if (v === null || v === "" || v === "none" || v === "null") return { value: null };
  if (!isRealDate(v)) return { error: `${label} "${str(v, 30)}" isn't a real date (use YYYY-MM-DD)` };
  if (v < today) warnings.push("Date is in the past");
  return { value: v };
}

function reminderChecks(at, rules, warnings, now) {
  const m = typeof at === "string" && at.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})$/);
  if (!m || !isRealDate(m[1]) || +m[2] > 23 || +m[3] > 59) return { error: `Reminder time "${str(at, 30)}" is invalid (use YYYY-MM-DDTHH:MM)` };
  const when = new Date(`${m[1]}T${m[2]}:${m[3]}`);
  const hhmm = `${m[2]}:${m[3]}`;
  if (when < now) warnings.push("Time is in the past");
  if (rules) {
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][when.getDay()];
    const first = (rules.firstClass || {})[day];
    if (first && hhmm < first) warnings.push("Before your first class");
    // No class-clash warning: a reminder takes no time, so landing in a class isn't a conflict.
  }
  return { value: `${m[1]}T${m[2]}:${m[3]}`, date: m[1], time: hhmm };
}

function refTypeOf(url) {
  const lo = url.toLowerCase();
  if (/youtube\.com|youtu\.be|vimeo\.com/.test(lo)) return "video";
  if (lo.includes("figma.com")) return "figma";
  if (/github\.com|gitlab\.com/.test(lo)) return "github";
  if (/\.pdf|docs\.google|notion\.so|drive\.google/.test(lo)) return "doc";
  return "link";
}
function ytIdOf(url) { const m = url.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/); return m ? m[1] : null; }

const DOW3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-16" → "Wed 16 Dec" (the year only when it isn't this year). */
export function dayLabel(iso, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return iso;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return `${DOW3[d.getDay()]} ${d.getDate()} ${MON3[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ""}`;
}
/** Every ISO date in a label written with its weekday. */
export function withWeekdays(text, now = new Date()) {
  return String(text || "").replace(/\b\d{4}-\d{2}-\d{2}\b/g, (iso) => dayLabel(iso, now));
}

function hashOf(p) {
  const core = { type: p.type, targetId: p.targetId || null, projectId: p.projectId || null, projectRef: p.projectRef || null, phaseId: p.phaseId || null, phaseTitle: p.phaseTitle || null, fields: p.fields, choices: p.choices || null };
  return crypto.createHash("sha256").update(JSON.stringify(core)).digest("hex").slice(0, 16);
}

/* Diff of the fields an update changes; drops fields that don't change. */
function diffFields(current, fields, map = {}) {
  const diff = [];
  for (const [k, v] of Object.entries(fields)) {
    const from = current[map[k] || k] ?? null;
    if ((from ?? null) === (v ?? null)) { delete fields[k]; continue; }
    diff.push({ field: k, label: FIELD_NAMES[k] || k, from, to: v });
  }
  return diff;
}

/* ctx: { db, userId, aliases, rules, now, pendingProjects: Map(name|pid → pid) }
   Returns { ok: true, proposal } or { ok: false, reason }. */
export function validateProposal(raw, ctx, { pid, nested = false } = {}) {
  const o = normalizeProposal(raw);
  if (!o || !o.type) return { ok: false, reason: "TIVI suggested something without a type." };
  // The short id's prefix says what kind of item it is (w = work, t = task,
  // p = project). Small models pair the right id with the wrong verb
  // ("update_task" on w2): correct the verb, keep the action and fields.
  const KIND = { w: "work", t: "task", p: "project" };
  const m = /^(update|complete|delete)_(work|task|project)$/.exec(o.type);
  const k = typeof o.id === "string" && /^(w|t|p)\d+$/i.exec(o.id.trim());
  if (m && k && ctx.aliases?.byAlias?.[o.id.trim().toLowerCase()] && KIND[k[1].toLowerCase()] !== m[2] && !(m[1] === "complete" && k[1].toLowerCase() === "p")) {
    o.type = `${m[1]}_${KIND[k[1].toLowerCase()]}`;
    if (o.type.endsWith("_task")) { if (o.deadline && !o.due) { o.due = o.deadline; delete o.deadline; } }
    else if (o.due && !o.deadline) { o.deadline = o.due; delete o.due; }
  }
  const { db, userId: u, rules } = ctx;
  // A change to an existing item must say which one.
  if (/^(update|complete|delete)_/.test(o.type) && !str(o.id) && !str(o.title) && !str(o.task)) return { ok: false, reason: "TIVI didn't say which item to change." };
  // No project named: the project this reply was already working on, or the page the user is on.
  if (/^(create_task|add_phase|add_reference)$/.test(o.type) && !str(o.projectId)) o.projectId = ctx.turnProject || ctx.viewProject || "";
  if (/^(create_task|add_phase|add_reference)$/.test(o.type) && !str(o.projectId)) return { ok: false, reason: "TIVI didn't say which project to add this to." };
  const now = ctx.now || new Date();
  const today = ymd(now);
  const warnings = [], tierReasons = [];
  const why = str(o.why, 240);
  const p = { pid, type: o.type, fields: {}, why, warnings, tierReasons, diff: [], ghost: null };
  const fail = (reason) => ({ ok: false, reason });
  // A change that sets fields to the values they already have is harmless: drop it quietly.
  const noop = (reason) => ({ ok: false, reason, noop: true });
  const pri = (v) => PRIORITY[str(v, 10).toLowerCase()];
  const fuzzy = (r) => { if (r && r.byTitle) warnings.push("Matched by name: check it's the right item"); };

  switch (o.type) {
    case "create_work": {
      const title = str(o.title);
      if (!title) return fail("A new work item needs a title.");
      p.fields.title = title;
      if ("deadline" in o) { const d = cleanDate(o.deadline, warnings, today); if (d.error) return fail(d.error); p.fields.deadline = d.value; }
      p.fields.priority = pri(o.priority) || "med";
      if (o.notes) p.fields.notes = str(o.notes, 2000);
      p.label = `${p.fields.priority === "high" ? "🚩 " : ""}New work "${title}"${p.fields.deadline ? `, due ${p.fields.deadline}` : ""}`;
      if (p.fields.deadline) p.ghost = { date: p.fields.deadline, title, label: "Work", kind: "work" };
      p.ghostCard = { kind: "work", title, notes: p.fields.notes || "", deadline: p.fields.deadline || null, priority: p.fields.priority };
      break;
    }
    case "update_work": case "complete_work": case "delete_work": {
      const r = resolve(o.id, "work", ctx);
      if (!r) return fail(`Couldn't find the work item "${str(o.id, 60)}".`);
      fuzzy(r);
      const w = getWork(db, u, r.id);
      p.targetId = r.id; p.targetKind = "work"; p.targetTitle = w.title;
      if (o.type === "delete_work") {
        p.label = `Delete work "${w.title}"`;
        tierReasons.push("Deletes an item");
        p.ghost = { targetId: r.id, kind: "work", action: "delete", title: w.title, date: w.deadline || null };
        break;
      }
      if (o.type === "complete_work") {
        const done = o.done !== false;
        if (!!w.done === done) return fail(`"${w.title}" is already ${done ? "done" : "open"}.`);
        p.fields.done = done;
        p.label = `Mark "${w.title}" ${done ? "done" : "not done"}`;
        p.ghost = { targetId: r.id, kind: "work", action: done ? "complete" : "reopen", title: w.title };
        break;
      }
      if (o.title) p.fields.title = str(o.title);
      if ("deadline" in o) { const d = cleanDate(o.deadline, warnings, today); if (d.error) return fail(d.error); p.fields.deadline = d.value; }
      if (o.priority && pri(o.priority)) p.fields.priority = pri(o.priority);
      if ("notes" in o) p.fields.notes = str(o.notes, 2000);
      p.diff = diffFields(w, p.fields);
      if (!p.diff.length) return noop(`TIVI's change to "${w.title}" doesn't change anything.`);
      if (w.priority === "high" && "deadline" in p.fields) tierReasons.push("Moves a 🚩 flagged item");
      p.label = `Update "${w.title}": ${p.diff.map(d => `${d.label.toLowerCase()} ${d.to ?? "none"}`).join(", ")}`;
      if ("deadline" in p.fields && p.fields.deadline) p.ghost = { date: p.fields.deadline, oldDate: w.deadline || null, title: p.fields.title || w.title, label: "Work", kind: "work", targetId: r.id, action: "move" };
      else p.ghost = { targetId: r.id, kind: "work", action: "edit", title: w.title };
      break;
    }
    case "create_project": {
      const name = str(o.name || o.title);
      if (!name) return fail("A new project needs a name.");
      // Already have one with this name? Use it instead of making a duplicate:
      // tasks in this reply that name the "new" project go to the existing one.
      const same = lists.project(db, u).find((x) => x.name.trim().toLowerCase() === name.toLowerCase());
      if (same) {
        if (!nested) { (ctx.projectRedirects ||= new Map()).set(name.toLowerCase(), same.id); ctx.lastRedirect = same.id; }
        return noop(`You already have a project "${same.name}", so its tasks go there.`);
      }
      p.fields.name = name;
      if (o.description) p.fields.description = str(o.description, 2000);
      if ("deadline" in o) { const d = cleanDate(o.deadline, warnings, today); if (d.error) return fail(d.error); p.fields.deadline = d.value; }
      p.label = `New project "${name}"${p.fields.deadline ? `, deadline ${p.fields.deadline}` : ""}`;
      if (p.fields.deadline) p.ghost = { date: p.fields.deadline, title: name, label: "Project deadline", kind: "project" };
      p.ghostCard = { kind: "project", title: name, notes: p.fields.description || "", deadline: p.fields.deadline || null };
      if (ctx.pendingProjects && !nested) { ctx.pendingProjects.set(name.toLowerCase(), pid); }
      break;
    }
    case "update_project": {
      const r = resolve(o.id || o.projectId, "project", ctx);
      if (!r) return fail(`Couldn't find the project "${str(o.id || o.projectId, 60)}".`);
      fuzzy(r);
      const pr = getProject(db, u, r.id);
      p.targetId = r.id; p.targetKind = "project"; p.targetTitle = pr.name;
      if (o.name || o.title) p.fields.name = str(o.name || o.title);
      if ("description" in o) p.fields.description = str(o.description, 2000);
      if ("deadline" in o) { const d = cleanDate(o.deadline, warnings, today); if (d.error) return fail(d.error); p.fields.deadline = d.value; }
      p.diff = diffFields(pr, p.fields);
      if (!p.diff.length) return noop(`TIVI's change to "${pr.name}" doesn't change anything.`);
      if ("deadline" in p.fields) tierReasons.push("Changes a project deadline");
      p.label = `Update project "${pr.name}": ${p.diff.map(d => `${d.label.toLowerCase()} ${d.to ?? "none"}`).join(", ")}`;
      if (p.fields.deadline) p.ghost = { date: p.fields.deadline, oldDate: pr.deadline || null, title: pr.name, label: "Project deadline", kind: "project", targetId: r.id, action: "move" };
      break;
    }
    case "add_phase": case "create_task": case "add_reference": {
      // The project may be one TIVI proposed earlier in this same reply.
      const ref = o.projectId;
      const key = str(ref, 200).toLowerCase();
      // A "new" project that turned out to exist already (see create_project).
      // An invented id ("p_new_DIP") for that project goes there too, with a warning;
      // a real name that doesn't match ("Thesis") must never be quietly re-routed.
      const madeUpId = /^p(?:_|\d)|_new\b|^new[_-]/.test(key);
      const guessed = !!(ctx.projectRedirects && !ctx.projectRedirects.get(key) && madeUpId && !ctx.pendingProjects?.size && !resolve(ref, "project", ctx) && ctx.lastRedirect);
      const redirect = ctx.projectRedirects && (ctx.projectRedirects.get(key) || (guessed && ctx.lastRedirect));
      const r = redirect ? { id: redirect } : resolve(ref, "project", ctx);
      let projectName;
      if (r) {
        fuzzy(r);
        const pr = getProject(db, u, r.id);
        p.projectId = r.id; projectName = pr.name;
        if (guessed) warnings.push(`Matched to "${pr.name}"`);
      } else {
        let dep = ctx.pendingProjects && ctx.pendingProjects.get(key);
        // Small models invent an id for the project they just proposed ("p_new_DIP").
        // If this reply proposed exactly one new project, that's the one it means.
        if (!dep && ctx.pendingProjects) {
          const pids = [...new Set(ctx.pendingProjects.values())];
          if (pids.length === 1 && !(ctx.aliases?.byAlias || {})[key]) { dep = pids[0]; warnings.push("Matched to the new project in this reply"); }
        }
        if (!dep) return fail(`Couldn't find the project "${str(ref, 60) || "?"}".`);
        p.projectRef = dep; p.dependsOn = dep; projectName = str(ref, 200);
        const prop = ctx.proposalsByPid && ctx.proposalsByPid.get(dep);
        if (prop) projectName = prop.fields.name;
      }
      p.projectName = projectName;
      // Later items in this reply that forget the project mean this one.
      if (!nested) ctx.turnProject = p.projectId ? (ctx.aliases?.byId?.[p.projectId] || str(ref, 200)) : str(ref, 200);
      if (o.type === "add_phase") {
        const title = str(o.title || o.name);
        if (!title) return fail("A new phase needs a title.");
        if (p.projectId && (getProject(db, u, p.projectId).phases || []).some(ph => ph.title.toLowerCase() === title.toLowerCase())) return fail(`"${projectName}" already has a phase "${title}".`);
        p.fields.title = title;
        p.label = `Add phase "${title}" to ${projectName}`;
        // Remember the newest phase per project: a task in this reply may point at it.
        if (!nested) (ctx.pendingPhases ||= new Map()).set(p.projectId || p.projectRef, title);
        break;
      }
      if (o.type === "add_reference") {
        let url = str(o.url, 1000);
        if (!url) return fail("A reference needs a URL.");
        if (!/^https?:\/\//i.test(url)) url = "https://" + url;
        try { const parsed = new URL(url); if (!/^https?:$/.test(parsed.protocol)) throw new Error(); } catch { return fail(`"${url}" isn't a valid link.`); }
        p.fields.url = url;
        p.fields.label = str(o.label, 120) || (() => { try { return new URL(url).hostname.replace("www.", ""); } catch { return url; } })();
        p.label = `Add reference "${p.fields.label}" to ${projectName}`;
        break;
      }
      const title = str(o.title);
      if (!title) return fail("A new task needs a title.");
      p.fields.title = title;
      if ("due" in o) { const d = cleanDate(o.due, warnings, today); if (d.error) return fail(d.error); p.fields.due = d.value; }
      p.fields.priority = pri(o.priority) || "med";
      let phaseName = str(o.phaseTitle, 120);
      // The phase may come as an id (ph4) in phaseId or in phase/phaseTitle.
      const phaseRef = str(o.phaseId, 120) || (/^ph\d+$/i.test(phaseName) ? phaseName : "");
      if (phaseRef && /^ph\d+$/i.test(phaseRef)) {
        const ph = p.projectId && resolve(phaseRef, "phase", ctx);
        if (ph && getPhase(db, u, ph.id).project.id === p.projectId) { p.phaseId = ph.id; phaseName = getPhase(db, u, ph.id).phase.title; }
        else {
          // An id that isn't a phase of this project is never used as a title.
          // Small models point a task at a phase they just added by reusing an
          // old id: use the newest phase proposed for this project in this reply.
          const pending = ctx.pendingPhases && ctx.pendingPhases.get(p.projectId || p.projectRef);
          if (pending) phaseName = pending;
          else if (phaseName === phaseRef || !phaseName) return fail(`"${phaseRef}" isn't a phase of ${projectName}.`);
        }
      } else if (o.phaseId && !phaseName) phaseName = str(o.phaseId, 120); // a phase title in the id field
      if (!p.phaseId) p.phaseTitle = phaseName || "";
      p.label = `${p.fields.priority === "high" ? "🚩 " : ""}New task "${title}" → ${projectName}${phaseName ? ` / ${phaseName}` : ""}${p.fields.due ? `, due ${p.fields.due}` : ""}`;
      if (p.fields.due) p.ghost = { date: p.fields.due, title, label: projectName, kind: "task" };
      break;
    }
    case "update_task": case "complete_task": case "delete_task": {
      const r = resolve(o.id, "task", ctx, { projectHint: o.projectHint });
      if (!r) return fail(`Couldn't find the task "${str(o.id, 60)}".`);
      fuzzy(r);
      const { project, task } = getTask(db, u, r.id);
      p.targetId = r.id; p.targetKind = "task"; p.targetTitle = task.title; p.projectId = project.id; p.projectName = project.name;
      if (o.type === "delete_task") {
        p.label = `Delete task "${task.title}" from ${project.name}`;
        tierReasons.push("Deletes an item");
        p.ghost = { targetId: r.id, kind: "task", action: "delete", title: task.title, date: task.due || null, label: project.name };
        break;
      }
      if (o.type === "complete_task") {
        const done = o.done !== false;
        if (!!task.done === done) return fail(`"${task.title}" is already ${done ? "done" : "open"}.`);
        p.fields.done = done;
        p.label = `Mark "${task.title}" (${project.name}) ${done ? "done" : "not done"}`;
        p.ghost = { targetId: r.id, kind: "task", action: done ? "complete" : "reopen", title: task.title, label: project.name };
        break;
      }
      if (o.title) p.fields.title = str(o.title);
      if ("due" in o) { const d = cleanDate(o.due, warnings, today); if (d.error) return fail(d.error); p.fields.due = d.value; }
      if (o.priority && pri(o.priority)) p.fields.priority = pri(o.priority);
      p.diff = diffFields(task, p.fields);
      if (!p.diff.length) return noop(`TIVI's change to "${task.title}" doesn't change anything.`);
      if (task.priority === "high" && "due" in p.fields) tierReasons.push("Moves a 🚩 flagged item");
      p.label = `Update "${task.title}" (${project.name}): ${p.diff.map(d => `${d.label.toLowerCase()} ${d.to ?? "none"}`).join(", ")}`;
      if (p.fields.due) p.ghost = { date: p.fields.due, oldDate: task.due || null, title: p.fields.title || task.title, label: project.name, kind: "task", targetId: r.id, action: "move" };
      else p.ghost = { targetId: r.id, kind: "task", action: "edit", title: task.title, label: project.name };
      break;
    }
    case "create_note": {
      const text = str(o.text || o.title, 2000);
      if (!text) return fail("A note needs text.");
      p.fields.text = text;
      p.label = `New note "${text.slice(0, 60)}${text.length > 60 ? "…" : ""}"`;
      break;
    }
    case "create_reminder": {
      const text = str(o.text || o.title, 300);
      if (!text) return fail("A reminder needs text.");
      const at = reminderChecks(o.at, rules, warnings, now);
      if (at.error) return fail(at.error);
      p.fields.text = text; p.fields.at = at.value;
      p.label = `⏰ Remind ${at.date} ${at.time}: ${text}`;
      p.ghost = { date: at.date, title: `⏰ ${text}`, label: at.time, kind: "reminder" };
      break;
    }
    case "set_classes": {
      // A whole weekday's classes at once (the timetable is set day by day).
      const day = dayKey(o.day);
      if (!day) return fail(`"${str(o.day, 20)}" isn't a weekday (use Mon, Tue, …).`);
      const c = cleanClasses(o.classes);
      if (c.error) return fail(c.error);
      warnings.push(...c.warnings);
      const before = ((rules && rules.classes) || {})[day] || [];
      const sum = (l) => (l.length ? l.map((x) => `${x.from}–${x.to} ${x.name}${x.room ? ` (${x.room})` : ""}`).join(", ") : "no classes");
      if (sum(before) === sum(c.classes) && ((rules && rules.source) || {})[day] === "timetable") return noop("That's already your timetable for that day.");
      p.targetId = day;
      p.fields = { day, classes: c.classes };
      p.diff = [{ field: "classes", from: sum(before), to: sum(c.classes) }];
      const long = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" }[day];
      p.label = `📚 ${long}: ${c.classes.length ? c.classes.map((x) => `${x.from} ${x.name}`).join(", ") : "no classes"}`;
      break;
    }
    case "ask_choice": {
      if (nested) return fail("A choice can't contain another choice.");
      const question = str(o.question || o.title, 240);
      const raws = Array.isArray(o.choices) ? o.choices.slice(0, 4) : [];
      const choices = [];
      raws.forEach((c, i) => {
        const inner = c && (c.proposal || c.change || c.action);
        const v = inner ? validateProposal(inner, ctx, { pid: `${pid}.${i + 1}`, nested: true }) : null;
        if (v && v.ok) choices.push({ label: str(c.label, 120) || v.proposal.label, proposal: v.proposal });
      });
      if (!choices.length) return fail("TIVI asked a question but none of its options could be applied.");
      p.question = question || "Which one?";
      p.choices = choices;
      p.label = p.question;
      tierReasons.push("Needs your pick");
      break;
    }
    default:
      return fail(`TIVI suggested something I couldn't apply ("${str(o.type, 30)}").`);
  }

  // Anything with a warning needs an explicit tap, except a name match alone.
  if (warnings.some(w => !w.startsWith("Matched by name"))) tierReasons.push("Check the warning");
  if (warnings.some(w => w.startsWith("Matched by name"))) tierReasons.push("Matched by name");
  p.warnings = [...new Set(warnings)];
  p.tierReasons = [...new Set(tierReasons)];
  p.tier = p.tierReasons.length ? 2 : 1;
  p.hash = hashOf(p);
  // People check dates by weekday ("Wed 16 Dec"), and a wrong weekday from the
  // model is easy to spot that way. Display only: the label isn't in the hash.
  p.label = withWeekdays(p.label, now);
  return { ok: true, proposal: p };
}

/* ════════ 4. APPLY, CHECKPOINTS, UNDO ════════ */
/* A batch records the state of every entity before it was first touched
   (before: null means "didn't exist": undo deletes it). */
function makeRecorder(db, u) {
  const entries = new Map();
  return {
    touch(kind, id) {
      const key = `${kind}:${id}`;
      if (entries.has(key)) return;
      const list = lists[kind](db, u);
      const index = list.findIndex(x => x.id === id);
      entries.set(key, { kind, id, index, before: index === -1 ? null : structuredClone(list[index]) });
    },
    created(kind, id) {
      const key = `${kind}:${id}`;
      if (!entries.has(key)) entries.set(key, { kind, id, index: -1, before: null });
    },
    list() { return [...entries.values()]; },
  };
}

/* Apply one validated proposal inside withDb(). created: { pid: newId }
   for proposals applied earlier in this turn (dependencies). */
export function applyProposal(db, u, p, rec, created) {
  const f = p.fields;
  const projectFor = () => {
    const id = p.projectId || (p.projectRef && created[p.projectRef]);
    if (!id) return { error: "Its project wasn't created (keep the project first)." };
    const pr = getProject(db, u, id);
    if (!pr) return { error: "Its project no longer exists." };
    return { pr };
  };
  switch (p.type) {
    case "create_work": {
      const w = { id: newId(), type: "work", title: f.title, notes: f.notes || "", deadline: f.deadline ?? null, priority: f.priority || "med", done: false, completedAt: null, createdAt: Date.now() };
      lists.work(db, u).unshift(w); rec.created("work", w.id);
      return { ok: true, createdId: w.id };
    }
    case "update_work": case "complete_work": case "delete_work": {
      const w = getWork(db, u, p.targetId);
      if (!w) return { error: "That work item no longer exists." };
      rec.touch("work", w.id);
      if (p.type === "delete_work") { const l = lists.work(db, u); l.splice(l.indexOf(w), 1); return { ok: true }; }
      if (p.type === "complete_work") { w.done = f.done; w.completedAt = f.done ? Date.now() : null; return { ok: true }; }
      Object.assign(w, f);
      return { ok: true };
    }
    case "create_project": {
      const pr = { id: newId(), type: "project", name: f.name, description: f.description || "", deadline: f.deadline ?? null, pinned: false, phases: [], references: [], createdAt: Date.now() };
      lists.project(db, u).unshift(pr); rec.created("project", pr.id);
      return { ok: true, createdId: pr.id };
    }
    case "update_project": {
      const pr = getProject(db, u, p.targetId);
      if (!pr) return { error: "That project no longer exists." };
      rec.touch("project", pr.id); Object.assign(pr, f);
      return { ok: true };
    }
    case "add_phase": case "create_task": case "add_reference": {
      const { pr, error } = projectFor();
      if (error) return { error };
      rec.touch("project", pr.id);
      pr.phases = pr.phases || [];
      if (p.type === "add_phase") {
        if (!pr.phases.some(ph => ph.title.toLowerCase() === f.title.toLowerCase())) pr.phases.push({ id: newId(), title: f.title, order: pr.phases.length, tasks: [] });
        return { ok: true };
      }
      if (p.type === "add_reference") {
        pr.references = pr.references || [];
        pr.references.push({ id: newId(), url: f.url, label: f.label, type: refTypeOf(f.url), ytId: ytIdOf(f.url), addedAt: Date.now() });
        return { ok: true };
      }
      let phase = p.phaseId ? pr.phases.find(ph => ph.id === p.phaseId) : null;
      if (!phase) {
        const t = (p.phaseTitle || "").trim();
        phase = t ? pr.phases.find(ph => ph.title.toLowerCase() === t.toLowerCase()) : pr.phases[0];
        if (!phase) { phase = { id: newId(), title: t || "Tasks", order: pr.phases.length, tasks: [] }; pr.phases.push(phase); }
      }
      phase.tasks = phase.tasks || [];
      const task = { id: newId(), title: f.title, done: false, due: f.due ?? null, priority: f.priority || "med", doneAt: null };
      phase.tasks.push(task);
      return { ok: true, createdId: task.id };
    }
    case "update_task": case "complete_task": case "delete_task": {
      const loc = getTask(db, u, p.targetId);
      if (!loc) return { error: "That task no longer exists." };
      rec.touch("project", loc.project.id);
      if (p.type === "delete_task") { loc.phase.tasks.splice(loc.phase.tasks.indexOf(loc.task), 1); return { ok: true }; }
      if (p.type === "complete_task") { loc.task.done = f.done; loc.task.doneAt = f.done ? Date.now() : null; return { ok: true }; }
      Object.assign(loc.task, f);
      return { ok: true };
    }
    case "create_note": {
      const n = { id: newId(), text: f.text, at: Date.now() };
      lists.note(db, u).unshift(n); rec.created("note", n.id);
      return { ok: true, createdId: n.id };
    }
    case "set_classes": {
      const list = lists.classday(db, u);
      const e = list.find((x) => x.id === f.day);
      if (e) { rec.touch("classday", e.id); e.classes = structuredClone(f.classes); }
      else { list.push({ id: f.day, classes: structuredClone(f.classes) }); rec.created("classday", f.day); }
      return { ok: true };
    }
    case "create_reminder": {
      const r = { id: newId(), text: f.text, at: new Date(f.at).getTime(), fired: false, createdAt: Date.now() };
      lists.reminder(db, u).push(r); rec.created("reminder", r.id);
      return { ok: true, createdId: r.id };
    }
  }
  return { error: `Unknown change type "${p.type}".` };
}

/** What each touched entity looks like now (recorded right after a batch applies). */
export function afterImages(db, u, entries) {
  return entries.map((e) => { const cur = lists[e.kind](db, u).find((x) => x.id === e.id); return { ...e, after: cur ? structuredClone(cur) : null }; });
}
/** Entities a batch touched that changed since it applied (undoing would erase that change). */
export function changedSince(db, u, entries) {
  const out = [];
  for (const e of entries) {
    if (!("after" in e)) continue; // batches recorded before after-images existed
    const cur = lists[e.kind](db, u).find((x) => x.id === e.id) || null;
    if (JSON.stringify(cur) !== JSON.stringify(e.after)) out.push(e.after?.title || e.after?.name || e.before?.title || e.before?.name || e.id);
  }
  return out;
}

export function restoreEntries(db, u, entries) {
  for (const e of [...entries].reverse()) {
    const list = lists[e.kind](db, u);
    const i = list.findIndex(x => x.id === e.id);
    if (e.before === null) { if (i !== -1) list.splice(i, 1); continue; }
    if (i !== -1) list[i] = structuredClone(e.before);
    else list.splice(Math.max(0, Math.min(e.index, list.length)), 0, structuredClone(e.before));
  }
}

export { makeRecorder };
