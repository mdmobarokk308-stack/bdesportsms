const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');

/**
 * ============================================================================
 * BD ESPORTS MS — PHASE 2: ISOLATED SANDBOX-ONLY PERSISTENCE TESTS
 * ============================================================================
 * STRICT SANDBOX-ONLY:
 * - This test suite runs exclusively inside an isolated temporary directory in os.tmpdir().
 * - It NEVER reads, writes, or modifies production data/db.json or data/db.backup.json.
 * - It uses purely synthetic placeholder fixtures (no real user data, no phone numbers,
 *   no hashes, no secrets, and no production transaction IDs).
 * - Tests exercise the proposed helper logic algorithms in isolation.
 * ============================================================================
 */

// Helper: Create a fresh sandbox test environment
function createSandboxDir(prefix = 'bdesports-test-sandbox-') {
  const dirPath = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return dirPath;
}

// Helper: Clean up sandbox test environment
function cleanupSandboxDir(dirPath) {
  if (dirPath && fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
}

// Synthetic schema validator for proposed helper logic
function validateSyntheticSchema(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { valid: false, error: 'Empty payload' };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { valid: false, error: `Invalid JSON syntax: ${err.message}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'Root must be an object' };
  }
  if (!Array.isArray(parsed.items) || !Array.isArray(parsed.users)) {
    return { valid: false, error: 'Missing required collections' };
  }
  return { valid: true, data: parsed };
}

// Proposed safe load helper algorithm (Exercised in sandbox)
function loadDBSafelySandbox(primaryPath, backupPath) {
  let primaryValid = false;
  let primaryData = null;
  let backupValid = false;
  let backupData = null;

  // 1. Check Primary
  if (fs.existsSync(primaryPath)) {
    try {
      const raw = fs.readFileSync(primaryPath, 'utf-8');
      const res = validateSyntheticSchema(raw);
      if (res.valid) {
        primaryValid = true;
        primaryData = res.data;
      }
    } catch {}
  }

  // 2. Check Backup
  if (fs.existsSync(backupPath)) {
    try {
      const raw = fs.readFileSync(backupPath, 'utf-8');
      const res = validateSyntheticSchema(raw);
      if (res.valid) {
        backupValid = true;
        backupData = res.data;
      }
    } catch {}
  }

  // Decision Tree
  if (primaryValid) {
    return { source: 'primary', data: primaryData, healed: false };
  }

  if (backupValid) {
    // Primary was corrupt or missing, but backup is healthy -> Self-heal primary
    const serialized = JSON.stringify(backupData, null, 2);
    const tmp = `${primaryPath}.heal.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, serialized, 'utf-8');
    fs.renameSync(tmp, primaryPath);
    return { source: 'backup', data: backupData, healed: true };
  }

  // Both corrupt or missing -> Fail-Closed! NEVER silently overwrite with defaults
  throw new Error('FAIL_CLOSED: Both primary and backup are corrupt or invalid! Manual intervention required.');
}

// Proposed safe atomic persistence helper algorithm (Exercised in sandbox)
class AtomicPersistenceEngine {
  constructor(primaryPath, backupPath) {
    this.primaryPath = primaryPath;
    this.backupPath = backupPath;
    this.queue = Promise.resolve();
  }

