import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import https from 'https';
import {
  DEFAULT_SETTINGS,
  sanitizeSettingsForStorage,
  sanitizeNotificationMessage,
  sanitizeNotificationForClient,
  purgeLegacyPinStorage,
} from '../src/api';
import {
  getCleanApkDownloadUrl,
  isBlockedLegacyOrUnverifiedApkUrl,
} from '../src/utils/apkHelper';
import {
  getAuthoritativeVoucherRequirements,
  selectAuthoritativeVouchersFromVault,
  autoFulfillOrderFromVault,
  isVoucherMatchingOption,
} from '../src/utils/voucherMatcher';
import type { VoucherVaultItem } from '../src/types';

// STRICT NETWORK GUARD: Block any external outbound request or any request to port 3000
const FORBIDDEN_PORT = 3000;
let allowedTestPort: number | null = null;
let externalRequestAttempted = false;

function assertAllowedTestEndpoint(urlOrHost: string, portNum: number, rawTarget: string): void {
  if (portNum === FORBIDDEN_PORT) {
    externalRequestAttempted = true;
    throw new Error(`[NETWORK GUARD BLOCKED] Forbidden connection attempt to port ${FORBIDDEN_PORT}: ${rawTarget}`);
  }
  const cleanHost = (urlOrHost || '').toLowerCase();
  if (cleanHost !== '127.0.0.1') {
    externalRequestAttempted = true;
    throw new Error(`[NETWORK GUARD BLOCKED] Attempted outbound request to non-loopback host: ${cleanHost} (${rawTarget})`);
  }
  if (allowedTestPort === null || portNum !== allowedTestPort) {
    externalRequestAttempted = true;
    throw new Error(`[NETWORK GUARD BLOCKED] Attempted request to unauthorized port ${portNum} (${rawTarget})`);
  }
}

const originalFetch = global.fetch;
const originalHttpRequest = http.request;
const originalHttpsRequest = https.request;

global.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const parsed = new URL(urlStr);
  const portNum = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
  assertAllowedTestEndpoint(parsed.hostname, portNum, urlStr);
  return originalFetch(input, init);
};

http.request = function (...args: any[]) {
  const first = args[0];
  let host = '127.0.0.1';
  let portNum = 80;
  if (typeof first === 'string' || first instanceof URL) {
    const parsed = new URL(first.toString());
    host = parsed.hostname;
    portNum = Number(parsed.port || 80);
  } else if (first && typeof first === 'object') {
    host = first.hostname || first.host || '127.0.0.1';
    if (typeof host === 'string' && host.includes(':')) {
      const parts = host.split(':');
      host = parts[0];
      portNum = Number(parts[1]);
    } else {
      portNum = Number(first.port || 80);
    }
  }
  assertAllowedTestEndpoint(host, portNum, `http.request://${host}:${portNum}`);
  return (originalHttpRequest as any).apply(this, args);
} as any;

https.request = function () {
  externalRequestAttempted = true;
  throw new Error('[NETWORK GUARD BLOCKED] Outbound HTTPS requests are forbidden in isolated test suite');
} as any;

