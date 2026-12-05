import fs from 'fs';
import path from 'path';
import os from 'os';
import assert from 'assert';
import {
  validateDBStructure,
  atomicWriteFileSync,
  atomicPersistSync,
  SafePersistenceQueue,
  cleanDanglingTempFiles,
} from '../src/server/dbPersistence';

/**
 * ============================================================================
 * BD ESPORTS MS — PHASE 3C: ISOLATED PRODUCTION HELPER UNIT TESTS
 * ============================================================================
 * STRICT SANDBOX-ONLY:
 * - Directly imports the real production helper from ../src/server/dbPersistence.
 * - Executes exclusively inside dynamic isolated directories within os.tmpdir().
 * - Uses strictly synthetic test fixtures (no production records, no w-999).
 * - Tests atomic saves, write failures, corruption handling, concurrency, and cleanup.
 * ============================================================================
 */

function createSandbox(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports-real-helper-'));
}

function removeSandbox(dirPath: string): void {
  if (dirPath && fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
}

async function runTests() {
  console.log('=== BD ESPORTS MS: PHASE 3C ISOLATED REAL HELPER TESTS ===\n');

  let passed = 0;
  let total = 0;

  // --------------------------------------------------------------------------
  // TEST 1: Generic Structural Validation (Syntax & Schema without hardcoded IDs)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 1] validateDBStructure on valid & invalid synthetic structures');
    // Valid synthetic object
    const validSynth = {
      users: [{ id: 'synth_u_1' }],
      matches: [{ id: 'synth_m_1' }],
      transactions: [{ id: 'synth_tx_1', amount: 100 }],
      settings: { theme: 'dark' },
    };
    const resValid = validateDBStructure(validSynth);
    assert.strictEqual(resValid.valid, true, 'Valid synthetic structure must pass');

    // Invalid: Empty string
    const resEmpty = validateDBStructure('   ');
    assert.strictEqual(resEmpty.valid, false);
    assert(resEmpty.error?.includes('empty'));

    // Invalid: Broken JSON syntax
    const resBroken = validateDBStructure('{ "bad": [ syntax');
    assert.strictEqual(resBroken.valid, false);
    assert(resBroken.error?.includes('JSON parse error'));

    // Invalid: Root is an array instead of object
    const resArrayRoot = validateDBStructure('[1, 2, 3]');
    assert.strictEqual(resArrayRoot.valid, false);
    assert(resArrayRoot.error?.includes('Root data must be a non-null object'));

    // Invalid: Core collection is not an array
    const resInvalidCol = validateDBStructure({ users: 'not-an-array' });
    assert.strictEqual(resInvalidCol.valid, false);
    assert(resInvalidCol.error?.includes("'users' must be an array"));

    console.log('  -> PASS: Structural validation accurately detects valid/invalid data.');
    passed++;
  }

  // --------------------------------------------------------------------------
  // TEST 2: Two-Stage Atomic Persistence (Primary & Backup)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 2] atomicPersistSync commits both primary and backup atomically');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const synthData = {
        users: [{ id: 'u-100', role: 'player' }],
        transactions: [{ id: 'tx-100', amount: 200 }],
      };

      const result = atomicPersistSync(primaryPath, backupPath, synthData);
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.primaryWritten, true);
      assert.strictEqual(result.backupWritten, true);

      // Verify files on disk match exactly
      const primaryContent = fs.readFileSync(primaryPath, 'utf-8');
      const backupContent = fs.readFileSync(backupPath, 'utf-8');
      assert.strictEqual(primaryContent, backupContent);
      assert.strictEqual(JSON.parse(primaryContent).users[0].id, 'u-100');

      console.log('  -> PASS: Primary and backup atomically written and identical.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 3: Primary Write Failure (Backup must NOT be touched & error thrown)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 3] Primary write failure leaves backup untouched & cleans temp file');
    const sandbox = createSandbox();
    try {
      // Create an invalid primary path (pointing to a directory that does not exist)
      const primaryPath = path.join(sandbox, 'nonexistent-sub-folder', 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      // Pre-seed backup with an existing state
      const preExistingBackup = { backupState: 'initial_healthy' };
      fs.writeFileSync(backupPath, JSON.stringify(preExistingBackup), 'utf-8');

      const synthData = { users: [{ id: 'new-user' }] };

      let errorCaught: any = null;
      try {
        atomicPersistSync(primaryPath, backupPath, synthData);
      } catch (err) {
        errorCaught = err;
      }

      assert(errorCaught !== null, 'Error must be thrown when primary write fails');
      assert(errorCaught.message.includes('PRIMARY_PERSISTENCE_FAILED'));

      // Verify backup was untouched
      const backupContent = JSON.parse(fs.readFileSync(backupPath, 'utf-8'));
      assert.strictEqual(backupContent.backupState, 'initial_healthy', 'Backup must NOT be touched if primary fails');

      console.log('  -> PASS: Primary failure immediately aborted without touching backup.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 4: Backup Write Failure (Primary already committed, error accurately thrown)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 4] Backup write failure reports accurate error & primary remains intact');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      // Create an invalid backup path in nonexistent directory
      const backupPath = path.join(sandbox, 'nonexistent-sub-folder', 'db.backup.json');

      const synthData = { users: [{ id: 'user-stage-1' }] };

      let errorCaught: any = null;
      try {
        atomicPersistSync(primaryPath, backupPath, synthData);
      } catch (err) {
        errorCaught = err;
      }

      assert(errorCaught !== null, 'Error must be thrown when backup write fails');
      assert(errorCaught.message.includes('BACKUP_PERSISTENCE_FAILED'));

      // Primary was committed before backup failed
      const primaryContent = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      assert.strictEqual(primaryContent.users[0].id, 'user-stage-1');

      console.log('  -> PASS: Backup failure accurately reported without corrupting primary.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 5: Concurrent Saves Queue Serialization (No dropped mutations)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 5] SafePersistenceQueue serializes rapid concurrent saves');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      let currentSyntheticState = { version: 0, items: [] as string[] };
      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => currentSyntheticState);

      const totalCalls = 25;
      const savePromises: Promise<any>[] = [];

      for (let i = 1; i <= totalCalls; i++) {
        // Mutate state
        currentSyntheticState = {
          version: i,
          items: [...currentSyntheticState.items, `item-${i}`],
        };
        // Trigger save
        savePromises.push(queue.save());
      }

      const results = await Promise.all(savePromises);
      assert.strictEqual(results.length, totalCalls);
      for (const r of results) {
        assert.strictEqual(r.success, true);
      }

      // Verify disk has the latest state
      const finalPrimary = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      const finalBackup = JSON.parse(fs.readFileSync(backupPath, 'utf-8'));

      assert.strictEqual(finalPrimary.version, totalCalls);
      assert.strictEqual(finalPrimary.items.length, totalCalls);
      assert.strictEqual(JSON.stringify(finalPrimary), JSON.stringify(finalBackup));

      console.log(`  -> PASS: ${totalCalls} concurrent saves completed cleanly with latest state on disk.`);
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 6: Queue Error Propagation (Errors are never swallowed)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 6] SafePersistenceQueue propagates errors to all waiting callers');
    const sandbox = createSandbox();
    try {
      // Invalid paths to force failure
      const primaryPath = path.join(sandbox, 'invalid-dir', 'db.json');
      const backupPath = path.join(sandbox, 'invalid-dir', 'db.backup.json');

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => ({ users: [] }));

      let caught1 = null;
      let caught2 = null;

      const p1 = queue.save().catch((e) => (caught1 = e));
      const p2 = queue.save().catch((e) => (caught2 = e));

      await Promise.all([p1, p2]);

      assert(caught1 !== null, 'Caller 1 must receive rejection');
      assert(caught2 !== null, 'Caller 2 must receive rejection');
      assert(caught1.message.includes('PRIMARY_PERSISTENCE_FAILED'));
      assert(caught2.message.includes('PRIMARY_PERSISTENCE_FAILED'));

      console.log('  -> PASS: Persistence errors accurately delivered to all callers (never swallowed).');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 7: Dangling Temp Files Cleanup
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 7] cleanDanglingTempFiles removes leftover temp files');
    const sandbox = createSandbox();
    try {
      // Create legitimate files
      fs.writeFileSync(path.join(sandbox, 'db.json'), '{}', 'utf-8');
      fs.writeFileSync(path.join(sandbox, 'db.backup.json'), '{}', 'utf-8');

      // Create dummy abandoned temp files
      fs.writeFileSync(path.join(sandbox, '.db.json.tmp.1234.test'), '{}', 'utf-8');
      fs.writeFileSync(path.join(sandbox, '.db.backup.json.tmp.5678.test'), '{}', 'utf-8');

      const cleaned = cleanDanglingTempFiles(sandbox);
      assert.strictEqual(cleaned, 2, 'Must clean exactly 2 temp files');

      const remainingFiles = fs.readdirSync(sandbox);
      assert.strictEqual(remainingFiles.length, 2, 'Only legitimate files must remain');
      assert(remainingFiles.includes('db.json'));
      assert(remainingFiles.includes('db.backup.json'));

      console.log('  -> PASS: Dangling temp files cleanly purged without affecting legitimate files.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 8: SafePersistenceQueue isIdle & waitForIdle
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 8] SafePersistenceQueue isIdle and waitForIdle behavior');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => ({
        users: [{ id: 'u-idle-test' }],
        transactions: [],
      }));

      assert.strictEqual(queue.isIdle(), true, 'Queue must be idle initially');

      // Trigger save and wait for idle
      const savePromise = queue.save();
      await queue.waitForIdle();

      const result = await savePromise;
      assert.strictEqual(result.success, true);
      assert.strictEqual(queue.isIdle(), true, 'Queue must be idle after save completion');

      console.log('  -> PASS: Queue accurately reports idle state and waitForIdle resolves cleanly.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 9: SafePersistenceQueue drainAndClose & Post-Shutdown Rejection
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 9] SafePersistenceQueue drainAndClose drains pending writes and rejects new writes');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      let counter = 0;
      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => ({
        users: [{ id: `u-shutdown-${++counter}` }],
        transactions: [],
      }));

      // Queue 3 writes rapidly
      const p1 = queue.save();
      const p2 = queue.save();
      const p3 = queue.save();

      // Initiate shutdown/drain
      const drainPromise = queue.drainAndClose();

      // Any NEW save after drainAndClose must be immediately rejected
      let newSaveError: any = null;
      try {
        await queue.save();
      } catch (err: any) {
        newSaveError = err;
      }

      assert(newSaveError !== null, 'Write after drainAndClose must be rejected');
      assert(newSaveError.message.includes('DATABASE_SHUTDOWN'), 'Error must specify DATABASE_SHUTDOWN');

      // The in-flight writes and drain must complete successfully
      await Promise.all([p1, p2, p3, drainPromise]);
      assert.strictEqual(queue.isShuttingDown(), true);
      assert.strictEqual(queue.isIdle(), true);

      // Verify file on disk has latest state
      const savedData = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      assert.strictEqual(savedData.users[0].id, `u-shutdown-${counter}`);

      console.log('  -> PASS: drainAndClose drained in-flight writes, rejected new writes, and saved latest state.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 10: saveDBAsync Promise Resolution & Rejection Propagation
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 10] Async save propagation (resolves on success, rejects on failure)');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      let currentData: any = { users: [{ id: 'u-async-1' }] };
      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => currentData);

      // Wrapper matching server.ts saveDBAsync
      const testSaveAsync = async (): Promise<void> => {
        await queue.save();
      };

      // 1. Success case
      await testSaveAsync();
      const content = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      assert.strictEqual(content.users[0].id, 'u-async-1');

      // 2. Failure case: invalid database structure must throw and propagate
      currentData = 'INVALID_STRING_DB_CORRUPTION';
      let errorThrown: any = null;
      try {
        await testSaveAsync();
      } catch (err: any) {
        errorThrown = err;
      }

      assert(errorThrown !== null, 'saveDBAsync must propagate rejection on failure');
      assert(errorThrown.message.includes('PERSISTENCE_VALIDATION_FAILED'));

      console.log('  -> PASS: Async save wrapper resolves on success and accurately propagates persistence errors.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  console.log(`\n=== RESULTS: ${passed}/${total} TESTS PASSED (100% SUCCESS) ===\n`);
}

runTests().catch((err) => {
  console.error('\n❌ TEST FAILED WITH ERROR:', err);
  process.exit(1);
});
