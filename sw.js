/* AGC Connect service worker: keeps the app and the Ask Pastor Santosh data on the phone so they open fast and work with weak or no internet. */
const SHELL = 'agc-shell-v2', DATA = 'agc-data-v1';
const BIG = /\/data\/(bible-web|step|strongs|topics|themes|ask|i18n)\.json$|\/data\/dict\/[a-z]\.json$/;
self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil((async () => { for (const k of await caches.keys()) if (![SHELL, DATA].includes(k)) await caches.delete(k); await self.clients.claim(); })());
});
const put = (c, r, res) => { if (res && res.ok) c.put(r, res.clone()); return res; };
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  if (BIG.test(u.pathname)) { // big, rarely changing data: cache first, refresh in the background
    e.respondWith((async () => {
      const c = await caches.open(DATA), hit = await c.match(r);
      const net = fetch(r).then(res => put(c, r, res)).catch(() => null);
      return hit || (await net) || new Response('', { status: 504 });
    })());
    return;
  }
  if (u.pathname.includes('/prayer/')) return; // the Prayer Chain always comes straight from the network
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    // Files with a version tag (app.js?v=..., style.css?v=...) never change: use the saved copy.
    if (u.searchParams.has('v')) { const hit = await c.match(r); if (hit) return hit; try { return put(c, r, await fetch(r)); } catch (err) { return new Response('', { status: 504 }); } }
    const net = fetch(r).then(res => put(c, r, res)).catch(() => null);
    const hit = await c.match(r) || (r.mode === 'navigate' ? await c.match('./') || await c.match('index.html') : null);
    if (!hit) return (await net) || new Response('', { status: 504 });
    // The page itself: use the network if it answers within 2 seconds (so new versions show), else the saved copy.
    if (r.mode === 'navigate') return (await Promise.race([net, new Promise(res => setTimeout(() => res(null), 2000))])) || hit;
    // Small data files: saved copy at once, refreshed in the background for next time.
    e.waitUntil(net);
    return hit;
  })());
});
