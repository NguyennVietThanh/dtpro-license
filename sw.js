/* sw.js - cho app chạy KHÔNG CẦN MẠNG sau lần mở đầu. Đổi CACHE (cùng APP_VERSION trong lic.js)
 * mỗi lần sửa app để iPhone nạp bản mới. */
var CACHE = 'dtpro-key-1.0.0';
var FILES = ['./', 'index.html', 'app.css', 'lic.js', 'app.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png'];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    // Từng file một: thiếu icon cũng không làm hỏng cả bộ nhớ đệm.
    return Promise.all(FILES.map(function (f) { return cache.add(f).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  event.respondWith(caches.match(event.request, { ignoreSearch: true }).then(function (hit) {
    return hit || fetch(event.request);
  }));
});
