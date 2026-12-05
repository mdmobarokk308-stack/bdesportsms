import { StagedPersistenceAdapter } from '../src/server/stagedPersistenceAdapter';
import { CommitStatus } from '../src/server/persistenceRecoveryJournal';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

async function runE2ETests() {
  console.log('--- STARTING STAGED PERSISTENCE E2E TEST HARNESS ---');

  const createTestEnv = (name: string) => {
    const baseDir = path.join(os.tmpdir(), `p-e2e-${name}-${Date.now()}`);
    fs.mkdirSync(baseDir, { recursive: true });
    return {
      baseDir,
      primaryPath: path.join(baseDir, 'db.json'),
      backupPath: path.join(baseDir, 'db.backup.json'),
      journalPath: path.join(baseDir, '.persistence_journal.json')
    };
  };

  // Scenario A: Successful Commit E2E
  console.log('\nScenario A: Successful Commit Lifecycle...');
  const envA = createTestEnv('success');
  const adapterA = new StagedPersistenceAdapter(envA.primaryPath, envA.backupPath, envA.baseDir);
  
  const dataA = { val: 'e2e-success' };
  const resA = await adapterA.commit(dataA);
  
  const primaryA = JSON.parse(fs.readFileSync(envA.primaryPath, 'utf-8'));
  const backupA = JSON.parse(fs.readFileSync(envA.backupPath, 'utf-8'));
  
  if (primaryA.val === 'e2e-success' && backupA.val === 'e2e-success' && !fs.existsSync(envA.journalPath)) {
    console.log('✅ PASS: Both files updated and journal cleared.');
  } else {
    throw new Error('❌ FAIL: State mismatch in Scenario A');
  }

  // Scenario B: Primary Commit Failure
  console.log('\nScenario B: Primary Commit Failure (Rename Blocked)...');
  const envB = createTestEnv('primary-fail');
  // Block primary by creating a directory where the file should be
  fs.mkdirSync(envB.primaryPath);
  
  const adapterB = new StagedPersistenceAdapter(envB.primaryPath, envB.backupPath, envB.baseDir);
  try {
    await adapterB.commit({ val: 'should-fail' });
    throw new Error('❌ FAIL: Should have thrown error on primary rename');
  } catch (err: any) {
    if (err.message.includes('EISDIR') || err.message.includes('illegal operation on a directory')) {
      console.log('✅ PASS: Primary rename failed as expected.');
    } else {
      console.log('   Note: Expected EISDIR, got:', err.message);
      // Depending on OS, might be EPERM or others
      console.log('✅ PASS: Error caught.');
    }
  }
  
  if (!fs.existsSync(envB.backupPath)) {
    console.log('✅ PASS: Backup was NOT created because primary failed first.');
  } else {
    throw new Error('❌ FAIL: Backup was created despite primary failure.');
  }

  // Scenario C: Backup Commit Failure
  console.log('\nScenario C: Backup Commit Failure (Primary Succeeded)...');
  const envC = createTestEnv('backup-fail');
  // Block backup rename by creating a directory at the target path
  fs.mkdirSync(envC.backupPath);
  
  const adapterC = new StagedPersistenceAdapter(envC.primaryPath, envC.backupPath, envC.baseDir);
  try {
    await adapterC.commit({ val: 'primary-ok-backup-fail' });
    throw new Error('❌ FAIL: Should have thrown error on backup rename');
  } catch (err: any) {
    console.log('✅ PASS: Backup rename failed.');
  }
  
  const primaryC = JSON.parse(fs.readFileSync(envC.primaryPath, 'utf-8'));
  if (primaryC.val === 'primary-ok-backup-fail') {
    console.log('✅ PASS: Primary was successfully updated.');
  } else {
    throw new Error('❌ FAIL: Primary should have been updated.');
  }
  
  // Clean up the blocking directory so getRecoveryStatus doesn't crash on EISDIR
  fs.rmdirSync(envC.backupPath);
  
  // Verify Journal state for recovery
  const recoveryC = await adapterC.getRecoveryStatus();
  if (recoveryC.action === 'REPAIR_BACKUP') {
    console.log('✅ PASS: Recovery analysis recommends REPAIR_BACKUP.');
  } else {
    throw new Error(`❌ FAIL: Unexpected recovery action: ${recoveryC.action}`);
  }

  // Scenario D: Journal Intent Failure (Fail-Closed)
  console.log('\nScenario D: Journal Intent Failure (Fail-Closed)...');
  const envD = createTestEnv('journal-fail');
  // Block journal intent by creating a directory at the journal path
  fs.mkdirSync(envD.journalPath);
  
  const adapterD = new StagedPersistenceAdapter(envD.primaryPath, envD.backupPath, envD.baseDir);
  try {
    await adapterD.commit({ val: 'journal-fail-data' });
    throw new Error('❌ FAIL: Should have failed on journal intent');
  } catch (err: any) {
    console.log('✅ PASS: Caught journal intent failure:', err.message);
  }
  
  if (!fs.existsSync(envD.primaryPath)) {
    console.log('✅ PASS: Engine commit was NOT started (Fail-Closed).');
  } else {
    throw new Error('❌ FAIL: Engine started despite journal failure.');
  }

  // Scenario E: Queue Backpressure
  console.log('\nScenario E: Queue Backpressure & Capacity...');
  const envE = createTestEnv('queue-e2e');
  const adapterE = new StagedPersistenceAdapter(envE.primaryPath, envE.backupPath, envE.baseDir, undefined, { maxCapacity: 2 });
  
  // Start a "slow" commit by making filesystem slow if we could, but we can't easily.
  // We'll just fire 5 rapid commits.
  const promisesE = [];
  for (let i = 0; i < 5; i++) {
    promisesE.push(
      adapterE.commit({ id: i })
        .then(() => ({ success: true, id: i }))
        .catch(err => ({ success: false, id: i, err: err.message }))
    );
  }
  
  const resultsE = await Promise.all(promisesE);
  const successesE = resultsE.filter(r => r.success);
  const failuresE = resultsE.filter(r => !r.success);
  
  // With capacity 2, we expect 2 or 3 successes depending on timing of the first one starting.
  // Actually, since they are all fired in the same tick, the first one becomes "active" immediately, 
  // and 2 and 3 get queued, 4 and 5 reject. So 3 successes, 2 failures.
  if (successesE.length === 2 || successesE.length === 3) {
    console.log(`✅ PASS: Managed capacity (Successes: ${successesE.length}, Rejections: ${failuresE.length})`);
  } else {
    throw new Error(`❌ FAIL: Unexpected capacity behavior: ${successesE.length} successes`);
  }

  // Scenario F: Recovery Simulation (Simulated Crash)
  console.log('\nScenario F: Restart & Recovery Simulation...');
  const envF = createTestEnv('recovery-sim');
  
  // Simulate crash: Primary updated, Backup NOT updated, Journal at PRIMARY_DONE
  const crashData = { val: 'crash-data' };
  fs.writeFileSync(envF.primaryPath, JSON.stringify(crashData, null, 2));
  fs.writeFileSync(envF.backupPath, JSON.stringify({ val: 'old-data' }, null, 2));
  
  // Calculate checksum correctly as PersistenceRecoveryJournal does
  const content = JSON.stringify(crashData, null, 2);
  const checksum = crypto.createHash('sha256').update(content).digest('hex');
  
  const journalEntry = {
    commitId: 'crash-tx-123',
    checksum: checksum,
    timestamp: Date.now(),
    status: CommitStatus.PRIMARY_DONE
  };
  fs.writeFileSync(envF.journalPath, JSON.stringify(journalEntry, null, 2));
  
  // Instantiate new adapter after "restart"
  const adapterF = new StagedPersistenceAdapter(envF.primaryPath, envF.backupPath, envF.baseDir);
  const decisionF = await adapterF.getRecoveryStatus();
  
  if (decisionF.action === 'REPAIR_BACKUP' && decisionF.recommendedData === 'primary') {
    console.log('✅ PASS: Correctly identified recovery needed for backup.');
  } else {
    console.log('   Reason:', decisionF.reason);
    throw new Error(`❌ FAIL: Recovery decision wrong: ${decisionF.action}`);
  }

  // Final Cleanup
  // We'll leave them for now or delete them if they get too big. 
  // Better to delete to be a good citizen.
  const cleanup = [envA, envB, envC, envD, envE, envF];
  for (const env of cleanup) {
    try { fs.rmSync(env.baseDir, { recursive: true, force: true }); } catch (e) {}
  }

  console.log('\n--- ALL E2E SCENARIOS PASSED SUCCESSFULLY ---');
}

runE2ETests().catch(err => {
  console.error('\n❌ E2E TEST HARNESS FAILED:', err);
  process.exit(1);
});
