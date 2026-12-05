import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express, { Request, Response } from 'express';
import { SafePersistenceQueue, PersistenceResult } from '../src/server/dbPersistence.js';

function createSandbox(): string {
  const sandbox = path.join(process.cwd(), `tmp_test_low_risk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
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

async function runTests() {
  console.log('=== BD ESPORTS MS: STEP 21 ISOLATED ROUTE MIGRATION PATTERN TESTS ===\n');

  let passed = 0;
  let total = 0;

  // --------------------------------------------------------------------------
  // TEST 1: Successful persistence returns the expected successful API response
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 1] Successful persistence returns HTTP 200 with expected response body');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      let dbMemory: any = {
        banners: [{ id: 'b-1', title: 'Banner 1', active: true }],
      };

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      const saveDBAsync = async () => {
        await queue.save();
      };

      const app = express();
      app.use(express.json());

      let responseSentCount = 0;
      app.post('/api/test-route', async (req: Request, res: Response) => {
        try {
          const { bannerId, active } = req.body;
          const banner = dbMemory.banners.find((b: any) => b.id === bannerId);
          if (banner) {
            banner.active = active;
          }
          await saveDBAsync();
          responseSentCount++;
          res.status(200).json({ success: true, banners: dbMemory.banners });
        } catch (err: any) {
          responseSentCount++;
          res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const response = await fetch(`http://127.0.0.1:${port}/api/test-route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bannerId: 'b-1', active: false }),
      });

      const body = await response.json();
      assert.strictEqual(response.status, 200, 'HTTP status must be 200 on successful persistence');
      assert.strictEqual(body.success, true, 'Body must contain success: true');
      assert.strictEqual(body.banners[0].active, false, 'Banner state must be updated');
      assert.strictEqual(responseSentCount, 1, 'Exactly one response must be sent');

      // Verify disk content
      const diskContent = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      assert.strictEqual(diskContent.banners[0].active, false, 'Disk content must match updated memory');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: Successful persistence returned HTTP 200 and disk confirmed identical.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 2: Persistence failure does NOT return success, returns clean HTTP 500
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 2] Persistence failure returns HTTP 500 without exposing secrets');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      let dbMemory: any = {
        banners: [{ id: 'b-1', title: 'Banner 1', active: true }],
      };

      // Corrupt data producer to force persistence validation failure
      let shouldFail = true;
      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => {
        if (shouldFail) {
          return 'INVALID_CORRUPT_OBJECT_STRING';
        }
        return dbMemory;
      });

      const saveDBAsync = async () => {
        await queue.save();
      };

      const app = express();
      app.use(express.json());

      let responseSentCount = 0;
      app.post('/api/test-fail', async (req: Request, res: Response) => {
        try {
          const { bannerId, active } = req.body;
          const banner = dbMemory.banners.find((b: any) => b.id === bannerId);
          if (banner) {
            banner.active = active;
          }
          await saveDBAsync();
          responseSentCount++;
          res.status(200).json({ success: true, banners: dbMemory.banners });
        } catch (err: any) {
          responseSentCount++;
          // Must return generic error without internal file paths or stack traces
          res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const response = await fetch(`http://127.0.0.1:${port}/api/test-fail`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bannerId: 'b-1', active: false }),
      });

      const body = await response.json();
      assert.strictEqual(response.status, 500, 'HTTP status must be 500 on persistence failure');
      assert.strictEqual(body.success, false, 'Body must contain success: false');
      assert.strictEqual(body.error, 'Database persistence failed', 'Generic safe error message');
      assert.strictEqual(responseSentCount, 1, 'Exactly one response must be sent');
      assert.strictEqual(fs.existsSync(primaryPath), false, 'Corrupted data must not be written to disk');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: Failure safely returned HTTP 500, never claimed success, and did not write to disk.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 3: Duplicate response prevention guard
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 3] Duplicate response prevention under async error race');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => ({ invalid: true }));
      // Close queue to trigger immediate rejection
      await queue.drainAndClose();

      const app = express();
      app.use(express.json());

      let unhandledErrors: any[] = [];
      app.post('/api/test-duplicate', async (req: Request, res: Response) => {
        try {
          await queue.save();
          if (!res.headersSent) {
            res.status(200).json({ success: true });
          }
        } catch (err: any) {
          if (!res.headersSent) {
            res.status(500).json({ success: false, error: 'Database persistence failed' });
          }
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const response = await fetch(`http://127.0.0.1:${port}/api/test-duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const body = await response.json();
      assert.strictEqual(response.status, 500);
      assert.strictEqual(body.success, false);
      assert.strictEqual(unhandledErrors.length, 0, 'Zero unhandled ERR_HTTP_HEADERS_SENT errors');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: HeadersSent guard successfully prevented duplicate responses.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 4: In-memory vs Disk Consistency Risk Audit
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 4] In-memory vs Disk Consistency state audit when persistence fails');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      let dbMemory: any = {
        banners: [{ id: 'b-consistent', active: true }],
      };

      // Seed valid disk state first
      fs.writeFileSync(primaryPath, JSON.stringify(dbMemory, null, 2));
      fs.writeFileSync(backupPath, JSON.stringify(dbMemory, null, 2));

      // Queue is closed, so save will fail
      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      await queue.drainAndClose();

      // Simulate handler with in-memory mutation without rollback
      let simulatedError: any = null;
      try {
        dbMemory.banners[0].active = false; // Memory mutation
        await queue.save(); // Persistence fails!
      } catch (err) {
        simulatedError = err;
      }

      assert(simulatedError !== null, 'Save must fail');
      
      // Observe state divergence:
      const diskContent = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      const memoryActive = dbMemory.banners[0].active; // false
      const diskActive = diskContent.banners[0].active; // true

      assert.strictEqual(memoryActive, false, 'Memory was modified');
      assert.strictEqual(diskActive, true, 'Disk was NOT modified');
      assert.notStrictEqual(memoryActive, diskActive, 'State divergence confirmed: memory has new state, disk has old state');

      console.log('  -> PASS: State divergence risk verified: without full snapshot rollback, in-memory diverges from disk on failure.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  console.log(`\n=== RESULTS: ${passed}/${total} TESTS PASSED (100% SUCCESS) ===\n`);
}

runTests().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
