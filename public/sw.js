// Handles the buttons on reminder notifications. It keeps no copy of the app.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (event) => {
  const { notification, action } = event;
  notification.close();
  event.waitUntil(answer({ action, id: notification.tag, title: notification.title, body: notification.body, at: Date.now() }));
});

async function answer(press) {
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // The privacy policy and other plain pages share this address but are not the app.
  const tabs = pages.filter((page) => !new URL(page.url).pathname.endsWith('.html'));
  if (press.action === 'snooze' && tabs.length > 0) {
    // Every tab, so it still rings if one of them is closed.
    for (const tab of tabs) tab.postMessage({ reminder: press });
    return;
  }
  const tab = tabs[0] || (await self.clients.openWindow('/'));
  if (!tab) return;
  if (press.action) tab.postMessage({ reminder: press });
  if (tabs.length > 0) await tab.focus();
}
