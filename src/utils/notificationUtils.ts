import { playNotificationChime } from './sound';
import {
  getAdminToken,
  getBaseApiUrl,
  getNotificationSyncEndpoints,
  getUserToken,
  registerFcmTokenRemote,
  unregisterFcmTokenRemote,
} from '../api';

export function isInsideIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch (e) {
    return true;
  }
}

export function isNativeAndroidWebView(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const win = window as any;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    if (
      win.Android ||
      win.WebIntoApp ||
      win.AndroidNotification ||
      win.APP_PACKAGE_NAME ||
      win.Capacitor?.isNativePlatform ||
      /; wv\)/i.test(ua) ||
      /Version\/\d+\.\d+\s+Chrome\/\d+/i.test(ua)
    ) {
      return true;
    }
  } catch {}
  return false;
}

export function isAdminAppContext(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const pathname = (window.location?.pathname || '').toLowerCase();
    const hash = (window.location?.hash || '').toLowerCase();
    const search = window.location?.search || '';

    let viewParam = '';
    let panelParam = '';
    let adminParam = '';
    try {
      const params = new URLSearchParams(search);
      viewParam = (params.get('view') || '').toLowerCase();
      panelParam = (params.get('panel') || '').toLowerCase();
      adminParam = (params.get('admin') || '').toLowerCase();
    } catch {
      const lowerSearch = String(search).toLowerCase();
      if (/(?:^|[?&])view=user(?:&|$)/.test(lowerSearch)) {
        viewParam = 'user';
      }
      if (/(?:^|[?&])panel=admin(?:&|$)/.test(lowerSearch)) {
        panelParam = 'admin';
      }
      if (/(?:^|[?&])admin=true(?:&|$)/.test(lowerSearch)) {
        adminParam = 'true';
      }
    }

    if (viewParam === 'user' || hash.includes('view=user')) {
      return false;
    }

    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage && sessionStorage.getItem('bd_active_panel') === 'user') {
        return false;
      }
    } catch {}

    try {
      const ua = (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '').toLowerCase();
      const win = window as any;
      const bridgePkg = String(win.Android?.getPackageName?.() || win.APP_PACKAGE_NAME || '').toLowerCase();
      if (ua.includes('com.bdesportsms.admin') || bridgePkg === 'com.bdesportsms.admin') {
        return true;
      }
    } catch {}

    if (
      pathname === '/admin' ||
      pathname.startsWith('/admin/') ||
      pathname.startsWith('/admin-') ||
      pathname.endsWith('/admin') ||
      hash.includes('admin') ||
      adminParam === 'true' ||
      panelParam === 'admin'
    ) {
      return true;
    }

    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage && sessionStorage.getItem('bd_active_panel') === 'admin') {
        return true;
      }
    } catch {}
  } catch {}
  return false;
}

export function getDetectedAppPackage(): 'com.bdesportsms.bdesportsms' | 'com.bdesportsms.admin' {
  return isAdminAppContext() ? 'com.bdesportsms.admin' : 'com.bdesportsms.bdesportsms';
}

export async function requestDeviceNotificationPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }

  // Require verified Admin session before subscribing inside Admin App context
  if (isAdminAppContext()) {
    if (!getAdminToken()) {
      return false;
    }
    if (Notification.permission === 'granted') {
      registerWebPushSubscription();
      return true;
    }
    if (isInsideIframe()) {
      return false;
    }
    if (Notification.permission !== 'denied') {
      try {
        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
          registerWebPushSubscription();
          return true;
        }
      } catch {}
    }
    return false;
  }

  if (Notification.permission === 'granted') {
    registerWebPushSubscription();
    return true;
  }

  // If inside an iframe, Chrome strictly blocks permission requests
  if (isInsideIframe()) {
    console.warn('Cannot request notification permission inside an iframe. Must open direct URL.');
    return false;
  }

  if (Notification.permission !== 'denied') {
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        registerWebPushSubscription();
        return true;
      }
      return false;
    } catch (e) {
      console.warn('Error requesting notification permission:', e);
      return false;
    }
  }

  return false;
}

