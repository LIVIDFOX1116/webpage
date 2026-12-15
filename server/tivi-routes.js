/* ════════════════════════════════════════
   TIVI ROUTES -- streaming turns, per-proposal review, checkpoints, undo.

   POST /api/tivi/stream        one turn, streamed as server-sent events
   POST /api/tivi/apply         apply chosen proposals (bound to their hash)
   POST /api/tivi/reject        discard proposals
   POST /api/tivi/undo          undo one applied batch
   POST /api/tivi/restore-turn  undo everything a turn applied
   GET  /api/tivi/log           the append-only audit trail

   Events use AG-UI names where one fits (RUN_STARTED, TEXT_MESSAGE_CONTENT,
   STATE_SNAPSHOT, ...) plus TIVI-specific ones (STATUS, PROPOSAL_ADDED,
   PROPOSAL_DROPPED). Each turn's proposals are stored server-side, so what
   gets applied is exactly what was shown, never something the client sent.
════════════════════════════════════════ */
import { expandPlan } from "./planner.js";
import { effectiveRules } from "./timetable.js";
import { newId } from "./auth.js";
import { buildTiviPromptParts, loadTiviRules } from "./tivi.js";
import {
  buildAliases, createLineParser, createThinkSplitter, validateProposal,
  applyProposal, makeRecorder, restoreEntries, afterImages, changedSince, MAX_PROPOSALS,
} from "./tivi-protocol.js";
const MAX_PLAN = 32; // a project plan may add up to this many drafts (phases + tasks)

/* Planning a project (not "plan my day"): TIVI must answer with plan_project,
   so the planner sets the dates. Asked from a project page, with files
   attached, or in words like "break down", "requirements", "brief". */
export function isPlanningRequest(message, attachments = [], view = null) {
  const m = String(message || "");
  if (/\bplan (?:my |the |out )?(?:day|today|tonight|evening|morning|tomorrow|week|weekend)\b/i.test(m)) return false;
  const planWords = /\b(?:plan|planning|break(?:\s+(?:it|this|them|that))?\s+down|breakdown|requirements?|brief|syllabus|rubric|milestones?|roadmap|deliverables?|tasks?\s+(?:for|under|in))\b/i.test(m);
  const projecty = /\b(?:project|assignment|course|thesis|report|coursework|lab|processing)\b/i.test(m) || (view && view.name === "project") || (attachments && attachments.length > 0);
  return planWords && !!projecty;
}

const KEEP_TURNS = 30, KEEP_BATCHES = 60, KEEP_LOG = 2000;

function ensure(db, u) {
  for (const k of ["tiviTurns", "tiviBatches", "tiviLog"]) { db[k] = db[k] || {}; db[k][u] = db[k][u] || []; }
}
function log(db, u, event, detail = {}) {
  ensure(db, u);
  const l = db.tiviLog[u];
  l.push({ at: Date.now(), event, ...detail });
  if (l.length > KEEP_LOG) l.splice(0, l.length - KEEP_LOG);
}

/* Count what TIVI is about to read, for a specific first status line. */
function readingStatus(db, u) {
  const today = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const ds = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
  let open = 0, overdue = 0;
  for (const w of (db.workItems || {})[u] || []) if (!w.done) { open++; if (w.deadline && w.deadline < ds) overdue++; }
  for (const pr of (db.projects || {})[u] || []) for (const ph of pr.phases || []) for (const t of ph.tasks || []) {
    if (!t.done) { open++; if (t.due && t.due < ds) overdue++; }
  }
  if (overdue) return `Reading your ${overdue} overdue ${overdue === 1 ? "item" : "items"}…`;
  if (open) return `Reading your ${open} open ${open === 1 ? "item" : "items"}…`;
  return "Reading your timeline…";
}

