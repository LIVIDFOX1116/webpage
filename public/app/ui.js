/* ════════════════════════════════════════
   UI PRIMITIVES — icons, toasts, live region, confirm, checkbox, markdown.
════════════════════════════════════════ */
import { html } from "./html.js";
import { useEffect, useRef } from "preact/hooks";

/* ─── Icons: a small hand-drawn set, 24px grid, 1.6 stroke ─── */
const P = {
  today: "M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z",
  upcoming: "M4 6h16M4 12h10M4 18h6",
  calendar: "M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M8 3v4M16 3v4",
  projects: "M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5",
  notes: "M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5M8 13h8M8 17h5",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  settings: "M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  tivi: "M12 3c.6 3.9 2.1 5.4 6 6-3.9.6-5.4 2.1-6 6-.6-3.9-2.1-5.4-6-6 3.9-.6 5.4-2.1 6-6zM18.5 15c.3 1.8 1 2.5 2.5 2.8-1.5.3-2.2 1-2.5 2.7-.3-1.7-1-2.4-2.5-2.7 1.5-.3 2.2-1 2.5-2.8z",
  search: "M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4",
  plus: "M12 5v14M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7.5",
  x: "M6 6l12 12M18 6L6 18",
  widget: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  down: "M5 9l7 7 7-7",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  flag: "M5 21V4M5 4h11l-2 4 2 4H5",
  clock: "M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16zM12 8v4l3 2",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16zM10 20a2 2 0 0 0 4 0",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  clip: "M20 11.5l-8 8a5 5 0 0 1-7-7l8-8a3.3 3.3 0 0 1 4.7 4.7l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.4-7.3",
  send: "M12 19V5M5.5 11.5L12 5l6.5 6.5",
  stop: "M8 8h8v8H8z",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  sidebar: "M4 5h16v14H4zM9 5v14",
  rail: "M4 5h16v14H4zM15 5v14",
  sunrise: "M12 3v5M5.6 8.6l1.4 1.4M18.4 8.6L17 10M3 16h18M7 16a5 5 0 0 1 10 0M5 20h14",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
  edit: "M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4",
  pin: "M9 4h6l-1 6 4 3H6l4-3-1-6zM12 13v7",
  menu: "M4 7h16M4 12h16M4 17h16",
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
  play: "M8 5l11 7-11 7V5z",
  doc: "M7 3h7l5 5v13H7zM14 3v5h5",
  code: "M9 8l-4 4 4 4M15 8l4 4-4 4",
  key: "M15 4a5 5 0 1 0 0 10a5 5 0 0 0 0-10zM11.5 12.5L4 20M7 17l2 2",
  brain: "M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V4.5A2.5 2.5 0 0 0 9 4zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1",
  phone: "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  upload: "M12 20V9M7 14l5-5 5 5M5 4h14",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z",
};
export function Icon({ name, size = 18, class: cls = "", label }) {
  return html`<svg class=${`ic ${cls}`} width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden=${label ? undefined : "true"} role=${label ? "img" : undefined} aria-label=${label}><path d=${P[name] || P.more} /></svg>`;
}

/* ─── Live region: one polite announcement at a time ─── */
let liveTimer;
export function announce(text) {
  const el = document.getElementById("live");
  if (!el || !text) return;
  clearTimeout(liveTimer);
  el.textContent = "";
  liveTimer = setTimeout(() => { el.textContent = text; }, 60);
}

