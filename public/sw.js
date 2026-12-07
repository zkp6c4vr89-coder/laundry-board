// Service worker: shows push notifications even when the app is closed.
self.addEventListener("push", (event) => {
  let data = { title: "Laundry board", body: "" };
  try {
    data = event.data ? event.data.json() : data;
  } catch {
    data.body = event.data ? event.data.text() : "";
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      renotify: true,
      requireInteraction: true,
      vibrate: [800, 200, 800, 200, 800, 200, 800, 200, 800],
      silent: false,
      icon: "/icon.svg",
      badge: "/icon.svg",
    }),
  );
});

// Tapping the notification opens (or focuses) the board.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const open = wins.find((w) => new URL(w.url).origin === self.location.origin);
      return open ? open.focus() : self.clients.openWindow("/");
    }),
  );
});
