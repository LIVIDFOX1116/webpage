/* ════════════════════════════════════════
   SHELL — inverted L on desktop (dim sidebar + slim top bar), glass TIVI
   rail on the right; bottom tab bar + TIVI sheet on phones.
════════════════════════════════════════ */
import { html } from "./html.js";
import { useEffect, useRef, useState } from "preact/hooks";
import { useStore, setUi, getState, allItems, dayPlan, syncNow } from "./store.js";
import { netState, onNet } from "./offline.js";
import { useRoute, navigate, leaveSettings } from "./router.js";
import { Icon, MOD } from "./ui.js";
import { today } from "./dates.js";
import { TiviPanel, MOOD_LABEL } from "./tivi/panel.js";
import { useTivi, openProposals, undoLast, stop, tiviState } from "./tivi/tivi.js";
import { Palette, QuickAdd, Inspector, openTivi } from "./overlays.js";
import { TodayView } from "./views/today.js";
import { UpcomingView } from "./views/upcoming.js";
import { CalendarView } from "./views/calendar.js";
import { ProjectsView, ProjectView } from "./views/projects.js";
import { NotesView } from "./views/notes.js";
import { ActivityView } from "./views/activity.js";
import { SettingsView } from "./views/settings.js";

const NAV = [
  { path: "/today", label: "Today", icon: "today" },
  { path: "/upcoming", label: "Upcoming", icon: "upcoming" },
  { path: "/calendar", label: "Calendar", icon: "calendar" },
  { path: "/projects", label: "Projects", icon: "projects" },
  { path: "/notes", label: "Notes", icon: "notes" },
  { path: "/activity", label: "Activity", icon: "activity" },
];
const TITLES = { today: "Today", upcoming: "Upcoming", calendar: "Calendar", projects: "Projects", project: "Project", notes: "Notes", activity: "Activity", settings: "Settings" };

export function Shell() {
  const r = useRoute();
  const ui = useStore((s) => s.ui);
  const narrow = useNarrow();
  useShortcuts();
  useEffect(() => { document.title = `${TITLES[r.name] || "Timeline"} · Timeline`; }, [r.name]);
  const view = { today: TodayView, upcoming: UpcomingView, calendar: CalendarView, projects: ProjectsView, project: ProjectView, notes: NotesView, activity: ActivityView, settings: SettingsView }[r.name] || TodayView;
  const View = view;
  // The rail is open (true), collapsed to a strip ("min") or hidden (false); remember it.
  useEffect(() => { try { localStorage.setItem("tl_rail", ui.rail === "min" ? "min" : ui.rail ? "open" : "closed"); } catch {} }, [ui.rail]);
  const rail = narrow ? "closed" : ui.rail === "min" ? "min" : ui.rail ? "open" : "closed";
  return html`<div class="app" data-side=${ui.side ? "open" : "min"} data-rail=${rail}>
    <a class="skip" href="#main">Skip to content</a>
    ${!narrow && html`<${Sidebar} r=${r} min=${!ui.side} />`}
    <div class="center">
      <${TopBar} r=${r} narrow=${narrow} />
      <main id="main" class="main" tabindex="-1">
        <div class="view" key=${r.name}><${View} r=${r} /></div>
      </main>
    </div>
    ${rail === "open" && html`<aside class="rail"><${TiviPanel} onClose=${() => setUi({ rail: "min" })} /></aside>`}
    ${rail === "min" && html`<aside class="rail rail-min" aria-label="TIVI, collapsed"><${TiviStrip} /></aside>`}
    ${!narrow && rail === "closed" && html`<${RailTab} />`}
    ${narrow && html`<${TabBar} r=${r} />`}
    ${narrow && html`<${Sheet} open=${ui.sheet} />`}
    ${ui.palette && html`<${Palette} />`}
    ${ui.quickAdd && html`<${QuickAdd} mode=${ui.quickAdd.mode} preset=${ui.quickAdd} />`}
    ${ui.inspector && html`<${Inspector} itemKey=${ui.inspector} />`}
  </div>`;
}

