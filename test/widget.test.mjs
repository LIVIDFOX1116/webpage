import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { widgetSummary, userForWidgetKey } from "../server/widget.js";

const now = new Date(2026, 11, 14, 9, 30);
const day = "2026-12-14";

test("widget summary: today first by priority, overdue, next reminder, done today", () => {
  const db = {
    users: { u: {} },
    workItems: { u: [
      { title: "Essay draft", deadline: day, priority: "med", done: false },
      { title: "Lab report", deadline: day, priority: "high", done: false },
      { title: "Old form", deadline: "2026-12-01", priority: "low", done: false },
      { title: "Finished", deadline: day, done: true, completedAt: new Date(2026, 11, 14, 8).getTime() },
      { title: "Later", deadline: "2026-12-20", done: false },
    ] },
    projects: { u: [{ name: "CUDA", phases: [{ tasks: [{ title: "Quiz prep", due: day, priority: "high", done: false }] }] }] },
    reminders: { u: [
      { text: "Past", at: now.getTime() - 60000, fired: false },
      { text: "Call the lab", at: now.getTime() + 3600000, fired: false },
      { text: "Even later", at: now.getTime() + 7200000, fired: false },
    ] },
  };
  const s = widgetSummary(db, "u", now);
  assert.equal(s.date, day);
  assert.deepEqual(s.counts, { today: 3, overdue: 1, doneToday: 1 });
  assert.deepEqual(s.today.map((i) => i.title), ["Lab report", "Quiz prep", "Essay draft"], "high priority first");
  assert.equal(s.today[1].project, "CUDA");
  assert.deepEqual(s.overdue.map((i) => i.title), ["Old form"]);
  assert.equal(s.nextReminder.text, "Call the lab");
  assert.ok(!JSON.stringify(s).includes("Later"), "future items stay out");
});

test("widget day: today's classes from the timetable and today's reminders, in time order", () => {
  const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
  const db = { users: { u: {} }, reminders: { u: [
    { text: "Call the lab", at: at(14, 18, 0) }, { text: "Collect bicycle", at: at(14, 8, 0) }, { text: "Tomorrow", at: at(15, 9, 0) },
  ] } };
  const rules = { classBlocks: { Mon: ["14:00-15:40", "08:00-12:50", "bad", "12:00-11:00"], Tue: ["09:00-10:00"] } };
  const s = widgetSummary(db, "u", now, rules); // 14 Dec 2026 is a Monday
  assert.deepEqual(s.day.classes, [{ from: "08:00", to: "12:50", name: "Class" }, { from: "14:00", to: "15:40", name: "Class" }], "file blocks, sorted, bad ones dropped");
  // A day set in the timetable wins, with names and rooms.
  db.timetable = { u: [{ id: "Mon", classes: [{ from: "08:00", to: "09:00", name: "CUDA", room: "Lab 2" }] }] };
  assert.deepEqual(widgetSummary(db, "u", now, rules).day.classes, [{ from: "08:00", to: "09:00", name: "CUDA", room: "Lab 2" }]);
  delete db.timetable;
  assert.deepEqual(s.day.reminders.map((r) => r.text), ["Collect bicycle", "Call the lab"]);
  assert.deepEqual(widgetSummary(db, "u", now).day.classes, [], "no timetable, no classes");
});

test("widget keys: only a matching, well-formed key finds its user", () => {
  const key = "tlw_" + crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  const db = { users: { u: {} }, widgetKeys: { u: { hash, createdAt: 1 } } };
  assert.equal(userForWidgetKey(db, key), "u");
  assert.equal(userForWidgetKey(db, "tlw_" + crypto.randomBytes(32).toString("base64url")), null);
  assert.equal(userForWidgetKey(db, "Bearer something"), null);
  assert.equal(userForWidgetKey(db, undefined), null);
  assert.equal(userForWidgetKey({ users: {}, widgetKeys: db.widgetKeys }, key), null, "deleted user");
});
