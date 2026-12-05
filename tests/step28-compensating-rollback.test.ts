import assert from 'assert';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  atomicPersistSync,
  SafePersistenceQueue,
  validateDBStructure,
  atomicWriteFileSync,
} from '../src/server/dbPersistence.js';

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function assertPathSafety(targetPath: string) {
  const prodDataDir = path.resolve(process.cwd(), 'data');
  const prodPrimary = path.resolve(prodDataDir, 'db.json');
  const prodBackup = path.resolve(prodDataDir, 'db.backup.json');

  const resolved = path.resolve(targetPath);
  if (resolved === prodPrimary || resolved === prodBackup) {
    throw new Error(`SECURITY_VIOLATION: Test runner attempted to access production file: ${resolved}`);
  }
  const rel = path.relative(prodDataDir, resolved);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error(`SECURITY_VIOLATION: Test runner attempted to access production data directory: ${resolved}`);
  }
}

function createSandbox(): string {
  const sandbox = path.join(process.cwd(), `tmp_test_step28_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  fs.mkdirSync(sandbox, { recursive: true });
  return sandbox;
}

function removeSandbox(sandbox: string): void {
  if (fs.existsSync(sandbox)) {
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {}
  }
}

const initialValidData = {
  users: [{ id: 'u1', username: 'GamerOne', balance: 500 }],
  sessions: [],
  matches: [{ id: 'm1', title: 'Solo Battle Royale', fee: 50 }],
  transactions: [],
  notifications: [],
  banners: [{ id: 'b-1', title: 'Initial Tournament Banner', active: true }],
  vouchers: [],
  settings: { appName: 'BD Esports MS' },
};

async function runStep28Tests() {
  console.log('=== BD ESPORTS MS: STEP 28 PERSISTENCE ENGINE COMPENSATING ROLLBACK TESTS ===\n');

  let passed = 0;
  let total = 0;

  // --------------------------------------------------------------------------
  // TEST 1: Primary write failure leaves both original files unchanged
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 1] Primary write failure leaves both original files completely unchanged');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      assertPathSafety(primaryPath);
      assertPathSafety(backupPath);

      const initialRaw = JSON.stringify(initialValidData, null, 2);
      fs.writeFileSync(primaryPath, initialRaw, 'utf-8');
      fs.writeFileSync(backupPath, initialRaw, 'utf-8');

      const mutatedData = {
        ...initialValidData,
        banners: [{ id: 'b-1', title: 'Mutated Banner That Must Fail', active: true }],
      };

      let caughtError: any = null;
      try {
        atomicPersistSync(primaryPath, backupPath, mutatedData, {
          writePrimary: () => {
            throw new Error('SIMULATED_PRIMARY_DISK_IO_FAILURE');
          },
        });
      } catch (err: any) {
        caughtError = err;
      }

      assert(caughtError, 'Expected atomicPersistSync to throw on primary write failure');
      assert(
        caughtError.message.includes('PRIMARY_PERSISTENCE_FAILED'),
        `Error message must include PRIMARY_PERSISTENCE_FAILED, got: ${caughtError.message}`
      );
      assert(
        caughtError.message.includes('SIMULATED_PRIMARY_DISK_IO_FAILURE'),
        `Error message must preserve root cause: ${caughtError.message}`
      );

      const primaryAfter = fs.readFileSync(primaryPath, 'utf-8');
      const backupAfter = fs.readFileSync(backupPath, 'utf-8');
      assert.strictEqual(primaryAfter, initialRaw, 'Primary file must remain unmodified');
      assert.strictEqual(backupAfter, initialRaw, 'Backup file must remain unmodified');
      assert.strictEqual(sha256(primaryAfter), sha256(backupAfter), 'Checksums must match');

      console.log('  -> PASS: Primary failure cleanly preserved original primary and backup files.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 2 & 3 & 4: Backup write failure triggers compensating restoration
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 2, 3, 4] Backup write failure triggers compensating restoration, matching byte-for-byte, rejecting caller');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      assertPathSafety(primaryPath);
      assertPathSafety(backupPath);

      const initialRaw = JSON.stringify(initialValidData, null, 2);
      fs.writeFileSync(primaryPath, initialRaw, 'utf-8');
      fs.writeFileSync(backupPath, initialRaw, 'utf-8');

      const initialHash = sha256(initialRaw);

      const mutatedData = {
        ...initialValidData,
        banners: [
          { id: 'b-1', title: 'Initial Tournament Banner', active: true },
          { id: 'b-2', title: 'New Banner That Will Fail Backup', active: true },
        ],
      };

      let caughtError: any = null;
      let primaryWasTemporarilyWritten = false;

      try {
        atomicPersistSync(primaryPath, backupPath, mutatedData, {
          writePrimary: (p, c) => {
            atomicWriteFileSync(p, c);
            primaryWasTemporarilyWritten = true;
          },
          writeBackup: () => {
            throw new Error('SIMULATED_BACKUP_WRITE_DISK_FULL');
          },
        });
      } catch (err: any) {
        caughtError = err;
      }

      assert(primaryWasTemporarilyWritten, 'Primary write stage must have completed first');
      assert(caughtError, 'Expected atomicPersistSync to reject on backup failure');
      assert(
        caughtError.message.includes('BACKUP_PERSISTENCE_FAILED_PRIMARY_RESTORED'),
        `Expected BACKUP_PERSISTENCE_FAILED_PRIMARY_RESTORED, got: ${caughtError.message}`
      );
      assert(
        caughtError.message.includes('SIMULATED_BACKUP_WRITE_DISK_FULL'),
        `Expected original backup error preserved, got: ${caughtError.message}`
      );

      // Verify that primary was compensated and matches backup byte-for-byte
      const primaryAfter = fs.readFileSync(primaryPath, 'utf-8');
      const backupAfter = fs.readFileSync(backupPath, 'utf-8');

      assert.strictEqual(primaryAfter, backupAfter, 'Primary and backup must match byte-for-byte after restoration');
      assert.strictEqual(sha256(primaryAfter), initialHash, 'Primary must match original pre-mutation hash');
      assert.strictEqual(sha256(backupAfter), initialHash, 'Backup must match original pre-mutation hash');

      console.log('  -> PASS: Compensating rollback restored primary from backup; disk parity 100% maintained.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 5: Restoration failure preserves both errors and emits critical diagnostics
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 5] Restoration failure preserves both errors with critical diagnostics');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      assertPathSafety(primaryPath);
      assertPathSafety(backupPath);

      const initialRaw = JSON.stringify(initialValidData, null, 2);
      fs.writeFileSync(primaryPath, initialRaw, 'utf-8');
      fs.writeFileSync(backupPath, initialRaw, 'utf-8');

      const mutatedData = {
        ...initialValidData,
        banners: [{ id: 'b-desync', title: 'Severe Fault Test', active: true }],
      };

      let caughtError: any = null;
      try {
        atomicPersistSync(primaryPath, backupPath, mutatedData, {
          writeBackup: () => {
            throw new Error('BACKUP_DEVICE_REMOVED');
          },
          writeRestore: () => {
            throw new Error('RESTORE_PRIMARY_EIO_HARDWARE_FAILURE');
          },
        });
      } catch (err: any) {
        caughtError = err;
      }

      assert(caughtError, 'Expected atomicPersistSync to throw on double failure');
      assert(
        caughtError.message.includes('CRITICAL_PERSISTENCE_DESYNC'),
        `Error must identify critical desync: ${caughtError.message}`
      );
      assert(
        caughtError.message.includes('BACKUP_DEVICE_REMOVED'),
        `Error must contain original backup failure: ${caughtError.message}`
      );
      assert(
        caughtError.message.includes('RESTORE_PRIMARY_EIO_HARDWARE_FAILURE'),
        `Error must contain restoration failure: ${caughtError.message}`
      );

      console.log('  -> PASS: Double failure accurately reported CRITICAL_PERSISTENCE_DESYNC with both diagnostics.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 6: Subsequent successful queued write works after a failed write
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 6] SafePersistenceQueue remains fully operational after a failed write');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      assertPathSafety(primaryPath);
      assertPathSafety(backupPath);

      const initialRaw = JSON.stringify(initialValidData, null, 2);
      fs.writeFileSync(primaryPath, initialRaw, 'utf-8');
      fs.writeFileSync(backupPath, initialRaw, 'utf-8');

      let currentData = { ...initialValidData };
      let failNextBackup = true;

      const queue = new SafePersistenceQueue(
        primaryPath,
        backupPath,
        () => currentData,
        {
          writeBackup: (p, c) => {
            if (failNextBackup) {
              throw new Error('TRANSIENT_BACKUP_LOCK_ERROR');
            }
            atomicWriteFileSync(p, c);
          },
        }
      );

      // Attempt 1: Mutate and save -> Should fail on backup and roll back primary
      currentData = {
        ...currentData,
        banners: [{ id: 'b-fail', title: 'Banner Attempt 1', active: true }],
      };

      let attempt1Error: any = null;
      try {
        await queue.save();
      } catch (err: any) {
        attempt1Error = err;
      }

      assert(attempt1Error, 'Queue save must reject on backup write failure');
      assert(
        attempt1Error.message.includes('BACKUP_PERSISTENCE_FAILED_PRIMARY_RESTORED'),
        `Attempt 1 error must report restored primary: ${attempt1Error.message}`
      );

      // Verify primary was restored to initial data
      const primaryAfterFail = fs.readFileSync(primaryPath, 'utf-8');
      const backupAfterFail = fs.readFileSync(backupPath, 'utf-8');
      assert.strictEqual(primaryAfterFail, initialRaw, 'Primary must be restored to initial state');
      assert.strictEqual(backupAfterFail, initialRaw, 'Backup must be initial state');

      // Attempt 2: Queue receives another save after transient failure resolved
      failNextBackup = false;
      const validMutatedData = {
        ...initialValidData,
        banners: [{ id: 'b-recovered', title: 'Banner Attempt 2 Succeeded', active: true }],
      };
      currentData = validMutatedData;

      const res2 = await queue.save();
      assert.strictEqual(res2.success, true, 'Subsequent save must succeed');
      assert.strictEqual(res2.primaryWritten, true, 'Primary written flag true');
      assert.strictEqual(res2.backupWritten, true, 'Backup written flag true');

      const primaryAfterSuccess = fs.readFileSync(primaryPath, 'utf-8');
      const backupAfterSuccess = fs.readFileSync(backupPath, 'utf-8');
      const parsedPrimary = JSON.parse(primaryAfterSuccess);
      const parsedBackup = JSON.parse(backupAfterSuccess);

      assert.strictEqual(parsedPrimary.banners[0].id, 'b-recovered');
      assert.strictEqual(parsedBackup.banners[0].id, 'b-recovered');
      assert.strictEqual(sha256(primaryAfterSuccess), sha256(backupAfterSuccess));

      console.log('  -> PASS: Queue seamlessly recovered and persisted subsequent write cleanly.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 7: Existing matching DB files still persist successfully with zero errors
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 7] Standard atomicPersistSync commits both primary and backup cleanly when healthy');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      assertPathSafety(primaryPath);
      assertPathSafety(backupPath);

      const initialRaw = JSON.stringify(initialValidData, null, 2);
      fs.writeFileSync(primaryPath, initialRaw, 'utf-8');
      fs.writeFileSync(backupPath, initialRaw, 'utf-8');

      const updateData = {
        ...initialValidData,
        settings: { appName: 'BD Esports MS - Production Grade' },
      };

      // Call production atomicPersistSync without hooks
      const result = atomicPersistSync(primaryPath, backupPath, updateData);
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.primaryWritten, true);
      assert.strictEqual(result.backupWritten, true);

      const primaryRaw = fs.readFileSync(primaryPath, 'utf-8');
      const backupRaw = fs.readFileSync(backupPath, 'utf-8');
      assert.strictEqual(primaryRaw, backupRaw);
      assert.strictEqual(sha256(primaryRaw), sha256(backupRaw));
      assert(primaryRaw.includes('BD Esports MS - Production Grade'));

      console.log('  -> PASS: Standard healthy persistence executed without issue.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 8: Safety check: Production DB paths are never touched
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 8] Production DB paths are never used by tests (assertPathSafety verified)');
    const prodDataDir = path.resolve(process.cwd(), 'data');
    const prodPrimary = path.resolve(prodDataDir, 'db.json');
    const prodBackup = path.resolve(prodDataDir, 'db.backup.json');

    let prodPrimaryCaught = false;
    try {
      assertPathSafety(prodPrimary);
    } catch (err: any) {
      if (err.message.includes('SECURITY_VIOLATION')) prodPrimaryCaught = true;
    }
    assert(prodPrimaryCaught, 'assertPathSafety must block production db.json');

    let prodBackupCaught = false;
    try {
      assertPathSafety(prodBackup);
    } catch (err: any) {
      if (err.message.includes('SECURITY_VIOLATION')) prodBackupCaught = true;
    }
    assert(prodBackupCaught, 'assertPathSafety must block production db.backup.json');

    console.log('  -> PASS: Production path safety assertions strictly enforced.');
    passed++;
  }

  console.log(`\n=== ALL STEP 28 TESTS PASSED: ${passed}/${total} ===\n`);
}

runStep28Tests().catch((err) => {
  console.error('\n❌ STEP 28 TEST SUITE FAILED:\n', err);
  process.exit(1);
});