export function registerTiviRoutes(app, { requireAuth, readDb, withDb, PROVIDERS, providerCreds, validateAttachments, addPdfText }) {

  /* ─── one streamed turn ─── */
  app.post("/api/tivi/stream", requireAuth, async (req, res) => {
    const body = req.body || {};
    const checked = validateAttachments(body.attachments);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const attachments = checked.attachments;
    let message = String(body.message || "").trim();
    if (!message && !attachments.length) return res.status(400).json({ error: "Message is required." });
    if (!message) message = attachments.length > 1 ? "Here are some files." : "Here's a file.";

    const prefs = req.user.prefs || {};
    const providerName = process.env.TIVI_MOCK === "1" ? "mock" : (prefs.aiProvider || "anthropic");
    const provider = PROVIDERS[providerName];
    if (!provider) return res.status(400).json({ error: `Unknown provider "${providerName}".` });

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders?.();
    const turnId = newId();
    const u = req.user.id;
    let closed = false;
    const send = (type, data = {}) => { if (!closed) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`); };
    const ctrl = new AbortController();
    res.on("close", () => { closed = true; ctrl.abort(); });
    const keepAlive = setInterval(() => { if (!closed) res.write(": ping\n\n"); }, 15000);

    try {
      send("RUN_STARTED", { turnId });
      const db = await readDb();
      send("STATUS", { text: readingStatus(db, u), phase: "reading" });

      if (providerName !== "anthropic" && attachments.some(a => a.kind === "pdf")) await addPdfText(attachments);
      const aliases = buildAliases(u, db);
      const rules = effectiveRules(db, u, await loadTiviRules(u));
      const parts = await buildTiviPromptParts(u, db, aliases, rules);
      const { stable } = parts;
      let { live } = parts;
      // The page the user is on: "add tasks" from a project page means that project.
      const view = body.view && typeof body.view === "object" ? body.view : null;
      if (view && view.name === "project" && typeof view.id === "string") {
        const alias = aliases.byId[view.id];
        const pr = ((db.projects || {})[u] || []).find((x) => x.id === view.id);
        if (alias && pr) live += `

===== WHERE THE USER IS =====
They are looking at the project ${alias} "${pr.name}". "This project", "here" or tasks without a named project mean ${alias}: use projectId "${alias}", don't create a new project.`;
      }
      // Planning a project: answer with one plan_project, so the planner sets the dates.
      const planMode = isPlanningRequest(message, attachments, view);
      if (planMode) live += `\n\n===== PLANNING MODE =====\nThe user wants a project planned. Reply with ONE plan_project: every requirement and deliverable as tasks in working order, each with an honest hours estimate, no dates on tasks (the app schedules them around their classes and pace). Every dated event in the brief before the deadline (demo, check-in, presentation, draft due) MUST go in "milestones" with its date. If the deadline or deliverables are unknown, ask at most 2 short questions instead and propose nothing.`;
      let messages =[...(Array.isArray(body.history) ? body.history : []), { role: "user", content: message }]
        .filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
        .slice(-20);
      while (messages.length && messages[0].role !== "user") messages.shift();

      const ctx = { db, userId: u, aliases, rules, now: new Date(), viewProject: view && view.name === "project" ? (aliases.byId[view.id] || null) : null, pendingProjects: new Map(), proposalsByPid: new Map() };
      const proposals = [];
      const plan = [];
      let say = "", textStarted = false, reasoningStarted = false, memory = null, dropped = 0, seq = 0;
      const noops = []; // changes that set values already there: quiet unless nothing else was proposed
      const dropReasons = []; // kept in TIVI's log, so a dropped change can be explained later

      // A project plan: TIVI gives the tasks and effort, the planner gives the dates
      // (see planner.js), and each piece becomes an ordinary draft below.
      const planNotes = [];
      let planned = 0;
      const addPlan = (raw) => {
        send("STATUS", { text: "Scheduling the plan around your classes…", phase: "proposing" });
        const exp = expandPlan(raw, { db, userId: u, aliases, rules, user: req.user, now: ctx.now, viewProjectId: view && view.name === "project" ? view.id : null });
        if (exp.error) { dropped++; dropReasons.push(exp.error); send("PROPOSAL_DROPPED", { reason: exp.error }); return; }
        planNotes.push(exp.summary);
        for (const p of exp.proposals) addProposal(p, { fromPlan: true });
      };
      const addProposal = (raw, { fromPlan = false } = {}) => {
        if (raw && raw.type === "plan_project") return addPlan(raw);
        // Plan drafts and ordinary changes have separate limits; count only accepted ones.
        if (fromPlan ? planned >= MAX_PLAN : proposals.length - planned >= MAX_PROPOSALS) {
          dropped++;
          send("PROPOSAL_DROPPED", { reason: fromPlan ? `The plan has more than ${MAX_PLAN} steps. Ask TIVI to plan the rest after reviewing these.` : `TIVI proposed more than ${MAX_PROPOSALS} changes. Ask for the rest after reviewing these.` });
          return;
        }
        if (raw && raw.invalid) { dropped++; send("PROPOSAL_DROPPED", { reason: "TIVI wrote a change I couldn't read." }); return; }
        const pid = `q${++seq}`;
        const v = validateProposal(raw, ctx, { pid });
        if (!v.ok) { console.log(`[tivi] rejected ${JSON.stringify(raw).slice(0, 300)}: ${v.reason}`); if (!v.noop && dropReasons.length < 10) dropReasons.push(`${v.reason} [${JSON.stringify(raw).slice(0, 160)}]`); }
        if (!v.ok && v.noop) { noops.push(v.reason); return; }
        if (!v.ok) { dropped++; send("PROPOSAL_DROPPED", { reason: v.reason }); return; }
        proposals.push(v.proposal);
        if (fromPlan) planned++;
        ctx.proposalsByPid.set(pid, v.proposal);
        if (plan.length) { plan.forEach(s => { if (s.status !== "completed") s.status = "completed"; }); send("STATE_SNAPSHOT", { plan }); }
        send("STATUS", { text: `Drafting change ${proposals.length}…`, phase: "proposing" });
        send("PROPOSAL_ADDED", { turnId, proposal: v.proposal });
      };

      const parser = createLineParser({
        onText(delta) {
          if (!textStarted) { textStarted = true; send("TEXT_MESSAGE_START", { messageId: turnId }); }
          say += delta;
          send("TEXT_MESSAGE_CONTENT", { messageId: turnId, delta });
        },
        onStep(text) {
          if (plan.length) plan[plan.length - 1].status = "completed";
          plan.push({ id: `s${plan.length + 1}`, text, status: "inProgress" });
          send("STATE_SNAPSHOT", { plan });
          send("STATUS", { text: "Planning…", phase: "planning" });
        },
        onProposal: addProposal,
        onMemory(m) { if (!memory) memory = String(m.text || "").trim().slice(0, 300) || null; },
        onLegacyActions(arr) { arr.forEach(addProposal); },
      });
      const splitter = createThinkSplitter(
        (t) => parser.push(t),
        (r) => {
          if (!reasoningStarted) { reasoningStarted = true; send("STATUS", { text: "Thinking…", phase: "thinking" }); }
          send("REASONING_MESSAGE_CONTENT", { delta: r });
        },
      );

      const result = await (provider.stream
        ? provider.stream(
            { ...(await providerCreds(providerName, req.user)), model: prefs.aiModel, systemPrompt: `${stable}\n\n${live}`, systemParts: { stable, live }, messages, attachments, structured: { aliases, ...dateHelp(rules), planOnly: planMode } },
            { onText: (d) => splitter.push(d), onReasoning: (r) => splitter.push(`<think>${r}</think>`), signal: ctrl.signal },
          )
        : provider.chat({ ...(await providerCreds(providerName, req.user)), model: prefs.aiModel, systemPrompt: `${stable}\n\n${live}`, systemParts: { stable, live }, messages, attachments })
            .then(r => { if (r.text) splitter.push(r.text); return r; }));
      splitter.end();
      parser.end();
      // The planner's own summary (pace, last due date, warnings), after TIVI's words.
      if (planNotes.length) {
        const extra = (say.trim() ? "\n\n" : "") + planNotes.join("\n\n");
        if (!textStarted) { textStarted = true; send("TEXT_MESSAGE_START", { messageId: turnId }); }
        say += extra;
        send("TEXT_MESSAGE_CONTENT", { messageId: turnId, delta: extra });
      }
      if (textStarted) send("TEXT_MESSAGE_END", { messageId: turnId });
      plan.forEach(s => { s.status = result.aborted ? (s.status === "completed" ? "completed" : "canceled") : "completed"; });
      if (plan.length) send("STATE_SNAPSHOT", { plan });

      if (result.error && !proposals.length && !say.trim()) {
        send("RUN_ERROR", { message: result.error });
        await withDb(async (d) => log(d, u, "turn_error", { turnId, error: result.error }));
        return;
      }
      // The model failed partway: what arrived is shown, but say plainly it's incomplete.
      if (result.error && !result.aborted) { dropped++; dropReasons.push(`Cut off: ${result.error}`); send("PROPOSAL_DROPPED", { reason: `The reply was cut off, so this plan may be incomplete. ${result.error}` }); }

      // Honesty guard: with nothing proposed, say why, so a reply like "Done,
      // I've moved it" never stands alone over zero changes.
      if (!proposals.length && !result.aborted) {
        noops.forEach((reason) => { dropped++; send("PROPOSAL_DROPPED", { reason }); });
        if (!noops.length && !dropped && claimsChange(say)) {
          dropped++;
          send("PROPOSAL_DROPPED", { reason: "TIVI described a change but didn't draft one. Nothing was changed: ask again, or say exactly what to change." });
        }
      }

      // Persist the turn so its proposals can be applied, then finish.
      await withDb(async (d) => {
        ensure(d, u);
        d.tiviTurns[u].push({
          turnId, createdAt: Date.now(), message: message.slice(0, 300),
          proposals, states: Object.fromEntries(proposals.map(p => [p.pid, "proposed"])), created: {},
        });
        if (d.tiviTurns[u].length > KEEP_TURNS) d.tiviTurns[u].splice(0, d.tiviTurns[u].length - KEEP_TURNS);
        if (memory) {
          d.memory = d.memory || {}; d.memory[u] = d.memory[u] || [];
          if (!d.memory[u].some(m => m.text.toLowerCase() === memory.toLowerCase())) d.memory[u].push({ id: newId(), text: memory, createdAt: Date.now() });
          else memory = null;
        }
        log(d, u, "turn", { turnId, proposed: proposals.map(p => ({ pid: p.pid, type: p.type, label: p.label, tier: p.tier })), dropped, dropReasons, aborted: !!result.aborted });
      });
      if (memory) send("CUSTOM", { name: "memory_saved", value: memory });

      const historyText = (say.trim() || "(no text)") + (proposals.length ? `\n[Proposed: ${proposals.map(p => p.label).join("; ")}]` : "");
      send("RUN_FINISHED", { turnId, proposals: proposals.length, dropped, aborted: !!result.aborted, historyText });
    } catch (e) {
      console.error("TIVI stream failed:", e);
      send("RUN_ERROR", { message: "Something went wrong while TIVI was replying. Try again." });
    } finally {
      clearInterval(keepAlive);
      if (!closed) res.end();
    }
  });

  /* ─── apply chosen proposals (one batch = one checkpoint) ───
     items: [{ pid, hash, choice? }]. The hash binds approval to the exact
     proposal that was shown; a mismatch is refused. */
  app.post("/api/tivi/apply", requireAuth, async (req, res) => {
    const { turnId, items } = req.body || {};
    if (!turnId || !Array.isArray(items) || !items.length) return res.status(400).json({ error: "Send { turnId, items: [{ pid, hash }] }." });
    const u = req.user.id;
    const out = await withDb(async (db) => {
      ensure(db, u);
      const turn = db.tiviTurns[u].find(t => t.turnId === turnId);
      if (!turn) return { status: 404, error: "That TIVI turn has expired. Ask again." };
      const order = new Map(turn.proposals.map((p, i) => [p.pid, i]));
      const wanted = items.filter(it => order.has(it.pid)).sort((a, b) => order.get(a.pid) - order.get(b.pid));
      const rec = makeRecorder(db, u);
      const applied = [], failed = [];
      for (const it of wanted) {
        const p = turn.proposals[order.get(it.pid)];
        const state = turn.states[p.pid];
        // A discarded change can never be applied (say, from a second tab still showing
        // it as proposed). An undone one may be kept again on purpose.
        if (state === "applied") { failed.push({ pid: p.pid, error: "Already applied." }); continue; }
        if (state === "rejected") { failed.push({ pid: p.pid, error: "You discarded this change. Ask TIVI again if you want it." }); continue; }
        if (it.hash !== p.hash) { failed.push({ pid: p.pid, error: "This change was revised. Review it again." }); continue; }
        let target = p;
        if (p.type === "ask_choice") {
          target = (p.choices || [])[Number(it.choice)]?.proposal;
          if (!target) { failed.push({ pid: p.pid, error: "Pick one of the options first." }); continue; }
        }
        const r = applyProposal(db, u, target, rec, turn.created);
        if (r.ok) {
          turn.states[p.pid] = "applied";
          if (r.createdId) turn.created[p.pid] = r.createdId;
          if (p.type === "ask_choice") turn.chosen = { ...(turn.chosen || {}), [p.pid]: Number(it.choice) };
          applied.push(p.pid);
          log(db, u, "applied", { turnId, pid: p.pid, label: target.label });
        } else {
          turn.states[p.pid] = "failed";
          failed.push({ pid: p.pid, error: r.error });
          log(db, u, "failed", { turnId, pid: p.pid, label: target.label, error: r.error });
        }
      }
      let batchId = null;
      if (applied.length) {
        batchId = newId();
        db.tiviBatches[u].push({ batchId, turnId, pids: applied, entries: afterImages(db, u, rec.list()), at: Date.now(), undone: false });
        if (db.tiviBatches[u].length > KEEP_BATCHES) db.tiviBatches[u].splice(0, db.tiviBatches[u].length - KEEP_BATCHES);
      }
      return { batchId, applied, failed, states: turn.states };
    });
    if (out.error) return res.status(out.status || 400).json({ error: out.error });
    res.json(out);
  });

  app.post("/api/tivi/reject", requireAuth, async (req, res) => {
    const { turnId, pids } = req.body || {};
    if (!turnId || !Array.isArray(pids)) return res.status(400).json({ error: "Send { turnId, pids: [...] }." });
    const u = req.user.id;
    const out = await withDb(async (db) => {
      ensure(db, u);
      const turn = db.tiviTurns[u].find(t => t.turnId === turnId);
      if (!turn) return { error: "That TIVI turn has expired." };
      for (const pid of pids) {
        if (turn.states[pid] === "proposed" || turn.states[pid] === "failed") {
          turn.states[pid] = "rejected";
          log(db, u, "rejected", { turnId, pid, label: turn.proposals.find(p => p.pid === pid)?.label });
        }
      }
      return { states: turn.states };
    });
    if (out.error) return res.status(404).json(out);
    res.json(out);
  });

  /* Undo is refused when an item it would restore was edited after TIVI changed it
     (by you, or by another turn): restoring the before-image would erase that edit.
     The cascade is simulated on a copy, so a batch undone first is accounted for. */
  function undoBlocked(db, u, seq) {
    const sim = structuredClone(db);
    for (const b of seq) {
      const changed = changedSince(sim, u, b.entries);
      if (changed.length) return `Can't undo: "${String(changed[0]).slice(0, 60)}" changed after TIVI's edit, and undoing would erase that. Change it back by hand instead.`;
      restoreEntries(sim, u, b.entries);
    }
    return null;
  }

  /* Undo one batch: restore every entity it touched to its before-image. */
  function undoBatch(db, u, batch) {
    restoreEntries(db, u, batch.entries);
    batch.undone = true;
    const turn = db.tiviTurns[u].find(t => t.turnId === batch.turnId);
    if (turn) for (const pid of batch.pids) { turn.states[pid] = "undone"; delete turn.created[pid]; }
    log(db, u, "undone", { turnId: batch.turnId, batchId: batch.batchId, pids: batch.pids });
    return turn;
  }

  app.post("/api/tivi/undo", requireAuth, async (req, res) => {
    const { batchId } = req.body || {};
    const u = req.user.id;
    const out = await withDb(async (db) => {
      ensure(db, u);
      const batch = db.tiviBatches[u].find(b => b.batchId === batchId);
      if (!batch) return { error: "That change can no longer be undone." };
      if (batch.undone) return { error: "Already undone." };
      // Later batches of the same turn touched the same items; undo them first.
      const later = db.tiviBatches[u].filter(b => !b.undone && b.at > batch.at && b.turnId === batch.turnId).reverse();
      const blocked = undoBlocked(db, u, [...later, batch]);
      if (blocked) return { error: blocked };
      let turn = null;
      for (const b of [...later, batch]) turn = undoBatch(db, u, b);
      return { turnId: batch.turnId, states: turn ? turn.states : {} };
    });
    if (out.error) return res.status(409).json(out);
    res.json(out);
  });

  app.post("/api/tivi/restore-turn", requireAuth, async (req, res) => {
    const { turnId } = req.body || {};
    const u = req.user.id;
    const out = await withDb(async (db) => {
      ensure(db, u);
      const batches = db.tiviBatches[u].filter(b => b.turnId === turnId && !b.undone).reverse();
      if (!batches.length) return { error: "Nothing from that turn is left to undo." };
      const blocked = undoBlocked(db, u, batches);
      if (blocked) return { error: blocked };
      let turn = null;
      for (const b of batches) turn = undoBatch(db, u, b);
      log(db, u, "restored_turn", { turnId });
      return { turnId, states: turn ? turn.states : {}, undone: batches.length };
    });
    if (out.error) return res.status(409).json(out);
    res.json(out);
  });

  app.get("/api/tivi/log", requireAuth, async (req, res) => {
    const db = await readDb();
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    res.json({ log: ((db.tiviLog || {})[req.user.id] || []).slice(-limit).reverse() });
  });
}


