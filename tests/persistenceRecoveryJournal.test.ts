import { PersistenceRecoveryJournal, CommitStatus } from '../src/server/persistenceRecoveryJournal';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

async function runTests() {
  console.log('--- STARTING ISOLATED PERSISTENCE RECOVERY JOURNAL TESTS ---');
  const testDir = path.join(os.tmpdir(), `recovery-journal-test-${Date.now()}`);
  fs.mkdirSync(testDir, { recursive: true });

  const primaryPath = path.join(testDir, 'primary.json');
  const backupPath = path.join(testDir, 'backup.json');
  const journal = new PersistenceRecoveryJournal(testDir);

  const dummyData = { version: 1, content: 'test-data' };
  const dummyChecksum = crypto.createHash('sha256').update(JSON.stringify(dummyData, null, 2)).digest('hex');

  const setupFiles = (pContent: any, bContent: any) => {
    if (pContent) fs.writeFileSync(primaryPath, JSON.stringify(pContent, null, 2));
    else if (fs.existsSync(primaryPath)) fs.unlinkSync(primaryPath);
    
    if (bContent) fs.writeFileSync(backupPath, JSON.stringify(bContent, null, 2));
    else if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
  };

  // Test 1: No Journal - Clean Start
  console.log('Test 1: No Journal (Clean Start)...');
  const d1 = await journal.analyzeRecovery(primaryPath, backupPath);
  if (d1.action === 'NONE') {
    console.log('✅ Success: Correctly identified clean start.');
  } else {
    throw new Error(`❌ Failure: Expected NONE, got ${d1.action}`);
  }

  // Test 2: Journal INIT - Primary mismatch
  console.log('Test 2: Journal INIT, Primary Mismatch (Crash before write)...');
  await journal.writeIntent('tx1', dummyData);
  setupFiles({ old: 'data' }, { old: 'data' });
  const d2 = await journal.analyzeRecovery(primaryPath, backupPath);
  if (d2.action === 'AMBIGUOUS_ERROR') {
    console.log('✅ Success: Identified ambiguous state when INIT journal doesn\'t match disk.');
  } else {
    throw new Error(`❌ Failure: Expected AMBIGUOUS_ERROR, got ${d2.action}`);
  }

  // Test 3: Journal PRIMARY_DONE - Primary matches, Backup missing
  console.log('Test 3: Journal PRIMARY_DONE, Primary Match, Backup Missing...');
  await journal.updateStatus(CommitStatus.PRIMARY_DONE);
  setupFiles(dummyData, null);
  const d3 = await journal.analyzeRecovery(primaryPath, backupPath);
  if (d3.action === 'REPAIR_BACKUP' && d3.recommendedData === 'primary') {
    console.log('✅ Success: Correctly recommended repairing backup from primary.');
  } else {
    throw new Error(`❌ Failure: Expected REPAIR_BACKUP, got ${d3.action}`);
  }

  // Test 4: Journal COMPLETED - Both files match
  console.log('Test 4: Journal COMPLETED, Both files match...');
  await journal.updateStatus(CommitStatus.COMPLETED);
  setupFiles(dummyData, dummyData);
  const d4 = await journal.analyzeRecovery(primaryPath, backupPath);
  if (d4.action === 'NONE') {
    console.log('✅ Success: Verified healthy state with completed journal.');
  } else {
    throw new Error(`❌ Failure: Expected NONE, got ${d4.action}`);
  }

  // Test 5: Journal COMPLETED - Primary corrupt
  console.log('Test 5: Journal COMPLETED, Primary Corrupt...');
  setupFiles({ corrupt: 'data' }, dummyData);
  const d5 = await journal.analyzeRecovery(primaryPath, backupPath);
  if (d5.action === 'REPAIR_PRIMARY' && d5.recommendedData === 'backup') {
    console.log('✅ Success: Correctly recommended repairing primary from backup.');
  } else {
    throw new Error(`❌ Failure: Expected REPAIR_PRIMARY, got ${d5.action}`);
  }

  // Test 6: Clear Journal
  console.log('Test 6: Clear Journal...');
  await journal.clear();
  if (!fs.existsSync(path.join(testDir, '.persistence_journal.json'))) {
    console.log('✅ Success: Journal cleared correctly.');
  } else {
    throw new Error('❌ Failure: Journal file still exists after clear.');
  }

  // Test 7: Corrupt Journal Handling (Strict Fail-Closed Contract)
  console.log('Test 7: Corrupt Journal Handling...');
  fs.writeFileSync(path.join(testDir, '.persistence_journal.json'), 'invalid-json');
  const d7 = await journal.analyzeRecovery(primaryPath, backupPath);
  if (d7.action === 'AMBIGUOUS_ERROR' && d7.recoveryState === 'CORRUPT') {
    console.log('✅ Success: Malformed journal fails closed with AMBIGUOUS_ERROR / CORRUPT.');
  } else {
    throw new Error(`❌ Failure: Expected AMBIGUOUS_ERROR (CORRUPT) for malformed journal, got ${d7.action} (${d7.recoveryState})`);
  }

  // Clean up
  fs.rmSync(testDir, { recursive: true, force: true });
  console.log('\n--- ALL RECOVERY JOURNAL TESTS PASSED SUCCESSFULLY ---');
}

runTests().catch(err => {
  console.error('TEST SUITE FAILED:', err);
  process.exit(1);
});
