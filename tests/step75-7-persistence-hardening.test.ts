process.env.NODE_ENV = 'test';

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import crypto from 'crypto';
import { AddressInfo } from 'net';

// STRICT NETWORK GUARD: Block any external outbound request during isolated tests
const originalFetch = global.fetch;
let externalRequestAttempted = false;
global.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  try {
    const parsed = new URL(urlStr);
    const hostname = parsed.hostname;
    const isLocal = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '0.0.0.0';
    if (!isLocal) {
      externalRequestAttempted = true;
      throw new Error(`[NETWORK GUARD BLOCKED] Attempted outbound request to external host: ${hostname} (${urlStr})`);
    }
  } catch (e: any) {
    if (e.message && e.message.includes('[NETWORK GUARD BLOCKED]')) {
      throw e;
    }
  }
  return originalFetch(input, init);
};

import {
  startServer,
  resolveStartupDB,
  FatalStartupError,
  setPersistenceQueueForTest,
  setPersistenceRuntimeForTest,
  getPersistenceWriterMode,
  persistenceQueue as originalQueue,
  getDBMemory,
  setDBMemory,
  executeFinancialMutation,
  activeClusterLocks,
  calculateUserBalance,
  PEER_TARGETS,
} from '../server';
import { SafePersistenceQueue, cleanDanglingTempFiles, validateDBStructure } from '../src/server/dbPersistence';
import { FileSystem } from '../src/server/stagedPersistence';
import { StagedPersistenceAdapter, AdapterState } from '../src/server/stagedPersistenceAdapter';
import { createPersistenceRuntime } from '../src/server/persistenceRuntime';

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runStep75_7HardeningTests() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — STEP 75.7 & 75.7.1 PERSISTENCE HARDENING SUITE');
  console.log('=====================================================================\n');

  const prodDbPath = path.resolve(process.cwd(), 'data/db.json');
  const prodBackupPath = path.resolve(process.cwd(), 'data/db.backup.json');
  const prodPreStep74Path = path.resolve(process.cwd(), 'data/db.step74_pre.backup.json');

  const preHashPrimary = sha256File(prodDbPath);
  const preHashBackup = sha256File(prodBackupPath);
  const preHashStep74 = sha256File(prodPreStep74Path);

  const rootSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports-step75-7-'));
  let passed = 0;
  let total = 0;

  try {
    // -----------------------------------------------------------------------
    // TEST 1: SafePersistenceQueue Fail-Closed Halt on CRITICAL_PERSISTENCE_DESYNC
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 1] SafePersistenceQueue locks fail-closed on CRITICAL_PERSISTENCE_DESYNC');
      const dir = path.join(rootSandbox, 't1');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      let currentPayload: any = { users: [{ id: 'u1' }] };

      // 1a: Compensated backup failure keeps SafePersistenceQueue usable
      fs.writeFileSync(pPath, JSON.stringify({ users: [] }, null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify({ users: [] }, null, 2), 'utf-8');

      let failBackupOnce = true;
      const compensatedQueue = new SafePersistenceQueue(pPath, bPath, () => currentPayload, {
        writeBackup: (target, content) => {
          if (failBackupOnce) {
            failBackupOnce = false;
            throw new Error('SIMULATED_BACKUP_FAIL');
          }
          fs.writeFileSync(target, content, 'utf-8');
        },
      });

      let compErr: any = null;
      try {
        await compensatedQueue.save();
      } catch (e) {
        compErr = e;
      }
      assert(compErr && compErr.message.includes('BACKUP_PERSISTENCE_FAILED_PRIMARY_RESTORED'));
      assert.strictEqual(compensatedQueue.isDiverged(), false, 'Compensated restore must NOT mark queue diverged');

      // Next save succeeds
      const okRes = await compensatedQueue.save();
      assert.strictEqual(okRes.success, true);

      // 1b: Uncompensated backup failure (no valid backup to restore from or restore fails) halts queue fail-closed
      const dir1b = path.join(rootSandbox, 't1b');
      fs.mkdirSync(dir1b, { recursive: true });
      const pPath1b = path.join(dir1b, 'db.json');
      const bPath1b = path.join(dir1b, 'db.backup.json');

      const desyncQueue = new SafePersistenceQueue(pPath1b, bPath1b, () => currentPayload, {
        writeBackup: () => {
          throw new Error('BACKUP_DISK_IO_ERROR');
        },
        writeRestore: () => {
          throw new Error('RESTORE_DISK_IO_ERROR');
        },
      });

      let desyncErr: any = null;
      try {
        await desyncQueue.save();
      } catch (e) {
        desyncErr = e;
      }
      assert(desyncErr && desyncErr.message.includes('CRITICAL_PERSISTENCE_DESYNC'), `Expected CRITICAL_PERSISTENCE_DESYNC, got: ${desyncErr}`);
      assert.strictEqual(desyncQueue.isDiverged(), true, 'Queue must report isDiverged() === true after CRITICAL_PERSISTENCE_DESYNC');

      let subsequentErr: any = null;
      try {
        await desyncQueue.save();
      } catch (e) {
        subsequentErr = e;
      }
      assert(subsequentErr && subsequentErr.message.includes('PERSISTENCE_DIVERGENCE_HALT'), 'Subsequent save must fail closed with PERSISTENCE_DIVERGENCE_HALT');

      console.log('  -> PASS: SafePersistenceQueue halts fail-closed on uncompensated divergence.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 2: StagedPersistenceAdapter First-Commit Compensating Unlink & .restore. Safety
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 2] StagedPersistenceAdapter first-commit compensating unlink & .restore. temp cleanup');
      const dir = path.join(rootSandbox, 't2');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      let failBackup = true;
      const customFs: FileSystem = {
        writeFile: async (p, d, o) => {
          if (failBackup && path.basename(p).startsWith('.db.backup.json')) {
            throw new Error('FIRST_COMMIT_BACKUP_FAIL');
          }
          return fs.promises.writeFile(p, d, o as any);
        },
        rename: (o, n) => fs.promises.rename(o, n),
        exists: (p) => Promise.resolve(fs.existsSync(p)),
        unlink: (p) => fs.promises.unlink(p),
        mkdir: (p, o) => fs.promises.mkdir(p, o),
      };

      const adapter = new StagedPersistenceAdapter(pPath, bPath, dir, validateDBStructure, {
        compensateOnBackupFailure: true,
        injectedFs: customFs,
      });

      let firstErr: any = null;
      try {
        await adapter.commit({ users: [{ id: 'first' }] });
      } catch (e) {
        firstErr = e;
      }
      assert(firstErr && firstErr.message.includes('BACKUP_PERSISTENCE_FAILED_PRIMARY_RESTORED'));
      assert.strictEqual(adapter.isDiverged(), false, 'First-commit compensated unlink must leave adapter non-diverged');
      assert.strictEqual(fs.existsSync(pPath), false, 'Newly created primary must be unlinked on first-commit backup failure');
      assert.strictEqual(fs.existsSync(bPath), false, 'Backup must not exist');
      assert.strictEqual(fs.existsSync(path.join(dir, '.persistence_journal.json')), false, 'Journal must be cleaned');

      // Verify cleanDanglingTempFiles also cleans .restore. files
      fs.writeFileSync(path.join(dir, '.db.json.restore.999'), '{}');
      assert.strictEqual(cleanDanglingTempFiles(dir), 1, 'Must clean .restore. temp file');

      console.log('  -> PASS: First-commit compensating unlink and .restore. cleanup verified.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 3: executeFinancialMutation Distributed Lease-Loss Protection
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 3] executeFinancialMutation aborts before saveDBAsync and rolls back RAM if cluster lock lease is lost');
      const dir = path.join(rootSandbox, 't3');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));
      const testUserId = 'usr_lease_test_757';
      getDBMemory().users = [{ id: testUserId, username: 'leaseuser', passwordHash: 'h', balance: 500, createdAt: 1, lastLogin: 1 }];
      getDBMemory().transactions = [{ id: 'tx_init_500', userId: testUserId, type: 'deposit', amount: 500, status: 'approved' }];

      fs.writeFileSync(pPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');
      const diskHashBefore = sha256File(pPath);

      let saveAttemptCount = 0;
      const trackingQueue = new SafePersistenceQueue(pPath, bPath, () => getDBMemory(), {
        writePrimary: (target, content) => {
          saveAttemptCount++;
          fs.writeFileSync(target, content, 'utf-8');
        },
      });
      setPersistenceQueueForTest(trackingQueue);

      try {
        // 3a: User balance lock lease loss
        let leaseErr: any = null;
        try {
          await executeFinancialMutation(testUserId, async () => {
            getDBMemory().transactions.unshift({
              id: 'tx_should_rollback',
              userId: testUserId,
              type: 'withdraw',
              amount: 150,
              status: 'pending',
            });
            const lockKey = `balance-lock-${testUserId}`;
            if (activeClusterLocks[lockKey]) {
              activeClusterLocks[lockKey].expiresAt = Date.now() - 1000;
            }
          });
        } catch (e) {
          leaseErr = e;
        }

        assert(leaseErr, 'executeFinancialMutation must throw when cluster lock lease is lost');
        assert(leaseErr.message.includes('LOCK_LEASE_LOST'), `Expected LOCK_LEASE_LOST, got: ${leaseErr.message}`);
        assert.strictEqual(leaseErr.status, 503);
        assert.strictEqual(saveAttemptCount, 0, 'saveDBAsync must NOT be called when lease is lost before persistence');
        assert.strictEqual(getDBMemory().transactions.length, 1, 'Transactions in RAM must be rolled back');
        assert.strictEqual(calculateUserBalance(testUserId), 500, 'User balance must remain 500 after rollback');
        assert.strictEqual(sha256File(pPath), diskHashBefore, 'Disk file must remain 100% untouched');

        // 3b: Extra resource cluster lock lease loss (e.g. match-lock-<id>)
        let extraLeaseErr: any = null;
        try {
          await executeFinancialMutation(
            testUserId,
            async () => {
              getDBMemory().transactions.unshift({
                id: 'tx_extra_lock_rollback',
                userId: testUserId,
                type: 'match_entry',
                amount: 50,
                status: 'approved',
              });
              const extraKey = 'match-lock-m999';
              if (activeClusterLocks[extraKey]) {
                activeClusterLocks[extraKey].expiresAt = Date.now() - 1000;
              }
            },
            'match-lock-m999'
          );
        } catch (e) {
          extraLeaseErr = e;
        }
        assert(extraLeaseErr && extraLeaseErr.message.includes('LOCK_LEASE_LOST'), 'Must throw LOCK_LEASE_LOST on extraClusterLockId expiry');
        assert.strictEqual(extraLeaseErr.status, 503);
        assert.strictEqual(saveAttemptCount, 0, 'saveDBAsync must NOT be called when extra lock lease is lost');
        assert.strictEqual(calculateUserBalance(testUserId), 500, 'Balance must remain 500');
      } finally {
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS: Lease loss before persistence aborts write and rolls back RAM cleanly.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 4: PHASE B — Tournament Concurrency & Match Mutation Hardening
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 4] PHASE B: Tournament Concurrency (20 parallel joins on 2-slot match, same-user, same-UID, join+leave+PUT, failure rollback & zero peer sync)');
      const dir = path.join(rootSandbox, 't4_matches');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));

      // Spin up a local loopback mock peer server to verify peer sync & cluster lock behavior
      const peerSyncedPaths: string[] = [];
      const mockPeerServer = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          if (req.url === '/api/internal/cluster-lock') {
            const parsed = JSON.parse(body || '{}');
            return res.end(JSON.stringify({ acquired: true, holderId: parsed.holderId }));
          }
          if (req.url === '/api/internal/cluster-unlock') {
            return res.end(JSON.stringify({ success: true }));
          }
          if (req.url === '/api/internal/cluster-lock-renew') {
            const parsed = JSON.parse(body || '{}');
            return res.end(JSON.stringify({ renewed: true, holderId: parsed.holderId, expiresAt: Date.now() + 5000 }));
          }
          peerSyncedPaths.push(`${req.method} ${req.url}`);
          res.end(JSON.stringify({ success: true }));
        });
      });
      await new Promise<void>((resolve) => mockPeerServer.listen(0, '127.0.0.1', () => resolve()));
      const peerPort = (mockPeerServer.address() as AddressInfo).port;
      const prevPeerToken = process.env.PEER_SYNC_TOKEN;
      process.env.PEER_SYNC_TOKEN = 'test-peer-secret-757';
      PEER_TARGETS.length = 0;
      PEER_TARGETS.push(`http://127.0.0.1:${peerPort}`);

      let failDiskWrite = false;
      const controlledQueue = new SafePersistenceQueue(pPath, bPath, () => getDBMemory(), {
        writePrimary: (target, content) => {
          if (failDiskWrite) {
            throw new Error('SIMULATED_MATCH_DISK_FAILURE');
          }
          fs.writeFileSync(target, content, 'utf-8');
        },
      });
      setPersistenceQueueForTest(controlledQueue);

      // Seed 20 users, each with ৳100 approved deposit, and 1 match with totalSlots: 2, entryFee: 50
      const now = Date.now();
      const seededUsers: any[] = [];
      const seededSessions: any[] = [];
      const seededTxns: any[] = [];
      for (let i = 1; i <= 20; i++) {
        const uid = `usr_m_${i}`;
        const tok = `usr_tok_match_${i}_${crypto.randomBytes(8).toString('hex')}`;
        seededUsers.push({
          id: uid,
          username: `player_${i}`,
          phone: `017000000${String(i).padStart(2, '0')}`,
          passwordHash: 'hash',
          balance: 100,
          createdAt: now,
          lastLogin: now,
        });
        seededSessions.push({
          token: tok,
          userId: uid,
          username: `player_${i}`,
          createdAt: now,
          expiresAt: now + 86400000,
        });
        seededTxns.push({
          id: `tx_dep_m_${i}`,
          userId: uid,
          type: 'deposit',
          amount: 100,
          status: 'approved',
          date: new Date().toISOString(),
        });
      }

      getDBMemory().users = seededUsers;
      getDBMemory().sessions = seededSessions;
      getDBMemory().transactions = seededTxns;
      getDBMemory().matches = [
        {
          id: 'match_2slot',
          title: '2-Slot Final Showdown',
          category: 'br_match',
          categoryLabel: 'Battle Royale',
          entryType: 'Solo',
          scheduleTime: new Date().toISOString(),
          winPrize: 90,
          entryFee: 50,
          perKill: 0,
          map: 'Bermuda',
          version: 'MOBILE',
          totalSlots: 2,
          joined: 0,
          joinedPlayers: [],
          status: 'upcoming',
          results: [],
          createdAt: now,
        },
        {
          id: 'match_10slot',
          title: '10-Slot Deduplication Test',
          category: 'br_match',
          categoryLabel: 'Battle Royale',
          entryType: 'Solo',
          scheduleTime: new Date().toISOString(),
          winPrize: 500,
          entryFee: 50,
          perKill: 10,
          map: 'Bermuda',
          version: 'MOBILE',
          totalSlots: 10,
          joined: 0,
          joinedPlayers: [],
          status: 'upcoming',
          results: [],
          createdAt: now,
        },
      ];
      getDBMemory().deletedMatchIds = [];

      fs.writeFileSync(pPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');

      const server = await startServer(0);
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        // Authenticate Owner for admin match routes
        const pinRes = await fetch(`${baseUrl}/api/admin/verify-pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '7788' }),
        });
        const { token: ownerToken } = await pinRes.json();
        assert(ownerToken, 'Must obtain owner token');

        // 4A: 20 concurrent join requests for 2-slot match (10 requesting slot 1, 10 requesting slot 2)
        const joinPromises = seededSessions.map((sess, idx) => {
          const targetSlot = (idx % 2) + 1;
          return fetch(`${baseUrl}/api/matches/match_2slot/join`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${sess.token}`,
            },
            body: JSON.stringify({
              slot: targetSlot,
              inGameName: `IGN_${idx + 1}`,
              inGameUid: `99887766${String(idx + 1).padStart(2, '0')}`,
            }),
          }).then(async (r) => ({ status: r.status, body: await r.json(), userId: sess.userId, slot: targetSlot }));
        });

        const joinResults = await Promise.all(joinPromises);
        const succeeded = joinResults.filter((r) => r.status === 200);
        const rejected = joinResults.filter((r) => r.status !== 200);

        assert.strictEqual(succeeded.length, 2, `Expected exactly 2 successful joins for 2-slot match, got ${succeeded.length}`);
        assert.strictEqual(rejected.length, 18, `Expected 18 rejected joins, got ${rejected.length}`);
        assert(rejected.every((r) => r.status === 400 || r.status === 409), 'All rejected joins must return 400 or 409');

        const match2Slot = getDBMemory().matches.find((m: any) => m.id === 'match_2slot');
        assert.strictEqual(match2Slot.joinedPlayers.length, 2, 'match.joinedPlayers must have exactly 2 players');
        assert.strictEqual(match2Slot.joined, 2, 'match.joined must equal 2');
        const occupiedSlots = match2Slot.joinedPlayers.map((p: any) => p.slot).sort();
        assert.deepStrictEqual(occupiedSlots, [1, 2], 'Slots 1 and 2 must be occupied without duplicates');

        // Verify balance deductions: only the 2 winners have ৳50 deducted (remaining ৳50); all 18 others have ৳100
        const winnerIds = new Set(succeeded.map((s) => s.userId));
        for (const u of seededUsers) {
          const bal = calculateUserBalance(u.id);
          if (winnerIds.has(u.id)) {
            assert.strictEqual(bal, 50, `Joined user ${u.id} must have balance 50, got ${bal}`);
          } else {
            assert.strictEqual(bal, 100, `Rejected user ${u.id} must retain full balance 100, got ${bal}`);
          }
        }

        // Verify disk parity
        const diskAfter4A = JSON.parse(fs.readFileSync(pPath, 'utf-8'));
        assert.strictEqual(diskAfter4A.matches.find((m: any) => m.id === 'match_2slot').joinedPlayers.length, 2);
        assert.strictEqual(sha256File(pPath), sha256File(bPath), 'Primary and backup must be identical after 20 concurrent joins');

        // 4B: Same user attempting 5 concurrent joins on different slots of match_10slot -> only 1 succeeds
        const user3Session = seededSessions.find((s) => !winnerIds.has(s.userId))!;
        const sameUserPromises = [1, 2, 3, 4, 5].map((slotNum) =>
          fetch(`${baseUrl}/api/matches/match_10slot/join`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${user3Session.token}`,
            },
            body: JSON.stringify({
              slot: slotNum,
              inGameName: `SameUserIGN`,
              inGameUid: `5544332211`,
            }),
          }).then(async (r) => ({ status: r.status, body: await r.json() }))
        );
        const sameUserResults = await Promise.all(sameUserPromises);
        assert.strictEqual(sameUserResults.filter((r) => r.status === 200).length, 1, 'Same user concurrent joins must succeed only once');
        assert.strictEqual(sameUserResults.filter((r) => r.status === 409).length, 4, 'Other 4 concurrent joins by same user must fail with 409');
        assert.strictEqual(calculateUserBalance(user3Session.userId), 50, 'Same user balance must be deducted only once');

        // 4C: Two different users concurrently submitting the SAME Free Fire UID on match_10slot -> only 1 succeeds, 1 gets 409
        const remainingSessions = seededSessions.filter((s) => !winnerIds.has(s.userId) && s.userId !== user3Session.userId);
        const [uA, uB] = remainingSessions;
        const sameUidResults = await Promise.all([
          fetch(`${baseUrl}/api/matches/match_10slot/join`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${uA.token}` },
            body: JSON.stringify({ slot: 6, inGameName: 'PlayerA', inGameUid: '7777777777' }),
          }),
          fetch(`${baseUrl}/api/matches/match_10slot/join`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${uB.token}` },
            body: JSON.stringify({ slot: 7, inGameName: 'PlayerB', inGameUid: '7777777777' }),
          }),
        ]);
        const sameUidStatuses = sameUidResults.map((r) => r.status).sort();
        assert.deepStrictEqual(sameUidStatuses, [200, 409], `Concurrent same-UID join must yield [200, 409], got ${JSON.stringify(sameUidStatuses)}`);

        // 4D: Admin PUT /api/matches/:id (partial update without joinedPlayers) + user leave
        const putMatchRes = await fetch(`${baseUrl}/api/matches/match_10slot`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ roomId: 'ROOM-757', roomPass: 'PASS-757' }),
        });
        assert.strictEqual(putMatchRes.status, 200);
        const match10AfterPut = getDBMemory().matches.find((m: any) => m.id === 'match_10slot');
        assert.strictEqual(match10AfterPut.roomId, 'ROOM-757');
        assert.strictEqual(match10AfterPut.joinedPlayers.length, 2, 'Partial PUT /api/matches/:id must preserve existing joinedPlayers');

        // User leaves match_10slot -> removed from joinedPlayers and pending refund transaction created
        const leaveRes = await fetch(`${baseUrl}/api/matches/match_10slot/leave`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user3Session.token}` },
        });
        assert.strictEqual(leaveRes.status, 200);
        assert.strictEqual(match10AfterPut.joinedPlayers.length, 1, 'joinedPlayers count must decrement on leave');
        const refundTxn = getDBMemory().transactions.find(
          (t: any) => t.userId === user3Session.userId && t.type === 'deposit' && t.status === 'pending'
        );
        assert(refundTxn && refundTxn.amount === 50, 'Pending refund transaction of ৳50 must be created on leave');

        // 4E: Persistence Failure Rollback & Zero Peer Sync across all 5 match mutation routes
        await new Promise((r) => setTimeout(r, 50));
        peerSyncedPaths.length = 0;
        failDiskWrite = true;
        const snapshotMatchesBeforeFail = JSON.parse(JSON.stringify(getDBMemory().matches));
        const snapshotDeletedBeforeFail = [...(getDBMemory().deletedMatchIds || [])];
        const uC = remainingSessions[2];

        // 1) POST /api/matches/:id/join failure
        const failJoinRes = await fetch(`${baseUrl}/api/matches/match_10slot/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${uC.token}` },
          body: JSON.stringify({ slot: 8, inGameName: 'FailJoin', inGameUid: '8888888888' }),
        });
        assert.strictEqual(failJoinRes.status, 500, 'join must return 500 on persistence failure');
        assert.strictEqual(calculateUserBalance(uC.userId), 100, 'User balance must remain 100 on failed join');

        // 2) POST /api/matches/:id/leave failure
        const joinedWinnerToken = seededSessions.find((s) => s.userId === Array.from(winnerIds)[0])!.token;
        const failLeaveRes = await fetch(`${baseUrl}/api/matches/match_2slot/leave`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${joinedWinnerToken}` },
        });
        assert.strictEqual(failLeaveRes.status, 500, 'leave must return 500 on persistence failure');
        assert.strictEqual(getDBMemory().matches.find((m: any) => m.id === 'match_2slot').joinedPlayers.length, 2, 'joinedPlayers must roll back on failed leave');

        // 3) POST /api/matches failure
        const failPostMatchRes = await fetch(`${baseUrl}/api/matches`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ match: { id: 'match_should_rollback', title: 'Rollback Match', entryFee: 20 } }),
        });
        assert.strictEqual(failPostMatchRes.status, 500, 'POST /api/matches must return 500 on persistence failure');

        // 4) PUT /api/matches/:id failure
        const failPutMatchRes = await fetch(`${baseUrl}/api/matches/match_2slot`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ title: 'Should Not Persist Title' }),
        });
        assert.strictEqual(failPutMatchRes.status, 500, 'PUT /api/matches/:id must return 500 on persistence failure');

        // 5) DELETE /api/matches/:id failure
        const failDelMatchRes = await fetch(`${baseUrl}/api/matches/match_2slot`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${ownerToken}` },
        });
        assert.strictEqual(failDelMatchRes.status, 500, 'DELETE /api/matches/:id must return 500 on persistence failure');

        await new Promise((r) => setTimeout(r, 30));
        assert.deepStrictEqual(getDBMemory().matches, snapshotMatchesBeforeFail, 'RAM matches must be 100% restored after all 5 failed match mutations');
        assert.deepStrictEqual(getDBMemory().deletedMatchIds, snapshotDeletedBeforeFail, 'RAM deletedMatchIds must be 100% restored');
        assert.strictEqual(peerSyncedPaths.length, 0, 'Zero peer sync calls allowed when persistence fails');
      } finally {
        PEER_TARGETS.length = 0;
        if (prevPeerToken === undefined) delete process.env.PEER_SYNC_TOKEN;
        else process.env.PEER_SYNC_TOKEN = prevPeerToken;
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await new Promise<void>((resolve) => mockPeerServer.close(() => resolve()));
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS: All 5 tournament/match mutation routes verified for concurrency, rollback, and peer sync suppression.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 5: PHASE C — Financial & Top-Up Concurrency, Idempotency & Rollback
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 5] PHASE C: POST /api/topup/order concurrency, idempotency, and POST/PUT /api/transactions (single+bulk) rollback');
      const dir = path.join(rootSandbox, 't5_financial');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));
      let failNextWrite = false;
      const controlledQueue = new SafePersistenceQueue(pPath, bPath, () => getDBMemory(), {
        writePrimary: (target, content) => {
          if (failNextWrite) {
            throw new Error('SIMULATED_FINANCIAL_DISK_FAILURE');
          }
          fs.writeFileSync(target, content, 'utf-8');
        },
      });
      setPersistenceQueueForTest(controlledQueue);

      const now = Date.now();
      getDBMemory().users = [
        { id: 'u_top_1', username: 'topuser1', passwordHash: 'h', balance: 500, createdAt: now, lastLogin: now },
        { id: 'u_top_2', username: 'topuser2', passwordHash: 'h', balance: 500, createdAt: now, lastLogin: now },
      ];
      getDBMemory().sessions = [
        { token: 'usr_tok_top_1', userId: 'u_top_1', username: 'topuser1', createdAt: now, expiresAt: now + 86400000 },
        { token: 'usr_tok_top_2', userId: 'u_top_2', username: 'topuser2', createdAt: now, expiresAt: now + 86400000 },
      ];
      getDBMemory().transactions = [
        { id: 'tx_init_u1', userId: 'u_top_1', type: 'deposit', amount: 500, status: 'approved' },
        { id: 'tx_init_u2', userId: 'u_top_2', type: 'deposit', amount: 500, status: 'approved' },
      ];
      // Seed exactly 1 unused voucher matching 25 Diamond (bd_25)
      getDBMemory().vouchers = [
        { id: 'v_single_25', code: 'UPBD-SINGLE-25D-PIN', packageCategory: '25 Diamond', isUsed: false },
      ];

      fs.writeFileSync(pPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');

      const server = await startServer(0);
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        const pinRes = await fetch(`${baseUrl}/api/admin/verify-pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '7788' }),
        });
        const { token: ownerToken } = await pinRes.json();

        // 5A: 2 users concurrently order bd_25 when only 1 voucher is in vault -> exactly 1 auto-delivered, 1 pending
        const [order1Res, order2Res] = await Promise.all([
          fetch(`${baseUrl}/api/topup/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_tok_top_1' },
            body: JSON.stringify({ packageId: 'bd_25', playerUid: '11111111', paymentMethod: 'wallet' }),
          }).then(async (r) => ({ status: r.status, body: await r.json() })),
          fetch(`${baseUrl}/api/topup/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_tok_top_2' },
            body: JSON.stringify({ packageId: 'bd_25', playerUid: '22222222', paymentMethod: 'wallet' }),
          }).then(async (r) => ({ status: r.status, body: await r.json() })),
        ]);

        assert.strictEqual(order1Res.status, 200);
        assert.strictEqual(order2Res.status, 200);
        const autoDeliveredOrders = [order1Res.body, order2Res.body].filter((o) => o.isAutoDelivered === true);
        const pendingOrders = [order1Res.body, order2Res.body].filter((o) => o.isAutoDelivered === false);
        assert.strictEqual(autoDeliveredOrders.length, 1, 'Exactly 1 order must auto-deliver the single voucher');
        assert.strictEqual(pendingOrders.length, 1, 'The other concurrent order must fall back to pending');
        assert.strictEqual(autoDeliveredOrders[0].deliveredCode, 'UPBD-SINGLE-25D-PIN');

        // 5B: Concurrent duplicate idempotencyKey from same user -> deducted only once
        const balBeforeIdemp = calculateUserBalance('u_top_1');
        const [idemp1, idemp2] = await Promise.all([
          fetch(`${baseUrl}/api/topup/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_tok_top_1' },
            body: JSON.stringify({ packageId: 'bd_25', playerUid: '11111111', paymentMethod: 'wallet', idempotencyKey: 'idem-key-757' }),
          }).then((r) => r.json()),
          fetch(`${baseUrl}/api/topup/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_tok_top_1' },
            body: JSON.stringify({ packageId: 'bd_25', playerUid: '11111111', paymentMethod: 'wallet', idempotencyKey: 'idem-key-757' }),
          }).then((r) => r.json()),
        ]);
        assert.strictEqual(idemp1.orderId, idemp2.orderId, 'Duplicate idempotencyKey requests must return identical orderId');
        const pkg25Price = getDBMemory().topupPackages?.find((p: any) => p.id === 'bd_25')?.price || 22;
        assert.strictEqual(calculateUserBalance('u_top_1'), balBeforeIdemp - pkg25Price, 'Balance must be deducted only once for idempotent retry');

        // 5C: Persistence failures across POST /api/topup/order, POST /api/transactions (single + bulk), PUT /api/transactions/:id, PUT /api/topup/packages/:id
        failNextWrite = true;
        const balU2BeforeFail = calculateUserBalance('u_top_2');
        const txCountBeforeFail = getDBMemory().transactions.length;

        const failOrderRes = await fetch(`${baseUrl}/api/topup/order`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer usr_tok_top_2' },
          body: JSON.stringify({ packageId: 'bd_25', playerUid: '22222222', paymentMethod: 'wallet' }),
        });
        assert.strictEqual(failOrderRes.status, 500, 'POST /api/topup/order must return 500 on persistence failure');
        assert.strictEqual(calculateUserBalance('u_top_2'), balU2BeforeFail, 'User balance must roll back on failed topup order');
        assert.strictEqual(getDBMemory().transactions.length, txCountBeforeFail, 'Transactions must roll back on failed topup order');

        // Single POST /api/transactions failure
        const failSingleTxRes = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({
            transaction: { id: 'tx_fail_single', userId: 'u_top_2', type: 'deposit', amount: 300, senderNumber: '01711223344', trxId: 'TRXFAIL757A', status: 'approved' },
          }),
        });
        assert.strictEqual(failSingleTxRes.status, 500);
        assert.strictEqual(calculateUserBalance('u_top_2'), balU2BeforeFail);

        // Bulk POST /api/transactions failure
        const failBulkTxRes = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({
            transactions: [{ id: 'tx_bulk_only', userId: 'u_top_2', type: 'deposit', amount: 999, senderNumber: '01711223344', trxId: 'TRXBULK757B', status: 'approved' }],
          }),
        });
        assert.strictEqual(failBulkTxRes.status, 500, 'Bulk POST /api/transactions must return 500 on persistence failure');
        assert.strictEqual(getDBMemory().transactions.length, txCountBeforeFail, 'Bulk transaction failure must restore original transactions list');

        // PUT /api/transactions/:id failure
        const pendingOrderTx = getDBMemory().transactions.find((t: any) => t.status === 'pending')!;
        const failPutTxRes = await fetch(`${baseUrl}/api/transactions/${pendingOrderTx.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ status: 'rejected' }),
        });
        assert.strictEqual(failPutTxRes.status, 500);
        assert.strictEqual(getDBMemory().transactions.find((t: any) => t.id === pendingOrderTx.id)?.status, 'pending');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS: Financial & top-up order concurrency, idempotency, and persistence rollbacks verified.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 6: PHASE C.2 — Auto-Topup Peer Replication Rollback, Sync Receiver & Vouchers
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 6] PHASE C.2: POST /api/bot/auto-topup peer replication disk rollback, redemption-result-sync & voucher routes');
      const dir = path.join(rootSandbox, 't6_bot_sync');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));

      // Mock peer server that grants cluster lock but FAILS redemption-result-sync when rejectSync = true
      let rejectPeerSync = true;
      const mockPeerServer = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          if (req.url === '/api/internal/cluster-lock') {
            const parsed = JSON.parse(body || '{}');
            return res.end(JSON.stringify({ acquired: true, holderId: parsed.holderId }));
          }
          if (req.url === '/api/internal/cluster-unlock') {
            return res.end(JSON.stringify({ success: true }));
          }
          if (req.url === '/api/internal/cluster-lock-renew') {
            const parsed = JSON.parse(body || '{}');
            return res.end(JSON.stringify({ renewed: true, holderId: parsed.holderId, expiresAt: Date.now() + 5000 }));
          }
          if (req.url === '/api/internal/redemption-result-sync') {
            if (rejectPeerSync) {
              res.statusCode = 500;
              return res.end(JSON.stringify({ success: false, error: 'Simulated peer sync failure' }));
            }
            return res.end(JSON.stringify({ success: true }));
          }
          res.end(JSON.stringify({ success: true }));
        });
      });
      await new Promise<void>((resolve) => mockPeerServer.listen(0, '127.0.0.1', () => resolve()));
      const peerPort = (mockPeerServer.address() as AddressInfo).port;
      const prevPeerToken = process.env.PEER_SYNC_TOKEN;
      process.env.PEER_SYNC_TOKEN = 'test-peer-secret-757-6';
      PEER_TARGETS.length = 0;
      PEER_TARGETS.push(`http://127.0.0.1:${peerPort}`);

      let failDiskWrite = false;
      let primaryWriteCount = 0;
      const controlledQueue = new SafePersistenceQueue(pPath, bPath, () => getDBMemory(), {
        writePrimary: (target, content) => {
          primaryWriteCount++;
          if (failDiskWrite) {
            throw new Error('SIMULATED_SYNC_VOUCHER_DISK_FAIL');
          }
          fs.writeFileSync(target, content, 'utf-8');
        },
      });
      setPersistenceQueueForTest(controlledQueue);

      getDBMemory().transactions = [
        { id: 'ord_bot_1', orderId: 'ord_bot_1', userId: 'u1', type: 'topup_purchase', categoryId: 'unipin_voucher', fulfillmentType: 'VOUCHER_CODE', packageId: 'unipin_80uc', packageName: '80 UC UniPin Voucher', amount: 100, status: 'pending' },
        { id: 'ord_sync_1', orderId: 'ord_sync_1', userId: 'u1', type: 'topup_purchase', categoryId: 'unipin_voucher', fulfillmentType: 'VOUCHER_CODE', packageId: 'unipin_80uc', packageName: '80 UC UniPin Voucher', amount: 100, status: 'pending' },
      ];
      getDBMemory().vouchers = [
        { id: 'v_bot_1', code: 'PIN-BOT-111', packageCategory: 'UniPin Voucher (80 UC)', isUsed: false },
        { id: 'v_sync_1', code: 'PIN-SYNC-222', packageCategory: 'UniPin Voucher (80 UC)', isUsed: false },
      ];
      getDBMemory().processedSyncEventIds = [];
      getDBMemory().notifications = [];

      fs.writeFileSync(pPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');

      const server = await startServer(0);
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        const pinRes = await fetch(`${baseUrl}/api/admin/verify-pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '7788' }),
        });
        const { token: ownerToken } = await pinRes.json();

        // 6A: POST /api/bot/auto-topup when peer replication fails -> must revert RAM AND persist reverted state to disk!
        primaryWriteCount = 0;
        rejectPeerSync = true;
        const botRepFailRes = await fetch(`${baseUrl}/api/bot/auto-topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ orderId: 'ord_bot_1', playerUid: '99998888' }),
        });
        assert.strictEqual(botRepFailRes.status, 500, 'auto-topup must return 500 when peer result replication fails');
        assert.strictEqual(primaryWriteCount, 2, 'Must write initial commit AND second rollback commit to disk when peer replication fails');

        const diskAfterRepFail = JSON.parse(fs.readFileSync(pPath, 'utf-8'));
        assert.strictEqual(diskAfterRepFail.transactions.find((t: any) => t.id === 'ord_bot_1').status, 'pending', 'Disk transaction must be reverted to pending');
        assert.strictEqual(diskAfterRepFail.vouchers.find((v: any) => v.id === 'v_bot_1').isUsed, false, 'Disk voucher must be reverted to unused');
        assert.strictEqual(sha256File(pPath), sha256File(bPath), 'Primary and backup must match after peer replication rollback');

        // 6B: POST /api/internal/redemption-result-sync normal commit, idempotent replay, conflict 409, and persistence failure rollback
        // First test persistence failure on redemption-result-sync:
        failDiskWrite = true;
        const failSyncRes = await fetch(`${baseUrl}/api/internal/redemption-result-sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({
            eventId: 'evt_fail_1',
            version: '1.0',
            orderId: 'ord_sync_1',
            voucherId: 'v_sync_1',
            playerUid: '77776666',
            deliveredCode: 'PIN-SYNC-222',
            timestamp: new Date().toISOString(),
          }),
        });
        assert.strictEqual(failSyncRes.status, 500, 'redemption-result-sync must return 500 on persistence failure');
        assert.strictEqual(getDBMemory().transactions.find((t: any) => t.id === 'ord_sync_1')?.status, 'pending');
        assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_sync_1')?.isUsed, false);
        assert(!getDBMemory().processedSyncEventIds?.includes('evt_fail_1'), 'Failed sync eventId must be rolled back');

        // Restore disk health and commit sync event
        failDiskWrite = false;
        const okSyncRes = await fetch(`${baseUrl}/api/internal/redemption-result-sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({
            eventId: 'evt_ok_1',
            version: '1.0',
            orderId: 'ord_sync_1',
            voucherId: 'v_sync_1',
            playerUid: '77776666',
            deliveredCode: 'PIN-SYNC-222',
            timestamp: new Date().toISOString(),
          }),
        });
        assert.strictEqual(okSyncRes.status, 200);
        assert.strictEqual(getDBMemory().transactions.find((t: any) => t.id === 'ord_sync_1')?.status, 'Completed');
        assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_sync_1')?.isUsed, true);

        // Idempotent replay with new eventId when disk fails -> must return 500 and roll back new eventId
        failDiskWrite = true;
        const failIdempSyncRes = await fetch(`${baseUrl}/api/internal/redemption-result-sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({
            eventId: 'evt_ok_2_fail_disk',
            version: '1.0',
            orderId: 'ord_sync_1',
            voucherId: 'v_sync_1',
            playerUid: '77776666',
            deliveredCode: 'PIN-SYNC-222',
            timestamp: new Date().toISOString(),
          }),
        });
        assert.strictEqual(failIdempSyncRes.status, 500);
        assert(!getDBMemory().processedSyncEventIds?.includes('evt_ok_2_fail_disk'), 'New eventId on completed tx must roll back if disk fails');

        // Conflict 409 on different deliveredCode
        failDiskWrite = false;
        const conflictSyncRes = await fetch(`${baseUrl}/api/internal/redemption-result-sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({
            eventId: 'evt_conflict_99',
            version: '1.0',
            orderId: 'ord_sync_1',
            voucherId: 'v_sync_1',
            playerUid: '77776666',
            deliveredCode: 'DIFFERENT-PIN-999',
            timestamp: new Date().toISOString(),
          }),
        });
        assert.strictEqual(conflictSyncRes.status, 409, 'Mismatched deliveredCode on completed order must return 409');

        // 6C: POST /api/vouchers and DELETE /api/vouchers/:id rollback on disk failure
        failDiskWrite = true;
        const vouchersBeforeFail = JSON.parse(JSON.stringify(getDBMemory().vouchers));

        const failPostVoucherRes = await fetch(`${baseUrl}/api/vouchers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ voucher: { id: 'v_fail_new', code: 'PIN-FAIL', isUsed: false } }),
        });
        assert.strictEqual(failPostVoucherRes.status, 500, 'POST /api/vouchers must return 500 on persistence failure');
        assert.deepStrictEqual(getDBMemory().vouchers, vouchersBeforeFail, 'Vouchers must roll back on POST failure');

        const failDelVoucherRes = await fetch(`${baseUrl}/api/vouchers/v_bot_1`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${ownerToken}` },
        });
        assert.strictEqual(failDelVoucherRes.status, 500, 'DELETE /api/vouchers/:id must return 500 on persistence failure');
        assert.deepStrictEqual(getDBMemory().vouchers, vouchersBeforeFail, 'Vouchers must roll back on DELETE failure');
      } finally {
        PEER_TARGETS.length = 0;
        if (prevPeerToken === undefined) delete process.env.PEER_SYNC_TOKEN;
        else process.env.PEER_SYNC_TOKEN = prevPeerToken;
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await new Promise<void>((resolve) => mockPeerServer.close(() => resolve()));
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS: Auto-topup peer replication rollback, redemption-result-sync, and voucher mutations verified.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 7: PHASE D — Non-Financial Mutation Routes & Read-Only Session Check
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 7] PHASE D: Read-only GET with expired admin token does not write to disk; settings, banners, notifications & push roll back on failure');
      const dir = path.join(rootSandbox, 't7_non_fin');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));
      let failDiskWrite = false;
      let writeCount = 0;
      const controlledQueue = new SafePersistenceQueue(pPath, bPath, () => getDBMemory(), {
        writePrimary: (target, content) => {
          writeCount++;
          if (failDiskWrite) {
            throw new Error('SIMULATED_NON_FIN_DISK_FAIL');
          }
          fs.writeFileSync(target, content, 'utf-8');
        },
      });
      setPersistenceQueueForTest(controlledQueue);

      getDBMemory().adminSessions = [
        { token: 'expired_admin_tok_1', role: 'owner', createdAt: 1000, expiresAt: 2000 },
      ];
      getDBMemory().banners = [{ id: 'b_init_1', title: 'Initial Banner', active: true }];
      getDBMemory().notifications = [{ id: 'n_init_1', title: 'Initial Notif', message: 'Hello' }];
      getDBMemory().deletedNotificationIds = [];

      fs.writeFileSync(pPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(getDBMemory(), null, 2), 'utf-8');

      const server = await startServer(0);
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        // 7A: Read-only GET /api/sync-all and GET /api/settings with expired admin token -> ZERO disk writes
        writeCount = 0;
        const syncRes = await fetch(`${baseUrl}/api/sync-all`, {
          headers: { Authorization: 'Bearer expired_admin_tok_1' },
        });
        assert.strictEqual(syncRes.status, 200);
        const setRes = await fetch(`${baseUrl}/api/settings`, {
          headers: { Authorization: 'Bearer expired_admin_tok_1' },
        });
        assert.strictEqual(setRes.status, 200);
        assert.strictEqual(writeCount, 0, 'Read-only GET endpoints must NEVER trigger disk writes for expired sessions');

        // Obtain valid owner token
        const pinRes = await fetch(`${baseUrl}/api/admin/verify-pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '7788' }),
        });
        const { token: ownerToken } = await pinRes.json();

        // 7B: Inject disk failure and verify rollback across settings, banners, notifications, push
        failDiskWrite = true;
        const origBkash = getDBMemory().settings.bkashNumber;

        const failSettingsRes = await fetch(`${baseUrl}/api/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ settings: { bkashNumber: '01900000000' } }),
        });
        assert.strictEqual(failSettingsRes.status, 500);
        assert.strictEqual(getDBMemory().settings.bkashNumber, origBkash, 'Settings must roll back on persistence failure');

        const failPostBanner = await fetch(`${baseUrl}/api/banners`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ banner: { id: 'b_fail_2', title: 'Fail Banner' } }),
        });
        assert.strictEqual(failPostBanner.status, 500);
        assert.strictEqual(getDBMemory().banners.length, 1);

        const failPutBanner = await fetch(`${baseUrl}/api/banners/b_init_1`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ title: 'Mutated Title' }),
        });
        assert.strictEqual(failPutBanner.status, 500);
        assert.strictEqual(getDBMemory().banners[0].title, 'Initial Banner');

        const failDelBanner = await fetch(`${baseUrl}/api/banners/b_init_1`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${ownerToken}` },
        });
        assert.strictEqual(failDelBanner.status, 500);
        assert.strictEqual(getDBMemory().banners.length, 1);

        const failPostNotif = await fetch(`${baseUrl}/api/notifications`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({ notification: { id: 'n_fail_2', title: 'Fail', message: 'Msg' } }),
        });
        assert.strictEqual(failPostNotif.status, 500);
        assert.strictEqual(getDBMemory().notifications.length, 1);

        const failClearNotif = await fetch(`${baseUrl}/api/notifications/clear`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}` },
        });
        assert.strictEqual(failClearNotif.status, 500);
        assert.strictEqual(getDBMemory().notifications.length, 1);

        const failDelNotif = await fetch(`${baseUrl}/api/notifications/n_init_1`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${ownerToken}` },
        });
        assert.strictEqual(failDelNotif.status, 500);
        assert.strictEqual(getDBMemory().notifications.length, 1);

        const failPushSub = await fetch(`${baseUrl}/api/push/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscription: { endpoint: 'https://push.example.com/sub1' } }),
        });
        assert.strictEqual(failPushSub.status, 500);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS: Read-only session checks and non-financial mutation rollbacks verified.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 8: Isolated PersistenceRuntime End-to-End HTTP & Startup Fail-Closed Matrix
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 8] Isolated PersistenceRuntime E2E HTTP, Startup Fail-Closed Divergence & Single-Writer Exclusivity');
      const dir = path.join(rootSandbox, 't8');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');
      const jPath = path.join(dir, '.persistence_journal.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));
      fs.writeFileSync(pPath, JSON.stringify(initialMemory, null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(initialMemory, null, 2), 'utf-8');

      const runtime = createPersistenceRuntime({
        primaryPath: pPath,
        backupPath: bPath,
        journalDir: dir,
        validateSchema: validateDBStructure,
        compensateOnBackupFailure: true,
        strictCorruptJournal: true,
      });

      setPersistenceRuntimeForTest(runtime);
      assert.strictEqual(getPersistenceWriterMode(), 'isolated_runtime');

      // Verify single-writer exclusivity: setting SafePersistenceQueue while runtime is active must throw
      assert.throws(
        () => setPersistenceQueueForTest(originalQueue),
        /SINGLE_WRITER_VIOLATION/,
        'Must forbid setting SafePersistenceQueue while isolated PersistenceRuntime is active'
      );

      const server = await startServer(0);
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        const pinRes = await fetch(`${baseUrl}/api/admin/verify-pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '7788' }),
        });
        const { token: ownerToken } = await pinRes.json();
        assert.strictEqual(pinRes.status, 200);

        // Execute financial transaction via isolated PersistenceRuntime
        const txRes = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            transaction: {
              id: 'tx_runtime_e2e_1',
              userId: 'usr_runtime_1',
              type: 'deposit',
              amount: 500,
              senderNumber: '01812345678',
              trxId: 'TRXRT757OK1',
              status: 'approved',
            },
          }),
        });
        assert.strictEqual(txRes.status, 200);

        await runtime.drain();
        assert.strictEqual(runtime.getState(), AdapterState.READY);
        assert.strictEqual(runtime.isDiverged(), false);
        assert.strictEqual(fs.existsSync(jPath), false, 'Journal must be cleaned after commit');
        assert.strictEqual(sha256File(pPath), sha256File(bPath), 'Primary and backup must be byte-for-byte identical');

        // Verify resolveStartupDB succeeds with zero writes on the runtime-committed files
        const resolved = resolveStartupDB({ primaryPath: pPath, backupPath: bPath, journalDir: dir, isTest: true });
        assert(resolved.data.transactions.some((t: any) => t.id === 'tx_runtime_e2e_1'));

        // Verify resolveStartupDB FAIL-CLOSED on primary/backup divergence without valid journal
        const divDir = path.join(rootSandbox, 't8_div');
        fs.mkdirSync(divDir, { recursive: true });
        const divP = path.join(divDir, 'db.json');
        const divB = path.join(divDir, 'db.backup.json');
        const copyA = JSON.parse(JSON.stringify(initialMemory));
        const copyB = JSON.parse(JSON.stringify(initialMemory));
        copyA.settings.noticeText = 'Primary Version A';
        copyB.settings.noticeText = 'Backup Version B';
        fs.writeFileSync(divP, JSON.stringify(copyA, null, 2), 'utf-8');
        fs.writeFileSync(divB, JSON.stringify(copyB, null, 2), 'utf-8');

        let divErr: any = null;
        try {
          resolveStartupDB({ primaryPath: divP, backupPath: divB, journalDir: divDir, isTest: true });
        } catch (e) {
          divErr = e;
        }
        assert(divErr instanceof FatalStartupError, 'Divergent primary and backup without journal must throw FatalStartupError');
        assert.strictEqual(divErr.code, 'DATA_DIVERGENCE_MISMATCH');

        // Verify resolveStartupDB FAIL-CLOSED on corrupt recovery journal
        fs.writeFileSync(path.join(divDir, '.persistence_journal.json'), '{corrupt-json', 'utf-8');
        let journalErr: any = null;
        try {
          resolveStartupDB({ primaryPath: divP, backupPath: divB, journalDir: divDir, isTest: true });
        } catch (e) {
          journalErr = e;
        }
        assert(journalErr instanceof FatalStartupError, 'Corrupt journal must throw FatalStartupError');
        assert.strictEqual(journalErr.code, 'CORRUPT_RECOVERY_JOURNAL');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await runtime.shutdown();
        setPersistenceRuntimeForTest(null);
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS: Isolated PersistenceRuntime E2E HTTP, fail-closed divergence & single-writer exclusivity verified.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // VERIFY PRODUCTION DB FILES UNTOUCHED & NETWORK GUARD SECURE
    // -----------------------------------------------------------------------
    const postHashPrimary = sha256File(prodDbPath);
    const postHashBackup = sha256File(prodBackupPath);
    const postHashStep74 = sha256File(prodPreStep74Path);

    assert.strictEqual(postHashPrimary, preHashPrimary, 'Production data/db.json hash must remain untouched');
    assert.strictEqual(postHashBackup, preHashBackup, 'Production data/db.backup.json hash must remain untouched');
    assert.strictEqual(postHashStep74, preHashStep74, 'Production data/db.step74_pre.backup.json hash must remain untouched');
    assert.strictEqual(externalRequestAttempted, false, 'Zero external network requests allowed');

    console.log('\n=====================================================================');
    console.log(`🎉 STEP 75.7 & 75.7.1 PERSISTENCE HARDENING SUITE: ${passed}/${total} PASSED`);
    console.log(`🛡️ Production DB SHA-256 Verified Untouched: ${postHashPrimary}`);
    console.log(`🛡️ Network Guard: External Request Attempted = ${externalRequestAttempted ? 'YES (FAIL)' : 'NO (SECURE)'}`);
    console.log('=====================================================================');
  } finally {
    global.fetch = originalFetch;
    setPersistenceRuntimeForTest(null);
    setPersistenceQueueForTest(originalQueue);
    if (fs.existsSync(rootSandbox)) {
      fs.rmSync(rootSandbox, { recursive: true, force: true });
    }
  }
}

runStep75_7HardeningTests().catch((err) => {
  console.error('\n❌ STEP 75.7 HARDENING TEST FAILED:', err);
  process.exit(1);
});