export async function promptEnableStatusBarNotifications(): Promise<{ granted: boolean; message: string }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { granted: false, message: 'আপনার ব্রাউজারে সিস্টেম নোটিফিকেশন সাপোর্ট নেই।' };
  }

  if (isInsideIframe() && !isNativeAndroidWebView()) {
    // Open direct URL in a new tab ONLY when inside AI Studio preview iframe so user can allow browser notification permission
    const isDevOrPre =
      window.location.origin.includes('localhost') ||
      window.location.origin.includes('ais-dev-') ||
      window.location.origin.includes('ais-pre-');
    const directUrl = isDevOrPre
      ? 'https://bd-esports-ms-free-fire-tournament.ai.studio/'
      : window.location.href;
    window.open(directUrl, '_blank');
    return {
      granted: false,
      message: 'আইফ্রেমে পারমিশন এলাউ করা যায় না। নতুন ট্যাবে অ্যাপটি ওপেন করা হয়েছে। সেখানে Allow তে চাপ দিন।',
    };
  }

  if (Notification.permission === 'granted') {
    if (!isAdminAppContext() || getAdminToken()) {
      registerWebPushSubscription();
    }
    return { granted: true, message: 'ফোনের স্ট্যাটাস বার নোটিফিকেশন ইতিমধ্যেই অন আছে!' };
  }

  try {
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      if (!isAdminAppContext() || getAdminToken()) {
        registerWebPushSubscription();
      }
      return { granted: true, message: 'ফোনের স্ট্যাটাস বারে নোটিফিকেশন সফলভাবে এলাউ করা হয়েছে!' };
    } else {
      return {
        granted: false,
        message: 'নোটিফিকেশন ব্লক করা রয়েছে। ব্রাউজার বা ফোন সেটিংস থেকে এলাউ করুন।',
      };
    }
  } catch (err) {
    return { granted: false, message: 'পারমিশন চাওয়ার সময় সমস্যা হয়েছে।' };
  }
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerWebPushSubscription() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return;
  }

  const epochAtStart = fcmAuthEpoch;
  const isAdminCtx = isAdminAppContext() || getDetectedAppPackage() === 'com.bdesportsms.admin';
  const adminToken = isAdminCtx ? getAdminToken() : null;
  const userTokenAtStart = !isAdminCtx ? getUserToken() : null;

  if (isAdminCtx && !adminToken) {
    // Strictly wait for verified Admin session before registering Admin Web Push
    return;
  }

  if (!isAdminCtx) {
    try {
      localStorage.setItem('bd_esports_user_app_installed', 'true');
    } catch {}
  }

  try {
    let publicKey = '';
    try {
      const res = await fetch(`${getBaseApiUrl()}/api/push/vapid-public-key`);
      if (res.ok) {
        const data = await res.json();
        if (data && data.configured !== false && typeof data.publicKey === 'string' && data.publicKey.trim()) {
          publicKey = data.publicKey.trim();
        }
      }
    } catch {}
    if (!publicKey) return;
    if (fcmAuthEpoch !== epochAtStart) return;

    const swScope = isAdminCtx ? '/admin' : '/';
    const swScript = isAdminCtx ? '/admin-sw.js' : '/sw.js';
    let reg = await navigator.serviceWorker.getRegistration(swScope);
    if (!reg) {
      reg = await navigator.serviceWorker.register(swScript, { scope: swScope, updateViaCache: 'none' });
    }

    const readyReg = reg?.active
      ? reg
      : await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<undefined>((res) => setTimeout(() => res(undefined), 3500)),
        ]);
    const activeReg = reg?.active ? reg : (readyReg || reg);

    if (!activeReg || !activeReg.pushManager) return;
    if (fcmAuthEpoch !== epochAtStart) return;

    let sub = await activeReg.pushManager.getSubscription();
    if (!sub && Notification.permission === 'granted') {
      sub = await activeReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    if (
      sub &&
      fcmAuthEpoch === epochAtStart &&
      isAdminAppContext() === isAdminCtx &&
      (isAdminCtx ? getAdminToken() === adminToken : getUserToken() === userTokenAtStart)
    ) {
      const targetAudience: 'admin' | 'user' = isAdminCtx ? 'admin' : 'user';
      const targetPkg = isAdminCtx ? 'com.bdesportsms.admin' : 'com.bdesportsms.bdesportsms';
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-App-Package': targetPkg,
      };
      if (isAdminCtx && adminToken) {
        headers['Authorization'] = `Bearer ${adminToken}`;
        try {
          localStorage.setItem('bd_esports_admin_push_endpoint', sub.endpoint);
        } catch {}
      } else if (userTokenAtStart && userTokenAtStart.startsWith('usr_')) {
        headers['Authorization'] = `Bearer ${userTokenAtStart}`;
      }
      const endpoints = getNotificationSyncEndpoints();
      await Promise.allSettled(
        endpoints.map((base) =>
          fetch(`${base}/api/push/subscribe`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              subscription: sub,
              audience: targetAudience,
              appPackage: targetPkg,
            }),
          })
        )
      );
      console.log(`✅ Web Push Subscription registered for ${isAdminCtx ? 'Admin' : 'User'} App!`);
    }
  } catch (err) {
    console.warn('Web Push subscription error:', err);
  }
}

