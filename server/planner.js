/* ════════════════════════════════════════
   PROJECT PLANNER — TIVI decides WHAT (phases, tasks, effort, order);
   this file decides WHEN, with calendar maths instead of model guesses.

   The model proposes one plan_project:
     { type: "plan_project", projectId: "p3" | name: "New project",
       deadline: "YYYY-MM-DD", milestones?: [{ title, date }],
       phases: [{ title, tasks: [{ title, hours, priority? }] }],
       assumptions?: [..], why }
   schedulePlan() lays the tasks out in order (phases one after another,
   tasks in order), at the user's pace: hours per day around their classes,
   spread so the work ends a day or two before the deadline. expandPlan()
   turns that into ordinary drafts (create_project / add_phase /
   create_task with due dates), which then go through the same checks,
   ghosts, keep and undo as every other change.
════════════════════════════════════════ */

export const PLANNER_DEFAULTS = { classDayHours: 1, freeDayHours: 2 };
export const plannerPrefs = (user) => ({ ...PLANNER_DEFAULTS, ...((user && user.prefs && user.prefs.planner) || {}) });

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n) => String(n).padStart(2, "0");
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return isoDay(d); };
const daysBetween = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400000);
const realDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && isoDay(parseDay(s)) === s;
const str = (v, max = 160) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** "2026-12-22" → "Tue 22 Dec" (how people check dates). */
export const fmtDay = (s) => { const d = parseDay(s); return `${DOW[d.getDay()]} ${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}`; };
export const fmtHours = (h) => (h < 1 ? `${Math.round(h * 60)} min` : Number.isInteger(h) ? `${h} h` : `${h.toFixed(1).replace(/\.0$/, "")} h`);

/** Hours available for project work on a day: less on days with classes. */
export function capacity(day, rules, prefs) {
  const classes = ((rules && rules.classes) || {})[DOW[parseDay(day).getDay()]] || [];
  const h = Number(classes.length ? prefs.classDayHours : prefs.freeDayHours);
  return Number.isFinite(h) && h > 0.25 ? h : 0.25; // never zero, so scheduling always moves forward
}

/** Finish early: 2 days for longer projects, 1 for short ones, none if it's nearly due. */
export function bufferDays(start, deadline) {
  const span = daysBetween(start, deadline);
  return span >= 10 ? 2 : span >= 3 ? 1 : 0;
}

/**
 * Lay tasks out in order. Returns { items: [{ phase, title, hours, priority, due }],
 * end, buffer, totalHours, available, pace, warnings }.
 */
export function schedulePlan({ phases, deadline, start, rules, prefs }) {
  const warnings = [];
  const flat = [];
  for (const ph of phases) for (const t of ph.tasks) flat.push({ phase: ph.title, ...t });
  const buffer = bufferDays(start, deadline);
  const end = addDays(deadline, -buffer);
  const totalHours = flat.reduce((a, t) => a + t.hours, 0);
  let available = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) available += capacity(d, rules, prefs);
  // Spread the work so it ends near `end`: never thinner than half the daily hours
  // (slack if something slips). If it's more than the usual pace allows, every day
  // gets proportionally more (up to 3x), rather than piling it all on the deadline.
  const pace = available > 0 ? Math.min(3, Math.max(0.5, totalHours / available)) : 1;
  if (pace > 1) {
    const r = (h) => fmtHours(Math.round(h * pace * 4) / 4);
    warnings.push(`This needs about ${fmtHours(totalHours)}, but your usual pace gives about ${fmtHours(available)} before ${fmtDay(end)}. To finish on time, plan on about ${r(prefs.classDayHours)} on class days and ${r(prefs.freeDayHours)} on free days, or move the deadline.`);
  }

  let day = start, left = capacity(day, rules, prefs) * pace;
  const items = [];
  for (const t of flat) {
    let need = t.hours;
    while (need > 1e-6) {
      if (left <= 1e-6) {
        day = addDays(day, 1);
        // Past the planned end: squeeze the rest in before the real deadline.
        left = capacity(day, rules, prefs) * (day > end ? 1.5 : pace);
        continue;
      }
      const used = Math.min(need, left);
      need -= used; left -= used;
    }
    let due = day;
    if (due > deadline) { due = deadline; if (!warnings.some((w) => w.startsWith("Some tasks"))) warnings.push("Some tasks don't fit before the deadline at your pace, so they're all due on the deadline day."); }
    items.push({ ...t, due });
  }
  return { items, end, buffer, totalHours, available, pace, warnings };
}

