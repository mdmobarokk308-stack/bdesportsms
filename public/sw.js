// This is the "Offline page" service worker
// Version: 2.4.7 (Android WebView /admin safe routing & automatic stale cache invalidation; supersedes bd-esports-ms-cache-v2.4.6)
try {
  importScripts('https://storage.googleapis.com/workbox-cdn/releases/5.1.2/workbox-sw.js');
} catch (e) {}

const CACHE = "bd-esports-ms-cache-v2.7.1";

// Track recently delivered notification tags & content keys in SW memory to block duplicate pushes
const deliveredNotifTags = new Set();

function rememberDeliveredTag(key) {
  if (!key) return;
  deliveredNotifTags.add(key);
  if (deliveredNotifTags.size > 200) {
    const first = deliveredNotifTags.values().next().value;
    if (first) deliveredNotifTags.delete(first);
  }
}

// The offline fallback page (absolute path for /admin compatibility)
const offlineFallbackPage = "/offline.html";

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (event.data.type === "SHOW_STATUSBAR_NOTIFICATION") {
    const title = event.data.title || "BD ESPORTS MS";
    const body = event.data.message || "";
    const rawLinkTab = event.data.linkTab || "play";
    const openOrders = Boolean(
      event.data.openOrders ||
      rawLinkTab === "shop_orders" ||
      (rawLinkTab === "shop" && (event.data.category === "shop" || /টপ-আপ|ডায়মন্ড|অর্ডার|ভাউচার/.test(`${title} ${body}`)))
    );
    const linkTab = rawLinkTab === "shop_orders" ? "shop" : rawLinkTab;
    const notifId = event.data.id || `sw-msg-${Date.now()}`;
    const notifTag = String(notifId).startsWith("notif-") ? String(notifId) : `notif-${notifId}`;
    const contentKey = `${String(title).trim()}|${String(body).trim()}`;
    const allowInAdmin = Boolean(event.data.allowInAdmin);

    const fullOptions = {
      body,
      icon: `${self.location.origin}/bdesports_icon.png`,
      badge: `${self.location.origin}/badge.png`,
      vibrate: [300, 120, 300, 120, 400],
      tag: notifTag,
      renotify: true,
      requireInteraction: true,
      silent: false,
      data: {
        id: String(notifId),
        url: openOrders ? "/?tab=shop&open_orders=1" : (linkTab ? `/?tab=${linkTab}` : "/"),
        linkTab,
        openOrders,
        category: event.data.category || (openOrders ? "shop" : undefined),
        appPackage: "com.bdesportsms.bdesportsms",
        openInApp: true,
        allowInAdmin,
      },
    };
    event.waitUntil(
      self.registration.getNotifications({ tag: notifTag }).then((existing) => {
        if (existing && existing.length > 0) {
          rememberDeliveredTag(notifTag);
          rememberDeliveredTag(contentKey);
          return;
        }
        rememberDeliveredTag(notifTag);
        rememberDeliveredTag(contentKey);
        return self.registration.showNotification(title, fullOptions).catch(() =>
          self.registration.showNotification(title, {
            body,
            icon: `${self.location.origin}/bdesports_icon.png`,
            badge: `${self.location.origin}/badge.png`,
            tag: notifTag,
            renotify: false,
            data: fullOptions.data,
          })
        );
      })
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
  if (
    reqUrl.pathname.startsWith('/api/') ||
    reqUrl.pathname.startsWith('/src/') ||
    reqUrl.pathname.startsWith('/@') ||
    reqUrl.pathname.startsWith('/node_modules/') ||
    reqUrl.pathname === '/admin' ||
    reqUrl.pathname.startsWith('/admin/') ||
    reqUrl.pathname === '/admin-sw.js' ||
    reqUrl.pathname === '/admin.webmanifest' ||
    reqUrl.pathname === '/admin-offline.html'
  ) {
    return;
  }

  const isNavigation =
    event.request.mode === 'navigate' ||
    reqUrl.pathname === '/' ||
    reqUrl.pathname === '/index.html';

  if (isNavigation) {
    // Always Network-First for User HTML routes so Android WebView never serves stale HTML shells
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
    /\.(js|mjs|cjs|css)$/i.test(reqUrl.pathname)
  ) {
    // Fast network/cache fetch with MIME-type validation for production JS/CSS bundles
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const networkResp = await fetch(event.request);
        // If server returns 404 for missing hashed chunk, delete any stale cache and propagate 404 immediately
        if (networkResp.status === 404) {
          cache.delete(event.request).catch(() => {});
          return networkResp;
        }
        const contentType = (networkResp.headers.get('content-type') || '').toLowerCase();
        // Prevent cache poisoning: only cache genuine 200 OK unredirected JS/CSS responses
        if (
          networkResp.status === 200 &&
          !networkResp.redirected &&
          !contentType.includes('text/html') &&
          (contentType.includes('javascript') || contentType.includes('text/css'))
        ) {
          if (!reqUrl.pathname.startsWith('/src/') && !reqUrl.pathname.startsWith('/@')) {
            cache.put(event.request, networkResp.clone()).catch(() => {});
          }
          return networkResp;
        }
        return networkResp;
      } catch (e) {
        // Network failure (offline): attempt to serve previously cached valid version
        const cachedResp = await cache.match(event.request);
        if (cachedResp) {
          const cachedType = (cachedResp.headers.get('content-type') || '').toLowerCase();
          if (!cachedType.includes('text/html')) {
            return cachedResp;
          }
        }
        return new Response('Asset unavailable offline', {
          status: 504,
          statusText: 'Gateway Timeout',
          headers: { 'Content-Type': 'text/plain' },
        });
      }
    })());
  } else if (
    (reqUrl.origin === self.location.origin && /\.(png|jpg|jpeg|svg|webp|gif|ico|woff2?|ttf|eot)$/i.test(reqUrl.pathname)) ||
    event.request.url.includes('fonts.googleapis.com') ||
    event.request.url.includes('fonts.gstatic.com')
  ) {
    // Cache-first for static images & fonts only (never cache text/html fallback responses)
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

// Push Notifications — Always display once on Home Screen & Lock Screen for subscribed User App devices
self.addEventListener('push', function (event) {
  console.log('[SW Push Event] Push event received in Service Worker at:', new Date().toISOString(), event);
  let data = { title: 'BD ESPORTS MS', body: 'নতুন আপডেট মেসেজ এসেছে!', linkTab: 'play' };
  if (event.data) {
    try {
      data = event.data.json();
      console.log('[SW Push Event] Successfully parsed push JSON payload:', data);
    } catch (e) {
      data.body = event.data.text();
      console.log('[SW Push Event] Push text payload (non-JSON):', data.body);
    }
  } else {
    console.warn('[SW Push Event] Push event received with empty event.data');
  }

  const isAdminPush = Boolean(data && (data.audience === 'admin' || data.appPackage === 'com.bdesportsms.admin'));
  if (isAdminPush && !data.allowInAdmin) {
    console.log('[SW Push Event] Ignored unverified admin-audience push');
    return;
  }

  const pushIcon = data.icon ? (data.icon.startsWith('http') ? data.icon : `${self.location.origin}${data.icon}`) : `${self.location.origin}/bdesports_icon.png`;
  const pushBadge = data.badge ? (data.badge.startsWith('http') ? data.badge : `${self.location.origin}${data.badge}`) : `${self.location.origin}/badge.png`;
  const pushImage = data.image && !data.image.includes('bdesports_icon') && !data.image.includes('badge.png')
    ? (data.image.startsWith('http') ? data.image : `${self.location.origin}${data.image}`)
    : undefined;
  const rawId = data.id || data.tag;
  const notifTag = rawId ? (String(rawId).startsWith('notif-') ? String(rawId) : `notif-${rawId}`) : `push-${Date.now()}`;
  const notifTitle = data.title || 'BD ESPORTS MS';
  const notifBody = data.body || data.message || 'নতুন আপডেট চেক করুন!';
  const contentKey = `${String(notifTitle).trim()}|${String(notifBody).trim()}`;

  // If this exact push notification tag was already shown recently, ignore duplicate network packet
  if (deliveredNotifTags.has(notifTag)) {
    return;
  }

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
    timestamp: Date.now(),
    silent: false,
    data: {
      id: rawId ? String(rawId).replace(/^notif-/, '') : notifTag,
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
    self.registration.getNotifications({ tag: notifTag }).then(function (existing) {
      if (existing && existing.length > 0) {
        rememberDeliveredTag(notifTag);
        rememberDeliveredTag(contentKey);
        return;
      }
      rememberDeliveredTag(notifTag);
      rememberDeliveredTag(contentKey);

      // Notify any open client windows so performSync does not fire a second notification
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clients) {
        clients.forEach(function (client) {
          try {
            client.postMessage({
              type: 'PUSH_NOTIFICATION_DELIVERED',
              id: options.data.id,
              tag: notifTag,
              title: notifTitle,
              message: notifBody,
            });
          } catch (e) {}
        });
      }).catch(function () {});

      return self.registration.showNotification(notifTitle, options).catch(function () {
        return self.registration.showNotification(notifTitle, {
          body: notifBody,
          icon: pushIcon,
          badge: pushBadge,
          tag: notifTag,
          renotify: false,
          data: options.data,
        });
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
  const clickedNotifId = notifData.id ? String(notifData.id) : (event.notification.tag || '');

  const targetPath = isAdminNotif
    ? `/admin?adminTab=${encodeURIComponent(linkTab)}`
    : (openOrders
      ? '/?tab=shop&open_orders=1'
      : linkTab
      ? `/?tab=${encodeURIComponent(linkTab)}`
      : '/');
  const launchPath = isAdminNotif
    ? `/admin?adminTab=${encodeURIComponent(linkTab)}&from_notif=1${clickedNotifId ? `&notif_id=${encodeURIComponent(clickedNotifId)}` : ''}`
    : (openOrders
      ? `/?tab=shop&open_orders=1&from_notif=1${clickedNotifId ? `&notif_id=${encodeURIComponent(clickedNotifId)}` : ''}`
      : linkTab
      ? `/?tab=${encodeURIComponent(linkTab)}&from_notif=1${clickedNotifId ? `&notif_id=${encodeURIComponent(clickedNotifId)}` : ''}`
      : `/?from_notif=1${clickedNotifId ? `&notif_id=${encodeURIComponent(clickedNotifId)}` : ''}`);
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
            notifId: clickedNotifId,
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

