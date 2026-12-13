/* ════════════════════════════════════════
   TIVI PANEL — the glass rail (desktop) / bottom sheet (phone).
   Status line → thinking → plan → reply → proposals, per turn.
════════════════════════════════════════ */
import { html } from "../html.js";
import { useEffect, useRef, useState } from "preact/hooks";
import { useTivi, send, stop, keep, discard, restoreTurn, clearConversation, addFiles, removeFile, setDraft, openProposals, tiviState } from "./tivi.js";
import { stepGhost } from "./ghosts.js";
import { Icon, md, MOD, confirmDialog, shake, announce } from "../ui.js";
import { useStore, setUi } from "../store.js";
import { navigate } from "../router.js";
import { useFontsReady, shrinkWidth, textHeight, fontOf } from "../textfit.js";

const SUGGEST = [
  { t: "Plan my day", hint: "Today and this evening, with focus blocks" },
  { t: "What's slipping?", hint: "Overdue and at-risk items" },
  { t: "Plan my week", hint: "Spread the load across the days" },
  { t: "Break down my biggest project", hint: "Phases and tasks with dates" },
];
/* Your message, shrink-wrapped to its widest line (pretext). CSS can only make a
   wrapped bubble as wide as its container; this sizes it to the text it holds. */
function YouBubble({ t }) {
  const ref = useRef(null);
  const fonts = useFontsReady();
  const [w, setW] = useState(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !fonts || t.files?.length) return;
    const parent = el.parentElement;
    const fit = () => setW(shrinkWidth(t.message, fontOf(el), parent.clientWidth * 0.88 - 26));
    const ro = new ResizeObserver(fit);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [fonts, t.message]);
  return html`<div class="you" ref=${ref} style=${w ? `width:${w}px` : undefined}>${t.message}${t.files?.length ? html`<div class="you-files">${t.files.map((f) => html`<span class="file-chip">${f.preview ? html`<img src=${f.preview} alt="" />` : html`<${Icon} name="doc" size=${14} />`}${f.name}</span>`)}</div>` : null}</div>`;
}

export const MOOD_LABEL = { idle: "Ready", listening: "Listening", thinking: "Thinking", proposing: "Proposing", awaiting: "Waiting for your review", applied: "Applied", error: "Something went wrong" };

export function TiviPanel({ asSheet, onClose }) {
  const turns = useTivi((s) => s.turns);
  const mood = useTivi((s) => s.mood);
  const ai = useStore((s) => s.ai);
  const scroller = useRef();
  const stick = useRef(true);
  const onScroll = () => { const el = scroller.current; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };
  useEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight; });
  const linked = ai && ai.linked;

  return html`<section class="tivi" aria-label="TIVI assistant">
    ${asSheet && html`<div class="sheet-grab" aria-hidden="true"></div>`}
    <header class="tivi-head">
      <span class=${`tivi-mark m-${mood}`} aria-hidden="true"><i></i></span>
      <span class="tivi-name">TIVI</span>
      <span class="tivi-mood">${MOOD_LABEL[mood] || ""}</span>
      <span class="grow"></span>
      ${turns.length > 0 && html`<button class="icon-btn" aria-label="New conversation" onClick=${async () => { if (!openProposals().length || await confirmDialog({ title: "Start a new conversation?", body: "Proposals you haven't reviewed will be dropped.", ok: "Start over" })) clearConversation(); }}><${Icon} name="edit" /></button>`}
      <button class="icon-btn" aria-label=${asSheet ? "Close TIVI" : "Collapse TIVI"} data-kbd=${asSheet ? undefined : `${MOD} .`} onClick=${onClose}><${Icon} name=${asSheet ? "down" : "rail"} /></button>
    </header>
    <div class="tivi-scroll" ref=${scroller} onScroll=${onScroll}>
      ${!linked && html`<div class="tivi-setup">
        <p><strong>Connect a model to wake TIVI.</strong> LM Studio and Ollama run on this machine; Claude and OpenAI use your key.</p>
        <button class="btn sm" onClick=${() => { navigate("/settings/tivi"); onClose && asSheet && onClose(); }}>Open TIVI settings</button>
      </div>`}
      ${turns.length === 0 && html`<div class="tivi-empty">
        <p class="tivi-hello">I plan with you, out loud. Everything I suggest shows up on your timeline as a draft. You keep what you like. I can get dates wrong, so check the day before you keep.</p>
        <div class="suggest">${SUGGEST.map((s) => html`<button class="suggest-btn" onClick=${() => send(s.t)}><span>${s.t}</span><small>${s.hint}</small></button>`)}</div>
      </div>`}
      ${turns.map((t) => html`<${Turn} key=${t.id} t=${t} />`)}
    </div>
    <${BatchBar} />
    <${Composer} />
  </section>`;
}