/* Does the reply claim a change was made? ("Done.", "I've moved…", "I added…") */
export function claimsChange(text) {
  return /\b(done|all set)\b[.!]|\bI(?:'ve| have)?\s+(?:now\s+)?(?:moved|added|created|updated|scheduled|rescheduled|set|changed|deleted|removed|marked|completed|broken|split|flagged|renamed|pushed)\b/i.test(String(text || ""));
}

/* Date facts a small model shouldn't compute itself: today, the next 7 days
   by weekday, and today's class blocks from the rules file. */
export function dateHelp(rules, now = new Date()) {
  const iso = (d) => d.toLocaleDateString("en-CA");
  const wd = (d, style = "long") => d.toLocaleDateString("en-US", { weekday: style });
  const week = [];
  // Named classes from the timetable when there are any; plain time blocks otherwise.
  const classesOn = (d) => {
    const day = wd(d, "short");
    const named = rules && rules.classes && rules.classes[day];
    if (named) return named.map((c) => `${c.from}-${c.to} ${c.name}`);
    return (rules && rules.classBlocks && rules.classBlocks[day]) || [];
  };
  for (let i = 1; i <= 7; i++) {
    const d = new Date(now); d.setDate(d.getDate() + i);
    const c = classesOn(d);
    week.push(`${wd(d, "short")} ${iso(d)} (${c.length ? `classes ${c.join(", ")}` : "no classes"})`);
  }
  return { today: `${wd(now)} ${iso(now)}`, week, classesToday: classesOn(now) };
}
