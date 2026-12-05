process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_PUSH_DISPATCH = 'true';

import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { atomicWriteFileSync } from '../src/server/dbPersistence';
import {
  WITHDRAWAL_LIMIT_WINDOW_MS,
  getDBMemory,
  initializeProductionPersistence,
  isWithdrawalWithin24Hours,
  resetProductionPersistenceForTest,
  resolveTransactionTimestampMs,
  setDBMemory,
  startServer,
} from '../server';

function sha256IfExists(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function buildIsolatedSeedDB(nowMs: number) {
  return {
    users: [
      {
        id: 'u-wd-locale-recent',
        username: 'wd_locale_recent',
        email: 'wd_locale_recent@example.com',
        phone: '01710000001',
        passwordHash: 'scrypt:test-placeholder',
        balance: 500,
        diamondBalance: 0,
        createdAt: nowMs - 10 * 86400000,
        lastLogin: nowMs - 1000,
      },
      {
        id: 'u-wd-locale-old',
        username: 'wd_locale_old',
        email: 'wd_locale_old@example.com',
        phone: '01710000002',
        passwordHash: 'scrypt:test-placeholder',
        balance: 500,
        diamondBalance: 0,
        createdAt: nowMs - 10 * 86400000,
        lastLogin: nowMs - 1000,
      },
      {
        id: 'u-wd-concurrent',
        username: 'wd_concurrent',
        email: 'wd_concurrent@example.com',
        phone: '01710000003',
        passwordHash: 'scrypt:test-placeholder',
        balance: 500,
        diamondBalance: 0,
        createdAt: nowMs - 10 * 86400000,
        lastLogin: nowMs - 1000,
      },
      {
        id: 'u-wd-compat',
        username: 'wd_compat',
        email: 'wd_compat@example.com',
        phone: '01710000004',
        passwordHash: 'scrypt:test-placeholder',
        balance: 500,
        diamondBalance: 0,
        createdAt: nowMs - 10 * 86400000,
        lastLogin: nowMs - 1000,
      },
    ],
    sessions: [
      {
        token: 'usr_wd_tok_recent',
        userId: 'u-wd-locale-recent',
        username: 'wd_locale_recent',
        createdAt: nowMs - 1000,
        expiresAt: nowMs + 86400000,
      },
      {
        token: 'usr_wd_tok_old',
        userId: 'u-wd-locale-old',
        username: 'wd_locale_old',
        createdAt: nowMs - 1000,
        expiresAt: nowMs + 86400000,
      },
      {
        token: 'usr_wd_tok_concurrent',
        userId: 'u-wd-concurrent',
        username: 'wd_concurrent',
        createdAt: nowMs - 1000,
        expiresAt: nowMs + 86400000,
      },
      {
        token: 'usr_wd_tok_compat',
        userId: 'u-wd-compat',
        username: 'wd_compat',
        createdAt: nowMs - 1000,
        expiresAt: nowMs + 86400000,
      },
    ],
    adminSessions: [],
    securityState: { failedAttemptsCount: 0, lockoutUntilTime: 0, blockedAttacksCount: 0 },
    settings: {
      bkashNumber: '01612456053',
      nagadNumber: '01612456053',
      rocketNumber: '01612456053',
      adminPin: '7788',
      noticeText: 'Isolated 24h withdrawal regression test',
    },
    notice: { enabled: false, title: 'Notice', content: [] },
    matches: [],
    deletedMatchIds: [],
    transactions: [
      {
        id: 'dep-recent-1',
        type: 'deposit',
        walletModule: 'tournament',
        status: 'approved',
        amount: 500,
        userId: 'u-wd-locale-recent',
        userName: 'wd_locale_recent',
        date: new Date(nowMs - 5 * 86400000).toISOString(),
        createdAt: nowMs - 5 * 86400000,
        description: 'Seed deposit',
      },
      {
        id: 'wd-existing-recent-locale',
        type: 'withdraw',
        walletModule: 'tournament',
        status: 'approved',
        amount: 100,
        userId: 'u-wd-locale-recent',
        userName: 'wd_locale_recent',
        date: '২৫/১২/২০২৬, ১০:৩০:০০ পূর্বাহ্ণ',
        createdAt: nowMs - 2 * 60 * 60 * 1000,
        description: 'Recent withdrawal with unparseable locale date',
      },
      {
        id: 'dep-old-1',
        type: 'deposit',
        walletModule: 'tournament',
        status: 'approved',
        amount: 500,
        userId: 'u-wd-locale-old',
        userName: 'wd_locale_old',
        date: new Date(nowMs - 5 * 86400000).toISOString(),
        createdAt: nowMs - 5 * 86400000,
        description: 'Seed deposit',
      },
      {
        id: 'wd-existing-old-locale',
        type: 'withdraw',
        walletModule: 'tournament',
        status: 'approved',
        amount: 100,
        userId: 'u-wd-locale-old',
        userName: 'wd_locale_old',
        date: '25/12/2026, 10:30:00 AM',
        createdAt: nowMs - 25 * 60 * 60 * 1000,
        description: 'Old withdrawal (>24h) with unparseable locale date',
      },
      {
        id: 'dep-conc-1',
        type: 'deposit',
        walletModule: 'tournament',
        status: 'approved',
        amount: 500,
        userId: 'u-wd-concurrent',
        userName: 'wd_concurrent',
        date: new Date(nowMs - 5 * 86400000).toISOString(),
        createdAt: nowMs - 5 * 86400000,
        description: 'Seed deposit',
      },
      {
        id: 'dep-compat-1',
        type: 'deposit',
        walletModule: 'tournament',
        status: 'approved',
        amount: 500,
        userId: 'u-wd-compat',
        userName: 'wd_compat',
        date: new Date(nowMs - 5 * 86400000).toISOString(),
        createdAt: nowMs - 5 * 86400000,
        description: 'Seed deposit',
      },
      {
        id: 'wd-rejected-recent',
        type: 'withdraw',
        walletModule: 'tournament',
        status: 'rejected',
        amount: 100,
        userId: 'u-wd-compat',
        userName: 'wd_compat',
        date: new Date(nowMs - 60 * 60 * 1000).toISOString(),
        createdAt: nowMs - 60 * 60 * 1000,
        description: 'Rejected withdrawal must not block user',
      },
    ],
    prizeAwards: [],
    orders: [],
    vouchers: [],
    banners: [],
    products: [],
    topupProducts: [],
    notifications: [],
    deletedNotificationIds: [],
    fcmTokens: [],
    pushSubscriptions: [],
    scheduledNotifications: [],
  };
}

async function runWithdrawal24hTests() {
  console.log('=== BD ESPORTS MS — WITHDRAWAL 24H LIMIT REGRESSION SUITE ===\n');

  const devDbPath = path.resolve(process.cwd(), 'data/dev/db.dev.json');
  const devBackupPath = path.resolve(process.cwd(), 'data/dev/db.dev.backup.json');
  const preDevDbHash = sha256IfExists(devDbPath);
  const preDevBackupHash = sha256IfExists(devBackupPath);

  const nowMs = 1_780_000_000_000;

  // -------------------------------------------------------------------------
  // PART 1: Pure Helper Unit Tests (Zero Network / Zero DB)
  // -------------------------------------------------------------------------
  console.log('[1/7] Valid numeric createdAt within 24h + invalid locale date string');
  const recentCreatedAt = nowMs - 3 * 60 * 60 * 1000;
  const recentBadDateTx = {
    id: 'wd-1',
    status: 'approved',
    createdAt: recentCreatedAt,
    date: '২৫/১২/২০২৬, ১০:৩০:০০',
  };
  assert.strictEqual(resolveTransactionTimestampMs(recentBadDateTx), recentCreatedAt);
  assert.strictEqual(isWithdrawalWithin24Hours(recentBadDateTx, nowMs), true);

  const recentBadEnGbTx = {
    id: 'wd-2',
    status: 'pending',
    createdAt: nowMs - 60_000,
    date: '25/12/2026, 10:30:00 AM',
  };
  assert.strictEqual(isWithdrawalWithin24Hours(recentBadEnGbTx, nowMs), true);

  console.log('[2/7] Valid numeric createdAt older than 24h + invalid locale date string');
  const oldCreatedAt = nowMs - (24 * 60 * 60 * 1000 + 60_000);
  const oldBadDateTx = {
    id: 'wd-3',
    status: 'approved',
    createdAt: oldCreatedAt,
    date: '২৫/১২/২০২৬, ১০:৩০:০০',
  };
  assert.strictEqual(resolveTransactionTimestampMs(oldBadDateTx), oldCreatedAt);
  assert.strictEqual(isWithdrawalWithin24Hours(oldBadDateTx, nowMs), false);

  console.log('[3/7] Missing or invalid createdAt with valid parseable date');
  const recentIso = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString();
  const oldIso = new Date(nowMs - 26 * 60 * 60 * 1000).toISOString();
  assert.strictEqual(
    isWithdrawalWithin24Hours({ id: 'wd-4', status: 'approved', createdAt: undefined, date: recentIso }, nowMs),
    true
  );
  assert.strictEqual(
    isWithdrawalWithin24Hours({ id: 'wd-5', status: 'approved', createdAt: Number.NaN, date: oldIso }, nowMs),
    false
  );
  assert.strictEqual(
    resolveTransactionTimestampMs({ createdAt: 'not-a-number', date: recentIso }),
    Date.parse(recentIso)
  );
  // Meaningless short numeric date string like "0" must not silently parse as year 2000
  assert.strictEqual(resolveTransactionTimestampMs({ createdAt: undefined, date: '0' }), null);

  console.log('[4/7] Missing or malformed BOTH timestamps (conservative pending block, no indefinite historical block)');
  assert.strictEqual(
    isWithdrawalWithin24Hours({ id: 'wd-pend-bad', status: 'pending', createdAt: Number.NaN, date: 'invalid-locale' }, nowMs),
    true,
    'Active pending withdrawal with malformed timestamps must conservatively block'
  );
  assert.strictEqual(
    isWithdrawalWithin24Hours({ id: 'wd-missing-status', createdAt: undefined, date: '' }, nowMs),
    true,
    'Withdrawal without resolved status or timestamps must conservatively block'
  );
  const oldIdEpoch = nowMs - 48 * 60 * 60 * 1000;
  assert.strictEqual(
    isWithdrawalWithin24Hours(
      { id: `TXN-${oldIdEpoch}-ABC123`, status: 'approved', createdAt: undefined, date: 'invalid-locale' },
      nowMs
    ),
    false,
    'Historical approved TXN-<epoch> record older than 24h must recover epoch and not block'
  );
  const recentIdEpoch = nowMs - 2 * 60 * 60 * 1000;
  assert.strictEqual(
    isWithdrawalWithin24Hours(
      { id: `TXN-${recentIdEpoch}-ABC123`, status: 'approved', createdAt: undefined, date: 'invalid-locale' },
      nowMs
    ),
    true,
    'Recent approved TXN-<epoch> record within 24h must block'
  );
  assert.strictEqual(
    isWithdrawalWithin24Hours(
      { id: 'wd-hist-no-ts', status: 'approved', createdAt: undefined, date: 'invalid-locale' },
      nowMs
    ),
    false,
    'Historical approved record with zero recoverable timestamps must not block indefinitely'
  );
  assert.strictEqual(
    isWithdrawalWithin24Hours(
      {
        id: 'wd-hist-updated-recent',
        status: 'approved',
        createdAt: undefined,
        date: 'invalid-locale',
        updatedAt: nowMs - 60_000,
      },
      nowMs
    ),
    true,
    'Approved record missing createdAt/date with recent updatedAt blocks only within bounded 24h window'
  );
  assert.strictEqual(
    isWithdrawalWithin24Hours(
      {
        id: 'wd-hist-updated-old',
        status: 'approved',
        createdAt: undefined,
        date: 'invalid-locale',
        updatedAt: nowMs - (WITHDRAWAL_LIMIT_WINDOW_MS + 1),
      },
      nowMs
    ),
    false
  );

  console.log('[5/7] Exact 24-hour boundary semantics (> oneDayAgo preserved)');
  const exactBoundaryTs = nowMs - WITHDRAWAL_LIMIT_WINDOW_MS;
  assert.strictEqual(
    isWithdrawalWithin24Hours({ id: 'wd-b1', status: 'approved', createdAt: exactBoundaryTs }, nowMs),
    false,
    'Exact 24h timestamp (nowMs - 24h) is outside strict > oneDayAgo window (allowed)'
  );
  assert.strictEqual(
    isWithdrawalWithin24Hours({ id: 'wd-b2', status: 'approved', createdAt: exactBoundaryTs + 1 }, nowMs),
    true,
    '24h minus 1ms (nowMs - 24h + 1) is inside strict > oneDayAgo window (blocked)'
  );
  assert.strictEqual(
    isWithdrawalWithin24Hours({ id: 'wd-b3', status: 'approved', createdAt: exactBoundaryTs - 1 }, nowMs),
    false,
    '24h plus 1ms old (nowMs - 24h - 1) is outside window (allowed)'
  );

  console.log('[6/7] Verify both server.ts withdrawal checks use isWithdrawalWithin24Hours');
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.strictEqual(
    serverSource.includes('new Date(t.date || t.createdAt'),
    false,
    'Legacy buggy date-first parsing expression must not exist in server.ts'
  );
  const checkMatches = serverSource.match(/isWithdrawalWithin24Hours\(t,\s*nowMs\)/g) || [];
  assert.strictEqual(
    checkMatches.length,
    2,
    `Expected exactly 2 withdrawal 24h checks in server.ts using isWithdrawalWithin24Hours(t, nowMs), found ${checkMatches.length}`
  );

  // -------------------------------------------------------------------------
  // PART 2: Live Isolated Express Endpoint Verification (Ephemeral Port, Temp DB)
  // -------------------------------------------------------------------------
  console.log('[7/7] Isolated live server POST /api/transactions verification (pre-lock + inside-lock + compatibility)');
  const rootSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports-wd-24h-'));
  const backupSubdir = path.join(rootSandbox, 'bak');
  fs.mkdirSync(backupSubdir, { recursive: true });
  const primaryPath = path.join(rootSandbox, 'db.json');
  const backupPath = path.join(backupSubdir, 'db.backup.json');

  let server: Awaited<ReturnType<typeof startServer>> | null = null;
  try {
    const seedNow = Date.now();
    const seed = buildIsolatedSeedDB(seedNow);
    const seedRaw = JSON.stringify(seed, null, 2);
    atomicWriteFileSync(primaryPath, seedRaw);
    atomicWriteFileSync(backupPath, seedRaw);

    initializeProductionPersistence({
      primaryPath,
      backupPath,
      journalDir: rootSandbox,
      quarantineDir: rootSandbox,
      compensateOnBackupFailure: true,
      isTest: true,
    });
    setDBMemory(JSON.parse(seedRaw));

    server = await startServer(0);
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // A. Pre-lock rejection when recent withdrawal has invalid locale date string + valid createdAt
    const blockedRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_wd_tok_recent' },
      body: JSON.stringify({
        transaction: {
          id: 'tx-wd-blocked-recent-locale',
          type: 'withdraw',
          amount: 100,
          method: 'bKash',
          senderNumber: '01710000001',
        },
      }),
    });
    assert.strictEqual(blockedRes.status, 400);
    const blockedJson: any = await blockedRes.json();
    assert(String(blockedJson.error || '').includes('১ দিনে ১ বার'));

    // B. Allowed when prior withdrawal with invalid locale date string is > 24h old
    const allowedRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_wd_tok_old' },
      body: JSON.stringify({
        transaction: {
          id: 'tx-wd-allowed-old-locale',
          type: 'withdraw',
          amount: 100,
          method: 'Nagad',
          senderNumber: '01710000002',
        },
      }),
    });
    assert.strictEqual(allowedRes.status, 200);
    const allowedJson: any = await allowedRes.json();
    assert.strictEqual(allowedJson.success, true);

    // C. Concurrent withdrawals trigger inside-lock Check 2 ([200, 400]), with unparseable locale date sent by client
    const [concA, concB] = await Promise.all([
      fetch(`${baseUrl}/api/transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_wd_tok_concurrent' },
        body: JSON.stringify({
          transaction: {
            id: 'tx-wd-conc-a',
            type: 'withdraw',
            amount: 100,
            method: 'bKash',
            senderNumber: '01710000003',
            date: '২৫/১২/২০২৬, ১০:৩০:০০',
          },
        }),
      }),
      fetch(`${baseUrl}/api/transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_wd_tok_concurrent' },
        body: JSON.stringify({
          transaction: {
            id: 'tx-wd-conc-b',
            type: 'withdraw',
            amount: 100,
            method: 'bKash',
            senderNumber: '01710000003',
            date: '২৫/১২/২০২৬, ১০:৩০:০০',
          },
        }),
      }),
    ]);
    const concStatuses = [concA.status, concB.status].sort();
    assert.deepStrictEqual(concStatuses, [200, 400], `Expected [200, 400], got ${concStatuses.join(',')}`);

    // Follow-up request after concurrent commit with locale date must still be blocked
    const followUpRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_wd_tok_concurrent' },
      body: JSON.stringify({
        transaction: {
          id: 'tx-wd-conc-c',
          type: 'withdraw',
          amount: 100,
          method: 'bKash',
          senderNumber: '01710000003',
        },
      }),
    });
    assert.strictEqual(followUpRes.status, 400);

    // D. Compatibility: rejected recent withdrawal does not block; valid pending withdrawal blocks second
    const compatFirst = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_wd_tok_compat' },
      body: JSON.stringify({
        transaction: {
          id: 'tx-wd-compat-1',
          type: 'withdraw',
          amount: 100,
          method: 'Rocket',
          senderNumber: '01710000004',
          date: new Date(seedNow).toLocaleString(),
          createdAt: seedNow,
        },
      }),
    });
    assert.strictEqual(compatFirst.status, 200);

    const compatSecond = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_wd_tok_compat' },
      body: JSON.stringify({
        transaction: {
          id: 'tx-wd-compat-2',
          type: 'withdraw',
          amount: 100,
          method: 'Rocket',
          senderNumber: '01710000004',
          date: new Date(seedNow).toLocaleString(),
          createdAt: seedNow,
        },
      }),
    });
    assert.strictEqual(compatSecond.status, 400);

    // Verify isolated DB memory state contains only 1 non-rejected withdrawal for concurrent user
    const concWithdrawals = getDBMemory().transactions.filter(
      (t: any) => t.userId === 'u-wd-concurrent' && t.type === 'withdraw' && t.status !== 'rejected'
    );
    assert.strictEqual(concWithdrawals.length, 1);
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await resetProductionPersistenceForTest();
    fs.rmSync(rootSandbox, { recursive: true, force: true });
  }

  const postDevDbHash = sha256IfExists(devDbPath);
  const postDevBackupHash = sha256IfExists(devBackupPath);
  assert.strictEqual(postDevDbHash, preDevDbHash, 'Active dev DB hash changed unexpectedly');
  assert.strictEqual(postDevBackupHash, preDevBackupHash, 'Active dev DB backup hash changed unexpectedly');

  console.log('\n✅ ALL 7 WITHDRAWAL 24H LIMIT REGRESSION CHECKS PASSED (ACTIVE DB UNCHANGED).');
}

runWithdrawal24hTests().catch((err) => {
  console.error('❌ WITHDRAWAL 24H REGRESSION TEST FAILED:', err);
  process.exit(1);
});
