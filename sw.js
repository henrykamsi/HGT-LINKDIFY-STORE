// HGT Linkdify Store service worker: download progress + Sendly push notifications
const jobs = new Map();
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('message', e => {
  const m = e.data || {};
  if (m.type === 'dl-job') { jobs.set(m.token, { ...m, ctrl: new AbortController() }); e.ports[0]?.postMessage('ready'); }
  if (m.type === 'dl-cancel') { jobs.get(m.token)?.ctrl.abort(); jobs.delete(m.token); }
});

async function tell(job, type, extra) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  all.forEach(c => c.postMessage({ type, id: job.id, token: job.token, ...extra }));
}

async function stream(job, finished) {
  try {
    const res = await fetch(job.url, { signal: job.ctrl.signal });
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    const length = Number(res.headers.get('content-length')) || 0;
    const total = length || job.size || 0;
    const reader = res.body.getReader();
    let received = 0, last = 0;
    const end = (type) => { jobs.delete(job.token); tell(job, type).finally(finished); };
    const body = new ReadableStream({
      async pull(out) {
        try {
          const { done, value } = await reader.read();
          if (done) { out.close(); end('dl-done'); return; }
          out.enqueue(value);
          received += value.length;
          if (Date.now() - last > 150 || received === total) { last = Date.now(); tell(job, 'dl-progress', { received, total }); }
        } catch (err) { out.error(err); end(job.ctrl.signal.aborted ? 'dl-cancelled' : 'dl-error'); }
      },
      cancel() { job.ctrl.abort(); end('dl-cancelled'); }
    });
    const headers = {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="' + job.name + '"'
    };
    if (length) headers['Content-Length'] = String(length);
    return new Response(body, { headers });
  } catch (err) {
    jobs.delete(job.token); await tell(job, 'dl-error'); finished();
    return new Response('Download failed', { status: 502 });
  }
}

self.addEventListener('fetch', e => {
  const found = new URL(e.request.url).pathname.match(/\/__dl\/([a-z0-9]+)$/);
  if (!found) return;
  const job = jobs.get(found[1]);
  if (!job) return;
  let finished;
  e.waitUntil(new Promise(r => { finished = r; }));
  e.respondWith(stream(job, finished));
});

self.addEventListener('push', e => {
  let n = { title: 'HGT Linkdify Store', body: 'You have a new update.', data: { url: '/' } };
  if (e.data) { try { n = { ...n, ...e.data.json() }; } catch { n.body = e.data.text(); } }
  e.waitUntil(self.registration.showNotification(n.title, { body: n.body, icon: n.icon, badge: n.badge, data: n.data, tag: 'hgt-store', renotify: true }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow(e.notification.data?.url || '/'));
});
