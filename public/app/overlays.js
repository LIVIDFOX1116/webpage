/* ════════════════════════════════════════
   OVERLAYS — ⌘K palette, quick add, item inspector.
   The palette opens with no animation (keyboard-triggered, --dur-0).
════════════════════════════════════════ */
import { html } from "./html.js";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useStore, setUi, getState, allItems, findItem, addWork, addTask, addProject, addNote, updateItem, toggleItem, deleteItem } from "./store.js";
import { navigate } from "./router.js";
import { Icon, Check, MOD, toast, announce } from "./ui.js";
import { parseQuick, relDay, today } from "./dates.js";
import { send } from "./tivi/tivi.js";
import { setLook, look } from "./theme.js";

/* ─── ⌘K ─── */
const SYN = {
  add: ["new", "create", "make"], new: ["add", "create"], task: ["item", "todo", "work"], todo: ["task", "item"],
  theme: ["dark", "light", "appearance", "colour", "color"], dark: ["theme"], light: ["theme"],
  ai: ["tivi", "assistant"], tivi: ["ai", "assistant", "chat"], calendar: ["month", "week", "schedule"],
  settings: ["preferences", "options", "config"], plan: ["schedule", "organise", "organize"],
};
function score(q, text) {
  q = q.toLowerCase(); text = text.toLowerCase();
  if (!q) return 1;
  if (text.startsWith(q)) return 100 - text.length / 100;
  const wi = text.indexOf(" " + q); if (wi !== -1) return 80 - wi / 100;
  if (text.includes(q)) return 60;
  let i = 0, gaps = 0;
  for (const ch of text) { if (ch === q[i]) i++; else if (i) gaps++; if (i === q.length) return 30 - gaps / 10; }
  return 0;
}
function bestScore(q, text) {
  let s = score(q, text);
  const words = q.toLowerCase().split(/\s+/);
  for (const w of words) for (const alt of SYN[w] || []) s = Math.max(s, score(q.toLowerCase().replace(w, alt), text) * 0.9);
  return s;
}
function commands() {
  const go = (p) => () => navigate(p);
  const L = look();
  return [
    { id: "go-today", label: "Go to Today", icon: "today", kbd: "1", run: go("/today") },
    { id: "go-upcoming", label: "Go to Upcoming", icon: "upcoming", kbd: "2", run: go("/upcoming") },
    { id: "go-cal", label: "Go to Calendar", icon: "calendar", kbd: "3", run: go("/calendar") },
    { id: "go-proj", label: "Go to Projects", icon: "projects", kbd: "4", run: go("/projects") },
    { id: "go-notes", label: "Go to Notes", icon: "notes", kbd: "5", run: go("/notes") },
    { id: "go-act", label: "Go to Activity", icon: "activity", kbd: "6", run: go("/activity") },
    { id: "go-set", label: "Open Settings", icon: "settings", run: go("/settings") },
    { id: "new-item", label: "New item…", icon: "plus", kbd: "N", run: () => setUi({ quickAdd: { mode: "item" } }) },
    { id: "new-proj", label: "New project…", icon: "projects", run: () => setUi({ quickAdd: { mode: "project" } }) },
    { id: "new-note", label: "New note…", icon: "notes", run: () => setUi({ quickAdd: { mode: "note" } }) },
    { id: "tivi", label: "Ask TIVI…", icon: "tivi", kbd: `${MOD} J`, run: openTivi },
    { id: "tivi-day", label: "Plan my day with TIVI", icon: "sunrise", run: () => { openTivi(); send("Plan my day"); } },
    { id: "tivi-shut", label: "Shut down for the day", icon: "moon", run: () => { openTivi(); send("Shut down: review what I finished today and move what's left to sensible days."); } },
    { id: "theme", label: `Switch to ${document.documentElement.dataset.theme === "dark" ? "light" : "dark"} theme`, icon: document.documentElement.dataset.theme === "dark" ? "today" : "moon", run: () => setLook({ mode: document.documentElement.dataset.theme === "dark" ? "light" : "dark" }) },
    { id: "rail", label: "Toggle TIVI panel", icon: "rail", kbd: `${MOD} .`, run: () => setUi((u) => ({ rail: u.rail === true ? "min" : true })) },
    { id: "side", label: "Toggle sidebar", icon: "sidebar", kbd: `${MOD} \\`, run: () => setUi((u) => ({ side: !u.side })) },
    { id: "aurora", label: `${L.aurora ? "Turn off" : "Turn on"} the aurora`, icon: "tivi", run: () => setLook({ aurora: !L.aurora }) },
  ];
}
export function openTivi() {
  if (innerWidth < 900) setUi({ sheet: true }); else setUi({ rail: true });
  setTimeout(() => window.dispatchEvent(new Event("tivi:focus")), 60);
}

