// Timeline widget for Scriptable (iPhone). Today's classes at a glance.
// Setup: Timeline → Settings → Widgets → "Copy iPhone widget script",
// paste into a new Scriptable script, then add a Scriptable widget to your
// Home Screen and choose this script.
//   Small:  classes done today (ring) and the next class
//   Medium: the ring and a rail with the current and next class
//   Large:  the ring, up to four classes, then what's due and your next reminder
// After your last class the rail shows what's due instead.
// It reads only a summary of today (read-only key); with no connection it
// shows the last update.
const SERVER = "__SERVER__";
const KEY = "__KEY__";

const C = {
  top: new Color("#3b3570"), mid: new Color("#0d0b19"), deep: new Color("#060511"),
  ink: new Color("#ebeaf2"), soft: new Color("#a9a7b8"), faint: new Color("#8a889c"),
  now: new Color("#abb1ff"), nowSoft: new Color("#abb1ff", 0.85), warn: new Color("#f0c46c"),
  ring: new Color("#ffffff", 0.12), rail: new Color("#ffffff", 0.28),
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

/* ─── time ─── */
const pad = (n) => String(n).padStart(2, "0");
const toMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
// The phone's own clock format: "9:00 AM" or "09:00".
const clock = (hm) => { const d = new Date(); const [h, m] = hm.split(":").map(Number); d.setHours(h, m, 0, 0); return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };
const clockMs = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dayLabel = (iso) => new Date(iso + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/* Where the day stands: classes done, the one you're in, what's next. */
function dayState(data) {
  const classes = (data.day && data.day.classes) || [];
  const fresh = data.date === todayIso();
  const n = new Date(), now = n.getHours() * 60 + n.getMinutes();
  const done = fresh ? classes.filter((c) => toMin(c.to) <= now).length : 0;
  const cur = fresh ? classes.findIndex((c) => toMin(c.from) <= now && now < toMin(c.to)) : -1;
  const start = cur >= 0 ? cur : done; // the rail starts at the current class, or the next one
  return { classes, done, total: classes.length, upcoming: classes.slice(start).map((c, i) => ({ ...c, isNow: i === 0 && cur >= 0 })) };
}

/* ─── drawing ─── */
function arcPath(cx, cy, r, from, to) {
  const p = new Path(), steps = Math.max(2, Math.ceil((to - from) / 4));
  const pts = [];
  for (let i = 0; i <= steps; i++) { const a = ((from + ((to - from) * i) / steps) - 90) * Math.PI / 180; pts.push(new Point(cx + r * Math.cos(a), cy + r * Math.sin(a))); }
  p.addLines(pts);
  return p;
}
/** The ring: classes done today out of all of them. */
function ring(done, total, size) {
  const ctx = new DrawContext();
  ctx.size = new Size(size, size); ctx.opaque = false; ctx.respectScreenScale = true;
  const lw = size * 0.12, r = size / 2 - lw / 2 - 1, c = size / 2;
  ctx.setLineWidth(lw);
  ctx.setStrokeColor(C.ring); ctx.addPath(arcPath(c, c, r, 0, 360)); ctx.strokePath();
  if (total && done) {
    const end = (360 * done) / total;
    ctx.setStrokeColor(C.now); ctx.addPath(arcPath(c, c, r, 0, end)); ctx.strokePath();
    for (const deg of [0, end]) { // rounded ends
      const a = (deg - 90) * Math.PI / 180;
      const p = new Path(); p.addEllipse(new Rect(c + r * Math.cos(a) - lw / 2, c + r * Math.sin(a) - lw / 2, lw, lw));
      ctx.addPath(p); ctx.setFillColor(C.now); ctx.fillPath();
    }
  }
  ctx.setFont(Font.boldSystemFont(size * 0.2));
  ctx.setTextColor(C.ink); ctx.setTextAlignedCenter();
  ctx.drawTextInRect(total ? `${done} / ${total}` : "–", new Rect(0, c - size * 0.13, size, size * 0.3));
  return ctx.getImage();
}
/** The rail: a line with a dot per row (filled = now, hollow = next). */
function railImage(rows, rowH, more) {
  const w = 16, h = rows.length * rowH + (more ? 8 : 0);
  const ctx = new DrawContext();
  ctx.size = new Size(w, h); ctx.opaque = false; ctx.respectScreenScale = true;
  const x = w / 2, y0 = 9;
  const line = new Path(); line.addRect(new Rect(x - 1.25, y0, 2.5, Math.max(0, h - y0 - 2)));
  ctx.addPath(line); ctx.setFillColor(C.rail); ctx.fillPath();
  rows.forEach((row, i) => {
    const y = y0 + i * rowH, d = 13;
    const dot = new Path(); dot.addEllipse(new Rect(x - d / 2, y - d / 2, d, d));
    ctx.addPath(dot); ctx.setFillColor(row.isNow ? C.now : C.deep); ctx.fillPath();
    if (!row.isNow) {
      const o = new Path(); o.addEllipse(new Rect(x - d / 2 + 1.5, y - d / 2 + 1.5, d - 3, d - 3));
      ctx.addPath(o); ctx.setStrokeColor(row.tone || C.now); ctx.setLineWidth(2.5); ctx.strokePath();
    }
  });
  return ctx.getImage();
}
function text(stack, s, size, color, weight) {
  const t = stack.addText(s);
  t.font = weight === "bold" ? Font.boldSystemFont(size) : weight === "medium" ? Font.mediumSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.8;
  return t;
}
function dueLine(c) {
  if (c.today || c.overdue) return [c.today ? `${c.today} due` : null, c.overdue ? `${c.overdue} overdue` : null].filter(Boolean).join(" · ");
  return c.doneToday ? `All clear · ${c.doneToday} done` : "Nothing due today";
}
const dueItems = (data) => [...data.today.map((i) => ({ ...i, late: false })), ...data.overdue.map((i) => ({ ...i, late: true }))];

/** Rows for the rail: classes still to come, or (after the last class) what's due. */
function railRows(data, st, max) {
  if (st.upcoming.length) {
    return { rows: st.upcoming.slice(0, max).map((c) => ({ title: c.name || "Class", sub: `${clock(c.from)} – ${clock(c.to)}${c.room ? "  |  " + c.room : ""}`, isNow: c.isNow })), more: st.upcoming.length - max };
  }
  const items = dueItems(data);
  return {
    rows: items.slice(0, max).map((i) => ({ title: i.title, sub: i.late ? "Overdue" : i.project ? `Due today  |  ${i.project}` : "Due today", tone: i.late ? C.warn : C.now })),
    more: items.length - max,
    note: st.total ? "Classes done · due" : "No classes · due",
  };
}
function addRail(parent, data, st, max, rowH) {
  const { rows, more, note } = railRows(data, st, max);
  const wrap = parent.addStack(); wrap.layoutHorizontally(); wrap.spacing = 10; wrap.topAlignContent();
  if (!rows.length) {
    const col = wrap.addStack(); col.layoutVertically();
    text(col, st.total ? "Classes done" : "No classes today", 15, C.ink, "bold");
    text(col, dueLine(data.counts), 12, C.nowSoft, "medium");
    return;
  }
  const img = wrap.addImage(railImage(rows, rowH, more > 0));
  img.imageSize = new Size(16, rows.length * rowH + (more > 0 ? 8 : 0));
  const col = wrap.addStack(); col.layoutVertically();
  rows.forEach((r, i) => {
    const row = col.addStack(); row.layoutVertically(); row.size = new Size(0, rowH);
    text(row, r.title, 15, C.ink, "bold");
    text(row, i === 0 && note ? `${r.sub}` : r.sub, 12, r.tone || C.nowSoft, "medium");
    row.addSpacer();
  });
  if (more > 0) text(col, `+${more} more`, 13, C.ink, "medium");
}

function build({ data, live, error }) {
  const fam = config.widgetFamily || "medium";
  const w = new ListWidget();
  const g = new LinearGradient();
  g.colors = [C.top, C.mid, C.deep]; g.locations = [0, 0.5, 1];
  w.backgroundGradient = g;
  w.setPadding(14, 16, 12, 16);
  w.url = SERVER + "/today";
  // Redraw often enough to follow the classes (iOS picks the exact moment).
  w.refreshAfterDate = new Date(Date.now() + 10 * 60 * 1000);

  const head = w.addStack(); head.centerAlignContent();
  text(head, fam === "small" ? "Today" : "Today's schedule", fam === "small" ? 14 : 16, C.ink, "bold");
  head.addSpacer();
  if (data) text(head, dayLabel(data.date), 11, C.soft, "medium");

  if (!data) {
    w.addSpacer(8);
    text(w, error === "Offline" ? "Can't reach Timeline yet." : error, 13, C.soft);
    text(w, "Open it once with Tailscale on.", 11, C.faint);
    w.addSpacer();
    return w;
  }
  const st = dayState(data);
  const stale = live ? null : `${error} · ${clockMs(data.updatedAt)}`;

  if (fam === "small") {
    w.addSpacer(6);
    const r = w.addStack(); r.addSpacer();
    const img = r.addImage(ring(st.done, st.total, 64)); img.imageSize = new Size(64, 64);
    r.addSpacer();
    w.addSpacer(6);
    const next = st.upcoming[0];
    if (next) {
      text(w, next.name || "Class", 13, C.ink, "bold");
      text(w, `${next.isNow ? "until" : "at"} ${clock(next.isNow ? next.to : next.from)}${next.room ? " · " + next.room : ""}`, 11, C.nowSoft, "medium");
    } else {
      text(w, st.total ? "Classes done" : "No classes", 13, C.ink, "bold");
      text(w, dueLine(data.counts), 11, data.counts.overdue ? C.warn : C.nowSoft, "medium");
    }
    if (stale) text(w, stale, 9, C.faint);
    return w;
  }

  w.addSpacer(10);
  const body = w.addStack(); body.layoutHorizontally(); body.spacing = 18; body.topAlignContent();
  const size = fam === "large" ? 92 : 84;
  const ri = body.addImage(ring(st.done, st.total, size)); ri.imageSize = new Size(size, size);
  addRail(body, data, st, fam === "large" ? 4 : 2, 44);

  if (fam === "large") {
    w.addSpacer(12);
    const sep = w.addStack(); sep.size = new Size(0, 1); sep.backgroundColor = new Color("#ffffff", 0.08);
    w.addSpacer(10);
    text(w, dueLine(data.counts), 13, data.counts.overdue ? C.warn : C.now, "bold");
    // List them here while classes fill the rail (after classes, the rail shows them).
    if (st.upcoming.length) for (const i of dueItems(data).slice(0, 2)) {
      w.addSpacer(4);
      const r = w.addStack(); r.spacing = 6; r.centerAlignContent();
      text(r, i.late ? "!" : "○", 11, i.late ? C.warn : C.soft, "bold");
      text(r, i.title, 13, C.ink, i.priority === "high" ? "medium" : null);
    }
    if (data.nextReminder) { w.addSpacer(6); text(w, `⏰ ${clockMs(data.nextReminder.at)}  ${data.nextReminder.text}`, 12, C.ink); }
  }
  w.addSpacer();
  if (stale) text(w, stale, 9, C.faint);
  return w;
}

const widget = build(await load());
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
