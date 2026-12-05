// This is the "Offline page" service worker
// Version: 2.4.7 (Updated for PWABuilder Push Notification compliance & Android WebView /admin safety; supersedes bd-esports-ms-cache-v2.4.6)
try {
  importScripts('https://storage.googleapis.com/workbox-cdn/releases/5.1.2/workbox-sw.js');
} catch (e) {}

const CACHE = "bd-esports-ms-cache-v2.7.0";

// The offline fallback page (absolute path for /admin compatibility)
const offlineFallbackPage = "/offline.html";

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (event.data.type === "SHOW_STATUSBAR_NOTIFICATION") {
    const title = event.data.title || "BD ESPORTS MS";
    const body = event.data.message || "";
    const linkTab = event.data.linkTab || "play";
    const notifId = event.data.id || `sw-msg-${Date.now()}`;
    const allowInAdmin = Boolean(event.data.allowInAdmin);
    const fullOptions = {
      body,
      icon: `${self.location.origin}/bdesports_icon.png`,
      badge: `${self.location.origin}/badge.png`,
      vibrate: [300, 120, 300, 120, 400],
      tag: `notif-${notifId}`,
      renotify: true,
      requireInteraction: true,
      silent: false,
      data: {
        url: linkTab ? `/?tab=${linkTab}` : "/",
        linkTab,
        appPackage: "com.bdesportsms.bdesportsms",
        openInApp: true,
        allowInAdmin,
      },
    };
    event.waitUntil(
      self.registration.showNotification(title, fullOptions).catch(() =>
        self.registration.showNotification(title, {
          body,
          icon: `${self.location.origin}/bdesports_icon.png`,
          badge: `${self.location.origin}/badge.png`,
          tag: `notif-${notifId}`,
          renotify: true,
        })
      )
    );
  }
});

self.addEventListener('install', async (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => {
        return cache.addAll([
          offlineFallbackPage
        ]);
      })
      .catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((cacheName) => cacheName !== CACHE && !cacheName.startsWith('bd-admin-pwa-'))
          .map((cacheName) => caches.delete(cacheName))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const reqUrl = new URL(event.request.url);
  if (reqUrl.pathname.startsWith('/api/')) return;

  const isNavigation =
    event.request.mode === 'navigate' ||
    reqUrl.pathname === '/' ||
    reqUrl.pathname === '/index.html' ||
    reqUrl.pathname === '/admin' ||
    reqUrl.pathname.startsWith('/admin/');

  if (isNavigation) {
    event.respondWith((async () => {
      try {
        const networkResp = await fetch(event.request);
        if (networkResp && networkResp.ok) {
          const cache = await caches.open(CACHE);
          cache.put('/index.html', networkResp.clone()).catch(() => {});
        }
        return networkResp;
      } catch (error) {
        const cache = await caches.open(CACHE);
        const cachedIndex = await cache.match('/index.html');
        if (cachedIndex) {
          return cachedIndex;
        }
        const cachedResp = await cache.match(offlineFallbackPage);
        return cachedResp || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })());
  } else if (
    reqUrl.origin === self.location.origin &&
    (
      /\.(js|mjs|cjs|ts|tsx|jsx|css)$/i.test(reqUrl.pathname) ||
      reqUrl.pathname.startsWith('/src/') ||
      reqUrl.pathname.startsWith('/@') ||
      reqUrl.pathname.startsWith('/node_modules/')
    )
  ) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const networkResp = await fetch(event.request, { cache: 'no-store' });
        const contentType = (networkResp.headers.get('content-type') || '').toLowerCase();
        if (networkResp.ok && !contentType.includes('text/html')) {
          if (!reqUrl.pathname.startsWith('/src/') && !reqUrl.pathname.startsWith('/@')) {
            cache.put(event.request, networkResp.clone()).catch(() => {});
          }
          return networkResp;
        }
      } catch (e) {}
      const cachedResp = await cache.match(event.request);
      if (cachedResp) {
        const cachedType = (cachedResp.headers.get('content-type') || '').toLowerCase();
        if (!cachedType.includes('text/html')) {
          return cachedResp;
        }
      }
      return fetch(event.request);
    })());
  } else if (
    (reqUrl.origin === self.location.origin && /\.(png|jpg|jpeg|svg|webp|gif|ico|woff2?|ttf|eot)$/i.test(reqUrl.pathname)) ||
    event.request.url.includes('fonts.googleapis.com') ||
    event.request.url.includes('fonts.gstatic.com')
  ) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cachedResp = await cache.match(event.request);
      if (cachedResp) {
        return cachedResp;
      }
      try {
        const networkResp = await fetch(event.request);
        const contentType = (networkResp.headers.get('content-type') || '').toLowerCase();
        if (networkResp.ok && !contentType.includes('text/html')) {
          cache.put(event.request, networkResp.clone()).catch(() => {});
        }
        return networkResp;
      } catch (error) {
        return new Response('', { status: 408, statusText: 'Offline' });
      }
    })());
  }
});