function Turn({ t }) {
  const applied = t.proposals.some((p) => p.state === "applied");
  return html`<article class="turn" aria-busy=${t.live ? "true" : "false"}>
    <${YouBubble} t=${t} />
    <div class="answer">
      <${Status} t=${t} />
      ${t.thinking && html`<details class="thinking"><summary>${t.live && !t.say ? "thinking" : "how I thought about it"}</summary><div class="thinking-body">${t.thinking}</div></details>`}
      ${t.plan.length > 0 && html`<ol class="plan" aria-label="Plan">${t.plan.map((s) => html`<li class=${s.status}><span class="plan-ic" aria-hidden="true"></span><span>${s.text}</span><span class="sr-only">${s.status === "completed" ? "(done)" : s.status === "inProgress" ? "(in progress)" : s.status === "canceled" ? "(stopped)" : ""}</span></li>`)}</ol>`}
      ${t.say && (t.sayDone || !t.live
        ? html`<div class="say md" dangerouslySetInnerHTML=${{ __html: md(t.say.trim()) }}></div>`
        : html`<div class="say md streaming" aria-hidden="true"><span dangerouslySetInnerHTML=${{ __html: md(t.say) }}></span><span class="caret"></span></div>`)}
      ${t.proposals.map((p) => html`<${Card} key=${p.pid} t=${t} p=${p} />`)}
      ${t.live && t.status.phase !== "reading" && t.status.phase !== "thinking" && html`<div class="card-skel" aria-hidden="true"><i></i><i></i></div>`}
      ${t.dropped.map((d) => html`<p class="dropped"><${Icon} name="x" size=${13} /> ${d}</p>`)}
      ${t.memory && html`<p class="memo"><${Icon} name="brain" size=${13} /> Remembered: ${t.memory}</p>`}
      ${t.error && html`<div class="turn-err"><span>${t.error}</span><button class="btn sm ghost" onClick=${() => send(t.message)}>Try again</button></div>`}
      ${applied && !t.live && html`<button class="link-btn restore" onClick=${() => restoreTurn(t.id)}><${Icon} name="undo" size=${13} /> Restore everything before this turn</button>`}
    </div>
  </article>`;
}

/* Status line: one line, text swaps with a short cross-fade; shimmer while live. */
function Status({ t }) {
  const [shown, setShown] = useState(t.status.text);
  const [swap, setSwap] = useState(0);
  useEffect(() => { if (t.status.text !== shown) { setShown(t.status.text); setSwap((n) => n + 1); } }, [t.status.text]);
  return html`<div class=${`status ph-${t.status.phase} ${t.live ? "live" : ""}`}>
    <span class="status-dot" aria-hidden="true"></span>
    <span class="status-swap"><span key=${swap} class=${`status-text ${t.live ? "shimmer" : ""}`}>${shown}</span></span>
    ${t.live && html`<button class="link-btn" onClick=${stop}>Stop</button>`}
  </div>`;
}

