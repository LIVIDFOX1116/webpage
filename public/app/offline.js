/* ════════════════════════════════════════
   OFFLINE — TIMELINE keeps working when the server can't be reached
   (no signal, or the PC at home is off).
   - A copy of your data is kept on this device and shown when offline.
   - Changes made offline wait in an outbox and are sent, in order, as
     soon as the server answers again; then the app reloads the server's
     data. Same-item edits made elsewhere meanwhile: the later send wins.
   - The service worker keeps the app itself, and shows push notifications.
════════════════════════════════════════ */
const CACHE_KEY = "tl_cache_v1";
const OUTBOX_KEY = "tl_outbox";

/* ─── Connection state ─── */
let net = { online: true, pending: readOutbox().length, syncing: false };
const subs = new Set();
export const netState = () => net;
export function onNet(f) { subs.add(f); return () => subs.delete(f); }
function setNet(p) { net = { ...net, ...p }; subs.forEach((f) => f(net)); }
export function markOffline() { if (net.online) { setNet({ online: false }); window.dispatchEvent(new Event("tl:offline")); } }
export function markOnline() { if (!net.online) setNet({ online: true }); }

/* ─── Data copy ─── */
export function saveSnapshot(s) {
  if (!s.ready || !s.user) return;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ userId: s.user.id, user: s.user, prefs: s.prefs, work: s.work, projects: s.projects, notes: s.notes, reminders: s.reminders, rules: s.rules, ai: s.ai, savedAt: Date.now() }));
  } catch { /* storage full: keep the older copy */ }
}
export function loadSnapshot() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch { return null; }
}
export const clearSnapshot = () => { localStorage.removeItem(CACHE_KEY); localStorage.removeItem(OUTBOX_KEY); setNet({ pending: 0 }); };

/* ─── Outbox ─── */
function readOutbox() { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]"); } catch { return []; } }
function writeOutbox(list) { localStorage.setItem(OUTBOX_KEY, JSON.stringify(list)); setNet({ pending: list.length }); }
/** Which requests may wait for later: your own data, never sign-in or TIVI. */
export const queueable = (path, method) => method !== "GET" && /^\/api\/(work-items|projects|notes|reminders|me)(\/|$)/.test(path);
export function enqueue(path, method, body) {
  writeOutbox([...readOutbox(), { path, method, body, at: Date.now() }]);
}

/** Send what's waiting. `send` is api() without queueing. Stops at the first
    network failure; a refused change (4xx/5xx) is dropped and reported. */
let flushing = null;
export function flush(send, { onDone, onRefused } = {}) {
  if (flushing) return flushing;
  flushing = (async () => {
    let list = readOutbox();
    if (!list.length) return true;
    setNet({ syncing: true });
    let refused = 0, sent = 0;
    while (list.length) {
      const job = list[0];
      const r = await send(job.path, { method: job.method, body: job.body, noQueue: true });
      if (r.status === 0) { setNet({ syncing: false }); return false; }
      if (!r.ok) refused++;
      sent++;
      list = list.slice(1);
      writeOutbox(list);
    }
    setNet({ syncing: false, online: true });
    if (refused && onRefused) onRefused(refused);
    if (sent && onDone) await onDone(sent);
    return sent ? "sent" : true;
  })().finally(() => { flushing = null; });
  return flushing;
}

/* ─── Service worker ─── */
export async function registerSW() {
  if (!("serviceWorker" in navigator) || !isSecureContext) return null;
  try { return await navigator.serviceWorker.register("/sw.js"); } catch { return null; }
}

/* ─── Push (notifications with the app closed) ─── */
export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && isSecureContext;
const keyBytes = (b64) => { const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
export async function pushSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
/** Ask permission, subscribe this device, and register it with the server. */
export async function enablePush(api) {
  if (!pushSupported()) throw new Error("This browser can't do notifications here. On iPhone, add Timeline to your Home Screen first, and it needs the https address.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(perm === "denied" ? "Notifications are blocked. Allow them in this browser's site settings." : "Notifications weren't allowed.");
  const reg = (await navigator.serviceWorker.getRegistration()) || (await registerSW());
  if (!reg) throw new Error("The offline helper couldn't start.");
  await navigator.serviceWorker.ready;
  const k = await api("/api/push/key");
  if (!k.ok) throw new Error(k.data.error || "Couldn't reach Timeline.");
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.data.key) });
  const device = /iphone|ipad/i.test(navigator.userAgent) ? "iPhone" : /android/i.test(navigator.userAgent) ? "Android" : /mac/i.test(navigator.userAgent) ? "Mac" : /windows/i.test(navigator.userAgent) ? "Windows" : "This device";
  const r = await api("/api/push/subscribe", { method: "POST", body: { subscription: sub.toJSON(), device } });
  if (!r.ok) throw new Error(r.data.error || "Couldn't register this device.");
  return sub;
}
export async function disablePush(api) {
  const sub = await pushSubscription();
  if (!sub) return;
  await api("/api/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } });
  await sub.unsubscribe();
}
