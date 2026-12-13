/* ACTIVITY — a completion heatmap that reads without colour (levels in
   text, and a table alternative), plus TIVI's audit trail. */
import { html } from "../html.js";
import { useEffect, useState } from "preact/hooks";
import { useStore, allItems } from "../store.js";
import { today, addDays, ds, parse, startOfWeek, MONTHS, relDay, hhmm, DOW } from "../dates.js";
import { get } from "../api.js";
import { Num } from "../components.js";

export function ActivityView() {
  const s = useStore((st) => ({ work: st.work, projects: st.projects }));
  const [asTable, setAsTable] = useState(false);
  const [log, setLog] = useState(null);
  useEffect(() => { get("/api/tivi/log?limit=60").then((r) => setLog(r.ok ? r.data.log : [])); }, []);
  const counts = new Map();
  for (const i of allItems(s)) if (i.done && i.doneAt) { const k = ds(new Date(i.doneAt)); counts.set(k, (counts.get(k) || 0) + 1); }
  const t = today();
  const WEEKS = 26;
  const start = addDays(startOfWeek(t), -7 * (WEEKS - 1));
  const weeks = [];
  for (let w = 0; w < WEEKS; w++) { const col = []; for (let d = 0; d < 7; d++) { const k = addDays(start, w * 7 + d); col.push({ k, n: counts.get(k) || 0, future: k > t }); } weeks.push(col); }
  const level = (n) => (n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 5 ? 3 : 4);
  const LEVEL_TXT = ["none", "light", "steady", "busy", "peak"];
  let streak = 0;
  for (let k = counts.get(t) ? t : addDays(t, -1); counts.get(k) && streak < 1000; k = addDays(k, -1)) streak++;
  const week = [...Array(7)].reduce((a, _, i) => a + (counts.get(addDays(startOfWeek(t), i)) || 0), 0);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const weekRows = weeks.map((col) => ({ from: col[0].k, n: col.reduce((a, c) => a + c.n, 0) })).reverse().slice(0, 12);

  return html`<div class="activity">
    <header class="page-head"><div><h1>Activity</h1><p class="lede">What you've finished. Not a scoreboard, just a record.</p></div></header>
    <div class="stats">
      <div class="stat"><${Num} cls="stat-n mono" value=${streak} /><span class="stat-l">day streak</span></div>
      <div class="stat"><${Num} cls="stat-n mono" value=${week} /><span class="stat-l">done this week</span></div>
      <div class="stat"><${Num} cls="stat-n mono" value=${total} /><span class="stat-l">done in all</span></div>
    </div>
    <section class="heat-sec">
      <div class="sec-head"><h2>Last six months</h2><span class="grow"></span><button class="link-btn" aria-pressed=${asTable} onClick=${() => setAsTable(!asTable)}>${asTable ? "Show heatmap" : "Show as table"}</button></div>
      ${asTable ? html`<table class="tbl"><thead><tr><th scope="col">Week of</th><th scope="col">Completed</th></tr></thead><tbody>${weekRows.map((w) => html`<tr><td>${relDay(w.from)}</td><td class="mono">${w.n}</td></tr>`)}</tbody></table>`
        : html`<div class="heat" ref=${(el) => { if (el && !el.dataset.scrolled) { el.dataset.scrolled = "1"; requestAnimationFrame(() => { el.scrollLeft = el.scrollWidth; }); } }} role="img" aria-label=${`Completion heatmap. ${total} completed in total, ${week} this week.`}>
          <div class="heat-dow" aria-hidden="true">${["", "Mon", "", "Wed", "", "Fri", ""].map((d) => html`<span>${d}</span>`)}</div>
          <div class="heat-cols">${weeks.map((col, wi) => html`<div class="heat-col">
            ${wi % 4 === 0 ? html`<span class="heat-m" aria-hidden="true">${MONTHS[parse(col[0].k).getMonth()].slice(0, 3)}</span>` : html`<span class="heat-m" aria-hidden="true"></span>`}
            ${col.map((c) => html`<i class=${`lv${level(c.n)} ${c.future ? "fut" : ""} ${c.k === t ? "now" : ""}`} title=${`${c.k}: ${c.n} done (${LEVEL_TXT[level(c.n)]})`}></i>`)}
          </div>`)}</div>
          <div class="heat-key" aria-hidden="true"><span>Less</span>${[0, 1, 2, 3, 4].map((l) => html`<i class=${`lv${l}`}></i>`)}<span>More</span></div>
        </div>`}
    </section>
    <section class="log-sec">
      <div class="sec-head"><h2>history of <span class="keep-case">TIVI</span></h2><span class="hint">Everything TIVI proposed and what you decided.</span></div>
      ${log === null ? html`<div class="skel-lines" aria-hidden="true"><i></i><i></i><i></i></div>` : log.length === 0 ? html`<p class="hint">Nothing yet.</p>` : html`<ul class="log">
        ${log.slice(0, 40).map((e) => html`<li class=${`log-${e.event}`}><span class="mono muted">${relDay(ds(new Date(e.at)))} ${hhmm(e.at)}</span><span class="log-ev">${EV[e.event] || e.event}</span><span class="log-t">${e.label || (e.proposed ? `${e.proposed.length} proposed` : "") || e.error || ""}</span></li>`)}
      </ul>`}
    </section>
  </div>`;
}
const EV = { turn: "Turn", applied: "Kept", rejected: "Discarded", undone: "Undone", failed: "Failed", restored_turn: "Restored", turn_error: "Error" };
