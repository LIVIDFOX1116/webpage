/* PROJECTS — a calm grid, and the project page (phases, tasks, references).
   The card's title morphs into the page header through a view transition. */
import { html } from "../html.js";
import { useState, useRef, useEffect } from "preact/hooks";
import { useStore, setUi, addProject, updateProject, deleteProject, editPhases, addTask, moveTask, findItem, newId, allItems } from "../store.js";
import { navigate } from "../router.js";
import { Icon, confirmDialog, toast, announce, nudge as bump } from "../ui.js";
import { relDay, today, parseQuick } from "../dates.js";
import { ItemRow, Empty, Ring, Bar, projectStats } from "../components.js";
import { useOpen, ghostFor, projectGhosts, newProjects, GhostRow, GhostActions } from "../tivi/ghosts.js";
import { send } from "../tivi/tivi.js";
import { openTivi } from "../overlays.js";

export function ProjectsView() {
  const projects = useStore((s) => s.projects);
  const open = useOpen();
  const ghosts = newProjects(open);
  const sorted = [...projects].sort((a, b) => (b.pinned - a.pinned) || (a.deadline || "9999").localeCompare(b.deadline || "9999"));
  return html`<div class="projects">
    <header class="page-head"><div><h1>Projects</h1><p class="lede">${projects.length ? `${projects.length} ${projects.length === 1 ? "project" : "projects"}` : "Bigger things, broken into phases."}</p></div>
      <button class="btn accent" onClick=${() => setUi({ quickAdd: { mode: "project" } })}><${Icon} name="plus" size=${16} /> New project</button>
    </header>
    <div class="pgrid">
      ${sorted.map((p) => html`<${ProjectCard} key=${p.id} p=${p} />`)}
      ${ghosts.map(({ turn, p }) => html`<div key=${p.pid} class=${`pcard ghost-card ${p.isNew ? "condense" : ""}`} data-pid=${p.pid}>
        <span class="g-tag">New project</span>
        <h3 class="pcard-t">${p.ghostCard?.title || p.fields?.name}</h3>
        ${p.ghostCard?.notes && html`<p class="pcard-d">${p.ghostCard.notes}</p>`}
        <div class="pcard-foot">${p.ghostCard?.deadline && html`<span class="mono">${relDay(p.ghostCard.deadline)}</span>`}<span class="grow"></span><${GhostActions} turn=${turn} p=${p} /></div>
      </div>`)}
      ${projects.length === 0 && ghosts.length === 0 && html`<${Empty} icon="projects" title="No projects yet">Create one, or ask TIVI to break a goal into phases.<//>`}
    </div>
  </div>`;
}

function ProjectCard({ p }) {
  const st = projectStats(p);
  const next = (p.phases || []).flatMap((ph) => ph.tasks || []).filter((t) => !t.done).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"))[0];
  const late = p.deadline && p.deadline < today() && st.pct < 1;
  return html`<a class="pcard" href=${`/projects/${p.id}`}>
    <div class="pcard-top">
      <h3 class="pcard-t" style=${`view-transition-name: proj-${cssId(p.id)}`}>${p.name}</h3>
      ${p.pinned && html`<span class="pin" title="Pinned"><${Icon} name="pin" size=${14} /></span>`}
    </div>
    ${p.description && html`<p class="pcard-d">${p.description}</p>`}
    <div class="pcard-phases" aria-hidden="true">${(p.phases || []).map((ph) => { const s = projectStats({ phases: [ph] }); return html`<i style=${`--fill:${Math.round(s.pct * 100)}`} title=${ph.title}></i>`; })}</div>
    <div class="pcard-foot">
      <span class="mono">${st.done}/${st.total}</span>
      ${next && html`<span class="pcard-next">Next: ${next.title}</span>`}
      <span class="grow"></span>
      ${p.deadline && html`<span class=${`mono ${late ? "late" : ""}`}>${relDay(p.deadline)}</span>`}
      <${Ring} value=${st.pct} size=${28} />
    </div>
  </a>`;
}
const cssId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, "");

export function ProjectView({ r }) {
  const p = useStore((s) => s.projects.find((x) => x.id === r.id));
  const items = useStore((s) => allItems(s).filter((i) => i.projectId === r.id));
  const open = useOpen();
  const [layout, setLayout] = useState(innerWidth < 900 ? "list" : "board");
  if (!p) return html`<${Empty} icon="projects" title="That project isn't here">It may have been deleted. <a href="/projects">Back to projects</a><//>`;
  const st = projectStats(p);
  const ghosts = projectGhosts(open, p.id);
  const phaseGhosts = (ph, idx) => ghosts.filter(({ p: g }) => g.type === "create_task" && (g.phaseId === ph.id || (!g.phaseId && ((g.phaseTitle || "").toLowerCase() === ph.title.toLowerCase() || (!g.phaseTitle && idx === 0)))));
  const orphanGhosts = ghosts.filter(({ p: g }) => g.type === "create_task" && !(p.phases || []).some((ph, idx) => phaseGhosts(ph, idx).some((x) => x.p.pid === g.pid)));
  const phaseAdds = ghosts.filter(({ p: g }) => g.type === "add_phase");
  const refGhosts = ghosts.filter(({ p: g }) => g.type === "add_reference");

  return html`<div class="project">
    <header class="proj-head">
      <div class="proj-title-row">
        <${EditableTitle} value=${p.name} onSave=${(v) => updateProject(p.id, { name: v })} style=${`view-transition-name: proj-${cssId(p.id)}`} />
        <${Ring} value=${st.pct} size=${44} />
      </div>
      <${EditableText} value=${p.description} placeholder="Add a description…" onSave=${(v) => updateProject(p.id, { description: v })} />
      <div class="proj-meta">
        <label class="field inline"><span>Deadline</span><input type="date" value=${p.deadline || ""} onChange=${(e) => updateProject(p.id, { deadline: e.target.value || null })} /></label>
        <span class="mono muted">${st.done} of ${st.total} done</span>
        <span class="grow"></span>
        <div class="seg" role="tablist" aria-label="Layout"><button role="tab" aria-selected=${layout === "board"} class=${layout === "board" ? "on" : ""} onClick=${() => setLayout("board")}>Board</button><button role="tab" aria-selected=${layout === "list"} class=${layout === "list" ? "on" : ""} onClick=${() => setLayout("list")}>List</button></div>
        <button class="btn sm tivi-btn" onClick=${() => { openTivi(); send(`Break down the project "${p.name}" into phases and tasks with sensible due dates${p.deadline ? ` before ${p.deadline}` : ""}.`); }}><${Icon} name="tivi" size=${15} /> Break down with TIVI</button>
        <span class="proj-acts">
        <button class=${`icon-btn ${p.pinned ? "on" : ""}`} aria-pressed=${!!p.pinned} aria-label=${p.pinned ? "Unpin project" : "Pin project"} onClick=${() => updateProject(p.id, { pinned: !p.pinned })}><${Icon} name="pin" /></button>
        <button class="icon-btn" aria-label="Delete project" onClick=${async () => { if (await confirmDialog({ title: `Delete “${p.name}”?`, body: "Its phases, tasks and references go with it. You'll have a few seconds to undo." })) { navigate("/projects"); deleteProject(p.id); } }}><${Icon} name="trash" /></button>
        </span>
      </div>
    </header>

    <div class=${`phases ${layout}`}>
      ${(p.phases || []).map((ph, idx) => html`<${Phase} key=${ph.id} p=${p} ph=${ph} idx=${idx} items=${items} open=${open} ghosts=${phaseGhosts(ph, idx)} />`)}
      ${orphanGhosts.length > 0 && html`<section class="phase ghost-phase"><header class="phase-h"><span class="g-tag">New phase</span></header>${orphanGhosts.map(({ turn, p: g }) => html`<${GhostRow} key=${g.pid} turn=${turn} p=${g} />`)}</section>`}
      ${phaseAdds.map(({ turn, p: g }) => html`<section key=${g.pid} class=${`phase ghost-phase ${g.isNew ? "condense" : ""}`} data-pid=${g.pid}><header class="phase-h"><span class="g-tag">New phase</span><h3>${g.fields?.title}</h3><span class="grow"></span><${GhostActions} turn=${turn} p=${g} compact /></header></section>`)}
      <${AddPhase} p=${p} />
    </div>

    <${References} p=${p} ghosts=${refGhosts} />
  </div>`;
}

