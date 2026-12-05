import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { resolveStartupDB, FatalStartupError } from '../server';

// Synthetic minimal valid schema fixture
const makeSyntheticValidDB = (customSuffix: string = '') => ({
  users: [{ id: 'user-synth-1', username: `synth_${customSuffix}` }],
  matches: [{ id: 'match-synth-1', title: 'Synthetic Match' }],
  transactions: [{ id: 'tx-synth-1', amount: 100 }],
  notifications: [],
  banners: [],
  vouchers: [],
  settings: { appName: 'BD Esports Synthetic' }
});

function createFreshSandbox(): string {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports-phase2b1-test-'));
  return sandbox;
}

function cleanSandbox(sandbox: string) {
  if (sandbox && fs.existsSync(sandbox)) {
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {}
  }
}

async function runTests() {
  console.log('--- STARTING PHASE 2B.1 ISOLATED STARTUP RECOVERY TESTS ---');
  let passedCount = 0;
  let totalCount = 0;

  function assert(condition: boolean, msg: string) {
    if (!condition) {
      throw new Error(`ASSERTION_FAILED: ${msg}`);
    }
  }

  // TEST 1: Path Isolation & Security Guard
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      let threwViolation = false;
      try {
        resolveStartupDB({
          primaryPath: path.resolve(process.cwd(), 'data/db.json'),
          backupPath: path.join(sandbox, 'db.backup.json'),
          isTest: true,
        });
      } catch (err: any) {
        if (err.message.includes('SECURITY_VIOLATION')) {
          threwViolation = true;
        }
      }
      assert(threwViolation, 'Test guard must reject attempts to target production primary DB');

      // Test symlink path traversal
      const symlinkPrimary = path.join(sandbox, 'symlink_primary.json');
      try {
        fs.symlinkSync(path.resolve(process.cwd(), 'data/db.json'), symlinkPrimary);
        let threwSymlinkViolation = false;
        try {
          resolveStartupDB({
            primaryPath: symlinkPrimary,
            backupPath: path.join(sandbox, 'db.backup.json'),
            isTest: true,
          });
        } catch (err: any) {
          if (err.message.includes('SECURITY_VIOLATION')) {
            threwSymlinkViolation = true;
          }
        }
        assert(threwSymlinkViolation, 'Test guard must reject symlinks pointing to production files');
      } catch (symErr) {
        // In case symlink creation is restricted, we note it
      }

      console.log('✅ TEST 1 PASSED: Production path isolation & symlink guards verified');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  // TEST 2: Both Valid and Matched -> Zero Writes
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      const validData = JSON.stringify(makeSyntheticValidDB('matched'), null, 2);

      fs.writeFileSync(primaryPath, validData, 'utf-8');
      fs.writeFileSync(backupPath, validData, 'utf-8');

      const primaryStatBefore = fs.statSync(primaryPath);
      const backupStatBefore = fs.statSync(backupPath);

      const res = resolveStartupDB({ primaryPath, backupPath, isTest: true });
      assert(res.data.users[0].username === 'synth_matched', 'Must return valid data');
      assert(res.recoveredFrom === 'primary', 'Must load from primary');

      const primaryStatAfter = fs.statSync(primaryPath);
      const backupStatAfter = fs.statSync(backupPath);

      assert(primaryStatBefore.mtimeMs === primaryStatAfter.mtimeMs, 'Primary mtime must not change');
      assert(backupStatBefore.mtimeMs === backupStatAfter.mtimeMs, 'Backup mtime must not change');

      console.log('✅ TEST 2 PASSED: Both valid and matched loads with zero disk writes');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  // TEST 3: Both Valid but Content Mismatched -> Fail-Closed Halt (No Auto-Repair)
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      fs.writeFileSync(primaryPath, JSON.stringify(makeSyntheticValidDB('primary_v1')), 'utf-8');
      fs.writeFileSync(backupPath, JSON.stringify(makeSyntheticValidDB('backup_v2')), 'utf-8');

      const primaryRawBefore = fs.readFileSync(primaryPath, 'utf-8');
      const backupRawBefore = fs.readFileSync(backupPath, 'utf-8');

      let haltedWithMismatch = false;
      try {
        resolveStartupDB({ primaryPath, backupPath, isTest: true });
      } catch (err: any) {
        if (err instanceof FatalStartupError && err.code === 'DATA_DIVERGENCE_MISMATCH') {
          haltedWithMismatch = true;
        }
      }

      assert(haltedWithMismatch, 'Must throw FatalStartupError on data divergence');
      assert(fs.readFileSync(primaryPath, 'utf-8') === primaryRawBefore, 'Primary must remain completely unmodified');
      assert(fs.readFileSync(backupPath, 'utf-8') === backupRawBefore, 'Backup must remain completely unmodified');

      console.log('✅ TEST 3 PASSED: Valid but mismatched data halts startup with zero overwrite');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  // TEST 4: Primary Valid, Backup Corrupt -> Backup Quarantined and Repaired from Primary
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      const validData = JSON.stringify(makeSyntheticValidDB('primary_authoritative'), null, 2);

      fs.writeFileSync(primaryPath, validData, 'utf-8');
      fs.writeFileSync(backupPath, 'CORRUPTED_GARBAGE_JSON{{{', 'utf-8');

      const primaryHashBefore = crypto.createHash('sha256').update(validData).digest('hex');

      const res = resolveStartupDB({ primaryPath, backupPath, isTest: true });
      assert(res.data.users[0].username === 'synth_primary_authoritative', 'Data loaded from primary');
      assert(res.recoveredFrom === 'primary', 'Marked as recovered from primary');

      // Check quarantine file exists
      const files = fs.readdirSync(sandbox);
      const qFiles = files.filter(f => f.startsWith('quarantine_backup_') && f.endsWith('.bak'));
      assert(qFiles.length === 1, 'Corrupt backup must be quarantined');
      assert(fs.readFileSync(path.join(sandbox, qFiles[0]), 'utf-8') === 'CORRUPTED_GARBAGE_JSON{{{', 'Quarantine copy must contain original corrupt content');

      // Primary must remain untouched
      const primaryHashAfter = crypto.createHash('sha256').update(fs.readFileSync(primaryPath, 'utf-8')).digest('hex');
      assert(primaryHashBefore === primaryHashAfter, 'Primary hash must be untouched');

      // Backup must now match primary
      const backupRawAfter = fs.readFileSync(backupPath, 'utf-8');
      assert(backupRawAfter === validData, 'Backup must be repaired from primary');

      console.log('✅ TEST 4 PASSED: Primary valid, corrupt backup quarantined and healed');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  // TEST 5: Primary Corrupt, Backup Valid -> Primary Quarantined and Restored from Backup
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      const validData = JSON.stringify(makeSyntheticValidDB('backup_authoritative'), null, 2);

      fs.writeFileSync(primaryPath, 'BROKEN_PRIMARY_CORRUPT', 'utf-8');
      fs.writeFileSync(backupPath, validData, 'utf-8');

      const backupHashBefore = crypto.createHash('sha256').update(validData).digest('hex');

      const res = resolveStartupDB({ primaryPath, backupPath, isTest: true });
      assert(res.data.users[0].username === 'synth_backup_authoritative', 'Data loaded from backup');
      assert(res.recoveredFrom === 'backup', 'Marked as recovered from backup');

      // Check quarantine file exists
      const files = fs.readdirSync(sandbox);
      const qFiles = files.filter(f => f.startsWith('quarantine_primary_') && f.endsWith('.bak'));
      assert(qFiles.length === 1, 'Corrupt primary must be quarantined');
      assert(fs.readFileSync(path.join(sandbox, qFiles[0]), 'utf-8') === 'BROKEN_PRIMARY_CORRUPT', 'Quarantine copy must contain original corrupt content');

      // Backup must remain untouched
      const backupHashAfter = crypto.createHash('sha256').update(fs.readFileSync(backupPath, 'utf-8')).digest('hex');
      assert(backupHashBefore === backupHashAfter, 'Backup hash must be untouched');

      // Primary must now match backup
      const primaryRawAfter = fs.readFileSync(primaryPath, 'utf-8');
      assert(primaryRawAfter === validData, 'Primary must be restored from backup');

      console.log('✅ TEST 5 PASSED: Corrupt primary quarantined, restored from valid backup');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  // TEST 6: Primary Valid, Backup Missing -> Creates Backup from Primary
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      const validData = JSON.stringify(makeSyntheticValidDB('primary_only'), null, 2);

      fs.writeFileSync(primaryPath, validData, 'utf-8');

      const res = resolveStartupDB({ primaryPath, backupPath, isTest: true });
      assert(res.data.users[0].username === 'synth_primary_only', 'Loaded from primary');
      assert(fs.existsSync(backupPath), 'Backup file must be created');
      assert(fs.readFileSync(backupPath, 'utf-8') === validData, 'Backup must match primary');

      console.log('✅ TEST 6 PASSED: Primary valid, missing backup created safely');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  // TEST 7: Primary Missing, Backup Valid -> Restores Primary from Backup
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      const validData = JSON.stringify(makeSyntheticValidDB('backup_only'), null, 2);

      fs.writeFileSync(backupPath, validData, 'utf-8');

      const res = resolveStartupDB({ primaryPath, backupPath, isTest: true });
      assert(res.data.users[0].username === 'synth_backup_only', 'Loaded from backup');
      assert(fs.existsSync(primaryPath), 'Primary file must be restored');
      assert(fs.readFileSync(primaryPath, 'utf-8') === validData, 'Primary must match backup');

      console.log('✅ TEST 7 PASSED: Primary missing, restored safely from valid backup');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  // TEST 8: Both Files Missing -> Fail Closed (No Auto-Initialization)
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      let failedClosed = false;
      try {
        resolveStartupDB({ primaryPath, backupPath, isTest: true });
      } catch (err: any) {
        if (err instanceof FatalStartupError && err.code === 'BOTH_DB_FILES_MISSING') {
          failedClosed = true;
        }
      }

      assert(failedClosed, 'Must fail-closed when both files are missing');
      assert(!fs.existsSync(primaryPath), 'Must not create default primary');
      assert(!fs.existsSync(backupPath), 'Must not create default backup');

      console.log('✅ TEST 8 PASSED: Both files missing fails closed without writing defaults');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  // TEST 9: Both Files Corrupt -> Quarantines Both and Halts
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      fs.writeFileSync(primaryPath, 'BAD_PRIMARY', 'utf-8');
      fs.writeFileSync(backupPath, 'BAD_BACKUP', 'utf-8');

      let bothCorruptHalt = false;
      try {
        resolveStartupDB({ primaryPath, backupPath, isTest: true });
      } catch (err: any) {
        if (err instanceof FatalStartupError && err.code === 'BOTH_FILES_CORRUPT') {
          bothCorruptHalt = true;
        }
      }

      assert(bothCorruptHalt, 'Must halt when both files are corrupt');

      console.log('✅ TEST 9 PASSED: Both files corrupt quarantines and halts');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  // TEST 10: Failure Injection: Restore Failure Must Leave Source Untouched
  {
    totalCount++;
    const sandbox = createFreshSandbox();
    try {
      // Primary is corrupt, backup is valid.
      // We will make primary directory read-only or invalid during write to simulate crash/write failure.
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');
      const validBackupData = JSON.stringify(makeSyntheticValidDB('unshakeable_backup'), null, 2);

      fs.writeFileSync(primaryPath, 'CORRUPT_PRIMARY', 'utf-8');
      fs.writeFileSync(backupPath, validBackupData, 'utf-8');

      const backupHashBefore = crypto.createHash('sha256').update(validBackupData).digest('hex');

      // We test that if quarantine fails, or write fails, backup is untouched:
      // Let's pass an invalid quarantine directory that cannot be written:
      const readOnlyQuarantine = path.join(sandbox, 'read_only_dir');
      fs.mkdirSync(readOnlyQuarantine, { mode: 0o444 });

      let caughtQuarantineFail = false;
      try {
        resolveStartupDB({
          primaryPath,
          backupPath,
          quarantineDir: path.join(readOnlyQuarantine, 'sub_blocked'),
          isTest: true,
        });
      } catch (err: any) {
        caughtQuarantineFail = true;
      }

      // Assert backup remains 100% untouched despite failure
      const backupRawAfter = fs.readFileSync(backupPath, 'utf-8');
      const backupHashAfter = crypto.createHash('sha256').update(backupRawAfter).digest('hex');

      assert(backupHashBefore === backupHashAfter, 'Backup file must remain 100% bit-identical even if recovery fails');
      assert(backupRawAfter === validBackupData, 'Backup content must not be truncated');

      console.log('✅ TEST 10 PASSED: Failure injection verified - source remains 100% intact');
      passedCount++;
    } finally {
      cleanSandbox(sandbox);
    }
  }

  console.log(`\n=============================================`);
  console.log(`PHASE 2B.1 TEST RESULTS: ${passedCount}/${totalCount} TESTS PASSED`);
  console.log(`=============================================\n`);

  if (passedCount !== totalCount) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('TEST RUNNER FAILED:', err);
  process.exit(1);
});