const STATE_LABEL = { applied: "Kept", rejected: "Discarded", undone: "Undone", failed: "Couldn't apply" };
function Card({ t, p }) {
  const [choice, setChoice] = useState(null);
  const done = p.state !== "proposed";
  const tag = p.type === "ask_choice" ? "Question" : p.tier === 2 ? "Needs your OK" : p.type.startsWith("create") || p.type === "add_phase" || p.type === "add_reference" ? "New" : "Change";
  return html`<div class=${`card st-${p.state} ${p.isNew ? "condense" : ""} ${p.tier === 2 ? "t2" : ""}`} data-card=${p.pid}>
    <div class="card-top">
      <span class="card-tag">${tag}</span>
      ${done && html`<span class=${`card-state s-${p.state}`}>${p.state === "applied" ? html`<svg class="pop-check" viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>` : null}${STATE_LABEL[p.state] || p.state}</span>`}
    </div>
    <p class="card-label">${p.label}</p>
    ${p.diff?.length > 0 && html`<dl class="diff">${p.diff.map((d) => html`<div><dt>${d.label}</dt><dd><s>${fmt(d.from)}</s><${Icon} name="right" size=${12} /><b>${fmt(d.to)}</b></dd></div>`)}</dl>`}
    ${p.warnings?.map((w) => html`<p class="card-warn">${w}</p>`)}
    ${p.tier === 2 && p.tierReasons?.length > 0 && !done && html`<p class="card-why-ok">${p.tierReasons.join("; ")}</p>`}
    ${p.why && html`<details class="card-why"><summary>Why</summary><p>${p.why}</p></details>`}
    ${p.type === "ask_choice" && html`<div class="choices" role="radiogroup" aria-label="Options">${(p.choices || []).map((c, i) => html`<label class=${`choice ${choice === i ? "on" : ""}`}><input type="radio" name=${`c-${t.id}-${p.pid}`} disabled=${done} checked=${choice === i} onChange=${() => setChoice(i)} /><span>${c.label}</span></label>`)}</div>`}
    ${p.error && html`<p class="card-warn">${p.error}</p>`}
    ${!done && html`<div class="card-acts">
      <button class="btn sm tivi-keep" disabled=${p.busy || (p.type === "ask_choice" && choice === null)} onClick=${() => keep(t.id, [p.pid], { [p.pid]: choice })}><${Icon} name="check" size=${14} /> Keep</button>
      <button class="btn sm ghost" onClick=${() => discard(t.id, [p.pid])}>Discard</button>
      ${p.ghost && html`<button class="link-btn" onClick=${() => locate(p)}>Show on timeline</button>`}
    </div>`}
  </div>`;
}
// Dates read with their weekday ("Wed 16 Dec", "Wed 16 Dec 18:30") so a wrong day stands out.
const DOW3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (v) => {
  if (v === null || v === undefined || v === "") return "none";
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(String(v));
  if (!m) return String(v);
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return `${DOW3[d.getDay()]} ${d.getDate()} ${MON3[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ""}${m[4] ? ` ${m[4]}` : ""}`;
};
function locate(p) {
  if (!stepGhostTo(p.pid)) {
    navigate(p.ghost?.date ? "/calendar" : "/today");
    setTimeout(() => stepGhostTo(p.pid), 400);
  }
  if (innerWidth < 900) setUi({ sheet: false });
}
function stepGhostTo(pid) {
  const el = document.querySelector(`#main [data-pid="${pid}"]`);
  if (!el) return false;
  el.classList.add("is-focus");
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  setTimeout(() => el.classList.remove("is-focus"), 1800);
  return true;
}

function BatchBar() {
  useTivi((s) => s.turns);
  const open = openProposals();
  if (open.length < 2) return null;
  const safe = open.filter(({ p }) => p.tier !== 2 && p.type !== "ask_choice");
  const risky = open.length - safe.length;
  const byTurn = (list) => { const m = new Map(); for (const { turn, p } of list) m.set(turn.id, [...(m.get(turn.id) || []), p.pid]); return m; };
  return html`<div class="batch" role="region" aria-label="Review all changes">
    <span class="batch-count"><b class="mono">${open.length}</b> drafts${risky ? html`<span class="t2-txt">${risky} need your OK</span>` : ""}</span>
    <span class="batch-note">TIVI can get dates wrong. Check the day before you keep.</span>
    <span class="grow"></span>
    <button class="icon-btn" aria-label="Previous draft on the timeline" onClick=${() => stepGhost(-1) || navigate("/calendar")}><${Icon} name="left" /></button>
    <button class="icon-btn" aria-label="Next draft on the timeline" onClick=${() => stepGhost(1) || navigate("/calendar")}><${Icon} name="right" /></button>
    <button class="btn sm ghost" onClick=${() => byTurn(open).forEach((pids, id) => discard(id, pids))}>Discard all</button>
    ${safe.length > 0 && html`<button class="btn sm tivi-keep" onClick=${() => byTurn(safe).forEach((pids, id) => keep(id, pids))}>Keep ${risky ? `${safe.length} safe` : "all"}</button>`}
  </div>`;
}

