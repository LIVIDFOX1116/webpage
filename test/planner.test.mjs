import { test } from "node:test";
import assert from "node:assert/strict";
import { schedulePlan, expandPlan, capacity, bufferDays, isoDay } from "../server/planner.js";
import { buildAliases } from "../server/tivi-protocol.js";
import { isPlanningRequest } from "../server/tivi-routes.js";

test("planning mode: project planning yes, day planning and other requests no", () => {
  const yes = [["Analyse these requirements and add the tasks under digital image processing accordingly", [{}], { name: "project" }], ["Break down the Digital Image Processing project into tasks"], ["plan this project", [], { name: "project" }], ["Here's my assignment brief, plan it out"]];
  const no = [["Plan my day"], ["Plan my week"], ["Push the lab report to Friday"], ["Remind me to plan tomorrow"], ["What is the deadline for my lab report?"]];
  for (const [m, a = [], v = null] of yes) assert.equal(isPlanningRequest(m, a, v), true, m);
  for (const [m, a = [], v = null] of no) assert.equal(isPlanningRequest(m, a, v), false, m);
});

// Mon–Fri have classes, weekends are free; 1 h on class days, 2 h on free days.
const rules = { classes: { Mon: [{ from: "09:00", to: "10:00", name: "A" }], Tue: [{ from: "09:00", to: "10:00", name: "B" }], Wed: [{ from: "09:00", to: "10:00", name: "C" }], Thu: [{ from: "09:00", to: "10:00", name: "D" }], Fri: [{ from: "09:00", to: "10:00", name: "E" }] } };
const prefs = { classDayHours: 1, freeDayHours: 2 };

test("capacity follows the timetable, and buffers scale with the project", () => {
  assert.equal(capacity("2026-12-14", rules, prefs), 1, "Monday has classes");
  assert.equal(capacity("2026-12-19", rules, prefs), 2, "Saturday is free");
  assert.equal(capacity("2026-12-19", rules, { classDayHours: 1, freeDayHours: 0 }), 0.25, "never zero");
  assert.equal(bufferDays("2026-12-14", "2026-12-28"), 2);
  assert.equal(bufferDays("2026-12-14", "2026-12-18"), 1);
  assert.equal(bufferDays("2026-12-14", "2026-12-15"), 0);
});

test("schedule: in order, at the user's pace, finishing before the buffer", () => {
  const phases = [{ title: "Build", tasks: [{ title: "Equalization", hours: 3 }, { title: "CLAHE", hours: 3 }] }, { title: "Write up", tasks: [{ title: "Report", hours: 2 }, { title: "Video", hours: 1 }] }];
  const s = schedulePlan({ phases, deadline: "2026-12-22", start: "2026-12-14", rules, prefs });
  assert.equal(s.buffer, 1);
  assert.equal(s.end, "2026-12-21");
  assert.deepEqual(s.items.map((i) => i.title), ["Equalization", "CLAHE", "Report", "Video"], "order kept");
  for (let i = 1; i < s.items.length; i++) assert.ok(s.items[i].due >= s.items[i - 1].due, "never earlier than the task before");
  assert.ok(s.items.at(-1).due <= s.end, "done by the buffer day");
  assert.equal(s.warnings.length, 0);
});

test("schedule: too much work warns, and nothing goes past the deadline", () => {
  const phases = [{ title: "All", tasks: Array.from({ length: 6 }, (_, i) => ({ title: `T${i}`, hours: 4 })) }];
  const s = schedulePlan({ phases, deadline: "2026-12-17", start: "2026-12-14", rules, prefs });
  assert.ok(s.warnings.some((w) => /needs about 24 h/.test(w)));
  assert.ok(s.items.every((i) => i.due <= "2026-12-17"));
});

const db = () => ({
  users: { u: { prefs: {} } },
  projects: { u: [{ id: "P1", name: "Digital Image Processing", phases: [{ id: "PH1", title: "Build", tasks: [] }] }] },
  workItems: { u: [] },
});
const now = new Date(2026, 11, 14, 10);

test("expand: an existing project gets tasks with dates; existing phases aren't re-added", () => {
  const d = db();
  const out = expandPlan({ type: "plan_project", projectId: "p1", deadline: "2026-12-22",
    phases: [{ title: "Build", tasks: [{ title: "Equalization", hours: 2 }] }, { title: "Write up", tasks: [{ title: "Report", hours: 2 }] }],
    milestones: [{ title: "Lab demo", date: "2026-12-18" }], why: "brief" }, { db: d, userId: "u", aliases: buildAliases("u", d), rules, user: d.users.u, now });
  assert.ok(!out.error, out.error);
  const types = out.proposals.map((p) => p.type);
  assert.ok(!types.includes("create_project"), "uses the existing project");
  assert.deepEqual(out.proposals.filter((p) => p.type === "add_phase").map((p) => p.title), ["Write up"]);
  const tasks = out.proposals.filter((p) => p.type === "create_task");
  assert.ok(tasks.every((t) => t.projectId === "p1" && /^\d{4}-\d{2}-\d{2}$/.test(t.due)));
  assert.match(tasks[0].title, /Equalization \(2 h\)/);
  assert.ok(tasks.some((t) => t.title === "Milestone: Lab demo" && t.due === "2026-12-18" && t.priority === "high"));
  assert.match(out.summary, /1 h on class days, 2 h on free days/);
});

test("expand: a new project by name, and a plan without a deadline asks for it", () => {
  const d = db();
  const ok = expandPlan({ type: "plan_project", name: "Thesis", deadline: "2027-01-20", phases: [{ title: "Read", tasks: [{ title: "Papers", hours: 3 }] }], why: "x" }, { db: d, userId: "u", aliases: buildAliases("u", d), rules, user: d.users.u, now });
  assert.equal(ok.proposals[0].type, "create_project");
  assert.equal(ok.proposals.at(-1).projectId, "Thesis");
  const same = expandPlan({ type: "plan_project", name: "digital image processing", deadline: "2026-12-22", phases: [{ title: "X", tasks: [{ title: "Y", hours: 1 }] }], why: "x" }, { db: d, userId: "u", aliases: buildAliases("u", d), rules, user: d.users.u, now });
  assert.ok(!same.proposals.some((p) => p.type === "create_project"), "matched by name, not duplicated");
  const noDate = expandPlan({ type: "plan_project", name: "Thesis", phases: [{ title: "Read", tasks: [{ title: "Papers", hours: 3 }] }], why: "x" }, { db: d, userId: "u", aliases: buildAliases("u", d), rules, user: d.users.u, now });
  assert.match(noDate.error, /deadline/);
  const far = expandPlan({ type: "plan_project", name: "Thesis", deadline: "9999-12-31", phases: [{ title: "Read", tasks: [{ title: "Papers", hours: 3 }] }], why: "x" }, { db: d, userId: "u", aliases: buildAliases("u", d), rules, user: d.users.u, now });
  assert.match(far.error, /over a year away/, "absurd deadlines are refused before scheduling");
  assert.equal(isoDay(now), "2026-12-14");
});
