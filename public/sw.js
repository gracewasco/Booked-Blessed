// A minimal service worker. Its only job is to exist and respond to fetches,
// which is what browsers require before they'll offer "Add to Home Screen" /
// installability as a PWA. It doesn't do offline caching — the app always
// needs a live connection anyway (Supabase for shared data, Google Books for
// search), so there's not much benefit to caching pages offline here.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  event.respondWith(fetch(event.request));
});
