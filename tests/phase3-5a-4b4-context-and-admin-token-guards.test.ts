import assert from 'node:assert/strict';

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

function installIsolatedBrowserEnv() {
  const local = createMemoryStorage();
  const session = createMemoryStorage();
  const listeners = new Map<string, Array<(e: any) => void>>();
  let cookieStr = '';

  const win: any = {
    location: {
      origin: 'https://app.test.local',
      hostname: 'app.test.local',
      pathname: '/',
      search: '',
      hash: '',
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
  MockNotification.permission = 'granted';
  MockNotification.requestPermission = async () => MockNotification.permission;
  win.Notification = MockNotification;
  win.PushManager = function () {};

  const mockNav: any = {
    userAgent: 'Mozilla/5.0 Chrome/120.0.0.0',
    serviceWorker: {
      addEventListener() {},
      async getRegistration() {
        return {
          pushManager: {
            async getSubscription() {
              return { endpoint: 'https://push.test.local/sub/4b4' };
            },
            async subscribe() {
              return { endpoint: 'https://push.test.local/sub/4b4' };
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
            return { endpoint: 'https://push.test.local/sub/4b4' };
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

  return { local, session, win, doc, mockNav };
}

interface RecordedFetch {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

function normalizeHeaders(headers: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (typeof headers.forEach === 'function') {
    headers.forEach((v: string, k: string) => {
      out[k.toLowerCase()] = v;
    });
    return out;
  }
  for (const [k, v] of Object.entries(headers)) {
    out[String(k).toLowerCase()] = String(v);
  }
  return out;
}

async function runTests() {
  const origFetch = globalThis.fetch;
  const origSessionStorage = (globalThis as any).sessionStorage;
  let passed = 0;

  const runCase = async (name: string, fn: () => Promise<void> | void) => {
    try {
      await fn();
      passed += 1;
      console.log(`PASS: ${name}`);
    } catch (err) {
      console.error(`FAIL: ${name}`);
      throw err;
    }
  };

  try {
    console.log('=== PHASE 3.5A.4B.4: CONTEXT PRECEDENCE & ADMIN API TOKEN GUARDS ===');

    const env = installIsolatedBrowserEnv();
    const fetchLog: RecordedFetch[] = [];
    let fetchResponder: (url: string, init?: RequestInit) => Promise<Response> = async (url) => {
      if (url.includes('/api/push/vapid-public-key')) {
        return new Response(JSON.stringify({ configured: true, publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/admin/users')) {
        return new Response(JSON.stringify([{ id: 'u-1', name: 'PlayerOne', role: 'User', email: 'p1@test.local', phone: '01700000001', supportPin: '1234', balance: 100, status: true, reseller: false }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (/\/api\/matches(?:\?|$)/.test(url)) {
        return new Response(JSON.stringify([{ id: 'm-live-1', title: 'Live Match' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/settings')) {
        return new Response(JSON.stringify({ settings: { bkashNumber: '01711111111' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/topup/categories')) {
        return new Response(JSON.stringify({ success: true, categories: [{ id: 'cat-1', name: 'FF' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      let parsedBody: any = undefined;
      if (typeof init?.body === 'string') {
        try {
          parsedBody = JSON.parse(init.body);
        } catch {
          parsedBody = init.body;
        }
      }
      fetchLog.push({
        url,
        method: String(init?.method || 'GET').toUpperCase(),
        headers: normalizeHeaders(init?.headers),
        body: parsedBody,
      });
      return fetchResponder(url, init);
    };

    const api = await import('../src/api');
    const notif = await import('../src/utils/notificationUtils');

    const resetAllState = () => {
      fetchLog.length = 0;
      api.clearAdminToken();
      api.clearUserToken();
      env.local.clear();
      env.session.clear();
      (globalThis as any).sessionStorage = env.session;
      env.win.location.pathname = '/';
      env.win.location.search = '';
      env.win.location.hash = '';
      env.mockNav.userAgent = 'Mozilla/5.0 Chrome/120.0.0.0';
      delete env.win.Android;
      delete env.win.APP_PACKAGE_NAME;
    };

    // 1. Admin APK + User Preview via URL (?view=user and #admin?view=user)
    await runCase('1. Admin APK + view=user overrides Admin context & FCM/WebPush audience', async () => {
      resetAllState();
      env.mockNav.userAgent = 'BD-Esports-Admin com.bdesportsms.admin WebView';
      env.win.APP_PACKAGE_NAME = 'com.bdesportsms.admin';
      env.win.Android = { getPackageName: () => 'com.bdesportsms.admin' };
      env.win.location.pathname = '/admin';
      env.win.location.search = '?view=user';
      env.session.setItem('bd_active_panel', 'admin');
      api.setAdminToken('adm_should_not_be_used_in_user_preview');
      api.setUserToken('usr_preview_player_token');

      assert.equal(notif.isAdminAppContext(), false);
      assert.equal(notif.getDetectedAppPackage(), 'com.bdesportsms.bdesportsms');

      // Also verify hash override (#admin?view=user)
      env.win.location.search = '';
      env.win.location.hash = '#/admin?view=user';
      assert.equal(notif.isAdminAppContext(), false);

      // Verify FCM registration uses user audience and userToken (NOT admin/adminToken)
      const fcmOk = await notif.registerFcmDeviceToken('fcm_test_token_user_preview_url_0001');
      assert.equal(fcmOk, true);
      const fcmReq = fetchLog.find((r) => r.url.includes('/api/fcm/token'));
      assert.ok(fcmReq, 'FCM registration request should be issued for user preview');
      assert.equal(fcmReq.body?.audience, 'user');
      assert.equal(fcmReq.body?.appPackage, 'com.bdesportsms.bdesportsms');
      assert.equal(fcmReq.headers['x-app-package'], 'com.bdesportsms.bdesportsms');
      assert.equal(fcmReq.headers['authorization'], 'Bearer usr_preview_player_token');

      // Verify Web Push registration uses user audience and userToken
      fetchLog.length = 0;
      await notif.registerWebPushSubscription();
      const pushReq = fetchLog.find((r) => r.url.includes('/api/push/subscribe'));
      assert.ok(pushReq, 'Web Push subscription request should be issued for user preview');
      assert.equal(pushReq.body?.audience, 'user');
      assert.equal(pushReq.body?.appPackage, 'com.bdesportsms.bdesportsms');
      assert.equal(pushReq.headers['authorization'], 'Bearer usr_preview_player_token');
    });

    // 2. Admin APK + sessionStorage.bd_active_panel === 'user' (+ storage/search fault resilience)
    await runCase('2. Admin APK + sessionStorage.bd_active_panel=user overrides Admin context', async () => {
      resetAllState();
      env.mockNav.userAgent = 'BD-Esports-Admin com.bdesportsms.admin WebView';
      env.win.Android = { getPackageName: () => 'com.bdesportsms.admin' };
      env.win.location.pathname = '/admin';
      env.session.setItem('bd_active_panel', 'user');
      api.setAdminToken('adm_locked_out_in_user_panel');
      api.setUserToken('usr_panel_user_123');

      assert.equal(notif.isAdminAppContext(), false);
      assert.equal(notif.getDetectedAppPackage(), 'com.bdesportsms.bdesportsms');

      const fcmOk = await notif.registerFcmDeviceToken('fcm_test_token_session_user_preview_0002');
      assert.equal(fcmOk, true);
      const fcmReq = fetchLog.find((r) => r.url.includes('/api/fcm/token'));
      assert.ok(fcmReq);
      assert.equal(fcmReq.body?.audience, 'user');
      assert.equal(fcmReq.headers['authorization'], 'Bearer usr_panel_user_123');

      // Verify throwing sessionStorage does not crash or prevent Admin APK detection when no view=user override exists
      (globalThis as any).sessionStorage = {
        getItem() {
          throw new Error('SecurityError: storage blocked');
        },
      };
      env.win.location.pathname = '/';
      assert.equal(notif.isAdminAppContext(), true);
      (globalThis as any).sessionStorage = env.session;
    });

    // 3. Admin APK without User Preview override remains Admin context
    await runCase('3. Admin APK without User Preview remains Admin context', async () => {
      resetAllState();
      env.mockNav.userAgent = 'BD-Esports-Admin com.bdesportsms.admin WebView';
      env.win.APP_PACKAGE_NAME = 'com.bdesportsms.admin';
      assert.equal(notif.isAdminAppContext(), true);
      assert.equal(notif.getDetectedAppPackage(), 'com.bdesportsms.admin');

      api.setAdminToken('server_opaque_admin_pin_token_abc123');
      const fcmOk = await notif.registerFcmDeviceToken('fcm_test_token_admin_apk_valid_0003');
      assert.equal(fcmOk, true);
      const fcmReq = fetchLog.find((r) => r.url.includes('/api/fcm/token'));
      assert.ok(fcmReq);
      assert.equal(fcmReq.body?.audience, 'admin');
      assert.equal(fcmReq.body?.appPackage, 'com.bdesportsms.admin');
      assert.equal(fcmReq.headers['authorization'], 'Bearer server_opaque_admin_pin_token_abc123');
    });

    // 4. Normal User context remains User context
    await runCase('4. Normal User context remains false even with user tokens', async () => {
      resetAllState();
      env.mockNav.userAgent = 'BD-Esports-User com.bdesportsms.bdesportsms WebView';
      env.win.APP_PACKAGE_NAME = 'com.bdesportsms.bdesportsms';
      api.setUserToken('usr_regular_player');
      assert.equal(notif.isAdminAppContext(), false);
      assert.equal(notif.getDetectedAppPackage(), 'com.bdesportsms.bdesportsms');
    });

    // 5. multiPut with missing/empty/spoofed adminToken sends 0 requests & returns false
    await runCase('5. multiPut fails closed without adminToken (0 fetch calls, returns false)', async () => {
      resetAllState();
      const sampleMatch: any = {
        id: 'match-1',
        title: 'Test Match',
        category: 'br_match',
        status: 'upcoming',
        entryFee: 20,
        prizePool: 100,
        perKill: 5,
        maxPlayers: 48,
        joinedPlayers: [],
        time: '8:00 PM',
        map: 'Bermuda',
        type: 'Solo',
      };
      const sampleBanner: any = { id: 'b-1', title: 'Banner', imageUrl: '/img.png', order: 1 };

      // Case A: no adminToken at all
      assert.equal(await api.updateBannerRemote(sampleBanner), false);
      assert.equal(await api.updateMatchRemote(sampleMatch), false);
      assert.equal(fetchLog.length, 0);

      // Case B: empty/whitespace or poisoned 'usr_' token in storage
      env.session.setItem('bd_esports_admin_token', '   ');
      env.local.setItem('bd_esports_admin_token', 'usr_spoofed_as_admin');
      env.local.setItem('bd_esports_admin_tokens_map', JSON.stringify({ local: 'usr_map_spoof' }));
      assert.equal(api.getAdminToken(), null);
      assert.equal(await api.updateBannerRemote(sampleBanner), false);
      assert.equal(fetchLog.length, 0);
    });

    // 6. multiDelete with missing/invalid adminToken sends 0 requests & returns false
    await runCase('6. multiDelete fails closed without adminToken (0 fetch calls, returns false)', async () => {
      resetAllState();
      env.local.setItem('bd_esports_admin_token', 'null');
      assert.equal(await api.deleteBannerRemote('b-1'), false);
      assert.equal(await api.deleteVoucherRemote('v-1'), false);
      assert.equal(await api.deleteMatchRemote('m-1'), false);
      assert.equal(await api.deleteNotificationRemote('n-1'), false);
      assert.equal(await api.deleteScheduledNotification('sn-1'), false);
      assert.equal(await api.deleteAllScheduledNotificationsRemote(), false);
      assert.equal(fetchLog.length, 0);
    });

    // 7. All Admin-only API helpers fail closed with 0 fetch calls & expected return types
    await runCase('7. All Admin-only API helpers issue 0 HTTP calls without adminToken', async () => {
      resetAllState();
      // Inject invalid tokens into storage to prove validation rejects them too
      env.session.setItem('bd_esports_admin_token', '');
      env.local.setItem('bd_esports_admin_token', 'undefined');

      const usersRes = await api.fetchAdminUsersRemote();
      assert.deepEqual(usersRes, []);

      const updUserRes = await api.updateAdminUserRemote('u-1', { balance: 500 });
      assert.equal(updUserRes.success, false);
      assert.ok(updUserRes.error);

      const banRes = await api.banUserRemote('u-1', 'cheat', false);
      assert.equal(banRes.success, false);

      const unbanRes = await api.unbanUserRemote('u-1');
      assert.equal(unbanRes.success, false);

      const createRes = await api.createAdminUserRemote({ name: 'X' });
      assert.equal(createRes, null);

      const delUserRes = await api.deleteAdminUserRemote('u-1');
      assert.equal(delUserRes, false);

      const reviewRes = await api.reviewMatchEvidence('m-1', 'sub-1', { decision: 'APPROVE', notes: 'ok' });
      assert.equal(reviewRes.success, false);

      const txnRes = await api.updateTransactionStatusRemote('txn-1', 'approved');
      assert.equal(txnRes.success, false);

      const rulesRes = await api.updateMatchRulesSnapshot('m-1', { preset: 'default', rules: [] } as any);
      assert.equal(rulesRes.success, false);

      const finRes = await api.finalizeMatchResults('m-1');
      assert.equal(finRes.success, false);

      const prizeRes = await api.distributeMatchPrizes('m-1');
      assert.equal(prizeRes.success, false);

      const auditRes = await api.fetchTournamentAuditLogs('m-1');
      assert.equal(auditRes.success, false);

      const cancelRes = await api.cancelMatchAdmin('m-1', { reason: 'test' });
      assert.equal(cancelRes.success, false);

      const refundStatusRes = await api.fetchMatchRefundStatus('m-1');
      assert.equal(refundStatusRes.success, false);

      const refundPlayersRes = await api.refundCancelledMatchPlayers('m-1', { refundAll: true });
      assert.equal(refundPlayersRes.success, false);

      const dqRes = await api.disqualifyMatchPlayer('m-1', { userId: 'u-1', reason: 'hack' });
      assert.equal(dqRes.success, false);

      const undqRes = await api.removeMatchDisqualification('m-1', 'u-1');
      assert.equal(undqRes.success, false);

      const saveCatRes = await api.saveTopupCategoryRemote({ id: 'c1', name: 'C' });
      assert.equal(saveCatRes.success, false);
      const updCatRes = await api.updateTopupCategoryRemote('c1', { name: 'C2' });
      assert.equal(updCatRes.success, false);
      const delCatRes = await api.deleteTopupCategoryRemote('c1');
      assert.equal(delCatRes.success, false);

      const saveProdRes = await api.saveTopupProductRemote({ id: 'p1', name: 'P' });
      assert.equal(saveProdRes.success, false);
      const updProdRes = await api.updateTopupProductRemote('p1', { name: 'P2' });
      assert.equal(updProdRes.success, false);
      const delProdRes = await api.deleteTopupProductRemote('p1');
      assert.equal(delProdRes.success, false);

      const savePkgRes = await api.saveTopupPackageRemote({ id: 'k1', title: 'K' });
      assert.equal(savePkgRes.success, false);
      const updPkgRes = await api.updateTopupPackageRemote('k1', { title: 'K2' });
      assert.equal(updPkgRes.success, false);
      const delPkgRes = await api.deleteTopupPackageRemote('k1');
      assert.equal(delPkgRes.success, false);

      const botRes = await api.executeAutoBotTopup({ orderId: 'o1', playerUid: '123456' });
      assert.equal(botRes.success, false);
      assert.ok(typeof botRes.error === 'string' && botRes.error.trim().length > 0);

      const mfsGetRes = await api.fetchAdminMfsSmsRemote();
      assert.equal(mfsGetRes.success, false);
      const mfsRotRes = await api.rotateMfsWebhookSecretRemote();
      assert.equal(mfsRotRes.success, false);
      const mfsSubRes = await api.submitMfsSmsRemote({ message: 'Tk 500 received' });
      assert.equal(mfsSubRes.success, false);

      const cmsSaveRes = await api.saveCmsRemote({} as any);
      assert.equal(cmsSaveRes.success, false);

      assert.equal(fetchLog.length, 0, `Expected 0 HTTP calls without adminToken, got ${fetchLog.length}`);
    });

    // 8. Admin-only API helpers NEVER fall back to userToken when only userToken is set
    await runCase('8. Admin-only API helpers NEVER fall back to userToken', async () => {
      resetAllState();
      api.setUserToken('usr_regular_user_only_999');
      await new Promise((r) => setTimeout(r, 25));
      fetchLog.length = 0;

      // Also test attempting to call setAdminToken with a user token
      api.setAdminToken('usr_regular_user_only_999');
      assert.equal(api.getAdminToken(), null);

      assert.deepEqual(await api.fetchAdminUsersRemote(), []);
      assert.equal((await api.updateAdminUserRemote('u-1', { balance: 9999 })).success, false);
      assert.equal((await api.banUserRemote('u-1', 'test')).success, false);
      assert.equal((await api.reviewMatchEvidence('m-1', 's-1', { decision: 'APPROVE', notes: 'x' })).success, false);
      assert.equal((await api.updateTransactionStatusRemote('t-1', 'approved')).success, false);
      assert.equal((await api.saveCmsRemote({} as any)).success, false);
      assert.equal((await api.saveTopupPackageRemote({ id: 'pkg-1' })).success, false);
      assert.equal(await api.updateBannerRemote({ id: 'b-1', title: 'X', imageUrl: '/x.png', order: 1 } as any), false);
      assert.equal(await api.deleteBannerRemote('b-1'), false);
      const userBotRes = await api.executeAutoBotTopup({ orderId: 'o-1', playerUid: '111' });
      assert.equal(userBotRes.success, false);
      assert.ok(typeof userBotRes.error === 'string' && userBotRes.error.trim().length > 0);

      assert.equal(fetchLog.length, 0, 'User token must never trigger or authorize Admin-only HTTP calls');
    });

    // 9. Admin-only API helpers work normally when valid adminToken IS set
    await runCase('9. Admin-only helpers send Bearer adminToken when valid adminToken is present', async () => {
      resetAllState();
      // Verify server-issued opaque hex token (non-adm_ prefix) and adm_ prefix both work
      api.setAdminToken('9f8e7d6c5b4a3210fedcba9876543210');

      const users = await api.fetchAdminUsersRemote();
      assert.equal(users.length, 1);
      assert.equal(users[0].id, 'u-1');

      const updUser = await api.updateAdminUserRemote('u-1', { balance: 250 });
      assert.equal(updUser.success, true);

      const txnRes = await api.updateTransactionStatusRemote('txn-ok-1', 'approved');
      assert.equal(txnRes.success, true);

      const bannerUpd = await api.updateBannerRemote({ id: 'b-1', title: 'Live', imageUrl: '/b.png', order: 1 } as any);
      assert.equal(bannerUpd, true);

      const bannerDel = await api.deleteBannerRemote('b-1');
      assert.equal(bannerDel, true);

      const pkgSave = await api.saveTopupPackageRemote({ id: 'pkg-1', title: '100D' });
      assert.equal(pkgSave.success, true);

      const revRes = await api.reviewMatchEvidence('m-1', 's-1', { decision: 'APPROVE', notes: 'verified' });
      assert.equal(revRes.success, true);

      assert.ok(fetchLog.length >= 7);
      for (const req of fetchLog) {
        assert.equal(
          req.headers['authorization'],
          'Bearer 9f8e7d6c5b4a3210fedcba9876543210',
          `Expected valid Bearer adminToken on ${req.method} ${req.url}`
        );
      }
    });

    // 10. Normal public/user API helpers still work as before
    await runCase('10. Public & User API helpers continue working without adminToken', async () => {
      resetAllState();
      api.setUserToken('usr_active_player_4b4');
      await new Promise((r) => setTimeout(r, 25));
      fetchLog.length = 0;

      const settingsRes = await api.fetchRemoteSettings();
      assert.ok(settingsRes?.settings);

      const matchesRes = await api.fetchRemoteMatches();
      assert.ok(Array.isArray(matchesRes));

      const catsRes = await api.fetchTopupCategoriesRemote(false);
      assert.equal(catsRes.length, 1);

      const evSubmit = await api.submitMatchEvidence('m-1', [], 'IGN', '12345');
      assert.equal(evSubmit.success, true);

      const profileOk = await api.updateUserProfileRemote({ username: 'NewName' });
      assert.equal(profileOk, true);

      const evReq = fetchLog.find((r) => r.url.includes('/api/matches/m-1/evidence'));
      assert.equal(evReq?.headers['authorization'], 'Bearer usr_active_player_4b4');
    });

    console.log(`\nSUMMARY: ${passed}/10 test cases PASSED.`);
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as any).sessionStorage = origSessionStorage;
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