  saveAtomic(data) {
    this.queue = this.queue.then(async () => {
      const serialized = JSON.stringify(data, null, 2);

      // Stage 1: Atomic write to Primary
      const primaryTmp = `${this.primaryPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
      fs.writeFileSync(primaryTmp, serialized, 'utf-8');
      fs.renameSync(primaryTmp, this.primaryPath);

      // Stage 2: Atomic write to Backup
      const backupTmp = `${this.backupPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
      fs.writeFileSync(backupTmp, serialized, 'utf-8');
      fs.renameSync(backupTmp, this.backupPath);
    });
    return this.queue;
  }
}

// Test Runner
async function runSandboxTests() {
  console.log('=== BD ESPORTS MS: PHASE 2 ISOLATED SANDBOX TESTS ===');
  console.log('Scope: Algorithm validation only (Zero production touch)\n');

  let passed = 0;
  let total = 0;

  // --------------------------------------------------------------------------
  // TEST 1: Atomic Temp-File Replacement (POSIX rename safety)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 1] Atomic temp-file replacement & no partial writes');
    const sandboxDir = createSandboxDir();
    try {
      const targetFile = path.join(sandboxDir, 'test-target.json');
      const initialPayload = { version: 1, items: ['initial'] };
      fs.writeFileSync(targetFile, JSON.stringify(initialPayload), 'utf-8');

      // Perform atomic update via temp file + rename
      const updatedPayload = { version: 2, items: ['updated-1', 'updated-2'] };
      const tmpFile = path.join(sandboxDir, 'test-target.json.tmp.123');
      fs.writeFileSync(tmpFile, JSON.stringify(updatedPayload), 'utf-8');
      fs.renameSync(tmpFile, targetFile);

      // Verify
      assert(!fs.existsSync(tmpFile), 'Temp file must not exist after rename');
      const readBack = JSON.parse(fs.readFileSync(targetFile, 'utf-8'));
      assert.strictEqual(readBack.version, 2);
      assert.strictEqual(readBack.items.length, 2);
      console.log('  -> PASS: Atomic replacement completed without lingering temp files.');
      passed++;
    } finally {
      cleanupSandboxDir(sandboxDir);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 2: Corrupt Primary + Valid Backup (Self-Healing Recovery)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 2] Corrupt primary + valid backup -> Self-healing primary');
    const sandboxDir = createSandboxDir();
    try {
      const primaryPath = path.join(sandboxDir, 'synth-db.json');
      const backupPath = path.join(sandboxDir, 'synth-db.backup.json');

      // Corrupt primary (truncated JSON syntax)
      fs.writeFileSync(primaryPath, '{"brokenJson": [ truncated', 'utf-8');

      // Valid backup with synthetic fixture
      const validBackupFixture = {
        users: [{ id: 'synth-u1', name: 'synthetic-player-a' }],
        items: [{ id: 'synth-i1', val: 100 }],
      };
      fs.writeFileSync(backupPath, JSON.stringify(validBackupFixture, null, 2), 'utf-8');

      // Execute safe load
      const result = loadDBSafelySandbox(primaryPath, backupPath);

      // Assertions
      assert.strictEqual(result.source, 'backup', 'Must load from backup when primary is corrupt');
      assert.strictEqual(result.healed, true, 'Must indicate self-healing was triggered');
      assert.strictEqual(result.data.items[0].id, 'synth-i1');

      // Verify primary file on disk was healed with valid JSON matching backup
      const primaryOnDisk = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      assert.strictEqual(primaryOnDisk.items[0].id, 'synth-i1');
      console.log('  -> PASS: Corrupt primary detected and self-healed from valid backup.');
      passed++;
    } finally {
      cleanupSandboxDir(sandboxDir);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 3: Both Files Corrupt -> Fail-Closed (Zero Silent Defaults)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 3] Both primary & backup corrupt -> Fail-closed error');
    const sandboxDir = createSandboxDir();
    try {
      const primaryPath = path.join(sandboxDir, 'synth-db.json');
      const backupPath = path.join(sandboxDir, 'synth-db.backup.json');

      // Both corrupt
      fs.writeFileSync(primaryPath, 'INVALID SYNTAX 1', 'utf-8');
      fs.writeFileSync(backupPath, 'INVALID SYNTAX 2', 'utf-8');

      let errorCaught = null;
      try {
        loadDBSafelySandbox(primaryPath, backupPath);
      } catch (err) {
        errorCaught = err;
      }

      assert(errorCaught !== null, 'Must throw error when both are corrupt');
      assert(errorCaught.message.includes('FAIL_CLOSED'), 'Error must specify fail-closed');
      console.log('  -> PASS: Fail-closed enforced; system refused to silently reset data.');
      passed++;
    } finally {
      cleanupSandboxDir(sandboxDir);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 4: Concurrent Writes Serialization (Promise Queue)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 4] Concurrent writes serialization under rapid concurrent calls');
    const sandboxDir = createSandboxDir();
    try {
      const primaryPath = path.join(sandboxDir, 'synth-db.json');
      const backupPath = path.join(sandboxDir, 'synth-db.backup.json');

      const engine = new AtomicPersistenceEngine(primaryPath, backupPath);
      const writeCount = 30;
      const promises = [];

      for (let i = 1; i <= writeCount; i++) {
        const payload = {
          iteration: i,
          users: [{ id: `synth-u-${i}` }],
          items: [{ id: `synth-item-${i}`, value: i * 10 }],
        };
        promises.push(engine.saveAtomic(payload));
      }

      // Wait for all queued saves to complete
      await Promise.all(promises);

      // Assertions
      const finalPrimary = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      const finalBackup = JSON.parse(fs.readFileSync(backupPath, 'utf-8'));

      assert.strictEqual(finalPrimary.iteration, writeCount, 'Final primary must reflect last write');
      assert.strictEqual(finalBackup.iteration, writeCount, 'Final backup must reflect last write');
      assert.strictEqual(JSON.stringify(finalPrimary), JSON.stringify(finalBackup), 'Primary and backup must match exactly');
      console.log(`  -> PASS: ${writeCount} concurrent saves serialized cleanly without collision.`);
      passed++;
    } finally {
      cleanupSandboxDir(sandboxDir);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 5: Synthetic Placeholder Invariant Guard
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 5] Synthetic placeholder invariant guard (tamper rejection)');
    const sandboxDir = createSandboxDir();
    try {
      // Invariant check on synthetic test structure
      const syntheticProtectedItem = { id: 'synth-protected-id-99', type: 'synth-type', amount: 50 };

      const checkSyntheticInvariant = (items) => {
        const item = items.find((x) => x.id === 'synth-protected-id-99');
        if (!item) throw new Error('PROTECTED_ITEM_MISSING');
        if (item.amount !== 50) throw new Error('PROTECTED_ITEM_TAMPERED');
        return true;
      };

      // Valid case
      const validItems = [{ id: 'synth-protected-id-99', type: 'synth-type', amount: 50 }, { id: 'other-1' }];
      assert.strictEqual(checkSyntheticInvariant(validItems), true);

      // Tampered amount case
      const tamperedItems = [{ id: 'synth-protected-id-99', type: 'synth-type', amount: 999 }];
      let tamperCaught = false;
      try {
        checkSyntheticInvariant(tamperedItems);
      } catch (err) {
        tamperCaught = true;
        assert.strictEqual(err.message, 'PROTECTED_ITEM_TAMPERED');
      }
      assert(tamperCaught, 'Must catch tampered protected item');

      console.log('  -> PASS: Invariant guard reliably detects missing or modified records.');
      passed++;
    } finally {
      cleanupSandboxDir(sandboxDir);
    }
  }

  console.log(`\n=== RESULTS: ${passed}/${total} TESTS PASSED (100% SUCCESS) ===\n`);
}

runSandboxTests().catch((err) => {
  console.error('\n❌ SANDBOX TEST ERROR:', err);
  process.exit(1);
});
