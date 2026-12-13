/* Shared view components: item rows, section headers, empty states, progress. */
import { html } from "./html.js";
import { useRef, useEffect } from "preact/hooks";
import { setUi, toggleItem } from "./store.js";
import { Icon, Check, Prio } from "./ui.js";
import { relDay, today } from "./dates.js";
import { GhostActions, ghostVerb } from "./tivi/ghosts.js";

const MOVE_KEYS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

/** One work item or task. The title is the row's button (it opens the inspector);
 *  the checkbox sits beside it, so no interactive element is nested in another.
 *  `onMove(dir)` turns on Alt+Arrow reordering; `dropHint` is "before" | "after". */
export function ItemRow({ item, ghost, showDate = true, showProject = true, faded, extra, draggable, onMove, dropHint }) {
  const overdue = item.due && !item.done && item.due < today();
  const g = ghost && ghost.p;
  const gHint = g && g.ghost?.action === "move" && g.ghost.date ? `→ ${relDay(g.ghost.date)}` : "";
  const open = () => setUi({ inspector: item.key });
  const keys = onMove ? (e) => { const dir = e.altKey && !e.ctrlKey && !e.metaKey && MOVE_KEYS[e.key]; if (dir) { e.preventDefault(); onMove(dir); } } : undefined;
  return html`<div class=${`row ${item.done ? "done" : ""} ${faded ? "faded" : ""} ${g ? "has-ghost" : ""} ${g && g.isNew ? "condense" : ""} ${dropHint ? `drop-${dropHint}` : ""}`} data-pid=${g ? g.pid : undefined} data-key=${item.key}
      onClick=${open}
      draggable=${draggable ? "true" : undefined}
      onDragStart=${draggable ? (e) => { e.dataTransfer.setData("text/x-item", item.key); e.dataTransfer.effectAllowed = "move"; e.currentTarget.classList.add("dragging"); } : undefined}
      onDragEnd=${draggable ? (e) => e.currentTarget.classList.remove("dragging") : undefined}>
    <${Check} checked=${item.done} label=${`${item.done ? "Mark not done" : "Mark done"}: ${item.title}`} onChange=${() => toggleItem(item)} />
    <span class="row-main">
      <button type="button" class="row-title" onClick=${(e) => { e.stopPropagation(); open(); }} onKeyDown=${keys}
        aria-keyshortcuts=${onMove ? "Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" : undefined}
        title=${onMove ? "Alt + arrow keys to reorder" : undefined}><span class="strike-t">${item.title}</span></button>
      ${(showProject && item.projectName) || (showDate && item.due) || item.priority === "high" ? html`<span class="row-meta">
        ${showProject && item.projectName && html`<span class="row-proj">${item.projectName}</span>`}
        ${showDate && item.due && html`<span class=${`row-date mono ${overdue ? "late" : ""}`}>${relDay(item.due)}</span>`}
        <${Prio} p=${item.priority} />
      </span>` : null}
    </span>
    ${extra && html`<span class="row-extra" onClick=${(e) => e.stopPropagation()}>${extra}</span>`}
    ${g && html`<span class="row-ghost" onClick=${(e) => e.stopPropagation()}><span class="g-tag">TIVI · ${ghostVerb(g)} ${gHint}</span><${GhostActions} turn=${ghost.turn} p=${g} compact /></span>`}
  </div>`;
}

export function SectionHead({ title, count, children, id }) {
  return html`<div class="sec-head" id=${id}><h2>${title}</h2>${count != null && html`<span class="count mono">${count}</span>`}<span class="grow"></span>${children}</div>`;
}

export function Empty({ icon = "check", title, children }) {
  return html`<div class="empty"><span class="empty-ic"><${Icon} name=${icon} size=${20} /></span><p class="empty-t">${title}</p>${children && html`<p class="empty-b">${children}</p>`}</div>`;
}

export function Ring({ value, size = 36, label }) {
  return html`<span class="ring" style=${`--fill:${Math.round(value * 100)};--size:${size}px`} role="img" aria-label=${label || `${Math.round(value * 100)}% done`}><span class="ring-n mono">${Math.round(value * 100)}</span></span>`;
}
export function Bar({ value, label }) {
  return html`<span class="bar" style=${`--fill:${Math.round(value * 100)}`} role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${Math.round(value * 100)} aria-label=${label}></span>`;
}

export const projectStats = (p) => {
  let total = 0, done = 0;
  for (const ph of p.phases || []) for (const t of ph.tasks || []) { total++; if (t.done) done++; }
  return { total, done, pct: total ? done / total : 0 };
};

/** A whole number that rolls to its new value when it changes (research §2.4, the
 *  zero-dependency @property fallback). It never animates on first paint, and screen
 *  readers get the plain number, never the roll. */
export function Num({ value, cls = "" }) {
  const r = useRef();
  useEffect(() => { const el = r.current; if (el) requestAnimationFrame(() => { el.dataset.live = "1"; }); }, []);
  const n = Math.max(0, Math.round(Number(value) || 0));
  return html`<span ref=${r} class=${`num ${cls}`} style=${`--n:${n}`}><span class="sr-only">${n}</span></span>`;
}
