/* ════════════════════════════════════════
   TIMETABLE — your classes, per weekday, with names.
   Stored per user as one entry per weekday:
     db.timetable[uid] = [{ id: "Mon", classes: [{ from, to, name, room }] }]
   (a list with ids, so TIVI's keep / undo / restore work on it unchanged).
   A weekday you've set overrides tivi/rules.local.json for that day; days
   you haven't set still come from the file. An entry with no classes means
   "no classes that day".
════════════════════════════════════════ */

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_NAMES = { mon: "Mon", monday: "Mon", tue: "Tue", tues: "Tue", tuesday: "Tue", wed: "Wed", weds: "Wed", wednesday: "Wed", thu: "Thu", thur: "Thu", thurs: "Thu", thursday: "Thu", fri: "Fri", friday: "Fri", sat: "Sat", saturday: "Sat", sun: "Sun", sunday: "Sun" };
export const dayKey = (v) => DAY_NAMES[String(v || "").trim().toLowerCase().replace(/\.$/, "")] || null;
export const timetableList = (db, u) => ((db.timetable = db.timetable || {})[u] = db.timetable[u] || []);

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** "8:00", "08:00", "8", "14.30" → "08:00"; anything else → null. */
export function cleanTime(v) {
  const m = String(v ?? "").trim().match(/^(\d{1,2})(?:[:.](\d{2}))?$/);
  if (!m) return null;
  const h = +m[1], mi = m[2] ? +m[2] : 0;
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}

/** Check one day's classes. Returns { classes, error?, warnings }. */
export function cleanClasses(raw) {
  if (!Array.isArray(raw)) return { error: "Classes must be a list.", classes: [], warnings: [] };
  if (raw.length > 12) return { error: "That's more than 12 classes in one day.", classes: [], warnings: [] };
  const classes = [], warnings = [];
  for (const c of raw) {
    const from = cleanTime(c && c.from), to = cleanTime(c && c.to);
    if (!from || !to) return { error: `Class times must look like 08:00 ("${str(c && c.from, 8)}"–"${str(c && c.to, 8)}").`, classes: [], warnings };
    if (from >= to) return { error: `A class can't end before it starts (${from}–${to}).`, classes: [], warnings };
    classes.push({ from, to, name: str(c.name, 60) || "Class", ...(str(c.room, 40) ? { room: str(c.room, 40) } : {}) });
  }
  classes.sort((a, b) => a.from.localeCompare(b.from));
  for (let i = 1; i < classes.length; i++) if (classes[i].from < classes[i - 1].to) warnings.push(`${classes[i - 1].name} and ${classes[i].name} overlap`);
  return { classes, warnings };
}

/** The rules every part of the app uses: your timetable where you've set a
    day, the rules file elsewhere. Keeps the old shape (firstClass,
    classBlocks) and adds `classes` with names. */
export function effectiveRules(db, u, fileRules = {}) {
  const own = new Map(timetableList(db, u).map((e) => [e.id, e.classes || []]));
  const classes = {}, classBlocks = {}, firstClass = {}, source = {};
  for (const d of DAYS) {
    let list;
    if (own.has(d)) { list = own.get(d); source[d] = "timetable"; }
    else {
      list = ((fileRules.classBlocks || {})[d] || []).map((b) => String(b).split("-")).map(([from, to]) => ({ from: cleanTime(from), to: cleanTime(to), name: "Class" })).filter((c) => c.from && c.to && c.from < c.to)
        .sort((a, b) => a.from.localeCompare(b.from));
      if (list.length) source[d] = "file";
    }
    if (!list.length) continue;
    classes[d] = list;
    classBlocks[d] = list.map((c) => `${c.from}-${c.to}`);
    firstClass[d] = own.has(d) ? list[0].from : ((fileRules.firstClass || {})[d] || list[0].from);
  }
  return { ...fileRules, firstClass, classBlocks, classes, source };
}

/** One line per weekday for TIVI's prompt. */
export function describeTimetable(rules) {
  return DAYS.map((d) => {
    const l = (rules.classes || {})[d] || [];
    return `${d}: ${l.length ? l.map((c) => `${c.from}-${c.to} ${c.name}${c.room ? ` (${c.room})` : ""}`).join(", ") : "no classes"}`;
  }).join("\n");
}