/**
 * Silently requests browser Notification permission on first user touch/click gesture.
 * If user already allowed notifications in Android system settings, this seamlessly
 * grants 'granted' state to browser context with zero UI prompts.
 */
export function autoEnableNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return;

  // Never auto-subscribe dedicated Admin App (com.bdesportsms.admin) without verified Admin session
  if (getDetectedAppPackage() === 'com.bdesportsms.admin') {
    if (getAdminToken() && Notification.permission === 'granted') {
      registerWebPushSubscription();
    }
    return;
  }

  // Try registering web push immediately if permission already granted
  if (Notification.permission === 'granted') {
    registerWebPushSubscription();
  }

  const requestOnGesture = async () => {
    if (getDetectedAppPackage() === 'com.bdesportsms.admin') return;
    if (Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission();
        console.log('Auto notification permission status on gesture:', perm);
        if (perm === 'granted') {
          await registerWebPushSubscription();
          window.dispatchEvent(new CustomEvent('bd_notification_permission_granted'));
        }
      } catch (e) {
        // Ignored
      }
    } else if (Notification.permission === 'granted') {
      registerWebPushSubscription();
    }
  };

  if (Notification.permission === 'default') {
    window.addEventListener('click', requestOnGesture, { passive: true });
    window.addEventListener('touchend', requestOnGesture, { passive: true });
    window.addEventListener('touchstart', requestOnGesture, { passive: true });
    window.addEventListener('pointerdown', requestOnGesture, { passive: true });
  }
}

export function isNotificationPermissionGranted(): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  return Notification.permission === 'granted';
}

export function isTournamentLobbyPushEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem('bd_esports_tournament_lobby_push_enabled') !== 'false';
  } catch {
    return true;
  }
}

export function isTournamentOrLobbyNotification(
  title: string = '',
  message: string = '',
  category?: string
): boolean {
  if (category === 'match' || category === 'room') {
    return true;
  }
  const combined = `${title} ${message}`.toLowerCase();
  return (
    combined.includes('room id') ||
    combined.includes('room pass') ||
    combined.includes('lobby') ||
    combined.includes('tournament') ||
    combined.includes('রুম আইডি') ||
    combined.includes('পাসওয়ার্ড') ||
    combined.includes('পাসওয়ার্ড') ||
    combined.includes('লবি') ||
    combined.includes('টুর্নামেন্ট') ||
    combined.includes('ম্যাচ')
  );
}

// Track recently delivered notifications (in memory + localStorage) to eliminate duplicate triggers
const recentlyDeliveredMap = new Map<string, number>();
const DELIVERED_NOTIF_STORAGE_KEY = 'bd_esports_delivered_notif_ids';

export function hasNotificationBeenDelivered(id?: string, title?: string, message?: string): boolean {
  const now = Date.now();
  if (id) {
    const cleanId = String(id).replace(/^notif-/, '');
    const lastIdTime = recentlyDeliveredMap.get(`id:${cleanId}`) || 0;
    if (now - lastIdTime < 300000) return true;
    try {
      const lastPushed = localStorage.getItem('bd_esports_last_pushed_notif_id');
      if (lastPushed && String(lastPushed).replace(/^notif-/, '') === cleanId) {
        return true;
      }
      const raw = localStorage.getItem(DELIVERED_NOTIF_STORAGE_KEY);
      if (raw) {
        const list: string[] = JSON.parse(raw);
        if (Array.isArray(list) && (list.includes(cleanId) || list.includes(`notif-${cleanId}`))) {
          return true;
        }
      }
    } catch {}
  }
  if (title || message) {
    const notifKey = `${(title || '').trim()}_${(message || '').trim()}`;
    const lastTime = recentlyDeliveredMap.get(notifKey) || 0;
    if (now - lastTime < 15000) return true;
  }
  return false;
}