/* ─── Toasts: top layer (popover), stacked, Undo-aware ─── */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export { esc };
export function toast(text, { tone = "info", action, onClose, ms = 6000 } = {}) {
  const host = document.getElementById("toasts");
  if (!host) return;
  try { if (!host.matches(":popover-open")) host.showPopover(); } catch { /* popover unsupported: still positioned fixed */ }
  const el = document.createElement("div");
  el.className = `toast ${tone}`;
  el.innerHTML = `${tone === "ok" ? `<svg class="toast-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>` : ""}<span class="toast-text">${esc(text)}</span>`;
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    el.classList.add("out");
    setTimeout(() => { el.remove(); if (!host.children.length) { try { host.hidePopover(); } catch {} } }, 140);
    onClose && onClose();
  };
  if (action) {
    const b = document.createElement("button");
    b.className = "toast-btn";
    b.textContent = action.label;
    b.onclick = () => { action.run(); close(); };
    el.appendChild(b);
  }
  const x = document.createElement("button");
  x.className = "toast-x"; x.setAttribute("aria-label", "Dismiss");
  x.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
  x.onclick = close;
  el.appendChild(x);
  host.appendChild(el);
  while (host.children.length > 3) host.firstElementChild.remove();
  // The timer pauses while the toast is hovered or focused, or the tab is hidden (research §2.4).
  let t = setTimeout(close, ms);
  const hold = () => clearTimeout(t);
  const resume = () => { clearTimeout(t); if (!closed && !el.matches(":hover, :focus-within") && !document.hidden) t = setTimeout(close, 2500); };
  el.onmouseenter = hold; el.onmouseleave = resume;
  el.addEventListener("focusin", hold); el.addEventListener("focusout", resume);
  const vis = () => (document.hidden ? hold() : resume());
  document.addEventListener("visibilitychange", vis);
  const prevClose = onClose;
  onClose = () => { document.removeEventListener("visibilitychange", vis); prevClose && prevClose(); };
  announce(action ? `${text}. ${action.label} is available.` : text);
  return close;
}

