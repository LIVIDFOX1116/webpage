/* NOTES — capture first, then a quiet list. */
import { html } from "../html.js";
import { useState } from "preact/hooks";
import { useStore, addNote, deleteNote } from "../store.js";
import { Icon } from "../ui.js";
import { relDay, ds, hhmm } from "../dates.js";
import { Empty } from "../components.js";
import { useOpen, GhostActions } from "../tivi/ghosts.js";

export function NotesView() {
  const notes = useStore((s) => s.notes);
  const open = useOpen();
  const ghosts = open.filter(({ p }) => p.type === "create_note");
  const [v, setV] = useState("");
  const [q, setQ] = useState("");
  const shown = q.trim() ? notes.filter((n) => n.text.toLowerCase().includes(q.trim().toLowerCase())) : notes;
  const save = async (e) => { e && e.preventDefault(); if (!v.trim()) return; if (await addNote(v)) setV(""); };
  return html`<div class="notes">
    <header class="page-head"><div><h1>Notes</h1><p class="lede">Thoughts you don't want to lose. TIVI reads these too.</p></div></header>
    <form class="capture" onSubmit=${save}>
      <textarea rows="3" value=${v} onInput=${(e) => setV(e.target.value)} placeholder="Write something down…" aria-label="New note" required
        onKeyDown=${(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save(e); }}></textarea>
      <div class="capture-row"><span class="hint">${v ? "⌘/Ctrl + Enter to save" : ""}</span><span class="grow"></span><button class="btn sm accent">Save note</button></div>
    </form>
    ${notes.length > 6 && html`<label class="search-in"><${Icon} name="search" size=${15} /><input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Filter notes" aria-label="Filter notes" /></label>`}
    <div class="note-list">
      ${ghosts.map(({ turn, p }) => html`<article key=${p.pid} class=${`note ghost-card ${p.isNew ? "condense" : ""}`} data-pid=${p.pid}><span class="g-tag">TIVI · New note</span><p>${p.fields?.text}</p><footer><span class="grow"></span><${GhostActions} turn=${turn} p=${p} /></footer></article>`)}
      ${shown.map((n) => html`<article key=${n.id} class="note">
        <p>${n.text}</p>
        <footer><span class="mono muted">${relDay(ds(new Date(n.at)))} · ${hhmm(n.at)}</span><span class="grow"></span>
          <button class="icon-btn sm" aria-label="Delete note" onClick=${() => deleteNote(n.id)}><${Icon} name="trash" size=${14} /></button></footer>
      </article>`)}
    </div>
    ${notes.length === 0 && ghosts.length === 0 && html`<${Empty} icon="notes" title="No notes yet">Write one above. TIVI reads your notes when it plans, so ideas don't get lost.<//>`}
  </div>`;
}
