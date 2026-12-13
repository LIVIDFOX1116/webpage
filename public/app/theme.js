/* Appearance: three inputs (base hue, accent hue, contrast) plus mode,
   aurora, motion and transparency. Cached locally so the first paint is
   right, and synced to the account so every device matches. */
import { savePrefs, getState } from "./store.js";

export const BASES = [
  { id: "night", name: "Night", h: 290 },
  { id: "graphite", name: "Graphite", h: 70 },
  { id: "moss", name: "Moss", h: 150 },
  { id: "clay", name: "Clay", h: 40 },
  { id: "ink", name: "Ink", h: 250 },
];
export const ACCENTS = [
  { id: "brass", name: "Brass", h: 62 },
  { id: "persimmon", name: "Persimmon", h: 42 },
  { id: "lime", name: "Lime", h: 128 },
  { id: "rose", name: "Rose", h: 8 },
  { id: "iris", name: "Iris", h: 280 },
];
/* TIVI follows the accent by default, so it never clashes with the palette
   you picked; or it takes a hue of its own. */
export const TIVIS = [
  { id: "accent", name: "Match accent", h: "accent" },
  { id: "teal", name: "Teal", h: 192 },
  { id: "sky", name: "Sky", h: 235 },
  { id: "violet", name: "Violet", h: 300 },
  { id: "rose", name: "Rose", h: 8 },
  { id: "lime", name: "Lime", h: 128 },
];
// v2 = Lumen. The aurora is off by default (Lumen has no generated light); its toggle stays.
const DEFAULT = { v: 2, mode: "system", baseH: 290, accentH: 62, tiviH: "accent", contrast: "standard", solid: false, aurora: false, motion: "auto" };
/* Looks saved before v2 hold the old defaults (Graphite 70, Persimmon 42,
   aurora on), because every save wrote them. Drop those so the new defaults
   apply; anything the user changed away from the old defaults is kept. */
function migrate(l) {
  if (!l || l.v) return l || {};
  const out = { ...l };
  if (out.baseH === 70) delete out.baseH;
  if (out.accentH === 42) delete out.accentH;
  if (out.aurora === true) delete out.aurora;
  return out;
}
/** TIVI's hue: the accent's, unless the user picked one. */
export const tiviHue = (l) => (l.tiviH == null || l.tiviH === "accent" ? l.accentH : l.tiviH);

export function look() {
  let local = {};
  try { local = JSON.parse(localStorage.getItem("tl_look") || "{}"); } catch {}
  return { ...DEFAULT, ...migrate(local), ...migrate(getState().prefs.look), v: 2 };
}
const mq = matchMedia("(prefers-color-scheme: light)");
export function applyLook(l = look()) {
  const r = document.documentElement;
  const dark = l.mode === "dark" || (l.mode === "system" && !mq.matches);
  r.dataset.theme = dark ? "dark" : "light";
  r.style.setProperty("--base-h", l.baseH);
  r.style.setProperty("--accent-h", l.accentH);
  r.style.setProperty("--tivi-h", tiviHue(l));
  if (l.contrast === "high") r.dataset.contrast = "high"; else delete r.dataset.contrast;
  if (l.solid) r.dataset.solid = "1"; else delete r.dataset.solid;
  if (l.motion === "off") r.dataset.motion = "off"; else delete r.dataset.motion;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(r).getPropertyValue("--n1").trim() || (dark ? "#151311" : "#fbfaf8");
  localStorage.setItem("tl_look", JSON.stringify(l));
  window.dispatchEvent(new CustomEvent("tl:look", { detail: l }));
}
export function setLook(p) {
  const next = { ...look(), ...p };
  applyLook(next);
  return savePrefs({ look: next });
}
mq.addEventListener("change", () => applyLook());
