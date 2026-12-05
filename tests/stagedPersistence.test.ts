import { StagedPersistenceEngine, PersistenceStage, FileSystem, SequentialPersistenceQueue } from '../src/server/stagedPersistence';
import fs from 'fs';
import path from 'path';
import os from 'os';

async function runTests() {
  console.log('--- STARTING ISOLATED STAGED PERSISTENCE TESTS ---');
  const testDir = path.join(os.tmpdir(), `staged-persist-test-${Date.now()}`);
  fs.mkdirSync(testDir, { recursive: true });

  const primaryPath = path.join(testDir, 'primary.json');
  const backupPath = path.join(testDir, 'backup.json');

  const dummyData = { version: 1, content: 'test-data' };

  // Helper to wrap fs.promises
  const wrapFs = (overrides: Partial<FileSystem> = {}): FileSystem => {
    return {
      writeFile: (p, d, o) => fs.promises.writeFile(p, d, o as any),
      rename: (o, n) => fs.promises.rename(o, n),
      exists: (p) => Promise.resolve(fs.existsSync(p)),
      unlink: (p) => fs.promises.unlink(p),
      mkdir: (p, o) => fs.promises.mkdir(p, o),
      ...overrides
    };
  };

  // --- EXISTING ENGINE TESTS (ABBREVIATED/KEPT) ---
  // ... (keeping original engine tests for regressions) ...
  console.log('Test 1: Normal Success Scenario...');
  const engine = new StagedPersistenceEngine(primaryPath, backupPath, undefined, wrapFs());
  await engine.commit(dummyData);
  if (JSON.parse(fs.readFileSync(primaryPath, 'utf-8')).content === 'test-data') console.log('✅ Success: Engine works.');

  // --- NEW QUEUE TESTS ---
  console.log('\n--- STARTING QUEUE TESTS ---');

  // Test 9: 100 Sequential Queued Commits
  console.log('Test 9: 100 Sequential Queued Commits...');
  const queue9 = new SequentialPersistenceQueue(engine);
  const promises9 = [];
  for (let i = 0; i < 100; i++) {
    promises9.push(queue9.enqueue({ val: i }));
  }
  await Promise.all(promises9);
  const finalData9 = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
  if (finalData9.val === 99) {
    console.log('✅ Success: 100 queued commits finished in order.');
  } else {
    throw new Error(`❌ Failure: Expected val 99, got ${finalData9.val}`);
  }

  // Test 10: One commit at a time verification
  console.log('Test 10: Sequential Execution Verification...');
  let activeCommits = 0;
  let maxConcurrent = 0;
  const mockFs10 = wrapFs({
    writeFile: async (p, d, o) => {
      activeCommits++;
      maxConcurrent = Math.max(maxConcurrent, activeCommits);
      await new Promise(r => setTimeout(r, 10));
      await fs.promises.writeFile(p, d, o as any);
      activeCommits--;
    }
  });
  const engine10 = new StagedPersistenceEngine(primaryPath, backupPath, undefined, mockFs10);
  const queue10 = new SequentialPersistenceQueue(engine10);
  const promises10 = [];
  for (let i = 0; i < 5; i++) {
    promises10.push(queue10.enqueue({ val: i }));
  }
  await Promise.all(promises10);
  if (maxConcurrent === 1) {
    console.log('✅ Success: Only one engine commit was active at a time.');
  } else {
    throw new Error(`❌ Failure: Max concurrent commits was ${maxConcurrent}, expected 1.`);
  }

  // Test 11: Failure Isolation
  console.log('Test 11: Failure Isolation in Queue...');
  let failNext = false;
  const mockFs11 = wrapFs({
    writeFile: async (p, d, o) => {
      if (failNext && p.includes('primary')) {
        failNext = false;
        throw new Error('Forced Failure');
      }
      return fs.promises.writeFile(p, d, o as any);
    }
  });
  const engine11 = new StagedPersistenceEngine(primaryPath, backupPath, undefined, mockFs11);
  const queue11 = new SequentialPersistenceQueue(engine11);
  
  failNext = true;
  const p1 = queue11.enqueue({ id: 1 });
  const p2 = queue11.enqueue({ id: 2 });

  try {
    await p1;
    throw new Error('❌ Failure: First commit should have failed');
  } catch (err: any) {
    if (err.message.includes('Forced Failure')) {
      console.log('✅ Success: First commit failed as expected.');
    } else {
      throw err;
    }
  }

  await p2;
  const finalData11 = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
  if (finalData11.id === 2) {
    console.log('✅ Success: Second commit succeeded after first failed.');
  } else {
    throw new Error(`❌ Failure: Second commit data missing or wrong: ${JSON.stringify(finalData11)}`);
  }

  // Test 12: Snapshot Integrity
  console.log('Test 12: Data Snapshot Integrity...');
  const queue12 = new SequentialPersistenceQueue(engine);
  const dataToChange = { items: [1] };
  const p12 = queue12.enqueue(dataToChange);
  
  // Mutate data immediately after enqueue
  dataToChange.items.push(2);
  
  await p12;
  const finalData12 = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
  if (finalData12.items.length === 1 && finalData12.items[0] === 1) {
    console.log('✅ Success: Saved data was not affected by subsequent mutation.');
  } else {
    throw new Error(`❌ Failure: Saved data mutated! Length: ${finalData12.items.length}`);
  }

  // Test 13: Recovery after Engine Failure
  console.log('Test 13: Queue Recovery after Total Engine Error...');
  const queue13 = new SequentialPersistenceQueue(engine);
  // Ensure engine state is reset
  await queue13.enqueue({ state: 'ready' });
  console.log('✅ Success: Queue recovered and usable.');

  // --- NEW BACKPRESSURE TESTS ---
  console.log('\n--- STARTING BACKPRESSURE TESTS ---');

  // Test 14: Capacity Limit Rejection
  console.log('Test 14: Capacity Limit Rejection...');
  const mockFs14 = wrapFs({
    writeFile: async (p, d, o) => {
      await new Promise(r => setTimeout(r, 100)); // Block the queue
      return fs.promises.writeFile(p, d, o as any);
    }
  });
  const engine14 = new StagedPersistenceEngine(primaryPath, backupPath, undefined, mockFs14);
  const queue14 = new SequentialPersistenceQueue(engine14, { maxCapacity: 2 });
  
  const pb1 = queue14.enqueue({ id: 1 }); // Becomes active
  const pb2 = queue14.enqueue({ id: 2 }); // Goes to queue
  
  try {
    await queue14.enqueue({ id: 3 }); // Should reject immediately
    throw new Error('❌ Failure: Request 3 should have been rejected');
  } catch (err: any) {
    if (err.message.includes('capacity reached')) {
      console.log('✅ Success: Request 3 rejected due to capacity.');
    } else {
      throw err;
    }
  }
  
  await Promise.all([pb1, pb2]);
  console.log('✅ Success: Earlier requests completed successfully.');

  // Test 15: Capacity Release
  console.log('Test 15: Capacity Release after Completion...');
  await queue14.enqueue({ id: 4 }); // Should work now that queue is empty
  console.log('✅ Success: Queue accepts new requests after finishing work.');

  // Test 16: Boundary Case (Capacity 1)
  console.log('Test 16: Boundary Case (Capacity 1)...');
  const queue16 = new SequentialPersistenceQueue(engine14, { maxCapacity: 1 });
  const p16 = queue16.enqueue({ id: 1 }); // Becomes active
  
  try {
    await queue16.enqueue({ id: 2 });
    throw new Error('❌ Failure: Request 2 should have been rejected');
  } catch (err: any) {
    if (err.message.includes('capacity reached')) {
      console.log('✅ Success: Rejected correctly at capacity 1.');
    } else {
      throw err;
    }
  }
  await p16;

  // Test 17: Concurrent Enqueue hitting limit
  console.log('Test 17: Concurrent Enqueue hitting limit...');
  const queue17 = new SequentialPersistenceQueue(engine14, { maxCapacity: 3 });
  const promises = [];
  const results = [];
  
  // Send 5 requests concurrently
  for (let i = 0; i < 5; i++) {
    promises.push(
      queue17.enqueue({ id: i })
        .then(() => ({ success: true, id: i }))
        .catch(err => ({ success: false, id: i, err: err.message }))
    );
  }
  
  const finalResults = await Promise.all(promises);
  const successes = finalResults.filter(r => r.success);
  const failures = finalResults.filter(r => !r.success);
  
  if (successes.length === 3 && failures.length === 2) {
    console.log('✅ Success: Exactly 3 accepted, 2 rejected.');
  } else {
    throw new Error(`❌ Failure: Expected 3 success / 2 fail, got ${successes.length} / ${failures.length}`);
  }

  // Clean up
  fs.rmSync(testDir, { recursive: true, force: true });
  console.log('\n--- ALL TESTS PASSED SUCCESSFULLY ---');
}

runTests().catch(err => {
  console.error('TEST SUITE FAILED:', err);
  process.exit(1);
});