/* ─── Confirm: a native <dialog>, focus handled by the browser ─── */
export function confirmDialog({ title, body = "", ok = "Delete", tone = "danger" }) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "confirm";
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${body ? `<p>${esc(body)}</p>` : ""}<div class="confirm-row"><button value="no" class="btn ghost">Cancel</button><button value="yes" class="btn ${tone}" autofocus>${esc(ok)}</button></div></form>`;
    document.body.appendChild(d);
    d.addEventListener("close", () => { resolve(d.returnValue === "yes"); d.remove(); });
    d.showModal();
  });
}

/* ─── Checkbox: native input underneath, drawn check on top ─── */
export function Check({ checked, onChange, label, tivi }) {
  return html`<label class=${`chk${checked ? " on" : ""}${tivi ? " tivi" : ""}`} onClick=${(e) => e.stopPropagation()}>
    <input type="checkbox" checked=${checked} onChange=${onChange} aria-label=${label} />
    <svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5" /></svg>
  </label>`;
}

/* ─── Minimal safe Markdown: escape first, then bold / code / lists / breaks ─── */
export function md(text) {
  const lines = esc(text).split("\n");
  let out = "", inList = false;
  for (const raw of lines) {
    const li = raw.match(/^\s*[-*•]\s+(.*)$/);
    if (li) { if (!inList) { out += "<ul>"; inList = true; } out += `<li>${inline(li[1])}</li>`; continue; }
    if (inList) { out += "</ul>"; inList = false; }
    out += raw.trim() ? `<p>${inline(raw)}</p>` : "";
  }
  if (inList) out += "</ul>";
  return out;
}
const inline = (s) => s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/(^|\s)\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
  // Small models leave bold or italics unclosed ("**Today's Top 3:"); drop the
  // stray markers rather than show them. A "*" between spaces (2 * 3) stays.
  .replace(/\*\*/g, "").replace(/(^|\s)\*(?=\S)/g, "$1");

/* ─── Small pieces ─── */
export const Prio = ({ p }) => (p === "high" ? html`<span class="prio high" title="High priority"><${Icon} name="flag" size=${13} /></span>` : null);
export function Kbd({ k }) { return html`<kbd>${k}</kbd>`; }
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? "⌘" : "Ctrl";

/** Run a callback when a click lands outside the ref'd element. */
export function useOutside(ref, fn, active = true) {
  useEffect(() => {
    if (!active) return;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) fn(e); };
    document.addEventListener("pointerdown", h, true);
    return () => document.removeEventListener("pointerdown", h, true);
  }, [active]);
}
export function useAutofocus() {
  const r = useRef();
  useEffect(() => { r.current && r.current.focus(); }, []);
  return r;
}
export const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";

/* ─── Error shake and edge nudge (research §2.4: "a rejected card shakes once").
   Interaction motion must be disable-able, so both are no-ops under reduced motion. ─── */
export function shake(el) {
  if (!el || reduceMotion()) return;
  el.animate([{ translate: "0" }, { translate: "6px" }, { translate: "-5px" }, { translate: "4px" }, { translate: "-2px" }, { translate: "0" }], { duration: 320, easing: "ease-out" });
}
/** A small bump in one direction: "it can't go further that way". */
export function nudge(el, dir = "down") {
  if (!el || reduceMotion()) return;
  const d = { up: "0 -3px", down: "0 3px", left: "-3px 0", right: "3px 0" }[dir] || "0 3px";
  el.animate([{ translate: "0 0" }, { translate: d }, { translate: "0 0" }], { duration: 220, easing: "cubic-bezier(0.19, 1, 0.22, 1)" });
}

/* ─── <details class="menu">: close on outside click, Esc, or after picking an item ─── */
addEventListener("pointerdown", (e) => {
  for (const d of document.querySelectorAll("details.menu[open]")) if (!d.contains(e.target)) d.open = false;
});
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const d = document.activeElement?.closest?.("details.menu[open]") || document.querySelector("details.menu[open]");
  if (d) { d.open = false; d.querySelector("summary")?.focus(); e.stopPropagation(); }
}, true);
addEventListener("click", (e) => {
  const b = e.target.closest?.("details.menu .menu-pop button");
  if (b) b.closest("details").open = false;
});

/* ─── Tooltips (icon-buttons skill): one top-layer element shared by every
   icon button and [data-tip] control. Shows on hover (after 400 ms) and at
   once on keyboard focus; hides on leave, blur, Esc, scroll or press. Text is
   data-tip or the aria-label; data-kbd adds the shortcut in a <kbd>. It is
   aria-hidden: the control's own aria-label stays its accessible name. ─── */
const TIP_SEL = "[data-tip], .icon-btn[aria-label]";
let tipEl, tipFor = null, tipTimer;
function tipNode() {
  if (tipEl) return tipEl;
  tipEl = document.createElement("div");
  tipEl.className = "tip"; tipEl.setAttribute("aria-hidden", "true");
  try { tipEl.popover = "manual"; } catch { /* no popover: stays position:fixed */ }
  document.body.appendChild(tipEl);
  return tipEl;
}
function showTip(el) {
  const text = el.dataset.tip || el.getAttribute("aria-label");
  if (!text || el.closest("[inert]")) return;
  const t = tipNode();
  t.innerHTML = `<span>${esc(text)}</span>${el.dataset.kbd ? `<kbd>${esc(el.dataset.kbd)}</kbd>` : ""}`;
  try { t.showPopover(); } catch { /* unsupported */ }
  t.classList.add("on");
  const r = el.getBoundingClientRect(), w = t.offsetWidth, h = t.offsetHeight, pad = 8;
  let top = r.bottom + 6;
  if (top + h > innerHeight - pad) top = r.top - h - 6;
  const left = Math.min(Math.max(pad, r.left + r.width / 2 - w / 2), innerWidth - w - pad);
  t.style.left = `${left}px`; t.style.top = `${top}px`;
  tipFor = el;
}
function hideTip() {
  clearTimeout(tipTimer); tipFor = null;
  if (!tipEl) return;
  tipEl.classList.remove("on");
  try { tipEl.hidePopover(); } catch { /* unsupported */ }
}
addEventListener("pointerover", (e) => {
  if (e.pointerType !== "mouse") return;
  const el = e.target.closest?.(TIP_SEL);
  if (el === tipFor) return;
  hideTip();
  if (el) tipTimer = setTimeout(() => showTip(el), 400);
});
addEventListener("focusin", (e) => {
  const el = e.target.closest?.(TIP_SEL);
  hideTip();
  if (el && el.matches(":focus-visible")) showTip(el);
});
addEventListener("focusout", hideTip);
addEventListener("pointerdown", hideTip, true);
addEventListener("scroll", hideTip, true);
addEventListener("keydown", (e) => { if (e.key === "Escape" && tipFor) hideTip(); }, true);

/* A field the browser rejects on submit (required, type) shakes once; the
   browser's own message is the text cue, and it focuses the field. */
addEventListener("invalid", (e) => shake(e.target), true);
