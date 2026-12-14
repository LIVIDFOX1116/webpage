// Timeline widget for Scriptable (iPhone). Today at a glance.
// Setup: Timeline → Settings → Widgets → "Copy iPhone widget script",
// paste into a new Scriptable script, then add a Scriptable widget to your
// Home Screen and choose this script. Works in small, medium and large.
// It reads only a summary of today (read-only key); with no connection it
// shows the last update.
const SERVER = "__SERVER__";
const KEY = "__KEY__";

const C = {
  top: new Color("#504994"), mid: new Color("#0d0b19"), deep: new Color("#060511"),
  ink: new Color("#ebeaf2"), soft: new Color("#a9a7b8"), faint: new Color("#6f6d82"),
  now: new Color("#abb1ff"), warn: new Color("#f0c46c"),
};
const fm = FileManager.local();
const cacheFile = fm.joinPath(fm.documentsDirectory(), "timeline-widget.json");

async function load() {
  try {
    const r = new Request(SERVER + "/api/widget/today");
    r.headers = { "X-Widget-Key": KEY };
    r.timeoutInterval = 8;
    const data = await r.loadJSON();
    if (r.response.statusCode !== 200) return { data: readCache(), error: data.error || "Couldn't load" };
    fm.writeString(cacheFile, JSON.stringify(data));
    return { data, live: true };
  } catch (e) {
    return { data: readCache(), error: "Offline" };
  }
}
function readCache() {
  try { return fm.fileExists(cacheFile) ? JSON.parse(fm.readString(cacheFile)) : null; } catch (e) { return null; }
}
const hhmm = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
const dayLabel = (iso) => { const d = new Date(iso + "T12:00:00"); return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric" }); };

function text(stack, s, size, color, weight) {
  const t = stack.addText(s);
  t.font = weight === "bold" ? Font.boldSystemFont(size) : weight === "medium" ? Font.mediumSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  return t;
}

function build({ data, live, error }) {
  const fam = config.widgetFamily || "large";
  const w = new ListWidget();
  const g = new LinearGradient();
  g.colors = [C.top, C.mid, C.deep]; g.locations = [0, 0.45, 1];
  w.backgroundGradient = g;
  w.setPadding(14, 16, 12, 16);
  w.url = SERVER + "/today";
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  const head = w.addStack(); head.centerAlignContent();
  text(head, "Timeline", fam === "small" ? 15 : 17, C.ink, "bold");
  head.addSpacer();
  if (data) text(head, dayLabel(data.date), 12, C.soft, "medium");
  w.addSpacer(6);

  if (!data) {
    text(w, error === "Offline" ? "Can't reach Timeline yet." : error, 13, C.soft);
    text(w, "Open it once with Tailscale on.", 11, C.faint);
    w.addSpacer();
    return w;
  }

  const c = data.counts;
  const summary = c.today || c.overdue
    ? [c.today ? `${c.today} due` : null, c.overdue ? `${c.overdue} overdue` : null].filter(Boolean).join(" · ")
    : c.doneToday ? `All clear · ${c.doneToday} done` : "Nothing due today";
  text(w, summary, fam === "small" ? 13 : 14, c.overdue ? C.warn : C.now, "medium");
  w.addSpacer(6);

  const max = fam === "small" ? 2 : fam === "medium" ? 3 : 7;
  const rows = [...data.today.map((i) => ({ ...i, late: false })), ...data.overdue.map((i) => ({ ...i, late: true }))].slice(0, max);
  for (const i of rows) {
    const r = w.addStack(); r.centerAlignContent(); r.spacing = 6;
    text(r, i.late ? "!" : "○", 12, i.late ? C.warn : C.soft, "bold");
    text(r, i.title, fam === "small" ? 12 : 13, C.ink, i.priority === "high" ? "medium" : null);
    if (i.priority === "high" && fam !== "small") text(r, "⚑", 11, C.now);
    if (fam === "large" && i.project) { r.addSpacer(); text(r, i.project, 11, C.faint); }
    w.addSpacer(3);
  }
  const more = c.today + c.overdue - rows.length;
  if (more > 0) text(w, `+${more} more`, 11, C.faint);

  w.addSpacer();
  if (data.nextReminder && fam !== "small") {
    const r = w.addStack(); r.spacing = 6;
    text(r, "⏰ " + hhmm(data.nextReminder.at), 12, C.now, "medium");
    text(r, data.nextReminder.text, 12, C.ink);
    w.addSpacer(4);
  }
  text(w, live ? `Updated ${hhmm(data.updatedAt)}` : `${error} · last ${hhmm(data.updatedAt)}`, 10, C.faint);
  return w;
}

const widget = build(await load());
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentLarge();
Script.complete();
