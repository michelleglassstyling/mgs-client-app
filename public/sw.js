// A tiny service worker so Android Chrome offers to install the app. It caches nothing:
// every page still comes straight from the server, so clients always see the latest.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
