process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_PUSH_DISPATCH = 'true';

import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Strict Network Guard: allow ONLY 127.0.0.1 loopback to our test server and local mock OAuth/FCM server
let allowedPorts = new Set<number>();
function assertLoopbackOnly(urlStr: string) {
  const parsed = new URL(urlStr);
  const host = (parsed.hostname || '').toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`[NETWORK GUARD BLOCKED] External host rejected in isolated test: ${host} (${urlStr})`);
  }
  const p = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
  if (p === 3000 || !allowedPorts.has(p)) {
    throw new Error(`[NETWORK GUARD BLOCKED] Unauthorized port ${p} (${urlStr})`);
  }
}

const origFetch = global.fetch;
global.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  assertLoopbackOnly(urlStr);
  return origFetch(input, init);
};

https.request = function () {
  throw new Error('[NETWORK GUARD BLOCKED] Outbound HTTPS requests forbidden in isolated test');
} as any;

async function reqJson(
  baseUrl: string,
  route: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { rawText: text };
  }
  return { status: res.status, data };
}

async function runPhase1Tests() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — PHASE 1 NOTIFICATION REPAIR ISOLATED VERIFICATION ');
  console.log('=====================================================================\n');

  const dataDirBefore = fs.existsSync(path.resolve('data')) ? fs.readdirSync(path.resolve('data')).sort() : [];

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_phase1_notif_'));
  const primaryPath = path.join(tempDir, 'db.json');
  const backupPath = path.join(tempDir, 'db.backup.json');
  const journalDir = path.join(tempDir, 'journal');

  // 1. Spin up local mock OAuth2 + FCM HTTP v1 server on 127.0.0.1
  const fcmRequests: any[] = [];
  const deadTokenBehavior = new Map<string, { status: number; body: any }>();

  const mockFcmServer = http.createServer((req, res) => {
    let rawBody = '';
    req.on('data', (chunk) => {
      rawBody += chunk;
    });
    req.on('end', () => {
      if (req.url === '/oauth/token' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'mock_fcm_oauth_token_123', expires_in: 3600 }));
        return;
      }
      if (req.url === '/v1/projects/bd-esports-ms-79957/messages:send' && req.method === 'POST') {
        const parsed = JSON.parse(rawBody || '{}');
        fcmRequests.push({
          auth: req.headers.authorization,
          payload: parsed,
        });
        const tok = parsed?.message?.token;
        const failure = tok ? deadTokenBehavior.get(tok) : undefined;
        if (failure) {
          res.writeHead(failure.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(failure.body));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: `projects/bd-esports-ms-79957/messages/msg_${Date.now()}` }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => mockFcmServer.listen(0, '127.0.0.1', resolve));
  const mockFcmPort = (mockFcmServer.address() as AddressInfo).port;
  allowedPorts.add(mockFcmPort);

  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  process.env.FCM_ACCESS_TOKEN = 'mock_fcm_oauth_token_123';
  process.env.FCM_HTTP_V1_ENDPOINT = `http://127.0.0.1:${mockFcmPort}/v1/projects/bd-esports-ms-79957/messages:send`;
  process.env.FCM_PROJECT_ID = 'bd-esports-ms-79957';

  const { createPersistenceRuntime } = await import('../src/server/persistenceRuntime');
  const runtime = createPersistenceRuntime({ primaryPath, backupPath, journalDir });

  const serverMod = await import('../server');
  const {
    setPersistenceRuntimeForTest,
    setDBMemory,
    getDBMemory,
    startServer,
    setPushDispatchListenerForTest,
  } = serverMod;

  setPersistenceRuntimeForTest(runtime);

  const valid1x1PngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

  const seedDb: any = {
    users: [
      {
        id: 'usr_p1_user1',
        username: 'PlayerOne',
        email: 'player1@example.com',
        phone: '01711111111',
        freeFireUid: '111222333',
        freeFireIgn: 'PlayerOneFF',
        balance: 500,
        diamondBalance: 500,
      },
      {
        id: 'usr_p1_user2',
        username: 'PlayerTwo',
        email: 'player2@example.com',
        phone: '01722222222',
        freeFireUid: '444555666',
        freeFireIgn: 'PlayerTwoFF',
        balance: 500,
        diamondBalance: 500,
      },
    ],
    sessions: [],
    adminSessions: [],
    matches: [
      {
        id: 'match_p1_ev',
        title: 'Phase1 Clash Squad',
        category: 'cs_match',
        categoryLabel: 'Clash Squad',
        entryType: 'Solo',
        scheduleTime: new Date(Date.now() - 3600_000).toISOString(),
        winPrize: 100,
        entryFee: 20,
        perKill: 5,
        map: 'Bermuda',
        version: 'MOBILE',
        totalSlots: 8,
        joined: 1,
        joinedPlayers: [
          { userId: 'usr_p1_user1', username: 'PlayerOne', ign: 'PlayerOneFF', uid: '111222333' },
        ],
        status: 'ongoing',
        matchLifecycleStatus: 'RESULT_SUBMISSION',
        actualStartedAt: Date.now() - 3600_000,
        lockedDurationMinutes: 15,
        estimatedEndAt: Date.now() - 1800_000,
        resultSubmissionOpenedAt: Date.now() - 1800_000,
        evidenceDeadlineAt: Date.now() + 3600_000,
        results: [],
      },
    ],
    deletedMatchIds: [],
    transactions: [
      {
        id: 'tx_seed_dep_1',
        userId: 'usr_p1_user1',
        userName: 'PlayerOne',
        type: 'deposit',
        walletModule: 'tournament',
        amount: 500,
        status: 'approved',
        createdAt: Date.now() - 100000,
      },
      {
        id: 'tx_seed_dia_1',
        userId: 'usr_p1_user1',
        userName: 'PlayerOne',
        type: 'deposit',
        walletModule: 'diamond',
        amount: 500,
        status: 'approved',
        createdAt: Date.now() - 100000,
      },
    ],
    notifications: [],
    scheduledNotifications: [],
    pushSubscriptions: [],
    fcmTokens: [],
    mfsSmsRecords: [],
    topupPackages: [
      { id: 'bd_115', categoryId: 'idcode_bd', name: '115 Diamond', diamondAmount: 115, price: 85, isOutOfStock: false },
    ],
    topupCategories: [
      { id: 'idcode_bd', title: 'ID Code Topup (BD)', subtitle: 'Instant', isActive: true, order: 1 },
    ],
    topupProducts: [
      { id: 'prod_1', categoryId: 'idcode_bd', name: 'Test Product', isActive: true },
    ],
    vouchers: [],
    banners: [],
    cms: { menus: [], pages: [], sliders: [], popups: [] },
    tournamentSubmissions: [],
    tournamentAuditLogs: [],
    prizeAwards: [],
    securityState: { failedAttemptsCount: 0, lockoutUntilTime: 0, blockedAttacksCount: 0, bannedDevices: [] },
    notice: { title: 'Notice', message: '', active: false },
    settings: {
      bkashNumber: '01612456053',
      nagadNumber: '01612456053',
      rocketNumber: '01612456053',
      diamondBkashNumber: '01612456053',
      diamondNagadNumber: '01612456053',
      diamondRocketNumber: '01612456053',
      adminPin: '7788',
      moderatorPin: '1234',
      depositApprovalMode: 'manual',
      firebaseServiceAccount: 'MUST_NEVER_BE_RETURNED_TO_CLIENT',
      vapidPrivateKey: 'MUST_NEVER_BE_RETURNED_TO_CLIENT',
    },
  };

  setDBMemory(seedDb);

  const server = await startServer(0);
  const serverPort = (server.address() as AddressInfo).port;
  allowedPorts.add(serverPort);
  const baseUrl = `http://127.0.0.1:${serverPort}`;

  const capturedDispatches: any[] = [];
  setPushDispatchListenerForTest((payload) => {
    capturedDispatches.push(payload);
  });

  const signup1 = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    headers: { 'x-device-id': 'dev_p1_tester_001' },
    body: {
      username: 'PhaseOneTester',
      email: 'p1tester@example.com',
      phone: '01733333333',
      password: 'StrongPassword#2026',
      freeFireUid: '111222333',
      freeFireIgn: 'PlayerOneFF',
    },
  });
  assert(signup1.status === 200 || signup1.status === 201, `Signup 1 failed: ${JSON.stringify(signup1)}`);
  const user1Token = signup1.data.token as string;
  const user1Id = signup1.data.user.id as string;

  const signup2 = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    headers: { 'x-device-id': 'dev_p1_other_002' },
    body: {
      username: 'PhaseOneOther',
      email: 'p1other@example.com',
      phone: '01744444444',
      password: 'StrongPassword#2026',
      freeFireUid: '777888999',
      freeFireIgn: 'OtherFF',
    },
  });
  assert(signup2.status === 200 || signup2.status === 201, `Signup 2 failed: ${JSON.stringify(signup2)}`);
  const user2Token = signup2.data.token as string;

  // Give user1 verified match slot + approved balance in test DB
  const mem = getDBMemory();
  mem.matches[0].joinedPlayers.push({ userId: user1Id, username: 'PhaseOneTester', ign: 'PlayerOneFF', uid: '111222333' });
  mem.transactions.push({
    id: 'tx_u1_approved',
    userId: user1Id,
    userName: 'PhaseOneTester',
    type: 'deposit',
    walletModule: 'tournament',
    amount: 500,
    status: 'approved',
    createdAt: Date.now() - 50000,
  });
  setDBMemory(mem);

  // Verify Admin PIN to obtain adm_... token
  const adminLogin = await reqJson(baseUrl, '/api/admin/verify-pin', {
    method: 'POST',
    body: { pin: '7788' },
  });
  assert.strictEqual(adminLogin.status, 200);
  assert.strictEqual(adminLogin.data.role, 'owner');
  const adminToken = adminLogin.data.token as string;
  assert.ok(adminToken && adminToken.length >= 32, 'Expected valid admin token');
  const uploadedTestEvidencePaths: string[] = [];

  try {
    // TEST 1: Admin FCM & Web Push registration blocked for unauthenticated & User sessions
    const unauthAdminFcm = await reqJson(baseUrl, '/api/fcm/token', {
      method: 'POST',
      body: {
        token: 'fcm_admin_unauth_attempt_token_1234567890',
        platform: 'android-webintoapp-admin',
        audience: 'admin',
        appPackage: 'com.bdesportsms.admin',
      },
    });
    assert.strictEqual(unauthAdminFcm.status, 401);

    const userAdminFcm = await reqJson(baseUrl, '/api/fcm/token', {
      method: 'POST',
      token: user1Token,
      body: {
        token: 'fcm_admin_user_attempt_token_1234567890',
        platform: 'android-webintoapp-admin',
        audience: 'admin',
        appPackage: 'com.bdesportsms.admin',
      },
    });
    assert.strictEqual(userAdminFcm.status, 403);

    const userAdminPush = await reqJson(baseUrl, '/api/push/subscribe', {
      method: 'POST',
      token: user1Token,
      body: {
        subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/admin_attempt_user' },
        audience: 'admin',
        appPackage: 'com.bdesportsms.admin',
      },
    });
    assert.strictEqual(userAdminPush.status, 403);
    assert.strictEqual(userAdminPush.data.excludedAdmin, true);
    console.log('✓ Test 1 Passed: Unauthenticated & User attempts to register Admin FCM/WebPush strictly rejected');

    // TEST 2: Authenticated Admin CAN register Admin FCM token & Admin Web Push sub
    const adminFcmReg = await reqJson(baseUrl, '/api/fcm/token', {
      method: 'POST',
      token: adminToken,
      body: {
        token: 'fcm_valid_admin_token_0001_abcdefghij',
        platform: 'android-webintoapp-admin',
        audience: 'admin',
        appPackage: 'com.bdesportsms.admin',
      },
    });
    assert.strictEqual(adminFcmReg.status, 200);
    assert.strictEqual(adminFcmReg.data.audience, 'admin');
    assert.strictEqual(adminFcmReg.data.appPackage, 'com.bdesportsms.admin');

    const adminPushReg = await reqJson(baseUrl, '/api/push/subscribe', {
      method: 'POST',
      token: adminToken,
      body: {
        subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/admin_sub_valid_1' },
        audience: 'admin',
        appPackage: 'com.bdesportsms.admin',
      },
    });
    assert.strictEqual(adminPushReg.status, 200);
    assert.strictEqual(adminPushReg.data.audience, 'admin');
    console.log('✓ Test 2 Passed: Authenticated Admin FCM & Web Push registration accepted and tagged to com.bdesportsms.admin');

    // TEST 3: Register User FCM tokens (healthy + 2 dead tokens to verify pruning) & overwrite/delete protection
    const userFcmReg = await reqJson(baseUrl, '/api/fcm/token', {
      method: 'POST',
      token: user1Token,
      body: {
        token: 'fcm_valid_user_token_0001_abcdefghij',
        platform: 'android-webintoapp',
        audience: 'user',
        appPackage: 'com.bdesportsms.bdesportsms',
      },
    });
    assert.strictEqual(userFcmReg.status, 200);
    assert.strictEqual(userFcmReg.data.audience, 'user');
    assert.strictEqual(userFcmReg.data.appPackage, 'com.bdesportsms.bdesportsms');

    // Unauthenticated caller must NOT overwrite authenticated user's token
    const unauthOverwriteUser = await reqJson(baseUrl, '/api/fcm/token', {
      method: 'POST',
      body: {
        token: 'fcm_valid_user_token_0001_abcdefghij',
        platform: 'android-webintoapp',
        audience: 'user',
        appPackage: 'com.bdesportsms.bdesportsms',
      },
    });
    assert.strictEqual(unauthOverwriteUser.status, 403);

    // User session must NOT overwrite Admin's token
    const userOverwriteAdmin = await reqJson(baseUrl, '/api/fcm/token', {
      method: 'POST',
      token: user1Token,
      body: {
        token: 'fcm_valid_admin_token_0001_abcdefghij',
        platform: 'android-webintoapp',
        audience: 'user',
        appPackage: 'com.bdesportsms.bdesportsms',
      },
    });
    assert.strictEqual(userOverwriteAdmin.status, 403);

    // Cross-user deletion must be blocked (403)
    const crossUserDelete = await reqJson(baseUrl, '/api/fcm/token', {
      method: 'DELETE',
      token: user2Token,
      body: { token: 'fcm_valid_user_token_0001_abcdefghij' },
    });
    assert.strictEqual(crossUserDelete.status, 403);

    // Non-admin deletion of Admin token must be blocked (403)
    const userDeleteAdmin = await reqJson(baseUrl, '/api/fcm/token', {
      method: 'DELETE',
      token: user1Token,
      body: { token: 'fcm_valid_admin_token_0001_abcdefghij' },
    });
    assert.strictEqual(userDeleteAdmin.status, 403);
    console.log('✓ Test 3 Passed: Anti-overwrite and cross-user / non-admin token deletion protections verified');

    // TEST 4: Audience isolation + NO topic 'all' + Dead-token pruning in live mock FCM HTTP v1 dispatch
    await reqJson(baseUrl, '/api/fcm/token', {
      method: 'POST',
      token: user1Token,
      body: {
        token: 'fcm_dead_unregistered_token_123456789',
        platform: 'android-webintoapp',
        audience: 'user',
        appPackage: 'com.bdesportsms.bdesportsms',
      },
    });
    await reqJson(baseUrl, '/api/fcm/token', {
      method: 'POST',
      token: user2Token,
      body: {
        token: 'fcm_dead_sender_mismatch_1234567890',
        platform: 'android-webintoapp',
        audience: 'user',
        appPackage: 'com.bdesportsms.bdesportsms',
      },
    });
    deadTokenBehavior.set('fcm_dead_unregistered_token_123456789', {
      status: 404,
      body: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } },
    });
    deadTokenBehavior.set('fcm_dead_sender_mismatch_1234567890', {
      status: 403,
      body: { error: { status: 'PERMISSION_DENIED', details: [{ errorCode: 'SENDER_ID_MISMATCH' }] } },
    });

    fcmRequests.length = 0;
    const userBroadcast = await reqJson(baseUrl, '/api/notifications', {
      method: 'POST',
      token: adminToken,
      body: {
        notification: {
          id: 'notif_user_broadcast_1',
          title: 'নতুন টুর্নামেন্ট শুরু!',
          message: 'সবাই জয়েন করুন।',
          linkTab: 'play',
        },
      },
    });
    assert.strictEqual(userBroadcast.status, 200);

    // Must have sent ONLY to the 3 user tokens, ZERO to admin token, ZERO to topic 'all' or condition
    assert.strictEqual(fcmRequests.length, 3, `Expected 3 user FCM dispatches, got ${fcmRequests.length}`);
    for (const reqItem of fcmRequests) {
      assert.strictEqual(reqItem.payload.message.topic, undefined, 'Topic "all" must NEVER be used');
      assert.strictEqual(reqItem.payload.message.condition, undefined, 'Topic condition must NEVER be used');
      assert.notStrictEqual(reqItem.payload.message.token, 'fcm_valid_admin_token_0001_abcdefghij', 'Admin token must NOT receive user broadcast');
      assert.strictEqual(reqItem.payload.message.android.restricted_package_name, 'com.bdesportsms.bdesportsms');
      assert.strictEqual(reqItem.payload.message.data.audience, 'user');
    }

    // Dead tokens must be pruned from dbMemory.fcmTokens, healthy user & admin tokens retained
    const postPruneTokens = (getDBMemory() as any).fcmTokens || [];
    assert.strictEqual(postPruneTokens.some((t: any) => t.token === 'fcm_dead_unregistered_token_123456789'), false);
    assert.strictEqual(postPruneTokens.some((t: any) => t.token === 'fcm_dead_sender_mismatch_1234567890'), false);
    assert.strictEqual(postPruneTokens.some((t: any) => t.token === 'fcm_valid_user_token_0001_abcdefghij'), true);
    assert.strictEqual(postPruneTokens.some((t: any) => t.token === 'fcm_valid_admin_token_0001_abcdefghij'), true);
    console.log('✓ Test 4 Passed: User broadcast isolated from Admin APK, topic "all" eliminated, dead FCM tokens pruned');

    // TEST 5: Event-based Admin Notification Triggers (NO auto-approval, NO leakage to users)
    fcmRequests.length = 0;
    capturedDispatches.length = 0;

    // 5a. Pending Deposit
    const depRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: user1Token,
      body: {
        transaction: {
          id: `dep_p1_${Date.now()}`,
          type: 'deposit',
          walletModule: 'tournament',
          amount: 250,
          method: 'bKash',
          senderNumber: '01748291635',
          trxId: 'BKS9X7K2M4P',
        },
      },
    });
    assert.strictEqual(depRes.status, 200, `Deposit failed: ${JSON.stringify(depRes)}`);
    assert.strictEqual(depRes.data.transaction.status, 'pending', 'Deposit must NOT auto-approve');

    // 5b. Pending Withdrawal
    const wdRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: user1Token,
      body: {
        transaction: {
          id: `wd_p1_${Date.now()}`,
          type: 'withdraw',
          walletModule: 'tournament',
          amount: 100,
          method: 'bKash',
          senderNumber: '01748291635',
        },
      },
    });
    assert.strictEqual(wdRes.status, 200, `Withdraw failed: ${JSON.stringify(wdRes)}`);
    assert.strictEqual(wdRes.data.transaction.status, 'pending', 'Withdraw must NOT auto-approve');

    // 5c. Pending Direct MFS Diamond Top-Up
    const topupRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: user1Token,
      body: {
        packageId: 'bd_115',
        playerUid: '111222333',
        paymentMethod: 'bkash',
        senderNumber: '01748291635',
        trxId: 'TPN8Q4R9V2Z',
      },
    });
    assert.strictEqual(topupRes.status, 200, `Topup failed: ${JSON.stringify(topupRes)}`);
    assert.strictEqual(topupRes.data.status, 'pending', 'MFS Top-up must remain pending');

    // 5d. Tournament Evidence Submission & Dispute
    const evRes = await reqJson(baseUrl, '/api/matches/match_p1_ev/evidence', {
      method: 'POST',
      token: user1Token,
      body: {
        files: [{ fileName: 'proof.png', mimeType: 'image/png', base64Data: valid1x1PngBase64 }],
        userIgn: 'PlayerOneFF',
        userUid: '111222333',
      },
    });
    assert.strictEqual(evRes.status, 200, `Evidence failed: ${JSON.stringify(evRes)}`);
    for (const f of evRes.data?.submission?.files || []) {
      if (f?.storagePath) uploadedTestEvidencePaths.push(f.storagePath);
    }
    assert.notStrictEqual(evRes.data.submission.status, 'ADMIN_APPROVED', 'Evidence must NOT auto-approve');

    const dispRes = await reqJson(baseUrl, `/api/matches/match_p1_ev/evidence/${evRes.data.submission.id}/dispute`, {
      method: 'POST',
      token: user1Token,
      body: { reason: 'Opponent used glitch' },
    });
    assert.strictEqual(dispRes.status, 200, `Dispute failed: ${JSON.stringify(dispRes)}`);
    assert.strictEqual(dispRes.data.submission.status, 'DISPUTED');

    // Verify Admin FCM pushes arrived ONLY at fcm_valid_admin_token_0001_abcdefghij with com.bdesportsms.admin
    const adminDispatches = fcmRequests.filter((r) => r.payload?.message?.data?.audience === 'admin');
    assert.ok(adminDispatches.length >= 5, `Expected at least 5 Admin FCM dispatches (deposit, withdraw, topup, evidence, dispute), got ${adminDispatches.length}`);
    for (const admReq of adminDispatches) {
      assert.strictEqual(admReq.payload.message.token, 'fcm_valid_admin_token_0001_abcdefghij');
      assert.strictEqual(admReq.payload.message.android.restricted_package_name, 'com.bdesportsms.admin');
      assert.ok(String(admReq.payload.message.data.click_action).startsWith('/admin?adminTab='));
    }

    // Verify User /api/notifications and /api/sync-all contain ZERO admin-audience alerts
    const userNotifFeed = await reqJson(baseUrl, '/api/notifications', { token: user1Token });
    assert.strictEqual(userNotifFeed.status, 200);
    const leakedInUserNotifs = (userNotifFeed.data || []).some(
      (n: any) => n.audience === 'admin' || n.adminOnly === true || n.appPackage === 'com.bdesportsms.admin' || String(n.id || '').startsWith('NOTIF-ADMIN-')
    );
    assert.strictEqual(leakedInUserNotifs, false, 'Admin alerts must NEVER appear in User /api/notifications');

    const userSyncAll = await reqJson(baseUrl, '/api/sync-all', { token: user1Token });
    assert.strictEqual(userSyncAll.status, 200);
    const leakedInSyncAll = (userSyncAll.data?.notifications || []).some(
      (n: any) => n.audience === 'admin' || n.adminOnly === true || n.appPackage === 'com.bdesportsms.admin' || String(n.id || '').startsWith('NOTIF-ADMIN-')
    );
    assert.strictEqual(leakedInSyncAll, false, 'Admin alerts must NEVER appear in User /api/sync-all');
    console.log('✓ Test 5 Passed: All 5 Admin event triggers dispatch strictly to Admin APK without auto-approval or User feed leaks');

    // TEST 6: Admin logout cleanly unbinds Admin FCM token & Web Push sub
    const adminLogout = await reqJson(baseUrl, '/api/admin/logout', {
      method: 'POST',
      token: adminToken,
    });
    assert.strictEqual(adminLogout.status, 200);
    const postLogoutDb = getDBMemory() as any;
    assert.strictEqual(
      (postLogoutDb.fcmTokens || []).some((t: any) => t.token === 'fcm_valid_admin_token_0001_abcdefghij'),
      false,
      'Admin logout must unbind Admin FCM token'
    );
    assert.strictEqual(
      (postLogoutDb.pushSubscriptions || []).some((s: any) => s.endpoint === 'https://fcm.googleapis.com/fcm/send/admin_sub_valid_1'),
      false,
      'Admin logout must unbind Admin Web Push subscription'
    );
    console.log('✓ Test 6 Passed: Admin logout cleanly removes bound Admin FCM token & Web Push subscription');

    // TEST 7: Secret hygiene — firebaseServiceAccount & vapidPrivateKey stripped on GET & blocked on POST /api/settings
    const adminLogin2 = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    const adminToken2 = adminLogin2.data.token as string;

    const getSettingsRes = await reqJson(baseUrl, '/api/settings', { token: adminToken2 });
    assert.strictEqual(getSettingsRes.status, 200);
    assert.strictEqual(getSettingsRes.data.firebaseServiceAccount, undefined);
    assert.strictEqual(getSettingsRes.data.vapidPrivateKey, undefined);

    await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: adminToken2,
      body: {
        settings: {
          bkashNumber: '01612456053',
          firebaseServiceAccount: '{"private_key":"ATTACKER_KEY"}',
          vapidPrivateKey: 'ATTACKER_VAPID',
        },
      },
    });
    const dbAfterSettingsPost = getDBMemory() as any;
    assert.notStrictEqual(dbAfterSettingsPost.settings.firebaseServiceAccount, '{"private_key":"ATTACKER_KEY"}');
    assert.notStrictEqual(dbAfterSettingsPost.settings.vapidPrivateKey, 'ATTACKER_VAPID');
    console.log('✓ Test 7 Passed: Secret hygiene verified (firebaseServiceAccount & vapidPrivateKey stripped and protected)');

    // TEST 8: Production data/ directory strictly untouched
    const dataDirAfter = fs.existsSync(path.resolve('data')) ? fs.readdirSync(path.resolve('data')).sort() : [];
    assert.deepStrictEqual(dataDirAfter, dataDirBefore, 'Production data/ directory must remain untouched');
    console.log('✓ Test 8 Passed: Production data/ directory verified untouched');

    console.log('\n🎉 ALL 8 PHASE 1 NOTIFICATION REPAIR VERIFICATION CHECKS PASSED!');
  } finally {
    setPushDispatchListenerForTest(null);
    for (const p of uploadedTestEvidencePaths) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {}
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => mockFcmServer.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runPhase1Tests().catch((err) => {
  console.error('❌ PHASE 1 TEST FAILED:', err);
  process.exit(1);
});
