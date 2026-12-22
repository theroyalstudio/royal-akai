// Offline cache: the app works without a connection after the first visit.
const V = "royalakai-v17";
const FILES = ["./", "index.html", "app.css", "manifest.webmanifest", "js/app.js", "js/audio.js", "js/kits.js", "js/midi.js", "js/seq.js", "js/sampler.js", "js/take.js", "js/song.js", "js/tempo.js", "vendor/lame.min.js", "icons/icon.svg", "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k))))); self.clients.claim(); });
// network first so updates arrive, cache when offline
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => { const copy = r.clone(); caches.open(V).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
