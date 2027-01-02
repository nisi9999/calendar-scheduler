// 画面のファイルを端末に保存し、すぐに開けるように（圏外でも開けるように）します。
// 予定・To Do・メモの中身はここでは扱いません。

// 公開時にコミット番号へ自動で置き換わります。番号が変わると新しいファイルに入れ替わります。
const VERSION = '__VERSION__';
// 同じ github.io にある別のアプリの保存分を消さないよう、名前の頭でこのアプリの分を見分けます。
const PREFIX = 'calendar-scheduler-';
const CACHE = PREFIX + VERSION;

// ファイルを増やしたらここにも足します（足し忘れると tests/sw.test.js が失敗します）。
const FILES = [
  './',
  'index.html',
  'privacy.html',
  'styles.css',
  'theme.js',
  'manifest.webmanifest',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'src/app.js',
  'src/auth.js',
  'src/config.js',
  'src/data.js',
  'src/memos.js',
  'src/photoStore.js',
  'src/scheduling.js',
  'src/settings.js',
  'src/google/api.js',
  'src/google/calendar.js',
  'src/google/ocr.js',
  'src/google/sheets.js',
  'src/logic/agenda.js',
  'src/logic/alerts.js',
  'src/logic/busy.js',
  'src/logic/calendarRange.js',
  'src/logic/editable.js',
  'src/logic/claudeRequest.js',
  'src/logic/eventBody.js',
  'src/logic/eventDrag.js',
  'src/logic/freeSlots.js',
  'src/logic/overlap.js',
  'src/logic/panes.js',
  'src/logic/period.js',
  'src/logic/photoText.js',
  'src/logic/recurrence.js',
  'src/logic/series.js',
  'src/logic/swipe.js',
  'src/logic/themes.js',
  'src/logic/time.js',
  'src/logic/todoEvents.js',
  'src/logic/todoGroups.js',
  'src/logic/todoRows.js',
  'src/logic/week.js',
  'src/ui/askClaude.js',
  'src/ui/calendarView.js',
  'src/ui/confirm.js',
  'src/ui/dom.js',
  'src/ui/dragTodo.js',
  'src/ui/eventForm.js',
  'src/ui/eventDrag.js',
  'src/ui/eventSave.js',
  'src/ui/eventsView.js',
  'src/ui/format.js',
  'src/ui/freeView.js',
  'src/ui/groupDialog.js',
  'src/ui/memoView.js',
  'src/ui/monthGrid.js',
  'src/ui/notice.js',
  'src/ui/photoDialog.js',
  'src/ui/settingsView.js',
  'src/ui/shrinkPhoto.js',
  'src/ui/sideEvents.js',
  'src/ui/swipePages.js',
  'src/ui/themeCard.js',
  'src/ui/timeDialog.js',
  'src/ui/timeGrid.js',
  'src/ui/todoView.js',
];
const CACHED_URLS = new Set(FILES.map((file) => new URL(file, self.registration.scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // ブラウザが覚えている古いファイルを使わず、必ず最新のものを取りに行きます。
    await cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  url.search = '';
  url.hash = '';
  // 画面のファイル以外（Googleやログイン用サーバーとの通信）には手を出しません。
  if (event.request.method !== 'GET' || !CACHED_URLS.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(url.href)) ?? fetch(event.request);
  })());
});
