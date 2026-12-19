/* Shows the café's order updates even when the site is closed, and opens the order when tapped.
   Staff get one for every new order too (turned on with the bell in the admin panel); tapping it opens Live orders. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

/* each update from the server becomes a system notification */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch {}
  e.waitUntil(show(d));
});
async function show(d) {
  // updates can arrive out of order: never let "being prepared" replace "ready"
  const shown = await self.registration.getNotifications({ tag: d.tag || "order" });
  if (shown.some((n) => (n.data?.step ?? -1) > (d.step ?? 0))) return;
  return self.registration.showNotification(d.title || "Demo Cafe", {
    body: d.body || "Your order has an update.",
    icon: "/images/logo-192.png",
    badge: "/images/logo-192.png",
    image: d.image,
    tag: d.tag || "order",
    renotify: true,
    vibrate: [120, 60, 120],
    data: { url: d.url || "/orders.html#order", step: d.step ?? 0 },
  });
}

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/orders.html#order", self.location.origin).href;
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((open) => {
    const page = new URL(url).pathname; // the customer's orders page, or the admin panel for staff
    const tab = open.find((c) => new URL(c.url).pathname.endsWith(page));
    return tab ? tab.focus().then(() => tab.navigate(url).catch(() => tab)) : clients.openWindow(url);
  }));
});
