// Dedicated Service Worker for BD Admin Panel PWA (Scope: /admin)
// Strict security: NEVER caches /api/*, tokens, private user data, financial records, or dynamic Admin HTML.

const ADMIN_CACHE = "bd-admin-pwa-v1.0.0";
const ADMIN_OFFLINE_PAGE = "/admin-offline.html";
const ADMIN_STATIC_PRECACHE = [
  ADMIN_OFFLINE_PAGE,
  "/admin-icon-192.png",
  "/admin-icon-512.png",
];

const deliveredAdminNotifTags = new Set();

function rememberAdminTag(key) {
  if (!key) return;
  deliveredAdminNotifTags.add(key);
  if (deliveredAdminNotifTags.size > 200) {
    const first = deliveredAdminNotifTags.values().next().value;
    if (first) deliveredAdminNotifTags.delete(first);
  }
}

async function clearAllAdminCaches() {
  try {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith("bd-admin-pwa-"))
        .map((name) => caches.delete(name))
    );
  } catch (e) {}
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(ADMIN_CACHE)
      .then((cache) => cache.addAll(ADMIN_STATIC_PRECACHE))
      .catch(() => {})
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => name.startsWith("bd-admin-pwa-") && name !== ADMIN_CACHE)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (event.data.type === "ADMIN_CLEAR_CACHE") {
    event.waitUntil(clearAllAdminCaches());
  } else if (event.data.type === "SHOW_STATUSBAR_NOTIFICATION") {
    const title = event.data.title || "BD Admin Panel";
    const body = event.data.message || "";
    const linkTab = event.data.linkTab || "deposits";
    const notifId = event.data.id || `admin-sw-${Date.now()}`;
    const notifTag = String(notifId).startsWith("notif-") ? String(notifId) : `notif-${notifId}`;

    const fullOptions = {
      body,
      icon: `${self.location.origin}/admin-icon-192.png`,
      badge: `${self.location.origin}/badge.png`,
      vibrate: [250, 100, 250],
      tag: notifTag,
      renotify: true,
      requireInteraction: true,
      silent: false,
      data: {
        id: String(notifId),
        url: `/admin?adminTab=${encodeURIComponent(linkTab)}`,
        linkTab,
        category: event.data.category || undefined,
        audience: "admin",
        appPackage: "com.bdesportsms.admin",
        openInApp: true,
        allowInAdmin: true,
      },
    };

    event.waitUntil(
      self.registration.getNotifications({ tag: notifTag }).then((existing) => {
        if (existing && existing.length > 0) {
          rememberAdminTag(notifTag);
          return;
        }
        rememberAdminTag(notifTag);
        return self.registration.showNotification(title, fullOptions).catch(() =>
          self.registration.showNotification(title, {
            body,
            icon: `${self.location.origin}/admin-icon-192.png`,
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

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) {
    return;
  }

  // NEVER intercept or cache API requests, auth endpoints, dev modules, or sensitive endpoints
  if (
    reqUrl.pathname.startsWith("/api/") ||
    reqUrl.pathname.startsWith("/auth/") ||
    reqUrl.pathname.startsWith("/__/auth") ||
    reqUrl.pathname.startsWith("/src/") ||
    reqUrl.pathname.startsWith("/@") ||
    reqUrl.pathname.startsWith("/node_modules/")
  ) {
    return;
  }

  const isAdminNavigation =
    event.request.mode === "navigate" ||
    reqUrl.pathname === "/admin" ||
    reqUrl.pathname.startsWith("/admin/");

  if (isAdminNavigation) {
    // Network-ONLY for Admin HTML pages (never cache dynamic Admin HTML/session state);
    // offline falls back strictly to static non-sensitive admin-offline.html.
    event.respondWith(
      fetch(event.request).catch(async () => {
        const cache = await caches.open(ADMIN_CACHE);
        const offlineResp = await cache.match(ADMIN_OFFLINE_PAGE);
        return (
          offlineResp ||
          new Response("Admin Panel Offline", {
            status: 503,
            headers: { "Content-Type": "text/plain" },
          })
        );
      })
    );
    return;
  }

  // Static hashed Vite JS/CSS bundles only (strict MIME & no-redirect validation)
  if (reqUrl.pathname.startsWith("/assets/") && /\.(js|mjs|cjs|css)$/i.test(reqUrl.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ADMIN_CACHE);
        try {
          const networkResp = await fetch(event.request);
          if (networkResp.status === 404) {
            cache.delete(event.request).catch(() => {});
            return networkResp;
          }
          const contentType = (networkResp.headers.get("content-type") || "").toLowerCase();
          if (
            networkResp.status === 200 &&
            !networkResp.redirected &&
            !contentType.includes("text/html") &&
            (contentType.includes("javascript") || contentType.includes("text/css"))
          ) {
            cache.put(event.request, networkResp.clone()).catch(() => {});
          }
          return networkResp;
        } catch (err) {
          const cachedResp = await cache.match(event.request);
          if (cachedResp) {
            const cachedType = (cachedResp.headers.get("content-type") || "").toLowerCase();
            if (!cachedType.includes("text/html")) {
              return cachedResp;
            }
          }
          return new Response("Asset unavailable offline", {
            status: 504,
            headers: { "Content-Type": "text/plain" },
          });
        }
      })()
    );
    return;
  }

  // Static Admin icons/offline shell only
  if (
    reqUrl.pathname === ADMIN_OFFLINE_PAGE ||
    /^\/admin-icon-(192|512)\.png$/i.test(reqUrl.pathname) ||
    reqUrl.pathname === "/badge.png"
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ADMIN_CACHE);
        const cachedResp = await cache.match(event.request);
        if (cachedResp) return cachedResp;
        try {
          const networkResp = await fetch(event.request);
          const contentType = (networkResp.headers.get("content-type") || "").toLowerCase();
          if (networkResp.ok && !contentType.includes("text/html")) {
            cache.put(event.request, networkResp.clone()).catch(() => {});
          }
          return networkResp;
        } catch (err) {
          return new Response("", { status: 408, statusText: "Offline" });
        }
      })()
    );
  }
});

