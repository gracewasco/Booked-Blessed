// A minimal service worker. Handles two jobs:
// 1. Existing/responding to fetches, which is what browsers require before
//    they'll offer "Add to Home Screen" / installability as a PWA.
// 2. Receiving push notifications from the server and displaying them, plus
//    handling taps on those notifications.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  event.respondWith(fetch(event.request));
});

self.addEventListener("push", (event) => {
  let payload = { title: "Booked & Blessed", body: "" };
  try {
    payload = event.data.json();
  } catch {
    // if the payload isn't JSON for some reason, fall back to plain text
    if (event.data) payload.body = event.data.text();
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || "Booked & Blessed", {
      body: payload.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: payload.tag || "general",
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow("/");
    })
  );
});