export function markNotificationDelivered(id?: string, title?: string, message?: string): void {
  const now = Date.now();
  if (id) {
    const cleanId = String(id).replace(/^notif-/, '');
    recentlyDeliveredMap.set(`id:${cleanId}`, now);
    try {
      localStorage.setItem('bd_esports_last_pushed_notif_id', cleanId);
      const raw = localStorage.getItem(DELIVERED_NOTIF_STORAGE_KEY);
      const list: string[] = raw ? JSON.parse(raw) : [];
      const next = Array.from(new Set([cleanId, ...(Array.isArray(list) ? list : [])])).slice(0, 100);
      localStorage.setItem(DELIVERED_NOTIF_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }
  if (title || message) {
    const notifKey = `${(title || '').trim()}_${(message || '').trim()}`;
    recentlyDeliveredMap.set(notifKey, now);
  }
  if (recentlyDeliveredMap.size > 100) {
    for (const [k, t] of recentlyDeliveredMap.entries()) {
      if (now - t > 300000) recentlyDeliveredMap.delete(k);
    }
  }
}

export async function sendSystemDeviceNotification(
  title: string,
  message: string,
  id?: string,
  linkTab?: string,
  options?: { allowInAdmin?: boolean; category?: string; bypassPreferenceCheck?: boolean }
): Promise<boolean> {
  // Strictly block User App notifications from firing inside Admin App (/admin / com.bdesportsms.admin)
  if (isAdminAppContext() && !options?.allowInAdmin) {
    return false;
  }

  if (!options?.bypassPreferenceCheck && typeof window !== 'undefined') {
    try {
      const globalEnabled = localStorage.getItem('bd_esports_app_notifications_enabled') !== 'false';
      if (!globalEnabled) {
        return false;
      }
      if (
        isTournamentOrLobbyNotification(title, message, options?.category) &&
        !isTournamentLobbyPushEnabled()
      ) {
        return false;
      }
    } catch {}
  }

  // If this notification ID or identical content was already delivered (e.g. by Web Push SW or prior sync), do not fire again
  if (!options?.allowInAdmin && hasNotificationBeenDelivered(id, title, message)) {
    return true;
  }

  const notifTag = id ? (String(id).startsWith('notif-') ? String(id) : `notif-${id}`) : `notif-${Date.now()}`;

  // Check if ServiceWorker already displayed this notification in the status bar via Web Push
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      if (reg && typeof reg.getNotifications === 'function') {
        const existing = await reg.getNotifications({ tag: notifTag });
        if (existing && existing.length > 0) {
          markNotificationDelivered(id, title, message);
          return true;
        }
      }
    } catch {}
  }

  // Record immediately so concurrent calls cannot double-fire
  markNotificationDelivered(id, title, message);

  // 1. Play chime sound once with built-in 5-second throttle
  playNotificationChime();

  // 2. Mobile device haptic vibration pattern (200ms pulse)
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([200, 100, 200]);
    } catch (e) {
      // Vibrate API optional
    }
  }

  // 3. Request permission if default
  if (typeof window !== 'undefined' && 'Notification' in window) {
    if (Notification.permission === 'default' && !isInsideIframe()) {
      try {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          registerWebPushSubscription();
          window.dispatchEvent(new CustomEvent('bd_notification_permission_granted'));
        }
      } catch (e) {
        console.warn('Auto request notification permission error:', e);
      }
    }
  }

  // 4. Build absolute BD ESPORTS MS icon URLs
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const fallbackBase = 'https://bd-esports-ms-free-fire-tournament.ai.studio';
  const baseUrl = (origin && origin !== 'null' && !origin.startsWith('file:') && !origin.startsWith('http://localhost'))
    ? origin
    : fallbackBase;
  const iconUrl = `${baseUrl}/bdesports_icon.png`;
  const badgeUrl = `${baseUrl}/badge.png`;

  const isShopOrderNotif =
    linkTab === 'shop_orders' ||
    ((linkTab === 'shop' || options?.category === 'shop') &&
      (String(id || '').startsWith('NOTIF-ORDER-') ||
        String(id || '').startsWith('NOTIF-TXN-') ||
        /টপ-আপ|ডায়মন্ড|অর্ডার|ভাউচার/.test(`${title} ${message}`)));
  const normalizedLinkTab = linkTab === 'shop_orders' ? 'shop' : (linkTab || 'play');
  const targetUrl = isShopOrderNotif
    ? '/?tab=shop&open_orders=1'
    : linkTab
    ? `/?tab=${normalizedLinkTab}`
    : '/';

  const cleanOptions: any = {
    body: message,
    icon: iconUrl,
    badge: badgeUrl,
    tag: notifTag,
    renotify: true,
    requireInteraction: true,
    silent: false,
    timestamp: Date.now(),
    vibrate: [300, 100, 300, 100, 400],
    data: {
      id: id ? String(id).replace(/^notif-/, '') : notifTag,
      url: targetUrl,
      linkTab: normalizedLinkTab,
      openOrders: isShopOrderNotif,
      category: options?.category || (isShopOrderNotif ? 'shop' : undefined),
      audience: 'user',
      appPackage: 'com.bdesportsms.bdesportsms',
      openInApp: true,
    },
    actions: [
      { action: 'open_app', title: '📱 ওপেন করুন' }
    ]
  };

  // 5. Channel A: Native App Java/JS Bridges for Android APK / WebView (if present)
  let nativeHandled = false;
  if (typeof window !== 'undefined') {
    const win = window as any;
    const inAppTargetTab = isShopOrderNotif ? 'shop_orders' : normalizedLinkTab;
    try {
      if (typeof win.Android?.showNotification === 'function') {
        win.Android.showNotification(title, message, inAppTargetTab);
        nativeHandled = true;
      } else if (typeof win.Android?.postNotification === 'function') {
        win.Android.postNotification(title, message, inAppTargetTab);
        nativeHandled = true;
      } else if (typeof win.Android?.pushNotification === 'function') {
        win.Android.pushNotification(title, message, inAppTargetTab);
        nativeHandled = true;
      } else if (typeof win.AndroidNotification?.show === 'function') {
        win.AndroidNotification.show(title, message, inAppTargetTab);
        nativeHandled = true;
      } else if (typeof win.WebIntoApp?.showNotification === 'function') {
        win.WebIntoApp.showNotification(title, message, inAppTargetTab);
        nativeHandled = true;
      } else if (typeof win.WebIntoApp?.pushNotification === 'function') {
        win.WebIntoApp.pushNotification(title, message, inAppTargetTab);
        nativeHandled = true;
      } else if (typeof win.AndroidBridge?.showNotification === 'function') {
        win.AndroidBridge.showNotification(title, message, inAppTargetTab);
        nativeHandled = true;
      } else if (typeof win.JSInterface?.showNotification === 'function') {
        win.JSInterface.showNotification(title, message, inAppTargetTab);
        nativeHandled = true;
      }
      if (nativeHandled) {
        console.log('[Native Android Bridge] Successfully intercepted and dispatched notification to native bridge:', { title, message, inAppTargetTab });
      }
    } catch (e) {
      try {
        if (win.Android?.showNotification) { win.Android.showNotification(title, message); nativeHandled = true; }
        else if (win.Android?.postNotification) { win.Android.postNotification(title, message); nativeHandled = true; }
        else if (win.Android?.pushNotification) { win.Android.pushNotification(title, message); nativeHandled = true; }
        else if (win.AndroidNotification?.show) { win.AndroidNotification.show(title, message); nativeHandled = true; }
        else if (win.WebIntoApp?.showNotification) { win.WebIntoApp.showNotification(title, message); nativeHandled = true; }
        else if (win.WebIntoApp?.pushNotification) { win.WebIntoApp.pushNotification(title, message); nativeHandled = true; }
        if (nativeHandled) {
          console.log('[Native Android Bridge] Dispatched notification via fallback signature:', { title, message });
        }
      } catch {}
    }
  }

  // 6. Channel B: ServiceWorker registration showNotification (delivered directly to Android status bar)
  let swDelivered = false;
  if (!nativeHandled && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const isAdminCtx = isAdminAppContext() || getDetectedAppPackage() === 'com.bdesportsms.admin';
      const swScope = isAdminCtx ? '/admin' : '/';
      const swScript = isAdminCtx ? '/admin-sw.js' : '/sw.js';
      let reg = await navigator.serviceWorker.getRegistration(swScope);
      if (!reg) {
        reg = await navigator.serviceWorker.register(swScript, { scope: swScope, updateViaCache: 'none' }).catch(() => undefined);
      }
      if (reg && !reg.active) {
        try {
          const readyReg = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise<ServiceWorkerRegistration | undefined>((resolve) => setTimeout(() => resolve(undefined), 2500)),
          ]);
          if (readyReg) reg = readyReg;
        } catch (e) {}
      }

      if (reg && reg.showNotification) {
        try {
          await reg.showNotification(title, cleanOptions);
          swDelivered = true;
          console.log('✅ ServiceWorker notification posted successfully!');
        } catch (e) {
          try {
            await reg.showNotification(title, {
              body: message,
              icon: iconUrl,
              badge: badgeUrl,
              tag: notifTag,
              renotify: true,
            } as any);
            swDelivered = true;
          } catch (basicErr) {}
        }
      }

      if (!swDelivered && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: 'SHOW_STATUSBAR_NOTIFICATION',
          title,
          message,
          id,
          linkTab: normalizedLinkTab,
          openOrders: isShopOrderNotif,
          category: options?.category || (isShopOrderNotif ? 'shop' : undefined),
          allowInAdmin: Boolean(options?.allowInAdmin),
        });
        swDelivered = true;
      }
    } catch (swErr) {
      console.warn('SW notification error:', swErr);
    }
  }

  // 7. Channel C: Fallback Window Notification
  let winDelivered = false;
  if (!swDelivered && !nativeHandled && typeof window !== 'undefined' && 'Notification' in window) {
    try {
      const winNotif = new Notification(title, cleanOptions);
      winNotif.onclick = () => {
        window.focus();
        if (linkTab) {
          window.dispatchEvent(new CustomEvent('app_navigate_tab', { detail: { tab: normalizedLinkTab, openOrders: isShopOrderNotif } }));
        }
        winNotif.close();
      };
      winDelivered = true;
    } catch (winErr) {}
  }

  return nativeHandled || swDelivered || winDelivered;
}