function Composer() {
  const draft = useTivi((s) => s.draft);
  const files = useTivi((s) => s.files);
  const busy = useTivi((s) => s.busy);
  const ta = useRef(), fileIn = useRef();
  // The composer grows with its text. pretext measures the height from the
  // text itself (pre-wrap keeps line breaks), so typing never forces a reflow.
  const fonts = useFontsReady();
  const [taW, setTaW] = useState(0);
  useEffect(() => {
    const el = ta.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setTaW(Math.round(e.contentRect.width)));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = ta.current; if (!el || !fonts || !taW) return;
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 21;
    const h = textHeight(draft.endsWith("\n") ? `${draft} ` : draft, fontOf(el), taW, lh, { pre: true });
    if (h != null) el.style.height = `${Math.min(Math.max(h, lh), 160) + 18}px`;
  }, [draft, fonts, taW]);
  useEffect(() => { const f = () => ta.current && ta.current.focus(); window.addEventListener("tivi:focus", f); return () => window.removeEventListener("tivi:focus", f); }, []);
  const onKey = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    if (e.key === "Escape" && busy) { e.preventDefault(); stop(); }
  };
  return html`<form class="composer" onSubmit=${(e) => { e.preventDefault(); if (busy) return stop(); if (!draft.trim() && !files.length) { shake(ta.current); ta.current?.focus(); announce("Type a message for TIVI first."); return; } send(); }}
      onDragOver=${(e) => e.preventDefault()} onDrop=${(e) => { e.preventDefault(); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}>
    ${files.length > 0 && html`<div class="comp-files">${files.map((f, i) => f ? html`<span class="file-chip">${f.preview ? html`<img src=${f.preview} alt="" />` : html`<${Icon} name="doc" size=${14} />`}${f.name}<button type="button" aria-label=${`Remove ${f.name}`} onClick=${() => removeFile(i)}><${Icon} name="x" size=${12} /></button></span>` : html`<span class="file-chip loading">Reading…</span>`)}</div>`}
    <div class="comp-row">
      <button type="button" class="icon-btn" aria-label="Attach files" data-tip="Attach images, PDFs or text" onClick=${() => fileIn.current.click()}><${Icon} name="clip" /></button>
      <input ref=${fileIn} type="file" multiple hidden accept="image/*,application/pdf,.txt,.md,.csv,.json" onChange=${(e) => { addFiles(e.target.files); e.target.value = ""; }} />
      <textarea ref=${ta} rows="1" placeholder="Ask TIVI…" aria-label="Message TIVI" value=${draft}
        onInput=${(e) => setDraft(e.target.value)} onKeyDown=${onKey}
        onFocus=${() => window.dispatchEvent(new CustomEvent("tivi:mood", { detail: { mood: "listening", soft: true } }))}
        onBlur=${() => window.dispatchEvent(new CustomEvent("tivi:mood", { detail: { mood: tiviState().mood, soft: true } }))}></textarea>
      <button class=${`send ${busy ? "is-stop" : ""}`} aria-label=${busy ? "Stop TIVI" : "Send"} data-empty=${!busy && !draft.trim() && !files.length ? "1" : undefined}>
        <span class="send-ic"><${Icon} name="send" /></span><span class="stop-ic"><${Icon} name="stop" /></span>
      </button>
    </div>
  </form>`;
}
