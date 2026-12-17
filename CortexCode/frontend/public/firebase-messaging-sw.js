/* Firebase Cloud Messaging Service Worker for CortexCode Web Push */
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { title: 'CortexCode', body: event.data.text() } };
  }

  const title = payload.notification?.title || payload.data?.title || 'CortexCode';
  const options = {
    body: payload.notification?.body || payload.data?.body || '',
    icon: '/logo.jpg',
    badge: '/logo.jpg',
    data: {
      link: payload.data?.link || payload.fcmOptions?.link || '/workspace',
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.link || '/workspace';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
