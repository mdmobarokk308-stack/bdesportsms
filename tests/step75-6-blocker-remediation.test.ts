process.env.NODE_ENV = 'test';

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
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
} from '../server';
import { SafePersistenceQueue, cleanDanglingTempFiles, validateDBStructure } from '../src/server/dbPersistence';
import { StagedPersistenceEngine, SequentialPersistenceQueue, FileSystem } from '../src/server/stagedPersistence';
import { StagedPersistenceAdapter, AdapterState } from '../src/server/stagedPersistenceAdapter';
import { PersistenceRecoveryJournal, CommitStatus } from '../src/server/persistenceRecoveryJournal';
import { createPersistenceRuntime } from '../src/server/persistenceRuntime';

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runStep75_6RemediationTests() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — STEP 75.6 ISOLATED PERSISTENCE BLOCKER REMEDIATION');
  console.log('=====================================================================\n');

  const prodDbPath = path.resolve(process.cwd(), 'data/db.json');
  const prodBackupPath = path.resolve(process.cwd(), 'data/db.backup.json');
  const prodPreStep74Path = path.resolve(process.cwd(), 'data/db.step74_pre.backup.json');

  const preHashPrimary = sha256File(prodDbPath);
  const preHashBackup = sha256File(prodBackupPath);
  const preHashStep74 = sha256File(prodPreStep74Path);

  const rootSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports-step75-6-'));
  let passed = 0;
  let total = 0;

  try {
    // -----------------------------------------------------------------------
    // TEST 1: Backup Failure Compensating Rollback in StagedPersistenceEngine
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 1] StagedPersistenceEngine compensating rollback restores primary on backup failure');
      const dir = path.join(rootSandbox, 't1');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      const initialData = { version: 1, users: [{ id: 'u1' }] };
      fs.writeFileSync(pPath, JSON.stringify(initialData, null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(initialData, null, 2), 'utf-8');
      const initialHash = sha256File(pPath);

      let failBackupWrite = true;
      const customFs: FileSystem = {
        writeFile: async (p, d, o) => {
          if (failBackupWrite && path.basename(p).startsWith('.db.backup.json')) {
            throw new Error('SIMULATED_BACKUP_DISK_FULL');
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

      let caught: any = null;
      try {
        await adapter.commit({ version: 2, users: [{ id: 'u1' }, { id: 'u2' }] });
      } catch (err) {
        caught = err;
      }

      assert(caught, 'Must throw on backup failure');
      assert(caught.message.includes('BACKUP_PERSISTENCE_FAILED_PRIMARY_RESTORED'), `Unexpected error: ${caught.message}`);
      assert.strictEqual(caught.primaryRestored, true, 'Primary must be marked restored');
      assert.strictEqual(caught.diverged, false, 'Must not be diverged when primary was restored');
      assert.strictEqual(adapter.isDiverged(), false, 'Adapter must remain usable after compensated rollback');
      assert.strictEqual(adapter.getState(), AdapterState.READY, 'Adapter state must return to READY');
      assert.strictEqual(sha256File(pPath), initialHash, 'Primary hash must match pre-commit state');
      assert.strictEqual(sha256File(bPath), initialHash, 'Backup hash must match pre-commit state');
      assert(!fs.existsSync(path.join(dir, '.persistence_journal.json')), 'Journal must be cleaned after compensated rollback');

      // Verify subsequent commit succeeds once backup fault clears
      failBackupWrite = false;
      await adapter.commit({ version: 3, users: [{ id: 'u1' }, { id: 'u3' }] });
      assert.strictEqual(JSON.parse(fs.readFileSync(pPath, 'utf-8')).version, 3);
      assert.strictEqual(sha256File(pPath), sha256File(bPath));

      console.log('  -> PASS: Compensating rollback maintained byte-for-byte parity and cleared journal.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 2: Fail-Closed Divergence Halt on Uncompensated Backup Failure
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 2] Uncompensated backup failure locks engine/queue/adapter/runtime in fail-closed DIVERGENCE_HALT');
      const dir = path.join(rootSandbox, 't2');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      // Block backup rename with a directory so primary succeeds and backup fails
      fs.mkdirSync(bPath, { recursive: true });

      const runtime = createPersistenceRuntime({
        primaryPath: pPath,
        backupPath: bPath,
        journalDir: dir,
      });

      const p1 = runtime.commit({ seq: 1 });
      const p2 = runtime.commit({ seq: 2 });

      let err1: any = null;
      let err2: any = null;
      try {
        await p1;
      } catch (e) {
        err1 = e;
      }
      try {
        await p2;
      } catch (e) {
        err2 = e;
      }

      assert(err1, 'First commit must fail on backup rename');
      assert(err2, 'Queued second commit must be aborted due to divergence halt');
      assert(err2.message.includes('PERSISTENCE_DIVERGENCE_HALT'), `Second commit must fail with PERSISTENCE_DIVERGENCE_HALT, got: ${err2.message}`);
      assert.strictEqual(runtime.isDiverged(), true, 'Runtime must report isDiverged() === true');
      assert.strictEqual(runtime.getState(), AdapterState.DIVERGED, 'Runtime state must be AdapterState.DIVERGED');

      // Subsequent commit attempt must also immediately reject with PERSISTENCE_DIVERGENCE_HALT
      let err3: any = null;
      try {
        await runtime.commit({ seq: 3 });
      } catch (e) {
        err3 = e;
      }
      assert(err3 && err3.message.includes('PERSISTENCE_DIVERGENCE_HALT'), 'Future commits must fail closed after divergence');

      // Primary must still have seq: 1 (not overwritten by seq: 2 or seq: 3)
      assert.strictEqual(JSON.parse(fs.readFileSync(pPath, 'utf-8')).seq, 1);

      console.log('  -> PASS: Divergence immediately halted queue and blocked all subsequent commits.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 3: Pre-Intent Schema Validation & Journal Update Failure Propagation
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 3] Pre-intent schema validation & fail-closed journal update failure propagation');
      const dir = path.join(rootSandbox, 't3');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');
      const journalFile = path.join(dir, '.persistence_journal.json');

      const runtime = createPersistenceRuntime({
        primaryPath: pPath,
        backupPath: bPath,
        journalDir: dir,
        validateSchema: validateDBStructure,
      });

      // 3a: Invalid payload rejected BEFORE writing journal intent
      let valErr: any = null;
      try {
        await runtime.commit({ users: 'NOT_AN_ARRAY' });
      } catch (e) {
        valErr = e;
      }
      assert(valErr, 'Invalid schema must be rejected');
      assert(!fs.existsSync(journalFile), 'Invalid schema must not leave a journal file on disk');
      const statusAfterInvalid = await runtime.getRecoveryStatus({ strictCorruptJournal: true });
      assert.strictEqual(statusAfterInvalid.action, 'NONE', 'Recovery status must remain NONE after rejected validation');

      // 3b: Simulate journal update failure after primary rename
      const dir3b = path.join(rootSandbox, 't3b');
      fs.mkdirSync(dir3b, { recursive: true });
      const pPath3b = path.join(dir3b, 'db.json');
      const bPath3b = path.join(dir3b, 'db.backup.json');
      const jPath3b = path.join(dir3b, '.persistence_journal.json');

      const customFs3b: FileSystem = {
        writeFile: (p, d, o) => fs.promises.writeFile(p, d, o as any),
        exists: (p) => Promise.resolve(fs.existsSync(p)),
        unlink: (p) => fs.promises.unlink(p),
        mkdir: (p, o) => fs.promises.mkdir(p, o),
        rename: async (o, n) => {
          await fs.promises.rename(o, n);
          if (n === pPath3b) {
            // Corrupt/remove the journal entry right before updateStatus(PRIMARY_DONE) runs
            if (fs.existsSync(jPath3b)) {
              fs.unlinkSync(jPath3b);
            }
          }
        },
      };

      const runtime3b = createPersistenceRuntime({
        primaryPath: pPath3b,
        backupPath: bPath3b,
        journalDir: dir3b,
        injectedFs: customFs3b,
      });

      let journalUpdateErr: any = null;
      try {
        await runtime3b.commit({ users: [] });
      } catch (e) {
        journalUpdateErr = e;
      }
      assert(journalUpdateErr, 'Journal update failure after primary rename must not be swallowed');
      assert(journalUpdateErr.message.includes('Journal update failed'), `Expected journal update error, got: ${journalUpdateErr.message}`);
      assert.strictEqual(runtime3b.isDiverged(), true, 'Adapter must lock in diverged state when journal update fails after rename');
      assert.strictEqual(runtime3b.getState(), AdapterState.DIVERGED);

      console.log('  -> PASS: Schema validated pre-intent and journal update errors fail closed.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 4: Corrupt & Unresolved Journal Fail-Closed Startup Verification
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 4] Startup recovery fails closed on corrupt or unresolved recovery journal');
      const dir = path.join(rootSandbox, 't4');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');
      const jPath = path.join(dir, '.persistence_journal.json');

      const validContent = JSON.stringify({ users: [{ id: 'u1' }], matches: [], transactions: [] }, null, 2);
      fs.writeFileSync(pPath, validContent, 'utf-8');
      fs.writeFileSync(bPath, validContent, 'utf-8');

      // 4a: Corrupt journal file on disk
      fs.writeFileSync(jPath, '{CORRUPT_JOURNAL_JSON', 'utf-8');
      const journal = new PersistenceRecoveryJournal(dir);
      assert.strictEqual(await journal.isJournalCorrupt(), true, 'isJournalCorrupt() must detect malformed JSON');
      const strictDecision = await journal.analyzeRecovery(pPath, bPath, { strictCorruptJournal: true });
      assert.strictEqual(strictDecision.action, 'AMBIGUOUS_ERROR', 'strictCorruptJournal must return AMBIGUOUS_ERROR');

      let startupCorruptJournalErr: any = null;
      try {
        resolveStartupDB({ primaryPath: pPath, backupPath: bPath, journalDir: dir, isTest: true });
      } catch (e) {
        startupCorruptJournalErr = e;
      }
      assert(
        startupCorruptJournalErr instanceof FatalStartupError && startupCorruptJournalErr.code === 'CORRUPT_RECOVERY_JOURNAL',
        `Expected FatalStartupError(CORRUPT_RECOVERY_JOURNAL), got: ${startupCorruptJournalErr}`
      );

      // 4b: Unresolved INIT journal entry on disk
      await journal.writeIntent('tx-unresolved-1', { users: [{ id: 'u2_uncommitted' }] });
      let startupUnresolvedJournalErr: any = null;
      try {
        resolveStartupDB({ primaryPath: pPath, backupPath: bPath, journalDir: dir, isTest: true });
      } catch (e) {
        startupUnresolvedJournalErr = e;
      }
      assert(
        startupUnresolvedJournalErr instanceof FatalStartupError && startupUnresolvedJournalErr.code === 'UNRESOLVED_RECOVERY_JOURNAL',
        `Expected FatalStartupError(UNRESOLVED_RECOVERY_JOURNAL), got: ${startupUnresolvedJournalErr}`
      );

      // 4c: Once journal is cleared, resolveStartupDB succeeds with zero writes
      await journal.clear();
      const resolved = resolveStartupDB({ primaryPath: pPath, backupPath: bPath, journalDir: dir, isTest: true });
      assert.strictEqual(resolved.data.users[0].id, 'u1');

      console.log('  -> PASS: Corrupt and unresolved journals halt startup fail-closed without touching DB files.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 5: Single-Writer Exclusivity Guard & Test-Mode Production Path Guard
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 5] Single-writer exclusivity guard & production path protection in test mode');
      const dir = path.join(rootSandbox, 't5');
      fs.mkdirSync(dir, { recursive: true });

      // 5a: PersistenceRuntime must reject production data/ directory in test mode
      let prodPathBlocked = false;
      try {
        createPersistenceRuntime({
          primaryPath: prodDbPath,
          backupPath: prodBackupPath,
          journalDir: path.dirname(prodDbPath),
        });
      } catch (e: any) {
        if (e.message.includes('SECURITY_VIOLATION')) {
          prodPathBlocked = true;
        }
      }
      assert(prodPathBlocked, 'createPersistenceRuntime must block production data directory in test mode');

      // 5b: Default writer mode must be legacy_queue
      assert.strictEqual(getPersistenceWriterMode(), 'legacy_queue');

      // 5c: Activating isolated runtime in test mode blocks setting SafePersistenceQueue simultaneously
      const sandboxRuntime = createPersistenceRuntime({
        primaryPath: path.join(dir, 'db.json'),
        backupPath: path.join(dir, 'db.backup.json'),
        journalDir: dir,
      });

      setPersistenceRuntimeForTest(sandboxRuntime);
      assert.strictEqual(getPersistenceWriterMode(), 'isolated_runtime');

      let dualWriterBlocked = false;
      try {
        setPersistenceQueueForTest(new SafePersistenceQueue(path.join(dir, 'db.json'), path.join(dir, 'db.backup.json'), () => ({})));
      } catch (e: any) {
        if (e.message.includes('SINGLE_WRITER_VIOLATION')) {
          dualWriterBlocked = true;
        }
      }
      assert(dualWriterBlocked, 'Must block setting SafePersistenceQueue while isolated PersistenceRuntime is active');

      // Reset back to legacy_queue
      setPersistenceRuntimeForTest(null);
      assert.strictEqual(getPersistenceWriterMode(), 'legacy_queue');

      // 5d: Verify cleanDanglingTempFiles removes both .tmp. and .staged. files
      fs.writeFileSync(path.join(dir, 'db.json'), '{}');
      fs.writeFileSync(path.join(dir, '.db.json.tmp.111'), '{}');
      fs.writeFileSync(path.join(dir, '.db.json.staged.222'), '{}');
      const cleanedCount = cleanDanglingTempFiles(dir);
      assert.strictEqual(cleanedCount, 2, 'Must clean both .tmp. and .staged. temp files');
      assert(fs.existsSync(path.join(dir, 'db.json')), 'Legitimate db.json must remain');

      console.log('  -> PASS: Single-writer exclusivity, test path guard, and .staged. temp cleanup verified.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 6: Awaited Persistence & Pre-Mutation Rollback Across Remediated HTTP Routes
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 6] Remediated HTTP routes await saveDBAsync and roll back in-memory state on persistence failure');
      const dir = path.join(rootSandbox, 't6');
      fs.mkdirSync(dir, { recursive: true });
      const pPath = path.join(dir, 'db.json');
      const bPath = path.join(dir, 'db.backup.json');

      const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));
      fs.writeFileSync(pPath, JSON.stringify(initialMemory, null, 2), 'utf-8');
      fs.writeFileSync(bPath, JSON.stringify(initialMemory, null, 2), 'utf-8');

      let failNextWrite = false;
      const controlledQueue = new SafePersistenceQueue(pPath, bPath, () => getDBMemory(), {
        writePrimary: (target, content) => {
          if (failNextWrite) {
            throw new Error('SIMULATED_DISK_WRITE_FAILURE');
          }
          fs.writeFileSync(target, content, 'utf-8');
        },
      });
      setPersistenceQueueForTest(controlledQueue);

      const server = await startServer(0);
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        // 1. Obtain Owner token (succeeds when disk is healthy)
        const pinRes = await fetch(`${baseUrl}/api/admin/verify-pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '7788' }),
        });
        const pinData = await pinRes.json();
        assert.strictEqual(pinRes.status, 200);
        assert.strictEqual(pinData.success, true);
        const ownerToken = pinData.token;

        // 2. Inject disk write failure and test POST /api/settings rollback
        const bkashBefore = getDBMemory().settings.bkashNumber;
        failNextWrite = true;
        const setRes = await fetch(`${baseUrl}/api/settings`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({ settings: { bkashNumber: '01900000000' } }),
        });
        assert.strictEqual(setRes.status, 500, 'POST /api/settings must return 500 on persistence failure');
        assert.strictEqual(getDBMemory().settings.bkashNumber, bkashBefore, 'Settings must roll back in memory on failure');

        // 3. Test POST /api/matches rollback on persistence failure
        const matchCountBefore = getDBMemory().matches.length;
        const matchRes = await fetch(`${baseUrl}/api/matches`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({ match: { id: 'm_fail_75_6', title: 'Should Rollback Match' } }),
        });
        assert.strictEqual(matchRes.status, 500, 'POST /api/matches must return 500 on persistence failure');
        assert.strictEqual(getDBMemory().matches.length, matchCountBefore, 'Matches must roll back in memory on failure');

        // 4. Test POST /api/notifications rollback on persistence failure
        const notifCountBefore = (getDBMemory().notifications || []).length;
        const notifRes = await fetch(`${baseUrl}/api/notifications`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({ notification: { id: 'n_fail_75_6', title: 'Fail', message: 'Fail' } }),
        });
        assert.strictEqual(notifRes.status, 500, 'POST /api/notifications must return 500 on persistence failure');
        assert.strictEqual((getDBMemory().notifications || []).length, notifCountBefore, 'Notifications must roll back in memory on failure');

        // 5. Test POST /api/auth/register rollback on persistence failure
        const userCountBefore = (getDBMemory().users || []).length;
        const regRes = await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'rollback_user_756', password: 'Password123!' }),
        });
        assert.strictEqual(regRes.status, 500, 'POST /api/auth/register must return 500 on persistence failure');
        assert.strictEqual((getDBMemory().users || []).length, userCountBefore, 'Users must roll back in memory on failure');

        // 6. Restore disk health and verify POST /api/matches succeeds and persists to disk before response
        failNextWrite = false;
        const matchOkRes = await fetch(`${baseUrl}/api/matches`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({ match: { id: 'm_ok_75_6', title: 'Durably Persisted Match' } }),
        });
        assert.strictEqual(matchOkRes.status, 200);
        const persistedDisk = JSON.parse(fs.readFileSync(pPath, 'utf-8'));
        assert(persistedDisk.matches.some((m: any) => m.id === 'm_ok_75_6'), 'Match must be durably written to disk before HTTP 200');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        setPersistenceQueueForTest(originalQueue);
        setDBMemory(initialMemory);
      }

      console.log('  -> PASS: All remediated HTTP routes await persistence and atomically roll back RAM on failure.');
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
    console.log(`🎉 STEP 75.6 BLOCKER REMEDIATION SUITE: ${passed}/${total} PASSED`);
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

runStep75_6RemediationTests().catch((err) => {
  console.error('\n❌ STEP 75.6 REMEDIATION TEST FAILED:', err);
  process.exit(1);
});