export function Palette() {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef();
  const s = getState();
  useEffect(() => { input.current.focus(); }, []);
  const results = useMemo(() => {
    const cmds = commands().map((c) => ({ ...c, group: "Commands" }));
    const items = allItems(s).filter((i) => !i.done).map((i) => ({ id: i.key, label: i.title, sub: [i.projectName, i.due && relDay(i.due)].filter(Boolean).join(", "), icon: i.kind === "work" ? "check" : "projects", group: "Items", run: () => setUi({ inspector: i.key }) }));
    const projects = s.projects.map((p) => ({ id: p.id, label: p.name, icon: "projects", group: "Projects", run: () => navigate(`/projects/${p.id}`) }));
    const notes = s.notes.slice(0, 200).map((n) => ({ id: n.id, label: n.text.slice(0, 80), icon: "notes", group: "Notes", run: () => navigate("/notes") }));
    const all = [...cmds, ...projects, ...items, ...notes];
    if (!q.trim()) return [...cmds.slice(0, 11), ...projects.slice(0, 3)];
    const scored = all.map((r) => ({ r, s: bestScore(q.trim(), r.label) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 12).map((x) => x.r);
    scored.push({ id: "ask", label: `Ask TIVI: “${q.trim()}”`, icon: "tivi", group: "TIVI", run: () => { openTivi(); send(q.trim()); } });
    return scored;
  }, [q]);
  useEffect(() => setSel(0), [q]);
  const close = () => setUi({ palette: false });
  const run = (r) => { close(); setTimeout(r.run, 0); };
  const onKey = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((i) => Math.min(results.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); results[sel] && run(results[sel]); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  };
  useEffect(() => { document.querySelector(`.pal-item[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" }); }, [sel]);
  let lastGroup = null;
  return html`<div class="scrim pal-scrim" onPointerDown=${(e) => e.target === e.currentTarget && close()}>
    <div class="palette glass" role="dialog" aria-modal="true" aria-label="Command menu">
      <div class="pal-in"><${Icon} name="search" />
        <input ref=${input} value=${q} onInput=${(e) => setQ(e.target.value)} onKeyDown=${onKey} placeholder="Search or type a command…" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant=${`pal-${sel}`} />
        <kbd>esc</kbd>
      </div>
      <ul id="pal-list" class="pal-list" role="listbox">
        ${results.map((r, i) => {
          const head = r.group !== lastGroup ? (lastGroup = r.group) : null;
          return html`${head && html`<li class="pal-group" role="presentation">${head}</li>`}
            <li id=${`pal-${i}`} data-i=${i} role="option" aria-selected=${i === sel} class=${`pal-item ${i === sel ? "on" : ""} ${r.group === "TIVI" ? "is-tivi" : ""}`} onPointerMove=${() => setSel(i)} onClick=${() => run(r)}>
              <${Icon} name=${r.icon} size=${16} /><span class="pal-label">${r.label}</span>${r.sub && html`<span class="pal-sub">${r.sub}</span>`}${r.kbd && html`<kbd>${r.kbd}</kbd>`}
            </li>`;
        })}
      </ul>
    </div>
  </div>`;
}

/* ─── Quick add (item / project / note), with natural-language parsing ─── */
export function QuickAdd({ mode: initial = "item", preset = {} }) {
  const projects = useStore((s) => s.projects);
  const [mode, setMode] = useState(initial);
  const [text, setText] = useState(preset.text || "");
  const input = useRef();
  useEffect(() => { input.current.focus(); }, [mode]);
  const parsed = mode === "item" ? parseQuick(text, projects) : null;
  const due = parsed?.due || preset.due || null;
  const close = () => setUi({ quickAdd: null });
  const submit = async (e) => {
    e.preventDefault();
    const v = text.trim(); if (!v) return;
    if (mode === "item") {
      const title = parsed.title || v;
      if (parsed.project) {
        const ph = parsed.project.phases?.[0];
        addTask(parsed.project.id, ph?.id, { title, due, priority: parsed.priority || "med" });
        toast(`Added to ${parsed.project.name}`, { tone: "ok", ms: 3000 });
      } else {
        const w = await addWork({ title, deadline: due, priority: parsed.priority || "med" });
        if (w) toast(`Added “${title}”${due ? `, due ${relDay(due)}` : ""}`, { tone: "ok", ms: 3000 });
      }
    } else if (mode === "project") {
      const p = await addProject({ name: v });
      if (p) navigate(`/projects/${p.id}`);
    } else {
      const n = await addNote(v); if (n) toast("Note saved", { tone: "ok", ms: 2500 });
    }
    close();
  };
  return html`<div class="scrim" onPointerDown=${(e) => e.target === e.currentTarget && close()} onKeyDown=${(e) => e.key === "Escape" && close()}>
    <form class="quick glass" role="dialog" aria-modal="true" aria-label="Quick add" onSubmit=${submit}>
      <div class="seg" role="tablist" aria-label="What to add">
        ${[["item", "Item"], ["project", "Project"], ["note", "Note"]].map(([k, l]) => html`<button type="button" role="tab" aria-selected=${mode === k} class=${mode === k ? "on" : ""} onClick=${() => setMode(k)}>${l}</button>`)}
      </div>
      ${mode === "note"
        ? html`<textarea ref=${input} rows="4" value=${text} onInput=${(e) => setText(e.target.value)} placeholder="Write it down…" onKeyDown=${(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e); }}></textarea>`
        : html`<input ref=${input} value=${text} onInput=${(e) => setText(e.target.value)} placeholder=${mode === "item" ? "Essay draft fri !high #Project" : "Project name"} aria-label=${mode === "item" ? "New item" : "Project name"} required />`}
      ${mode === "item" && html`<div class="quick-parse" aria-live="off">
        <span class=${`qp ${due ? "on" : ""}`}><${Icon} name="calendar" size=${13} />${due ? relDay(due) : "No date"}</span>
        <span class=${`qp ${parsed.priority === "high" ? "on hi" : ""}`}><${Icon} name="flag" size=${13} />${parsed.priority === "high" ? "High" : parsed.priority === "low" ? "Low" : "Normal"}</span>
        <span class=${`qp ${parsed.project ? "on" : ""}`}><${Icon} name="projects" size=${13} />${parsed.project ? parsed.project.name : "Inbox"}</span>
        <span class="grow"></span><span class="qp-hint">try “tomorrow”, “fri”, “!”, “#project”</span>
      </div>`}
      <div class="quick-row"><span class="grow"></span><button type="button" class="btn ghost sm" onClick=${close}>Cancel</button><button class="btn sm accent">Add ${mode}</button></div>
    </form>
  </div>`;
}

/* ─── Inspector: edit one item in a side sheet ─── */
export function Inspector({ itemKey }) {
  const item = useStore((s) => findItem(itemKey, s));
  const [title, setTitle] = useState(item?.title || "");
  const [notes, setNotes] = useState(item?.notes || "");
  const ref = useRef();
  useEffect(() => { setTitle(item?.title || ""); setNotes(item?.notes || ""); }, [itemKey]);
  useEffect(() => { ref.current?.querySelector("input,textarea")?.focus(); }, [itemKey]);
  if (!item) return null;
  const close = () => setUi({ inspector: null });
  const commitTitle = () => { const v = title.trim(); if (v && v !== item.title) updateItem(item, { title: v }); else setTitle(item.title); };
  const commitNotes = () => { if (notes !== (item.notes || "")) updateItem(item, { notes }); };
  return html`<div class="scrim insp-scrim" onPointerDown=${(e) => e.target === e.currentTarget && close()} onKeyDown=${(e) => e.key === "Escape" && close()}>
    <aside class="inspector" ref=${ref} role="dialog" aria-modal="true" aria-label=${`Edit ${item.title}`}>
      <header class="insp-head">
        <${Check} checked=${item.done} label=${item.done ? "Mark not done" : "Mark done"} onChange=${() => toggleItem(item)} />
        <span class="insp-kind">${item.kind === "task" ? html`<a href=${`/projects/${item.projectId}`} onClick=${close}>${item.projectName} / ${item.phaseTitle}</a>` : "Inbox"}</span>
        <span class="grow"></span>
        <button class="icon-btn" aria-label="Close" onClick=${close}><${Icon} name="x" /></button>
      </header>
      <input class="insp-title" value=${title} onInput=${(e) => setTitle(e.target.value)} onBlur=${commitTitle} onKeyDown=${(e) => e.key === "Enter" && e.target.blur()} aria-label="Title" />
      <div class="insp-fields">
        <label class="field"><span>Due</span><input type="date" value=${item.due || ""} onChange=${(e) => updateItem(item, { due: e.target.value || null })} /></label>
        <label class="field"><span>Priority</span>
          <select value=${item.priority || "med"} onChange=${(e) => updateItem(item, { priority: e.target.value })}>
            <option value="low">Low</option><option value="med">Normal</option><option value="high">High</option>
          </select>
        </label>
      </div>
      <div class="insp-quick">
        ${[["Today", today()], ["Tomorrow", null], ["No date", ""]].map(([l, v]) => html`<button class="chip-btn" onClick=${() => updateItem(item, { due: v === null ? addDay() : v || null })}>${l}</button>`)}
      </div>
      <label class="field grow-field"><span>Notes</span><textarea rows="6" value=${notes} onInput=${(e) => setNotes(e.target.value)} onBlur=${commitNotes} placeholder="Details, links, anything…"></textarea></label>
      <footer class="insp-foot">
        <button class="btn ghost sm" onClick=${() => { close(); openTivi(); send(`Help me with "${item.title}"${item.due ? ` (due ${item.due})` : ""}: break it down or find a good time for it.`); }}><${Icon} name="tivi" size=${15} /> Ask TIVI about this</button>
        <span class="grow"></span>
        <button class="btn ghost sm danger-txt" onClick=${() => { close(); deleteItem(item); }}><${Icon} name="trash" size=${15} /> Delete</button>
      </footer>
    </aside>
  </div>`;
}
const addDay = () => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
