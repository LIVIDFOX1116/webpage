/* TODAY — Today / This Evening, beside the day's schedule with a "now" line.
   Plan my day and Shut down are rituals TIVI drives. */
import { html } from "../html.js";
import { useEffect, useRef, useState } from "preact/hooks";
import { useStore, allItems, dayPlan, setDayPlan, setUi, addWork } from "../store.js";
import { today, longDay, greeting, toMin, hhmm, DOW, parse, parseQuick, addDays } from "../dates.js";
import { ItemRow, SectionHead, Empty, Num } from "../components.js";
import { Icon } from "../ui.js";
import { useOpen, ghostsOn, ghostFor, undatedNew, GhostRow, useLeaving } from "../tivi/ghosts.js";
import { send } from "../tivi/tivi.js";
import { openTivi } from "../overlays.js";
import { clampLines, useFontsReady } from "../textfit.js";

export function TodayView() {
  const s = useStore((st) => ({ work: st.work, projects: st.projects, prefs: st.prefs, user: st.user, rules: st.rules, reminders: st.reminders }));
  const open = useOpen();
  const t = today();
  const plan = dayPlan(s);
  const items = allItems(s);
  const ghostOf = (i) => ghostFor(open, i.kind, i.id);
  // "Do today" pins an item: a pinned overdue item moves from Overdue into Today.
  const overdue = items.filter((i) => !i.done && i.due && i.due < t && !plan.evening.includes(i.key) && !plan.pinned.includes(i.key));
  const dueToday = items.filter((i) => !i.done && (i.due === t || (plan.pinned.includes(i.key) && i.due !== t)) && !plan.evening.includes(i.key));
  const evening = items.filter((i) => !i.done && plan.evening.includes(i.key));
  const doneToday = items.filter((i) => i.done && i.doneAt && new Date(i.doneAt).toDateString() === new Date().toDateString());
  const todayGhosts = [...ghostsOn(open, t).filter(({ p }) => p.type !== "create_reminder"), ...undatedNew(open).filter(({ p }) => p.type !== "create_reminder")];
  const leaving = useLeaving(todayGhosts);
  const hour = new Date().getHours();
  const name = s.user?.displayName || "there";
  const total = overdue.length + dueToday.length + evening.length;

  const toEvening = (i) => setDayPlan((p) => ({ ...p, evening: [...new Set([...p.evening, i.key])] }));
  const toDay = (i) => setDayPlan((p) => ({ ...p, evening: p.evening.filter((k) => k !== i.key) }));
  const ritual = (msg) => { openTivi(); send(msg); };

  return html`<div class="today">
    <header class="page-head">
      <div>
        <h1>${greeting()}, <span class="keep-case">${name}</span></h1>
        <p class="readout today-date">${longDay(t)}</p>
        <p class="lede">${total === 0 ? "Nothing due. A clear day." : html`<b class="mono"><${Num} value=${dueToday.length} /></b> for today${overdue.length ? html`, <b class="mono late"><${Num} value=${overdue.length} /></b> overdue` : ""}${evening.length ? html`, <b class="mono">${evening.length}</b> this evening` : ""}.`}</p>
      </div>
      <div class="rituals">
        ${hour < 17
          ? html`<button class="btn tivi-btn" onClick=${() => ritual("Plan my day: pick what fits today and this evening, around my classes, and suggest focus blocks.")}><${Icon} name="sunrise" size=${16} /> Plan my day</button>`
          : html`<button class="btn tivi-btn" onClick=${() => ritual("Shut down: review what I finished today and move what's left to sensible days.")}><${Icon} name="moon" size=${16} /> Shut down</button>`}
      </div>
    </header>

    <div class="today-grid">
      <section class="today-lists" aria-label="Today's items">
        <${InlineAdd} />
        ${overdue.length > 0 && html`<div class="sec">
          <${SectionHead} title="Overdue" count=${overdue.length}>
            <button class="link-btn" onClick=${() => ritual("Some of my items are overdue. Reschedule them to realistic days.")}>Reschedule with TIVI</button>
          <//>
          ${overdue.map((i) => html`<${ItemRow} key=${i.key} item=${i} ghost=${ghostOf(i)} extra=${html`<button class="icon-btn sm" data-tip="Do today" aria-label=${`Pull ${i.title} into today`} onClick=${() => setDayPlan((p) => ({ ...p, pinned: [...new Set([...p.pinned, i.key])] }))}><${Icon} name="today" size=${15} /></button>`} />`)}
        </div>`}
        <div class="sec">
          <${SectionHead} title="Today" count=${dueToday.length} />
          ${dueToday.map((i) => html`<${ItemRow} key=${i.key} item=${i} ghost=${ghostOf(i)} showDate=${i.due !== t} extra=${html`<button class="icon-btn sm" data-tip="Move to this evening" aria-label=${`Move ${i.title} to this evening`} onClick=${() => toEvening(i)}><${Icon} name="moon" size=${15} /></button>`} />`)}
          ${todayGhosts.map(({ turn, p }) => html`<${GhostRow} key=${p.pid} turn=${turn} p=${p} showDate=${false} />`)}
          ${leaving.map(({ turn, p }) => html`<${GhostRow} key=${"l" + p.pid} turn=${turn} p=${p} showDate=${false} leaving />`)}
          ${dueToday.length === 0 && todayGhosts.length === 0 && html`<${Empty} icon="today" title="Nothing for today yet">Add something above, or ask TIVI to plan your day.<//>`}
        </div>
        <div class="sec evening">
          <${SectionHead} title="This evening" count=${evening.length}><${Icon} name="moon" size=${15} /><//>
          ${evening.map((i) => html`<${ItemRow} key=${i.key} item=${i} ghost=${ghostOf(i)} extra=${html`<button class="icon-btn sm" data-tip="Move back to today" aria-label=${`Move ${i.title} back to today`} onClick=${() => toDay(i)}><${Icon} name="today" size=${15} /></button>`} />`)}
          ${evening.length === 0 && html`<p class="hint">Move lighter things here with the moon button.</p>`}
        </div>
        ${doneToday.length > 0 && html`<details class="sec done-sec"><summary><${SectionHead} title="Done today" count=${doneToday.length} /></summary>
          ${doneToday.map((i) => html`<${ItemRow} key=${i.key} item=${i} showDate=${false} />`)}
        </details>`}
      </section>
      <${DaySchedule} rules=${s.rules} reminders=${s.reminders} open=${open} />
    </div>
  </div>`;
}

function InlineAdd() {
  const projects = useStore((s) => s.projects);
  const [v, setV] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    if (!v.trim()) return;
    const q = parseQuick(v, []);
    await addWork({ title: q.title || v.trim(), deadline: q.due || today(), priority: q.priority || "med" });
    setV("");
  };
  return html`<form class="inline-add" onSubmit=${submit}>
    <${Icon} name="plus" size=${16} />
    <input value=${v} onInput=${(e) => setV(e.target.value)} placeholder="Add to today…  (try “!” for high priority)" aria-label="Add an item for today" />
    ${v && html`<kbd>↵</kbd>`}
  </form>`;
}

/* The day's schedule: 07–24h, class blocks, reminders, past hours greyed, a now line. */
const GAP_MIN = 45; // free stretches shorter than this aren't worth naming
function DaySchedule({ rules, reminders, open }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(id); }, []);
  const fonts = useFontsReady();
  const body = useRef(null);
  const [bw, setBw] = useState(0);
  useEffect(() => {
    if (!body.current) return;
    const ro = new ResizeObserver(([e]) => setBw(Math.round(e.contentRect.width)));
    ro.observe(body.current);
    return () => ro.disconnect();
  }, []);
  const t = today();
  const dow = DOW[now.getDay()];
  const START = 7 * 60, END = 24 * 60, span = END - START;
  const pct = (m) => `${((Math.max(START, Math.min(END, m)) - START) / span) * 100}%`;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  // Your classes today, with names (Settings → Classes, or set by TIVI); plain time blocks as a fallback.
  const named = rules && rules.classes && rules.classes[dow];
  const blocks = (named ? named.map((c) => ({ a: toMin(c.from), z: toMin(c.to), name: c.name || "Class", room: c.room || "" }))
    : ((rules && rules.classBlocks && rules.classBlocks[dow]) || []).map((b) => { const [a, z] = b.split("-"); return { a: toMin(a), z: toMin(z), name: "Class", room: "" }; }))
    .sort((x, y) => x.a - y.a);
  const anyClasses = !!(rules && rules.classes && Object.keys(rules.classes).length) || !!(rules && rules.classBlocks && Object.keys(rules.classBlocks).length);
  // Free stretches between classes (and after the last, until 20:00) still ahead today.
  const gaps = [];
  if (blocks.length) {
    let from = Math.max(nowMin, blocks[0].z);
    for (const b of blocks.slice(1)) { if (b.a - from >= GAP_MIN) gaps.push({ a: from, z: b.a }); from = Math.max(from, b.z); }
    if (20 * 60 - from >= GAP_MIN) gaps.push({ a: from, z: 20 * 60 });
  }
  const rem = reminders.filter((r) => { const d = new Date(r.at); return d.toDateString() === now.toDateString(); }).map((r) => ({ m: new Date(r.at).getHours() * 60 + new Date(r.at).getMinutes(), text: r.text, fired: r.fired, id: r.id }));
  const ghostRem = open.filter(({ p }) => p.type === "create_reminder" && p.ghost?.date === t);
  const hours = []; for (let h = 7; h <= 23; h++) hours.push(h);
  // A node's title gets exactly the room it has: the well minus the time readout (pretext).
  const fit = (text) => (fonts && bw ? clampLines(text, '400 12px "Roboto Condensed"', bw - 72, 1) : text);
  const freeTxt = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} m` : ""} free` : `${m} m free`);
  return html`<section class="sched" aria-label="Today's schedule">
    <div class="sched-head"><h2>The day</h2><span class="readout sched-now">${hhmm(now.getTime())}</span></div>
    <div class="sched-body blueprint" ref=${body}>
      <div class="sched-past" style=${`height:${pct(nowMin)}`} aria-hidden="true"></div>
      ${hours.map((h) => html`<div class="sched-hour" style=${`top:${pct(h * 60)}`}><span class="readout">${String(h).padStart(2, "0")}</span></div>`)}
      ${blocks.map((b) => html`<div class=${`sched-block ${b.z < nowMin ? "past" : b.a <= nowMin ? "now" : ""}`} style=${`top:${pct(b.a)};height:calc(${pct(b.z)} - ${pct(b.a)})`} title=${`${b.name}${b.room ? `, ${b.room}` : ""} · ${fmtMin(b.a)}–${fmtMin(b.z)}`}>
        <span class="sched-cls">${fit(b.name)}${b.room && html`<span class="sched-room"> · ${b.room}</span>`}</span><span class="readout">${fmtMin(b.a)}–${fmtMin(b.z)}</span></div>`)}
      ${gaps.map((g) => html`<div class="sched-gap" style=${`top:${pct(g.a)};height:calc(${pct(g.z)} - ${pct(g.a)})`}><span class="readout">${freeTxt(g.z - g.a)}</span></div>`)}
      ${rem.map((r) => html`<div class=${`sched-rem ${r.fired ? "past" : ""}`} style=${`top:${pct(r.m)}`} title=${r.text}><i aria-hidden="true"></i><span class="readout">${fmtMin(r.m)}</span><span class="sr-t">${fit(r.text)}</span></div>`)}
      ${ghostRem.map(({ turn, p }) => { const m = toMin(p.ghost.label || "09:00"); const title = p.ghost.title.replace(/^⏰\s*/, ""); return html`<div class="sched-rem ghost-rem" data-pid=${p.pid} style=${`top:${pct(m)}`} title=${title}><i aria-hidden="true"></i><span class="readout">${p.ghost.label}</span><span class="sr-t">${fit(title)}</span></div>`; })}
      ${nowMin >= START && nowMin <= END && html`<div class="now-line" style=${`top:${pct(nowMin)}`} aria-label=${`Now, ${hhmm(now.getTime())}`}><i></i></div>`}
    </div>
    ${!anyClasses && html`<p class="hint">Add your classes in <a href="/settings/classes">Settings → Classes</a>, or tell TIVI your timetable.</p>`}
  </section>`;
}
const fmtMin = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