function fallbackWindowNotification(
  title: string,
  message: string,
  id?: string,
  linkTab?: string,
  options?: NotificationOptions
) {
  try {
    const notif = new Notification(title, options || {
      body: message,
      icon: '/bdesports_icon.png',
      badge: '/badge.png',
      tag: id || `notif-${Date.now()}`,
      requireInteraction: false,
    });

    notif.onclick = () => {
      window.focus();
      if (linkTab && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('app_navigate_tab', { detail: { tab: linkTab } }));
      }
      notif.close();
    };
  } catch (err) {
    console.warn('Fallback notification failed:', err);
  }
}

// Attach globally to window for any component or inline handlers
if (typeof window !== 'undefined') {
  (window as any).sendSystemDeviceNotification = sendSystemDeviceNotification;
  (window as any).requestDeviceNotificationPermission = requestDeviceNotificationPermission;
  (window as any).registerWebPushSubscription = registerWebPushSubscription;
}

// Validate genuine native FCM registration token (never accept Web Push endpoints, JSON blobs, or session tokens)
export function isValidNativeFcmToken(token: unknown): token is string {
  if (!token || typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (trimmed.length < 20 || trimmed.length > 4096) return false;
  if (
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('usr_') ||
    trimmed.startsWith('adm_') ||
    /\s/.test(trimmed)
  ) {
    return false;
  }
  return true;
}

let inFlightFcmSyncKey: string | null = null;
let lastCompletedFcmSyncKey: string | null = null;
let fcmAuthEpoch = 0;

export function advanceFcmAuthEpoch(): number {
  fcmAuthEpoch += 1;
  inFlightFcmSyncKey = null;
  lastCompletedFcmSyncKey = null;
  return fcmAuthEpoch;
}

// Native FCM Device Registration Helper (Strictly Audience-Isolated & Epoch-Checked; Admin requires active adminAuth)
export async function registerFcmDeviceToken(token: string, platform = 'android-webintoapp'): Promise<boolean> {
  if (!isValidNativeFcmToken(token)) return false;
  const cleanToken = token.trim();
  const epochAtStart = fcmAuthEpoch;
  try {
    const appPackage = getDetectedAppPackage();
    const isAdmin = appPackage === 'com.bdesportsms.admin' || isAdminAppContext();

    if (isAdmin) {
      // Cache native bridge token locally so once Admin enters PIN, it registers cleanly with adminAuth
      localStorage.setItem('bd_esports_pending_admin_fcm_token', cleanToken);
      const adminTokenAtStart = getAdminToken();
      if (!adminTokenAtStart) {
        return false;
      }
      const syncKey = `admin:${adminTokenAtStart.slice(0, 12)}:${cleanToken}`;
      if (inFlightFcmSyncKey === syncKey || lastCompletedFcmSyncKey === syncKey) {
        return true;
      }
      inFlightFcmSyncKey = syncKey;
      try {
        const ok = await registerFcmTokenRemote(
          cleanToken,
          platform,
          'com.bdesportsms.admin',
          'admin',
          {
            shouldAbort: () =>
              fcmAuthEpoch !== epochAtStart ||
              getAdminToken() !== adminTokenAtStart ||
              !isAdminAppContext(),
          }
        );
        if (
          ok &&
          fcmAuthEpoch === epochAtStart &&
          getAdminToken() === adminTokenAtStart &&
          isAdminAppContext()
        ) {
          localStorage.setItem('bd_esports_admin_fcm_token', cleanToken);
          lastCompletedFcmSyncKey = syncKey;
          return true;
        }
        return false;
      } finally {
        if (inFlightFcmSyncKey === syncKey) {
          inFlightFcmSyncKey = null;
        }
      }
    }

    const userTokenAtStart = getUserToken();
    const effectiveUserKey = userTokenAtStart && userTokenAtStart.startsWith('usr_') ? userTokenAtStart : 'guest';
    const syncKey = `${effectiveUserKey}:${cleanToken}`;
    if (inFlightFcmSyncKey === syncKey || lastCompletedFcmSyncKey === syncKey) {
      return true;
    }

    const shouldAbortUser = () =>
      fcmAuthEpoch !== epochAtStart ||
      getUserToken() !== userTokenAtStart ||
      isAdminAppContext();

    if (shouldAbortUser()) {
      return false;
    }

    inFlightFcmSyncKey = syncKey;
    try {
      const ok = await registerFcmTokenRemote(
        cleanToken,
        platform,
        'com.bdesportsms.bdesportsms',
        'user',
        {
          authToken: userTokenAtStart,
          shouldAbort: shouldAbortUser,
        }
      );
      if (ok && !shouldAbortUser()) {
        if (userTokenAtStart && userTokenAtStart.startsWith('usr_')) {
          localStorage.setItem('bd_esports_fcm_token', cleanToken);
        }
        lastCompletedFcmSyncKey = syncKey;
        return true;
      }
      return false;
    } finally {
      if (inFlightFcmSyncKey === syncKey) {
        inFlightFcmSyncKey = null;
      }
    }
  } catch (err) {
    console.warn('Failed to register FCM device token:', err);
    return false;
  }
}

export async function unregisterFcmDeviceToken(token?: string): Promise<boolean> {
  try {
    advanceFcmAuthEpoch();
    const isAdmin = isAdminAppContext() || getDetectedAppPackage() === 'com.bdesportsms.admin';
    const currentToken = token || localStorage.getItem(isAdmin ? 'bd_esports_admin_fcm_token' : 'bd_esports_fcm_token');
    if (!currentToken) return true;
    localStorage.removeItem(isAdmin ? 'bd_esports_admin_fcm_token' : 'bd_esports_fcm_token');
    return await unregisterFcmTokenRemote(currentToken, { audience: isAdmin ? 'admin' : 'user' });
  } catch (err) {
    console.warn('Failed to unregister FCM token:', err);
    return false;
  }
}

function discoverNativeFcmTokenFromBridge(): string | null {
  if (typeof window === 'undefined') return null;
  const win = window as any;
  try {
    const candidates: unknown[] = [
      win.FCM_TOKEN,
      win.fcmToken,
      win.pushToken,
      win.deviceToken,
      typeof win.Android?.getFCMToken === 'function' ? win.Android.getFCMToken() : null,
      typeof win.Android?.getPushToken === 'function' ? win.Android.getPushToken() : null,
      typeof win.Android?.getToken === 'function' ? win.Android.getToken() : null,
      typeof win.Android?.getDeviceToken === 'function' ? win.Android.getDeviceToken() : null,
      typeof win.WebIntoApp?.getFCMToken === 'function' ? win.WebIntoApp.getFCMToken() : null,
      typeof win.WebIntoApp?.getPushToken === 'function' ? win.WebIntoApp.getPushToken() : null,
      typeof win.WebIntoApp?.getToken === 'function' ? win.WebIntoApp.getToken() : null,
      typeof win.AndroidNotification?.getFCMToken === 'function' ? win.AndroidNotification.getFCMToken() : null,
    ];
    if (window.location?.search) {
      const params = new URLSearchParams(window.location.search);
      candidates.push(
        params.get('fcm_token'),
        params.get('fcmToken'),
        params.get('push_token'),
        params.get('device_token')
      );
    }
    for (const c of candidates) {
      if (isValidNativeFcmToken(c)) {
        return c.trim();
      }
    }
  } catch {}
  return null;
}

// Auto-listen for WebIntoApp / Native Android FCM Bridge Token Broadcasts
if (typeof window !== 'undefined') {
  (window as any).registerFcmDeviceToken = registerFcmDeviceToken;
  (window as any).unregisterFcmDeviceToken = unregisterFcmDeviceToken;

  // WebIntoApp / Android WebView token callback bridges
  (window as any).onFCMToken = (token: string) => {
    if (isValidNativeFcmToken(token)) registerFcmDeviceToken(token);
  };
  (window as any).onPushTokenReceived = (token: string) => {
    if (isValidNativeFcmToken(token)) registerFcmDeviceToken(token);
  };

  window.addEventListener('fcm_token_received', (e: any) => {
    const token = e?.detail?.token || e?.detail;
    if (isValidNativeFcmToken(token)) {
      registerFcmDeviceToken(token);
    }
  });

  // Sync saved or bridge-discovered genuine native FCM token upon login or session restoration
  const syncSavedFcmTokenIfAuthenticated = () => {
    const isAdmin = isAdminAppContext() || getDetectedAppPackage() === 'com.bdesportsms.admin';
    if (isAdmin) {
      if (!getAdminToken()) {
        // Cache native bridge token if present while awaiting Admin PIN unlock
        const pendingBridge = discoverNativeFcmTokenFromBridge();
        if (pendingBridge) {
          try {
            localStorage.setItem('bd_esports_pending_admin_fcm_token', pendingBridge);
          } catch {}
        }
        return;
      }
    } else {
      const userToken = getUserToken();
      if (!userToken || !userToken.startsWith('usr_')) {
        return;
      }
    }

    const bridgeToken = discoverNativeFcmTokenFromBridge();
    if (bridgeToken) {
      registerFcmDeviceToken(bridgeToken);
      return;
    }
    const savedToken = isAdmin
      ? (localStorage.getItem('bd_esports_pending_admin_fcm_token') || localStorage.getItem('bd_esports_admin_fcm_token'))
      : localStorage.getItem('bd_esports_fcm_token');
    if (isValidNativeFcmToken(savedToken)) {
      registerFcmDeviceToken(savedToken);
    }
  };

  window.addEventListener('user_auth_changed', (e: any) => {
    advanceFcmAuthEpoch();
    if (isAdminAppContext()) return;
    const activeUserToken = getUserToken();
    const isExplicitlyLoggedOut = Boolean(e?.detail && e.detail.authenticated === false);
    if (isExplicitlyLoggedOut || !activeUserToken || !activeUserToken.startsWith('usr_')) {
      return;
    }
    syncSavedFcmTokenIfAuthenticated();
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        registerWebPushSubscription();
      } else if (Notification.permission === 'default' && !isInsideIframe()) {
        requestDeviceNotificationPermission().catch(() => {});
      }
    }
  });

  const handleAdminAuthSynced = () => {
    advanceFcmAuthEpoch();
    if (!isAdminAppContext() || !getAdminToken()) return;
    syncSavedFcmTokenIfAuthenticated();
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      registerWebPushSubscription();
    }
  };

  window.addEventListener('admin_auth_changed', handleAdminAuthSynced);
  window.addEventListener('bd_admin_mode_changed', (e: any) => {
    if (e?.detail?.isAdmin) {
      handleAdminAuthSynced();
    }
  });
  syncSavedFcmTokenIfAuthenticated();

  // Native Android / WebIntoApp notification click deep-link bridges (routes strictly within User or Admin app)
  const routeNativeNotificationClick = (payloadOrTab: any) => {
    const isAdminPayload =
      isAdminAppContext() ||
      (payloadOrTab &&
        typeof payloadOrTab === 'object' &&
        (payloadOrTab.audience === 'admin' || payloadOrTab.appPackage === 'com.bdesportsms.admin'));
    let targetTab = isAdminPayload ? 'deposits' : 'play';
    if (typeof payloadOrTab === 'string' && payloadOrTab.trim()) {
      const raw = payloadOrTab.trim();
      if (raw.includes('tab=') || raw.includes('adminTab=')) {
        try {
          const u = new URL(raw, window.location.origin);
          targetTab = (isAdminPayload ? u.searchParams.get('adminTab') : null) || u.searchParams.get('tab') || targetTab;
        } catch {}
      } else {
        targetTab = raw;
      }
    } else if (payloadOrTab && typeof payloadOrTab === 'object') {
      targetTab = payloadOrTab.adminTab || payloadOrTab.linkTab || payloadOrTab.targetTab || payloadOrTab.tab || targetTab;
    }
    if (isAdminPayload) {
      window.dispatchEvent(new CustomEvent('admin_navigate_tab', { detail: { tab: targetTab } }));
    } else {
      window.dispatchEvent(new CustomEvent('app_navigate_tab', { detail: { tab: targetTab } }));
    }
  };

  // Record notifications delivered by ServiceWorker push or clicked in Chrome status bar so App.tsx never re-fires them
  if ('serviceWorker' in navigator && navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
      const data = event?.data;
      if (!data) return;
      if (data.type === 'PUSH_NOTIFICATION_DELIVERED') {
        markNotificationDelivered(data.id || data.tag, data.title, data.message);
      } else if (data.type === 'NAVIGATE_TAB' && data.notifId) {
        markNotificationDelivered(data.notifId);
      }
    });
  }

  try {
    if (window.location?.search) {
      const params = new URLSearchParams(window.location.search);
      if (params.get('from_notif') === '1') {
        (window as any).__bdOpenedFromNotificationAt = Date.now();
        const clickedId = params.get('notif_id');
        if (clickedId) {
          markNotificationDelivered(clickedId);
        }
      }
    }
  } catch {}

  (window as any).onNotificationClick = routeNativeNotificationClick;
  (window as any).onNotificationClicked = routeNativeNotificationClick;
  (window as any).onNotificationOpened = routeNativeNotificationClick;
  (window as any).handleNotificationClick = routeNativeNotificationClick;
}

