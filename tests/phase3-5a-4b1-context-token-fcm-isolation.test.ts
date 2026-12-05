import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Transaction } from '../src/types';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    clear(): void {
      map.clear();
    },
    dump(): Record<string, string> {
      return Object.fromEntries(map.entries());
    },
  };
}

function installIsolatedBrowserEnv(opts?: {
  pathname?: string;
  search?: string;
  hash?: string;
  userAgent?: string;
  notificationPermission?: NotificationPermission;
}) {
  const local = createMemoryStorage();
  const session = createMemoryStorage();
  const listeners = new Map<string, Array<(e: any) => void>>();
  const dispatchedEvents: Array<{ type: string; detail: any }> = [];
  let cookieStr = '';

  const win: any = {
    location: {
      origin: 'https://app.test.local',
      hostname: 'app.test.local',
      pathname: opts?.pathname ?? '/',
      search: opts?.search ?? '',
      hash: opts?.hash ?? '',
      href: 'https://app.test.local/',
    },
    addEventListener(type: string, cb: (e: any) => void) {
      const list = listeners.get(type) || [];
      list.push(cb);
      listeners.set(type, list);
    },
    removeEventListener(type: string, cb: (e: any) => void) {
      const list = listeners.get(type) || [];
      listeners.set(
        type,
        list.filter((fn) => fn !== cb)
      );
    },
    dispatchEvent(evt: any) {
      const type = String(evt?.type || '');
      dispatchedEvents.push({ type, detail: evt?.detail });
      const list = listeners.get(type) || [];
      for (const cb of [...list]) {
        cb(evt);
      }
      return true;
    },
    atob(b64: string) {
      return Buffer.from(b64, 'base64').toString('binary');
    },
  };
  win.self = win;
  win.top = win;

  const doc: any = {
    get cookie() {
      return cookieStr;
    },
    set cookie(val: string) {
      const [pair] = String(val).split(';');
      const eqIdx = pair.indexOf('=');
      if (eqIdx > 0) {
        const key = pair.slice(0, eqIdx).trim();
        const value = pair.slice(eqIdx + 1).trim();
        const parts = new Map<string, string>();
        for (const chunk of cookieStr.split(';').filter(Boolean)) {
          const idx = chunk.indexOf('=');
          if (idx > 0) parts.set(chunk.slice(0, idx).trim(), chunk.slice(idx + 1).trim());
        }
        if (val.includes('Max-Age=0') || val.includes('1970')) {
          parts.delete(key);
        } else {
          parts.set(key, value);
        }
        cookieStr = Array.from(parts.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
      }
    },
  };

  class MockCustomEvent {
    type: string;
    detail: any;
    constructor(type: string, init?: { detail?: any }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }

  class MockEvent {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  }

  const MockNotification: any = function () {};
  MockNotification.permission = opts?.notificationPermission ?? 'granted';
  MockNotification.requestPermission = async () => MockNotification.permission;
  win.Notification = MockNotification;
  win.PushManager = function () {};

  const pushCalls: string[] = [];
  const mockNav: any = {
    userAgent: opts?.userAgent ?? 'Mozilla/5.0 Chrome/120.0.0.0',
    serviceWorker: {
      addEventListener() {},
      async getRegistration() {
        return {
          pushManager: {
            async getSubscription() {
              pushCalls.push('getSubscription');
              return { endpoint: 'https://push.test.local/sub/1' };
            },
            async subscribe() {
              pushCalls.push('subscribe');
              return { endpoint: 'https://push.test.local/sub/1' };
            },
          },
        };
      },
      async register() {
        return this.getRegistration();
      },
      ready: Promise.resolve({
        pushManager: {
          async getSubscription() {
            return { endpoint: 'https://push.test.local/sub/1' };
          },
        },
      }),
    },
  };

  (globalThis as any).localStorage = local;
  (globalThis as any).sessionStorage = session;
  (globalThis as any).window = win;
  (globalThis as any).document = doc;
  (globalThis as any).CustomEvent = MockCustomEvent;
  (globalThis as any).Event = MockEvent;
  (globalThis as any).Notification = MockNotification;
  (globalThis as any).PushManager = win.PushManager;
  Object.defineProperty(globalThis, 'navigator', {
    value: mockNav,
    configurable: true,
    writable: true,
  });

  return { local, session, win, doc, dispatchedEvents, pushCalls, listeners };
}

const sampleTxn: Transaction = {
  id: 'TXN-ISOLATION-1',
  userId: 'usr-a',
  userName: 'UserA',
  type: 'deposit',
  amount: 200,
  status: 'pending',
  date: '2026-11-25',
  description: 'Isolation test',
};

async function runTests() {
  const origFetch = globalThis.fetch;

  try {
    console.log('=== PHASE 3.5A.4B.1: CONTEXT, TOKEN, AUTH EVENT & FCM ISOLATION TESTS ===');

    // Install browser environment BEFORE importing App / api / notificationUtils
    // so notificationUtils attaches its real top-level window listeners cleanly.
    const env = installIsolatedBrowserEnv({ pathname: '/', search: '', hash: '' });
    (globalThis as any).fetch = async () =>
      new Response(JSON.stringify({ configured: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    const { isAdminRouteLocation, isUserPreviewLocation } = await import('../src/App');
    const {
      broadcastNotificationRemote,
      buildTransactionEventsUrl,
      clearUserToken,
      fetchMatchEvidence,
      fetchRemoteNotifications,
      fetchRemoteSettings,
      fetchSyncAllData,
      getUserToken,
      isAdminAppContextClient,
      loginUserApi,
      placeTopupOrderRemote,
      saveBannersRemote,
      saveRemoteSettings,
      saveTransactionRemote,
      setAdminToken,
      clearAdminToken,
      setUserToken,
      unregisterFcmTokenRemote,
    } = await import('../src/api');
    const notifUtils = await import('../src/utils/notificationUtils');

    assert.ok(
      (env.listeners.get('user_auth_changed') || []).length >= 1,
      'notificationUtils must attach top-level user_auth_changed listener'
    );

    // -----------------------------------------------------------------------
    // 1. Admin vs User Preview context detection
    // -----------------------------------------------------------------------
    {
      env.session.clear();
      env.local.clear();

      // /admin?view=user MUST behave as User Preview, NOT Admin
      env.win.location.pathname = '/admin';
      env.win.location.search = '?view=user';
      env.win.location.hash = '';
      assert.equal(isUserPreviewLocation(env.win.location), true);
      assert.equal(isAdminRouteLocation(env.win.location), false);
      assert.equal(isAdminAppContextClient(), false, '/admin?view=user must NOT be admin in api.ts');
      assert.equal(notifUtils.isAdminAppContext(), false, '/admin?view=user must NOT be admin in notificationUtils.ts');

      // /?admin=true&view=user MUST behave as User Preview, NOT Admin
      env.win.location.pathname = '/';
      env.win.location.search = '?admin=true&view=user';
      assert.equal(isUserPreviewLocation(env.win.location), true);
      assert.equal(isAdminRouteLocation(env.win.location), false);
      assert.equal(isAdminAppContextClient(), false);
      assert.equal(notifUtils.isAdminAppContext(), false);

      // #admin?view=user MUST behave as User Preview
      env.win.location.pathname = '/';
      env.win.location.search = '';
      env.win.location.hash = '#admin?view=user';
      assert.equal(isUserPreviewLocation(env.win.location), true);
      assert.equal(isAdminRouteLocation(env.win.location), false);
      assert.equal(isAdminAppContextClient(), false);
      assert.equal(notifUtils.isAdminAppContext(), false);

      // Legitimate Admin routes
      env.win.location.pathname = '/admin';
      env.win.location.search = '';
      env.win.location.hash = '';
      assert.equal(isAdminRouteLocation(env.win.location), true);
      assert.equal(isAdminAppContextClient(), true);
      assert.equal(notifUtils.isAdminAppContext(), true);

      env.win.location.pathname = '/';
      env.win.location.search = '?admin=true';
      assert.equal(isAdminRouteLocation(env.win.location), true);
      assert.equal(isAdminAppContextClient(), true);
      assert.equal(notifUtils.isAdminAppContext(), true);

      env.win.location.search = '?panel=admin';
      assert.equal(isAdminRouteLocation(env.win.location), true);
      assert.equal(isAdminAppContextClient(), true);

      // Orphan bd_esports_active_preview_panel on normal / must be IGNORED
      env.win.location.pathname = '/';
      env.win.location.search = '';
      env.win.location.hash = '';
      env.local.setItem('bd_esports_active_preview_panel', 'admin');
      assert.equal(isAdminAppContextClient(), false, 'Orphan bd_esports_active_preview_panel must be ignored');
      assert.equal(notifUtils.isAdminAppContext(), false, 'Orphan bd_esports_active_preview_panel must be ignored');

      // Explicit sessionStorage bd_active_panel === 'user' overrides /admin
      env.win.location.pathname = '/admin';
      env.session.setItem('bd_active_panel', 'user');
      assert.equal(isAdminAppContextClient(), false);
      assert.equal(notifUtils.isAdminAppContext(), false);
      env.session.clear();

      console.log('✓ Test 1 Passed: /admin?view=user & User Preview strictly isolated from Admin context; orphan key ignored');
    }

    // -----------------------------------------------------------------------
    // 2. Stale adminToken NEVER leaks in User Preview or normal User routes
    // -----------------------------------------------------------------------
    {
      clearAdminToken();
      clearUserToken();
      env.local.clear();
      env.session.clear();
      env.win.location.pathname = '/admin';
      env.win.location.search = '?view=user';
      env.win.location.hash = '';

      setAdminToken('adm_stale_secret_12345');
      setUserToken('usr_preview_user_1');

      const seenRequests: Array<{ url: string; method: string; auth: string | null }> = [];
      (globalThis as any).fetch = async (url: string, init?: RequestInit) => {
        const hdrs = (init?.headers || {}) as Record<string, string>;
        seenRequests.push({
          url: String(url),
          method: init?.method || 'GET',
          auth: hdrs['Authorization'] || hdrs['authorization'] || null,
        });
        if (String(url).includes('/api/notifications')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            success: true,
            settings: { bkashNumber: '01612456053' },
            notice: { enabled: true, title: 'N', content: [] },
            matches: [],
            transactions: [],
            notifications: [],
            banners: [],
            vouchers: [{ id: 'v1', code: 'SECRET-CODE' }],
            submissions: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      };

      await fetchSyncAllData();
      await fetchRemoteNotifications();
      await placeTopupOrderRemote({
        packageId: 'pkg-1',
        playerUid: '11223344',
        paymentMethod: 'bkash',
      });
      await fetchMatchEvidence('m-1');
      const sseUrl = buildTransactionEventsUrl();

      assert.equal(
        env.local.getItem('admin_voucher_vault'),
        null,
        'User Preview sync must NEVER populate admin_voucher_vault'
      );
      assert.ok(!sseUrl.includes('adminToken='), 'User Preview SSE URL must NEVER include adminToken');
      assert.ok(sseUrl.includes('userToken=usr_preview_user_1'), 'User Preview SSE URL must preserve userToken');

      for (const req of seenRequests) {
        assert.notEqual(
          req.auth,
          'Bearer adm_stale_secret_12345',
          `User Preview request (${req.url}) must NEVER send stale adminToken`
        );
      }

      // Even if user is in actual /admin route, placeTopupOrderRemote must NEVER send adminToken
      seenRequests.length = 0;
      env.win.location.pathname = '/admin';
      env.win.location.search = '';
      await placeTopupOrderRemote({
        packageId: 'pkg-1',
        playerUid: '11223344',
        paymentMethod: 'wallet',
      });
      assert.equal(seenRequests[0]?.auth, 'Bearer usr_preview_user_1', 'placeTopupOrderRemote must use userToken only');

      console.log('✓ Test 2 Passed: Stale adminToken never leaks in User Preview or placeTopupOrderRemote');
    }

    // -----------------------------------------------------------------------
    // 3 & 4 & 5. Admin-only writes block userToken fallback, public settings
    // sends no adminToken, and unregisterFcmTokenRemote enforces strict tokens
    // -----------------------------------------------------------------------
    {
      clearAdminToken();
      clearUserToken();
      env.local.clear();
      env.session.clear();
      env.win.location.pathname = '/admin';
      env.win.location.search = '';

      setUserToken('usr_regular_player_99');
      // NOTE: adminToken is intentionally NOT set

      const calledUrls: Array<{ url: string; auth: string | null }> = [];
      (globalThis as any).fetch = async (url: string, init?: RequestInit) => {
        const hdrs = (init?.headers || {}) as Record<string, string>;
        calledUrls.push({
          url: String(url),
          auth: hdrs['Authorization'] || hdrs['authorization'] || null,
        });
        return new Response(
          JSON.stringify({
            success: true,
            settings: { bkashNumber: '01612456053' },
            notice: { enabled: true, title: 'N', content: [] },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      };

      const settingsOk = await saveRemoteSettings({ bkashNumber: '01700001111' });
      const notifOk = await broadcastNotificationRemote({
        id: 'notif-1',
        title: 'Test',
        message: 'Msg',
        timestamp: '2026-11-25T00:00:00Z',
        read: false,
      });
      const bannersOk = await saveBannersRemote([]);
      const adminTxnRes = await saveTransactionRemote(sampleTxn, { useAdminAuth: true });
      const adminUnregOk = await unregisterFcmTokenRemote('fcm_valid_device_token_1234567890', {
        audience: 'admin',
      });

      assert.equal(settingsOk, false, 'saveRemoteSettings must fail without adminToken');
      assert.equal(notifOk, false, 'broadcastNotificationRemote must fail without adminToken');
      assert.equal(bannersOk, false, 'saveBannersRemote must fail without adminToken');
      assert.equal(adminTxnRes.success, false, 'Admin saveTransactionRemote must fail without adminToken');
      assert.equal(adminUnregOk, false, 'Admin unregisterFcmTokenRemote must fail without adminToken');
      assert.equal(
        calledUrls.length,
        0,
        'Admin-only writes/unregisters must NOT send fallback requests with userToken when adminToken is missing'
      );

      // fetchRemoteSettings must NOT send adminToken even when adminToken IS set
      setAdminToken('adm_present_token_abc');
      calledUrls.length = 0;
      await fetchRemoteSettings();
      assert.equal(calledUrls.length >= 1, true);
      for (const req of calledUrls) {
        assert.equal(req.auth, null, 'Public GET /api/settings must NOT send adminToken Authorization header');
      }

      // unregisterFcmTokenRemote audience: 'user' must NOT send adminToken and rejects invalid explicit token
      calledUrls.length = 0;
      const badUserUnreg = await unregisterFcmTokenRemote('fcm_valid_device_token_1234567890', {
        audience: 'user',
        authToken: 'adm_present_token_abc',
      });
      assert.equal(badUserUnreg, false, 'User FCM unregister must reject non-usr explicit authToken');
      assert.equal(calledUrls.length, 0);

      await unregisterFcmTokenRemote('fcm_valid_device_token_1234567890', {
        audience: 'user',
      });
      assert.equal(calledUrls[0]?.auth, 'Bearer usr_regular_player_99', 'User unregister sends usr_ token only');

      console.log('✓ Tests 3, 4 & 5 Passed: Admin writes block userToken fallback, public settings omits auth, FCM unregister strict');
    }

    // -----------------------------------------------------------------------
    // 6. No duplicate user_auth_changed events & SSE deduplication check
    // -----------------------------------------------------------------------
    {
      clearAdminToken();
      clearUserToken();
      env.local.clear();
      env.session.clear();
      env.win.location.pathname = '/';
      env.win.location.search = '';
      env.win.location.hash = '';
      env.dispatchedEvents.length = 0;

      (globalThis as any).fetch = async () =>
        new Response(
          JSON.stringify({
            success: true,
            token: 'usr_single_login_event_1',
            user: { id: 'usr-1', username: 'SingleEventUser' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );

      await loginUserApi({ identifier: 'single@test.com', password: 'secret' });
      // Calling setUserToken with identical token (as App.tsx handleLogin does) must NOT fire a 2nd event
      const tok = getUserToken()!;
      setUserToken(tok);

      const loginAuthEvents = env.dispatchedEvents.filter((e) => e.type === 'user_auth_changed');
      assert.equal(loginAuthEvents.length, 1, 'Logical login must dispatch exactly 1 user_auth_changed event');
      assert.equal(loginAuthEvents[0].detail?.authenticated, true);

      env.dispatchedEvents.length = 0;
      clearUserToken();
      clearUserToken(); // Second call when already cleared must be a no-op
      const logoutAuthEvents = env.dispatchedEvents.filter((e) => e.type === 'user_auth_changed');
      assert.equal(logoutAuthEvents.length, 1, 'Logical logout must dispatch exactly 1 user_auth_changed event');
      assert.equal(logoutAuthEvents[0].detail?.authenticated, false);

      // Static check on App.tsx for handleLogin / handleSignUp / SSE deduplication
      const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf-8');
      const handleLoginBlock = appSrc.match(/const handleLogin = \([\s\S]*?showToast\(`Welcome back[\s\S]*?\};/);
      assert.ok(handleLoginBlock);
      assert.ok(
        !handleLoginBlock![0].includes("CustomEvent('user_auth_changed'"),
        'handleLogin must not dispatch redundant user_auth_changed event'
      );
      const handleSignUpBlock = appSrc.match(/const handleSignUp = \([\s\S]*?showToast\(`স্বাগতম[\s\S]*?\};/);
      assert.ok(handleSignUpBlock);
      assert.ok(
        !handleSignUpBlock![0].includes("CustomEvent('user_auth_changed'"),
        'handleSignUp must not dispatch redundant user_auth_changed event'
      );
      assert.ok(
        appSrc.includes('if (es && currentStreamUrl === streamUrl && es.readyState !== EventSource.CLOSED)'),
        'SSE connectSse must skip duplicate reconnect when stream URL is unchanged'
      );
      console.log('✓ Test 6 Passed: Duplicate user_auth_changed events eliminated & SSE deduplication verified');
    }

    // -----------------------------------------------------------------------
    // 7. FCM Logout Security & Stale Async Race Safety (Real notificationUtils)
    // -----------------------------------------------------------------------
    {
      clearAdminToken();
      clearUserToken();
      env.local.clear();
      env.session.clear();
      env.win.location.pathname = '/';
      env.win.location.search = '';
      env.win.location.hash = '';
      env.pushCalls.length = 0;
      notifUtils.advanceFcmAuthEpoch();

      // Bridge exposes native FCM token (as in WebIntoApp Android WebView)
      env.win.Android = {
        getFCMToken: () => 'native_fcm_device_token_android_9876543210',
      };

      const fcmRequests: Array<{ url: string; auth: string | null; body: any }> = [];
      let gateWaiters: Array<() => void> = [];
      let delayNextFcmPost = false;
      const releaseAllDelayedFetches = () => {
        const waiters = [...gateWaiters];
        gateWaiters = [];
        waiters.forEach((fn) => fn());
      };

      (globalThis as any).fetch = async (url: string, init?: RequestInit) => {
        const hdrs = (init?.headers || {}) as Record<string, string>;
        const auth = hdrs['Authorization'] || hdrs['authorization'] || null;
        if (String(url).includes('/api/fcm/token') && init?.method === 'POST') {
          if (delayNextFcmPost) {
            await new Promise<void>((resolve) => {
              gateWaiters.push(resolve);
            });
          }
          fcmRequests.push({
            url: String(url),
            auth,
            body: init?.body ? JSON.parse(String(init.body)) : null,
          });
        } else if (String(url).includes('/api/push/subscribe')) {
          fcmRequests.push({
            url: String(url),
            auth,
            body: init?.body ? JSON.parse(String(init.body)) : null,
          });
        }
        return new Response(JSON.stringify({ success: true, configured: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };

      // Case A: Logout (authenticated: false) must NEVER trigger FCM discovery/re-registration or Web Push
      env.local.setItem('bd_esports_user_token', 'usr_A_active_1111');
      env.local.setItem('bd_esports_fcm_token', 'native_fcm_device_token_android_9876543210');
      clearUserToken(); // fires user_auth_changed { detail: { authenticated: false } }
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(fcmRequests.length, 0, 'Logout (authenticated: false) must NOT register FCM or Web Push');
      assert.equal(env.pushCalls.length, 0, 'Logout must NOT inspect or subscribe Web Push');

      // Also firing raw user_auth_changed { authenticated: false } even if old token key somehow lingered
      env.local.setItem('bd_esports_fcm_token', 'native_fcm_device_token_android_9876543210');
      env.win.dispatchEvent(new CustomEvent('user_auth_changed', { detail: { authenticated: false } }));
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(fcmRequests.length, 0, 'Explicit authenticated:false must NEVER trigger FCM or Web Push');

      // Case B: Delayed async User A FCM registration interrupted by Logout mid-flight
      env.local.removeItem('bd_esports_fcm_token');
      notifUtils.advanceFcmAuthEpoch();
      env.local.setItem('bd_esports_user_token', 'usr_A_delayed_111');
      delayNextFcmPost = true;
      const inflightUserALogoutPromise = notifUtils.registerFcmDeviceToken(
        'delayed_fcm_token_user_a_0000011111'
      );
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(gateWaiters.length >= 1, 'Delayed FCM fetch must be in flight before logout');
      // User logs out before delayed register resolves
      clearUserToken();
      delayNextFcmPost = false;
      releaseAllDelayedFetches();
      const logoutRaceRes = await inflightUserALogoutPromise;
      assert.equal(logoutRaceRes, false, 'Stale User A FCM registration interrupted by logout must return false');
      assert.equal(
        env.local.getItem('bd_esports_fcm_token'),
        null,
        'Stale FCM registration after logout must NOT write bd_esports_fcm_token'
      );

      // Case C: Delayed async User A FCM registration interrupted by Account Switch to User B mid-flight
      fcmRequests.length = 0;
      notifUtils.advanceFcmAuthEpoch();
      env.local.setItem('bd_esports_user_token', 'usr_A_switch_111');
      delayNextFcmPost = true;
      const inflightUserASwitchPromise = notifUtils.registerFcmDeviceToken(
        'delayed_fcm_token_user_a_switch_999'
      );
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(gateWaiters.length >= 1, 'Delayed FCM fetch must be in flight before account switch');
      // User switches directly to User B before User A's fetch finishes
      delayNextFcmPost = false;
      setUserToken('usr_B_switch_222');
      releaseAllDelayedFetches();
      const switchRaceRes = await inflightUserASwitchPromise;
      assert.equal(switchRaceRes, false, 'Stale User A FCM registration must abort when switched to User B');
      // Wait for User B's legitimate auto-sync triggered by setUserToken('usr_B_switch_222')
      await new Promise((r) => setTimeout(r, 25));
      for (const req of fcmRequests.filter(
        (r) => r.url.includes('/api/fcm/token') && r.body?.token === 'delayed_fcm_token_user_a_switch_999'
      )) {
        assert.notEqual(
          req.auth,
          'Bearer usr_B_switch_222',
          'Stale User A FCM token call must never send User B credentials'
        );
        assert.notEqual(req.auth, null, 'Stale User A FCM token call must never send unauthenticated Guest request');
      }
      assert.notEqual(
        env.local.getItem('bd_esports_fcm_token'),
        'delayed_fcm_token_user_a_switch_999',
        'Stale User A FCM token must NOT be persisted after account switch'
      );

      // Case C2: Delayed async registerWebPushSubscription interrupted by logout NEVER sends POST /api/push/subscribe
      fcmRequests.length = 0;
      notifUtils.advanceFcmAuthEpoch();
      env.local.setItem('bd_esports_user_token', 'usr_A_webpush_111');
      let releaseVapid!: () => void;
      const prevFetch = (globalThis as any).fetch;
      (globalThis as any).fetch = async (url: string, init?: RequestInit) => {
        if (String(url).includes('/api/push/vapid-public-key')) {
          await new Promise<void>((resolve) => {
            releaseVapid = resolve;
          });
          return new Response(
            JSON.stringify({
              configured: true,
              publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return prevFetch(url, init);
      };
      const delayedWebPushPromise = notifUtils.registerWebPushSubscription();
      await new Promise((r) => setTimeout(r, 10));
      clearUserToken(); // Logout before VAPID fetch resolves
      releaseVapid();
      await delayedWebPushPromise;
      assert.equal(
        fcmRequests.filter((r) => r.url.includes('/api/push/subscribe')).length,
        0,
        'Stale Web Push registration after logout must NEVER POST /api/push/subscribe'
      );
      (globalThis as any).fetch = prevFetch;

      // Case D: Legitimate authenticated User A registration via bridge callback succeeds
      clearUserToken();
      env.local.clear();
      fcmRequests.length = 0;
      notifUtils.advanceFcmAuthEpoch();
      setUserToken('usr_legit_user_A');
      await new Promise((r) => setTimeout(r, 25));
      const legitUserFcm = fcmRequests.find(
        (r) =>
          r.url.includes('/api/fcm/token') &&
          r.auth === 'Bearer usr_legit_user_A' &&
          r.body?.appPackage === 'com.bdesportsms.bdesportsms'
      );
      assert.ok(
        legitUserFcm,
        `Legitimate authenticated User A FCM registration must succeed (isAdmin=${notifUtils.isAdminAppContext()}, token=${getUserToken()}, reqs=${JSON.stringify(fcmRequests)})`
      );
      assert.equal(
        env.local.getItem('bd_esports_fcm_token'),
        'native_fcm_device_token_android_9876543210'
      );

      // Case E: Legitimate Admin context registration succeeds ONLY when adminToken exists
      fcmRequests.length = 0;
      env.win.location.pathname = '/admin';
      env.win.location.search = '';
      notifUtils.advanceFcmAuthEpoch();
      const unauthAdminRes = await notifUtils.registerFcmDeviceToken(
        'admin_fcm_token_device_1234567890'
      );
      assert.equal(unauthAdminRes, false, 'Admin FCM registration must wait for adminToken');
      assert.equal(
        env.local.getItem('bd_esports_pending_admin_fcm_token'),
        'admin_fcm_token_device_1234567890'
      );

      setAdminToken('adm_legit_pin_session_1');
      const authAdminRes = await notifUtils.registerFcmDeviceToken(
        'admin_fcm_token_device_1234567890'
      );
      assert.equal(authAdminRes, true, 'Authenticated Admin FCM registration must succeed');
      assert.ok(
        fcmRequests.some(
          (r) =>
            r.url.includes('/api/fcm/token') &&
            r.auth === 'Bearer adm_legit_pin_session_1' &&
            r.body?.audience === 'admin' &&
            r.body?.appPackage === 'com.bdesportsms.admin'
        )
      );

      delete env.win.Android;
      console.log('✓ Test 7 Passed: FCM logout safety, stale async cancellation & legit User/Admin FCM verified');
    }

    console.log('\n🎉 ALL PHASE 3.5A.4B.1 REGRESSION TESTS PASSED!');
  } finally {
    globalThis.fetch = origFetch;
  }
}

runTests().catch((err) => {
  console.error('❌ PHASE 3.5A.4B.1 TEST FAILED:', err);
  process.exit(1);
});
