// Runs in the background on the phone, so alerts arrive even when the app is closed.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  const { title = "Seat Alert", text = "Open the app to see what's new.", open } = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(title, {
    body: text, icon: "/icon-192.png", badge: "/badge.png", data: { open },
    tag: open ? "seats" : "news", renotify: true, requireInteraction: Boolean(open),
    vibrate: open ? [300, 150, 300, 150, 600] : [200],
    actions: open ? [{ action: "book", title: "Book on IRCTC" }, { action: "app", title: "See details" }] : [],
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { open } = e.notification.data ?? {};
  e.waitUntil((async () => {
    if (open && e.action !== "app") return self.clients.openWindow(open);
    const [app] = await self.clients.matchAll({ type: "window" });
    return app ? app.focus() : self.clients.openWindow("/");
  })());
});
