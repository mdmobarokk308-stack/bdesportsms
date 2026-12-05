process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_PUSH_DISPATCH = 'true';

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import {
  atomicWriteFileSync,
} from '../src/server/dbPersistence';
import {
  EVIDENCE_STORAGE_DIR,
  ensureEvidenceStorageDir,
} from '../src/server/tournamentEngine';
import {
  initializeProductionPersistence,
  resetProductionPersistenceForTest,
  setDBMemory,
  getDBMemory,
  executeFinancialMutation,
  executeNonFinancialMutation,
  processMatchLifecycleTransitions,
  setPushDispatchListenerForTest,
  setPeerForwardListenerForTest,
  hasPendingAuthMetadataPersist,
  flushPendingAuthMetadata,
  triggerGracefulShutdown,
  startServer,
  getActivePersistenceRuntime,
  balanceMutex,
} from '../server';
import { TOPUP_CATEGORIES } from '../src/data/topupData';

function makeSandbox(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSandbox(dir: string): void {
  if (dir && fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function buildFiftyNotifications(prefix = 'tail') {
  const list = [];
  for (let i = 1; i <= 50; i++) {
    list.push({
      id: `notif-${prefix}-${i}`,
      title: `Existing Notification #${i}`,
      message: `Message #${i}`,
      timestamp: 'earlier',
      read: true,
      category: 'system',
      linkTab: 'play',
    });
  }
  return list;
}

function buildSeedDB() {
  const notifications = buildFiftyNotifications('seed');
  return {
    users: [
      {
        id: 'u-player-1',
        username: 'alpha_ff',
        email: 'alpha_ff@example.com',
        phone: '01711111111',
        passwordHash: 'scrypt:test-placeholder-hash',
        balance: 500,
        diamondBalance: 0,
        createdAt: Date.now() - 100000,
        lastLogin: Date.now() - 5000,
      },
      {
        id: 'u-player-2',
        username: 'beta_ff',
        email: 'beta_ff@example.com',
        phone: '01722222222',
        passwordHash: 'scrypt:test-placeholder-hash',
        balance: 300,
        diamondBalance: 0,
        createdAt: Date.now() - 100000,
        lastLogin: Date.now() - 5000,
      },
    ],
    sessions: [
      {
        token: 'usr_reg_tok_1',
        userId: 'u-player-1',
        username: 'alpha_ff',
        createdAt: Date.now() - 1000,
        expiresAt: Date.now() + 86400000,
      },
    ],
    adminSessions: [
      {
        token: 'adm_reg_owner_tok',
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
      noticeText: 'Regression safety test',
    },
    notice: { enabled: false, title: 'Notice', content: [] },
    matches: [
      {
        id: 'm-cancel-test',
        title: 'Cancel Ordering Match',
        category: 'battle_royale',
        entryType: 'Solo',
        entryFee: 50,
        winPrize: 200,
        totalSlots: 10,
        status: 'upcoming',
        matchLifecycleStatus: 'UPCOMING',
        prizeDistributed: false,
        joinedPlayers: [
          { slot: 1, userId: 'u-player-1', username: 'alpha_ff', ign: 'ALPHA_IGN', uid: '11112222' },
        ],
      },
      {
        id: 'm-refund-test',
        title: 'Already Cancelled Match',
        category: 'battle_royale',
        entryType: 'Solo',
        entryFee: 40,
        winPrize: 150,
        totalSlots: 10,
        status: 'cancelled',
        matchLifecycleStatus: 'CANCELLED',
        prizeDistributed: false,
        cancelledAt: Date.now() - 10000,
        cancelReason: 'Cancelled for refund ordering test',
        joinedPlayers: [
          { slot: 1, userId: 'u-player-2', username: 'beta_ff', ign: 'BETA_IGN', uid: '33334444' },
        ],
      },
      {
        id: 'm-evidence-test',
        title: 'Evidence Rollback Match',
        category: 'clash_squad',
        entryType: 'Solo',
        entryFee: 30,
        winPrize: 100,
        totalSlots: 2,
        status: 'ongoing',
        matchLifecycleStatus: 'RESULT_SUBMISSION',
        actualStartedAt: Date.now() - 20 * 60_000,
        lockedDurationMinutes: 10,
        estimatedEndAt: Date.now() - 60_000,
        evidenceDeadlineMinutes: 60,
        resultSubmissionOpenedAt: Date.now() - 60_000,
        evidenceDeadlineAt: Date.now() + 3_600_000,
        prizeDistributed: false,
        joinedPlayers: [
          { slot: 1, userId: 'u-player-1', username: 'alpha_ff', ign: 'ALPHA_IGN', uid: '11112222' },
        ],
      },
      {
        id: 'm-prize-test',
        title: 'Prize Rollback Match',
        category: 'battle_royale',
        entryType: 'Solo',
        entryFee: 50,
        winPrize: 250,
        totalSlots: 10,
        status: 'completed',
        resultStatus: 'FINALIZED',
        matchLifecycleStatus: 'FINALIZED',
        prizeDistributed: false,
        results: [
          {
            slot: 1,
            rank: 1,
            ign: 'ALPHA_IGN',
            uid: '11112222',
            kills: 5,
            prize: 250,
            userId: 'u-player-1',
            username: 'alpha_ff',
          },
        ],
        prizeDistributionPlan: {
          mode: 'winner_takes_all',
          totalAwardedPoisha: 25000,
          participantAwards: [
            {
              participantSlot: 1,
              participantIndex: 0,
              rank: 1,
              ign: 'ALPHA_IGN',
              uid: '11112222',
              kills: 5,
              shareTaka: 250,
              appUserId: 'u-player-1',
              appUsername: 'alpha_ff',
              isDisqualified: false,
            },
          ],
          accountAwards: [
            {
              appUserId: 'u-player-1',
              appUsername: 'alpha_ff',
              totalPrizeTaka: 250,
              breakdown: 'Rank #1',
              participantCount: 1,
            },
          ],
        },
        joinedPlayers: [
          { slot: 1, userId: 'u-player-1', username: 'alpha_ff', ign: 'ALPHA_IGN', uid: '11112222' },
        ],
      },
      {
        id: 'm-lifecycle-test',
        title: 'Lifecycle Tail Match',
        category: 'clash_squad',
        entryType: 'Solo',
        entryFee: 20,
        winPrize: 80,
        totalSlots: 2,
        status: 'ongoing',
        matchLifecycleStatus: 'STARTED',
        actualStartedAt: Date.now() - 10_000,
        lockedDurationMinutes: 10,
        estimatedEndAt: Date.now() + 600_000,
        durationSourceLabel: 'Test Fixture',
        evidenceDeadlineMinutes: 60,
        prizeDistributed: false,
        joinedPlayers: [
          { slot: 1, userId: 'u-player-1', username: 'alpha_ff', ign: 'ALPHA_IGN', uid: '11112222' },
        ],
      },
    ],
    tournamentSubmissions: [
      {
        id: 'sub-review-1',
        referenceId: 'REF-REV-1',
        matchId: 'm-evidence-test',
        userId: 'u-player-1',
        username: 'alpha_ff',
        userIgn: 'ALPHA_IGN',
        userUid: '11112222',
        status: 'NEEDS_ADMIN_REVIEW',
        submittedAt: Date.now() - 5000,
        files: [],
      },
    ],
    tournamentAuditLogs: [],
    transactions: [
      {
        id: 'tx-seed-dep-1',
        type: 'deposit',
        status: 'approved',
        amount: 550,
        userId: 'u-player-1',
        userName: 'alpha_ff',
        trxId: 'SEEDDEP1',
        date: '2026-11-20 00:00:00',
        description: 'Seed deposit 1',
      },
      {
        id: 'tx-entry-cancel',
        type: 'match_entry',
        status: 'approved',
        amount: 50,
        userId: 'u-player-1',
        userName: 'alpha_ff',
        orderId: 'm-cancel-test',
        date: '2026-11-20 00:01:00',
        description: 'Entry fee m-cancel-test',
      },
      {
        id: 'tx-seed-dep-2',
        type: 'deposit',
        status: 'approved',
        amount: 340,
        userId: 'u-player-2',
        userName: 'beta_ff',
        trxId: 'SEEDDEP2',
        date: '2026-11-20 00:00:00',
        description: 'Seed deposit 2',
      },
      {
        id: 'tx-entry-refund',
        type: 'match_entry',
        status: 'approved',
        amount: 40,
        userId: 'u-player-2',
        userName: 'beta_ff',
        orderId: 'm-refund-test',
        date: '2026-11-20 00:02:00',
        description: 'Entry fee m-refund-test',
      },
    ],
    prizeAwards: [],
    orders: [],
    vouchers: [
      {
        id: 'v-existing-1',
        code: 'EXISTING-CODE-1111',
        productId: 'p-1',
        denomination: '100 Diamond',
        status: 'available',
        addedAt: Date.now() - 50000,
      },
    ],
    banners: [],
    products: [],
    topupProducts: [],
    notifications,
    deletedNotificationIds: [],
    fcmTokens: [],
    pushSubscriptions: [],
    scheduledNotifications: [],
  };
}

// Minimal valid 1x1 PNG buffer (signature 89 50 4E 47 0D 0A 1A 0A)
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function runRegressionTests() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — PHASE 1 REGRESSION SAFETY VERIFICATION SUITE        ');
  console.log('=====================================================================\n');

  const rootSandbox = makeSandbox('bdesports-phase1-reg-');
  const backupSubdir = path.join(rootSandbox, 'bak_dir');
  fs.mkdirSync(backupSubdir, { recursive: true });
  const primaryPath = path.join(rootSandbox, 'db.json');
  const backupPath = path.join(backupSubdir, 'db.backup.json');

  const induceSaveFailure = () => {
    if (fs.existsSync(backupSubdir)) {
      fs.rmSync(backupSubdir, { recursive: true, force: true });
      fs.writeFileSync(backupSubdir, 'blocked-for-failure-test');
    }
  };
  const restoreBackupDir = () => {
    if (fs.existsSync(backupSubdir) && !fs.statSync(backupSubdir).isDirectory()) {
      fs.rmSync(backupSubdir, { force: true });
    }
    fs.mkdirSync(backupSubdir, { recursive: true });
    atomicWriteFileSync(backupPath, fs.readFileSync(primaryPath, 'utf-8'));
  };

  let passed = 0;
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

    const dispatchedPushes: any[] = [];
    setPushDispatchListenerForTest((payload) => {
      dispatchedPushes.push(payload);
    });

    try {
      // ---------------------------------------------------------------------
      // TEST 1: Notification Ordering (/cancel & /refund-players & /review)
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 1] Notification Ordering: Failed Persistence Emits Zero Pushes; Succeeding Emits After Save');
        dispatchedPushes.length = 0;
        induceSaveFailure();

        // 1a. Failing match cancel MUST roll back and emit 0 pushes
        const cancelFailRes = await fetch(`${baseUrl}/api/matches/m-cancel-test/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({ reason: 'Should rollback', refundImmediately: true }),
        });
        assert.strictEqual(cancelFailRes.status, 500, 'Failing saveDBAsync on /cancel must return 500');
        assert.strictEqual(dispatchedPushes.length, 0, 'CRITICAL: Failed /cancel MUST NOT dispatch any push notification');
        const mCancel = getDBMemory().matches.find((m: any) => m.id === 'm-cancel-test');
        assert.strictEqual(mCancel.status, 'upcoming', 'Match status must roll back to upcoming');
        assert.strictEqual(getDBMemory().notifications.length, 50, 'All 50 seeded notifications must remain intact');
        assert.strictEqual(
          getDBMemory().notifications.some((n: any) => n.id === 'notif-seed-50'),
          true,
          'Tail notification #50 must NOT be lost on failed /cancel rollback'
        );

        // 1b. Failing match refund-players MUST roll back and emit 0 pushes
        const refundFailRes = await fetch(`${baseUrl}/api/matches/m-refund-test/refund-players`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({ refundAll: true }),
        });
        assert.strictEqual(refundFailRes.status, 500, 'Failing saveDBAsync on /refund-players must return 500');
        assert.strictEqual(dispatchedPushes.length, 0, 'CRITICAL: Failed /refund-players MUST NOT dispatch any push notification');
        const betaUser = getDBMemory().users.find((u: any) => u.id === 'u-player-2');
        assert.strictEqual(betaUser.balance, 300, 'Player balance must roll back on failed refund');
        assert.strictEqual(
          getDBMemory().notifications.some((n: any) => n.id === 'notif-seed-50'),
          true,
          'Tail notification #50 must NOT be lost on failed /refund-players rollback'
        );

        // 1c. Failing evidence review MUST roll back & emit 0 pushes
        const revFailRes = await fetch(`${baseUrl}/api/matches/m-evidence-test/evidence/sub-review-1/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({ decision: 'DISQUALIFY_AFTER_MANUAL_REVIEW', notes: 'Cheating test' }),
        });
        assert.strictEqual(revFailRes.status, 500, 'Failing review must return 500');
        assert.strictEqual(dispatchedPushes.length, 0, 'Failed review MUST NOT dispatch push');
        const subAfterRevFail = (getDBMemory().tournamentSubmissions || []).find((s: any) => s.id === 'sub-review-1');
        assert.strictEqual(subAfterRevFail.status, 'NEEDS_ADMIN_REVIEW', 'Submission status must roll back');
        const evMatch = getDBMemory().matches.find((m: any) => m.id === 'm-evidence-test');
        assert.strictEqual((evMatch.disqualifiedPlayers || []).length, 0, 'disqualifiedPlayers must roll back');
        assert.strictEqual(
          getDBMemory().notifications.some((n: any) => n.id === 'notif-seed-50'),
          true,
          'Tail notification #50 must NOT be lost on failed /review rollback'
        );

        // 1d. Now restore disk and confirm successful /cancel DOES dispatch pushes after save
        restoreBackupDir();
        const cancelOkRes = await fetch(`${baseUrl}/api/matches/m-cancel-test/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({ reason: 'Legitimate cancel', refundImmediately: true }),
        });
        assert.strictEqual(cancelOkRes.status, 200);
        await new Promise((r) => setTimeout(r, 30));
        assert(dispatchedPushes.length >= 1, 'Successful /cancel MUST dispatch refund/cancel push notification after save');
        assert.strictEqual(getDBMemory().matches.find((m: any) => m.id === 'm-cancel-test').status, 'cancelled');

        console.log('  -> PASS: Notification ordering verified for /cancel, /refund-players, and /review.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 2: Complete Rollback (>50 Notifs Tail, Distribute-Prizes, Vouchers, Evidence Cleanup)
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 2] Complete Rollback: >50 Notifications Tail, Distribute-Prizes, Vouchers, & Evidence Cleanup');
        // Ensure 50 notifications exist with known tail id
        getDBMemory().notifications = buildFiftyNotifications('rb50');
        atomicWriteFileSync(primaryPath, JSON.stringify(getDBMemory(), null, 2));
        atomicWriteFileSync(backupPath, JSON.stringify(getDBMemory(), null, 2));

        // Seed a pre-existing sentinel file inside EVIDENCE_STORAGE_DIR to prove cleanup NEVER deletes pre-existing files
        ensureEvidenceStorageDir();
        const sentinelFilePath = path.join(EVIDENCE_STORAGE_DIR, `sentinel-existing-${Date.now()}.png`);
        fs.writeFileSync(sentinelFilePath, Buffer.from(VALID_PNG_BASE64, 'base64'));
        const preExistingEvidenceFiles = new Set(fs.readdirSync(EVIDENCE_STORAGE_DIR));

        try {
          induceSaveFailure();
          dispatchedPushes.length = 0;

          // 2a. processMatchLifecycleTransitions >50 notifications tail restoration
          const lcMatch = getDBMemory().matches.find((m: any) => m.id === 'm-lifecycle-test');
          if (lcMatch) {
            lcMatch.actualStartedAt = Date.now() - 20 * 60_000;
            lcMatch.estimatedEndAt = Date.now() - 5000;
          }
          let lcErr = false;
          try {
            await processMatchLifecycleTransitions(Date.now());
          } catch {
            lcErr = true;
          }
          assert.strictEqual(lcErr, true, 'Lifecycle transition should propagate persistence failure');
          assert.strictEqual(getDBMemory().notifications.length, 50);
          assert.strictEqual(
            getDBMemory().notifications.some((n: any) => n.id === 'notif-rb50-50'),
            true,
            'Evicted tail notification notif-rb50-50 MUST be restored on lifecycle rollback'
          );

          // 2b. POST /api/notifications >50 notifications tail restoration
          const notifPostFail = await fetch(`${baseUrl}/api/notifications`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({
              notification: { id: 'notif-should-rb', title: 'Should RB', message: 'Should RB' },
            }),
          });
          assert.strictEqual(notifPostFail.status, 500);
          assert.strictEqual(
            getDBMemory().notifications.some((n: any) => n.id === 'notif-rb50-50'),
            true,
            'Evicted tail notification notif-rb50-50 MUST be restored on POST /api/notifications rollback'
          );
          assert.strictEqual(
            getDBMemory().notifications.some((n: any) => n.id === 'notif-should-rb'),
            false
          );

          // 2c. POST /api/matches/:id/distribute-prizes rolls back notifications + tournamentAuditLogs too
          const auditCountBeforePrize = (getDBMemory().tournamentAuditLogs || []).length;
          const prizeFailRes = await fetch(`${baseUrl}/api/matches/m-prize-test/distribute-prizes`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({}),
          });
          assert.strictEqual(prizeFailRes.status, 500);
          assert.strictEqual(
            getDBMemory().notifications.some((n: any) => n.id === 'notif-rb50-50'),
            true,
            'distribute-prizes rollback MUST restore evicted tail notification'
          );
          assert.strictEqual(
            getDBMemory().notifications.some((n: any) => n.id === 'NOTIF-PRIZE-m-prize-test-u-player-1'),
            false,
            'distribute-prizes rollback MUST remove uncommitted prize notification'
          );
          assert.strictEqual(
            (getDBMemory().tournamentAuditLogs || []).length,
            auditCountBeforePrize,
            'distribute-prizes rollback MUST restore tournamentAuditLogs'
          );

          // 2d. POST /api/vouchers single-voucher & bulk rollback despite normalizeVouchersVault()
          const voucherFailNew = await fetch(`${baseUrl}/api/vouchers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({
              voucher: { id: 'v-new-fail', code: 'FAIL-NEW-9999', productId: 'p-1', status: 'available' },
            }),
          });
          assert.strictEqual(voucherFailNew.status, 500);
          assert.strictEqual((getDBMemory().vouchers || []).length, 1, 'Failed single-voucher add MUST roll back');
          assert.strictEqual(
            getDBMemory().vouchers[0].id,
            'v-existing-1',
            'Existing voucher must remain untouched'
          );

          const voucherFailUpdate = await fetch(`${baseUrl}/api/vouchers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({
              voucher: { id: 'v-existing-1', code: 'MUTATED-CODE-0000', productId: 'p-1', status: 'used' },
            }),
          });
          assert.strictEqual(voucherFailUpdate.status, 500);
          assert.strictEqual(getDBMemory().vouchers[0].code, 'EXISTING-CODE-1111', 'Single-voucher edit MUST roll back despite normalizeVouchersVault');
          assert.strictEqual(getDBMemory().vouchers[0].status, 'available');

          // 2e. POST /api/matches/:id/evidence rolls back RAM, tail notif, AND unlinks new evidence file without touching pre-existing sentinel file
          const evFailRes = await fetch(`${baseUrl}/api/matches/m-evidence-test/evidence`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_reg_tok_1' },
            body: JSON.stringify({
              files: [
                {
                  fileName: 'proof.png',
                  mimeType: 'image/png',
                  base64Data: VALID_PNG_BASE64,
                },
              ],
              userIgn: 'ALPHA_IGN',
              userUid: '11112222',
            }),
          });
          assert.strictEqual(evFailRes.status, 500, 'Evidence persistence failure must return 500');
          assert.strictEqual(dispatchedPushes.length, 0, 'Failed evidence upload MUST NOT dispatch admin push');
          assert.strictEqual(
            getDBMemory().notifications.some((n: any) => n.id === 'notif-rb50-50'),
            true,
            'Evidence rollback MUST preserve 50th tail notification'
          );
          const afterEvidenceFiles = new Set(fs.readdirSync(EVIDENCE_STORAGE_DIR));
          assert.strictEqual(
            fs.existsSync(sentinelFilePath),
            true,
            'Evidence cleanup MUST NOT delete pre-existing files'
          );
          assert.strictEqual(
            afterEvidenceFiles.size,
            preExistingEvidenceFiles.size,
            'Newly written evidence file MUST be unlinked when saveDBAsync fails'
          );
        } finally {
          if (fs.existsSync(sentinelFilePath)) {
            fs.unlinkSync(sentinelFilePath);
          }
          restoreBackupDir();
        }

        console.log('  -> PASS: Complete rollback verified across notifications (>50 tail), distribute-prizes, vouchers, and evidence cleanup.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 3: Concurrency Safety (Financial commit + Non-Financial rollback)
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 3] Concurrency Safety: Financial Commit Preserved When Concurrent Non-Financial Mutation Rolls Back');
        const prevBalance = getDBMemory().users.find((u: any) => u.id === 'u-player-1')!.balance;

        // Run a legitimate financial deposit concurrently alongside a failing non-financial mutation on the same mutex
        const finPromise = executeFinancialMutation('u-player-1', () => {
          getDBMemory().transactions.unshift({
            id: `tx-conc-fin-${Date.now()}`,
            type: 'deposit',
            status: 'approved',
            amount: 125,
            userId: 'u-player-1',
            userName: 'alpha_ff',
            trxId: 'CONCFIN125',
            date: '2026-11-20 01:00:00',
            description: 'Concurrent financial deposit',
          });
        });

        const nfPromise = executeNonFinancialMutation(
          ['users', 'settings'],
          () => {
            const u = getDBMemory().users.find((usr: any) => usr.id === 'u-player-1');
            if (u) u.email = 'should-not-stick@example.com';
            throw Object.assign(new Error('Induced validation abort after mutation'), { status: 400 });
          },
          undefined
        ).catch((err) => err);

        const [, nfResult] = await Promise.all([finPromise, nfPromise]);
        assert(nfResult instanceof Error, 'Failing non-financial mutation must reject');

        // Financial deposit (+125) must remain committed & email must remain intact
        const finalUser = getDBMemory().users.find((u: any) => u.id === 'u-player-1')!;
        assert.strictEqual(finalUser.balance, prevBalance + 125, 'Concurrent financial balance update must NOT be clobbered');
        assert.strictEqual(finalUser.email, 'alpha_ff@example.com', 'Rolled back non-financial field must revert cleanly');

        console.log('  -> PASS: Concurrent financial commit and non-financial rollback did not interfere.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 4: /review, /dispute, /finalize-results Rollback & Serialization
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 4] Tournament /review, /dispute, /finalize-results Rollback & Lock Serialization');
        dispatchedPushes.length = 0;

        // 4a. Failing /dispute rolls back completely and emits 0 pushes
        induceSaveFailure();
        const disputeFailRes = await fetch(`${baseUrl}/api/matches/m-evidence-test/evidence/sub-review-1/dispute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_reg_tok_1' },
          body: JSON.stringify({ reason: 'Should roll back dispute' }),
        });
        assert.strictEqual(disputeFailRes.status, 500);
        assert.strictEqual(dispatchedPushes.length, 0, 'Failed /dispute MUST emit 0 pushes');
        const subAfterDisputeFail = getDBMemory().tournamentSubmissions.find((s: any) => s.id === 'sub-review-1');
        assert.strictEqual(subAfterDisputeFail.status, 'NEEDS_ADMIN_REVIEW');
        assert.strictEqual(subAfterDisputeFail.dispute, undefined);

        // 4b. Approve submission legitimately, then verify failing /finalize-results rolls back cleanly
        restoreBackupDir();
        const approveRes = await fetch(`${baseUrl}/api/matches/m-evidence-test/evidence/sub-review-1/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({ decision: 'APPROVE', notes: 'Clean win', overrideRank: 1, overrideKills: 5 }),
        });
        assert.strictEqual(approveRes.status, 200);
        assert.strictEqual(
          getDBMemory().tournamentSubmissions.find((s: any) => s.id === 'sub-review-1').status,
          'ADMIN_APPROVED'
        );

        const auditCountBeforeFinFail = getDBMemory().tournamentAuditLogs.length;
        induceSaveFailure();
        const finalizeFailRes = await fetch(`${baseUrl}/api/matches/m-evidence-test/finalize-results`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({}),
        });
        assert.strictEqual(finalizeFailRes.status, 500);
        const evMatchAfterFinFail = getDBMemory().matches.find((m: any) => m.id === 'm-evidence-test');
        assert.notStrictEqual(evMatchAfterFinFail.resultStatus, 'FINALIZED', 'Failed /finalize-results must roll back resultStatus');
        assert.notStrictEqual(evMatchAfterFinFail.status, 'completed', 'Failed /finalize-results must roll back match.status');
        assert.strictEqual(evMatchAfterFinFail.prizeDistributionPlan, undefined);
        assert.strictEqual(
          getDBMemory().tournamentSubmissions.find((s: any) => s.id === 'sub-review-1').status,
          'ADMIN_APPROVED',
          'Failed /finalize-results must restore ADMIN_APPROVED submission status'
        );
        assert.strictEqual(getDBMemory().tournamentAuditLogs.length, auditCountBeforeFinFail);

        // 4c. Restore disk and finalize legitimately
        restoreBackupDir();
        const finalizeOkRes = await fetch(`${baseUrl}/api/matches/m-evidence-test/finalize-results`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({}),
        });
        assert.strictEqual(finalizeOkRes.status, 200);
        assert.strictEqual(getDBMemory().matches.find((m: any) => m.id === 'm-evidence-test').resultStatus, 'FINALIZED');

        console.log('  -> PASS: /dispute & /finalize-results rollbacks and serialization verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 5: Cross-Lock Voucher/Financial Concurrency & Unlocked Route Rollbacks
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 5] Cross-Lock Concurrency & Banner / Auth / Admin-PIN / Auto-Topup Rollbacks');

        // 5a. Concurrent POST /api/vouchers commit + failing executeFinancialMutation must preserve committed voucher
        const voucherCommitPromise = fetch(`${baseUrl}/api/vouchers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({
            voucher: { id: 'v-conc-keep', code: 'KEEP-CONC-2026', productId: 'p-1', status: 'available' },
          }),
        });
        const failingFinPromise = executeFinancialMutation('u-player-1', () => {
          getDBMemory().vouchers.push({ id: 'v-fin-abort', code: 'ABORT', productId: 'p-1', status: 'available' });
          throw Object.assign(new Error('Simulated financial validation failure'), { status: 400 });
        }).catch((e) => e);

        const [vRes, finErr] = await Promise.all([voucherCommitPromise, failingFinPromise]);
        assert.strictEqual(vRes.status, 200);
        assert(finErr instanceof Error);
        assert.strictEqual(
          getDBMemory().vouchers.some((v: any) => v.id === 'v-conc-keep'),
          true,
          'Committed voucher MUST NOT be overwritten by concurrent financial rollback'
        );

        // Seed a pending UniPin voucher order + matching vault voucher + 50 notifications for auto-topup rollback check
        getDBMemory().notifications = buildFiftyNotifications('bot50');
        getDBMemory().vouchers.unshift({
          id: 'v-bot-rb',
          code: 'BDMB-BOT-RB-01',
          pin: '1111-2222-3333-4444',
          packageCategory: 'UniPin Voucher (80 UC)',
          isUsed: false,
          addedDate: '2026-11-20 02:00:00',
        });
        getDBMemory().transactions.unshift({
          id: 'tx-bot-rb',
          orderId: 'ORD-BOT-RB-1',
          type: 'topup_purchase',
          categoryId: 'unipin_voucher',
          fulfillmentType: 'VOUCHER_CODE',
          packageId: 'unipin_80uc',
          packageName: '80 UC UniPin Voucher',
          status: 'pending',
          amount: 165,
          userId: 'u-player-1',
          userName: 'alpha_ff',
          date: '2026-11-20 02:00:00',
          description: 'Pending UniPin voucher order for bot rollback test',
        });
        atomicWriteFileSync(primaryPath, JSON.stringify(getDBMemory(), null, 2));
        atomicWriteFileSync(backupPath, JSON.stringify(getDBMemory(), null, 2));

        // 5b. Failing auto-topup, banners, forgot-password, reset-password, verify-pin, session-sync rollbacks
        try {
          induceSaveFailure();

          // Auto-topup rollback + 50th tail notification preservation
          const botFailRes = await fetch(`${baseUrl}/api/bot/auto-topup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ orderId: 'ORD-BOT-RB-1', playerUid: 'u-player-1', packageCategory: '80 UC UniPin Voucher' }),
          });
          assert.strictEqual(botFailRes.status, 500);
          assert.strictEqual(getDBMemory().transactions.find((t: any) => t.id === 'tx-bot-rb').status, 'pending');
          assert.strictEqual(getDBMemory().notifications.some((n: any) => n.id === 'notif-bot50-50'), true);
          assert.strictEqual(getDBMemory().vouchers.some((v: any) => v.usedForOrderId === 'ORD-BOT-RB-1'), false);

          // Banner POST/PUT/DELETE rollbacks
          getDBMemory().banners = [{ id: 'ban-1', title: 'Initial Banner', image: '/a.png', active: true, order: 1 }];
          const banPostFail = await fetch(`${baseUrl}/api/banners`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ banner: { id: 'ban-fail', title: 'Fail Banner', image: '/b.png', active: true, order: 2 } }),
          });
          assert.strictEqual(banPostFail.status, 500);
          assert.strictEqual(getDBMemory().banners.length, 1);
          assert.strictEqual(getDBMemory().banners[0].id, 'ban-1');

          const banPutFail = await fetch(`${baseUrl}/api/banners/ban-1`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ title: 'Mutated Title' }),
          });
          assert.strictEqual(banPutFail.status, 500);
          assert.strictEqual(getDBMemory().banners[0].title, 'Initial Banner');

          const banDelFail = await fetch(`${baseUrl}/api/banners/ban-1`, {
            method: 'DELETE',
            headers: { Authorization: 'Bearer adm_reg_owner_tok' },
          });
          assert.strictEqual(banDelFail.status, 500);
          assert.strictEqual(getDBMemory().banners.length, 1);

          // forgot-password persistence rollback
          const forgotFail = await fetch(`${baseUrl}/api/auth/forgot-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier: 'alpha_ff' }),
          });
          assert.strictEqual(forgotFail.status, 500);
          const alphaAfterForgotFail: any = getDBMemory().users.find((u: any) => u.id === 'u-player-1');
          assert.strictEqual(alphaAfterForgotFail.resetCodeHash, undefined, 'Failed forgot-password must roll back resetCodeHash');

          // admin verify-pin persistence rollback
          const adminSessCountBefore = getDBMemory().adminSessions.length;
          const pinFail = await fetch(`${baseUrl}/api/admin/verify-pin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: '7788' }),
          });
          assert.strictEqual(pinFail.status, 500);
          assert.strictEqual(getDBMemory().adminSessions.length, adminSessCountBefore, 'Failed verify-pin must roll back new admin session');

          // internal session-sync persistence rollback
          const syncFail = await fetch(`${baseUrl}/api/internal/session-sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ token: 'adm_sync_fail_tok', role: 'owner', createdAt: Date.now(), expiresAt: Date.now() + 60000 }),
          });
          assert.strictEqual(syncFail.status, 500);
          assert.strictEqual(getDBMemory().adminSessions.some((s: any) => s.token === 'adm_sync_fail_tok'), false);
        } finally {
          restoreBackupDir();
        }

        console.log('  -> PASS: Cross-lock voucher/financial concurrency & route rollbacks verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 6: Authoritative Top-Up Catalog Parity & Orders (LevelUp/Lite/2X/Combo)
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 6] Authoritative Top-Up Catalog Parity with src/data/topupData.ts');
        const pkgRes = await fetch(`${baseUrl}/api/topup/packages`);
        assert.strictEqual(pkgRes.status, 200);
        const pkgJson: any = await pkgRes.json();
        const serverPackages: any[] = Array.isArray(pkgJson) ? pkgJson : pkgJson.packages;

        const requiredIds = ['bd_levelup', 'bd_weekly_lite', 'bd_2x_weekly', 'bd_2x_monthly', 'combo_w1_m1'];
        const uiOptionsById = new Map<string, { categoryId: string; name: string; price: number }>();
        for (const cat of TOPUP_CATEGORIES) {
          for (const opt of cat.rechargeOptions) {
            uiOptionsById.set(opt.id, { categoryId: cat.id, name: opt.name, price: opt.price });
          }
        }

        for (const pkgId of requiredIds) {
          const uiPkg = uiOptionsById.get(pkgId);
          const srvPkg = serverPackages.find((p) => p.id === pkgId);
          assert(uiPkg, `UI package ${pkgId} missing in TOPUP_CATEGORIES`);
          assert(srvPkg, `Server package ${pkgId} missing in /api/topup/packages`);
          assert.strictEqual(srvPkg.categoryId, uiPkg.categoryId, `Category mismatch for ${pkgId}`);
          assert.strictEqual(srvPkg.name, uiPkg.name, `Name mismatch for ${pkgId}`);
          assert.strictEqual(srvPkg.price, uiPkg.price, `Price mismatch for ${pkgId}`);
        }

        // Seed diamond wallet balance for u-player-1 & place combo_w1_m1 wallet order
        await executeFinancialMutation('u-player-1', () => {
          getDBMemory().transactions.unshift({
            id: 'tx-diamond-dep-test',
            type: 'deposit',
            walletModule: 'diamond',
            status: 'approved',
            amount: 1500,
            userId: 'u-player-1',
            userName: 'alpha_ff',
            trxId: 'DIAMOND1500',
            date: '2026-11-20 02:10:00',
            description: 'Diamond wallet test deposit',
          });
        });

        const comboOrderRes = await fetch(`${baseUrl}/api/topup/order`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_reg_tok_1' },
          body: JSON.stringify({
            packageId: 'combo_w1_m1',
            playerUid: '1122334455',
            paymentMethod: 'wallet',
            idempotencyKey: 'idem-combo-test-1',
          }),
        });
        assert.strictEqual(comboOrderRes.status, 200, 'combo_w1_m1 wallet order must succeed');
        const comboOrderJson: any = await comboOrderRes.json();
        assert.strictEqual(comboOrderJson.transaction.amount, 940);
        assert.strictEqual(comboOrderJson.transaction.packageId, 'combo_w1_m1');

        // Verify bd_levelup direct MFS send-money order via /api/topup/order
        const levelupTxnRes = await fetch(`${baseUrl}/api/topup/order`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_reg_tok_1' },
          body: JSON.stringify({
            packageId: 'bd_levelup',
            playerUid: '1122334455',
            paymentMethod: 'bkash',
            senderNumber: '01793847261',
            trxId: '9K8M7P6Q5R',
            idempotencyKey: 'idem-levelup-mfs-1',
          }),
        });
        assert.strictEqual(levelupTxnRes.status, 200, 'bd_levelup MFS order via /api/topup/order must succeed');
        const levelupTxnJson: any = await levelupTxnRes.json();
        assert.strictEqual(levelupTxnJson.transaction.amount, 165);
        assert.strictEqual(levelupTxnJson.transaction.packageId, 'bd_levelup');

        console.log('  -> PASS: All 5 UI top-up packages synced and orderable on backend with exact prices.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 7: Rules Snapshot Read-Only GET & Selective Refresh on PUT /api/matches/:id
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 7] Match Rules Snapshot: Read-only GET, Auto-Refresh Unfrozen, & Custom/Frozen Preservation');
        const snapMatchId = 'm-snap-hygiene-1';
        const frozenMatchId = 'm-snap-frozen-1';
        await executeNonFinancialMutation(['matches'], () => {
          getDBMemory().matches.unshift(
            {
              id: snapMatchId,
              title: 'Snapshot Hygiene Upcoming',
              category: 'br_match',
              entryType: 'Solo',
              winPrize: 500,
              perKill: 10,
              entryFee: 20,
              totalSlots: 48,
              joined: 0,
              joinedPlayers: [],
              status: 'upcoming',
              scheduleTime: new Date(Date.now() + 3600_000).toISOString(),
            } as any,
            {
              id: frozenMatchId,
              title: 'Snapshot Hygiene Frozen Ongoing',
              category: 'br_match',
              entryType: 'Solo',
              winPrize: 600,
              perKill: 10,
              entryFee: 20,
              totalSlots: 48,
              joined: 0,
              joinedPlayers: [],
              status: 'ongoing',
              scheduleTime: new Date(Date.now() - 600_000).toISOString(),
              rulesSnapshot: {
                version: 1,
                mode: 'BR',
                format: 'Solo',
                prizePositions: [{ position: 1, label: '1st Place', prize: 600 }],
                totalPrizeBudget: 600,
                requireScreenshot: true,
                requireVideoForLowLevel: true,
                minLevelRequired: 55,
                frozen: true,
                frozenAt: Date.now() - 600_000,
              },
            } as any
          );
        }, undefined, { mutex: balanceMutex });

        // 7a. GET /api/matches/:id/rules-snapshot must be strictly read-only
        const snapGetRes = await fetch(`${baseUrl}/api/matches/${snapMatchId}/rules-snapshot`);
        assert.strictEqual(snapGetRes.status, 200);
        const snapGetJson: any = await snapGetRes.json();
        assert.strictEqual(snapGetJson.snapshot.prizePositions[0].prize, 500);
        const snapMatchInMem = getDBMemory().matches.find((m: any) => m.id === snapMatchId);
        assert.strictEqual(
          snapMatchInMem.rulesSnapshot,
          undefined,
          'GET /api/matches/:id/rules-snapshot MUST NOT assign generated snapshot to dbMemory'
        );

        // 7b. Unfrozen auto-generated snapshot refreshes when winPrize/perKill/category/entryType change via PUT
        await executeNonFinancialMutation(['matches'], () => {
          const m = getDBMemory().matches.find((item: any) => item.id === snapMatchId);
          m.rulesSnapshot = {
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
          };
        }, undefined, { mutex: balanceMutex });

        const putAutoRefresh = await fetch(`${baseUrl}/api/matches/${snapMatchId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({
            ...getDBMemory().matches.find((item: any) => item.id === snapMatchId),
            winPrize: 1200,
            perKill: 25,
          }),
        });
        assert.strictEqual(putAutoRefresh.status, 200);
        const refreshedSnap = getDBMemory().matches.find((m: any) => m.id === snapMatchId).rulesSnapshot;
        assert.strictEqual(refreshedSnap.prizePositions[0].prize, 1200, 'Unfrozen auto snapshot must refresh 1st prize on PUT');
        assert.strictEqual(refreshedSnap.brScoring.perKillPoints, 25, 'Unfrozen auto snapshot must refresh perKill on PUT');
        assert.strictEqual(refreshedSnap.frozen, false);

        // 7c. Custom rules via PUT /api/matches/:id/rules-snapshot must NEVER be overwritten by PUT /api/matches/:id
        const customPutRes = await fetch(`${baseUrl}/api/matches/${snapMatchId}/rules-snapshot`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({
            snapshot: {
              ...refreshedSnap,
              prizePositions: [{ position: 1, label: 'Custom Booyah', prize: 7777 }],
              totalPrizeBudget: 7777,
            },
          }),
        });
        assert.strictEqual(customPutRes.status, 200);
        const putAfterCustom = await fetch(`${baseUrl}/api/matches/${snapMatchId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({
            ...getDBMemory().matches.find((item: any) => item.id === snapMatchId),
            winPrize: 2500,
          }),
        });
        assert.strictEqual(putAfterCustom.status, 200);
        const preservedCustomSnap = getDBMemory().matches.find((m: any) => m.id === snapMatchId).rulesSnapshot;
        assert.strictEqual(
          preservedCustomSnap.prizePositions[0].prize,
          7777,
          'Custom rules snapshot MUST NOT be overwritten when match winPrize changes'
        );

        // 7d. Frozen snapshot for ongoing/completed matches must NEVER be altered via PUT /api/matches/:id
        const putFrozen = await fetch(`${baseUrl}/api/matches/${frozenMatchId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
          body: JSON.stringify({ winPrize: 3333 }),
        });
        assert.strictEqual(putFrozen.status, 200);
        const frozenSnapAfter = getDBMemory().matches.find((m: any) => m.id === frozenMatchId).rulesSnapshot;
        assert.strictEqual(frozenSnapAfter.prizePositions[0].prize, 600, 'Frozen ongoing snapshot MUST NOT be altered');
        assert.strictEqual(frozenSnapAfter.frozen, true);

        console.log('  -> PASS: Rules snapshot GET read-only, unfrozen auto-refresh, and custom/frozen protection verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 8: GET /api/admin/users Pure Read-Only Balance Calculation
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 8] Admin Users Read-Only: GET /api/admin/users calculates balances without mutating dbMemory.users');
        const p2 = getDBMemory().users.find((u: any) => u.id === 'u-player-2');
        const origBal = p2.balance;
        const origDiam = p2.diamondBalance;
        p2.balance = 99999;
        p2.diamondBalance = 88888;

        try {
          const usersRes = await fetch(`${baseUrl}/api/admin/users`, {
            headers: { Authorization: 'Bearer adm_reg_owner_tok' },
          });
          assert.strictEqual(usersRes.status, 200);
          const usersList: any[] = await usersRes.json();
          const respP2 = usersList.find((u) => u.id === 'u-player-2');
          assert(respP2, 'u-player-2 must appear in /api/admin/users');
          assert.strictEqual(respP2.balance, 300, 'Returned balance must reflect authoritative ledger calculation');
          assert.strictEqual(respP2.diamondBalance, 0, 'Returned diamondBalance must reflect authoritative ledger calculation');
          assert.strictEqual(p2.balance, 99999, 'GET /api/admin/users MUST NOT mutate user.balance cache in dbMemory');
          assert.strictEqual(p2.diamondBalance, 88888, 'GET /api/admin/users MUST NOT mutate user.diamondBalance cache in dbMemory');
        } finally {
          p2.balance = origBal;
          p2.diamondBalance = origDiam;
        }

        console.log('  -> PASS: GET /api/admin/users returned pure ledger balances without RAM side-effect.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 9: GET /api/vouchers Strictly Read-Only Normalization
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 9] Vouchers Read-Only: GET /api/vouchers normalizes response without mutating dbMemory.vouchers');
        const legacyVoucher: any = { id: 'v-legacy-ro-1', code: 'LEG-RO-9999', isUsed: false };
        getDBMemory().vouchers.push(legacyVoucher);
        const origRef = getDBMemory().vouchers;

        try {
          const vRes = await fetch(`${baseUrl}/api/vouchers`, {
            headers: { Authorization: 'Bearer adm_reg_owner_tok' },
          });
          assert.strictEqual(vRes.status, 200);
          const vList: any[] = await vRes.json();
          const normalizedItem = vList.find((v) => v.id === 'v-legacy-ro-1');
          assert(normalizedItem && typeof normalizedItem.addedDate === 'string', 'Response item must be normalized');
          assert.strictEqual(getDBMemory().vouchers, origRef, 'GET /api/vouchers MUST NOT reassign dbMemory.vouchers');
          assert.strictEqual(legacyVoucher.addedDate, undefined, 'GET /api/vouchers MUST NOT mutate raw voucher entry');
        } finally {
          getDBMemory().vouchers = getDBMemory().vouchers.filter((v: any) => v.id !== 'v-legacy-ro-1');
        }

        console.log('  -> PASS: GET /api/vouchers returned normalized data without mutating dbMemory.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 10: Top-Up Packages Local-Clone Validation, Empty [] Rollback & Uncommitted Price Barrier
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 10] Top-Up Packages: Empty [] preservation & uncommitted price protection during concurrent order');
        const savedPkgsSnapshot = JSON.parse(JSON.stringify(getDBMemory().topupPackages || []));

        try {
          // 10a. When dbMemory.topupPackages is empty [], validation errors (404/400) & failed saveDBAsync preserve []
          getDBMemory().topupPackages = [];
          const notFoundRes = await fetch(`${baseUrl}/api/topup/packages/pkg_missing_404`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ price: 200 }),
          });
          assert.strictEqual(notFoundRes.status, 404);
          assert.deepStrictEqual(getDBMemory().topupPackages, [], '404 validation failure must keep dbMemory.topupPackages as []');

          const badPriceRes = await fetch(`${baseUrl}/api/topup/packages/bd_levelup`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ price: -50 }),
          });
          assert.strictEqual(badPriceRes.status, 400);
          assert.deepStrictEqual(getDBMemory().topupPackages, [], '400 validation failure must keep dbMemory.topupPackages as []');

          induceSaveFailure();
          try {
            const failSaveRes = await fetch(`${baseUrl}/api/topup/packages/bd_levelup`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
              body: JSON.stringify({ price: 250 }),
            });
            assert.strictEqual(failSaveRes.status, 500);
            assert.deepStrictEqual(
              getDBMemory().topupPackages,
              [],
              'Persistence rollback MUST preserve originally empty dbMemory.topupPackages []'
            );
          } finally {
            restoreBackupDir();
          }

          // 10b. Concurrent GET /api/topup/packages & POST /api/topup/order must wait behind packageMutationLock
          //      and NEVER observe an uncommitted price update (৳999) when PUT fails saveDBAsync and rolls back to ৳165.
          getDBMemory().topupPackages = JSON.parse(JSON.stringify(savedPkgsSnapshot));
          const runtime = getActivePersistenceRuntime() as any;
          assert(runtime && typeof runtime.commit === 'function', 'Active PersistenceRuntime must exist');

          const origCommit = runtime.commit.bind(runtime);
          let enteredCommit!: () => void;
          const enteredCommitPromise = new Promise<void>((resolve) => {
            enteredCommit = resolve;
          });
          let releaseCommitToFail!: () => void;
          const releaseCommitGate = new Promise<void>((resolve) => {
            releaseCommitToFail = resolve;
          });
          let interceptOnce = true;
          runtime.commit = async (...args: any[]) => {
            if (interceptOnce) {
              interceptOnce = false;
              enteredCommit();
              await releaseCommitGate;
              throw new Error('SIMULATED_PKG_SAVE_FAILURE');
            }
            return origCommit(...args);
          };

          try {
            const putPromise = fetch(`${baseUrl}/api/topup/packages/bd_levelup`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
              body: JSON.stringify({ price: 999 }),
            });

            // Wait until PUT is mid-saveDBAsync with uncommitted price 999 in dbMemory
            await enteredCommitPromise;

            // Fire concurrent catalog read and wallet order while PUT holds packageMutationLock
            const concurrentCatalogPromise = fetch(`${baseUrl}/api/topup/packages`);
            const concurrentOrderPromise = fetch(`${baseUrl}/api/topup/order`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_reg_tok_1' },
              body: JSON.stringify({
                packageId: 'bd_levelup',
                playerUid: '5566778899',
                paymentMethod: 'wallet',
                idempotencyKey: 'idem-pkg-concurrency-barrier-1',
              }),
            });

            // Let PUT's saveDBAsync fail and roll back
            await new Promise((r) => setTimeout(r, 40));
            releaseCommitToFail();

            const [putRes, catRes, ordRes] = await Promise.all([
              putPromise,
              concurrentCatalogPromise,
              concurrentOrderPromise,
            ]);
            assert.strictEqual(putRes.status, 500, 'Intercepted package PUT must return 500');
            assert.strictEqual(catRes.status, 200);
            const catJson: any = await catRes.json();
            const catLevelup = catJson.packages.find((p: any) => p.id === 'bd_levelup');
            assert.strictEqual(catLevelup.price, 165, 'GET /api/topup/packages MUST NOT observe uncommitted 999 price');

            assert.strictEqual(ordRes.status, 200);
            const ordJson: any = await ordRes.json();
            assert.strictEqual(
              ordJson.transaction.amount,
              165,
              'POST /api/topup/order MUST wait for package commit/rollback and charge committed 165, NEVER uncommitted 999'
            );
          } finally {
            runtime.commit = origCommit;
          }
        } finally {
          getDBMemory().topupPackages = savedPkgsSnapshot;
        }

        console.log('  -> PASS: Top-up package empty [] rollback and uncommitted price barrier verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 11: userAuth Lock Coordination, Expiry Throttling, & Deadlock Safety
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 11] userAuth: balanceMutex coordination, lastDeviceId rollback safety, throttling, & zero deadlock');
        const user1 = getDBMemory().users.find((u: any) => u.id === 'u-player-1');
        const sess1 = getDBMemory().sessions.find((s: any) => s.token === 'usr_reg_tok_1');
        assert(user1 && sess1);

        // 11a. Initial device update sets lastDeviceId cleanly and downstream userAuth+balanceMutex route works without deadlock
        const profRes = await fetch(`${baseUrl}/api/auth/profile`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer usr_reg_tok_1',
            'x-device-id': 'dev-auth-lock-1',
          },
          body: JSON.stringify({ freeFireIgn: 'LOCK_SAFE_IGN' }),
        });
        assert.strictEqual(profRes.status, 200, 'userAuth must release balanceMutex before calling next() (zero deadlock on /api/auth/profile)');
        assert.strictEqual(user1.lastDeviceId, 'dev-auth-lock-1');
        assert.strictEqual(user1.freeFireIgn, 'LOCK_SAFE_IGN');

        // 11b. Throttle session expiresAt refresh when remaining TTL is within 1h threshold
        const pinnedExpiry = sess1.expiresAt;
        const meThrottledRes = await fetch(`${baseUrl}/api/auth/me`, {
          headers: {
            Authorization: 'Bearer usr_reg_tok_1',
            'x-device-id': 'dev-auth-lock-1',
          },
        });
        assert.strictEqual(meThrottledRes.status, 200);
        assert.strictEqual(
          sess1.expiresAt,
          pinnedExpiry,
          'Repeated userAuth with same deviceId inside 1h window must throttle expiresAt update'
        );

        // 11c. Stale concurrent rollback under balanceMutex must NOT clobber userAuth's new lastDeviceId
        const runtime = getActivePersistenceRuntime() as any;
        const origCommit = runtime.commit.bind(runtime);
        let commitStarted!: () => void;
        const commitStartedPromise = new Promise<void>((resolve) => {
          commitStarted = resolve;
        });
        let finishFailingCommit!: () => void;
        const failGate = new Promise<void>((resolve) => {
          finishFailingCommit = resolve;
        });
        let failOnce = true;
        runtime.commit = async (...args: any[]) => {
          if (failOnce) {
            failOnce = false;
            commitStarted();
            await failGate;
            throw new Error('SIMULATED_USER_PROFILE_ROLLBACK');
          }
          return origCommit(...args);
        };

        try {
          // Concurrent profile mutation fails persistence and rolls back users slice
          const failingMutationPromise = executeNonFinancialMutation(
            ['users'],
            () => {
              const target = getDBMemory().users.find((u: any) => u.id === 'u-player-1');
              target.freeFireIgn = 'SHOULD_ROLLBACK_IGN';
            },
            undefined,
            { mutex: balanceMutex }
          ).catch((err) => err);

          await commitStartedPromise;

          // Concurrently call /api/auth/me with a new deviceId; userAuth must wait on balanceMutex and apply AFTER rollback
          const concurrentMePromise = fetch(`${baseUrl}/api/auth/me`, {
            headers: {
              Authorization: 'Bearer usr_reg_tok_1',
              'x-device-id': 'dev-post-rollback-2',
            },
          });

          await new Promise((r) => setTimeout(r, 30));
          finishFailingCommit();

          const [mutErr, meRes] = await Promise.all([failingMutationPromise, concurrentMePromise]);
          assert(mutErr instanceof Error, 'Simulated users mutation must reject and roll back');
          assert.strictEqual(meRes.status, 200);
          const finalUser1 = getDBMemory().users.find((u: any) => u.id === 'u-player-1');
          assert.strictEqual(finalUser1.freeFireIgn, 'LOCK_SAFE_IGN', 'Failing mutation field must roll back');
          assert.strictEqual(
            finalUser1.lastDeviceId,
            'dev-post-rollback-2',
            'userAuth device update serialized via balanceMutex MUST NOT be erased by concurrent rollback'
          );
        } finally {
          runtime.commit = origCommit;
        }

        console.log('  -> PASS: userAuth lock coordination, throttling, rollback survival, & zero-deadlock verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 12 (Warning A): POST /api/matches Bulk-Replace Snapshot Refresh
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 12] Warning A: Bulk POST /api/matches refreshes unfrozen auto snapshot & protects custom/frozen');
        const autoBulkId = 'm-bulk-auto-1';
        const customBulkId = 'm-bulk-custom-1';
        const frozenBulkId = 'm-bulk-frozen-1';
        const prevMatchesBackup = JSON.parse(JSON.stringify(getDBMemory().matches));

        try {
          await executeNonFinancialMutation(['matches'], () => {
            getDBMemory().matches.unshift(
              {
                id: autoBulkId,
                title: 'Bulk Auto Match',
                category: 'br_match',
                entryType: 'Solo',
                winPrize: 500,
                perKill: 10,
                entryFee: 20,
                totalSlots: 48,
                joined: 0,
                joinedPlayers: [],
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
              } as any,
              {
                id: customBulkId,
                title: 'Bulk Custom Match',
                category: 'br_match',
                entryType: 'Solo',
                winPrize: 500,
                perKill: 10,
                entryFee: 20,
                totalSlots: 48,
                joined: 0,
                joinedPlayers: [],
                status: 'upcoming',
                scheduleTime: new Date(Date.now() + 3600_000).toISOString(),
                rulesSnapshot: {
                  version: 2,
                  isCustomSnapshot: true,
                  mode: 'BR',
                  format: 'Solo',
                  prizePositions: [{ position: 1, label: 'Custom First', prize: 8888 }],
                  totalPrizeBudget: 8888,
                  requireScreenshot: true,
                  requireVideoForLowLevel: true,
                  minLevelRequired: 55,
                  frozen: false,
                },
              } as any,
              {
                id: frozenBulkId,
                title: 'Bulk Frozen Match',
                category: 'br_match',
                entryType: 'Solo',
                winPrize: 600,
                perKill: 10,
                entryFee: 20,
                totalSlots: 48,
                joined: 0,
                joinedPlayers: [],
                status: 'ongoing',
                scheduleTime: new Date(Date.now() - 600_000).toISOString(),
                rulesSnapshot: {
                  version: 1,
                  mode: 'BR',
                  format: 'Solo',
                  prizePositions: [{ position: 1, label: '1st Place', prize: 600 }],
                  totalPrizeBudget: 600,
                  requireScreenshot: true,
                  requireVideoForLowLevel: true,
                  minLevelRequired: 55,
                  frozen: true,
                  frozenAt: Date.now() - 600_000,
                },
              } as any
            );
          }, undefined, { mutex: balanceMutex });

          const updatedBulkList = JSON.parse(JSON.stringify(getDBMemory().matches)).map((m: any) => {
            if (m.id === autoBulkId) return { ...m, winPrize: 1400, perKill: 30 };
            if (m.id === customBulkId) {
              const copy = { ...m, winPrize: 9999 };
              delete copy.rulesSnapshot; // even if omitted, existing custom snapshot must survive
              return copy;
            }
            if (m.id === frozenBulkId) return { ...m, winPrize: 4444 };
            return m;
          });

          const bulkRes = await fetch(`${baseUrl}/api/matches`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ matches: updatedBulkList }),
          });
          assert.strictEqual(bulkRes.status, 200);

          const afterAuto = getDBMemory().matches.find((m: any) => m.id === autoBulkId);
          assert.strictEqual(afterAuto.rulesSnapshot.prizePositions[0].prize, 1400);
          assert.strictEqual(afterAuto.rulesSnapshot.brScoring.perKillPoints, 30);
          assert.strictEqual(afterAuto.rulesSnapshot.frozen, false);

          const afterCustom = getDBMemory().matches.find((m: any) => m.id === customBulkId);
          assert.strictEqual(afterCustom.rulesSnapshot.prizePositions[0].prize, 8888);
          assert.strictEqual(afterCustom.rulesSnapshot.isCustomSnapshot, true);

          const afterFrozen = getDBMemory().matches.find((m: any) => m.id === frozenBulkId);
          assert.strictEqual(afterFrozen.rulesSnapshot.prizePositions[0].prize, 600);
          assert.strictEqual(afterFrozen.rulesSnapshot.frozen, true);
        } finally {
          await executeNonFinancialMutation(['matches'], () => {
            getDBMemory().matches = prevMatchesBackup;
          }, undefined, { mutex: balanceMutex });
        }

        console.log('  -> PASS: Bulk POST /api/matches refreshed unfrozen auto snapshot while protecting custom and frozen snapshots.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 13 (Warning B): forwardToPeers Sends Finalized Match State
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 13] Warning B: PUT /api/matches/:id & POST /api/matches forward finalized match state to peers');
        const peerMatchId = 'm-peer-fwd-1';
        const capturedForwards: Array<{ path: string; method: string; body: any }> = [];
        setPeerForwardListenerForTest((p, m, b) => {
          capturedForwards.push({ path: p, method: m, body: b });
        });

        try {
          await executeNonFinancialMutation(['matches'], () => {
            getDBMemory().matches.unshift({
              id: peerMatchId,
              title: 'Peer Forward Match',
              category: 'br_match',
              entryType: 'Solo',
              winPrize: 500,
              perKill: 10,
              entryFee: 20,
              totalSlots: 48,
              joined: 1,
              joinedPlayers: [{ slot: 1, username: 'alpha_ff', ign: 'AlphaIGN', uid: '111222333', userId: 'u-player-1' }],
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
            } as any);
          }, undefined, { mutex: balanceMutex });

          // Partial PUT (only sending winPrize + perKill) MUST forward full savedMatch with refreshed rulesSnapshot & joinedPlayers
          const putPartialRes = await fetch(`${baseUrl}/api/matches/${peerMatchId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ winPrize: 1800, perKill: 35 }),
          });
          assert.strictEqual(putPartialRes.status, 200);
          const putPartialJson: any = await putPartialRes.json();
          assert.strictEqual(putPartialJson.match.rulesSnapshot.prizePositions[0].prize, 1800);

          const putFwd = capturedForwards.find((f) => f.method === 'PUT' && f.path === `/api/matches/${peerMatchId}`);
          assert(putFwd, 'PUT /api/matches/:id must call forwardToPeers');
          assert.strictEqual(putFwd!.body.id, peerMatchId);
          assert.strictEqual(putFwd!.body.winPrize, 1800);
          assert.strictEqual(putFwd!.body.perKill, 35);
          assert.strictEqual(
            putFwd!.body.rulesSnapshot?.prizePositions?.[0]?.prize,
            1800,
            'Forwarded PUT payload MUST contain finalized refreshed rulesSnapshot'
          );
          assert.strictEqual(
            putFwd!.body.joinedPlayers?.length,
            1,
            'Forwarded PUT payload MUST contain preserved joinedPlayers'
          );

          // Single POST /api/matches MUST also forward finalized match state
          const postRes = await fetch(`${baseUrl}/api/matches`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ match: { id: peerMatchId, winPrize: 2100 } }),
          });
          assert.strictEqual(postRes.status, 200);
          const postFwd = [...capturedForwards].reverse().find((f) => f.method === 'POST' && f.path === '/api/matches');
          assert(postFwd && postFwd.body?.match, 'Single POST /api/matches must forward { match }');
          assert.strictEqual(postFwd!.body.match.winPrize, 2100);
          assert.strictEqual(postFwd!.body.match.rulesSnapshot?.prizePositions?.[0]?.prize, 2100);
        } finally {
          setPeerForwardListenerForTest(null);
          await executeNonFinancialMutation(['matches'], () => {
            getDBMemory().matches = getDBMemory().matches.filter((m: any) => m.id !== peerMatchId);
          }, undefined, { mutex: balanceMutex });
        }

        console.log('  -> PASS: Peer forwarding sends finalized post-commit match state with refreshed snapshot.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 14 (Warning C): GET /api/sync-all & GET /api/auth/me Read-Only Balances
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 14] Warning C: GET /api/sync-all, GET /api/auth/me & /api/auth/refresh return pure ledger balances without mutating dbMemory.users');
        await executeNonFinancialMutation(['sessions'], () => {
          const existing = getDBMemory().sessions.find((s: any) => s.token === 'usr_reg_tok_2');
          if (!existing) {
            getDBMemory().sessions.push({
              token: 'usr_reg_tok_2',
              userId: 'u-player-2',
              username: 'beta_ff',
              createdAt: Date.now() - 1000,
              expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000,
            });
          }
        }, undefined, { mutex: balanceMutex });

        const p2 = getDBMemory().users.find((u: any) => u.id === 'u-player-2');
        const origBal = p2.balance;
        const origDiam = p2.diamondBalance;
        p2.balance = 77777;
        p2.diamondBalance = 66666;

        try {
          const syncRes = await fetch(`${baseUrl}/api/sync-all`, {
            headers: { Authorization: 'Bearer usr_reg_tok_2' },
          });
          assert.strictEqual(syncRes.status, 200);
          const syncJson: any = await syncRes.json();
          assert.strictEqual(syncJson.user.balance, 300);
          assert.strictEqual(syncJson.user.diamondBalance, 0);
          assert.strictEqual(p2.balance, 77777, 'GET /api/sync-all MUST NOT mutate user.balance cache in dbMemory');
          assert.strictEqual(p2.diamondBalance, 66666, 'GET /api/sync-all MUST NOT mutate user.diamondBalance cache in dbMemory');

          const meRes = await fetch(`${baseUrl}/api/auth/me`, {
            headers: { Authorization: 'Bearer usr_reg_tok_2' },
          });
          assert.strictEqual(meRes.status, 200);
          const meJson: any = await meRes.json();
          assert.strictEqual(meJson.user.balance, 300);
          assert.strictEqual(meJson.user.diamondBalance, 0);
          assert.strictEqual(p2.balance, 77777, 'GET /api/auth/me MUST NOT mutate user.balance cache in dbMemory');
          assert.strictEqual(p2.diamondBalance, 66666, 'GET /api/auth/me MUST NOT mutate user.diamondBalance cache in dbMemory');

          const refRes = await fetch(`${baseUrl}/api/auth/refresh`, {
            method: 'POST',
            headers: { Authorization: 'Bearer usr_reg_tok_2' },
          });
          assert.strictEqual(refRes.status, 200);
          const refJson: any = await refRes.json();
          assert.strictEqual(refJson.user.balance, 300);
          assert.strictEqual(p2.balance, 77777, 'POST /api/auth/refresh MUST NOT mutate user.balance cache in dbMemory');
        } finally {
          p2.balance = origBal;
          p2.diamondBalance = origDiam;
        }

        console.log('  -> PASS: Sync & auth read endpoints return authoritative balances without RAM mutation.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 15 (Warning D): GET /api/vouchers Barrier Against Uncommitted In-Memory Vouchers
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 15] Warning D: GET /api/vouchers waits behind redemptionLock and never exposes uncommitted rolled-back vouchers');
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
        let failVoucherOnce = true;
        runtime.commit = async (...args: any[]) => {
          if (failVoucherOnce) {
            failVoucherOnce = false;
            enteredVoucherCommit();
            await releaseGate;
            throw new Error('SIMULATED_VOUCHER_SAVE_FAILURE');
          }
          return origCommit(...args);
        };

        try {
          const uncommittedId = 'v-uncommitted-leak-test';
          const postPromise = fetch(`${baseUrl}/api/vouchers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({
              voucher: {
                id: uncommittedId,
                code: 'SECRET-UNCOMMITTED-9999',
                packageCategory: '25 Diamond',
                isUsed: false,
              },
            }),
          });

          await enteredPromise;

          // Fire concurrent GET /api/vouchers while POST holds redemptionLock mid-saveDBAsync
          const getVouchersPromise = fetch(`${baseUrl}/api/vouchers`, {
            headers: { Authorization: 'Bearer adm_reg_owner_tok' },
          });

          await new Promise((r) => setTimeout(r, 40));
          releaseVoucherCommit();

          const [postRes, getRes] = await Promise.all([postPromise, getVouchersPromise]);
          assert.strictEqual(postRes.status, 500, 'Intercepted POST /api/vouchers must return 500 and roll back');
          assert.strictEqual(getRes.status, 200);
          const vList: any[] = await getRes.json();
          assert.strictEqual(
            vList.some((v) => v.id === uncommittedId || v.code === 'SECRET-UNCOMMITTED-9999'),
            false,
            'GET /api/vouchers MUST NOT expose uncommitted voucher from failing POST /api/vouchers'
          );
        } finally {
          runtime.commit = origCommit;
        }

        console.log('  -> PASS: GET /api/vouchers serialized cleanly and never leaked uncommitted vouchers.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 16 (Warning E): Individual Price Validation in Bulk Top-Up Package Updates
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 16] Warning E: Bulk POST /api/topup/packages validates every item price & preserves existing prices on rejection');
        const savedPkgsSnapshot = JSON.parse(JSON.stringify(getDBMemory().topupPackages));
        const baseCatRes = await fetch(`${baseUrl}/api/topup/packages`);
        assert.strictEqual(baseCatRes.status, 200);
        const baseCatJson: any = await baseCatRes.json();
        const authoritativeList: any[] = baseCatJson.packages;
        assert(Array.isArray(authoritativeList) && authoritativeList.length > 0);

        try {
          const invalidBulkBadPrice = [
            ...authoritativeList.map((p: any) => ({ ...p })),
            { id: 'bad_bulk_pkg', name: 'Bad Bulk Package', diamondAmount: 100, price: 0, categoryId: 'idcode_bd' },
          ];
          const badRes1 = await fetch(`${baseUrl}/api/topup/packages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ packages: invalidBulkBadPrice }),
          });
          assert.strictEqual(badRes1.status, 400, 'Bulk update containing price <= 0 must be rejected with 400');

          const invalidBulkOverMax = [
            { ...authoritativeList[0], price: 99999 },
            ...authoritativeList.slice(1).map((p: any) => ({ ...p })),
          ];
          const badRes2 = await fetch(`${baseUrl}/api/topup/packages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ packages: invalidBulkOverMax }),
          });
          assert.strictEqual(badRes2.status, 400, 'Bulk update containing price > 50000 must be rejected with 400');

          const invalidBulkEntry = ['not-an-object'];
          const badRes3 = await fetch(`${baseUrl}/api/topup/packages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ packages: invalidBulkEntry }),
          });
          assert.strictEqual(badRes3.status, 400, 'Bulk update containing non-object entry must be rejected with 400');

          // Ensure dbMemory.topupPackages remained untouched and all 5 BD package prices stay intact
          assert.deepStrictEqual(getDBMemory().topupPackages, savedPkgsSnapshot, 'Rejected bulk updates must not mutate dbMemory.topupPackages');

          const checkCatRes = await fetch(`${baseUrl}/api/topup/packages`);
          const checkCatJson: any = await checkCatRes.json();
          for (const [id, expectedPrice] of [
            ['bd_levelup', 165],
            ['bd_weekly_lite', 42],
            ['bd_2x_weekly', 315],
            ['bd_2x_monthly', 1580],
            ['combo_w1_m1', 940],
          ] as const) {
            const p = checkCatJson.packages.find((item: any) => item.id === id);
            assert(p, `Package ${id} must remain in catalog`);
            assert.strictEqual(p.price, expectedPrice, `Existing price for ${id} must remain ৳${expectedPrice}`);
          }

          // Valid bulk update rounds prices cleanly and persists
          const validBulk = authoritativeList.map((p: any) => ({ ...p }));
          const goodBulkRes = await fetch(`${baseUrl}/api/topup/packages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_reg_owner_tok' },
            body: JSON.stringify({ packages: validBulk }),
          });
          assert.strictEqual(goodBulkRes.status, 200);
          const goodBulkJson: any = await goodBulkRes.json();
          for (const [id, expectedPrice] of [
            ['bd_levelup', 165],
            ['bd_weekly_lite', 42],
            ['bd_2x_weekly', 315],
            ['bd_2x_monthly', 1580],
            ['combo_w1_m1', 940],
          ] as const) {
            const p = goodBulkJson.packages.find((item: any) => item.id === id);
            assert(p && p.price === expectedPrice);
          }
        } finally {
          getDBMemory().topupPackages = savedPkgsSnapshot;
        }

        console.log('  -> PASS: Bulk top-up package validation enforced per item without partial mutation.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 17 (Warning F): Coalesced userAuth Device & Expiry Persistence + Shutdown Flush
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 17] Warning F: userAuth coalesced device/expiry persistence & shutdown durability (zero deadlock, throttled writes)');
        const persistToken = 'usr_reg_tok_persist_f';
        const user2 = getDBMemory().users.find((u: any) => u.id === 'u-player-2');
        assert(user2);

        // First flush any prior pending auth metadata from TEST 11
        await flushPendingAuthMetadata();
        assert.strictEqual(hasPendingAuthMetadataPersist(), false);

        // Seed fresh session with expiresAt near expiry threshold (>1h elapsed of 365d TTL)
        const nearThresholdExpiry = Date.now() + 365 * 24 * 60 * 60 * 1000 - 2 * 60 * 60 * 1000;
        await executeNonFinancialMutation(['sessions'], () => {
          getDBMemory().sessions.push({
            token: persistToken,
            userId: 'u-player-2',
            username: 'beta_ff',
            createdAt: Date.now() - 2 * 60 * 60 * 1000,
            expiresAt: nearThresholdExpiry,
          });
        }, undefined, { mutex: balanceMutex });
        const sessF = getDBMemory().sessions.find((s: any) => s.token === persistToken);
        assert(sessF);

        // Call /api/auth/me with a new deviceId -> updates lastDeviceId & expiresAt, schedules coalesced flush without blocking
        const authRes1 = await fetch(`${baseUrl}/api/auth/me`, {
          headers: {
            Authorization: `Bearer ${persistToken}`,
            'x-device-id': 'dev-persisted-on-shutdown-99',
          },
        });
        assert.strictEqual(authRes1.status, 200);
        assert.strictEqual(user2.lastDeviceId, 'dev-persisted-on-shutdown-99');
        assert(sessF.expiresAt > nearThresholdExpiry, 'expiresAt must refresh when >1h has elapsed');
        assert.strictEqual(
          hasPendingAuthMetadataPersist(),
          true,
          'userAuth device/expiry mutation must mark deferred persistence dirty'
        );

        // Shutdown cleanly -> gracefulShutdown MUST flush pending auth metadata BEFORE shutting down PersistenceRuntime!
        await activeServer.gracefulShutdown('SIGTERM', { exitProcess: false });
        activeServer = null;

        assert.strictEqual(
          hasPendingAuthMetadataPersist(),
          false,
          'gracefulShutdown MUST flush pending userAuth device/expiry updates to disk'
        );
        const persistedOnDisk = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
        const diskUser2 = (persistedOnDisk.users || []).find((u: any) => u.id === 'u-player-2');
        const diskSessF = (persistedOnDisk.sessions || []).find((s: any) => s.token === persistToken);
        assert.strictEqual(diskUser2?.lastDeviceId, 'dev-persisted-on-shutdown-99', 'lastDeviceId must survive on disk after gracefulShutdown');
        assert(diskSessF && diskSessF.expiresAt > nearThresholdExpiry, 'Refreshed session expiresAt must survive on disk');

        // Re-initialize isolated persistence & verify repeated read with same deviceId inside 1h window does NOT dirty persistence
        initializeProductionPersistence({
          primaryPath,
          backupPath,
          journalDir: rootSandbox,
          quarantineDir: rootSandbox,
          compensateOnBackupFailure: true,
          isTest: true,
        });
        const restartedForCheck = await startServer(0);
        activeServer = restartedForCheck;
        const restartedPortCheck = (restartedForCheck.address() as AddressInfo).port;
        const authRes2 = await fetch(`http://127.0.0.1:${restartedPortCheck}/api/auth/me`, {
          headers: {
            Authorization: `Bearer ${persistToken}`,
            'x-device-id': 'dev-persisted-on-shutdown-99',
          },
        });
        assert.strictEqual(authRes2.status, 200);
        assert.strictEqual(
          hasPendingAuthMetadataPersist(),
          false,
          'Repeated userAuth with same deviceId inside 1h window must NOT schedule redundant DB writes'
        );

        console.log('  -> PASS: userAuth coalesced persistence, throttling, and shutdown durability verified.');
        passed++;
      }

      // ---------------------------------------------------------------------
      // TEST 18: Clean Graceful Shutdown & Same-Process Restart Verification
      // ---------------------------------------------------------------------
      total++;
      {
        console.log('[TEST 18] Shutdown & Restart: gracefulShutdown transitions PersistenceRuntime to SHUTDOWN');
        await activeServer.gracefulShutdown('SIGTERM', { exitProcess: false });
        activeServer = null;

        // Re-initialize isolated persistence & start a second server in the same process
        initializeProductionPersistence({
          primaryPath,
          backupPath,
          journalDir: rootSandbox,
          quarantineDir: rootSandbox,
          compensateOnBackupFailure: true,
          isTest: true,
        });
        const restartedServer = await startServer(0);
        activeServer = restartedServer;
        const restartedPort = (restartedServer.address() as AddressInfo).port;
        const healthRes = await fetch(`http://127.0.0.1:${restartedPort}/api/health`);
        assert.strictEqual(healthRes.status, 200, 'Restarted server after gracefulShutdown must respond 200 on /api/health');

        await triggerGracefulShutdown('SIGTERM', { exitProcess: false });
        activeServer = null;

        console.log('  -> PASS: gracefulShutdown and triggerGracefulShutdown transitioned cleanly for same-process restart.');
        passed++;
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
    console.log(`PHASE 1 REGRESSION SAFETY RESULTS: ${passed}/${total} TESTS PASSED (100%)`);
    console.log(`=====================================================================\n`);
  } finally {
    await resetProductionPersistenceForTest().catch(() => {});
    rmSandbox(rootSandbox);
  }
}

runRegressionTests().catch((err) => {
  console.error('❌ PHASE 1 REGRESSION SAFETY SUITE FAILED:', err);
  process.exit(1);
});
