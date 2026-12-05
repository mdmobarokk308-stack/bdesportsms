/**
 * BD ESPORTS MS — CRITICAL SECURITY REMEDIATION REGRESSION SUITE
 *
 * Strictly isolated using temp PersistenceRuntime (os.tmpdir()) and ephemeral startServer(0).
 * Never mutates data/db.json or data/db.backup.json.
 */

import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';

const PROD_DB_PATH = path.resolve('data/db.json');
const PROD_BACKUP_PATH = path.resolve('data/db.backup.json');

function sha256File(p: string): string | null {
  if (!fs.existsSync(p)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

const preDbHash = sha256File(PROD_DB_PATH);
const preBackupHash = sha256File(PROD_BACKUP_PATH);
assert.strictEqual(preDbHash, preBackupHash, 'Production DB & backup must match before tests');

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
  return { status: res.status, data, rawText: text };
}

async function run() {
  process.env.NODE_ENV = 'test';
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_sec_remediation_'));
  const primaryPath = path.join(tempDir, 'db.json');
  const backupPath = path.join(tempDir, 'db.backup.json');
  const journalDir = path.join(tempDir, 'journal');

  const { createPersistenceRuntime } = await import('../src/server/persistenceRuntime');
  const runtime = createPersistenceRuntime({ primaryPath, backupPath, journalDir });

  const serverMod = await import('../server');
  const { setPersistenceRuntimeForTest, setDBMemory, getDBMemory, startServer } = serverMod;

  setPersistenceRuntimeForTest(runtime);

  const cleanDb: any = {
    users: [],
    sessions: [],
    adminSessions: [],
    matches: [
      {
        id: 'match_sec_1',
        title: 'Security Audit Solo',
        type: 'Solo',
        map: 'Bermuda',
        entryFee: 20,
        prizePool: 100,
        perKill: 10,
        maxSlots: 48,
        joinedCount: 0,
        joinedPlayers: [],
        startTime: '2026-12-01 20:00',
        status: 'open',
      },
    ],
    transactions: [],
    notifications: [],
    scheduledNotifications: [],
    pushSubscriptions: [],
    mfsSmsRecords: [],
    topupPackages: [
      { id: 'bd_25', categoryId: 'idcode_bd', name: '25 Diamond', diamondAmount: 25, price: 20, isOutOfStock: false },
    ],
    topupCategories: [
      { id: 'idcode_bd', title: 'BD UID TOPUP', subtitle: 'Instant', isActive: true, order: 1 },
    ],
    topupProducts: [
      { id: 'prod_1', categoryId: 'idcode_bd', name: 'Test Product', isActive: true },
    ],
    banners: [],
    vouchers: [],
    cms: { menus: [], pages: [], sliders: [], popups: [] },
    deletedMatchIds: [],
    tournamentSubmissions: [],
    tournamentAuditLogs: [],
    prizeAwards: [],
    securityState: { failedAttemptsCount: 0, lockoutUntilTime: 0, blockedAttacksCount: 0, bannedDevices: [] },
    notice: { title: 'Notice', message: '', active: false },
    settings: {
      adminPin: '7788',
      moderatorPin: '1234',
      bkashNumber: '01700000001',
      nagadNumber: '01800000001',
      rocketNumber: '01900000001',
      upayNumber: '01600000001',
      diamondBkashNumber: '01700000002',
      diamondNagadNumber: '01800000002',
      diamondRocketNumber: '01900000002',
      diamondUpayNumber: '01600000002',
      depositApprovalMode: 'manual',
    },
  };

  setDBMemory(cleanDb);

  const server = await startServer(0);
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Setup users & admin sessions
    const regAlice = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      headers: { 'x-device-id': 'dev_sec_alice_12345' },
      body: {
        username: 'alice_sec',
        email: 'alice.sec@example.com',
        phone: '01711112222',
        password: 'OldPassword123',
      },
    });
    assert(regAlice.status === 200 || regAlice.status === 201, `Expected 200/201, got ${regAlice.status}`);
    assert.strictEqual(regAlice.data.success, true);
    const aliceToken = regAlice.data.token as string;
    const aliceId = regAlice.data.user.id as string;

    const regBob = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      headers: { 'x-device-id': 'dev_sec_bob_12345' },
      body: {
        username: 'bob_sec',
        email: 'bob.sec@example.com',
        phone: '01811112222',
        password: 'BobPassword123',
      },
    });
    assert(regBob.status === 200 || regBob.status === 201, `Expected 200/201, got ${regBob.status}`);
    const bobToken = regBob.data.token as string;
    const bobId = regBob.data.user.id as string;

    const ownerLogin = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(ownerLogin.status, 200);
    assert.strictEqual(ownerLogin.data.role, 'owner');
    const ownerToken = ownerLogin.data.token as string;

    const modLogin = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '1234' },
    });
    assert.strictEqual(modLogin.status, 200);
    assert.strictEqual(modLogin.data.role, 'moderator');
    const modToken = modLogin.data.token as string;

    // ------------------------------------------------------------------
    // TEST 1: Password Reset OTP Leakage + Hardening
    // ------------------------------------------------------------------
    (globalThis as any).__bdLastTestResetOtp = null;
    const forgotRes = await reqJson(baseUrl, '/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.10.1' },
      body: { identifier: 'alice.sec@example.com' },
    });
    assert.strictEqual(forgotRes.status, 200);
    assert.strictEqual(forgotRes.data._dev_code, undefined, '_dev_code MUST NEVER be returned');
    const otpCapture = (globalThis as any).__bdLastTestResetOtp;
    assert(otpCapture && /^\d{6}$/.test(otpCapture.code), 'Test capture should hold 6-digit OTP');
    assert(!forgotRes.rawText.includes(otpCapture.code), 'OTP MUST NOT appear in HTTP response body');

    // Stored DB user must hold hash, never plaintext resetCode
    const aliceRecord = getDBMemory().users.find((u: any) => u.id === aliceId) as any;
    assert.strictEqual(aliceRecord.resetCode, undefined, 'Plaintext resetCode must NOT be stored in DB');
    assert(typeof aliceRecord.resetCodeHash === 'string' && aliceRecord.resetCodeHash.length === 64, 'SHA-256 resetCodeHash must be stored');

    // Immediate cooldown rate limit on repeat forgot-password
    const forgotCooldown = await reqJson(baseUrl, '/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.10.1' },
      body: { identifier: 'alice.sec@example.com' },
    });
    assert.strictEqual(forgotCooldown.status, 429, 'Repeat forgot-password within 60s must return 429');

    // Password length check
    const shortPwReset = await reqJson(baseUrl, '/api/auth/reset-password', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.10.2' },
      body: { identifier: 'alice.sec@example.com', resetCode: otpCapture.code, newPassword: '123' },
    });
    assert.strictEqual(shortPwReset.status, 400);

    // 5 failed OTP attempts invalidate the OTP and return 429 on 5th try
    for (let i = 1; i <= 4; i++) {
      const badTry = await reqJson(baseUrl, '/api/auth/reset-password', {
        method: 'POST',
        headers: { 'x-forwarded-for': `10.10.20.${i}` },
        body: { identifier: 'alice.sec@example.com', resetCode: '000000', newPassword: 'NewPassword123' },
      });
      assert.strictEqual(badTry.status, 400);
    }
    const fifthTry = await reqJson(baseUrl, '/api/auth/reset-password', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.20.5' },
      body: { identifier: 'alice.sec@example.com', resetCode: '000000', newPassword: 'NewPassword123' },
    });
    assert.strictEqual(fifthTry.status, 429, '5th wrong OTP attempt must return 429 and burn OTP');

    // Original OTP is now burned and rejected
    const burnedOtpTry = await reqJson(baseUrl, '/api/auth/reset-password', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.20.6' },
      body: { identifier: 'alice.sec@example.com', resetCode: otpCapture.code, newPassword: 'NewPassword123' },
    });
    assert.strictEqual(burnedOtpTry.status, 400, 'Burned OTP must not be usable');

    // Bob password reset: expired OTP rejected, valid OTP one-time use + revokes active sessions
    const forgotBob = await reqJson(baseUrl, '/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.10.3' },
      body: { identifier: 'bob.sec@example.com' },
    });
    assert.strictEqual(forgotBob.status, 200);
    const bobOtp = (globalThis as any).__bdLastTestResetOtp?.code;
    assert(/^\d{6}$/.test(bobOtp));

    const bobRecord = getDBMemory().users.find((u: any) => u.id === bobId) as any;
    const realExpiry = bobRecord.resetCodeExpires;
    bobRecord.resetCodeExpires = Date.now() - 1000;
    const expiredOtpRes = await reqJson(baseUrl, '/api/auth/reset-password', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.30.1' },
      body: { identifier: 'bob.sec@example.com', resetCode: bobOtp, newPassword: 'NewBobPassword123' },
    });
    assert.strictEqual(expiredOtpRes.status, 400, 'Expired OTP must be rejected');

    bobRecord.resetCodeExpires = realExpiry;
    const validResetRes = await reqJson(baseUrl, '/api/auth/reset-password', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.30.2' },
      body: { identifier: 'bob.sec@example.com', resetCode: bobOtp, newPassword: 'NewBobPassword123' },
    });
    assert.strictEqual(validResetRes.status, 200, 'Valid OTP reset must succeed');

    // Old session token for Bob must be revoked
    const syncBobAfterReset = await reqJson(baseUrl, '/api/sync-all', { token: bobToken });
    assert.strictEqual(syncBobAfterReset.status, 200);
    assert(
      !syncBobAfterReset.data.user,
      'Revoked session token after password reset must not authenticate user in sync-all'
    );

    // Reusing same OTP a second time must fail
    const reuseOtpRes = await reqJson(baseUrl, '/api/auth/reset-password', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.10.30.3' },
      body: { identifier: 'bob.sec@example.com', resetCode: bobOtp, newPassword: 'AnotherPassword123' },
    });
    assert.strictEqual(reuseOtpRes.status, 400, 'Reusing consumed OTP must fail');

    // ------------------------------------------------------------------
    // TEST 2: Google Auth Backdoor Protection
    // ------------------------------------------------------------------
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const testTokenInProd = await reqJson(baseUrl, '/api/auth/google', {
        method: 'POST',
        headers: { 'x-device-id': 'dev_prod_probe_1' },
        body: { idToken: 'test_google_token:evil123:evil@example.com' },
      });
      assert.strictEqual(testTokenInProd.status, 401, 'test_google_token MUST be rejected in production');
      assert.strictEqual(testTokenInProd.data.success, false);

      const forgedJwtRes = await reqJson(baseUrl, '/api/auth/google', {
        method: 'POST',
        headers: { 'x-device-id': 'dev_prod_probe_2' },
        body: { idToken: 'eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMjM0NTY3ODkwIiwiZW1haWwiOiJmYWtlQGV4YW1wbGUuY29tIn0.' },
      });
      assert.strictEqual(forgedJwtRes.status, 401, 'Forged unsigned JWT MUST be rejected');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }

    // ------------------------------------------------------------------
    // TEST 3 & TEST 4: Moderator Escalation & Security Status Auth
    // ------------------------------------------------------------------
    const unauthSecStatus = await reqJson(baseUrl, '/api/admin/security-status');
    assert.strictEqual(unauthSecStatus.status, 401, 'Unauthenticated /api/admin/security-status must return 401');

    const userSecStatus = await reqJson(baseUrl, '/api/admin/security-status', { token: aliceToken });
    assert(userSecStatus.status === 401 || userSecStatus.status === 403, 'User /api/admin/security-status must fail');

    const modSecStatus = await reqJson(baseUrl, '/api/admin/security-status', { token: modToken });
    assert.strictEqual(modSecStatus.status, 403, 'Moderator /api/admin/security-status must return 403');

    const ownerSecStatus = await reqJson(baseUrl, '/api/admin/security-status', { token: ownerToken });
    assert.strictEqual(ownerSecStatus.status, 200, 'Owner /api/admin/security-status must succeed');

    // Moderator forbidden on owner-level routes
    const modForbiddenCases: Array<[string, string, unknown]> = [
      ['POST', '/api/admin/users', { username: 'mod_created', email: 'm@example.com', password: 'Password1' }],
      ['PUT', `/api/admin/users/${aliceId}`, { balance: 99999 }],
      ['DELETE', `/api/admin/users/${aliceId}`, undefined],
      ['POST', '/api/transactions', { transaction: { id: 'TXN-MOD-1', userId: aliceId, type: 'deposit', amount: 500, status: 'approved' } }],
      ['POST', '/api/cms', { menus: [{ id: 'm1', label: 'Hacked' }] }],
      ['PUT', '/api/topup/packages/bd_25', { price: 1 }],
      ['DELETE', '/api/topup/packages/bd_25', undefined],
      ['PUT', '/api/topup/categories/idcode_bd', { title: 'Hacked' }],
      ['PUT', '/api/topup/products/prod_1', { name: 'Hacked' }],
    ];

    for (const [method, route, body] of modForbiddenCases) {
      const r = await reqJson(baseUrl, route, { method, token: modToken, body });
      assert.strictEqual(r.status, 403, `Expected 403 for moderator on ${method} ${route}, got ${r.status}`);
    }

    // Moderator still allowed on legitimate moderator endpoints
    const modListUsers = await reqJson(baseUrl, '/api/admin/users', { token: modToken });
    assert.strictEqual(modListUsers.status, 200, 'Moderator can view user list');
    const modBan = await reqJson(baseUrl, `/api/admin/users/${aliceId}/ban`, {
      method: 'POST',
      token: modToken,
      body: { reason: 'Mod check' },
    });
    assert.strictEqual(modBan.status, 200, 'Moderator can ban user');
    const modUnban = await reqJson(baseUrl, `/api/admin/users/${aliceId}/unban`, {
      method: 'POST',
      token: modToken,
    });
    assert.strictEqual(modUnban.status, 200, 'Moderator can unban user');

    // Owner succeeds on owner-only catalog route
    const ownerPkgUpdate = await reqJson(baseUrl, '/api/topup/packages/bd_25', {
      method: 'PUT',
      token: ownerToken,
      body: { price: 22 },
    });
    assert.strictEqual(ownerPkgUpdate.status, 200);

    // ------------------------------------------------------------------
    // TEST 5: Expired / Revoked / Banned Session Evidence Access
    // ------------------------------------------------------------------
    const dbRef = getDBMemory();
    const expiredUserToken = 'usr_expired_evidence_tok';
    const expiredAdminToken = 'expired_admin_evidence_tok';
    dbRef.sessions.push({
      token: expiredUserToken,
      userId: aliceId,
      username: 'alice_sec',
      createdAt: Date.now() - 100000,
      expiresAt: Date.now() - 1000,
    });
    dbRef.adminSessions.push({
      token: expiredAdminToken,
      role: 'owner',
      createdAt: Date.now() - 100000,
      expiresAt: Date.now() - 1000,
    });
    dbRef.tournamentSubmissions.push({
      id: 'sub_sec_1',
      matchId: 'match_sec_1',
      userId: aliceId,
      username: 'alice_sec',
      files: [{ fileId: 'file_sec_1', mimeType: 'image/png', storagePath: '/tmp/nonexistent.png' }],
      submittedAt: Date.now(),
    });

    const expUserEvList = await reqJson(baseUrl, '/api/matches/match_sec_1/evidence', { token: expiredUserToken });
    assert.strictEqual(expUserEvList.status, 401, 'Expired user session must get 401 on match evidence');

    const expAdminEvList = await reqJson(baseUrl, '/api/matches/match_sec_1/evidence', { token: expiredAdminToken });
    assert.strictEqual(expAdminEvList.status, 401, 'Expired admin session must get 401 on match evidence');

    const expUserEvFile = await reqJson(baseUrl, '/api/evidence/file/file_sec_1', { token: expiredUserToken });
    assert.strictEqual(expUserEvFile.status, 401, 'Expired user session must get 401 on evidence file');

    const expAdminEvFile = await reqJson(baseUrl, '/api/evidence/file/file_sec_1', { token: expiredAdminToken });
    assert.strictEqual(expAdminEvFile.status, 401, 'Expired admin session must get 401 on evidence file');

    // Valid user cannot view another user's evidence file (403)
    const bobEvFile = await reqJson(baseUrl, '/api/evidence/file/file_sec_1', {
      token: (await reqJson(baseUrl, '/api/auth/login', {
        method: 'POST',
        headers: { 'x-device-id': 'dev_sec_bob_12345' },
        body: { identifier: 'bob_sec', password: 'NewBobPassword123' },
      })).data.token,
    });
    assert.strictEqual(bobEvFile.status, 403, 'Non-owner user must get 403 on another user evidence file');

    // ------------------------------------------------------------------
    // TEST 6: Exposed VAPID Private Key Removal
    // ------------------------------------------------------------------
    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    const notifSrc = fs.readFileSync(path.resolve('src/utils/notificationUtils.ts'), 'utf8');
    assert(!serverSrc.includes('FIXED_VAPID_PRIVATE_KEY'), 'server.ts must not contain FIXED_VAPID_PRIVATE_KEY');
    assert(!serverSrc.includes('Z90YnMf5tVvjRdS'), 'Old committed VAPID private key must be removed');
    assert(!serverSrc.includes('BEKff-N_Wcpfk0zWH7Qw0z2P'), 'Old committed VAPID public key must be removed from server.ts');
    assert(!notifSrc.includes('BEKff-N_Wcpfk0zWH7Qw0z2P'), 'Hardcoded VAPID public key fallback must be removed from notificationUtils.ts');

    const vapidEndpoint = await reqJson(baseUrl, '/api/push/vapid-public-key');
    assert.strictEqual(vapidEndpoint.status, 200);
    assert.strictEqual(vapidEndpoint.data.configured, false);
    assert.strictEqual(vapidEndpoint.data.publicKey, '');

    // ------------------------------------------------------------------
    // TEST 7: Guest Voucher Order Lookup Hardening & Rate Limit
    // ------------------------------------------------------------------
    const guestOrder = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      body: {
        packageId: 'bd_25',
        playerUid: '7788990011',
        paymentMethod: 'bkash',
        senderNumber: '01755667788',
        trxId: 'SEC9988771',
      },
    });
    assert.strictEqual(guestOrder.status, 200);
    const guestOrderId = guestOrder.data.orderId as string;
    const guestAccessToken = guestOrder.data.guestAccessToken as string;
    assert(/^MS-[A-F0-9]{16}$/.test(guestOrderId), 'Order ID must be 16-hex cryptographic string');
    assert(/^gst_[a-f0-9]{64}$/.test(guestAccessToken), 'Guest order must issue gst_ token');

    // Bare X-My-Order-Ids lookup must NOT return the order
    const bareLookup = await reqJson(baseUrl, '/api/sync-all', {
      headers: { 'X-My-Order-Ids': guestOrderId, 'x-forwarded-for': '10.99.0.1' },
    });
    assert.strictEqual(bareLookup.status, 200);
    assert(!bareLookup.data.transactions.some((t: any) => t.orderId === guestOrderId));

    // Wrong token must NOT return the order
    const wrongTokLookup = await reqJson(baseUrl, '/api/sync-all', {
      headers: {
        'X-Guest-Order-Tokens': `${guestOrderId}:gst_${'0'.repeat(64)}`,
        'x-forwarded-for': '10.99.0.1',
      },
    });
    assert(!wrongTokLookup.data.transactions.some((t: any) => t.orderId === guestOrderId));

    // Valid token returns sanitized order projection without sensitive fields
    const validGuestLookup = await reqJson(baseUrl, '/api/sync-all', {
      headers: {
        'X-Guest-Order-Tokens': `${guestOrderId}:${guestAccessToken}`,
        'x-forwarded-for': '10.99.0.2',
      },
    });
    assert.strictEqual(validGuestLookup.status, 200);
    const foundGuestTxn = validGuestLookup.data.transactions.find((t: any) => t.orderId === guestOrderId);
    assert(foundGuestTxn, 'Valid guest token must return order');
    assert.strictEqual(foundGuestTxn.trxId, undefined, 'Guest view must omit trxId');
    assert.strictEqual(foundGuestTxn.senderNumber, undefined, 'Guest view must omit senderNumber');
    assert.strictEqual(foundGuestTxn.guestAccessTokenHash, undefined, 'Guest view must omit guestAccessTokenHash');

    // Brute-force failed guest lookups trigger 429
    let hitRateLimit = false;
    for (let i = 0; i < 15; i++) {
      const attempt = await reqJson(baseUrl, '/api/sync-all', {
        headers: {
          'X-Guest-Order-Tokens': `${guestOrderId}:gst_${i.toString(16).padStart(64, 'a')}`,
          'x-forwarded-for': '10.99.0.99',
        },
      });
      if (attempt.status === 429) {
        hitRateLimit = true;
        break;
      }
    }
    assert(hitRateLimit, 'Repeated invalid guest token lookups must trigger HTTP 429');

    // ------------------------------------------------------------------
    // TEST 8: Scheduled Notification Deletion & Auth + Persistence
    // ------------------------------------------------------------------
    const unauthSched = await reqJson(baseUrl, '/api/push/scheduled');
    assert.strictEqual(unauthSched.status, 401, 'GET /api/push/scheduled must require admin auth');

    const schedItem1 = { id: 'sched_sec_1', title: 'Test 1', message: 'Hello', scheduledTime: Date.now() + 60000, status: 'pending' };
    const schedItem2 = { id: 'sched_sec_2', title: 'Test 2', message: 'World', scheduledTime: Date.now() + 120000, status: 'pending' };
    await reqJson(baseUrl, '/api/push/scheduled', { method: 'POST', token: modToken, body: { notification: schedItem1 } });
    await reqJson(baseUrl, '/api/push/scheduled', { method: 'POST', token: modToken, body: { notification: schedItem2 } });

    const delOne = await reqJson(baseUrl, '/api/push/scheduled/sched_sec_1', { method: 'DELETE', token: modToken });
    assert.strictEqual(delOne.status, 200);
    assert.strictEqual(delOne.data.count, 1);

    const listAfterOne = await reqJson(baseUrl, '/api/push/scheduled', { token: modToken });
    assert.strictEqual(listAfterOne.status, 200);
    assert.strictEqual(listAfterOne.data.length, 1);
    assert.strictEqual(listAfterOne.data[0].id, 'sched_sec_2');

    // Simulate reload from disk to prove deletion persisted cleanly
    const reloaded = JSON.parse(fs.readFileSync(primaryPath, 'utf8'));
    assert.strictEqual(reloaded.scheduledNotifications.length, 1);
    assert.strictEqual(reloaded.scheduledNotifications[0].id, 'sched_sec_2');

    const clearAll = await reqJson(baseUrl, '/api/push/scheduled', { method: 'DELETE', token: modToken });
    assert.strictEqual(clearAll.status, 200);
    assert.strictEqual(clearAll.data.count, 0);
    const reloadedAfterClear = JSON.parse(fs.readFileSync(primaryPath, 'utf8'));
    assert.strictEqual(reloadedAfterClear.scheduledNotifications.length, 0);

    // ------------------------------------------------------------------
    // TEST 9: Sensitive File Access Blocking, Bypass Resistance & Ignore Files
    // ------------------------------------------------------------------
    const sensitiveRoutes = [
      '/firebase-service-account.json',
      '/firebase-service-account.json?download=1',
      '/%66irebase-service-account.json',
      '/%2566irebase-service-account.json',
      '/foo/../firebase-service-account.json',
      '/..%2ffirebase-service-account.json',
      '/@fs' + process.cwd() + '/firebase-service-account.json',
      '/serviceAccountKey.json',
      '/data/db.json',
      '/data/db.backup.json',
      '/%64ata/db.json',
      '/data/./db.json',
      '/@fs' + process.cwd() + '/data/db.json',
      '/server.ts',
      '/server.js',
      '/server.js.map',
      '/dist/server.js',
      '/dist/server.js.map',
      '/scripts/cleanup-media.js',
      '/.env',
      '/.env.example',
      '/.env.local',
      '/.git/config',
    ];

    for (const p of sensitiveRoutes) {
      const resp = await fetch(`${baseUrl}${p}`);
      const body = await resp.text();
      assert.strictEqual(resp.status, 404, `Sensitive path ${p} must return 404, got ${resp.status}`);
      assert(!body.includes('PRIVATE KEY') && !body.includes('express('), `Sensitive path ${p} leaked content`);
    }

    // Legitimate public assets and API routes remain accessible
    for (const okRoute of ['/manifest.json', '/.well-known/assetlinks.json', '/api/push/vapid-public-key', '/api/sync-all']) {
      const resp = await fetch(`${baseUrl}${okRoute}`);
      assert.strictEqual(resp.status, 200, `Legitimate route ${okRoute} must return 200, got ${resp.status}`);
    }

    // Verify .gitignore, .dockerignore, .gcloudignore contain required exclusions
    for (const ig of ['.gitignore', '.dockerignore', '.gcloudignore']) {
      const txt = fs.readFileSync(path.resolve(ig), 'utf8');
      assert(txt.includes('firebase-service-account.json'), `${ig} must exclude firebase-service-account.json`);
      assert(txt.includes('serviceAccountKey.json'), `${ig} must exclude serviceAccountKey.json`);
      assert(txt.includes('data/'), `${ig} must exclude data/`);
    }

    console.log('✅ ALL 9 SECURITY REMEDIATION & SENSITIVE FILE PROTECTION CHECKS PASSED!');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });

    const postDbHash = sha256File(PROD_DB_PATH);
    const postBackupHash = sha256File(PROD_BACKUP_PATH);
    assert.strictEqual(postDbHash, preDbHash, 'Production data/db.json MUST NOT be modified');
    assert.strictEqual(postBackupHash, preBackupHash, 'Production data/db.backup.json MUST NOT be modified');
  }
}

run().catch((err) => {
  console.error('❌ Security remediation verification failed:', err);
  process.exit(1);
});
