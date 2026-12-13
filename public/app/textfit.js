/* TEXTFIT — text measured with pretext (@chenglou/pretext), never with the DOM.
   pretext segments and measures a string once with the browser's own font
   engine (canvas), then answers "how many lines at this width" with plain
   arithmetic, so none of this forces a layout reflow.

   Used for: labels clamped to the room a schedule block or a calendar chip
   really has, TIVI's bubbles shrink-wrapped to their widest line, and the
   composer growing with its text. */
import { prepare, prepareWithSegments, layout, layoutWithLines, walkLineRanges, measureNaturalWidth } from "@chenglou/pretext";
import { useEffect, useState } from "preact/hooks";

/* Fonts must be loaded before anything is measured, or pretext measures the fallback. */
let ready = !document.fonts || document.fonts.status === "loaded";
const readyP = document.fonts ? document.fonts.ready.then(() => { ready = true; }) : Promise.resolve();
/** Re-render once the web fonts have loaded (measurements before that are skipped). */
export function useFontsReady() {
  const [ok, setOk] = useState(ready);
  useEffect(() => { if (!ok) readyP.then(() => setOk(true)); }, []);
  return ok;
}

/* prepare() is the expensive step: cache it per (text, font, mode). */
const cache = new Map();
function prep(text, font, segments = false, pre = false) {
  const k = `${segments ? 1 : 0}${pre ? 1 : 0}|${font}|${text}`;
  let p = cache.get(k);
  if (!p) {
    const opts = pre ? { whiteSpace: "pre-wrap" } : undefined;
    p = segments ? prepareWithSegments(text, font, opts) : prepare(text, font, opts);
    if (cache.size > 600) cache.delete(cache.keys().next().value);
    cache.set(k, p);
  }
  return p;
}

/** The canvas font string for an element's computed style (sync with CSS). */
export function fontOf(el) {
  const s = getComputedStyle(el);
  return `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
}

/** Width of the widest line when `text` wraps at `maxWidth`: a multiline shrink-wrap. */
export function shrinkWidth(text, font, maxWidth) {
  if (!ready || !text) return null;
  let widest = 0;
  walkLineRanges(prep(text, font, false, true), maxWidth, (line) => { if (line.width > widest) widest = line.width; });
  return Math.min(Math.ceil(widest), Math.floor(maxWidth));
}

/** Height of `text` at `width` with `lineHeight` (pre-wrap keeps the user's line breaks). */
export function textHeight(text, font, width, lineHeight, { pre = false } = {}) {
  if (!ready) return null;
  return layout(prep(text || " ", font, false, pre), Math.max(1, width), lineHeight).height;
}

/** `text` cut to at most `maxLines` lines at `width`, ending in "…" when it was cut. */
export function clampLines(text, font, width, maxLines, lineHeight = 16) {
  if (!ready || !text || maxLines < 1 || width < 8) return text;
  const { lines } = layoutWithLines(prep(text, font, true), width, lineHeight);
  if (lines.length <= maxLines) return text;
  const kept = lines.slice(0, maxLines - 1).map((l) => l.text).join("");
  let last = lines[maxLines - 1].text.trimEnd();
  // Trim the last kept line until it and the ellipsis fit on one line.
  while (last.length > 0 && measureNaturalWidth(prep(`${last}…`, font)) > width) last = last.slice(0, -1).trimEnd();
  return `${kept}${last}…`;
}
