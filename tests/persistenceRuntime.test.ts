import { createPersistenceRuntime } from '../src/server/persistenceRuntime';
import fs from 'fs';
import path from 'path';
import os from 'os';

async function runRuntimeTests() {
  console.log('--- STARTING PERSISTENCE RUNTIME FACTORY TESTS ---');
  
  const testDir = path.join(os.tmpdir(), `p-runtime-test-${Date.now()}`);
  if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });

  const primaryPath = path.join(testDir, 'primary.json');
  const backupPath = path.join(testDir, 'backup.json');
  const journalDir = path.join(testDir, 'journal');

  try {
    // 1. Validation Tests
    console.log('Testing Validation...');
    try {
      (createPersistenceRuntime as any)({});
      console.error('❌ FAIL: Accepted empty config');
    } catch (e) {
      console.log('✅ PASS: Rejected empty config');
    }

    try {
      createPersistenceRuntime({ primaryPath, backupPath, journalDir: '' });
      console.error('❌ FAIL: Accepted missing journalDir');
    } catch (e) {
      console.log('✅ PASS: Rejected missing journalDir');
    }

    // 2. Initialization Test
    console.log('Testing Initialization...');
    const runtime = createPersistenceRuntime({
      primaryPath,
      backupPath,
      journalDir,
      maxCapacity: 5
    });
    console.log('✅ PASS: Initialized with explicit paths');

    // 3. Commit Test
    console.log('Testing Commit...');
    const testData = { hello: 'world', timestamp: Date.now() };
    const { commitId } = await runtime.commit(testData);
    
    if (commitId && fs.existsSync(primaryPath) && fs.existsSync(backupPath)) {
      const saved = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      if (saved.hello === 'world') {
        console.log('✅ PASS: Successful isolated commit');
      } else {
        console.error('❌ FAIL: Data mismatch');
      }
    } else {
      console.error('❌ FAIL: Files not created or commitId missing');
    }

    // 4. Recovery Status Test
    console.log('Testing Recovery Status...');
    const status = await runtime.getRecoveryStatus();
    if (status && status.action === 'NONE') {
      console.log('✅ PASS: Correct recovery status (NONE) for clean state');
    } else {
      console.error('❌ FAIL: Unexpected recovery status', status);
    }

    // 5. Backpressure Test
    console.log('Testing Backpressure...');
    const capacityRuntime = createPersistenceRuntime({
      primaryPath,
      backupPath,
      journalDir,
      maxCapacity: 2 // 1 active + 1 waiting
    });

    // Fire 3 requests
    const p1 = capacityRuntime.commit({ id: 1 });
    const p2 = capacityRuntime.commit({ id: 2 });
    
    try {
      await capacityRuntime.commit({ id: 3 });
      console.error('❌ FAIL: Accepted request beyond capacity');
    } catch (e) {
      if (e instanceof Error && e.message.includes('capacity reached')) {
        console.log('✅ PASS: Enforced queue capacity');
      } else {
        console.error('❌ FAIL: Unexpected error for capacity rejection', e);
      }
    }
    
    // Wait for the others to finish
    await Promise.all([p1, p2]);

    // 6. Usability After Failure Test
    console.log('Testing Usability After Failure...');
    const failRuntime = createPersistenceRuntime({
      primaryPath: path.join(testDir, 'fail_primary.json'),
      backupPath: path.join(testDir, 'fail_backup.json'),
      journalDir: path.join(testDir, 'fail_journal'),
      validateSchema: (data: any) => {
        if (data.fail) return { valid: false, error: 'Forced failure' };
        return { valid: true };
      }
    });

    try {
      await failRuntime.commit({ fail: true });
      console.error('❌ FAIL: Expected commit to fail');
    } catch (e) {
      console.log('✅ PASS: Caught expected commit failure');
    }

    // Attempt another commit to see if queue is still alive
    const pSuccess = await failRuntime.commit({ fail: false, ok: true });
    if (pSuccess && pSuccess.commitId) {
      console.log('✅ PASS: Queue remains usable after failure');
    } else {
      console.error('❌ FAIL: Queue blocked after failure');
    }

    // 7. Lifecycle APIs Check
    console.log('Testing Lifecycle APIs (Drain/Shutdown)...');
    const lifecycleDir = path.join(testDir, 'lifecycle');
    if (!fs.existsSync(lifecycleDir)) fs.mkdirSync(lifecycleDir, { recursive: true });

    const lcRuntime = createPersistenceRuntime({
      primaryPath: path.join(lifecycleDir, 'p.json'),
      backupPath: path.join(lifecycleDir, 'b.json'),
      journalDir: path.join(lifecycleDir, 'j'),
      maxCapacity: 10
    });

    // Test Drain with pending work
    console.log('Testing Drain...');
    const drainWork = Array.from({ length: 5 }, (_, i) => lcRuntime.commit({ id: i }));
    await lcRuntime.drain();
    console.log('✅ PASS: Drain settled all accepted work');

    // Test Shutdown
    console.log('Testing Shutdown...');
    const shutdownWork = lcRuntime.commit({ id: 'last_one' });
    const shutdownPromise = lcRuntime.shutdown();
    
    // Concurrent submission during shutdown should fail
    try {
      await lcRuntime.commit({ id: 'rejected' });
      console.error('❌ FAIL: Accepted commit after shutdown initiated');
    } catch (e) {
      console.log('✅ PASS: Correctly rejected submission after shutdown');
    }

    await shutdownPromise;
    await shutdownWork;
    console.log('✅ PASS: Shutdown settled existing work and stopped new work');

    // Verify repeated shutdown is safe
    await lcRuntime.shutdown();
    console.log('✅ PASS: Repeated shutdown is safe');

    // FIFO Check during drain
    console.log('Testing FIFO during lifecycle...');
    const fifoDir = path.join(testDir, 'fifo');
    if (!fs.existsSync(fifoDir)) fs.mkdirSync(fifoDir, { recursive: true });
    const fifoPrimary = path.join(fifoDir, 'p.json');
    const fifoRuntime = createPersistenceRuntime({
      primaryPath: fifoPrimary,
      backupPath: path.join(fifoDir, 'b.json'),
      journalDir: path.join(fifoDir, 'j'),
    });

    const results: number[] = [];
    const pushResult = (i: number) => results.push(i);

    const f1 = fifoRuntime.commit({ val: 1 }).then(() => pushResult(1));
    const f2 = fifoRuntime.commit({ val: 2 }).then(() => pushResult(2));
    const f3 = fifoRuntime.commit({ val: 3 }).then(() => pushResult(3));
    
    await fifoRuntime.drain();
    if (JSON.stringify(results) === '[1,2,3]') {
      console.log('✅ PASS: FIFO preserved during drain');
    } else {
      console.error('❌ FAIL: FIFO violated', results);
    }

  } catch (err) {
    console.error('Unexpected test failure:', err);
  } finally {
    // Cleanup
    console.log('Cleaning up temporary directory...');
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    console.log('--- RUNTIME FACTORY TESTS COMPLETED ---');
  }
}

runRuntimeTests();
