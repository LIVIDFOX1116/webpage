/* ════════════════════════════════════════
   GHOSTS — TIVI's proposals, condensed in place on the views.
   A ghost is a dashed, aurora-tinted item with Keep / Discard. Kept
   ghosts solidify; discarded ones evaporate.
════════════════════════════════════════ */
import { html } from "../html.js";
import { useEffect, useRef, useState } from "preact/hooks";
import { useTivi, openProposals, keep, discard, seen, tiviState } from "./tivi.js";
import { Icon } from "../ui.js";
import { relDay } from "../dates.js";

const CREATE = new Set(["create_work", "create_task", "create_project", "create_reminder", "create_note"]);
export const useOpen = () => useTivi((s) => s.turns) && openProposals();

/** Ghosts that land on a date (new items, moves, reminders). */
export function ghostsOn(open, date) {
  return open.filter(({ p }) => p.ghost && p.ghost.date === date && p.ghost.action !== "delete" && p.type !== "ask_choice");
}
/** A proposal acting on an existing item: move / complete / delete / edit. */
export function ghostFor(open, kind, id) {
  return open.find(({ p }) => p.targetId === id && (p.targetKind === kind || p.ghost?.kind === kind));
}
/** New undated work items TIVI wants to add. */
export const undatedNew = (open) => open.filter(({ p }) => CREATE.has(p.type) && p.type !== "create_project" && !(p.ghost && p.ghost.date));
export const projectGhosts = (open, projectId) => open.filter(({ p }) => (p.type === "create_task" || p.type === "add_phase" || p.type === "add_reference") && p.projectId === projectId);
export const newProjects = (open) => open.filter(({ p }) => p.type === "create_project");

const VERB = { move: "Move", delete: "Delete", complete: "Complete", reopen: "Reopen", edit: "Edit" };
export function ghostVerb(p) {
  if (CREATE.has(p.type)) return "New";
  return VERB[p.ghost?.action] || "Change";
}

/** Keep / Discard buttons, used on every ghost. */
export function GhostActions({ turn, p, compact }) {
  return html`<span class="g-acts">
    <button class="g-keep" disabled=${p.busy} onClick=${(e) => { e.stopPropagation(); keep(turn.id, [p.pid]); }} aria-label=${`Keep: ${p.label}`}>
      <${Icon} name="check" size=${14} />${compact ? "" : html`<span>Keep</span>`}
    </button>
    <button class="g-drop" onClick=${(e) => { e.stopPropagation(); discard(turn.id, [p.pid]); }} aria-label=${`Discard: ${p.label}`}>
      <${Icon} name="x" size=${14} />
    </button>
  </span>`;
}

/** Plays the condense animation once per proposal, then marks it seen. */
function useEnter(turn, p) {
  const ref = useRef();
  useEffect(() => { if (p.isNew) { const t = setTimeout(() => seen(turn.id, p.pid), 700); return () => clearTimeout(t); } }, []);
  return ref;
}

/** Leaving animation: keep the node for a beat after its state changes. */
export function useLeaving(list) {
  const [leaving, setLeaving] = useState([]);
  const prev = useRef(list);
  useEffect(() => {
    const now = new Set(list.map((x) => x.p.pid));
    const gone = prev.current.filter((x) => !now.has(x.p.pid));
    prev.current = list;
    if (gone.length) {
      setLeaving((l) => [...l, ...gone]);
      setTimeout(() => setLeaving((l) => l.filter((x) => !gone.includes(x))), 260);
    }
  }, [list.map((x) => x.p.pid).join()]);
  return leaving;
}

/** A ghost row for list views (Today, Upcoming, project phases). */
export function GhostRow({ turn, p, showDate = true, leaving }) {
  const ref = useEnter(turn, p);
  const g = p.ghost || {};
  const title = g.title || p.ghostCard?.title || p.fields?.title || p.fields?.text || p.label;
  const sub = [g.label && g.kind !== "work" ? g.label : null, showDate && g.date ? relDay(g.date) : null, g.oldDate ? `was ${relDay(g.oldDate)}` : null].filter(Boolean).join(", ");
  const state = leaving ? (getState(turn, p) === "applied" ? "solidify" : "evaporate") : "";
  return html`<div ref=${ref} class=${`ghost-row ${p.isNew ? "condense" : ""} ${state} ${p.tier === 2 ? "t2" : ""}`} data-pid=${p.pid} data-turn=${turn.id}>
    <span class="g-dot" aria-hidden="true"></span>
    <span class="g-main">
      <span class="g-tag">${ghostVerb(p)}${p.tier === 2 ? html`<span class="t2-note">needs your OK</span>` : ""}</span>
      <span class=${`g-title ${g.action === "delete" ? "strike" : ""}`}>${title}</span>
      ${sub && html`<span class="g-sub mono">${sub}</span>`}
    </span>
    ${!leaving && html`<${GhostActions} turn=${turn} p=${p} />`}
  </div>`;
}
function getState(turn, p) {
  const live = tiviState().turns.find((x) => x.id === turn.id);
  const cur = live?.proposals?.find((x) => x.pid === p.pid);
  return cur ? cur.state : p.state;
}

/** Small chip for calendar cells. */
export function GhostChip({ turn, p }) {
  const ref = useEnter(turn, p);
  const g = p.ghost || {};
  return html`<div ref=${ref} class=${`ghost-chip ${p.isNew ? "condense" : ""}`} data-pid=${p.pid} title=${p.label}>
    <span class="g-dot" aria-hidden="true"></span><span class="gc-t">${g.title || p.label}</span>
    <${GhostActions} turn=${turn} p=${p} compact />
  </div>`;
}

/** Step through ghosts in the current view (batch bar ‹ ›). */
let stepIdx = -1;
export function stepGhost(dir) {
  const els = [...document.querySelectorAll("#main [data-pid]")];
  if (!els.length) return false;
  stepIdx = (stepIdx + dir + els.length) % els.length;
  els.forEach((e) => e.classList.remove("is-focus"));
  const el = els[stepIdx];
  el.classList.add("is-focus");
  el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  setTimeout(() => el.classList.remove("is-focus"), 1800);
  return true;
}
