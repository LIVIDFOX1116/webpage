/* ════════════════════════════════════════
   TIMELINE — bootstrap. Auth gate, data load, router, reminders.
════════════════════════════════════════ */
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { html } from "./html.js";
import { getToken } from "./api.js";
import { loadSession, loadAll, getState, subscribe, allItems, markReminderFired } from "./store.js";
import { startRouter, useRoute, navigate } from "./router.js";
import { applyLook } from "./theme.js";
import { toast } from "./ui.js";
import { today, addDays } from "./dates.js";
import { Shell } from "./shell.js";
import { AuthView } from "./views/auth.js";
import { settleMood, sendQueued } from "./tivi/tivi.js";
import { registerSW, pushSubscription, onNet } from "./offline.js";

applyLook();
startRouter();

function App() {
  const r = useRoute();
  const [phase, setPhase] = useState("boot"); // boot | auth | ready
  const boot = async () => {
    const session = getToken() ? await loadSession() : false;
    if (!session) { setPhase("auth"); if (r.name !== "login" && r.name !== "signup") navigate("/login", { replace: true }); return; }
    // Signed in from the desktop widget window: go back to it.
    const after = sessionStorage.getItem("tl_after_login");
    if (after === "/widget.html" && session === true) { sessionStorage.removeItem("tl_after_login"); location.replace(after); return; }
    applyLook();
    await loadAll();
    setPhase("ready");
    settleMood();
    if (r.name === "login" || r.name === "signup") navigate("/today", { replace: true });
    if (session === "offline") toast("You're offline. Showing your saved timeline; changes will sync later.", { tone: "info", ms: 5000 });
    else sendQueued();
  };
  useEffect(() => { boot(); }, []);
  useEffect(() => {
    const out = () => { setPhase("auth"); navigate("/login", { replace: true }); };
    addEventListener("tl:signedout", out);
    return () => removeEventListener("tl:signedout", out);
  }, []);
  useEffect(() => { if (phase === "ready" && (r.name === "login" || r.name === "signup")) navigate("/today", { replace: true }); }, [r.name, phase]);

  if (phase === "boot") return html`<div class="boot" aria-busy="true"><span class="boot-mark">Timeline</span></div>`;
  if (phase === "auth" || r.name === "login" || r.name === "signup") return html`<${AuthView} mode=${r.name === "signup" ? "signup" : "login"} onDone=${() => { setPhase("boot"); boot(); }} />`;
  return html`<${Shell} />`;
}
render(html`<${App} />`, document.getElementById("app"));
registerSW();
// TIVI messages written offline go out as soon as the server answers.
onNet((n) => { if (n.online && getState().ready) sendQueued(); });

/* With push on this device, the service worker shows the system notification;
   the open tab only adds its toast. */
let pushOn = false;
const checkPush = async () => { try { pushOn = !!(await pushSubscription()); } catch { pushOn = false; } };
checkPush(); addEventListener("tl:push", checkPush);

/* ─── Reminders fire while a tab is open ─── */
const fired = new Set();
setInterval(() => {
  const s = getState();
  if (!s.ready) return;
  const now = Date.now();
  for (const r of s.reminders) {
    if (r.fired || fired.has(r.id) || r.at > now || now - r.at > 6 * 3600 * 1000) continue;
    fired.add(r.id);
    toast(`Reminder: ${r.text}`, { tone: "info", ms: 15000 });
    try { if (!pushOn && Notification.permission === "granted") new Notification("Reminder", { body: r.text, icon: "/icons/icon-192.png", badge: "/icons/badge-96.png" }); } catch { /* not available */ }
    markReminderFired(r.id);
  }
}, 20000);

/* ─── Workload → the aurora's density ─── */
let lastLoad = -1;
subscribe((s) => {
  if (!s.ready) return;
  const t = today();
  const open = allItems(s).filter((i) => !i.done);
  const load = Math.min(1, (open.filter((i) => i.due && i.due <= t).length * 1.5 + open.filter((i) => i.due && i.due > t && i.due <= addDays(t, 3)).length * 0.5) / 12);
  if (Math.abs(load - lastLoad) > 0.02) { lastLoad = load; window.dispatchEvent(new CustomEvent("tivi:load", { detail: { load } })); }
});
