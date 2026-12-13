/* TODAY — Today / This Evening, beside the day's schedule with a "now" line.
   Plan my day and Shut down are rituals TIVI drives. */
import { html } from "../html.js";
import { useEffect, useState } from "preact/hooks";
import { useStore, allItems, dayPlan, setDayPlan, setUi, addWork } from "../store.js";
import { today, longDay, greeting, toMin, hhmm, DOW, parse, parseQuick, addDays } from "../dates.js";
import { ItemRow, SectionHead, Empty, Num } from "../components.js";
import { Icon } from "../ui.js";
import { useOpen, ghostsOn, ghostFor, undatedNew, GhostRow, useLeaving } from "../tivi/ghosts.js";
import { send } from "../tivi/tivi.js";
import { openTivi } from "../overlays.js";

export function TodayView() {
  const s = useStore((st) => ({ work: st.work, projects: st.projects, prefs: st.prefs, user: st.user, rules: st.rules, reminders: st.reminders }));
  const open = useOpen();
  const t = today();
  const plan = dayPlan(s);
  const items = allItems(s);
  const ghostOf = (i) => ghostFor(open, i.kind, i.id);
  const overdue = items.filter((i) => !i.done && i.due && i.due < t && !plan.evening.includes(i.key));
  const dueToday = items.filter((i) => !i.done && (i.due === t || (plan.pinned.includes(i.key) && i.due !== t && !(i.due && i.due < t))) && !plan.evening.includes(i.key));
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
        <p class="eyebrow mono">${longDay(t)}</p>
        <h1>${greeting()}, ${name}</h1>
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
          <${SectionHead} title="This Evening" count=${evening.length}><${Icon} name="moon" size=${15} /><//>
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
function DaySchedule({ rules, reminders, open }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(id); }, []);
  const t = today();
  const dow = DOW[now.getDay()];
  const START = 7 * 60, END = 24 * 60, span = END - START;
  const pct = (m) => `${((Math.max(START, Math.min(END, m)) - START) / span) * 100}%`;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const blocks = ((rules && rules.classBlocks && rules.classBlocks[dow]) || []).map((b) => { const [a, z] = b.split("-"); return { a: toMin(a), z: toMin(z), label: "Class" }; });
  const rem = reminders.filter((r) => { const d = new Date(r.at); return d.toDateString() === now.toDateString(); }).map((r) => ({ m: new Date(r.at).getHours() * 60 + new Date(r.at).getMinutes(), text: r.text, fired: r.fired, id: r.id }));
  const ghostRem = open.filter(({ p }) => p.type === "create_reminder" && p.ghost?.date === t);
  const hours = []; for (let h = 7; h <= 23; h++) hours.push(h);
  return html`<section class="sched" aria-label="Today's schedule">
    <div class="sched-head"><h2>Schedule</h2><span class="mono sched-now">${hhmm(now.getTime())}</span></div>
    <div class="sched-body">
      <div class="sched-past" style=${`height:${pct(nowMin)}`} aria-hidden="true"></div>
      ${hours.map((h) => html`<div class="sched-hour" style=${`top:${pct(h * 60)}`}><span class="mono">${String(h).padStart(2, "0")}</span></div>`)}
      ${blocks.map((b) => html`<div class=${`sched-block ${b.z < nowMin ? "past" : ""}`} style=${`top:${pct(b.a)};height:calc(${pct(b.z)} - ${pct(b.a)})`}><span>${b.label}</span><span class="mono">${fmtMin(b.a)}–${fmtMin(b.z)}</span></div>`)}
      ${rem.map((r) => html`<div class=${`sched-rem ${r.fired ? "past" : ""}`} style=${`top:${pct(r.m)}`}><${Icon} name="bell" size=${12} /><span class="mono">${fmtMin(r.m)}</span><span class="sr-t">${r.text}</span></div>`)}
      ${ghostRem.map(({ turn, p }) => { const m = toMin(p.ghost.label || "09:00"); return html`<div class="sched-rem ghost-rem" data-pid=${p.pid} style=${`top:${pct(m)}`}><${Icon} name="bell" size=${12} /><span class="mono">${p.ghost.label}</span><span class="sr-t">${p.ghost.title.replace(/^⏰\s*/, "")}</span></div>`; })}
      ${nowMin >= START && nowMin <= END && html`<div class="now-line" style=${`top:${pct(nowMin)}`} aria-label=${`Now, ${hhmm(now.getTime())}`}><i></i></div>`}
    </div>
    ${!rules?.classBlocks && html`<p class="hint">Add your class times in <code>tivi/rules.local.json</code> to see them here.</p>`}
  </section>`;
}
const fmtMin = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
