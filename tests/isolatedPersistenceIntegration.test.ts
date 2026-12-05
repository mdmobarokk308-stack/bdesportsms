import { createPersistenceRuntime, PersistenceRuntime } from '../src/server/persistenceRuntime';
import fs from 'fs';
import path from 'path';
import os from 'os';

/**
 * Prototype Wrapper for server integration.
 * This simulates how server.ts might wrap the persistence runtime.
 */
class PersistenceWrapper {
  constructor(private runtime: PersistenceRuntime) {}

  /**
   * Async replacement for legacy synchronous saveDB.
   */
  async saveAsync(data: any): Promise<{ commitId: string }> {
    return this.runtime.commit(data);
  }

  async shutdown(): Promise<void> {
    return this.runtime.shutdown();
  }

  async drain(): Promise<void> {
    return this.runtime.drain();
  }
}

async function runPrototypeTests() {
  console.log('--- STARTING ISOLATED PERSISTENCE INTEGRATION PROTOTYPE TESTS ---');

  const testDir = path.join(os.tmpdir(), `p-proto-test-${Date.now()}`);
  if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });

  const primaryPath = path.join(testDir, 'primary.json');
  const backupPath = path.join(testDir, 'backup.json');
  const journalDir = path.join(testDir, 'journal');

  try {
    const runtime = createPersistenceRuntime({
      primaryPath,
      backupPath,
      journalDir,
      maxCapacity: 3
    });
    const wrapper = new PersistenceWrapper(runtime);

    // 1. Successful Commit
    console.log('Testing: Successful Commit...');
    const data1 = { version: 1, text: 'First write' };
    const { commitId: id1 } = await wrapper.saveAsync(data1);
    if (id1 && fs.existsSync(primaryPath)) {
      const saved = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      if (saved.version === 1) console.log('✅ PASS: Successful commit');
      else console.error('❌ FAIL: Data mismatch');
    } else {
      console.error('❌ FAIL: Files not created');
    }

    // 2. Failure Propagation (Schema Validation)
    console.log('Testing: Failure Propagation...');
    const failRuntime = createPersistenceRuntime({
      primaryPath: path.join(testDir, 'fail_p.json'),
      backupPath: path.join(testDir, 'fail_b.json'),
      journalDir: path.join(testDir, 'fail_j'),
      validateSchema: (data) => data.valid ? { valid: true } : { valid: false, error: 'Invalid data' }
    });
    const failWrapper = new PersistenceWrapper(failRuntime);
    try {
      await failWrapper.saveAsync({ valid: false });
      console.error('❌ FAIL: Expected error not thrown');
    } catch (e) {
      console.log('✅ PASS: Failure correctly propagated');
    }

    // 3. Concurrent Commit Ordering (FIFO)
    console.log('Testing: FIFO Ordering...');
    const order: number[] = [];
    const p1 = wrapper.saveAsync({ id: 1 }).then(() => order.push(1));
    const p2 = wrapper.saveAsync({ id: 2 }).then(() => order.push(2));
    const p3 = wrapper.saveAsync({ id: 3 }).then(() => order.push(3));
    
    await Promise.all([p1, p2, p3]);
    if (JSON.stringify(order) === '[1,2,3]') {
      console.log('✅ PASS: FIFO ordering preserved');
    } else {
      console.error('❌ FAIL: FIFO violated', order);
    }

    // 4. Backpressure Rejection
    console.log('Testing: Backpressure Rejection...');
    const bpRuntime = createPersistenceRuntime({
      primaryPath: path.join(testDir, 'bp_p.json'),
      backupPath: path.join(testDir, 'bp_b.json'),
      journalDir: path.join(testDir, 'bp_j'),
      maxCapacity: 1
    });
    const bpWrapper = new PersistenceWrapper(bpRuntime);
    
    const slowP = bpWrapper.saveAsync({ id: 'slow' });
    try {
      await bpWrapper.saveAsync({ id: 'rejected' });
      console.error('❌ FAIL: Accepted request beyond capacity');
    } catch (e) {
      console.log('✅ PASS: Backpressure rejection verified');
    }
    await slowP;

    // 5. Shutdown Draining & Submission Rejection
    console.log('Testing: Shutdown Draining & Rejection...');
    const sdRuntime = createPersistenceRuntime({
      primaryPath: path.join(testDir, 'sd_p.json'),
      backupPath: path.join(testDir, 'sd_b.json'),
      journalDir: path.join(testDir, 'sd_j'),
    });
    const sdWrapper = new PersistenceWrapper(sdRuntime);

    const pending = sdWrapper.saveAsync({ id: 'pending' });
    const shutdownPromise = sdWrapper.shutdown();

    try {
      await sdWrapper.saveAsync({ id: 'too_late' });
      console.error('❌ FAIL: Accepted submission after shutdown');
    } catch (e) {
      console.log('✅ PASS: Rejection after shutdown verified');
    }

    await shutdownPromise;
    await pending;
    console.log('✅ PASS: Shutdown successfully drained pending work');

  } catch (err) {
    console.error('Unexpected test failure:', err);
  } finally {
    console.log('Cleaning up...');
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    console.log('--- PROTOTYPE TESTS COMPLETED ---');
  }
}

runPrototypeTests();