// Background Sync (API sync is handled by the authenticated client runtime via getBaseApiUrl)
self.addEventListener('sync', function (event) {
  console.log('[PWA Builder] Background sync triggered:', event.tag);
});

// Periodic Sync (API sync is handled by the authenticated client runtime via getBaseApiUrl)
self.addEventListener('periodicsync', function (event) {
  console.log('[PWA Builder] Periodic sync triggered:', event.tag);
});

// Push Notifications — Always display on Home Screen & Lock Screen for subscribed User App devices
self.addEventListener('push', function (event) {
  console.log('[PWABuilder SW Push Event] Push event received at:', new Date().toISOString(), event);
  let data = { title: 'BD ESPORTS MS', body: 'নতুন আপডেট মেসেজ এসেছে!', linkTab: 'play' };
  if (event.data) {
    try {
      data = event.data.json();
      console.log('[PWABuilder SW Push Event] Successfully parsed push JSON payload:', data);
    } catch (e) {
      data.body = event.data.text();
      console.log('[PWABuilder SW Push Event] Push text payload (non-JSON):', data.body);
    }
  } else {
    console.warn('[PWABuilder SW Push Event] Push event received with empty event.data');
  }

  const isAdminPush = Boolean(data && (data.audience === 'admin' || data.appPackage === 'com.bdesportsms.admin'));
  if (isAdminPush && !data.allowInAdmin) {
    return;
  }

  const pushIcon = data.icon ? (data.icon.startsWith('http') ? data.icon : `${self.location.origin}${data.icon}`) : `${self.location.origin}/bdesports_icon.png`;
  const pushBadge = data.badge ? (data.badge.startsWith('http') ? data.badge : `${self.location.origin}${data.badge}`) : `${self.location.origin}/badge.png`;
  const pushImage = data.image && !data.image.includes('bdesports_icon') && !data.image.includes('badge.png')
    ? (data.image.startsWith('http') ? data.image : `${self.location.origin}${data.image}`)
    : undefined;
  const rawId = data.tag || data.id;
  const notifTag = rawId ? (String(rawId).startsWith('notif-') ? String(rawId) : `notif-${rawId}`) : `push-${Date.now()}`;
  const notifTitle = data.title || 'BD ESPORTS MS';
  const notifBody = data.body || data.message || 'নতুন আপডেট চেক করুন!';
  const resolvedLinkTab = isAdminPush
    ? (data.linkTab || 'deposits')
    : (data.linkTab === 'shop_orders' ? 'shop' : (data.linkTab || 'play'));
  const resolvedOpenOrders = !isAdminPush && Boolean(
    data.openOrders === true ||
    data.openOrders === 'true' ||
    data.linkTab === 'shop_orders' ||
    (data.linkTab === 'shop' && (data.category === 'shop' || /টপ-আপ|ডায়মন্ড|অর্ডার|ভাউচার/.test(`${notifTitle} ${notifBody}`)))
  );
  const resolvedUrl = isAdminPush
    ? `/admin?adminTab=${encodeURIComponent(resolvedLinkTab)}`
    : (resolvedOpenOrders ? '/?tab=shop&open_orders=1' : (data.linkTab ? `/?tab=${resolvedLinkTab}` : '/'));

  const options = {
    body: notifBody,
    icon: pushIcon,
    badge: pushBadge,
    ...(pushImage ? { image: pushImage } : {}),
    vibrate: [300, 120, 300, 120, 400],
    tag: notifTag,
    renotify: true,
    requireInteraction: true,
    data: {
      url: resolvedUrl,
      linkTab: resolvedLinkTab,
      openOrders: resolvedOpenOrders,
      category: data.category || undefined,
      audience: isAdminPush ? 'admin' : 'user',
      appPackage: data.appPackage || (isAdminPush ? 'com.bdesportsms.admin' : 'com.bdesportsms.bdesportsms'),
      openInApp: true,
      allowInAdmin: Boolean(data.allowInAdmin)
    },
    actions: [
      { action: 'open_app', title: '📱 ওপেন করুন' }
    ]
  };

  event.waitUntil(
    self.registration.showNotification(notifTitle, options).catch(function () {
      return self.registration.showNotification(notifTitle, {
        body: notifBody,
        icon: pushIcon,
        badge: pushBadge,
        tag: notifTag,
        renotify: true,
        data: options.data,
      });
    })
  );
});

