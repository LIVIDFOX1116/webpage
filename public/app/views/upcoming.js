/* UPCOMING — compresses from days, to weeks, to months. */
import { html } from "../html.js";
import { useStore, allItems, setUi } from "../store.js";
import { today, addDays, relDay, longDay, startOfWeek, parse, MONTHS, diffDays } from "../dates.js";
import { ItemRow, SectionHead, Empty } from "../components.js";
import { useOpen, ghostsOn, ghostFor, GhostRow } from "../tivi/ghosts.js";

export function UpcomingView() {
  const s = useStore((st) => ({ work: st.work, projects: st.projects }));
  const open = useOpen();
  const t = today();
  const items = allItems(s).filter((i) => !i.done);
  const ghostOf = (i) => ghostFor(open, i.kind, i.id);

  // Buckets: next 7 days individually, then weeks to the end of next month, then months.
  const groups = [];
  const overdue = items.filter((i) => i.due && i.due < t);
  for (let n = 0; n < 7; n++) {
    const d = addDays(t, n);
    groups.push({ key: d, title: n < 2 ? relDay(d) : longDay(d), sub: n < 2 ? longDay(d) : null, items: items.filter((i) => i.due === d), ghosts: ghostsOn(open, d), date: d });
  }
  const weekEnd = addDays(t, 6);
  const horizon = addDays(t, 42);
  let ws = addDays(startOfWeek(addDays(weekEnd, 1)), 0);
  if (ws <= weekEnd) ws = addDays(ws, 7);
  // a partial week between day 7 and the next Sunday
  const gapItems = items.filter((i) => i.due && i.due > weekEnd && i.due < ws);
  if (gapItems.length) groups.push({ key: "gap", title: `Rest of the week`, items: gapItems, ghosts: [] });
  for (let w = ws; w < horizon; w = addDays(w, 7)) {
    const we = addDays(w, 6);
    const d0 = parse(w), d1 = parse(we);
    groups.push({ key: w, title: `Week of ${MONTHS[d0.getMonth()].slice(0, 3)} ${d0.getDate()}`, sub: `to ${MONTHS[d1.getMonth()].slice(0, 3)} ${d1.getDate()}`, items: items.filter((i) => i.due && i.due >= w && i.due <= we), ghosts: open.filter(({ p }) => p.ghost?.date >= w && p.ghost?.date <= we && p.ghost.action !== "delete"), compact: true });
  }
  const later = items.filter((i) => i.due && i.due >= horizon);
  const byMonth = new Map();
  for (const i of later) { const d = parse(i.due); const k = `${d.getFullYear()}-${d.getMonth()}`; byMonth.set(k, [...(byMonth.get(k) || []), i]); }
  for (const [k, list] of byMonth) { const [y, m] = k.split("-").map(Number); groups.push({ key: k, title: `${MONTHS[m]}${y !== new Date().getFullYear() ? ` ${y}` : ""}`, items: list.sort((a, b) => a.due.localeCompare(b.due)), ghosts: [], compact: true }); }
  const someday = items.filter((i) => !i.due);

  return html`<div class="upcoming">
    <header class="page-head"><div><h1>Upcoming</h1><p class="lede">What's ahead, closest first. Further out gets coarser.</p></div></div>
    ${overdue.length > 0 && html`<div class="sec"><${SectionHead} title="Overdue" count=${overdue.length} />${overdue.map((i) => html`<${ItemRow} key=${i.key} item=${i} ghost=${ghostOf(i)} />`)}</div>`}
    ${groups.map((g) => (g.items.length || g.ghosts.length || (!g.compact && g.date)) ? html`<div class=${`sec day-sec ${g.compact ? "compact" : ""} ${g.items.length + g.ghosts.length === 0 ? "is-empty" : ""}`} key=${g.key}>
      <${SectionHead} title=${g.title} count=${g.items.length || null}>${g.sub && html`<span class="sec-sub mono">${g.sub}</span>`}${g.date && html`<button class="link-btn add-day" onClick=${() => setUi({ quickAdd: { mode: "item", due: g.date } })} aria-label=${`Add to ${g.title}`}>+ Add</button>`}<//>
      ${g.items.map((i) => html`<${ItemRow} key=${i.key} item=${i} ghost=${ghostOf(i)} showDate=${!!g.compact} />`)}
      ${g.ghosts.map(({ turn, p }) => html`<${GhostRow} key=${p.pid} turn=${turn} p=${p} showDate=${!!g.compact} />`)}
    </div>` : null)}
    ${someday.length > 0 && html`<div class="sec"><${SectionHead} title="Someday" count=${someday.length} />${someday.map((i) => html`<${ItemRow} key=${i.key} item=${i} ghost=${ghostOf(i)} />`)}</div>`}
    ${items.length === 0 && html`<${Empty} icon="upcoming" title="Nothing scheduled">Press N to add something, or ask TIVI to plan your week.<//>`}
  </div>`;
}