function Phase({ p, ph, idx, items, open, ghosts }) {
  const st = projectStats({ phases: [ph] });
  const tasks = items.filter((i) => i.phaseId === ph.id).sort((a, b) => (a.done - b.done));
  const [v, setV] = useState("");
  const add = (e) => {
    e.preventDefault(); if (!v.trim()) return;
    const q = parseQuick(v, []);
    addTask(p.id, ph.id, { title: q.title || v.trim(), due: q.due, priority: q.priority || "med" });
    setV("");
  };
  const rename = (title) => editPhases(p.id, (phases) => { const x = phases.find((y) => y.id === ph.id); if (x) x.title = title; });
  const remove = async () => {
    if (ph.tasks?.length && !(await confirmDialog({ title: `Delete phase “${ph.title}”?`, body: `Its ${ph.tasks.length} ${ph.tasks.length === 1 ? "task goes" : "tasks go"} with it.` }))) return;
    editPhases(p.id, (phases) => phases.splice(phases.findIndex((y) => y.id === ph.id), 1));
  };
  const move = (dir) => editPhases(p.id, (phases) => { const i = phases.findIndex((y) => y.id === ph.id); const j = i + dir; if (j < 0 || j >= phases.length) return; [phases[i], phases[j]] = [phases[j], phases[i]]; phases.forEach((x, k) => (x.order = k)); });

  /* ─── Reordering tasks: Alt+Arrow keys, or drag and drop ─── */
  // The id of the stored task that follows `id` in this phase, skipping the one being moved.
  const after = (id, movingId) => { const raw = (ph.tasks || []).filter((t) => t.id !== movingId); const k = raw.findIndex((t) => t.id === id); return k < 0 ? null : raw[k + 1]?.id ?? null; };
  const rowEl = (key) => document.querySelector(`.row[data-key="${key}"]`);
  const refocus = (key) => setTimeout(() => document.querySelector(`.row[data-key="${key}"] .row-title`)?.focus(), 40);
  const nudge = (i) => (dir) => {
    const item = tasks[i];
    if (dir === "up" || dir === "down") {
      const nb = tasks[i + (dir === "up" ? -1 : 1)];
      // Done tasks always sit below open ones, so a task only moves within its own group.
      if (!nb || nb.done !== item.done) { announce(`${item.title} is already ${dir === "up" ? "first" : "last"}.`); bump(rowEl(item.key), dir); return; }
      moveTask(p.id, item.id, ph.id, dir === "up" ? nb.id : after(nb.id, item.id));
      announce(`Moved ${dir}: ${item.title}, ${dir === "up" ? i : i + 2} of ${tasks.length}.`);
    } else {
      const phases = p.phases || [];
      const to = phases[idx + (dir === "left" ? -1 : 1)];
      if (!to) { announce(`${item.title} is already in the ${dir === "left" ? "first" : "last"} phase.`); bump(rowEl(item.key), dir); return; }
      moveTask(p.id, item.id, to.id, null);
      announce(`Moved ${item.title} to ${to.title}.`);
    }
    refocus(item.key);
  };
  const [hint, setHint] = useState(null); // { key, pos: "before" | "after" } | "end" | null
  const dnd = {
    onDragOver: (e) => {
      if (!e.dataTransfer.types.includes("text/x-item")) return;
      e.preventDefault(); e.dataTransfer.dropEffect = "move";
      const row = e.target.closest?.(".row[data-key]");
      if (row && e.currentTarget.contains(row)) {
        const r = row.getBoundingClientRect();
        const pos = e.clientY < r.top + r.height / 2 ? "before" : "after";
        if (hint?.key !== row.dataset.key || hint?.pos !== pos) setHint({ key: row.dataset.key, pos });
      } else if (hint !== "end") setHint("end");
    },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHint(null); },
    onDrop: (e) => {
      e.preventDefault(); e.stopPropagation();
      const h = hint; setHint(null);
      const it = findItem(e.dataTransfer.getData("text/x-item"));
      if (!it) return;
      if (it.kind !== "task" || it.projectId !== p.id) { toast("Only this project's tasks can be dropped into its phases.", { tone: "warn" }); return; }
      let before = null;
      if (h && h !== "end") { const id = h.key.slice(2); before = h.pos === "before" ? id : after(id, it.id); }
      moveTask(p.id, it.id, ph.id, before);
      announce(`Moved ${it.title} to ${ph.title}.`);
    },
  };
  return html`<section class="phase" aria-label=${`Phase: ${ph.title}`}>
    <header class="phase-h">
      <span class="phase-n mono">${String(idx + 1).padStart(2, "0")}</span>
      <${EditableTitle} small value=${ph.title} onSave=${rename} />
      <span class="grow"></span>
      <span class="mono muted">${st.done}/${st.total}</span>
      <details class="menu"><summary class="icon-btn sm" aria-label=${`Phase options for ${ph.title}`}><${Icon} name="more" size=${16} /></summary>
        <div class="menu-pop"><button onClick=${() => move(-1)}>Move earlier</button><button onClick=${() => move(1)}>Move later</button><button class="danger-txt" onClick=${remove}>Delete phase</button></div>
      </details>
    </header>
    <${Bar} value=${st.pct} label=${`${ph.title} progress`} />
    <div class=${`phase-tasks ${hint === "end" ? "drop-end" : ""}`} ...${dnd}>
      ${tasks.map((i, n) => html`<${ItemRow} key=${i.key} item=${i} showProject=${false} ghost=${ghostFor(open, "task", i.id)}
          draggable onMove=${nudge(n)} dropHint=${hint && hint !== "end" && hint.key === i.key ? hint.pos : null} />`)}
      ${tasks.length === 0 && html`<p class="hint phase-empty">Drop tasks here</p>`}
      ${ghosts.map(({ turn, p: g }) => html`<${GhostRow} key=${g.pid} turn=${turn} p=${g} />`)}
    </div>
    <form class="inline-add sm" onSubmit=${add}><${Icon} name="plus" size=${15} /><input value=${v} onInput=${(e) => setV(e.target.value)} placeholder="Add task…" aria-label=${`Add a task to ${ph.title}`} /></form>
  </section>`;
}

