const prefix = 'jxnu-timetable-' + self.registration.scope + '-';
const cacheName = prefix + 'a8cae7efc85e3c98';
const files = [
  "index.html",
  "icon-192.png",
  "icon-512.png",
  "manifest.webmanifest",
  "src/styles/schedule.css",
  "src/data/schedule.js",
  "src/schedule-model.js",
  "src/semester-model.js",
  "src/course-backup.js",
  "src/course-store.js",
  "src/calendar-export.js",
  "src/download-file.js",
  "src/course-editor.js",
  "src/backup-dialog.js",
  "src/semester-dialog.js",
  "src/workspace.js",
  "src/preferences.js",
  "src/planning.js",
  "src/archive.js",
  "src/insights.js",
  "src/cards.js",
  "src/panel.js",
  "src/app.js"
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (event.request.mode === 'navigate') { url.search = ''; url.hash = ''; }
  if (url.href === self.registration.scope) url.pathname += 'index.html';
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(url.href)) || fetch(event.request)));
});
self.addEventListener('message',event=>{
  if(event.data==='activate') event.waitUntil(self.skipWaiting());
});
