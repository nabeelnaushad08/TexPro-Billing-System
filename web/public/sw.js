// Shows reminders. The push itself is empty; the details are fetched with this device's own sign-in.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => e.waitUntil((async () => {
  let list = [];
  try {
    const r = await fetch('/api/alerts');
    if (r.ok) list = await r.json();
  } catch {}
  const show = (title, body, link) => self.registration.showNotification(title, { body, icon: '/icon-192.png', badge: '/icon-192.png', data: link, tag: title });
  const urgent = list.filter((a) => a.level === 'now' || a.kind.startsWith('cheque'));
  if (!urgent.length) return show('TexPro reminders', list.length ? `${list.length} things to look at today` : 'Reminders are working on this device', '/');
  for (const a of urgent.slice(0, 4)) await show(a.text, a.detail, a.link);
  if (urgent.length > 4) await show('More reminders', `${urgent.length - 4} more to look at`, '/');
})()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window' });
    const url = e.notification.data || '/';
    if (wins[0]) { await wins[0].focus(); return wins[0].navigate(url); }
    return self.clients.openWindow(url);
  })());
});