function useNarrow() {
  const mq = matchMedia("(max-width: 899px)");
  const [n, setN] = useState(mq.matches);
  useEffect(() => { const f = () => setN(mq.matches); mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, []);
  return n;
}

function Sidebar({ r, min }) {
  const user = useStore((s) => s.user);
  const counts = useStore((s) => {
    const t = today(); const items = allItems(s).filter((i) => !i.done);
    const plan = dayPlan(s);
    return { today: items.filter((i) => (i.due && i.due <= t) || plan.pinned.includes(i.key)).length, projects: s.projects.length };
  });
  const pinned = useStore((s) => s.projects.filter((p) => p.pinned).slice(0, 6));
  const drafts = useTivi((s) => s.turns) && openProposals().length;
  return html`<nav class="side" aria-label="Main">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true"><i></i></span>
      ${!min && html`<span class="brand-name">Timeline</span>`}
      <span class="grow"></span>
      ${!min && html`<button class="icon-btn" aria-label="Collapse sidebar" data-kbd=${`${MOD} \\`} onClick=${() => setUi({ side: false })}><${Icon} name="sidebar" /></button>`}
    </div>
    ${min && html`<button class="icon-btn side-expand" aria-label="Expand sidebar" onClick=${() => setUi({ side: true })}><${Icon} name="sidebar" /></button>`}
    <button class="side-add" onClick=${() => setUi({ quickAdd: { mode: "item" } })} aria-label="New item" data-tip=${min ? "New item" : undefined} data-kbd=${min ? "N" : undefined}><${Icon} name="plus" />${!min && html`<span>New item</span><kbd>N</kbd>`}</button>
    <ul class="side-nav">
      ${NAV.map((n) => {
        const active = r.path.startsWith(n.path) || (n.path === "/projects" && r.name === "project");
        const c = n.path === "/today" ? counts.today : null;
        return html`<li><a href=${n.path} class=${active ? "on" : ""} aria-current=${active ? "page" : undefined} data-tip=${min ? n.label : undefined} aria-label=${min ? n.label : undefined}>
          <${Icon} name=${n.icon} />${!min && html`<span>${n.label}</span>`}${!min && c ? html`<span class="side-count mono">${c}</span>` : null}
        </a></li>`;
      })}
    </ul>
    ${drafts > 0 && html`<button class="side-drafts" onClick=${openTivi}><span class="g-dot" aria-hidden="true"></span>${!min && html`<span><b class="mono">${drafts}</b> TIVI ${drafts === 1 ? "draft" : "drafts"} to review</span>`}</button>`}
    ${!min && pinned.length > 0 && html`<div class="side-group"><p class="side-label">Pinned</p><ul class="side-nav">
      ${pinned.map((p) => html`<li><a href=${`/projects/${p.id}`} class=${r.id === p.id ? "on" : ""}><span class="pin-dot" aria-hidden="true"></span><span>${p.name}</span></a></li>`)}
    </ul></div>`}
    <span class="grow"></span>
    <ul class="side-nav">
      <li><a href="/settings" class=${r.name === "settings" ? "on" : ""} data-tip=${min ? "Settings" : undefined} aria-label=${min ? "Settings" : undefined}><${Icon} name="settings" />${!min && html`<span>Settings</span>`}</a></li>
    </ul>
    ${!min && user && html`<div class="side-user"><span class="avatar" aria-hidden="true">${(user.displayName || "?").slice(0, 1).toUpperCase()}</span><span class="side-user-n">${user.displayName}</span></div>`}
  </nav>`;
}

/* Shown only when it matters: offline, or changes waiting to sync. */
function NetChip() {
  const [n, setN] = useState(netState());
  useEffect(() => onNet(setN), []);
  if (n.online && !n.pending && !n.syncing) return null;
  const text = n.syncing ? "Syncing…" : !n.online ? (n.pending ? `Offline · ${n.pending} waiting` : "Offline") : `${n.pending} waiting to sync`;
  return html`<button class="net-chip" onClick=${() => syncNow()} title="Changes made offline are kept on this device and sent when Timeline can reach the server. Select to try now." aria-live="polite">
    <span class=${`net-dot ${n.online ? "" : "off"}`} aria-hidden="true"></span>${text}
  </button>`;
}

function TopBar({ r, narrow }) {
  const projectName = useStore((s) => (r.name === "project" ? s.projects.find((p) => p.id === r.id)?.name : null));
  return html`<header class="top">
    ${narrow && (r.name === "settings"
      ? html`<button class="icon-btn back-btn" aria-label="Back" onClick=${leaveSettings}><${Icon} name="left" /></button>`
      : html`<span class="brand-mark sm" aria-hidden="true"><i></i></span>`)}
    <div class="crumbs">
      ${r.name === "project" ? html`<a href="/projects" class="crumb-up">Projects</a><span class="crumb-sep" aria-hidden="true">/</span><span class="crumb-cur">${projectName || "Project"}</span>` : html`<span class="crumb-cur">${TITLES[r.name]}</span>`}
    </div>
    <span class="grow"></span>
    <${NetChip} />
    <button class="search-btn" onClick=${() => setUi({ palette: true })} aria-label="Search and commands">
      <${Icon} name="search" size=${16} />${!narrow && html`<span>Search or command</span><kbd>${MOD} K</kbd>`}
    </button>
    <button class="icon-btn add-btn" aria-label="New item" data-kbd="N" onClick=${() => setUi({ quickAdd: { mode: "item" } })}><${Icon} name="plus" /></button>
    ${narrow && (r.name === "settings"
      ? html`<button class="icon-btn on" aria-label="Close settings" aria-pressed="true" onClick=${leaveSettings}><${Icon} name="settings" /></button>`
      : html`<a class="icon-btn" href="/settings" aria-label="Settings"><${Icon} name="settings" /></a>`)}
  </header>`;
}

/* TIVI collapsed: a 56px strip that keeps TIVI's state in view (its mark,
   the status written down the strip, and how many drafts wait). */
function TiviStrip() {
  const mood = useTivi((s) => s.mood);
  const drafts = useTivi((s) => s.turns) && openProposals().length;
  const label = MOOD_LABEL[mood] || "";
  return html`<button class=${`tivi-strip m-${mood}`} onClick=${() => setUi({ rail: true })} aria-label=${`Expand TIVI${drafts ? `, ${drafts} drafts to review` : ""}. ${label}`} data-tip="Expand TIVI" data-kbd=${`${MOD} .`}>
    <${Icon} name="rail" />
    <span class=${`tivi-mark m-${mood}`} aria-hidden="true"><i></i></span>
    ${drafts ? html`<span class="strip-count readout" aria-hidden="true">${drafts}</span>` : null}
    <span class="strip-status" aria-hidden="true">${label}</span>
  </button>`;
}

function RailTab() {
  const mood = useTivi((s) => s.mood);
  const drafts = useTivi((s) => s.turns) && openProposals().length;
  return html`<button class=${`rail-tab m-${mood}`} onClick=${() => setUi({ rail: true })} aria-label="Open TIVI" data-tip="Open TIVI" data-kbd=${`${MOD} .`}>
    <span class=${`tivi-mark m-${mood}`} aria-hidden="true"><i></i></span>${drafts ? html`<span class="rail-badge mono">${drafts}</span>` : null}
  </button>`;
}

function TabBar({ r }) {
  const mood = useTivi((s) => s.mood);
  const drafts = useTivi((s) => s.turns) && openProposals().length;
  const tabs = NAV.filter((n) => ["/today", "/calendar", "/projects", "/notes"].includes(n.path));
  return html`<nav class="tabbar glass" aria-label="Main">
    ${tabs.map((n) => {
      const active = r.path.startsWith(n.path) || (n.path === "/projects" && r.name === "project");
      return html`<a href=${n.path} class=${active ? "on" : ""} aria-current=${active ? "page" : undefined}><${Icon} name=${n.icon} size=${22} /><span>${n.label}</span></a>`;
    })}
    <button class=${`tab-tivi m-${mood}`} onClick=${() => setUi({ sheet: true })} aria-label=${`TIVI${drafts ? `, ${drafts} drafts` : ""}`}>
      <span class=${`tivi-mark m-${mood}`} aria-hidden="true"><i></i></span><span>TIVI</span>${drafts ? html`<span class="rail-badge mono">${drafts}</span>` : null}
    </button>
  </nav>`;
}

/* TIVI bottom sheet: a modal <dialog>, drag the handle down to dismiss. */
function Sheet({ open }) {
  const d = useRef();
  useEffect(() => {
    const el = d.current; if (!el) return;
    if (open && !el.open) { el.showModal(); }
    if (!open && el.open) { el.classList.add("closing"); setTimeout(() => { el.classList.remove("closing"); el.close(); el.style.translate = ""; }, 180); }
  }, [open]);
  useEffect(() => {
    const el = d.current;
    let y0 = null, dy = 0;
    const down = (e) => { if (!e.target.closest(".sheet-grab, .tivi-head")) return; if (e.target.closest("button")) return; y0 = e.clientY; dy = 0; el.setPointerCapture(e.pointerId); el.style.transition = "none"; };
    const move = (e) => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); el.style.translate = `0 ${dy}px`; };
    const up = () => { if (y0 === null) return; y0 = null; el.style.transition = ""; if (dy > 110) setUi({ sheet: false }); else el.style.translate = ""; };
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    el.addEventListener("cancel", (e) => { e.preventDefault(); if (tiviState().busy) stop(); else setUi({ sheet: false }); });
    return () => { el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
  }, []);
  return html`<dialog ref=${d} class="sheet glass" aria-label="TIVI" onClick=${(e) => e.target === d.current && setUi({ sheet: false })}>
    <${TiviPanel} asSheet onClose=${() => setUi({ sheet: false })} />
  </dialog>`;
}

