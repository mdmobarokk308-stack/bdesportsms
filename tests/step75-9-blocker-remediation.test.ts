process.env.NODE_ENV = 'test';

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { AddressInfo } from 'net';

// STRICT NETWORK GUARD: Block any external outbound request outside 127.0.0.1 / localhost / 0.0.0.0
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
  initializeProductionPersistence,
  resetProductionPersistenceForTest,
  resolveStartupDB,
  FatalStartupError,
  getPersistenceWriterMode,
  getActivePersistenceRuntime,
  setPersistenceQueueForTest,
  setPersistenceRuntimeForTest,
  persistenceQueue as originalQueue,
  getDBMemory,
  setDBMemory,
  saveDBAsync,
  acquireClusterLock,
  releaseClusterLock,
  startLockHeartbeat,
  getActiveLockHeartbeatCount,
  stopAllLockHeartbeats,
  triggerGracefulShutdown,
  isServerShuttingDown,
} from '../server';
import { SafePersistenceQueue, validateDBStructure } from '../src/server/dbPersistence';
import { CommitStatus } from '../src/server/persistenceRecoveryJournal';
import { FileSystem } from '../src/server/stagedPersistence';
import { AdapterState } from '../src/server/stagedPersistenceAdapter';

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runStep75_9RemediationSuite() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — STEP 75.9 BLOCKER REMEDIATION VERIFICATION SUITE');
  console.log('=====================================================================\n');

  const prodDbPath = path.resolve(process.cwd(), 'data/db.json');
  const prodBackupPath = path.resolve(process.cwd(), 'data/db.backup.json');
  const prodPreStep74Path = path.resolve(process.cwd(), 'data/db.step74_pre.backup.json');

  const preHashPrimary = sha256File(prodDbPath);
  const preHashBackup = sha256File(prodBackupPath);
  const preHashStep74 = sha256File(prodPreStep74Path);

  const rootSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports-step75-9-'));
  let passed = 0;
  let total = 0;

  const baseValidPayload = () => ({
    settings: { bkashNumber: '01612456053', adminPin: '7788' },
    notice: { enabled: true, title: 'Notice', content: [] },
    matches: [
      {
        id: 'match_75_9_1',
        title: 'Step 75.9 Test Match',
        category: 'br_match',
        categoryLabel: 'BR',
        entryType: 'Solo',
        scheduleTime: new Date().toISOString(),
        winPrize: 100,
        entryFee: 20,
        perKill: 5,
        map: 'Bermuda',
        version: 'MOBILE',
        totalSlots: 48,
        joined: 0,
        joinedPlayers: [],
        status: 'upcoming',
        results: [],
        createdAt: Date.now(),
      },
    ],
    deletedMatchIds: [],
    transactions: [
      {
        id: 'tx_seed_75_9',
        userId: 'usr_75_9',
        type: 'deposit',
        amount: 200,
        status: 'approved',
      },
    ],
    notifications: [],
    vouchers: [],
    banners: [],
    users: [
      {
        id: 'usr_75_9',
        username: 'tester759',
        passwordHash: 'hash',
        balance: 200,
        createdAt: Date.now(),
        lastLogin: Date.now(),
      },
    ],
    sessions: [
      {
        token: 'usr_tok_75_9_valid',
        userId: 'usr_75_9',
        username: 'tester759',
        createdAt: Date.now(),
        expiresAt: Date.now() + 86400000,
      },
    ],
    adminSessions: [],
  });

  try {
    // -----------------------------------------------------------------------
    // TEST 1 (CB-1): Production Runtime Writer Wiring & No Silent Fallback
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 1 — CB-1] saveDBAsync() uses activeProductionRuntime.commit() in production mode & forbids legacy fallback');
      const dir = path.join(rootSandbox, 'cb1_prod_writer');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');
      const jPath = path.join(dir, '.persistence_journal.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));
      const seedData = baseValidPayload();
      fs.writeFileSync(pPath, JSON.stringify(seedData, null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(seedData, null, 2), 'utf-8');

      // 1A: Verify that when NODE_ENV === 'production' and activeProductionRuntime is NOT initialized,
      // saveDBAsync() fails closed instead of falling back to legacy persistenceQueue.save()
      let legacyQueueCalled = false;
      const trapQueue = new SafePersistenceQueue(pPath, bPath, () => getDBMemory(), {
        writePrimary: () => {
          legacyQueueCalled = true;
          throw new Error('LEGACY_QUEUE_SHOULD_NEVER_BE_CALLED_IN_PRODUCTION');
        },
      });
      setPersistenceQueueForTest(trapQueue);

      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        let uninitErr: any = null;
        try {
          await saveDBAsync();
        } catch (e) {
          uninitErr = e;
        }
        assert(
          uninitErr && uninitErr.message.includes('PERSISTENCE_RUNTIME_NOT_INITIALIZED'),
          `Expected PERSISTENCE_RUNTIME_NOT_INITIALIZED when production runtime is null, got: ${uninitErr}`
        );
        assert.strictEqual(legacyQueueCalled, false, 'Legacy persistenceQueue must NEVER be called in production mode');
      } finally {
        process.env.NODE_ENV = prevEnv;
      }

      // 1B: Initialize production persistence runtime and verify writer mode is 'production_runtime'
      let runtimePrimaryWrites = 0;
      let shouldFailRuntimeCommit = false;
      const trackedFs: FileSystem = {
        writeFile: async (p, d, o) => {
          if (shouldFailRuntimeCommit && path.basename(p).startsWith('.db.json.staged')) {
            throw new Error('SIMULATED_PROD_RUNTIME_DISK_FAIL');
          }
          if (path.basename(p).startsWith('.db.json.staged')) {
            runtimePrimaryWrites++;
          }
          return fs.promises.writeFile(p, d, o as any);
        },
        rename: (o, n) => fs.promises.rename(o, n),
        exists: (p) => Promise.resolve(fs.existsSync(p)),
        unlink: (p) => fs.promises.unlink(p),
        mkdir: (p, o) => fs.promises.mkdir(p, o),
      };

      const initRes = initializeProductionPersistence({
        primaryPath: pPath,
        backupPath: bPath,
        journalDir: dir,
        quarantineDir: dir,
        injectedFs: trackedFs,
        isTest: true,
      });

      assert.strictEqual(getPersistenceWriterMode(), 'production_runtime', 'Active writer mode must be production_runtime');
      assert.strictEqual(getActivePersistenceRuntime(), initRes.runtime);
      setDBMemory(initRes.data);

      const server = await startServer(0);
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        // Authenticate admin owner
        const pinRes = await fetch(`${baseUrl}/api/admin/verify-pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '7788' }),
        });
        const { token: ownerToken } = await pinRes.json();
        assert.strictEqual(pinRes.status, 200);

        // Execute financial mutation under NODE_ENV=production and verify it commits via activeProductionRuntime
        process.env.NODE_ENV = 'production';
        try {
          const writesBefore = runtimePrimaryWrites;
          const txRes = await fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${ownerToken}`,
            },
            body: JSON.stringify({
              transaction: {
                id: 'tx_prod_rt_commit_1',
                userId: 'usr_75_9',
                type: 'deposit',
                amount: 300,
                senderNumber: '01799998888',
                trxId: 'TRXPRODRT759',
                status: 'approved',
              },
            }),
          });
          assert.strictEqual(txRes.status, 200, 'Financial mutation must succeed via activeProductionRuntime');
          assert(runtimePrimaryWrites > writesBefore, 'activeProductionRuntime must perform staged disk write');
          assert.strictEqual(legacyQueueCalled, false, 'Legacy persistenceQueue must NEVER be called');
          assert.strictEqual(fs.existsSync(jPath), false, 'Recovery journal must be cleared after commit');
          assert.strictEqual(sha256File(pPath), sha256File(bPath), 'Primary and backup must have identical SHA-256');

          // Execute tournament join under NODE_ENV=production
          const joinRes = await fetch(`${baseUrl}/api/matches/match_75_9_1/join`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer usr_tok_75_9_valid',
            },
            body: JSON.stringify({
              slot: 1,
              inGameName: 'Player759',
              inGameUid: '9988776601',
            }),
          });
          assert.strictEqual(joinRes.status, 200, 'Tournament join must succeed via activeProductionRuntime');
          assert.strictEqual(sha256File(pPath), sha256File(bPath), 'Primary and backup must remain in parity after join');

          // Verify rollback on runtime commit failure
          shouldFailRuntimeCommit = true;
          const txCountBeforeFail = getDBMemory().transactions.length;
          const failTxRes = await fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${ownerToken}`,
            },
            body: JSON.stringify({
              transaction: {
                id: 'tx_prod_rt_fail_rollback',
                userId: 'usr_75_9',
                type: 'deposit',
                amount: 999,
                senderNumber: '01799998888',
                trxId: 'TRXFAIL759',
                status: 'approved',
              },
            }),
          });
          assert.strictEqual(failTxRes.status, 500, 'Failed runtime commit must return HTTP 500');
          assert.strictEqual(getDBMemory().transactions.length, txCountBeforeFail, 'RAM state must roll back on runtime commit failure');
          shouldFailRuntimeCommit = false;
        } finally {
          process.env.NODE_ENV = prevEnv;
        }
      } finally {
        await new Promise<void>((r) => server.close(() => r()));
        await resetProductionPersistenceForTest();
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS [TEST 1 — CB-1]: Production runtime commit wiring, rollback, and zero legacy fallback verified.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 2 (CB-2): Single-Pass Authoritative Startup Recovery & Full Journal Matrix
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 2 — CB-2] Single-pass startup recovery (no duplicate recovery) & full journal state matrix');
      const rawValidA = JSON.stringify(baseValidPayload(), null, 2);
      const hashA = crypto.createHash('sha256').update(rawValidA).digest('hex');

      const payloadB = baseValidPayload();
      payloadB.settings.bkashNumber = '01811112222';
      const rawValidB = JSON.stringify(payloadB, null, 2);
      const hashB = crypto.createHash('sha256').update(rawValidB).digest('hex');

      // 2A: RECOVER_FROM_PRIMARY via initializeProductionPersistence (proves single-pass recovery:
      // if resolveStartupDB ran before runtime.initializeSync(), runtime.initializeSync() would see 'NONE' instead of 'RECOVER_FROM_PRIMARY')
      {
        const dir = path.join(rootSandbox, 'cb2_recover_primary');
        fs.mkdirSync(dir, { recursive: true });
        const pPath = path.join(dir, 'db.json');
        const bPath = path.join(dir, 'db.backup.json');
        const jPath = path.join(dir, '.persistence_journal.json');

        fs.writeFileSync(pPath, rawValidA, 'utf-8');
        fs.writeFileSync(bPath, rawValidB, 'utf-8');
        fs.writeFileSync(
          jPath,
          JSON.stringify({
            commitId: 'c_single_pass_1',
            checksum: hashA,
            previousChecksum: hashB,
            timestamp: Date.now(),
            status: CommitStatus.PRIMARY_DONE,
          }),
          'utf-8'
        );

        const res = initializeProductionPersistence({
          primaryPath: pPath,
          backupPath: bPath,
          journalDir: dir,
          quarantineDir: dir,
          isTest: true,
        });
        try {
          assert.strictEqual(res.recoveredFrom, 'primary');
          assert.strictEqual(
            res.journalRecovery,
            'RECOVER_FROM_PRIMARY',
            'Single-pass runtime.initializeSync() must directly observe and report RECOVER_FROM_PRIMARY'
          );
          assert.strictEqual(sha256File(pPath), hashA);
          assert.strictEqual(sha256File(bPath), hashA);
          assert.strictEqual(fs.existsSync(jPath), false, 'Journal must be cleared after recovery');
        } finally {
          await resetProductionPersistenceForTest();
        }
      }

      // 2B: ROLLBACK_TO_BACKUP via initializeProductionPersistence (INIT journal with previousChecksum matching valid backup)
      {
        const dir = path.join(rootSandbox, 'cb2_rollback_backup');
        fs.mkdirSync(dir, { recursive: true });
        const pPath = path.join(dir, 'db.json');
        const bPath = path.join(dir, 'db.backup.json');
        const jPath = path.join(dir, '.persistence_journal.json');

        fs.writeFileSync(pPath, 'CORRUPT_INTERRUPTED_PRIMARY{{{', 'utf-8');
        fs.writeFileSync(bPath, rawValidB, 'utf-8');
        fs.writeFileSync(
          jPath,
          JSON.stringify({
            commitId: 'c_rollback_init_1',
            checksum: hashA,
            previousChecksum: hashB,
            timestamp: Date.now(),
            status: CommitStatus.INIT,
          }),
          'utf-8'
        );

        const res = initializeProductionPersistence({
          primaryPath: pPath,
          backupPath: bPath,
          journalDir: dir,
          quarantineDir: dir,
          isTest: true,
        });
        try {
          assert.strictEqual(res.recoveredFrom, 'backup');
          assert.strictEqual(res.journalRecovery, 'ROLLBACK_TO_BACKUP');
          assert.strictEqual(sha256File(pPath), hashB);
          assert.strictEqual(sha256File(bPath), hashB);
          assert.strictEqual(fs.existsSync(jPath), false);
          const qFiles = fs.readdirSync(dir).filter((f) => f.startsWith('quarantine_primary_'));
          assert.strictEqual(qFiles.length, 1, 'Corrupt primary must be quarantined before rollback');
        } finally {
          await resetProductionPersistenceForTest();
        }
      }

      // 2C: CORRUPT journal -> fail-closed CORRUPT_RECOVERY_JOURNAL
      {
        const dir = path.join(rootSandbox, 'cb2_corrupt_journal');
        fs.mkdirSync(dir, { recursive: true });
        const pPath = path.join(dir, 'db.json');
        const bPath = path.join(dir, 'db.backup.json');
        fs.writeFileSync(pPath, rawValidA, 'utf-8');
        fs.writeFileSync(bPath, rawValidA, 'utf-8');
        fs.writeFileSync(path.join(dir, '.persistence_journal.json'), '{corrupt_json', 'utf-8');

        let err: any = null;
        try {
          initializeProductionPersistence({
            primaryPath: pPath,
            backupPath: bPath,
            journalDir: dir,
            quarantineDir: dir,
            isTest: true,
          });
        } catch (e) {
          err = e;
        }
        assert(err instanceof FatalStartupError && err.code === 'CORRUPT_RECOVERY_JOURNAL');
      }

      // 2D: INCOMPLETE / UNRESOLVED journal -> fail-closed UNRESOLVED_RECOVERY_JOURNAL
      {
        const dir = path.join(rootSandbox, 'cb2_unresolved_journal');
        fs.mkdirSync(dir, { recursive: true });
        const pPath = path.join(dir, 'db.json');
        const bPath = path.join(dir, 'db.backup.json');
        fs.writeFileSync(pPath, rawValidA, 'utf-8');
        fs.writeFileSync(bPath, rawValidA, 'utf-8');
        fs.writeFileSync(
          path.join(dir, '.persistence_journal.json'),
          JSON.stringify({
            commitId: 'c_unresolved_2d',
            checksum: hashB, // neither primary nor backup has hashB
            timestamp: Date.now(),
            status: CommitStatus.PRIMARY_DONE,
          }),
          'utf-8'
        );

        let err: any = null;
        try {
          initializeProductionPersistence({
            primaryPath: pPath,
            backupPath: bPath,
            journalDir: dir,
            quarantineDir: dir,
            isTest: true,
          });
        } catch (e) {
          err = e;
        }
        assert(err instanceof FatalStartupError && err.code === 'UNRESOLVED_RECOVERY_JOURNAL');
      }

      // 2E: DIVERGENCE without journal -> fail-closed DATA_DIVERGENCE_MISMATCH with zero disk modification
      {
        const dir = path.join(rootSandbox, 'cb2_divergence');
        fs.mkdirSync(dir, { recursive: true });
        const pPath = path.join(dir, 'db.json');
        const bPath = path.join(dir, 'db.backup.json');
        fs.writeFileSync(pPath, rawValidA, 'utf-8');
        fs.writeFileSync(bPath, rawValidB, 'utf-8');

        let err: any = null;
        try {
          initializeProductionPersistence({
            primaryPath: pPath,
            backupPath: bPath,
            journalDir: dir,
            quarantineDir: dir,
            isTest: true,
          });
        } catch (e) {
          err = e;
        }
        assert(err instanceof FatalStartupError && err.code === 'DATA_DIVERGENCE_MISMATCH');
        assert.strictEqual(sha256File(pPath), hashA, 'Primary must not be modified on divergence');
        assert.strictEqual(sha256File(bPath), hashB, 'Backup must not be modified on divergence');
      }

      console.log('  -> PASS [TEST 2 — CB-2]: Single-pass startup recovery and full journal fail-closed matrix verified.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 3 (CB-3): Graceful Shutdown Drain, HTTP 503 Mutation Guard & Heartbeat Coordination
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 3 — CB-3] gracefulShutdown drains activeProductionRuntime, blocks new HTTP mutations with 503, and stops lock heartbeats');
      const dir = path.join(rootSandbox, 'cb3_shutdown');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');
      const jPath = path.join(dir, '.persistence_journal.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));
      const seedData = baseValidPayload();
      fs.writeFileSync(pPath, JSON.stringify(seedData, null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(seedData, null, 2), 'utf-8');

      let slowWriteCompleted = false;
      const slowFs: FileSystem = {
        writeFile: async (p, d, o) => {
          if (path.basename(p).startsWith('.db.backup.json.staged')) {
            await new Promise((r) => setTimeout(r, 120));
            slowWriteCompleted = true;
          }
          return fs.promises.writeFile(p, d, o as any);
        },
        rename: (o, n) => fs.promises.rename(o, n),
        exists: (p) => Promise.resolve(fs.existsSync(p)),
        unlink: (p) => fs.promises.unlink(p),
        mkdir: (p, o) => fs.promises.mkdir(p, o),
      };

      const initRes = initializeProductionPersistence({
        primaryPath: pPath,
        backupPath: bPath,
        journalDir: dir,
        quarantineDir: dir,
        injectedFs: slowFs,
        isTest: true,
      });
      setDBMemory(initRes.data);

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

        // Start a lock heartbeat and verify it is tracked
        const lockId = 'shutdown-heartbeat-test-lock';
        await acquireClusterLock(lockId, 5000, []);
        const hb = startLockHeartbeat(lockId, 5000, 100, []);
        assert(getActiveLockHeartbeatCount() >= 1, 'Active lock heartbeat must be tracked before shutdown');

        // Start an in-flight persistence commit on activeProductionRuntime
        getDBMemory().settings.noticeText = 'Committed Before Shutdown Drain';
        const inFlightCommitPromise = saveDBAsync();

        // Wait 20ms so the commit is actively in-flight, then trigger gracefulShutdown
        await new Promise((r) => setTimeout(r, 20));
        const shutdownPromise = triggerGracefulShutdown('SIGTERM', { exitProcess: false });

        assert.strictEqual(isServerShuttingDown(), true, 'Server must report shutting down state immediately');

        // Attempt a new HTTP mutation while shutdown is draining -> must be rejected with HTTP 503
        const rejectedHttpRes = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            transaction: {
              id: 'tx_rejected_during_shutdown',
              userId: 'usr_75_9',
              type: 'deposit',
              amount: 500,
              senderNumber: '01700001111',
              trxId: 'TRXSHUTDOWN503',
              status: 'approved',
            },
          }),
        });
        assert.strictEqual(rejectedHttpRes.status, 503, 'New HTTP mutation during shutdown must return 503 Service Unavailable');
        const rejectedBody = await rejectedHttpRes.json();
        assert(
          rejectedBody.error && rejectedBody.error.includes('SERVER_SHUTTING_DOWN'),
          `Expected SERVER_SHUTTING_DOWN error, got: ${JSON.stringify(rejectedBody)}`
        );

        // Attempt a new direct commit after closeEnqueue() -> must reject with DATABASE_SHUTDOWN
        let directCommitRejected = false;
        try {
          await saveDBAsync();
        } catch (e: any) {
          directCommitRejected = Boolean(e && e.message.includes('DATABASE_SHUTDOWN'));
        }
        assert.strictEqual(directCommitRejected, true, 'Direct saveDBAsync() after shutdown start must reject with DATABASE_SHUTDOWN');

        // Wait for in-flight commit and gracefulShutdown to finish
        await Promise.all([inFlightCommitPromise, shutdownPromise]);

        assert.strictEqual(slowWriteCompleted, true, 'In-flight production runtime commit must finish draining before shutdown completes');
        assert.strictEqual(initRes.runtime.getState(), AdapterState.READY, 'Runtime must be READY after drain');
        assert.strictEqual(fs.existsSync(jPath), false, 'Journal must be cleaned after drain');
        assert.strictEqual(sha256File(pPath), sha256File(bPath), 'Primary and backup must match after shutdown drain');
        const persistedOnDisk = JSON.parse(fs.readFileSync(pPath, 'utf-8'));
        assert.strictEqual(persistedOnDisk.settings.noticeText, 'Committed Before Shutdown Drain');

        // Verify all lock heartbeats were stopped by gracefulShutdown
        assert.strictEqual(getActiveLockHeartbeatCount(), 0, 'All active lock heartbeats must be stopped by gracefulShutdown');
        hb.stop();
        await releaseClusterLock(lockId, []);
      } finally {
        stopAllLockHeartbeats();
        await resetProductionPersistenceForTest();
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS [TEST 3 — CB-3]: gracefulShutdown drains production runtime, blocks HTTP mutations with 503, and stops lock heartbeats.');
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
    console.log(`🎉 STEP 75.9 BLOCKER REMEDIATION SUITE: ${passed}/${total} PASSED`);
    console.log(`🛡️ Production DB SHA-256 Verified Untouched: ${postHashPrimary}`);
    console.log(`🛡️ Network Guard: External Request Attempted = ${externalRequestAttempted ? 'YES (FAIL)' : 'NO (SECURE)'}`);
    console.log('=====================================================================');
  } finally {
    global.fetch = originalFetch;
    stopAllLockHeartbeats();
    await resetProductionPersistenceForTest();
    setPersistenceRuntimeForTest(null);
    setPersistenceQueueForTest(originalQueue);
    if (fs.existsSync(rootSandbox)) {
      fs.rmSync(rootSandbox, { recursive: true, force: true });
    }
  }
}

runStep75_9RemediationSuite().catch((err) => {
  console.error('\n❌ STEP 75.9 REMEDIATION TEST FAILED:', err);
  process.exit(1);
});
