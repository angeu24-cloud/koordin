// KOORDIN — service worker : l'application s'ouvre même avec un réseau faible.
// Les fichiers de l'application sont mis en cache ; les données viennent toujours de Supabase.
const CACHE = 'koordin-v386';
const FICHIERS = ['./', 'index.html', 'styles.min.css?v=386', 'app.min.js?v=386', 'config.js?v=386', 'vendor/supabase.js', 'icon.svg', 'icon-192.png', 'badge-96.png', 'manifest.webmanifest', 'version.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const mettreEnCache = (req, rep) => { if (rep && rep.ok) { const copie = rep.clone(); caches.open(CACHE).then((c) => c.put(req, copie)); } return rep; };
// Réseau avec délai : au-delà, on montre la version gardée sur le téléphone
const reseauAvecDelai = (req, ms) => new Promise((ok, ko) => {
  const t = setTimeout(() => ko(new Error('lent')), ms);
  fetch(req, { cache: 'no-cache' }).then((r) => { clearTimeout(t); ok(r); }, (e) => { clearTimeout(t); ko(e); });
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // « Partager vers KOORDIN » (depuis WhatsApp ou la galerie) : on garde les fichiers, puis on ouvre la page de partage
  if (e.request.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/partage')) {
    e.respondWith((async () => {
      try {
        const fd = await e.request.formData();
        const cache = await caches.open('koordin-partage');
        for (const k of await cache.keys()) await cache.delete(k);
        const texte = [fd.get('title'), fd.get('text'), fd.get('url')].filter(Boolean).join(' ').trim();
        const fichiers = fd.getAll('fichiers').filter((f) => f && f.size);
        let i = 0;
        for (const f of fichiers) await cache.put(`./partage-fichier?n=${i++}&nom=${encodeURIComponent(f.name || '')}`, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream' } }));
        if (texte) await cache.put(`./partage-texte?texte=${encodeURIComponent(texte.slice(0, 2000))}`, new Response(''));
      } catch (err) { /* rien : la page de partage dira qu'il n'y a rien */ }
      return Response.redirect('./#/partage', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Les vidéos du guide sont lues directement (trop lourdes pour le cache)
  if (/\/guide-[a-z]+\.(mp4|jpg)$/.test(url.pathname)) return;
  // Le numéro de version : toujours demandé au réseau (même lent), le cache seulement sans réseau
  if (/\/version\.json$/.test(url.pathname)) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }).then((r) => mettreEnCache(e.request, r)).catch(() => caches.match(e.request)));
    return;
  }
  const page = e.request.mode === 'navigate' || /\/(index\.html)?$/.test(url.pathname);
  if (page) {
    // La page d'accueil et le numéro de version : réseau d'abord (3 s), sinon cache
    const reseau = fetch(e.request, { cache: 'no-cache' }).then((r) => mettreEnCache(e.request, r));
    e.respondWith(reseauAvecDelai(e.request, 3000).then((r) => mettreEnCache(e.request, r))
      .catch(() => caches.match(e.request).then((r) => r || reseau).catch(() => caches.match('index.html'))));
    return;
  }
  // Fichiers de l'application (versionnés) : cache d'abord, c'est instantané ; sinon réseau puis cache
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((rep) => mettreEnCache(e.request, rep))));
});

// ─── Notifications (même quand KOORDIN est fermé) ───
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { corps: e.data && e.data.text() }; }
  const appel = /^#\/appel\//.test(d.lien || '');
  e.waitUntil((async () => {
    // Fin de la sonnerie : on retire la notification d'appel (et on dit « manqué » s'il le faut)
    if (d.type === 'annuler' || d.type === 'manque') {
      (await self.registration.getNotifications({ tag: 'appel' })).forEach((n) => n.close());
      if (d.type === 'manque') await self.registration.showNotification(d.titre || '📞 Appel manqué', { body: d.corps || '', icon: 'icon-192.png', badge: 'badge-96.png', tag: 'appel-manque', data: { lien: '#/appels' }, lang: 'fr' });
      return;
    }
    const fenetres = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // KOORDIN est ouvert et visible : l'application fait sonner elle-même
    const visibles = fenetres.filter((c) => c.visibilityState === 'visible');
    if (visibles.length) { if (appel) visibles.forEach((c) => c.postMessage({ type: 'koordin-appel', lien: d.lien })); return; }
    await self.registration.showNotification(d.titre || 'KOORDIN', {
      body: d.corps || '',
      icon: 'icon-192.png',
      badge: 'badge-96.png',
      tag: appel ? 'appel' : d.tag || undefined,
      renotify: appel || !!d.tag,
      requireInteraction: appel || !!d.urgent,
      vibrate: appel ? [1000, 500, 1000, 500, 1000, 500, 1000] : d.urgent ? [400, 200, 400, 200, 800] : [120, 60, 120],
      actions: appel ? [{ action: 'repondre', title: '📞 Répondre' }, { action: 'refuser', title: '✕ Refuser' }] : [],
      data: { lien: d.lien || '#/dashboard', appel },
      lang: 'fr',
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const lien = data.appel && e.action === 'refuser' ? `${data.lien}~non` : data.lien || '#/dashboard';
  e.waitUntil((async () => {
    const fenetres = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const ouverte = fenetres.find((c) => c.url.startsWith(self.registration.scope));
    if (ouverte) { await ouverte.focus(); ouverte.postMessage({ type: 'koordin-aller', lien }); return; }
    await self.clients.openWindow(new URL(lien, self.registration.scope).href);
  })());
});