self.addEventListener("push", function (event) {
  let data = { title: "BD Admin Panel", body: "নতুন অ্যাডমিন নোটিফিকেশন", linkTab: "deposits" };
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data.body = event.data.text();
    }
  }

  const isAdminPush = Boolean(data && (data.audience === "admin" || data.appPackage === "com.bdesportsms.admin"));
  if (!isAdminPush || !data.allowInAdmin) {
    return;
  }

  const rawId = data.id || data.tag;
  const notifTag = rawId ? (String(rawId).startsWith("notif-") ? String(rawId) : `notif-${rawId}`) : `admin-push-${Date.now()}`;
  if (deliveredAdminNotifTags.has(notifTag)) {
    return;
  }

  const notifTitle = data.title || "BD Admin Panel";
  const notifBody = data.body || data.message || "নতুন আপডেট দেখুন";
  const resolvedLinkTab = data.linkTab || "deposits";
  const resolvedUrl = `/admin?adminTab=${encodeURIComponent(resolvedLinkTab)}`;

  const options = {
    body: notifBody,
    icon: `${self.location.origin}/admin-icon-192.png`,
    badge: `${self.location.origin}/badge.png`,
    vibrate: [250, 100, 250],
    tag: notifTag,
    renotify: true,
    requireInteraction: true,
    timestamp: Date.now(),
    silent: false,
    data: {
      id: rawId ? String(rawId).replace(/^notif-/, "") : notifTag,
      url: resolvedUrl,
      linkTab: resolvedLinkTab,
      category: data.category || undefined,
      audience: "admin",
      appPackage: "com.bdesportsms.admin",
      openInApp: true,
      allowInAdmin: true,
    },
    actions: [{ action: "open_admin", title: "🔐 ওপেন অ্যাডমিন" }],
  };

  event.waitUntil(
    self.registration.getNotifications({ tag: notifTag }).then(function (existing) {
      if (existing && existing.length > 0) {
        rememberAdminTag(notifTag);
        return;
      }
      rememberAdminTag(notifTag);
      return self.registration.showNotification(notifTitle, options).catch(function () {
        return self.registration.showNotification(notifTitle, {
          body: notifBody,
          icon: `${self.location.origin}/admin-icon-192.png`,
          badge: `${self.location.origin}/badge.png`,
          tag: notifTag,
          renotify: false,
          data: options.data,
        });
      });
    })
  );
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  const notifData = event.notification.data || {};
  const linkTab = notifData.linkTab ? String(notifData.linkTab) : "deposits";
  const clickedNotifId = notifData.id ? String(notifData.id) : (event.notification.tag || "");
  const targetPath = `/admin?adminTab=${encodeURIComponent(linkTab)}`;
  const launchPath = `/admin?adminTab=${encodeURIComponent(linkTab)}&from_notif=1${clickedNotifId ? `&notif_id=${encodeURIComponent(clickedNotifId)}` : ""}`;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clientList) {
      const adminClients = clientList.filter(function (c) {
        try {
          const u = new URL(c.url);
          return c.url.indexOf(self.location.origin) === 0 && u.pathname.startsWith("/admin");
        } catch (e) {
          return false;
        }
      });

      if (adminClients.length > 0) {
        const targetClient =
          adminClients.find(function (c) {
            return c.focused || c.visibilityState === "visible";
          }) || adminClients[0];

        try {
          targetClient.postMessage({
            type: "ADMIN_NAVIGATE_TAB",
            tab: linkTab,
            notifId: clickedNotifId,
            url: targetPath,
            appPackage: "com.bdesportsms.admin",
          });
        } catch (e) {}

        if ("focus" in targetClient && typeof targetClient.focus === "function") {
          return targetClient.focus().catch(function () {
            return targetClient;
          });
        }
        return targetClient;
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(new URL(launchPath, self.location.origin).href);
      }
    })
  );
});