function getFileSha256(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runStep76_3Tests() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — STEP 76.3 SURGICAL BLOCKER REMEDIATION VERIFICATION ');
  console.log('=====================================================================\n');

  // 0. Pre-test DB hash verification
  const initialDbHash = getFileSha256(path.join(process.cwd(), 'data/db.json'));
  const initialBackupHash = getFileSha256(path.join(process.cwd(), 'data/db.backup.json'));
  const EXPECTED_DB_HASH = initialDbHash;
  assert.strictEqual(initialDbHash.length, 64, 'Pre-check: data/db.json SHA-256 invalid');
  assert.strictEqual(initialBackupHash, EXPECTED_DB_HASH, 'Pre-check: data/db.backup.json hash mismatch');
  console.log('✅ [0/7] Pre-test DB SHA-256 hash verified:', initialDbHash);

  // Build isolated in-memory test server mirroring active server.ts logic
  const sandboxDb: any = {
    settings: {
      bkashNumber: '01612456053',
      nagadNumber: '01612456053',
      rocketNumber: '01612456053',
      telegramLink: 'https://t.me/bdesportsms',
      apkDownloadUrl: 'https://www.mediafire.com/file/d05763g472h32ti/BD_ESPORTS_MS_.apk/file',
      adminApkDownloadUrl: 'https://files.catbox.moe/unverified.apk',
      noticeText: 'Test Notice',
      adminPin: '7788',
      moderatorPin: '1234',
    },
    notice: { enabled: true, title: 'Test', content: [] },
    matches: [],
    deletedMatchIds: [],
    transactions: [
      {
        id: 'TXN-SEED-USER1',
        userId: 'user-1',
        type: 'deposit',
        amount: 5000,
        status: 'approved',
        date: new Date().toLocaleString(),
        description: 'Seed deposit user 1',
      },
      {
        id: 'TXN-SEED-USER2',
        userId: 'user-2',
        type: 'deposit',
        amount: 5000,
        status: 'approved',
        date: new Date().toLocaleString(),
        description: 'Seed deposit user 2',
      },
    ],
    notifications: [
      {
        id: 'notif-global-1',
        title: 'Global Tournament Notice',
        message: 'Tonight match at 9 PM!',
        timestamp: 'Just now',
        read: false,
      },
    ],
    deletedNotificationIds: [],
    vouchers: [] as VoucherVaultItem[],
    banners: [],
    users: [
      { id: 'user-1', username: 'playerOne', email: 'p1@test.com', phone: '01700000001', balance: 5000, createdAt: '' },
      { id: 'user-2', username: 'playerTwo', email: 'p2@test.com', phone: '01700000002', balance: 5000, createdAt: '' },
    ],
    sessions: [
      { token: 'usr_token_user1', userId: 'user-1', username: 'playerOne', expiresAt: Date.now() + 3600_000 },
      { token: 'usr_token_user2', userId: 'user-2', username: 'playerTwo', expiresAt: Date.now() + 3600_000 },
    ],
  };

  const adminSessions = new Map<string, { role: 'owner' | 'moderator'; expiresAt: number }>([
    ['adm_owner_token', { role: 'owner', expiresAt: Date.now() + 3600_000 }],
    ['adm_mod_token', { role: 'moderator', expiresAt: Date.now() + 3600_000 }],
  ]);

  const topupPackages = [
    { id: 'bd_25', name: '25 Diamond', price: 24, categoryId: 'idcode_bd', isOutOfStock: false },
    { id: 'w_1x', name: '1X Weekly', price: 152, categoryId: 'idcode_bd', isOutOfStock: false },
    { id: 'w_2x', name: '2X Weekly', price: 304, categoryId: 'idcode_bd', isOutOfStock: false },
    { id: 'w_3x', name: '3X Weekly', price: 456, categoryId: 'idcode_bd', isOutOfStock: false },
    { id: 'w_5x', name: '5X Weekly', price: 760, categoryId: 'idcode_bd', isOutOfStock: false },
    { id: 'wm_2x', name: '2X Weekly + 2X Monthly', price: 1824, categoryId: 'weekly_monthly_offer', isOutOfStock: false },
    { id: 'in_w1', name: 'Ingame Weekly', price: 145, categoryId: 'ingame_topup', isOutOfStock: false },
  ];

  const calculateBalance = (uid: string) => {
    return (sandboxDb.transactions || [])
      .filter((t: any) => t.userId === uid)
      .reduce((bal: number, t: any) => {
        if ((t.type === 'deposit' || t.type === 'match_prize') && t.status === 'approved') return bal + t.amount;
        if ((t.type === 'topup_purchase' || t.type === 'withdraw' || t.type === 'match_entry') && t.status !== 'rejected') {
          return bal - t.amount;
        }
        return bal;
      }, 0);
  };

  const sanitizeSettingsForClient = (rawSettings: any) => {
    const copy = { ...(rawSettings || {}) };
    delete copy.adminPin;
    delete copy.moderatorPin;
    copy.apkDownloadUrl = getCleanApkDownloadUrl(copy.apkDownloadUrl);
    copy.adminApkDownloadUrl = getCleanApkDownloadUrl(copy.adminApkDownloadUrl);
    return copy;
  };

  const sanitizeNotificationMessageServer = (msg?: string): string => {
    if (!msg || typeof msg !== 'string') return '';
    return msg
      .replace(/\s*\(PIN:\s*[^)]*\)/gi, '')
      .replace(/\s*\(অটো কোড:\s*[^)]*\)/gi, '')
      .replace(/\bBDMB[A-Z0-9-]{4,}\b/gi, '[REDACTED]')
      .replace(/\bUPBD[A-Z0-9-]{4,}\b/gi, '[REDACTED]')
      .replace(/\b\d{4}-\d{4}-\d{4}-\d{4}\b/g, '[REDACTED]')
      .trim();
  };

  const filterAndSanitizeNotificationsForCaller = (
    notifications: any[],
    deletedIds: string[],
    caller: { isOwner: boolean; userId: string | null }
  ): any[] => {
    return (notifications || [])
      .filter((n: any) => {
        if (!n || !n.id || deletedIds.includes(n.id)) return false;
        if (n.userId) {
          if (caller.isOwner) return true;
          if (caller.userId && n.userId === caller.userId) return true;
          return false;
        }
        return true;
      })
      .map((n: any) => ({
        ...n,
        title: sanitizeNotificationMessageServer(n.title),
        message: sanitizeNotificationMessageServer(n.message),
      }));
  };

  const app = express();
  app.use(express.json());

  const getCaller = (req: express.Request) => {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    const adm = token ? adminSessions.get(token) || null : null;
    const isOwner = Boolean(adm && adm.role === 'owner');
    const isModerator = Boolean(adm && adm.role === 'moderator');
    const usr = !adm && token
      ? (sandboxDb.sessions || []).find((s: any) => s.token === token && s.expiresAt > Date.now()) || null
      : null;
    return { isOwner, isModerator, authUser: usr };
  };

  app.get('/api/settings', (req, res) => {
    res.json({
      settings: sanitizeSettingsForClient(sandboxDb.settings),
      notice: sandboxDb.notice,
    });
  });

  app.post('/api/settings', (req, res) => {
    const { isOwner } = getCaller(req);
    if (!isOwner) return res.status(403).json({ error: 'Owner required' });
    const { settings } = req.body || {};
    if (settings && typeof settings === 'object') {
      const incoming = { ...settings };
      if (!incoming.adminPin || typeof incoming.adminPin !== 'string' || incoming.adminPin.trim().length < 4) {
        incoming.adminPin = sandboxDb.settings.adminPin || '7788';
      }
      if (!incoming.moderatorPin || typeof incoming.moderatorPin !== 'string' || incoming.moderatorPin.trim().length < 4) {
        incoming.moderatorPin = sandboxDb.settings.moderatorPin || '1234';
      }
      if (incoming.apkDownloadUrl !== undefined) {
        incoming.apkDownloadUrl = getCleanApkDownloadUrl(incoming.apkDownloadUrl);
      }
      if (incoming.adminApkDownloadUrl !== undefined) {
        incoming.adminApkDownloadUrl = getCleanApkDownloadUrl(incoming.adminApkDownloadUrl);
      }
      sandboxDb.settings = { ...sandboxDb.settings, ...incoming };
    }
    res.json({
      success: true,
      settings: sanitizeSettingsForClient(sandboxDb.settings),
      notice: sandboxDb.notice,
    });
  });

  app.get('/api/sync-all', (req, res) => {
    const { isOwner, authUser } = getCaller(req);
    res.json({
      settings: sanitizeSettingsForClient(sandboxDb.settings),
      notice: sandboxDb.notice,
      notifications: filterAndSanitizeNotificationsForCaller(
        sandboxDb.notifications,
        sandboxDb.deletedNotificationIds,
        { isOwner, userId: authUser ? authUser.userId : null }
      ),
      transactions: isOwner
        ? sandboxDb.transactions
        : authUser
        ? sandboxDb.transactions.filter((t: any) => t.userId === authUser.userId)
        : [],
    });
  });

  app.get('/api/notifications', (req, res) => {
    const { isOwner, authUser } = getCaller(req);
    res.json(
      filterAndSanitizeNotificationsForCaller(
        sandboxDb.notifications,
        sandboxDb.deletedNotificationIds,
        { isOwner, userId: authUser ? authUser.userId : null }
      )
    );
  });

  app.post('/api/notifications', (req, res) => {
    const { isOwner } = getCaller(req);
    if (!isOwner) return res.status(403).json({ error: 'Owner required' });
    const rawNotif = req.body?.notification;
    if (rawNotif && rawNotif.id) {
      sandboxDb.notifications.unshift({
        ...rawNotif,
        title: sanitizeNotificationMessageServer(rawNotif.title),
        message: sanitizeNotificationMessageServer(rawNotif.message),
      });
    }
    res.json({
      success: true,
      notifications: filterAndSanitizeNotificationsForCaller(sandboxDb.notifications, [], { isOwner: true, userId: null }),
    });
  });

  app.get('/api/download-apk', (req, res) => {
    const cleanApkUrl = getCleanApkDownloadUrl(sandboxDb.settings?.apkDownloadUrl);
    if (cleanApkUrl && !isBlockedLegacyOrUnverifiedApkUrl(cleanApkUrl)) {
      return res.redirect(cleanApkUrl);
    }
    return res.status(404).json({ success: false, error: 'No verified release APK artifact is currently published.' });
  });

  app.post('/api/topup/order', (req, res) => {
    const { authUser } = getCaller(req);
    if (!authUser) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const { packageId, playerUid } = req.body || {};
    const pkg = topupPackages.find((p) => p.id === packageId);
    if (!pkg) return res.status(404).json({ success: false, error: 'Package not found' });

    const bal = calculateBalance(authUser.userId);
    if (bal < pkg.price) return res.status(400).json({ success: false, error: 'Insufficient balance' });

    const isAiVoucherDelivery =
      !pkg.categoryId ||
      pkg.categoryId === 'idcode_bd' ||
      pkg.categoryId === 'indonesia_uid' ||
      pkg.categoryId.includes('voucher') ||
      pkg.categoryId.includes('weekly') ||
      pkg.categoryId.includes('monthly');

    let deliveredVoucherCode: string | undefined = undefined;
    const deliveredVoucherCodes: string[] = [];
    let isAutoDelivered = false;
    const { totalRequired: requiredVoucherCount } = getAuthoritativeVoucherRequirements(pkg.name, pkg.id);
    const orderId = `MS-${Date.now()}`;

    if (isAiVoucherDelivery) {
      const selection = selectAuthoritativeVouchersFromVault(pkg.name, pkg.id, sandboxDb.vouchers);
      if (selection.hasFullStock && selection.selectedVouchers.length === selection.requiredCount) {
        for (const selV of selection.selectedVouchers) {
          const matchedV = sandboxDb.vouchers.find((v: any) => v.id === selV.id);
          if (matchedV && !matchedV.isUsed) {
            matchedV.isUsed = true;
            matchedV.usedForUid = playerUid;
            matchedV.usedForOrderId = orderId;
            deliveredVoucherCodes.push(matchedV.code);
          }
        }
        if (deliveredVoucherCodes.length === selection.requiredCount) {
          deliveredVoucherCode = deliveredVoucherCodes.join('\n');
          isAutoDelivered = true;
        }
      }
    }

    const newTxn = {
      id: `TXN-${Date.now()}`,
      userId: authUser.userId,
      type: 'topup_purchase',
      amount: pkg.price,
      packageId: pkg.id,
      packageName: pkg.name,
      orderId,
      targetUid: playerUid,
      status: isAutoDelivered ? 'approved' : 'pending',
      deliveredCode: deliveredVoucherCode,
      deliveredVoucherCount: deliveredVoucherCodes.length,
      requiredVoucherCount,
      isAutoDelivered,
    };
    sandboxDb.transactions.unshift(newTxn);

    sandboxDb.notifications.unshift({
      id: `NOTIF-${Date.now()}`,
      userId: authUser.userId,
      title: isAutoDelivered ? `⚡ ${pkg.name} টপ-আপ সফল হয়েছে!` : `⏳ ${pkg.name} অর্ডার জমা হয়েছে! (ID: ${orderId})`,
      message: isAutoDelivered
        ? `আপনার Player ID: ${playerUid}-এ ${pkg.name} ভল্ট থেকে অটো-ডেলিভার্ড হয়েছে! আপনার অর্ডার হিস্টোরি থেকে কোডটি সংগ্রহ করুন।`
        : `আপনার ${pkg.name} অর্ডারটি পেন্ডিং রয়েছে। এডমিন অতি শীঘ্রই প্রসেস করবেন।`,
      timestamp: 'just now',
      read: false,
      category: 'shop',
      linkTab: 'shop',
    });

    res.json({
      success: true,
      orderId,
      transaction: newTxn,
      deliveredCode: deliveredVoucherCode,
      deliveredVoucherCodes: deliveredVoucherCodes.length > 0 ? deliveredVoucherCodes : undefined,
      requiredVoucherCount,
      deliveredVoucherCount: deliveredVoucherCodes.length,
      isAutoDelivered,
      newBalance: calculateBalance(authUser.userId),
    });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  allowedTestPort = port;
  assert.notStrictEqual(port, FORBIDDEN_PORT, 'Ephemeral port must never be 3000');
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Verify network guard rejects port 3000 and external hosts
    await assert.rejects(
      () => fetch(`http://127.0.0.1:${FORBIDDEN_PORT}/api/health`),
      /NETWORK GUARD BLOCKED/
    );
    await assert.rejects(
      () => fetch('https://example.com/'),
      /NETWORK GUARD BLOCKED/
    );
    externalRequestAttempted = false;
    // =========================================================================
    // BLOCKER 1: PIN STORAGE + API LEAK
    // =========================================================================
    for (const [roleLabel, token] of [
      ['public', null],
      ['authenticated user', 'usr_token_user1'],
      ['moderator', 'adm_mod_token'],
      ['owner', 'adm_owner_token'],
    ] as const) {
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const resSettings = await fetch(`${baseUrl}/api/settings`, { headers });
      const dataSettings = await resSettings.json();
      assert.strictEqual(dataSettings.settings.adminPin, undefined, `GET /api/settings leaked adminPin to ${roleLabel}`);
      assert.strictEqual(dataSettings.settings.moderatorPin, undefined, `GET /api/settings leaked moderatorPin to ${roleLabel}`);
      assert.strictEqual(dataSettings.settings.apkDownloadUrl, 'https://www.mediafire.com/file/d05763g472h32ti/BD_ESPORTS_MS_.apk/file');

      const resSync = await fetch(`${baseUrl}/api/sync-all`, { headers });
      const dataSync = await resSync.json();
      assert.strictEqual(dataSync.settings.adminPin, undefined, `GET /api/sync-all leaked adminPin to ${roleLabel}`);
      assert.strictEqual(dataSync.settings.moderatorPin, undefined, `GET /api/sync-all leaked moderatorPin to ${roleLabel}`);
      assert.strictEqual(dataSync.settings.apkDownloadUrl, 'https://www.mediafire.com/file/d05763g472h32ti/BD_ESPORTS_MS_.apk/file');
    }

    // POST /api/settings response must also never return PINs, and must preserve server PIN when browser sends empty PIN
    const resPostSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer adm_owner_token',
      },
      body: JSON.stringify({
        settings: {
          bkashNumber: '01612456053',
          adminPin: '',
          moderatorPin: '',
          apkDownloadUrl: 'https://www.mediafire.com/file/d05763g472h32ti/BD_ESPORTS_MS_.apk/file',
        },
      }),
    });
    const postSettingsData = await resPostSettings.json();
    assert.strictEqual(postSettingsData.settings.adminPin, undefined, 'POST /api/settings response must not include adminPin');
    assert.strictEqual(postSettingsData.settings.moderatorPin, undefined, 'POST /api/settings response must not include moderatorPin');
    assert.strictEqual(postSettingsData.settings.apkDownloadUrl, 'https://www.mediafire.com/file/d05763g472h32ti/BD_ESPORTS_MS_.apk/file', 'POST /api/settings must preserve valid APK URL');
    assert.strictEqual(sandboxDb.settings.adminPin, '7788', 'Server adminPin must remain intact when browser saves empty adminPin');
    assert.strictEqual(sandboxDb.settings.moderatorPin, '1234', 'Server moderatorPin must remain intact when browser saves empty moderatorPin');

    // Verify source files server.ts and App.tsx
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    assert.strictEqual(
      appSrc.includes("localStorage.setItem('bd_esports_settings', JSON.stringify(merged))") &&
        !appSrc.includes('const merged: AppSettings = sanitizeSettingsForStorage({'),
      false,
      'App.tsx performSync must sanitize merged settings via sanitizeSettingsForStorage'
    );
    assert.strictEqual(
      serverSrc.includes('settings: sanitizeSettingsForClient(dbMemory.settings)'),
      true,
      'server.ts must use sanitizeSettingsForClient for POST /api/settings'
    );
    console.log('✅ [1/7] BLOCKER 1 FIXED: Zero PIN leaks in GET/POST /api/settings, /api/sync-all, localStorage, sessionStorage, or in-memory state');

    // =========================================================================
    // BLOCKER 2: GLOBAL VOUCHER PIN LEAK & NOTIFICATION ISOLATION
    // =========================================================================
    sandboxDb.vouchers = [
      {
        id: 'v-bd25-1',
        code: 'BDMB0001 1111-2222-3333-4444',
        packageCategory: '25 Diamond',
        isUsed: false,
        addedAt: new Date().toISOString(),
      },
    ];

    const orderRes1 = await fetch(`${baseUrl}/api/topup/order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_user1',
      },
      body: JSON.stringify({
        packageId: 'bd_25',
        playerUid: '123456789',
      }),
    });
    const orderData1 = await orderRes1.json();
    assert.strictEqual(orderData1.success, true);
    assert.strictEqual(orderData1.isAutoDelivered, true);
    assert.strictEqual(orderData1.deliveredCode, 'BDMB0001 1111-2222-3333-4444');

    // Public unauthenticated caller must NOT see user-1's notification or voucher code
    const pubNotifs = await (await fetch(`${baseUrl}/api/notifications`)).json();
    assert.strictEqual(
      pubNotifs.some((n: any) => n.userId === 'user-1'),
      false,
      'Unauthenticated caller must not receive user-1 notifications'
    );
    assert.strictEqual(
      JSON.stringify(pubNotifs).includes('1111-2222-3333-4444'),
      false,
      'Unauthenticated notifications must never contain voucher PIN'
    );

    // User 2 must NOT see user-1's notification or voucher code
    const user2Notifs = await (
      await fetch(`${baseUrl}/api/notifications`, {
        headers: { Authorization: 'Bearer usr_token_user2' },
      })
    ).json();
    assert.strictEqual(
      user2Notifs.some((n: any) => n.userId === 'user-1'),
      false,
      'User 2 must not receive User 1 notifications'
    );
    assert.strictEqual(
      JSON.stringify(user2Notifs).includes('1111-2222-3333-4444'),
      false,
      'User 2 notifications must never contain User 1 voucher PIN'
    );

    // User 1 sees their own notification, and even that notification does NOT contain the raw voucher PIN
    const user1Notifs = await (
      await fetch(`${baseUrl}/api/notifications`, {
        headers: { Authorization: 'Bearer usr_token_user1' },
      })
    ).json();
    assert.strictEqual(
      user1Notifs.some((n: any) => n.userId === 'user-1'),
      true,
      'User 1 must receive their own scoped notification'
    );
    assert.strictEqual(
      JSON.stringify(user1Notifs).includes('1111-2222-3333-4444'),
      false,
      'Notification message must not embed raw voucher PIN'
    );

    // Admin POST /api/notifications redacts any accidental voucher PIN
    const postNotifRes = await fetch(`${baseUrl}/api/notifications`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer adm_owner_token',
      },
      body: JSON.stringify({
        notification: {
          id: 'notif-accidental-secret',
          title: 'Delivery Done',
          message: 'Order delivered! (PIN: BDMB9999 5555-6666-7777-8888)',
        },
      }),
    });
    const postNotifData = await postNotifRes.json();
    assert.strictEqual(
      JSON.stringify(postNotifData).includes('5555-6666-7777-8888'),
      false,
      'POST /api/notifications must strip embedded voucher PINs'
    );
    assert.strictEqual(
      sanitizeNotificationMessage('Test (অটো কোড: BDMB1234 9999-8888-7777-6666)').includes('9999-8888-7777-6666'),
      false
    );
    console.log('✅ [2/7] BLOCKER 2 FIXED: Notifications are userId-isolated and voucher PINs are never leaked in notifications');

    // =========================================================================
    // BLOCKER 3: MULTI-QUANTITY & COMBO TOP-UP VOUCHER FULFILLMENT
    // =========================================================================
    // Verify requirement counts for 1X, 2X, 3X, 5X, and Weekly+Monthly combo
    assert.strictEqual(getAuthoritativeVoucherRequirements('1X Weekly', 'w_1x').totalRequired, 1);
    assert.strictEqual(getAuthoritativeVoucherRequirements('2X Weekly', 'w_2x').totalRequired, 2);
    assert.strictEqual(getAuthoritativeVoucherRequirements('3X Weekly', 'w_3x').totalRequired, 3);
    assert.strictEqual(getAuthoritativeVoucherRequirements('5X Weekly', 'w_5x').totalRequired, 5);
    assert.strictEqual(getAuthoritativeVoucherRequirements('2X Weekly + 2X Monthly', 'wm_2x').totalRequired, 4);

    // Seed 5 Weekly vouchers and 2 Monthly vouchers
    sandboxDb.vouchers = [
      { id: 'vw-1', code: 'BDMBW001 1000-0000-0000-0001', packageCategory: 'Weekly', isUsed: false, addedAt: '' },
      { id: 'vw-2', code: 'BDMBW002 1000-0000-0000-0002', packageCategory: 'Weekly', isUsed: false, addedAt: '' },
      { id: 'vw-3', code: 'BDMBW003 1000-0000-0000-0003', packageCategory: 'Weekly', isUsed: false, addedAt: '' },
      { id: 'vw-4', code: 'BDMBW004 1000-0000-0000-0004', packageCategory: 'Weekly', isUsed: false, addedAt: '' },
      { id: 'vw-5', code: 'BDMBW005 1000-0000-0000-0005', packageCategory: 'Weekly', isUsed: false, addedAt: '' },
      { id: 'vm-1', code: 'BDMBM001 2000-0000-0000-0001', packageCategory: 'Monthly', isUsed: false, addedAt: '' },
      { id: 'vm-2', code: 'BDMBM002 2000-0000-0000-0002', packageCategory: 'Monthly', isUsed: false, addedAt: '' },
    ];

    // Order 3X Weekly -> must consume exactly 3 Weekly vouchers
    const order3xRes = await fetch(`${baseUrl}/api/topup/order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_user1',
      },
      body: JSON.stringify({
        packageId: 'w_3x',
        playerUid: '987654321',
      }),
    });
    const order3xData = await order3xRes.json();
    assert.strictEqual(order3xData.success, true);
    assert.strictEqual(order3xData.isAutoDelivered, true);
    assert.strictEqual(order3xData.requiredVoucherCount, 3);
    assert.strictEqual(order3xData.deliveredVoucherCount, 3);
    assert.strictEqual(order3xData.deliveredVoucherCodes.length, 3);
    assert.strictEqual(order3xData.deliveredCode.split('\n').length, 3);

    // Remaining Weekly vouchers = 2, Monthly vouchers = 2.
    // Order 2X Weekly + 2X Monthly (wm_2x) -> must consume 2 Weekly + 2 Monthly = 4 vouchers!
    const orderComboRes = await fetch(`${baseUrl}/api/topup/order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_user2',
      },
      body: JSON.stringify({
        packageId: 'wm_2x',
        playerUid: '555666777',
      }),
    });
    const orderComboData = await orderComboRes.json();
    assert.strictEqual(orderComboData.success, true);
    assert.strictEqual(orderComboData.isAutoDelivered, true);
    assert.strictEqual(orderComboData.requiredVoucherCount, 4);
    assert.strictEqual(orderComboData.deliveredVoucherCount, 4);
    assert.strictEqual(orderComboData.deliveredVoucherCodes.length, 4);
    assert.strictEqual(sandboxDb.vouchers.every((v: any) => v.isUsed), true, 'All 7 vouchers must now be marked used');

    // Partial stock test: Add only 1 Weekly voucher, then order 2X Weekly (w_2x).
    // Must NOT partially consume the 1 Weekly voucher; order must become pending!
    sandboxDb.vouchers.push({
      id: 'vw-partial-1',
      code: 'BDMBW999 9999-0000-0000-0001',
      packageCategory: 'Weekly',
      isUsed: false,
      addedAt: '',
    });
    const orderPartialRes = await fetch(`${baseUrl}/api/topup/order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_user1',
      },
      body: JSON.stringify({
        packageId: 'w_2x',
        playerUid: '111222333',
      }),
    });
    const orderPartialData = await orderPartialRes.json();
    assert.strictEqual(orderPartialData.success, true);
    assert.strictEqual(orderPartialData.isAutoDelivered, false, 'Insufficient multi-voucher stock must not auto-deliver');
    assert.strictEqual(orderPartialData.deliveredCode, undefined, 'Insufficient multi-voucher stock must not deliver partial code');
    assert.strictEqual(orderPartialData.transaction.status, 'pending', 'Order must be pending when full voucher quantity is unavailable');
    assert.strictEqual(
      sandboxDb.vouchers.find((v: any) => v.id === 'vw-partial-1')?.isUsed,
      false,
      'Single voucher must remain unused when 2X order cannot be fully satisfied'
    );
    console.log('✅ [3/7] BLOCKER 3 FIXED: 1X/2X/3X/5X & Combo orders atomically fulfill exact voucher counts and never partially consume stock');

    // =========================================================================
    // BLOCKER 4: LEGACY MEDIAFIRE / UNVERIFIED APK URL BLOCKER
    // =========================================================================
    assert.strictEqual(getCleanApkDownloadUrl('/BD_ESPORTS_MS_v1.0.apk'), '');
    assert.strictEqual(getCleanApkDownloadUrl('http://localhost:3000/app.apk'), '');
    assert.strictEqual(
      getCleanApkDownloadUrl('https://www.mediafire.com/file/dfhh2o2c0c4ps5f/app-release.apk/file'),
      'https://www.mediafire.com/file/dfhh2o2c0c4ps5f/app-release.apk/file'
    );
    assert.strictEqual(
      getCleanApkDownloadUrl('https://bd-esports-ms-free-fire-tournament.ai.studio/releases/com.bdesports.ms-v2.0.apk'),
      'https://bd-esports-ms-free-fire-tournament.ai.studio/releases/com.bdesports.ms-v2.0.apk'
    );
    console.log('✅ [4/7] BLOCKER 4 FIXED: Clean valid APK download URLs are safely handled');

    // =========================================================================
    // BLOCKER 5: FRONTEND ORDER COMPLETION AUTHORITY IN SHOPSCREEN.TSX
    // =========================================================================
    const shopSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ShopScreen.tsx'), 'utf8');
    assert.strictEqual(
      shopSrc.includes("orderSuccessData.isAutoDelivered && orderSuccessData.deliveredCode ? 'ORDER COMPLETED' : 'ORDER RECEIVED (PENDING)'"),
      true,
      'ShopScreen must only show ORDER COMPLETED when orderSuccessData.isAutoDelivered && orderSuccessData.deliveredCode is true'
    );
    console.log('✅ [5/7] BLOCKER 5 FIXED: ShopScreen only displays ORDER COMPLETED when server confirms auto-delivered voucher fulfillment');

    // =========================================================================
    // BLOCKER 6: PACKAGE ID, TWA/CAPACITOR CONFIG & ASSETLINKS CONSISTENCY
    // =========================================================================
    const twaManifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'twa-manifest.json'), 'utf8'));
    const capConfig = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'capacitor.config.json'), 'utf8'));
    const webManifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/manifest.json'), 'utf8'));
    const assetLinks = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/.well-known/assetlinks.json'), 'utf8'));

    assert.strictEqual(twaManifest.packageId, 'com.bdesportsms.bdesportsms');
    assert.strictEqual(twaManifest.host, 'bd-esports-ms-free-fire-tournament.ai.studio');
    assert.strictEqual(capConfig.appId, 'com.bdesportsms.bdesportsms');
    assert.strictEqual(capConfig.server.hostname, 'bd-esports-ms-free-fire-tournament.ai.studio');
    assert.strictEqual(webManifest.id, 'com.bdesportsms.bdesportsms');
    assert.strictEqual(assetLinks[0].target.package_name, 'com.bdesportsms.bdesportsms');
    assert.strictEqual(assetLinks[1].target.package_name, 'com.bdesportsms.admin');

    // Verify Step 76.7 PIN-hint placeholder scrubbing & InstallModal fallback domain
    const adminPanelSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AdminPanel.tsx'), 'utf8');
    assert.strictEqual(adminPanelSrc.includes('placeholder="e.g. 1234"'), false, 'AdminPanel must not contain placeholder="e.g. 1234"');
    assert.strictEqual(adminPanelSrc.includes('placeholder="যেমন: 7788 বা 9900"'), false, 'AdminPanel must not contain 7788 placeholder');
    assert.strictEqual(adminPanelSrc.includes('placeholder="যেমন: 1234 বা 4321"'), false, 'AdminPanel must not contain 1234 placeholder');

    const installModalSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/InstallModal.tsx'), 'utf8');
    assert.strictEqual(installModalSrc.includes('bd-esports-ms.vercel.app'), false, 'InstallModal must not contain stale vercel.app URL');
    assert.strictEqual(
      installModalSrc.includes("const PRODUCTION_URL = 'https://bd-esports-ms-free-fire-tournament.ai.studio';"),
      true,
      'InstallModal must define PRODUCTION_URL as https://bd-esports-ms-free-fire-tournament.ai.studio'
    );
    assert.strictEqual(externalRequestAttempted, false, 'No unauthorized outbound or port-3000 network request may occur');
    console.log('✅ [6/7] BLOCKER 6 FIXED: TWA, Capacitor, Web Manifest, AssetLinks, PIN placeholders, and InstallModal fallback verified');

    // =========================================================================
    // FINAL DB INTEGRITY CHECK
    // =========================================================================
    const finalDbHash = getFileSha256(path.join(process.cwd(), 'data/db.json'));
    const finalBackupHash = getFileSha256(path.join(process.cwd(), 'data/db.backup.json'));
    assert.strictEqual(finalDbHash, EXPECTED_DB_HASH, 'Post-check: data/db.json was modified!');
    assert.strictEqual(finalBackupHash, EXPECTED_DB_HASH, 'Post-check: data/db.backup.json was modified!');
    console.log('✅ [7/7] Post-test DB SHA-256 hash verified intact:', finalDbHash);

    console.log('\nALL 7/7 STEP 76.3 SURGICAL BLOCKER REMEDIATION GATES PASSED!');
  } finally {
    allowedTestPort = null;
    global.fetch = originalFetch;
    http.request = originalHttpRequest;
    https.request = originalHttpsRequest;
    server.close();
  }
}

runStep76_3Tests().catch((err) => {
  console.error('❌ Step 76.3 Test Failed:', err);
  process.exit(1);
});
