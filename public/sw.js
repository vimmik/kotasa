// Kotasa's service worker: shows notifications and opens the right page when one is tapped.
// It caches nothing, so the app is always the latest version.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data.json();
  } catch {
    // An empty push still has to show something, or the browser takes the permission away.
  }
  e.waitUntil(
    self.registration.showNotification(m.title || "Kotasa", {
      body: m.body || "You have something new.",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: m.tag,
      renotify: !!m.tag,
      data: { url: m.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/", self.location.origin);
  if (url.origin !== self.location.origin) return;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (tabs) => {
      for (const t of tabs) {
        try {
          await t.focus();
          return await t.navigate(url.href);
        } catch {
          // This tab can't be moved: try the next, or open a new one.
        }
      }
      return self.clients.openWindow(url.href);
    }),
  );
});
