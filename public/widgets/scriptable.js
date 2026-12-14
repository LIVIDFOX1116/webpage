// Timeline widget for Scriptable (iPhone). Your day as a timeline.
// Setup: Timeline → Settings → Widgets → "Copy iPhone widget script",
// paste into a new Scriptable script, then add a Scriptable widget to your
// Home Screen and choose this script.
//   Large:  the day 07–23 with your classes, reminders and a "now" line
//   Medium: the day as a strip, plus what's next
//   Small:  in class / free, and until when
// It reads only a summary of today (read-only key); with no connection it
// shows the last update.
const SERVER = "__SERVER__";
const KEY = "__KEY__";

const C = {
  top: new Color("#504994"), mid: new Color("#0d0b19"), deep: new Color("#060511"),
  ink: new Color("#ebeaf2"), soft: new Color("#a9a7b8"), faint: new Color("#8a889c"),
  grid: new Color("#ffffff", 0.07), gridHour: new Color("#ffffff", 0.13),
  now: new Color("#abb1ff"), warn: new Color("#f0c46c"),
  cls: new Color("#abb1ff", 0.22), clsEdge: new Color("#abb1ff", 0.9), past: new Color("#060511", 0.45),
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

/* ─── time helpers ─── */
const pad = (n) => String(n).padStart(2, "0");
const hhmm = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
const toMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
const minOfDay = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
const dayLabel = (iso) => new Date(iso + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
const isToday = (iso) => { const d = new Date(); return iso === `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/* Where you are in the day: in class, free until the next one, or done. */
function status(classes, now) {
  const cur = classes.find((c) => toMin(c.from) <= now && now < toMin(c.to));
  if (cur) return { big: "In class", small: `until ${cur.to}`, tone: C.now };
  const next = classes.find((c) => toMin(c.from) > now);
  if (next) return { big: "Free", small: `next class ${next.from}`, tone: C.ink };
  return { big: classes.length ? "Classes done" : "No classes", small: "today", tone: C.soft };
}
function dueLine(c) {
  if (c.today || c.overdue) return [c.today ? `${c.today} due` : null, c.overdue ? `${c.overdue} overdue` : null].filter(Boolean).join(" · ");
  return c.doneToday ? `All clear · ${c.doneToday} done` : "Nothing due today";
}

/* ─── drawing ─── */
function text(stack, s, size, color, weight) {
  const t = stack.addText(s);
  t.font = weight === "bold" ? Font.boldSystemFont(size) : weight === "medium" ? Font.mediumSystemFont(size) : weight === "mono" ? Font.mediumMonospacedSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  return t;
}
function rounded(ctx, x, y, w, h, r, color) {
  const p = new Path(); p.addRoundedRect(new Rect(x, y, w, h), r, r);
  ctx.addPath(p); ctx.setFillColor(color); ctx.fillPath();
}
function line(ctx, x1, y1, x2, y2, color, width) {
  const p = new Path(); p.move(new Point(x1, y1)); p.addLine(new Point(x2, y2));
  ctx.addPath(p); ctx.setStrokeColor(color); ctx.setLineWidth(width); ctx.strokePath();
}
function label(ctx, s, x, y, w, size, color, mono, align) {
  ctx.setFont(mono ? Font.mediumMonospacedSystemFont(size) : Font.mediumSystemFont(size));
  ctx.setTextColor(color);
  if (align === "right") ctx.setTextAlignedRight(); else if (align === "center") ctx.setTextAlignedCenter(); else ctx.setTextAlignedLeft();
  ctx.drawTextInRect(s, new Rect(x, y, w, size + 4));
}

/* The day from top to bottom (large widget). */
function dayColumn(data, W, H, nowMin) {
  const ctx = new DrawContext();
  ctx.size = new Size(W, H); ctx.opaque = false; ctx.respectScreenScale = true;
  const classes = data.day ? data.day.classes : [];
  const first = classes.length ? Math.floor(toMin(classes[0].from) / 60) : 7;
  const startH = Math.min(7, first), endH = 23;
  const y = (m) => ((m - startH * 60) / ((endH - startH) * 60)) * (H - 18) + 9;
  const gx = 34; // gutter for hour labels
  for (let h = startH; h <= endH; h++) {
    line(ctx, gx, y(h * 60), W, y(h * 60), h % 3 === 0 ? C.gridHour : C.grid, 1);
    const nearNow = isToday(data.date) && Math.abs(h * 60 - nowMin) < 40;
    if ((h % 2 === 1 || h === startH) && !nearNow) label(ctx, pad(h), 0, y(h * 60) - 7, gx - 8, 10, C.faint, true, "right");
  }
  for (const c of classes) {
    const y1 = y(toMin(c.from)), y2 = y(toMin(c.to));
    rounded(ctx, gx + 4, y1 + 1, W - gx - 6, Math.max(6, y2 - y1 - 2), 6, C.cls);
    rounded(ctx, gx + 4, y1 + 1, 3, Math.max(6, y2 - y1 - 2), 1.5, C.clsEdge);
    if (y2 - y1 >= 16) label(ctx, `Class  ${c.from}–${c.to}`, gx + 14, y1 + 3, W - gx - 20, 11, C.ink, false);
  }
  for (const r of (data.day ? data.day.reminders : [])) {
    const m = minOfDay(r.at); if (m < startH * 60 || m > endH * 60) continue;
    const ry = y(m), txt = `${hhmm(r.at)}  ${r.text}`;
    const w = Math.min(W - gx - 30, 12 + txt.length * 6.2);
    rounded(ctx, W - w - 2, ry - 9, w, 18, 9, C.mid);
    label(ctx, txt, W - w + 6, ry - 7, w - 12, 10, m < nowMin ? C.faint : C.warn, false);
  }
  if (isToday(data.date) && nowMin >= startH * 60 && nowMin <= endH * 60) {
    const ny = y(nowMin);
    rounded(ctx, gx, 0, W - gx, ny, 0, C.past);
    line(ctx, gx, ny, W, ny, C.now, 1.5);
    rounded(ctx, gx - 4, ny - 4, 8, 8, 4, C.now);
    rounded(ctx, 0, ny - 8, gx - 7, 16, 4, C.mid);
    label(ctx, hhmm(Date.now()), 0, ny - 7, gx - 8, 10, C.now, true, "right");
  }
  return ctx.getImage();
}

/* The day as a horizontal strip (medium widget). */
function dayStrip(data, W, H, nowMin) {
  const ctx = new DrawContext();
  ctx.size = new Size(W, H); ctx.opaque = false; ctx.respectScreenScale = true;
  const startH = 7, endH = 23, barY = 6, barH = 16;
  const x = (m) => ((m - startH * 60) / ((endH - startH) * 60)) * (W - 2) + 1;
  rounded(ctx, 0, barY, W, barH, 5, C.grid);
  for (const c of (data.day ? data.day.classes : [])) rounded(ctx, x(toMin(c.from)), barY, Math.max(3, x(toMin(c.to)) - x(toMin(c.from))), barH, 4, C.cls);
  for (const r of (data.day ? data.day.reminders : [])) { const m = minOfDay(r.at); if (m >= startH * 60 && m <= endH * 60) rounded(ctx, x(m) - 2.5, barY + barH / 2 - 2.5, 5, 5, 2.5, C.warn); }
  for (let h = startH + 1; h < endH; h += 3) label(ctx, pad(h), x(h * 60) - 12, barY + barH + 3, 24, 9, C.faint, true, "center");
  if (isToday(data.date) && nowMin >= startH * 60 && nowMin <= endH * 60) {
    const nx = x(nowMin);
    rounded(ctx, 0, barY, nx, barH, 5, C.past);
    line(ctx, nx, barY - 4, nx, barY + barH + 2, C.now, 2);
  }
  return ctx.getImage();
}

function build({ data, live, error }) {
  const fam = config.widgetFamily || "large";
  const w = new ListWidget();
  const g = new LinearGradient();
  g.colors = [C.top, C.mid, C.deep]; g.locations = [0, 0.4, 1];
  w.backgroundGradient = g;
  w.setPadding(14, 16, 12, 16);
  w.url = SERVER + "/today";
  // Redraw often enough for the now line (iOS decides the exact moment).
  w.refreshAfterDate = new Date(Date.now() + (fam === "small" ? 10 : 15) * 60 * 1000);

  const head = w.addStack(); head.centerAlignContent();
  text(head, "Timeline", fam === "small" ? 14 : 16, C.ink, "bold");
  head.addSpacer();
  if (data) text(head, dayLabel(data.date), 11, C.soft, "medium");

  if (!data) {
    w.addSpacer(8);
    text(w, error === "Offline" ? "Can't reach Timeline yet." : error, 13, C.soft);
    text(w, "Open it once with Tailscale on.", 11, C.faint);
    w.addSpacer();
    return w;
  }
  const now = new Date(); const nowMin = now.getHours() * 60 + now.getMinutes();
  const classes = data.day ? data.day.classes : [];
  const st = status(classes, nowMin);
  const c = data.counts;
  const items = [...data.today.map((i) => ({ ...i, late: false })), ...data.overdue.map((i) => ({ ...i, late: true }))];
  const foot = live ? `Updated ${hhmm(data.updatedAt)}` : `${error} · last ${hhmm(data.updatedAt)}`;

  if (fam === "small") {
    w.addSpacer();
    text(w, st.big, 22, st.tone, "bold");
    text(w, st.small, 13, C.soft, "medium");
    w.addSpacer(8);
    text(w, dueLine(c), 12, c.overdue ? C.warn : C.now, "medium");
    if (items[0]) text(w, items[0].title, 12, C.ink);
    w.addSpacer(4);
    text(w, foot, 9, C.faint);
    return w;
  }

  w.addSpacer(4);
  const sline = w.addStack(); sline.spacing = 6; sline.centerAlignContent();
  text(sline, st.big, 14, st.tone, "bold");
  text(sline, st.small, 13, C.soft, "medium");
  sline.addSpacer();
  text(sline, dueLine(c), 12, c.overdue ? C.warn : C.now, "medium");
  w.addSpacer(8);

  if (fam === "medium") {
    const img = w.addImage(dayStrip(data, 326, 36, nowMin));
    img.imageSize = new Size(326, 36);
    w.addSpacer(6);
    for (const i of items.slice(0, 2)) {
      const r = w.addStack(); r.spacing = 6; r.centerAlignContent();
      text(r, i.late ? "!" : "○", 11, i.late ? C.warn : C.soft, "bold");
      text(r, i.title, 12, C.ink, i.priority === "high" ? "medium" : null);
    }
    if (!items.length && data.nextReminder) text(w, `⏰ ${hhmm(data.nextReminder.at)}  ${data.nextReminder.text}`, 12, C.ink);
    w.addSpacer();
    text(w, foot, 9, C.faint);
    return w;
  }

  // large
  const rows = items.slice(0, 2);
  const H = 268 - rows.length * 20;
  const img = w.addImage(dayColumn(data, 326, H, nowMin));
  img.imageSize = new Size(326, H);
  w.addSpacer(6);
  for (const i of rows) {
    const r = w.addStack(); r.spacing = 6; r.centerAlignContent();
    text(r, i.late ? "!" : "○", 11, i.late ? C.warn : C.soft, "bold");
    text(r, i.title, 13, C.ink, i.priority === "high" ? "medium" : null);
    if (i.project) { r.addSpacer(); text(r, i.project, 11, C.faint); }
  }
  if (items.length > rows.length) text(w, `+${items.length - rows.length} more`, 10, C.faint);
  w.addSpacer();
  text(w, foot, 9, C.faint);
  return w;
}

const widget = build(await load());
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentLarge();
Script.complete();
