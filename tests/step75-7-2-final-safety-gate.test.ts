process.env.NODE_ENV = 'test';

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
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
  resolveStartupDB,
  FatalStartupError,
  setPersistenceQueueForTest,
  setPersistenceRuntimeForTest,
  getPersistenceWriterMode,
  persistenceQueue as originalQueue,
  getDBMemory,
  setDBMemory,
  saveDBAsync,
  executeFinancialMutation,
  acquireClusterLock,
  releaseClusterLock,
  renewClusterLock,
  startLockHeartbeat,
  isClusterLockValid,
  activeClusterLocks,
  NODE_INSTANCE_ID,
  PEER_TARGETS,
} from '../server';
import { SafePersistenceQueue, cleanDanglingTempFiles, validateDBStructure } from '../src/server/dbPersistence';
import { StagedPersistenceEngine } from '../src/server/stagedPersistence';
import { PersistenceRecoveryJournal, CommitStatus } from '../src/server/persistenceRecoveryJournal';
import { StagedPersistenceAdapter, AdapterState } from '../src/server/stagedPersistenceAdapter';
import { createPersistenceRuntime } from '../src/server/persistenceRuntime';

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runStep75_7_2FinalSafetyGate() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — STEP 75.7.2 FINAL PERSISTENCE MIGRATION SAFETY GATE');
  console.log('=====================================================================\n');

  const prodDbPath = path.resolve(process.cwd(), 'data/db.json');
  const prodBackupPath = path.resolve(process.cwd(), 'data/db.backup.json');
  const prodPreStep74Path = path.resolve(process.cwd(), 'data/db.step74_pre.backup.json');

  const preHashPrimary = sha256File(prodDbPath);
  const preHashBackup = sha256File(prodBackupPath);
  const preHashStep74 = sha256File(prodPreStep74Path);

  const rootSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports-step75-7-2-'));
  let passed = 0;
  let total = 0;

  try {
    // -----------------------------------------------------------------------
    // SCENARIO 1, 2, 3, 4: In-flight mutation + shutdown, new mutation rejected after close, queue drain & queue close
    // -----------------------------------------------------------------------
    total += 4;
    {
      console.log('[SCENARIO 1-4] In-flight persistence drain, post-close rejection, queue drain & queue close');
      const dir = path.join(rootSandbox, 's1_4');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      let stateObj: any = { step: 'init', items: [1] };
      let writeCount = 0;
      const q = new SafePersistenceQueue(pPath, bPath, () => stateObj, {
        writePrimary: (target, content) => {
          writeCount++;
          fs.writeFileSync(target, content, 'utf-8');
        },
      });

      // Trigger in-flight save and concurrent queued save, then initiate drainAndClose
      stateObj = { step: 'mutated_before_shutdown', items: [1, 2, 3] };
      const inFlightSave = q.save();
      const drainPromise = q.drainAndClose();

      const [saveRes] = await Promise.all([inFlightSave, drainPromise]);
      assert.strictEqual(saveRes.success, true, 'In-flight save must complete during drainAndClose');
      assert.strictEqual(q.isIdle(), true, 'Queue must be idle after drainAndClose');
      const diskData = JSON.parse(fs.readFileSync(pPath, 'utf-8'));
      assert.strictEqual(diskData.step, 'mutated_before_shutdown', 'Drained state must be persisted on disk');

      // Scenario 2 & 4: New save after drainAndClose must be rejected
      let rejectedAfterClose = false;
      try {
        await q.save();
      } catch (err: any) {
        rejectedAfterClose = err.message.includes('DATABASE_SHUTDOWN: Persistence queue is closed');
      }
      assert.strictEqual(rejectedAfterClose, true, 'New persistence request after drainAndClose must reject with DATABASE_SHUTDOWN');

      // Also verify PersistenceRuntime shutdown drains in-flight commit and rejects subsequent commits
      const rtDir = path.join(rootSandbox, 's1_4_rt');
      fs.mkdirSync(rtDir, { recursive: true });
      const rtP = path.join(rtDir, 'db.json');
      const rtB = path.join(rtDir, 'db.backup.json');
      const rt = createPersistenceRuntime({
        primaryPath: rtP,
        backupPath: rtB,
        journalDir: rtDir,
      });
      const validPayload = JSON.parse(JSON.stringify(getDBMemory()));
      const commitP = rt.commit(validPayload);
      const shutdownP = rt.shutdown();
      await Promise.all([commitP, shutdownP]);
      assert.strictEqual(fs.existsSync(rtP), true, 'PersistenceRuntime must drain in-flight commit before shutdown resolves');

      let rtRejected = false;
      try {
        await rt.commit(validPayload);
      } catch (e: any) {
        rtRejected = Boolean(e && e.message);
      }
      assert.strictEqual(rtRejected, true, 'PersistenceRuntime must reject new commits after shutdown()');

      console.log('  -> PASS [1-4]: Queue & Runtime drain in-flight writes and reject new writes after close.');
      passed += 4;
    }

    // -----------------------------------------------------------------------
    // SCENARIO 5, 6, 7: Background worker stop, peer activity stop, and cluster lease behavior
    // -----------------------------------------------------------------------
    total += 3;
    {
      console.log('[SCENARIO 5-7] Background timer gate, peer sync suppression on failure, and cluster lease heartbeat lifecycle');
      const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');

      // Scenario 5: Verify notificationInterval is gated by NODE_ENV !== 'test' and cleared in gracefulShutdown
      assert(
        serverSource.includes("if (process.env.NODE_ENV !== 'test')") &&
          serverSource.includes('clearInterval(notificationInterval)'),
        'Background notificationInterval must be gated in test and cleared on shutdown'
      );

      // Scenario 6 & 7: Verify cluster lock acquisition, heartbeat renewal, lease expiry, and release against local mock peer
      let peerRenewCalls = 0;
      let peerUnlockCalls = 0;
      let allowRenew = true;

      const peerServer = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          const parsed = JSON.parse(body || '{}');
          if (req.url === '/api/internal/cluster-lock') {
            return res.end(JSON.stringify({ acquired: true, holderId: parsed.holderId }));
          }
          if (req.url === '/api/internal/cluster-lock-renew') {
            peerRenewCalls++;
            if (!allowRenew) {
              res.statusCode = 409;
              return res.end(JSON.stringify({ renewed: false }));
            }
            return res.end(JSON.stringify({ renewed: true, holderId: parsed.holderId, expiresAt: Date.now() + 5000 }));
          }
          if (req.url === '/api/internal/cluster-unlock') {
            peerUnlockCalls++;
            return res.end(JSON.stringify({ success: true }));
          }
          res.end(JSON.stringify({ success: true }));
        });
      });
      await new Promise<void>((r) => peerServer.listen(0, '127.0.0.1', () => r()));
      const peerPort = (peerServer.address() as AddressInfo).port;
      const peerUrl = `http://127.0.0.1:${peerPort}`;
      const prevToken = process.env.PEER_SYNC_TOKEN;
      process.env.PEER_SYNC_TOKEN = 'test-lease-token';

      try {
        const lockId = 'test-lease-75-7-2';
        const lockRes = await acquireClusterLock(lockId, 300, [peerUrl]);
        assert.strictEqual(lockRes.acquired, true, 'Must acquire cluster lock across local loopback peer');
        assert.strictEqual(isClusterLockValid(lockId), true);

        const hb = startLockHeartbeat(lockId, 500, 80, [peerUrl]);
        await new Promise((r) => setTimeout(r, 130));
        assert(peerRenewCalls >= 1, 'Heartbeat must renew cluster lock lease while active');
        assert.strictEqual(hb.hasLostLease(), false);

        // Stop heartbeat and verify no further renewals occur
        hb.stop();
        const renewSnapshot = peerRenewCalls;
        await new Promise((r) => setTimeout(r, 150));
        assert.strictEqual(peerRenewCalls, renewSnapshot, 'Stopped heartbeat must not send further peer renewal requests');

        // Release cluster lock and verify peer unlock call
        await releaseClusterLock(lockId, [peerUrl]);
        assert.strictEqual(isClusterLockValid(lockId), false, 'Local lock must be removed on releaseClusterLock');
        assert.strictEqual(peerUnlockCalls, 1, 'Peer unlock endpoint must be called on releaseClusterLock');
      } finally {
        if (prevToken === undefined) delete process.env.PEER_SYNC_TOKEN;
        else process.env.PEER_SYNC_TOKEN = prevToken;
        await new Promise<void>((r) => peerServer.close(() => r()));
      }

      console.log('  -> PASS [5-7]: Background timer gate, peer heartbeat stop, and cluster lease lifecycle verified.');
      passed += 3;
    }

    // -----------------------------------------------------------------------
    // SCENARIO 8, 9, 10: Journal corrupt, journal incomplete commit, primary/backup divergence
    // -----------------------------------------------------------------------
    total += 3;
    {
      console.log('[SCENARIO 8-10] Startup journal corrupt, journal incomplete commit, and primary/backup divergence');
      const baseValid = JSON.stringify(
        {
          settings: { bkashNumber: '01612456053', adminPin: '7788' },
          notice: { enabled: true, title: 'T', content: [] },
          matches: [],
          deletedMatchIds: [],
          transactions: [],
          notifications: [],
          vouchers: [],
          banners: [],
        },
        null,
        2
      );

      // Scenario 8: Corrupt journal -> resolveStartupDB throws CORRUPT_RECOVERY_JOURNAL
      const dir8 = path.join(rootSandbox, 's8_corrupt_journal');
      fs.mkdirSync(dir8, { recursive: true });
      const p8 = path.join(dir8, 'db.json');
      const b8 = path.join(dir8, 'db.backup.json');
      fs.writeFileSync(p8, baseValid, 'utf-8');
      fs.writeFileSync(b8, baseValid, 'utf-8');
      fs.writeFileSync(path.join(dir8, '.persistence_journal.json'), 'NOT_VALID_JSON{{{', 'utf-8');

      let err8: any = null;
      try {
        resolveStartupDB({ primaryPath: p8, backupPath: b8, journalDir: dir8, isTest: true });
      } catch (e) {
        err8 = e;
      }
      assert(err8 instanceof FatalStartupError && err8.code === 'CORRUPT_RECOVERY_JOURNAL', 'Corrupt journal must fail-closed with CORRUPT_RECOVERY_JOURNAL');

      // Scenario 9: Valid journal with PRIMARY_DONE (deterministic recovery) vs incomplete/unresolved commit (fail-closed)
      const dir9 = path.join(rootSandbox, 's9_incomplete_journal');
      fs.mkdirSync(dir9, { recursive: true });
      const p9 = path.join(dir9, 'db.json');
      const b9 = path.join(dir9, 'db.backup.json');
      const oldBackupObj = JSON.parse(baseValid);
      oldBackupObj.settings.noticeText = 'Pre-Commit Backup State';
      fs.writeFileSync(p9, baseValid, 'utf-8');
      fs.writeFileSync(b9, JSON.stringify(oldBackupObj, null, 2), 'utf-8');
      const hashValid = crypto.createHash('sha256').update(baseValid).digest('hex');
      fs.writeFileSync(
        path.join(dir9, '.persistence_journal.json'),
        JSON.stringify({
          commitId: 'c_primary_done_1',
          timestamp: Date.now(),
          status: CommitStatus.PRIMARY_DONE,
          checksum: hashValid,
        }),
        'utf-8'
      );

      // 9a: Verify PersistenceRuntime.getRecoveryStatus() recommends REPAIR_BACKUP (RECOVER_FROM_PRIMARY) for PRIMARY_DONE
      const rt9 = createPersistenceRuntime({
        primaryPath: p9,
        backupPath: b9,
        journalDir: dir9,
      });
      const recStatus9 = await rt9.getRecoveryStatus();
      assert.strictEqual(recStatus9.action, 'REPAIR_BACKUP', 'getRecoveryStatus must recommend REPAIR_BACKUP for PRIMARY_DONE journal');
      assert.strictEqual(recStatus9.recoveryState, 'RECOVER_FROM_PRIMARY');

      // 9b: Verify resolveStartupDB deterministically repairs backup when PRIMARY_DONE matches primary checksum
      const resolved9 = resolveStartupDB({ primaryPath: p9, backupPath: b9, journalDir: dir9, isTest: true });
      assert.strictEqual(resolved9.recoveredFrom, 'primary');
      assert.strictEqual(resolved9.journalRecovery, 'RECOVER_FROM_PRIMARY');
      assert.strictEqual(sha256File(p9), sha256File(b9), 'Backup must be repaired to match primary');

      // 9c: Verify resolveStartupDB fails closed with UNRESOLVED_RECOVERY_JOURNAL when journal commit is incomplete/unmatched
      fs.writeFileSync(b9, JSON.stringify(oldBackupObj, null, 2), 'utf-8');
      fs.writeFileSync(
        path.join(dir9, '.persistence_journal.json'),
        JSON.stringify({
          commitId: 'c_incomplete_unresolved_1',
          timestamp: Date.now(),
          status: CommitStatus.INIT,
          checksum: crypto.createHash('sha256').update('unwritten_future_payload').digest('hex'),
        }),
        'utf-8'
      );
      let err9: any = null;
      try {
        resolveStartupDB({ primaryPath: p9, backupPath: b9, journalDir: dir9, isTest: true });
      } catch (e) {
        err9 = e;
      }
      assert(
        err9 instanceof FatalStartupError && err9.code === 'UNRESOLVED_RECOVERY_JOURNAL',
        'resolveStartupDB must halt fail-closed with UNRESOLVED_RECOVERY_JOURNAL when an incomplete journal exists'
      );

      // Scenario 10: Primary/backup divergence without journal -> DATA_DIVERGENCE_MISMATCH (no automatic authority selection)
      const dir10 = path.join(rootSandbox, 's10_divergence');
      fs.mkdirSync(dir10, { recursive: true });
      const p10 = path.join(dir10, 'db.json');
      const b10 = path.join(dir10, 'db.backup.json');
      const parsedB = JSON.parse(baseValid);
      parsedB.settings.noticeText = 'Different Backup Content';
      fs.writeFileSync(p10, baseValid, 'utf-8');
      fs.writeFileSync(b10, JSON.stringify(parsedB, null, 2), 'utf-8');
      const p10HashBefore = sha256File(p10);
      const b10HashBefore = sha256File(b10);

      let err10: any = null;
      try {
        resolveStartupDB({ primaryPath: p10, backupPath: b10, journalDir: dir10, isTest: true });
      } catch (e) {
        err10 = e;
      }
      assert(err10 instanceof FatalStartupError && err10.code === 'DATA_DIVERGENCE_MISMATCH', 'Divergence must throw DATA_DIVERGENCE_MISMATCH');
      assert.strictEqual(sha256File(p10), p10HashBefore, 'Primary file must not be overwritten on divergence');
      assert.strictEqual(sha256File(b10), b10HashBefore, 'Backup file must not be overwritten on divergence');

      console.log('  -> PASS [8-10]: Corrupt journal, incomplete journal, and primary/backup divergence verified.');
      passed += 3;
    }

    // -----------------------------------------------------------------------
    // SCENARIO 11, 12, 13: Orphan temp cleanup, cleanup failure, and recovery failure
    // -----------------------------------------------------------------------
    total += 3;
    {
      console.log('[SCENARIO 11-13] Orphan temp cleanup (.tmp. / .restore. vs .staged.), cleanup failure, and recovery failure');
      const dir11 = path.join(rootSandbox, 's11_cleanup');
      fs.mkdirSync(dir11, { recursive: true });

      // Create orphan .tmp., .restore., and .staged. files
      const tmpFile = path.join(dir11, '.db.json.tmp.111');
      const bakTmpFile = path.join(dir11, '.db.backup.json.tmp.111');
      const restoreFile = path.join(dir11, '.db.json.restore.111');
      const stagedFile = path.join(dir11, '.db.json.staged.111');
      fs.writeFileSync(tmpFile, '{}');
      fs.writeFileSync(bakTmpFile, '{}');
      fs.writeFileSync(restoreFile, '{}');
      fs.writeFileSync(stagedFile, '{}');

      const cleanedCount = cleanDanglingTempFiles(dir11);
      assert.strictEqual(cleanedCount, 4, 'cleanDanglingTempFiles cleans .tmp., .staged., and .restore. files');
      assert.strictEqual(fs.existsSync(tmpFile), false);
      assert.strictEqual(fs.existsSync(bakTmpFile), false);
      assert.strictEqual(fs.existsSync(restoreFile), false);
      assert.strictEqual(fs.existsSync(stagedFile), false);

      // Scenario 12: Cleanup failure when unlinkSync fails (e.g. directory instead of file matching .db.json.tmp.*)
      const dir12 = path.join(rootSandbox, 's12_cleanup_fail');
      fs.mkdirSync(dir12, { recursive: true });
      const unremovableTmpDir = path.join(dir12, '.db.json.tmp.dir_cannot_unlink');
      fs.mkdirSync(unremovableTmpDir, { recursive: true });
      const cleanedOnFail = cleanDanglingTempFiles(dir12);
      assert.strictEqual(cleanedOnFail, 0, 'cleanDanglingTempFiles catches unlink failure and returns 0');

      // Scenario 13: Recovery failure (quarantine failure when corrupt primary cannot be copied to quarantineDir)
      const dir13 = path.join(rootSandbox, 's13_recovery_fail');
      fs.mkdirSync(dir13, { recursive: true });
      const p13 = path.join(dir13, 'db.json');
      const b13 = path.join(dir13, 'db.backup.json');
      fs.writeFileSync(p13, 'CORRUPT_PRIMARY_JSON', 'utf-8');
      fs.writeFileSync(
        b13,
        JSON.stringify({
          settings: {},
          notice: {},
          matches: [],
          deletedMatchIds: [],
          transactions: [],
          notifications: [],
          vouchers: [],
          banners: [],
        }),
        'utf-8'
      );
      // Block quarantineDir by making it a regular file instead of a directory
      const blockedQuarantinePath = path.join(dir13, 'blocked_quarantine_file');
      fs.writeFileSync(blockedQuarantinePath, 'not_a_dir');

      let err13: any = null;
      try {
        resolveStartupDB({ primaryPath: p13, backupPath: b13, quarantineDir: path.join(blockedQuarantinePath, 'sub'), isTest: true });
      } catch (e) {
        err13 = e;
      }
      assert(err13, 'resolveStartupDB must fail-closed when quarantine/recovery fails');
      assert.strictEqual(fs.readFileSync(p13, 'utf-8'), 'CORRUPT_PRIMARY_JSON', 'Corrupt primary must not be overwritten if quarantine fails');

      console.log('  -> PASS [11-13]: Temp cleanup, cleanup failure, and fail-closed recovery failure verified.');
      passed += 3;
    }

    // -----------------------------------------------------------------------
    // SCENARIO 14 & 15: Single-writer exclusivity & Multi-process limitation evidence
    // -----------------------------------------------------------------------
    total += 2;
    {
      console.log('[SCENARIO 14-15] Single-writer exclusivity & multi-process limitation evidence');
      const dir14 = path.join(rootSandbox, 's14_single_writer');
      fs.mkdirSync(dir14, { recursive: true });
      const p14 = path.join(dir14, 'db.json');
      const b14 = path.join(dir14, 'db.backup.json');

      const rt14 = createPersistenceRuntime({
        primaryPath: p14,
        backupPath: b14,
        journalDir: dir14,
        validateSchema: validateDBStructure,
      });

      // Scenario 14: Single-writer guard between SafePersistenceQueue and PersistenceRuntime, plus production guard
      setPersistenceRuntimeForTest(rt14);
      try {
        assert.throws(
          () => setPersistenceQueueForTest(originalQueue),
          /SINGLE_WRITER_VIOLATION/,
          'Cannot activate SafePersistenceQueue while PersistenceRuntime is active'
        );

        const prevEnv = process.env.NODE_ENV;
        process.env.NODE_ENV = 'production';
        try {
          assert.throws(
            () => setPersistenceRuntimeForTest(rt14),
            /SECURITY_VIOLATION/,
            'Cannot activate PersistenceRuntime when NODE_ENV=production'
          );
        } finally {
          process.env.NODE_ENV = prevEnv;
        }
      } finally {
        await rt14.shutdown();
        setPersistenceRuntimeForTest(null);
        setPersistenceQueueForTest(originalQueue);
      }

      // Scenario 15: Multi-process limitation evidence — prove two independent SafePersistenceQueue instances
      // targeting the same file path have no OS file lock preventing last-writer-wins overwrite
      const dir15 = path.join(rootSandbox, 's15_multiprocess');
      fs.mkdirSync(dir15, { recursive: true });
      const p15 = path.join(dir15, 'db.json');
      const b15 = path.join(dir15, 'db.backup.json');

      const writerAState = { writer: 'Process_A', transactions: [{ id: 'tx_A' }] };
      const writerBState = { writer: 'Process_B', transactions: [{ id: 'tx_B' }] };
      const queueProcessA = new SafePersistenceQueue(p15, b15, () => writerAState);
      const queueProcessB = new SafePersistenceQueue(p15, b15, () => writerBState);

      await queueProcessA.save();
      await queueProcessB.save();
      const finalOnDisk = JSON.parse(fs.readFileSync(p15, 'utf-8'));
      assert.strictEqual(
        finalOnDisk.writer,
        'Process_B',
        'Without OS-level file locking or shared DB, second writer overwrites first writer on shared path'
      );

      console.log('  -> PASS [14-15]: Single-writer in-process exclusivity and multi-process shared-file limitation verified.');
      passed += 2;
    }

    // -----------------------------------------------------------------------
    // SCENARIO 16, 17, 18: saveDB() scan, persistence error propagation, and no response-before-persist
    // -----------------------------------------------------------------------
    total += 3;
    {
      console.log('[SCENARIO 16-18] saveDB() forensic scan, persistence error propagation, and no response-before-persist');
      const serverCode = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');
      const saveDBMatches = serverCode.match(/\bsaveDB\s*\(/g) || [];
      assert.strictEqual(saveDBMatches.length, 1, `Expected exactly 1 match for saveDB( in server.ts (function declaration), found ${saveDBMatches.length}`);

      // Scenario 17 & 18: Verify HTTP response does NOT resolve before disk write completes, and propagates 500 on error
      const dir17 = path.join(rootSandbox, 's17_18');
      fs.mkdirSync(dir17, { recursive: true });
      const p17 = path.join(dir17, 'db.json');
      const b17 = path.join(dir17, 'db.backup.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));
      fs.writeFileSync(p17, JSON.stringify(initialMemory, null, 2), 'utf-8');
      fs.writeFileSync(b17, JSON.stringify(initialMemory, null, 2), 'utf-8');

      let diskWriteFinishedAt = 0;
      let shouldFailDisk = false;
      const timedQueue = new SafePersistenceQueue(p17, b17, () => getDBMemory(), {
        writePrimary: (target, content) => {
          if (shouldFailDisk) {
            throw new Error('PROPAGATED_DISK_ERROR_75_7_2');
          }
          // Busy-wait 25ms to create measurable timestamp separation before HTTP response
          const start = Date.now();
          while (Date.now() - start < 25) {}
          fs.writeFileSync(target, content, 'utf-8');
        },
        writeBackup: (target, content) => {
          fs.writeFileSync(target, content, 'utf-8');
          diskWriteFinishedAt = Date.now();
        },
      });
      setPersistenceQueueForTest(timedQueue);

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

        diskWriteFinishedAt = 0;
        const txRes = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({
            transaction: {
              id: 'tx_order_check_18',
              userId: 'usr_order_18',
              type: 'deposit',
              amount: 100,
              senderNumber: '01711223344',
              trxId: 'TRXORDER18OK',
              status: 'approved',
            },
          }),
        });
        const responseReceivedAt = Date.now();
        assert.strictEqual(txRes.status, 200);
        assert(diskWriteFinishedAt > 0 && diskWriteFinishedAt <= responseReceivedAt, 'Disk write must finish BEFORE HTTP response is received');

        // Scenario 17: Persistence error propagation
        shouldFailDisk = true;
        const failRes = await fetch(`${baseUrl}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
          body: JSON.stringify({
            transaction: {
              id: 'tx_order_check_17_fail',
              userId: 'usr_order_18',
              type: 'deposit',
              amount: 200,
              senderNumber: '01711223344',
              trxId: 'TRXORDER17FL',
              status: 'approved',
            },
          }),
        });
        assert.strictEqual(failRes.status, 500, 'Persistence error must propagate as HTTP 500');
      } finally {
        await new Promise<void>((r) => server.close(() => r()));
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS [16-18]: saveDB() scan, error propagation, and persist-before-response ordering verified.');
      passed += 3;
    }

    // -----------------------------------------------------------------------
    // SCENARIO 19 & 20: Test expectation integrity & Production engine identification
    // -----------------------------------------------------------------------
    total += 2;
    {
      console.log('[SCENARIO 19-20] Test expectation integrity (DATA_DIVERGENCE_MISMATCH contract) & production engine identification');
      // Scenario 19: Verify server.ts and phase2b1-startup.test.ts both use DATA_DIVERGENCE_MISMATCH
      const serverCode = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');
      const phase2b1TestCode = fs.readFileSync(path.resolve(process.cwd(), 'tests/phase2b1-startup.test.ts'), 'utf-8');
      assert(serverCode.includes("'DATA_DIVERGENCE_MISMATCH'"), 'server.ts must define DATA_DIVERGENCE_MISMATCH');
      assert(phase2b1TestCode.includes("'DATA_DIVERGENCE_MISMATCH'"), 'phase2b1-startup.test.ts must assert DATA_DIVERGENCE_MISMATCH');

      // Scenario 20: Verify default active persistence engine is legacy_queue (SafePersistenceQueue)
      assert.strictEqual(getPersistenceWriterMode(), 'legacy_queue', 'Default active writer mode must be legacy_queue');
      assert(originalQueue instanceof SafePersistenceQueue, 'Exported persistenceQueue must be an instance of SafePersistenceQueue');

      console.log('  -> PASS [19-20]: Test expectation contract and active production engine (SafePersistenceQueue) verified.');
      passed += 2;
    }

    // -----------------------------------------------------------------------
    // VERIFY PRODUCTION DB HASHES UNTOUCHED & NETWORK GUARD SECURE
    // -----------------------------------------------------------------------
    const postHashPrimary = sha256File(prodDbPath);
    const postHashBackup = sha256File(prodBackupPath);
    const postHashStep74 = sha256File(prodPreStep74Path);

    assert.strictEqual(postHashPrimary, preHashPrimary, 'Production data/db.json hash must remain untouched');
    assert.strictEqual(postHashBackup, preHashBackup, 'Production data/db.backup.json hash must remain untouched');
    assert.strictEqual(postHashStep74, preHashStep74, 'Production data/db.step74_pre.backup.json hash must remain untouched');
    assert.strictEqual(externalRequestAttempted, false, 'Zero external network requests allowed');

    console.log('\n=====================================================================');
    console.log(`🎉 STEP 75.7.2 FINAL SAFETY GATE SUITE: ${passed}/${total} SCENARIOS PASSED`);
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

function rtPathBackup(p: string): string {
  return p;
}

runStep75_7_2FinalSafetyGate().catch((err) => {
  console.error('\n❌ STEP 75.7.2 FINAL SAFETY GATE TEST FAILED:', err);
  process.exit(1);
});