/* ─── Keyboard: ⌘K palette, ⌘. TIVI, ⌘\ sidebar, ⌘Z undo TIVI, N new, 1–6 views, Esc stop ─── */
function useShortcuts() {
  useEffect(() => {
    const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
    const onKey = async (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const ui = getState().ui;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setUi({ palette: !ui.palette }); return; }
      if (mod && e.key === ".") { e.preventDefault(); innerWidth < 900 ? setUi({ sheet: !ui.sheet }) : setUi({ rail: ui.rail === true ? "min" : true }); return; }
      if (mod && e.key.toLowerCase() === "j") { e.preventDefault(); openTivi(); return; }
      if (mod && e.key === "\\") { e.preventDefault(); setUi({ side: !ui.side }); return; }
      if (e.key === "Escape" && tiviState().busy && !ui.palette && !ui.quickAdd && !ui.inspector) { stop(); return; }
      if (typing(e.target) || ui.palette || ui.quickAdd || ui.inspector) return;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) { if (await undoLast()) e.preventDefault(); return; }
      if (mod || e.altKey) return;
      if (e.key === "n" || e.key === "N") { e.preventDefault(); setUi({ quickAdd: { mode: "item" } }); }
      else if (/^[1-6]$/.test(e.key)) navigate(NAV[Number(e.key) - 1].path);
      else if (e.key === "/") { e.preventDefault(); setUi({ palette: true }); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
}