// Notification Click Handler — Routes strictly to matching App audience (Admin -> /admin, User -> /)
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const notifData = event.notification.data || {};
  const isAdminNotif = notifData.audience === 'admin' || notifData.appPackage === 'com.bdesportsms.admin';
  const rawLinkTab = notifData.linkTab ? String(notifData.linkTab) : (isAdminNotif ? 'deposits' : 'play');
  const openOrders = !isAdminNotif && Boolean(
    notifData.openOrders === true ||
    notifData.openOrders === 'true' ||
    rawLinkTab === 'shop_orders' ||
    (rawLinkTab === 'shop' && (notifData.category === 'shop' || /টপ-আপ|ডায়মন্ড|অর্ডার|ভাউচার/.test(`${event.notification.title || ''} ${event.notification.body || ''}`)))
  );
  const linkTab = !isAdminNotif && rawLinkTab === 'shop_orders' ? 'shop' : rawLinkTab;
  const targetPath = isAdminNotif
    ? `/admin?adminTab=${encodeURIComponent(linkTab)}`
    : (openOrders ? '/?tab=shop&open_orders=1' : (linkTab ? `/?tab=${encodeURIComponent(linkTab)}` : '/'));
  const launchPath = isAdminNotif
    ? `/admin?adminTab=${encodeURIComponent(linkTab)}&from_notif=1`
    : (openOrders
      ? '/?tab=shop&open_orders=1&from_notif=1'
      : (linkTab ? `/?tab=${encodeURIComponent(linkTab)}&from_notif=1` : '/?from_notif=1'));
  const targetUrl = new URL(targetPath, self.location.origin).href;
  const launchUrl = new URL(launchPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      const sameOriginClients = clientList.filter(function (c) {
        return c && typeof c.url === 'string' && c.url.indexOf(self.location.origin) === 0;
      });

      const candidateClients = sameOriginClients.filter(function (c) {
        try {
          const u = new URL(c.url);
          const isAdminWin = u.pathname.startsWith('/admin') || u.hash.includes('admin') || u.search.includes('panel=admin');
          return isAdminNotif ? isAdminWin : !isAdminWin;
        } catch (e) {
          return !isAdminNotif;
        }
      });

      if (candidateClients.length > 0) {
        const targetClient =
          candidateClients.find(function (c) { return c.focused || c.visibilityState === 'visible'; }) ||
          candidateClients[0];

        try {
          targetClient.postMessage({
            type: isAdminNotif ? 'ADMIN_NAVIGATE_TAB' : 'NAVIGATE_TAB',
            tab: linkTab,
            openOrders: openOrders,
            url: targetPath,
            appPackage: isAdminNotif ? 'com.bdesportsms.admin' : 'com.bdesportsms.bdesportsms',
          });
        } catch (e) {}

        if ('navigate' in targetClient && typeof targetClient.navigate === 'function') {
          try {
            const currentUrl = new URL(targetClient.url);
            if (!isAdminNotif && currentUrl.pathname.startsWith('/admin')) {
              targetClient.navigate(targetUrl).catch(function () {});
            }
          } catch (e) {}
        }

        if ('focus' in targetClient && typeof targetClient.focus === 'function') {
          return targetClient.focus().catch(function () {
            return targetClient;
          });
        }
        return targetClient;
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(launchUrl).catch(function () {
          return self.clients.openWindow(targetPath);
        });
      }
    })
  );
});