/** Check the model's plan_project and turn it into ordinary drafts. */
export function expandPlan(raw, { db, userId, aliases, rules, user, now = new Date(), viewProjectId = null }) {
  const prefs = plannerPrefs(user);
  const today = isoDay(now);
  // Start today if there's still an evening ahead, otherwise tomorrow.
  const start = now.getHours() < 18 ? today : addDays(today, 1);

  // Which project: an existing one (by id or by name) or a new one.
  const projects = (db.projects || {})[userId] || [];
  const ref = str(raw.projectId, 120).toLowerCase();
  const byAlias = ref && aliases && aliases.byAlias[ref];
  let existing = byAlias && byAlias.kind === "project" ? projects.find((p) => p.id === byAlias.id) : null;
  const name = str(raw.name || raw.project || raw.title, 120) || (existing ? existing.name : "");
  if (!existing && name) existing = projects.find((p) => p.name.trim().toLowerCase() === name.toLowerCase()) || null;
  // No project named: it's the one the user is looking at.
  if (!existing && !name && viewProjectId) existing = projects.find((p) => p.id === viewProjectId) || null;
  if (!existing && !name) return { error: "TIVI's plan didn't say which project it's for. Open the project first, or name it in your message." };

  const deadline = str(raw.deadline, 10) || (existing && existing.deadline) || "";
  if (!realDay(deadline)) return { error: "To plan this, TIVI needs the deadline. When is it due?" };
  if (deadline < start) return { error: `The deadline (${deadline}) has already passed.` };
  // Scheduling walks the calendar day by day, so keep it to a sensible horizon.
  if (daysBetween(start, deadline) > 366) return { error: `The deadline (${deadline}) is over a year away. Plan it closer to the time, or give a nearer milestone.` };

  // Phases and tasks: at most 6 phases, 24 tasks; each task gets an effort in hours.
  const phases = [];
  let count = 0;
  for (const ph of (Array.isArray(raw.phases) ? raw.phases : []).slice(0, 6)) {
    const title = str(ph && (ph.title || ph.name), 80);
    const tasks = [];
    for (const t of (Array.isArray(ph && ph.tasks) ? ph.tasks : [])) {
      if (count >= 24) break;
      const tt = str(typeof t === "string" ? t : t && (t.title || t.name), 140);
      if (!tt) continue;
      let hours = Number(t && (t.hours ?? t.effort ?? t.estimate));
      if (!Number.isFinite(hours) || hours <= 0) hours = 1;
      hours = Math.min(20, Math.max(0.25, Math.round(hours * 4) / 4));
      tasks.push({ title: tt, hours, priority: ["low", "med", "high"].includes(t && t.priority) ? t.priority : "med" });
      count++;
    }
    if (title && tasks.length) phases.push({ title, tasks });
  }
  if (!phases.length) return { error: "TIVI's plan had no tasks in it." };

  const s = schedulePlan({ phases, deadline, start, rules, prefs });
  const why = str(raw.why, 200) || "Part of the project plan";
  const projectRef = existing ? aliases.byId[existing.id] : name;
  const out = [];
  if (!existing) out.push({ type: "create_project", name, deadline, description: str(raw.description, 400), why });
  const have = new Set(((existing && existing.phases) || []).map((p) => p.title.trim().toLowerCase()));
  for (const ph of phases) {
    if (!have.has(ph.title.toLowerCase())) out.push({ type: "add_phase", projectId: projectRef, title: ph.title, why });
  }
  for (const it of s.items) {
    out.push({ type: "create_task", projectId: projectRef, phase: it.phase, title: `${it.title} (${fmtHours(it.hours)})`, due: it.due, priority: it.priority, why: `About ${fmtHours(it.hours)} of work, scheduled at your pace` });
  }
  // Milestones with fixed dates become high-priority tasks in the phase underway then.
  for (const m of (Array.isArray(raw.milestones) ? raw.milestones : []).slice(0, 3)) {
    const t = str(m && m.title, 120), d = str(m && m.date, 10);
    if (!t || !realDay(d) || d < today || d > deadline) continue;
    const at = [...s.items].reverse().find((i) => i.due <= d) || s.items[0];
    out.push({ type: "create_task", projectId: projectRef, phase: at.phase, title: `Milestone: ${t}`, due: d, priority: "high", why: "A fixed date from the brief" });
    const late = s.items.filter((i) => i.phase === at.phase && i.due > d);
    if (late.length) s.warnings.push(`"${t}" is on ${fmtDay(d)}, but ${late.length} task${late.length > 1 ? "s" : ""} in ${at.phase} land after it at your pace.`);
  }

  const last = s.items[s.items.length - 1].due;
  const assumptions = (Array.isArray(raw.assumptions) ? raw.assumptions : []).map((a) => str(a, 160).replace(/[.;\s]+$/, "")).filter(Boolean).slice(0, 3);
  const summary = [
    `📋 Planned ${s.items.length} task${s.items.length > 1 ? "s" : ""} (about ${fmtHours(s.totalHours)}) at your pace: ${fmtHours(prefs.classDayHours)} on class days, ${fmtHours(prefs.freeDayHours)} on free days.`,
    `Last task due ${fmtDay(last)}${last < deadline ? `, ${daysBetween(last, deadline)} day${daysBetween(last, deadline) === 1 ? "" : "s"} before the deadline (${fmtDay(deadline)})` : ` (the deadline)`}.`,
    ...s.warnings.map((w) => `⚠️ ${w}`),
    ...(assumptions.length ? [`Assumed: ${assumptions.join("; ")}.`] : []),
  ].join("\n");
  return { proposals: out, summary, schedule: s };
}
