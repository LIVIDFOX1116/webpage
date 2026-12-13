/* CALENDAR — month and week. Drag items between days; TIVI's ghosts sit on their dates. */
import { html } from "../html.js";
import { useState, useEffect, useRef } from "preact/hooks";
import { clampLines, useFontsReady } from "../textfit.js";

const NARROW = "(max-width: 699px)";
function useNarrow() {
  const [n, setN] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => { const mq = matchMedia(NARROW); const f = () => setN(mq.matches); mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, []);
  return n;
}
import { useStore, allItems, setUi, findItem, updateItem, getState } from "../store.js";
import { today, addDays, parse, ds, MONTHS, DOW, startOfWeek, longDay, relDay } from "../dates.js";
import { Icon, Prio } from "../ui.js";
import { ItemRow, Empty } from "../components.js";
import { useOpen, ghostsOn, ghostFor, GhostChip, GhostRow } from "../tivi/ghosts.js";

export function CalendarView() {
  const s = useStore((st) => ({ work: st.work, projects: st.projects, reminders: st.reminders }));
  // Chip titles get two lines at the cell's real width, cut with an ellipsis (pretext),
  // so a long title never paints over the next chip.
  const fonts = useFontsReady();
  const grid = useRef(null);
  const [cellW, setCellW] = useState(0);
  useEffect(() => {
    if (!grid.current) return;
    const ro = new ResizeObserver(([e]) => setCellW(Math.floor(e.contentRect.width / 7)));
    ro.observe(grid.current);
    return () => ro.disconnect();
  });
  // A flagged chip loses 14px to its flag glyph (priority is never colour alone).
  const fitChip = (title, flagged) => (fonts && cellW > 60 ? clampLines(title, '400 12px "Roboto Condensed"', cellW - 30 - (flagged ? 14 : 0), 1) : title);
  const open = useOpen();
  const t = today();
  const [mode, setMode] = useState(innerWidth < 700 ? "week" : "month");
  const [anchor, setAnchor] = useState(t);
  const [sel, setSel] = useState(t);
  const narrow = useNarrow();
  // On a phone the week view rolls: it starts at the anchor day (today by default), not on Sunday.
  const weekStart = narrow ? anchor : startOfWeek(anchor);
  const items = allItems(s);
  const on = (d) => items.filter((i) => i.due === d);
  const shift = (n) => {
    const d = parse(anchor);
    if (mode === "month") { d.setDate(1); d.setMonth(d.getMonth() + n); } else d.setDate(d.getDate() + 7 * n);
    setAnchor(ds(d));
  };
  const a = parse(anchor);
  const title = mode === "month" ? `${MONTHS[a.getMonth()]} ${a.getFullYear()}` : (() => { const w = parse(weekStart); const e = parse(addDays(weekStart, 6)); return `${MONTHS[w.getMonth()].slice(0, 3)} ${w.getDate()} – ${w.getMonth() !== e.getMonth() ? MONTHS[e.getMonth()].slice(0, 3) + " " : ""}${e.getDate()}, ${e.getFullYear()}`; })();

  const days = [];
  if (mode === "month") {
    const first = new Date(a.getFullYear(), a.getMonth(), 1);
    const start = addDays(ds(first), -first.getDay());
    const cells = Math.ceil((first.getDay() + new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate()) / 7) * 7;
    for (let i = 0; i < cells; i++) days.push(addDays(start, i));
  } else for (let i = 0; i < 7; i++) days.push(addDays(weekStart, i));

  const drop = (d) => (e) => {
    e.preventDefault(); e.currentTarget.classList.remove("drop");
    const key = e.dataTransfer.getData("text/x-item");
    const item = key && findItem(key, getState());
    if (item && item.due !== d) updateItem(item, { due: d });
  };
  const dnd = (d) => ({
    onDragOver: (e) => { if (e.dataTransfer.types.includes("text/x-item")) { e.preventDefault(); e.currentTarget.classList.add("drop"); } },
    onDragLeave: (e) => e.currentTarget.classList.remove("drop"),
    onDrop: drop(d),
  });
  const selItems = on(sel);
  const selGhosts = ghostsOn(open, sel);

  return html`<div class=${`cal cal-${mode}`}>
    <header class="page-head cal-head">
      <h1>${title}</h1>
      <span class="grow"></span>
      <div class="seg" role="tablist" aria-label="Calendar view">
        <button role="tab" aria-selected=${mode === "month"} class=${mode === "month" ? "on" : ""} onClick=${() => setMode("month")}>Month</button>
        <button role="tab" aria-selected=${mode === "week"} class=${mode === "week" ? "on" : ""} onClick=${() => { if (mode !== "week") setAnchor(sel); setMode("week"); }}>Week</button>
      </div>
      <button class="icon-btn" aria-label=${mode === "month" ? "Previous month" : "Previous week"} onClick=${() => shift(-1)}><${Icon} name="left" /></button>
      <button class="btn sm ghost" onClick=${() => { setAnchor(t); setSel(t); }}>Today</button>
      <button class="icon-btn" aria-label=${mode === "month" ? "Next month" : "Next week"} onClick=${() => shift(1)}><${Icon} name="right" /></button>
    </header>

    ${mode === "month" ? html`<div class="month" role="grid" aria-label=${title}>
      <div class="month-dow" role="row">${DOW.map((d) => html`<span role="columnheader">${d}</span>`)}</div>
      <div class="month-grid" ref=${grid}>
        ${days.map((d) => {
          const list = on(d); const gs = ghostsOn(open, d);
          const dd = parse(d); const out = dd.getMonth() !== a.getMonth();
          const shown = list.slice(0, gs.length ? 2 : 3);
          return html`<div role="gridcell" class=${`cell ${out ? "out" : ""} ${d === t ? "is-today" : ""} ${d === sel ? "is-sel" : ""} ${d < t ? "past" : ""}`} ...${dnd(d)}
              onClick=${() => setSel(d)} tabindex=${d === sel ? 0 : -1} aria-label=${`${longDay(d)}, ${list.length} items${gs.length ? `, ${gs.length} TIVI drafts` : ""}`}
              onKeyDown=${(e) => { const m = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }[e.key]; if (m) { e.preventDefault(); const n = addDays(d, m); setSel(n); if (parse(n).getMonth() !== a.getMonth()) setAnchor(n); requestAnimationFrame(() => document.querySelector(".cell.is-sel")?.focus()); } }}>
            <span class="cell-n mono">${dd.getDate()}</span>
            <div class="cell-items">
              ${shown.map((i) => html`<div class=${`chip ${i.done ? "done" : ""} ${i.priority === "high" ? "hi" : ""} ${ghostFor(open, i.kind, i.id) ? "has-ghost" : ""}`} draggable="true"
                  onDragStart=${(e) => { e.stopPropagation(); e.dataTransfer.setData("text/x-item", i.key); }} onClick=${(e) => { e.stopPropagation(); setUi({ inspector: i.key }); }} title=${i.title}>${i.priority === "high" ? html`<${Icon} name="flag" size=${10} label="High priority" />` : null}${fitChip(i.title, i.priority === "high")}</div>`)}
              ${gs.slice(0, 2).map(({ turn, p }) => html`<${GhostChip} key=${p.pid} turn=${turn} p=${p} />`)}
              ${list.length - shown.length + Math.max(0, gs.length - 2) > 0 && html`<span class="more mono">+${list.length - shown.length + Math.max(0, gs.length - 2)}</span>`}
            </div>
          </div>`;
        })}
      </div>
    </div>` : html`<div class="week">
      ${days.map((d) => {
        const list = on(d); const gs = ghostsOn(open, d);
        return html`<section class=${`wday ${d === t ? "is-today" : ""} ${d < t ? "past" : ""}`} ...${dnd(d)} aria-label=${longDay(d)}>
          <header class="wday-h"><span>${DOW[parse(d).getDay()]}</span><span class="mono wday-n">${parse(d).getDate()}</span><span class="grow"></span><button class="icon-btn sm" aria-label=${`Add to ${longDay(d)}`} onClick=${() => setUi({ quickAdd: { mode: "item", due: d } })}><${Icon} name="plus" size=${15} /></button></header>
          ${list.map((i) => html`<${ItemRow} key=${i.key} item=${i} showDate=${false} ghost=${ghostFor(open, i.kind, i.id)} draggable />`)}
          ${gs.map(({ turn, p }) => html`<${GhostRow} key=${p.pid} turn=${turn} p=${p} showDate=${false} />`)}
          ${list.length === 0 && gs.length === 0 && html`<p class="hint">Free</p>`}
        </section>`;
      })}
    </div>`}

    ${mode === "month" && html`<section class="day-panel" aria-label=${`Selected day, ${longDay(sel)}`}>
      <header class="sec-head"><h2>${relDay(sel) === longDay(sel) ? longDay(sel) : `${relDay(sel)}, ${longDay(sel)}`}</h2><span class="grow"></span>
        <button class="btn sm ghost" onClick=${() => setUi({ quickAdd: { mode: "item", due: sel } })}><${Icon} name="plus" size=${15} /> Add</button></header>
      ${selItems.map((i) => html`<${ItemRow} key=${i.key} item=${i} showDate=${false} ghost=${ghostFor(open, i.kind, i.id)} draggable />`)}
      ${selGhosts.map(({ turn, p }) => html`<${GhostRow} key=${p.pid} turn=${turn} p=${p} showDate=${false} />`)}
      ${selItems.length === 0 && selGhosts.length === 0 && html`<${Empty} icon="calendar" title="Nothing on this day" />`}
    </section>`}
  </div>`;
}
