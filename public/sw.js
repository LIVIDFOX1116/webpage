/* ════════════════════════════════════════
   SERVICE WORKER — TIMELINE opens without the server, and shows
   notifications with the app closed.
   - App files: served from the cache at once, refreshed in the background
     (stale-while-revalidate), so it opens instantly and offline.
   - Pages: network first (3 s), then the cached app shell.
   - /api is never cached here; the app keeps its own copy of your data.
════════════════════════════════════════ */
const CACHE = "timeline-app";

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const res = await fetch("/precache.json", { cache: "no-store" });
    const { files } = await res.json();
    const c = await caches.open(CACHE);
    await c.addAll(files.map((f) => new Request(f, { cache: "reload" })));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // /api and the widget script (copied with a fresh key) always come from the server.
  if (url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/widgets/")) return;

  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try {
        const res = await Promise.race([fetch(req), timeout(3000)]);
        if (res.ok) (await caches.open(CACHE)).put("/index.html", res.clone());
        return res;
      } catch {
        return (await caches.match("/index.html")) || new Response("Timeline is offline and hasn't been opened on this device before.", { status: 503, headers: { "Content-Type": "text/plain" } });
      }
    })());
    return;
  }

  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true });
    const fresh = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(fresh); return hit; }
    return (await fresh) || new Response("", { status: 504 });
  })());
});

/* ─── Push ─── */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Timeline", {
    body: d.body || "", tag: d.tag, renotify: !!d.tag,
    icon: "/icons/icon-192.png", badge: "/icons/badge-96.png",
    data: { url: d.url || "/today" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/today";
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) if ("focus" in w) { w.navigate(url).catch(() => {}); return w.focus(); }
    return self.clients.openWindow(url);
  })());
});
