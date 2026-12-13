/* Date helpers. Dates are local "YYYY-MM-DD" strings, as the API stores them. */
const pad = (n) => String(n).padStart(2, "0");
export const ds = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const today = () => ds(new Date());
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ds(d); };
export const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
export const startOfWeek = (s) => { const d = parse(s); d.setDate(d.getDate() - d.getDay()); return ds(d); };
export const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Today", "Tomorrow", "Yesterday", "Thu", "Dec 18", "Dec 18, 2027" */
export function relDay(s) {
  if (!s) return "";
  const n = diffDays(today(), s);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  const d = parse(s);
  if (n > 1 && n < 7) return DOW[d.getDay()];
  const md = `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
  return d.getFullYear() === new Date().getFullYear() ? md : `${md}, ${d.getFullYear()}`;
}
export const longDay = (s) => { const d = parse(s); return `${DOW[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`; };
export const hhmm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? "Still up" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** Quick-add parsing: "Essay draft fri !high #Game Jam" → title, due, priority, project. */
export function parseQuick(text, projects = []) {
  let s = ` ${text} `;
  let due = null, priority = null, project = null;
  const t0 = today();
  const take = (re, fn) => { const m = s.match(re); if (m) { const v = fn(m); if (v !== undefined) { s = s.replace(m[0], " "); return v; } } return undefined; };
  priority = take(/\s!(high|hi|urgent|!)?(?=\s)/i, (m) => "high") ?? take(/\s!(low|lo)(?=\s)/i, () => "low") ?? null;
  if (projects.length) {
    const m = s.match(/\s#([^#!]+?)(?=\s(?:today|tomorrow|tmr|tonight|mon|tue|wed|thu|fri|sat|sun|in \d|next|\d{4}-)|\s*$|\s!)/i);
    if (m) {
      const q = m[1].trim().toLowerCase();
      project = projects.find((p) => p.name.toLowerCase() === q) || projects.find((p) => p.name.toLowerCase().startsWith(q)) || null;
      if (project) s = s.replace(m[0], " ");
    }
  }
  due = take(/\s(\d{4}-\d{2}-\d{2})(?=\s)/, (m) => m[1])
    ?? take(/\s(today|tonight)(?=\s)/i, () => t0)
    ?? take(/\s(tomorrow|tmr|tmrw)(?=\s)/i, () => addDays(t0, 1))
    ?? take(/\sin (\d{1,3}) (day|days|week|weeks)(?=\s)/i, (m) => addDays(t0, Number(m[1]) * (m[2].startsWith("week") ? 7 : 1)))
    // Real day names only ("mon", "monday", "tues", "thurs"), never words that start
    // like one ("monitor", "wedding", "sunset", "friends").
    ?? take(/\s(next )?(sun|mon|tue|wed|thu|fri|sat)(?:day|s|sday|nesday|r|rs|rsday|urday)?(?=\s)/i, (m) => {
      const want = DOW.findIndex((d) => d.toLowerCase() === m[2].toLowerCase());
      const cur = parse(t0).getDay();
      let n = (want - cur + 7) % 7; if (n === 0) n = 7; if (m[1]) n += n < 7 ? 7 : 0;
      return addDays(t0, n);
    })
    ?? take(/\s(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})(?=\s)/i, (m) => {
      const mi = MONTHS.findIndex((x) => x.slice(0, 3).toLowerCase() === m[1].toLowerCase());
      const now = parse(t0); let d = new Date(now.getFullYear(), mi, Number(m[2]));
      if (ds(d) < t0) d = new Date(now.getFullYear() + 1, mi, Number(m[2]));
      return ds(d);
    })
    ?? null;
  return { title: s.replace(/\s+/g, " ").trim(), due, priority, project };
}
