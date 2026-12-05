import { createPersistenceRuntime, PersistenceRuntime } from '../src/server/persistenceRuntime';
import fs from 'fs';
import path from 'path';
import os from 'os';

/**
 * MigrationProxy:
 * A prototype wrapper that bridges the gap between the server's data mutation
 * and the asynchronous staged persistence runtime.
 */
class MigrationProxy {
  constructor(private runtime: PersistenceRuntime) {}

  /**
   * Performs an asynchronous save operation.
   * Ensures the caller can await the actual disk write completion.
   */
  async save(data: any): Promise<void> {
    // In a real integration, this might also handle memory-state consistency checks
    // but for the proxy prototype, it focuses on awaiting the runtime commit.
    await this.runtime.commit(data);
  }

  /**
   * Gracefully shuts down the persistence layer.
   */
  async shutdown(): Promise<void> {
    await this.runtime.shutdown();
  }

  /**
   * Returns the current recovery status from the underlying runtime.
   */
  async getStatus(): Promise<any> {
    return this.runtime.getRecoveryStatus();
  }
}

async function runMigrationProxyTests() {
  console.log('--- STARTING ISOLATED MIGRATION PROXY TESTS ---');

  const testId = `migration-proxy-test-${Date.now()}`;
  const testDir = path.join(os.tmpdir(), testId);
  
  // Ensure fresh directory
  if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  fs.mkdirSync(testDir, { recursive: true });

  const primaryPath = path.join(testDir, 'db.json');
  const backupPath = path.join(testDir, 'db.backup.json');
  const journalDir = path.join(testDir, 'journal');

  try {
    // 1. Initialization
    console.log('Testing: Proxy Initialization...');
    const runtime = createPersistenceRuntime({
      primaryPath,
      backupPath,
      journalDir,
      maxCapacity: 5
    });
    const proxy = new MigrationProxy(runtime);
    console.log('✅ PASS: Proxy initialized');

    // 2. Successful Awaited Save
    console.log('Testing: Successful Awaited Save...');
    const testData = { users: [], settings: { siteName: 'Test' } };
    await proxy.save(testData);
    
    if (fs.existsSync(primaryPath) && fs.existsSync(backupPath)) {
      const content = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      if (content.settings.siteName === 'Test') {
        console.log('✅ PASS: Save awaited and verified on disk');
      } else {
        console.error('❌ FAIL: Data content mismatch');
      }
    } else {
      console.error('❌ FAIL: Persistence files missing after save');
    }

    // 3. Failure Propagation
    console.log('Testing: Failure Propagation...');
    const failRuntime = createPersistenceRuntime({
      primaryPath: path.join(testDir, 'fail.json'),
      backupPath: path.join(testDir, 'fail.bak.json'),
      journalDir: path.join(testDir, 'fail_j'),
      validateSchema: (data) => data.valid === false ? { valid: false, error: 'Forced Error' } : { valid: true }
    });
    const failProxy = new MigrationProxy(failRuntime);
    
    try {
      await failProxy.save({ valid: false });
      console.error('❌ FAIL: Failure did not propagate');
    } catch (err: any) {
      if (err.message.includes('Forced Error')) {
        console.log('✅ PASS: Failure correctly propagated to caller');
      } else {
        console.error('❌ FAIL: Unexpected error message', err.message);
      }
    }

    // 4. Concurrent Save Ordering (FIFO)
    console.log('Testing: Concurrent Save Ordering...');
    const results: number[] = [];
    const p1 = proxy.save({ seq: 1 }).then(() => results.push(1));
    const p2 = proxy.save({ seq: 2 }).then(() => results.push(2));
    const p3 = proxy.save({ seq: 3 }).then(() => results.push(3));
    
    await Promise.all([p1, p2, p3]);
    if (JSON.stringify(results) === '[1,2,3]') {
      console.log('✅ PASS: FIFO ordering maintained during concurrent calls');
    } else {
      console.error('❌ FAIL: Ordering violated', results);
    }

    // 5. Backpressure Rejection
    console.log('Testing: Backpressure Rejection...');
    const bpRuntime = createPersistenceRuntime({
      primaryPath: path.join(testDir, 'bp.json'),
      backupPath: path.join(testDir, 'bp.bak.json'),
      journalDir: path.join(testDir, 'bp_j'),
      maxCapacity: 1 // Only 1 active, 0 pending
    });
    const bpProxy = new MigrationProxy(bpRuntime);
    
    // Fill the queue
    const firstCall = bpProxy.save({ id: 'slow' });
    
    try {
      await bpProxy.save({ id: 'rejected' });
      console.error('❌ FAIL: Accepted call beyond capacity');
    } catch (err: any) {
      if (err.message.includes('capacity reached')) {
        console.log('✅ PASS: Backpressure correctly rejected excess request');
      } else {
        console.error('❌ FAIL: Unexpected backpressure error', err.message);
      }
    }
    await firstCall;

    // 6. Shutdown Drains Accepted Saves
    console.log('Testing: Shutdown Drains Accepted Saves...');
    const sdRuntime = createPersistenceRuntime({
      primaryPath: path.join(testDir, 'sd.json'),
      backupPath: path.join(testDir, 'sd.bak.json'),
      journalDir: path.join(testDir, 'sd_j'),
    });
    const sdProxy = new MigrationProxy(sdRuntime);
    
    const pendingSave = sdProxy.save({ id: 'must_finish' });
    const shutdownPromise = sdProxy.shutdown();
    
    await shutdownPromise;
    await pendingSave; // Should already be resolved by the time shutdown finishes
    
    if (fs.existsSync(path.join(testDir, 'sd.json'))) {
      const content = JSON.parse(fs.readFileSync(path.join(testDir, 'sd.json'), 'utf-8'));
      if (content.id === 'must_finish') {
        console.log('✅ PASS: Shutdown successfully drained accepted work');
      } else {
        console.error('❌ FAIL: Data missing after shutdown drain');
      }
    } else {
      console.error('❌ FAIL: File missing after shutdown drain');
    }

    // 7. Post-shutdown Save Rejection
    console.log('Testing: Post-shutdown Save Rejection...');
    try {
      await sdProxy.save({ id: 'too_late' });
      console.error('❌ FAIL: Accepted save after shutdown');
    } catch (err: any) {
      if (err.message.includes('shut down')) {
        console.log('✅ PASS: Correctly rejected save after shutdown');
      } else {
        console.error('❌ FAIL: Unexpected error after shutdown', err.message);
      }
    }

  } catch (err) {
    console.error('Unexpected test failure:', err);
  } finally {
    // Cleanup
    console.log('Cleaning up temporary resources...');
    try {
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true, force: true });
      }
      console.log('✅ PASS: Cleanup successful');
    } catch (e) {
      console.error('Cleanup failed', e);
    }
    console.log('--- ISOLATED MIGRATION PROXY TESTS COMPLETED ---');
  }
}

runMigrationProxyTests();
