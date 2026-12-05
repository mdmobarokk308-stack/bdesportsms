process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_PUSH_DISPATCH = 'true';
process.env.AUTH_METADATA_FLUSH_DEBOUNCE_MS = '40';

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { atomicWriteFileSync } from '../src/server/dbPersistence';
import { AdapterState } from '../src/server/stagedPersistenceAdapter';
import {
  initializeProductionPersistence,
  resetProductionPersistenceForTest,
  setDBMemory,
  getDBMemory,
  executeNonFinancialMutation,
  setPushDispatchListenerForTest,
  setPeerForwardListenerForTest,
  hasPendingAuthMetadataPersist,
  flushPendingAuthMetadata,
  startServer,
  getActivePersistenceRuntime,
  balanceMutex,
} from '../server';

function makeSandbox(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSandbox(dir: string): void {
  if (dir && fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(predicate: () => boolean, timeoutMs = 2000, stepMs = 20): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(stepMs);
  }
  return predicate();
}

function buildSeedDB() {
  return {
    users: [
      {
        id: 'u-s2-player-1',
        username: 's2_alpha',
        email: 's2_alpha@example.com',
        phone: '01711111111',
        passwordHash: 'scrypt:test-placeholder-hash',
        balance: 150,
        diamondBalance: 165,
        createdAt: Date.now() - 100000,
        lastLogin: Date.now() - 5000,
      },
      {
        id: 'u-s2-player-2',
        username: 's2_beta',
        email: 's2_beta@example.com',
        phone: '01722222222',
        passwordHash: 'scrypt:test-placeholder-hash',
        balance: 500,
        diamondBalance: 165,
        createdAt: Date.now() - 100000,
        lastLogin: Date.now() - 5000,
      },
    ],
    sessions: [
      {
        token: 'usr_s2_tok_1',
        userId: 'u-s2-player-1',
        username: 's2_alpha',
        createdAt: Date.now() - 1000,
        expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000,
      },
      {
        token: 'usr_s2_tok_2',
        userId: 'u-s2-player-2',
        username: 's2_beta',
        createdAt: Date.now() - 2 * 60 * 60 * 1000,
        expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000 - 2 * 60 * 60 * 1000,
      },
    ],
    adminSessions: [
      {
        token: 'adm_s2_owner_tok',
        role: 'owner',
        username: 'owner_admin',
        createdAt: Date.now() - 1000,
        expiresAt: Date.now() + 86400000,
      },
    ],
    securityState: { failedAttemptsCount: 0, lockoutUntilTime: 0, blockedAttacksCount: 0 },
    settings: {
      bkashNumber: '01612456053',
      nagadNumber: '01612456053',
      rocketNumber: '01612456053',
      adminPin: '7788',
      noticeText: 'Section 2 remediation test',
    },
    notice: { enabled: false, title: 'Notice', content: [] },
    matches: [
      {
        id: 'm-bulk-join-preserve',
        title: 'Bulk Joined Players Match',
        category: 'br_match',
        entryType: 'Solo',
        entryFee: 20,
        winPrize: 500,
        perKill: 10,
        totalSlots: 48,
        joined: 2,
        joinedPlayers: [
          { slot: 1, userId: 'u-s2-player-1', username: 's2_alpha', ign: 'ALPHA', uid: '1001' },
          { slot: 2, userId: 'u-s2-player-2', username: 's2_beta', ign: 'BETA', uid: '1002' },
        ],
        status: 'upcoming',
        scheduleTime: new Date(Date.now() + 3600_000).toISOString(),
        rulesSnapshot: {
          version: 1,
          mode: 'BR',
          format: 'Solo',
          brScoring: { placementPoints: { 1: 12 }, perKillPoints: 10, tieBreaker: 'kills' },
          prizePositions: [{ position: 1, label: '1st Place', prize: 500 }],
          totalPrizeBudget: 500,
          requireScreenshot: true,
          requireVideoForLowLevel: true,
          minLevelRequired: 55,
          frozen: false,
        },
      },
    ],
    tournamentSubmissions: [],
    tournamentAuditLogs: [],
    transactions: [
      {
        id: 'tx-s2-p1-dep',
        type: 'deposit',
        walletModule: 'tournament',
        status: 'approved',
        amount: 150,
        userId: 'u-s2-player-1',
        userName: 's2_alpha',
        date: '2026-11-20 00:00:00',
        description: 'Seed tournament deposit',
      },
      {
        id: 'tx-s2-p1-diam',
        type: 'deposit',
        walletModule: 'diamond',
        status: 'approved',
        amount: 165,
        userId: 'u-s2-player-1',
        userName: 's2_alpha',
        date: '2026-11-20 00:01:00',
        description: 'Seed diamond deposit',
      },
      {
        id: 'tx-s2-p2-dep',
        type: 'deposit',
        walletModule: 'tournament',
        status: 'approved',
        amount: 500,
        userId: 'u-s2-player-2',
        userName: 's2_beta',
        date: '2026-11-20 00:00:00',
        description: 'Seed p2 tournament deposit',
      },
      {
        id: 'tx-s2-p2-diam',
        type: 'deposit',
        walletModule: 'diamond',
        status: 'approved',
        amount: 165,
        userId: 'u-s2-player-2',
        userName: 's2_beta',
        date: '2026-11-20 00:01:00',
        description: 'Seed p2 diamond deposit',
      },
    ],
    prizeAwards: [],
    orders: [],
    vouchers: [
      {
        id: 'v-s2-committed-1',
        code: 'COMMITTED-WL-0001',
        packageCategory: 'Weekly Lite',
        isUsed: false,
        addedAt: Date.now() - 50000,
      },
    ],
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

async function runSection2Tests() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — PHASE 1.2 SECTION 2 REMEDIATION VERIFICATION SUITE  ');
  console.log('=====================================================================\n');

  const rootSandbox = makeSandbox('bdesports-p12-s2-');
  const backupSubdir = path.join(rootSandbox, 'bak_dir');
  fs.mkdirSync(backupSubdir, { recursive: true });
  const primaryPath = path.join(rootSandbox, 'db.json');
  const backupPath = path.join(backupSubdir, 'db.backup.json');

  let passed = 0;
  let failed = 0;
  let total = 0;

  try {
    const seed = buildSeedDB();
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

    const server = await startServer(0);
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    let activeServer: any = server;

    setPushDispatchListenerForTest(() => {});
    setPeerForwardListenerForTest(() => {});

    try {
      // ---------------------------------------------------------------------
      // TEST 1: Bulk Match joinedPlayers Preservation + Explicit [] Respect
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 1] Bulk POST /api/matches preserves omitted joinedPlayers & respects explicit []');
        const currentMatches = JSON.parse(JSON.stringify(getDBMemory().matches));
        const omittedPlayersPayload = currentMatches.map((m: any) => {
          if (m.id !== 'm-bulk-join-preserve') return m;
          const copy = { ...m, winPrize: 900, joined: 0 };
          delete copy.joinedPlayers; // omitted!
          return copy;
        });

        const res1 = await fetch(`${baseUrl}/api/matches`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({ matches: omittedPlayersPayload }),
        });
        assert.strictEqual(res1.status, 200);
        const matchAfterOmitted = getDBMemory().matches.find((m: any) => m.id === 'm-bulk-join-preserve')!;
        assert.strictEqual(matchAfterOmitted.joinedPlayers.length, 2, 'Omitted joinedPlayers must be preserved from existingMatch');
        assert.strictEqual(matchAfterOmitted.joined, 2, 'joined count must recompute from preserved joinedPlayers');
        assert.strictEqual(matchAfterOmitted.rulesSnapshot?.prizePositions?.[0]?.prize, 900, 'Unfrozen auto snapshot must refresh alongside');

        // Explicit empty [] must clear joinedPlayers & set joined to 0
        const explicitEmptyPayload = JSON.parse(JSON.stringify(getDBMemory().matches)).map((m: any) => {
          if (m.id !== 'm-bulk-join-preserve') return m;
          const copy = { ...m, joinedPlayers: [] };
          delete copy.joined;
          return copy;
        });
        const res2 = await fetch(`${baseUrl}/api/matches`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({ matches: explicitEmptyPayload }),
        });
        assert.strictEqual(res2.status, 200);
        const matchAfterExplicitEmpty = getDBMemory().matches.find((m: any) => m.id === 'm-bulk-join-preserve')!;
        assert.strictEqual(matchAfterExplicitEmpty.joinedPlayers.length, 0, 'Explicit joinedPlayers: [] must clear joinedPlayers');
        assert.strictEqual(matchAfterExplicitEmpty.joined, 0, 'Explicit joinedPlayers: [] without joined must set joined=0');

        console.log('  -> PASS: Bulk match joinedPlayers preservation and explicit [] semantics verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 2: Default rulesSnapshot Initialization for New Matches
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 2] New matches receive default rulesSnapshot across bulk POST, single POST, & PUT upsert without overwriting custom');
        const newBulkAutoId = 'm-new-bulk-auto';
        const newBulkCustomId = 'm-new-bulk-custom';
        const newSingleAutoId = 'm-new-single-auto';
        const newPutAutoId = 'm-new-put-auto';

        const existingList = JSON.parse(JSON.stringify(getDBMemory().matches));
        const customSnap = {
          version: 2,
          isCustomSnapshot: true,
          mode: 'BR',
          format: 'Solo',
          prizePositions: [{ position: 1, label: 'Custom Crown', prize: 7777 }],
          totalPrizeBudget: 7777,
          requireScreenshot: true,
          requireVideoForLowLevel: true,
          minLevelRequired: 55,
          frozen: false,
        };

        const bulkRes = await fetch(`${baseUrl}/api/matches`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({
            matches: [
              ...existingList,
              {
                id: newBulkAutoId,
                title: 'New Bulk Auto',
                category: 'clash_squad',
                entryType: '4v4',
                winPrize: 1200,
                perKill: 0,
                entryFee: 50,
                totalSlots: 2,
                status: 'upcoming',
                scheduleTime: new Date(Date.now() + 3600_000).toISOString(),
              },
              {
                id: newBulkCustomId,
                title: 'New Bulk Custom',
                category: 'br_match',
                entryType: 'Solo',
                winPrize: 500,
                entryFee: 20,
                totalSlots: 48,
                status: 'upcoming',
                scheduleTime: new Date(Date.now() + 3600_000).toISOString(),
                rulesSnapshot: customSnap,
              },
            ],
          }),
        });
        assert.strictEqual(bulkRes.status, 200);

        const bulkAuto = getDBMemory().matches.find((m: any) => m.id === newBulkAutoId)!;
        assert(bulkAuto.rulesSnapshot, 'New bulk match without rulesSnapshot must get default snapshot');
        assert.strictEqual(bulkAuto.rulesSnapshot!.mode, 'CS');
        assert.strictEqual(bulkAuto.rulesSnapshot!.prizePositions[0].prize, 1200);
        assert.strictEqual(bulkAuto.rulesSnapshot!.frozen, false);

        const bulkCustom = getDBMemory().matches.find((m: any) => m.id === newBulkCustomId)!;
        assert.strictEqual(bulkCustom.rulesSnapshot?.prizePositions?.[0]?.prize, 7777, 'Explicit custom rulesSnapshot on new match must not be overwritten');
        assert.strictEqual((bulkCustom.rulesSnapshot as any)?.isCustomSnapshot, true);

        const singleRes = await fetch(`${baseUrl}/api/matches`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({
            match: {
              id: newSingleAutoId,
              title: 'New Single Auto Cancelled',
              category: 'br_match',
              entryType: 'Solo',
              winPrize: 650,
              perKill: 15,
              entryFee: 20,
              totalSlots: 48,
              status: 'cancelled',
              scheduleTime: new Date(Date.now() + 3600_000).toISOString(),
            },
          }),
        });
        assert.strictEqual(singleRes.status, 200);
        const singleAuto = getDBMemory().matches.find((m: any) => m.id === newSingleAutoId)!;
        assert(singleAuto.rulesSnapshot, 'New single POST match must get default snapshot');
        assert.strictEqual(singleAuto.rulesSnapshot!.prizePositions[0].prize, 650);
        assert.strictEqual(singleAuto.rulesSnapshot!.frozen, true, 'Cancelled new match snapshot must be frozen');

        const putRes = await fetch(`${baseUrl}/api/matches/${newPutAutoId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({
            title: 'New PUT Upsert Match',
            category: 'lone_wolf',
            entryType: '1v1',
            winPrize: 300,
            entryFee: 25,
            totalSlots: 2,
            status: 'upcoming',
            scheduleTime: new Date(Date.now() + 3600_000).toISOString(),
          }),
        });
        assert.strictEqual(putRes.status, 200);
        const putAuto = getDBMemory().matches.find((m: any) => m.id === newPutAutoId)!;
        assert(putAuto.rulesSnapshot, 'New PUT upsert match must get default snapshot');
        assert.strictEqual(putAuto.rulesSnapshot!.mode, 'LONE_WOLF');
        assert.strictEqual(putAuto.rulesSnapshot!.prizePositions[0].prize, 300);

        console.log('  -> PASS: Default rulesSnapshot initialization & custom snapshot protection verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 3: Top-Up Package ID, Duplicate ID, and Name Validation
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 3] POST /api/topup/packages rejects empty ID, duplicate ID, and short name before mutation');
        const customCreatedRes = await fetch(`${baseUrl}/api/topup/packages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({
            package: {
              id: 'pkg_s2_custom_keep',
              categoryId: 'idcode_bd',
              name: 'Custom Keep 55',
              diamondAmount: 55,
              price: 45,
            },
          }),
        });
        assert.strictEqual(customCreatedRes.status, 200);

        const snapshotBeforeRejects = JSON.parse(JSON.stringify(getDBMemory().topupPackages));
        const baseList = snapshotBeforeRejects.map((p: any) => ({ ...p }));

        // Bulk empty/whitespace id
        const emptyIdRes = await fetch(`${baseUrl}/api/topup/packages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({
            packages: [...baseList, { id: '   ', name: 'Valid Name', price: 100 }],
          }),
        });
        assert.strictEqual(emptyIdRes.status, 400);

        // Bulk duplicate id
        const dupIdRes = await fetch(`${baseUrl}/api/topup/packages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({
            packages: [
              ...baseList,
              { id: 'pkg_s2_custom_keep', name: 'Duplicate Entry', price: 90 },
            ],
          }),
        });
        assert.strictEqual(dupIdRes.status, 400);

        // Bulk short/empty name
        const shortNameRes = await fetch(`${baseUrl}/api/topup/packages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({
            packages: [
              ...baseList,
              { id: 'pkg_s2_short_name', name: 'A', price: 90 },
            ],
          }),
        });
        assert.strictEqual(shortNameRes.status, 400);

        // Single explicit empty id & explicit short name
        const singleBadId = await fetch(`${baseUrl}/api/topup/packages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({ package: { id: '   ', name: 'Valid Name', price: 100 } }),
        });
        assert.strictEqual(singleBadId.status, 400);

        const singleBadName = await fetch(`${baseUrl}/api/topup/packages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({ package: { id: 'pkg_s2_bad_name', name: ' ', price: 100 } }),
        });
        assert.strictEqual(singleBadName.status, 400);

        assert.deepStrictEqual(
          JSON.parse(JSON.stringify(getDBMemory().topupPackages)),
          snapshotBeforeRejects,
          'Rejected package mutations must leave dbMemory.topupPackages untouched (including custom package)'
        );

        // Verify all 5 BD package prices intact
        const catRes = await fetch(`${baseUrl}/api/topup/packages`);
        const catJson: any = await catRes.json();
        for (const [id, expectedPrice] of [
          ['bd_levelup', 165],
          ['bd_weekly_lite', 42],
          ['bd_2x_weekly', 315],
          ['bd_2x_monthly', 1580],
          ['combo_w1_m1', 940],
        ] as const) {
          const found = catJson.packages.find((p: any) => p.id === id);
          assert(found && found.price === expectedPrice, `Package ${id} price must remain ৳${expectedPrice}`);
        }

        console.log('  -> PASS: Bulk & single package ID/duplicate/name validation and catalog integrity verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 4: Voucher Stock Read Consistency under redemptionLock
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 4] GET /api/topup/packages waits on redemptionLock and never exposes uncommitted voucher stock');
        const runtime = getActivePersistenceRuntime() as any;
        const origCommit = runtime.commit.bind(runtime);
        let enteredVoucherCommit!: () => void;
        const enteredPromise = new Promise<void>((resolve) => {
          enteredVoucherCommit = resolve;
        });
        let releaseVoucherCommit!: () => void;
        const releaseGate = new Promise<void>((resolve) => {
          releaseVoucherCommit = resolve;
        });
        let failOnce = true;

        runtime.commit = async (...args: any[]) => {
          if (failOnce) {
            failOnce = false;
            enteredVoucherCommit();
            await releaseGate;
            throw new Error('SIMULATED_VOUCHER_STOCK_ROLLBACK');
          }
          return origCommit(...args);
        };

        try {
          // Concurrent POST /api/vouchers adds an uncommitted 'Weekly Lite' voucher, holds redemptionLock across commit, then fails & rolls back
          const postVoucherPromise = fetch(`${baseUrl}/api/vouchers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
            body: JSON.stringify({
              voucher: {
                id: 'v-s2-uncommitted-wl',
                code: 'UNCOMMITTED-WL-9999',
                packageCategory: 'Weekly Lite',
                isUsed: false,
              },
            }),
          });

          await enteredPromise;

          const getPackagesPromise = fetch(`${baseUrl}/api/topup/packages`);
          await sleep(30);
          releaseVoucherCommit();

          const [vPostRes, pkgRes] = await Promise.all([postVoucherPromise, getPackagesPromise]);
          assert.strictEqual(vPostRes.status, 500, 'Intercepted POST /api/vouchers must return 500 and roll back');
          assert.strictEqual(pkgRes.status, 200);
          const pkgJson: any = await pkgRes.json();
          const weeklyLite = pkgJson.packages.find((p: any) => p.id === 'bd_weekly_lite');
          assert(weeklyLite, 'bd_weekly_lite must be present');
          assert.strictEqual(
            weeklyLite.inStockCount,
            1,
            'GET /api/topup/packages MUST wait behind redemptionLock and never observe uncommitted inStockCount=2'
          );
        } finally {
          runtime.commit = origCommit;
        }

        console.log('  -> PASS: GET /api/topup/packages observed strictly committed voucher stock.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 5: POST /api/transactions Read-Only Pre-Check & Concurrent Double-Spend Guard
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 5] POST /api/transactions pure read-only pre-check & authoritative inside-lock debit revalidation');
        const p1 = getDBMemory().users.find((u: any) => u.id === 'u-s2-player-1')!;
        // Deliberately poison RAM caches so any pre-validation cache mutation would be caught
        p1.balance = 99999;
        p1.diamondBalance = 88888;

        // 5a. Pre-validation 400 rejection must NOT mutate RAM cache balances
        const overWithdrawRes = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_1' },
          body: JSON.stringify({
            transaction: {
              id: 'tx-s2-wd-over',
              type: 'withdraw',
              amount: 200, // ledger is 150
              method: 'bKash',
              senderNumber: '01711111111',
            },
          }),
        });
        assert.strictEqual(overWithdrawRes.status, 400);
        assert.strictEqual(p1.balance, 99999, 'Rejected withdraw pre-check MUST NOT mutate user.balance cache');
        assert.strictEqual(p1.diamondBalance, 88888, 'Rejected withdraw pre-check MUST NOT mutate user.diamondBalance cache');

        // 5b. Concurrent double-spend withdrawals: ledger balance is 150; fire two concurrent ৳100 withdrawals
        const [wdResA, wdResB] = await Promise.all([
          fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_1' },
            body: JSON.stringify({
              transaction: {
                id: 'tx-s2-wd-race-a',
                type: 'withdraw',
                amount: 100,
                method: 'bKash',
                senderNumber: '01711111111',
              },
            }),
          }),
          fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_1' },
            body: JSON.stringify({
              transaction: {
                id: 'tx-s2-wd-race-b',
                type: 'withdraw',
                amount: 100,
                method: 'bKash',
                senderNumber: '01711111111',
              },
            }),
          }),
        ]);
        const wdStatuses = [wdResA.status, wdResB.status].sort();
        assert.deepStrictEqual(
          wdStatuses,
          [200, 400],
          `Concurrent ৳100 withdrawals against ৳150 balance MUST yield exactly [200, 400], got [${wdStatuses.join(', ')}]`
        );
        assert.strictEqual(p1.balance, 50, 'Final tournament balance after 1 approved-pending ৳100 withdraw must be ৳50');

        // 5c. Concurrent double-spend topup_purchase via POST /api/transactions: diamond ledger is ৳165, bd_levelup is ৳165
        const [topResA, topResB] = await Promise.all([
          fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_1' },
            body: JSON.stringify({
              transaction: {
                id: 'tx-s2-topup-race-a',
                type: 'topup_purchase',
                packageId: 'bd_levelup',
                amount: 165,
                paymentMethod: 'wallet',
              },
            }),
          }),
          fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_1' },
            body: JSON.stringify({
              transaction: {
                id: 'tx-s2-topup-race-b',
                type: 'topup_purchase',
                packageId: 'bd_levelup',
                amount: 165,
                paymentMethod: 'wallet',
              },
            }),
          }),
        ]);
        const topStatuses = [topResA.status, topResB.status].sort();
        assert.deepStrictEqual(
          topStatuses,
          [200, 400],
          `Concurrent ৳165 diamond topups against ৳165 balance MUST yield exactly [200, 400], got [${topStatuses.join(', ')}]`
        );
        assert.strictEqual(p1.diamondBalance, 0, 'Final diamond balance after 1 purchase must be ৳0 (never negative)');

        console.log('  -> PASS: Read-only pre-check & concurrent inside-lock debit revalidation verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 6: Bulk & PUT Match Explicit joinedPlayers: [] with Stale joined
      // ---------------------------------------------------------------------
      total++;
      try {
        console.log('[TEST 6] Bulk POST & PUT /api/matches reset stale numeric joined when explicit joinedPlayers: [] is sent');
        const reseedPayload = JSON.parse(JSON.stringify(getDBMemory().matches)).map((m: any) => {
          if (m.id !== 'm-bulk-join-preserve') return m;
          return {
            ...m,
            joined: 2,
            joinedPlayers: [
              { slot: 1, userId: 'u-s2-player-1', username: 's2_alpha', ign: 'ALPHA', uid: '1001' },
              { slot: 2, userId: 'u-s2-player-2', username: 's2_beta', ign: 'BETA', uid: '1002' },
            ],
          };
        });
        const seedRes = await fetch(`${baseUrl}/api/matches`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({ matches: reseedPayload }),
        });
        assert.strictEqual(seedRes.status, 200);
        assert.strictEqual(getDBMemory().matches.find((m: any) => m.id === 'm-bulk-join-preserve')!.joined, 2);

        // Bulk POST with explicit joinedPlayers: [] AND stale joined: 2 -> must force joined === 0
        const staleBulkPayload = JSON.parse(JSON.stringify(getDBMemory().matches)).map((m: any) => {
          if (m.id !== 'm-bulk-join-preserve') return m;
          return {
            ...m,
            joinedPlayers: [],
            joined: 2,
          };
        });
        const bulkClearRes = await fetch(`${baseUrl}/api/matches`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({ matches: staleBulkPayload }),
        });
        assert.strictEqual(bulkClearRes.status, 200);
        const afterBulkClear = getDBMemory().matches.find((m: any) => m.id === 'm-bulk-join-preserve')!;
        assert.deepStrictEqual(afterBulkClear.joinedPlayers, []);
        assert.strictEqual(afterBulkClear.joined, 0, 'Bulk POST with joinedPlayers: [] and stale joined: 2 MUST set joined=0');

        // Also check PUT /api/matches/:id synchronization with explicit partial/empty joinedPlayers + stale joined
        const putOneRes = await fetch(`${baseUrl}/api/matches/m-bulk-join-preserve`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({
            joinedPlayers: [{ slot: 1, userId: 'u-s2-player-1', username: 's2_alpha', ign: 'ALPHA', uid: '1001' }],
            joined: 5,
          }),
        });
        assert.strictEqual(putOneRes.status, 200);
        const afterPutOne = getDBMemory().matches.find((m: any) => m.id === 'm-bulk-join-preserve')!;
        assert.strictEqual(afterPutOne.joinedPlayers.length, 1);
        assert.strictEqual(afterPutOne.joined, 1, 'PUT with 1 joinedPlayer and stale joined: 5 MUST set joined=1');

        const putEmptyRes = await fetch(`${baseUrl}/api/matches/m-bulk-join-preserve`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
          body: JSON.stringify({ joinedPlayers: [], joined: 4 }),
        });
        assert.strictEqual(putEmptyRes.status, 200);
        const afterPutEmpty = getDBMemory().matches.find((m: any) => m.id === 'm-bulk-join-preserve')!;
        assert.strictEqual(afterPutEmpty.joinedPlayers.length, 0);
        assert.strictEqual(afterPutEmpty.joined, 0, 'PUT with joinedPlayers: [] and stale joined: 4 MUST set joined=0');

        console.log('  -> PASS: joined and joinedPlayers.length remain strictly consistent even with stale joined payload.');
        passed++;
      } catch (err) {
        failed++;
        console.error('  -> FAIL [TEST 6]:', err);
      }

      // ---------------------------------------------------------------------
      // TEST 7: Concurrent POST /api/topup/order Voucher Claim vs GET /api/topup/packages
      // ---------------------------------------------------------------------
      total++;
      try {
        console.log('[TEST 7] Concurrent POST /api/topup/order voucher claim & GET /api/topup/packages read consistency (rollback & commit)');
        const runtime = getActivePersistenceRuntime() as any;
        const origCommit = runtime.commit.bind(runtime);
        let t7Failure: any = null;

        // 7a. Rollback path: POST /api/topup/order holds redemptionLock across commit failure -> GET waits and sees inStockCount=1
        let enteredFailOrder!: () => void;
        const enteredFailPromise = new Promise<void>((resolve) => {
          enteredFailOrder = resolve;
        });
        let releaseFailOrder!: () => void;
        const releaseFailGate = new Promise<void>((resolve) => {
          releaseFailOrder = resolve;
        });
        let failOrderOnce = true;

        runtime.commit = async (...args: any[]) => {
          if (failOrderOnce) {
            failOrderOnce = false;
            enteredFailOrder();
            await releaseFailGate;
            throw new Error('SIMULATED_ORDER_VOUCHER_CLAIM_ROLLBACK');
          }
          return origCommit(...args);
        };

        try {
          const failOrderReq = fetch(`${baseUrl}/api/topup/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
            body: JSON.stringify({
              packageId: 'bd_weekly_lite',
              paymentMethod: 'wallet',
              playerUid: '555666777',
              idempotencyKey: 'idem-s2-order-rollback-1',
            }),
          });
          await enteredFailPromise;

          const pkgDuringFailOrderReq = fetch(`${baseUrl}/api/topup/packages`);
          const vouchersDuringFailOrderReq = fetch(`${baseUrl}/api/vouchers`, {
            headers: { Authorization: 'Bearer adm_s2_owner_tok' },
          });
          await sleep(30);
          releaseFailOrder();

          const [orderFailRes, pkgAfterFailRes, vouchersAfterFailRes] = await Promise.all([
            failOrderReq,
            pkgDuringFailOrderReq,
            vouchersDuringFailOrderReq,
          ]);
          assert.strictEqual(orderFailRes.status, 500, 'Failed topup order commit must return 500 and roll back');
          assert.strictEqual(pkgAfterFailRes.status, 200);
          const pkgAfterFailJson: any = await pkgAfterFailRes.json();
          const wlAfterFail = pkgAfterFailJson.packages.find((p: any) => p.id === 'bd_weekly_lite');
          assert.strictEqual(wlAfterFail.inStockCount, 1, 'GET /api/topup/packages must observe rolled-back stock=1');
          assert.strictEqual(wlAfterFail.isOutOfStock, false);

          assert.strictEqual(vouchersAfterFailRes.status, 200);
          const vouchersAfterFailJson: any[] = await vouchersAfterFailRes.json();
          const vFailCheck = vouchersAfterFailJson.find((v: any) => v.id === 'v-s2-committed-1');
          assert.strictEqual(vFailCheck?.isUsed, false, 'GET /api/vouchers must observe rolled-back isUsed=false');
        } catch (subErr) {
          t7Failure = subErr;
        } finally {
          runtime.commit = origCommit;
        }

        // 7b. Commit path: POST /api/topup/order pauses mid-commit, GET waits on redemptionLock and sees committed stock=0
        let enteredCommitOrder!: () => void;
        const enteredCommitPromise = new Promise<void>((resolve) => {
          enteredCommitOrder = resolve;
        });
        let releaseCommitOrder!: () => void;
        const releaseCommitGate = new Promise<void>((resolve) => {
          releaseCommitOrder = resolve;
        });
        let pauseCommitOnce = true;

        runtime.commit = async (...args: any[]) => {
          if (pauseCommitOnce) {
            pauseCommitOnce = false;
            enteredCommitOrder();
            await releaseCommitGate;
          }
          return origCommit(...args);
        };

        try {
          const okOrderReq = fetch(`${baseUrl}/api/topup/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
            body: JSON.stringify({
              packageId: 'bd_weekly_lite',
              paymentMethod: 'wallet',
              playerUid: '555666777',
              idempotencyKey: 'idem-s2-order-commit-2',
            }),
          });
          await enteredCommitPromise;

          const pkgDuringCommitOrderReq = fetch(`${baseUrl}/api/topup/packages`);
          const vouchersDuringCommitOrderReq = fetch(`${baseUrl}/api/vouchers`, {
            headers: { Authorization: 'Bearer adm_s2_owner_tok' },
          });
          await sleep(30);
          releaseCommitOrder();

          const [orderOkRes, pkgAfterOkRes, vouchersAfterOkRes] = await Promise.all([
            okOrderReq,
            pkgDuringCommitOrderReq,
            vouchersDuringCommitOrderReq,
          ]);
          assert.strictEqual(orderOkRes.status, 200);
          const orderOkJson: any = await orderOkRes.json();
          assert.strictEqual(orderOkJson.isAutoDelivered, true);
          assert.strictEqual(orderOkJson.deliveredCode, 'COMMITTED-WL-0001');

          assert.strictEqual(pkgAfterOkRes.status, 200);
          const pkgAfterOkJson: any = await pkgAfterOkRes.json();
          const wlAfterCommit = pkgAfterOkJson.packages.find((p: any) => p.id === 'bd_weekly_lite');
          assert.strictEqual(wlAfterCommit.inStockCount, 0, 'GET /api/topup/packages must wait and observe committed stock=0');
          assert.strictEqual(wlAfterCommit.isOutOfStock, true);

          assert.strictEqual(vouchersAfterOkRes.status, 200);
          const vouchersAfterOkJson: any[] = await vouchersAfterOkRes.json();
          const vCommitCheck = vouchersAfterOkJson.find((v: any) => v.id === 'v-s2-committed-1');
          assert.strictEqual(vCommitCheck?.isUsed, true, 'GET /api/vouchers must wait and observe committed isUsed=true');
        } finally {
          runtime.commit = origCommit;
        }

        if (t7Failure) {
          throw t7Failure;
        }
        console.log('  -> PASS: Concurrent order voucher claim & package stock read consistency verified.');
        passed++;
      } catch (err) {
        failed++;
        console.error('  -> FAIL [TEST 7]:', err);
      }

      // ---------------------------------------------------------------------
      // TEST 8: Concurrent 24h Withdrawal Limit Under Ample Balance (৳500)
      // ---------------------------------------------------------------------
      total++;
      try {
        console.log('[TEST 8] Two concurrent withdrawals under ample balance (৳500) enforce 24h withdrawal limit inside lock');
        const [wd24A, wd24B] = await Promise.all([
          fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
            body: JSON.stringify({
              transaction: {
                id: 'tx-s2-p2-24h-a',
                type: 'withdraw',
                amount: 100,
                method: 'bKash',
                senderNumber: '01722222222',
              },
            }),
          }),
          fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
            body: JSON.stringify({
              transaction: {
                id: 'tx-s2-p2-24h-b',
                type: 'withdraw',
                amount: 100,
                method: 'bKash',
                senderNumber: '01722222222',
              },
            }),
          }),
        ]);

        const statuses24h = [wd24A.status, wd24B.status].sort();
        assert.deepStrictEqual(
          statuses24h,
          [200, 400],
          `Concurrent withdrawals with ৳500 balance MUST yield [200, 400] via inside-lock 24h limit, got [${statuses24h.join(', ')}]`
        );
        const failBody: any = wd24A.status === 400 ? await wd24A.json() : await wd24B.json();
        assert(
          String(failBody.error || '').includes('১ দিনে ১ বার'),
          `Rejected concurrent withdrawal must return 24h limit error, got: ${failBody.error}`
        );
        const p2Withdrawals = getDBMemory().transactions.filter(
          (t: any) => t.userId === 'u-s2-player-2' && t.type === 'withdraw' && t.status !== 'rejected'
        );
        assert.strictEqual(p2Withdrawals.length, 1, 'Only 1 non-rejected withdrawal may exist in 24h window');
        const p2User = getDBMemory().users.find((u: any) => u.id === 'u-s2-player-2')!;
        assert.strictEqual(p2User.balance, 400, 'u-s2-player-2 balance must be 500 - 100 = 400');

        console.log('  -> PASS: Inside-lock 24h withdrawal limit enforced concurrently with ample balance.');
        passed++;
      } catch (err) {
        failed++;
        console.error('  -> FAIL [TEST 8]:', err);
      }

      // ---------------------------------------------------------------------
      // TEST 9: Existing Pending Transaction Update Path & Ownership/Status Revalidation
      // ---------------------------------------------------------------------
      total++;
      try {
        console.log('[TEST 9] Existing pending transaction update path, prevPendingDebit, & inside-lock ownership/status revalidation');

        // 9a. Create a pending deposit as u-s2-player-2, then update it while still pending (with status spoof attempt)
        const createPendDep = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
          body: JSON.stringify({
            transaction: {
              id: 'tx-s2-pend-dep-1',
              type: 'deposit',
              amount: 200,
              method: 'bKash',
              senderNumber: '01723456789',
              trxId: 'S2PENDDEP11',
            },
          }),
        });
        assert.strictEqual(createPendDep.status, 200);

        const updatePendDep = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
          body: JSON.stringify({
            transaction: {
              id: 'tx-s2-pend-dep-1',
              type: 'deposit',
              amount: 250,
              status: 'approved', // spoof attempt MUST be forced back to pending
              method: 'bKash',
              senderNumber: '01723456789',
              trxId: 'S2PENDDEP11',
            },
          }),
        });
        assert.strictEqual(updatePendDep.status, 200);
        const updJson: any = await updatePendDep.json();
        assert.strictEqual(updJson.transaction.status, 'pending');
        assert.strictEqual(updJson.transaction.amount, 250);
        assert.strictEqual(
          getDBMemory().transactions.filter((t: any) => t.id === 'tx-s2-pend-dep-1').length,
          1,
          'Updating pending transaction must update in-place without duplication'
        );

        // 9b. Cross-user ownership rejection (403)
        const crossUserRes = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_1' },
          body: JSON.stringify({
            transaction: {
              id: 'tx-s2-pend-dep-1',
              type: 'deposit',
              amount: 999,
              method: 'bKash',
              senderNumber: '01713456789',
              trxId: 'S2PENDDEP11',
            },
          }),
        });
        assert.strictEqual(crossUserRes.status, 403, 'Modifying another user pending transaction must return 403');
        const untouchedPend = getDBMemory().transactions.find((t: any) => t.id === 'tx-s2-pend-dep-1')!;
        assert.strictEqual(untouchedPend.userId, 'u-s2-player-2');
        assert.strictEqual(untouchedPend.amount, 250);

        // 9c. Pending topup_purchase update path (prevPendingDebit check inside lock): u-s2-player-2 has ৳123 diamond balance remaining
        const createPendTopup = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
          body: JSON.stringify({
            transaction: {
              id: 'tx-s2-pend-topup-1',
              type: 'topup_purchase',
              packageId: 'bd_weekly_lite',
              amount: 42,
              paymentMethod: 'wallet',
            },
          }),
        });
        assert.strictEqual(createPendTopup.status, 200);
        // Available diamond balance is now 123 - 42 = 81; updating same pending tx for ৳42 passes pre-check (81>=42) & inside-lock (81+42=123>=42) without double debit
        const updatePendTopup = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
          body: JSON.stringify({
            transaction: {
              id: 'tx-s2-pend-topup-1',
              type: 'topup_purchase',
              packageId: 'bd_weekly_lite',
              amount: 42,
              paymentMethod: 'wallet',
              description: 'Updated pending topup details',
            },
          }),
        });
        assert.strictEqual(updatePendTopup.status, 200);
        const p2AfterTopupUpd = getDBMemory().users.find((u: any) => u.id === 'u-s2-player-2')!;
        assert.strictEqual(p2AfterTopupUpd.diamondBalance, 81, 'Pending topup update must not double-debit (123 - 42 = 81)');

        // 9d. True inside-lock status revalidation race: Admin approves while User update passes pre-check -> User hits lock and gets 403
        const holdLock = await balanceMutex.lock();
        let approvePromise: Promise<Response>;
        let userRaceUpdatePromise: Promise<Response>;
        try {
          approvePromise = fetch(`${baseUrl}/api/transactions/tx-s2-pend-dep-1`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
            body: JSON.stringify({ status: 'approved' }),
          });
          // Small yield so admin PUT queues on balanceMutex first, then user POST passes pre-check (status is still pending!) and queues behind admin PUT
          await sleep(15);
          userRaceUpdatePromise = fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
            body: JSON.stringify({
              transaction: {
                id: 'tx-s2-pend-dep-1',
                type: 'deposit',
                amount: 333,
                method: 'bKash',
                senderNumber: '01723456789',
                trxId: 'S2PENDDEP11',
              },
            }),
          });
          await sleep(25);
        } finally {
          holdLock();
        }
        const [approveRes, userRaceRes] = await Promise.all([approvePromise!, userRaceUpdatePromise!]);
        assert.strictEqual(approveRes.status, 200);
        assert.strictEqual(userRaceRes.status, 403, 'Inside-lock status revalidation MUST reject update after concurrent approval with 403');
        assert.strictEqual(getDBMemory().transactions.find((t: any) => t.id === 'tx-s2-pend-dep-1')!.amount, 250);
        assert.strictEqual(getDBMemory().transactions.find((t: any) => t.id === 'tx-s2-pend-dep-1')!.status, 'approved');

        console.log('  -> PASS: Pending transaction update path & inside-lock ownership/status revalidation verified.');
        passed++;
      } catch (err) {
        failed++;
        console.error('  -> FAIL [TEST 9]:', err);
      }

      // ---------------------------------------------------------------------
      // TEST 11 (Warning 1): GET /api/sync-all Owner/Peer Voucher Snapshot Consistency & Non-Owner Non-Blocking
      // ---------------------------------------------------------------------
      total++;
      try {
        console.log('[TEST 11] GET /api/sync-all owner/peer voucher snapshot consistency (order rollback/commit, bulk rollback, non-owner/guest non-blocking)');
        const prevPeerToken = process.env.PEER_SYNC_TOKEN;
        const restorePeerToken = () => {
          if (prevPeerToken === undefined) {
            delete process.env.PEER_SYNC_TOKEN;
          } else {
            process.env.PEER_SYNC_TOKEN = prevPeerToken;
          }
        };
        delete process.env.PEER_SYNC_TOKEN;
        const runtime = getActivePersistenceRuntime() as any;
        const origCommit = runtime.commit.bind(runtime);

        try {
          // Seed a fresh Weekly Lite voucher for u-s2-player-2 order tests
          const seedVRes = await fetch(`${baseUrl}/api/vouchers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
            body: JSON.stringify({
              voucher: {
                id: 'v-s2-syncall-1',
                code: 'SYNCALL-WL-0001',
                packageCategory: 'Weekly Lite',
                isUsed: false,
                addedAt: Date.now() - 10000,
              },
            }),
          });
          assert.strictEqual(seedVRes.status, 200);

          // 11a. Concurrent POST /api/topup/order commit failure (rollback 500):
          //      - Owner & Valid Peer GET /api/sync-all wait on redemptionLock and observe isUsed=false
          //      - Non-owner User, Guest, & Invalid Peer GET /api/sync-all return IMMEDIATELY (do NOT block) with vouchers: []
          let enteredOrderFail!: () => void;
          const enteredOrderFailPromise = new Promise<void>((resolve) => {
            enteredOrderFail = resolve;
          });
          let releaseOrderFail!: () => void;
          const releaseOrderFailGate = new Promise<void>((resolve) => {
            releaseOrderFail = resolve;
          });
          let failOrderSyncOnce = true;

          runtime.commit = async (...args: any[]) => {
            if (failOrderSyncOnce) {
              failOrderSyncOnce = false;
              enteredOrderFail();
              await releaseOrderFailGate;
              throw new Error('SIMULATED_SYNCALL_ORDER_ROLLBACK');
            }
            return origCommit(...args);
          };

          const orderFailPromise = fetch(`${baseUrl}/api/topup/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
            body: JSON.stringify({
              packageId: 'bd_weekly_lite',
              paymentMethod: 'wallet',
              playerUid: '777888999',
              idempotencyKey: 'idem-s2-syncall-rollback-1',
            }),
          });
          let orderFailEnteredCommit = false;
          await Promise.race([
            enteredOrderFailPromise.then(() => {
              orderFailEnteredCommit = true;
            }),
            orderFailPromise.then(async (r) => {
              if (!orderFailEnteredCommit) {
                throw new Error(`11a order exited early with status ${r.status}: ${await r.text()}`);
              }
            }),
          ]);

          process.env.PEER_SYNC_TOKEN = 'test-s2-sync-peer-tok';
          let ownerSyncSettledEarly = false;
          const ownerSyncDuringFail = fetch(`${baseUrl}/api/sync-all`, {
            headers: { Authorization: 'Bearer adm_s2_owner_tok' },
          }).then((r) => {
            ownerSyncSettledEarly = true;
            return r;
          });

          let peerSyncSettledEarly = false;
          const peerSyncDuringFail = fetch(`${baseUrl}/api/sync-all`, {
            headers: { 'X-Peer-Token': 'test-s2-sync-peer-tok' },
          }).then((r) => {
            peerSyncSettledEarly = true;
            return r;
          });

          // Non-owner user, guest, and invalid-peer requests MUST complete BEFORE releaseOrderFail()
          const [userSyncRes, guestSyncRes, badPeerSyncRes] = await Promise.all([
            fetch(`${baseUrl}/api/sync-all`, {
              headers: { Authorization: 'Bearer usr_s2_tok_1' },
            }),
            fetch(`${baseUrl}/api/sync-all`),
            fetch(`${baseUrl}/api/sync-all`, {
              headers: { 'X-Peer-Token': 'wrong-peer-token' },
            }),
          ]);

          assert.strictEqual(userSyncRes.status, 200);
          assert.strictEqual(guestSyncRes.status, 200);
          assert.strictEqual(badPeerSyncRes.status, 200);
          const [userSyncJson, guestSyncJson, badPeerSyncJson]: any[] = await Promise.all([
            userSyncRes.json(),
            guestSyncRes.json(),
            badPeerSyncRes.json(),
          ]);
          assert.deepStrictEqual(userSyncJson.vouchers, [], 'Non-owner user must retain vouchers: [] without blocking');
          assert.deepStrictEqual(guestSyncJson.vouchers, [], 'Guest must retain vouchers: [] without blocking');
          assert.deepStrictEqual(badPeerSyncJson.vouchers, [], 'Invalid peer token must retain vouchers: [] without blocking');
          assert.strictEqual(typeof userSyncJson.user?.diamondBalance, 'number', 'Response schema must preserve user summary for non-owner');
          await sleep(25);
          assert.strictEqual(ownerSyncSettledEarly, false, 'Owner GET /api/sync-all MUST wait on redemptionLock during commit');
          assert.strictEqual(peerSyncSettledEarly, false, 'Valid Peer GET /api/sync-all MUST wait on redemptionLock during commit');

          restorePeerToken();
          releaseOrderFail();
          const [orderFailRes, ownerSyncFailRes, peerSyncFailRes] = await Promise.all([
            orderFailPromise,
            ownerSyncDuringFail,
            peerSyncDuringFail,
          ]);
          assert.strictEqual(orderFailRes.status, 500);
          assert.strictEqual(ownerSyncFailRes.status, 200);
          assert.strictEqual(peerSyncFailRes.status, 200);

          const [ownerFailJson, peerFailJson]: any[] = await Promise.all([
            ownerSyncFailRes.json(),
            peerSyncFailRes.json(),
          ]);
          assert(Array.isArray(ownerFailJson.vouchers), 'Response schema must preserve vouchers array');
          assert(Array.isArray(ownerFailJson.transactions), 'Response schema must preserve transactions array');
          assert(Array.isArray(ownerFailJson.matches), 'Response schema must preserve matches array');
          assert.strictEqual(
            ownerFailJson.vouchers.find((v: any) => v.id === 'v-s2-syncall-1')?.isUsed,
            false,
            'Owner GET /api/sync-all must observe rolled-back isUsed=false'
          );
          assert.strictEqual(
            peerFailJson.vouchers.find((v: any) => v.id === 'v-s2-syncall-1')?.isUsed,
            false,
            'Valid Peer GET /api/sync-all must observe rolled-back isUsed=false'
          );

          // 11b. Concurrent POST /api/topup/order commit success (200) vs Owner & Peer GET /api/sync-all
          let enteredOrderOk!: () => void;
          const enteredOrderOkPromise = new Promise<void>((resolve) => {
            enteredOrderOk = resolve;
          });
          let releaseOrderOk!: () => void;
          const releaseOrderOkGate = new Promise<void>((resolve) => {
            releaseOrderOk = resolve;
          });
          let pauseOrderOkOnce = true;

          runtime.commit = async (...args: any[]) => {
            if (pauseOrderOkOnce) {
              pauseOrderOkOnce = false;
              enteredOrderOk();
              await releaseOrderOkGate;
            }
            return origCommit(...args);
          };

          const orderOkPromise = fetch(`${baseUrl}/api/topup/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_s2_tok_2' },
            body: JSON.stringify({
              packageId: 'bd_weekly_lite',
              paymentMethod: 'wallet',
              playerUid: '777888999',
              idempotencyKey: 'idem-s2-syncall-commit-2',
            }),
          });
          let orderOkEnteredCommit = false;
          await Promise.race([
            enteredOrderOkPromise.then(() => {
              orderOkEnteredCommit = true;
            }),
            orderOkPromise.then(async (r) => {
              if (!orderOkEnteredCommit) {
                throw new Error(`11b order exited early with status ${r.status}: ${await r.text()}`);
              }
            }),
          ]);

          process.env.PEER_SYNC_TOKEN = 'test-s2-sync-peer-tok';
          const ownerSyncDuringOk = fetch(`${baseUrl}/api/sync-all`, {
            headers: { Authorization: 'Bearer adm_s2_owner_tok' },
          });
          const peerSyncDuringOk = fetch(`${baseUrl}/api/sync-all`, {
            headers: { 'X-Peer-Token': 'test-s2-sync-peer-tok' },
          });
          await sleep(30);
          restorePeerToken();
          releaseOrderOk();

          const [orderOkRes, ownerOkRes, peerOkRes] = await Promise.all([
            orderOkPromise,
            ownerSyncDuringOk,
            peerSyncDuringOk,
          ]);
          assert.strictEqual(orderOkRes.status, 200);
          const orderOkJson: any = await orderOkRes.json();
          assert.strictEqual(orderOkJson.deliveredCode, 'SYNCALL-WL-0001');

          const [ownerOkJson, peerOkJson]: any[] = await Promise.all([
            ownerOkRes.json(),
            peerOkRes.json(),
          ]);
          assert.strictEqual(
            ownerOkJson.vouchers.find((v: any) => v.id === 'v-s2-syncall-1')?.isUsed,
            true,
            'Owner GET /api/sync-all must wait and observe committed isUsed=true'
          );
          assert.strictEqual(
            peerOkJson.vouchers.find((v: any) => v.id === 'v-s2-syncall-1')?.isUsed,
            true,
            'Valid Peer GET /api/sync-all must wait and observe committed isUsed=true'
          );

          // 11c. Concurrent Bulk POST /api/vouchers mutation rollback vs Owner GET /api/sync-all & Non-Owner User
          let enteredBulkFail!: () => void;
          const enteredBulkFailPromise = new Promise<void>((resolve) => {
            enteredBulkFail = resolve;
          });
          let releaseBulkFail!: () => void;
          const releaseBulkFailGate = new Promise<void>((resolve) => {
            releaseBulkFail = resolve;
          });
          let failBulkOnce = true;

          runtime.commit = async (...args: any[]) => {
            if (failBulkOnce) {
              failBulkOnce = false;
              enteredBulkFail();
              await releaseBulkFailGate;
              throw new Error('SIMULATED_SYNCALL_BULK_VOUCHER_ROLLBACK');
            }
            return origCommit(...args);
          };

          const bulkFailPromise = fetch(`${baseUrl}/api/vouchers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_s2_owner_tok' },
            body: JSON.stringify({
              vouchers: [
                {
                  id: 'v-s2-bulk-uncommitted-leak',
                  code: 'BULK-UNCOMMITTED-999',
                  packageCategory: 'Weekly Lite',
                  isUsed: false,
                },
              ],
            }),
          });
          let bulkFailEnteredCommit = false;
          await Promise.race([
            enteredBulkFailPromise.then(() => {
              bulkFailEnteredCommit = true;
            }),
            bulkFailPromise.then(async (r) => {
              if (!bulkFailEnteredCommit) {
                throw new Error(`11c bulk vouchers exited early with status ${r.status}: ${await r.text()}`);
              }
            }),
          ]);

          const ownerSyncDuringBulk = fetch(`${baseUrl}/api/sync-all`, {
            headers: { Authorization: 'Bearer adm_s2_owner_tok' },
          });
          // Non-owner still MUST NOT wait on redemptionLock during bulk voucher commit
          const userSyncDuringBulkRes = await fetch(`${baseUrl}/api/sync-all`, {
            headers: { Authorization: 'Bearer usr_s2_tok_1' },
          });
          assert.strictEqual(userSyncDuringBulkRes.status, 200);
          assert.deepStrictEqual((await userSyncDuringBulkRes.json()).vouchers, []);

          releaseBulkFail();
          const [bulkFailRes, ownerSyncBulkRes] = await Promise.all([bulkFailPromise, ownerSyncDuringBulk]);
          assert.strictEqual(bulkFailRes.status, 500);
          assert.strictEqual(ownerSyncBulkRes.status, 200);
          const ownerBulkJson: any = await ownerSyncBulkRes.json();
          assert.strictEqual(
            ownerBulkJson.vouchers.some((v: any) => v.id === 'v-s2-bulk-uncommitted-leak' || v.code === 'BULK-UNCOMMITTED-999'),
            false,
            'Owner GET /api/sync-all MUST NOT expose uncommitted bulk voucher mutation after rollback'
          );
          assert.strictEqual(
            ownerBulkJson.vouchers.some((v: any) => v.id === 'v-s2-syncall-1'),
            true,
            'Owner GET /api/sync-all MUST see exact rolled-back pre-existing vouchers'
          );

          console.log('  -> PASS: GET /api/sync-all owner/peer voucher snapshot consistency & non-owner non-blocking verified.');
          passed++;
        } finally {
          runtime.commit = origCommit;
          restorePeerToken();
        }
      } catch (err) {
        failed++;
        console.error('  -> FAIL [TEST 11]:', err);
      }

      // ---------------------------------------------------------------------
      // TEST 10: userAuth Idle Debounce + Bounded Retry Cap (8) + AdapterState non-READY Recovery + Shutdown
      // ---------------------------------------------------------------------
      total++;
      try {
        console.log('[TEST 10] userAuth idle debounce, transient retry, max-8 failure cap, non-READY AdapterState recovery, & shutdown drain');
        await flushPendingAuthMetadata();
        assert.strictEqual(hasPendingAuthMetadataPersist(), false);

        // 10a. Real idle debounce timer fires without calling flushPendingAuthMetadata() manually
        const meIdleRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: {
            Authorization: 'Bearer usr_s2_tok_2',
            'x-device-id': 'dev-s2-idle-flush-1',
          },
        });
        assert.strictEqual(meIdleRes.status, 200);
        assert.strictEqual(hasPendingAuthMetadataPersist(), true);

        const idleFlushed = await waitUntil(() => !hasPendingAuthMetadataPersist(), 1500, 20);
        assert.strictEqual(idleFlushed, true, 'Idle debounce timer (40ms) MUST auto-flush pending auth metadata');
        const diskAfterIdle = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
        const diskP2Idle = (diskAfterIdle.users || []).find((u: any) => u.id === 'u-s2-player-2');
        assert.strictEqual(diskP2Idle?.lastDeviceId, 'dev-s2-idle-flush-1');

        // 10b. Transient persistence failures schedule bounded retry that recovers automatically when disk stabilizes
        const runtime = getActivePersistenceRuntime() as any;
        const origCommit = runtime.commit.bind(runtime);
        const origGetState = runtime.getState.bind(runtime);
        let commitAttempts = 0;
        runtime.commit = async (...args: any[]) => {
          commitAttempts += 1;
          if (commitAttempts <= 2) {
            throw new Error(`TRANSIENT_AUTH_IO_ERR_${commitAttempts}`);
          }
          return origCommit(...args);
        };

        try {
          const meRetryRes = await fetch(`${baseUrl}/api/auth/me`, {
            headers: {
              Authorization: 'Bearer usr_s2_tok_2',
              'x-device-id': 'dev-s2-retry-recovered-2',
            },
          });
          assert.strictEqual(meRetryRes.status, 200);
          assert.strictEqual(hasPendingAuthMetadataPersist(), true);

          // Wait for initial flush failure #1, retry #2 failure, and retry #3 success (all idle timers!)
          const recovered = await waitUntil(
            () => !hasPendingAuthMetadataPersist() && commitAttempts >= 3,
            3000,
            25
          );
          assert.strictEqual(recovered, true, `Bounded retry MUST recover idle auth persistence after transient failures (attempts=${commitAttempts})`);

          const diskAfterRecovery = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
          const diskP2Recovered = (diskAfterRecovery.users || []).find((u: any) => u.id === 'u-s2-player-2');
          assert.strictEqual(diskP2Recovered?.lastDeviceId, 'dev-s2-retry-recovered-2');
        } finally {
          runtime.commit = origCommit;
        }

        // 10c. Persistent failure hits exact max 8 retries (1 initial + 8 retries = 9 attempts) and stops boundedly
        process.env.AUTH_METADATA_FLUSH_DEBOUNCE_MS = '10';
        let maxCapAttempts = 0;
        runtime.commit = async (..._args: any[]) => {
          maxCapAttempts += 1;
          throw new Error(`PERSISTENT_AUTH_CAP_ERR_${maxCapAttempts}`);
        };
        try {
          const meMaxCapRes = await fetch(`${baseUrl}/api/auth/me`, {
            headers: {
              Authorization: 'Bearer usr_s2_tok_2',
              'x-device-id': 'dev-s2-max-retry-8',
            },
          });
          assert.strictEqual(meMaxCapRes.status, 200);
          const hitNineAttempts = await waitUntil(() => maxCapAttempts >= 9, 4000, 25);
          assert.strictEqual(hitNineAttempts, true, `Expected 1 initial + 8 retries = 9 attempts, got ${maxCapAttempts}`);
          // Wait longer than max backoff at 10ms base (320ms) and confirm no 10th retry runs
          await sleep(480);
          assert.strictEqual(maxCapAttempts, 9, `Bounded retry MUST stop after 8 retries (total 9 attempts), got ${maxCapAttempts}`);
          assert.strictEqual(hasPendingAuthMetadataPersist(), true);
        } finally {
          runtime.commit = origCommit;
        }
        // Recover cleanly after disk stabilizes
        const capRecoverOk = await flushPendingAuthMetadata();
        assert.strictEqual(capRecoverOk, true);
        assert.strictEqual(hasPendingAuthMetadataPersist(), false);
        const diskAfterCap = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
        assert.strictEqual(
          (diskAfterCap.users || []).find((u: any) => u.id === 'u-s2-player-2')?.lastDeviceId,
          'dev-s2-max-retry-8'
        );

        // 10d. AdapterState non-READY defers commit and auto-recovers via idle retry once AdapterState returns to READY
        let simulatedAdapterState: AdapterState = AdapterState.DIVERGED;
        let stateCheckCount = 0;
        let nonReadyCommitCount = 0;
        runtime.getState = () => {
          stateCheckCount += 1;
          return simulatedAdapterState;
        };
        runtime.commit = async (...args: any[]) => {
          nonReadyCommitCount += 1;
          return origCommit(...args);
        };
        try {
          const meNonReadyRes = await fetch(`${baseUrl}/api/auth/me`, {
            headers: {
              Authorization: 'Bearer usr_s2_tok_2',
              'x-device-id': 'dev-s2-nonready-recovered',
            },
          });
          assert.strictEqual(meNonReadyRes.status, 200);
          const skippedNonReady = await waitUntil(() => stateCheckCount >= 1, 1500, 10);
          assert.strictEqual(skippedNonReady, true);
          await sleep(30);
          assert.strictEqual(nonReadyCommitCount, 0, 'Must NOT call commit while AdapterState is non-READY');
          assert.strictEqual(hasPendingAuthMetadataPersist(), true);

          // Flip AdapterState back to READY and verify scheduled idle retry completes persistence automatically
          simulatedAdapterState = AdapterState.READY;
          const recoveredFromNonReady = await waitUntil(() => !hasPendingAuthMetadataPersist(), 2000, 15);
          assert.strictEqual(
            recoveredFromNonReady,
            true,
            `Idle retry MUST persist auth metadata once AdapterState recovers to READY (stateChecks=${stateCheckCount}, commits=${nonReadyCommitCount}, pending=${hasPendingAuthMetadataPersist()})`
          );
          assert(nonReadyCommitCount >= 1);
          const diskAfterNonReady = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
          assert.strictEqual(
            (diskAfterNonReady.users || []).find((u: any) => u.id === 'u-s2-player-2')?.lastDeviceId,
            'dev-s2-nonready-recovered'
          );
        } finally {
          runtime.getState = origGetState;
          runtime.commit = origCommit;
          process.env.AUTH_METADATA_FLUSH_DEBOUNCE_MS = '40';
        }

        // 10e. Pending auth metadata + clean gracefulShutdown drains without hanging
        const meShutdownRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: {
            Authorization: 'Bearer usr_s2_tok_2',
            'x-device-id': 'dev-s2-shutdown-flush-3',
          },
        });
        assert.strictEqual(meShutdownRes.status, 200);
        await activeServer.gracefulShutdown('SIGTERM', { exitProcess: false });
        activeServer = null;
        assert.strictEqual(hasPendingAuthMetadataPersist(), false, 'gracefulShutdown MUST drain pending auth metadata cleanly');
        const diskAfterShutdown = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
        const diskP2Shutdown = (diskAfterShutdown.users || []).find((u: any) => u.id === 'u-s2-player-2');
        assert.strictEqual(diskP2Shutdown?.lastDeviceId, 'dev-s2-shutdown-flush-3');

        console.log('  -> PASS: Idle debounce, transient retry, 8-retry cap, non-READY recovery, & shutdown drain verified.');
        passed++;
      } catch (err) {
        failed++;
        console.error('  -> FAIL [TEST 10]:', err);
      }
    } finally {
      setPeerForwardListenerForTest(null);
      setPushDispatchListenerForTest(null);
      if (activeServer) {
        await new Promise<void>((resolve) => activeServer.close(() => resolve()));
      }
      await resetProductionPersistenceForTest().catch(() => {});
    }

    console.log(`\n=====================================================================`);
    console.log(`PHASE 1.2 SECTION 2 SUITE RESULTS: ${passed}/${total} PASSED, ${failed} FAILED`);
    console.log(`=====================================================================\n`);
    if (failed > 0) {
      throw new Error(`${failed} of ${total} tests failed in Phase 1.2 Section 2 suite`);
    }
  } finally {
    await resetProductionPersistenceForTest().catch(() => {});
    rmSandbox(rootSandbox);
  }
}

runSection2Tests().catch((err) => {
  console.error('❌ PHASE 1.2 SECTION 2 SUITE FAILED:', err);
  process.exit(1);
});
