// Keeps a copy of the app so that it opens offline.
// The network always comes first, so a new deployment shows up on the next visit.
const CACHE = "classement";
const FILES = [
  "./", "style.css", "app.js", "config.js", "elo.js", "i18n.js", "art.js", "chart.js",
  "icon.svg", "manifest.webmanifest", "icons/192.png",
  "fonts/fredoka-400.woff2", "fonts/fredoka-600.woff2", "fonts/fredoka-700.woff2",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(FILES.map((file) => new Request(file, { cache: "no-cache" })))
  ));
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request.url, { cache: "no-cache" });
    if (response.ok) await cache.put(request.url, response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match(request.url, { ignoreSearch: true });
    if (saved) return saved;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  // Only the app's own files: scores always go straight to the relay.
  const own = FILES.some((file) => new URL(file, self.registration.scope).pathname === new URL(request.url).pathname);
  if (request.method === "GET" && request.url.startsWith(self.registration.scope) && own) {
    event.respondWith(networkFirst(request));
  }
});
