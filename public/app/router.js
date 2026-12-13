/* ════════════════════════════════════════
   ROUTER — Navigation API with same-document view transitions.
   Falls back to the History API where the Navigation API is missing.
════════════════════════════════════════ */
import { useEffect, useState } from "preact/hooks";
import { reduceMotion } from "./ui.js";

const ORDER = ["/today", "/upcoming", "/calendar", "/projects", "/notes", "/activity", "/settings"];
const subs = new Set();
let current = match(location.pathname);

export function match(pathname) {
  const p = pathname.replace(/\/+$/, "") || "/";
  const seg = p.split("/").filter(Boolean);
  if (!seg.length) return { name: "today", path: "/today", redirect: true };
  const [a, b] = seg;
  const names = ["today", "upcoming", "calendar", "projects", "notes", "activity", "settings", "login", "signup"];
  if (!names.includes(a)) return { name: "today", path: "/today", redirect: true };
  if (a === "projects" && b) return { name: "project", id: decodeURIComponent(b), path: p };
  return { name: a, sub: b || null, path: p };
}
export const route = () => current;
export function useRoute() {
  const [r, set] = useState(current);
  useEffect(() => { subs.add(set); return () => subs.delete(set); }, []);
  return r;
}
const rank = (path) => { const i = ORDER.findIndex((o) => path.startsWith(o)); return i === -1 ? 99 : i * 10 + (path.split("/").length - 2); };

/* Where Settings was opened from, so leaving it returns there. */
let beforeSettings = current.name === "settings" ? "/today" : current.path;
export function leaveSettings() { navigate(beforeSettings || "/today"); }

async function commit(next) {
  const prev = current;
  if (prev.path === next.path) return;
  if (next.name !== "settings" && !["login", "signup"].includes(next.name)) beforeSettings = next.path;
  document.documentElement.dataset.navdir = rank(next.path) >= rank(prev.path) ? "fwd" : "back";
  const update = async () => {
    current = next;
    subs.forEach((f) => f(next));
    await new Promise((r) => setTimeout(r, 0)); // let Preact flush
  };
  if (document.startViewTransition && !reduceMotion() && !document.hidden) {
    const t = document.startViewTransition(update);
    try { await t.updateCallbackDone; } catch { /* ignore */ }
  } else await update();
  const main = document.getElementById("main");
  if (main) { main.scrollTop = 0; }
  // Move focus to the new view's heading (or the view itself) for screen readers.
  const h = document.querySelector("#main h1:not(:has(input))") || document.querySelector("#main .view");
  if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); }
}

export function navigate(path, { replace = false } = {}) {
  if (window.navigation && navigation.navigate) navigation.navigate(path, { history: replace ? "replace" : "auto" });
  else {
    history[replace ? "replaceState" : "pushState"](null, "", path);
    commit(match(path));
  }
}

export function startRouter() {
  if (current.redirect) { history.replaceState(null, "", current.path); current = match(current.path); }
  if (window.navigation && "canIntercept" in NavigateEvent.prototype) {
    navigation.addEventListener("navigate", (e) => {
      if (!e.canIntercept || e.hashChange || e.downloadRequest || e.formData) return;
      const url = new URL(e.destination.url);
      if (url.origin !== location.origin || url.pathname.startsWith("/api/") || /\.\w+$/.test(url.pathname)) return;
      const next = match(url.pathname);
      e.intercept({ handler: () => commit(next.redirect ? match(next.path) : next) });
    });
  } else {
    document.addEventListener("click", (e) => {
      const a = e.target.closest("a[href]");
      if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      const url = new URL(a.href);
      if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
      e.preventDefault();
      navigate(url.pathname);
    });
    addEventListener("popstate", () => commit(match(location.pathname)));
  }
}