function AddPhase({ p }) {
  const [v, setV] = useState("");
  return html`<form class="phase add-phase" onSubmit=${(e) => { e.preventDefault(); if (!v.trim()) return; editPhases(p.id, (phases) => phases.push({ id: newId(), title: v.trim(), order: phases.length, tasks: [] })); setV(""); }}>
    <input value=${v} onInput=${(e) => setV(e.target.value)} placeholder="+ New phase" aria-label="New phase name" />
  </form>`;
}

const REF_ICON = { youtube: "play", github: "code", doc: "doc", link: "link" };
function refType(url) {
  if (/youtu\.?be/.test(url)) return "youtube";
  if (/github\.com/.test(url)) return "github";
  if (/docs\.google|notion\.so|\.pdf$|dropbox|drive\.google/.test(url)) return "doc";
  return "link";
}
function References({ p, ghosts }) {
  const [url, setUrl] = useState(""); const [label, setLabel] = useState("");
  const refs = p.references || [];
  const add = (e) => {
    e.preventDefault();
    let u = url.trim(); if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    try { new URL(u); } catch { toast("That doesn't look like a link.", { tone: "warn" }); return; }
    const type = refType(u);
    const ytId = type === "youtube" ? (u.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/) || [])[1] || null : null;
    updateProject(p.id, { references: [...refs, { id: newId(), url: u, label: label.trim() || new URL(u).hostname.replace("www.", ""), type, ytId, addedAt: Date.now() }] });
    setUrl(""); setLabel("");
  };
  return html`<section class="refs" aria-label="References">
    <div class="sec-head"><h2>References</h2><span class="count mono">${refs.length}</span></div>
    <form class="ref-add" onSubmit=${add}>
      <label class="field"><span>Link</span><input value=${url} onInput=${(e) => setUrl(e.target.value)} placeholder="youtube.com/watch?v=…" required inputmode="url" autocomplete="url" /></label>
      <label class="field"><span>Label (optional)</span><input value=${label} onInput=${(e) => setLabel(e.target.value)} placeholder="Lecture 4 notes" /></label>
      <button class="btn sm">Add link</button>
    </form>
    <ul class="ref-list">
      ${refs.map((r) => { let host = r.url; try { host = new URL(r.url).hostname.replace("www.", ""); } catch {} return html`<li class="ref">
        <span class="ref-ic"><${Icon} name=${REF_ICON[r.type] || "link"} size=${16} /></span>
        <a href=${r.url} target="_blank" rel="noopener noreferrer" class="ref-t">${r.label || host}<span class="ref-host mono">${host}</span></a>
        <button class="icon-btn sm" aria-label=${`Remove ${r.label || host}`} onClick=${() => updateProject(p.id, { references: refs.filter((x) => x.id !== r.id) })}><${Icon} name="x" size=${14} /></button>
      </li>`; })}
      ${ghosts.map(({ turn, p: g }) => html`<li key=${g.pid} class=${`ref ghost-ref ${g.isNew ? "condense" : ""}`} data-pid=${g.pid}><span class="ref-ic"><${Icon} name="link" size=${16} /></span><span class="ref-t">${g.fields?.label || g.fields?.url}<span class="ref-host mono">${g.fields?.url}</span></span><${GhostActions} turn=${turn} p=${g} compact /></li>`)}
    </ul>
  </section>`;
}

export function EditableTitle({ value, onSave, small, style }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { const t = v.trim(); if (t && t !== value) onSave(t); else setV(value); };
  const Tag = small ? "h3" : "h1";
  return html`<${Tag} class=${small ? "edit-t sm" : "edit-t"} style=${style}><input value=${v} onInput=${(e) => setV(e.target.value)} onBlur=${commit} onKeyDown=${(e) => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") { setV(value); e.target.blur(); } }} aria-label="Name" size=${Math.max(4, v.length)} /><//>`;
}
function EditableText({ value, onSave, placeholder }) {
  const [v, setV] = useState(value || "");
  useEffect(() => setV(value || ""), [value]);
  return html`<textarea class="edit-d" rows="1" value=${v} placeholder=${placeholder} onInput=${(e) => { setV(e.target.value); e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }} onBlur=${() => v !== (value || "") && onSave(v)} aria-label="Description"></textarea>`;
}
