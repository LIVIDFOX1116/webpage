/* Appearance: three inputs (base hue, accent hue, contrast) plus mode,
   aurora, motion and transparency. Cached locally so the first paint is
   right, and synced to the account so every device matches. */
import { savePrefs, getState } from "./store.js";

export const BASES = [
  { id: "graphite", name: "Graphite", h: 70 },
  { id: "moss", name: "Moss", h: 150 },
  { id: "dusk", name: "Dusk", h: 285 },
  { id: "clay", name: "Clay", h: 40 },
  { id: "ink", name: "Ink", h: 250 },
];
export const ACCENTS = [
  { id: "persimmon", name: "Persimmon", h: 42 },
  { id: "amber", name: "Amber", h: 78 },
  { id: "lime", name: "Lime", h: 128 },
  { id: "rose", name: "Rose", h: 8 },
  { id: "iris", name: "Iris", h: 280 },
];
const DEFAULT = { mode: "system", baseH: 70, accentH: 42, contrast: "standard", solid: false, aurora: true, motion: "auto" };

export function look() {
  let local = {};
  try { local = JSON.parse(localStorage.getItem("tl_look") || "{}"); } catch {}
  return { ...DEFAULT, ...local, ...(getState().prefs.look || {}) };
}
const mq = matchMedia("(prefers-color-scheme: light)");
export function applyLook(l = look()) {
  const r = document.documentElement;
  const dark = l.mode === "dark" || (l.mode === "system" && !mq.matches);
  r.dataset.theme = dark ? "dark" : "light";
  r.style.setProperty("--base-h", l.baseH);
  r.style.setProperty("--accent-h", l.accentH);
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
