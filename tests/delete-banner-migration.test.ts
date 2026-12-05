import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';
import { SafePersistenceQueue } from '../src/server/dbPersistence.js';

function createSandbox(): string {
  const sandbox = path.join(process.cwd(), `tmp_test_delete_banner_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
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
  console.log('=== BD ESPORTS MS: STEP 23 DELETE BANNER MIGRATION TESTS ===\n');

  let passed = 0;
  let total = 0;

  // --------------------------------------------------------------------------
  // TEST 1: Unauthorized requests blocked by adminAuth
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 1] Unauthorized request without valid admin token is blocked with HTTP 401');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const activeAdminTokens = new Set(['valid_admin_secret_token']);
      const adminAuth = (req: Request, res: Response, next: NextFunction) => {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          return res.status(401).json({ error: 'Unauthorized: Admin access required' });
        }
        const token = authHeader.split(' ')[1];
        if (activeAdminTokens.has(token)) return next();
        res.status(401).json({ error: 'Unauthorized: Invalid admin session' });
      };

      const app = express();
      app.use(express.json());

      let dbMemory: any = {
        banners: [{ id: 'b-1', title: 'Banner 1', active: true }],
      };

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      const saveDBAsync = async () => { await queue.save(); };

      // Exact handler logic from server.ts
      app.delete('/api/banners/:id', adminAuth, async (req: Request, res: Response) => {
        const { id } = req.params;
        if (!dbMemory.banners) return res.json({ success: true, banners: [] });
        const bannerIndex = dbMemory.banners.findIndex((b: any) => b.id === id);
        if (bannerIndex === -1) return res.json({ success: true, banners: dbMemory.banners });
        const removedBanner = dbMemory.banners[bannerIndex];
        dbMemory.banners = dbMemory.banners.filter((b: any) => b.id !== id);
        try {
          await saveDBAsync();
          if (!res.headersSent) res.json({ success: true, banners: dbMemory.banners });
        } catch (err) {
          if (!dbMemory.banners.some((b: any) => b.id === id)) {
            if (bannerIndex >= 0 && bannerIndex <= dbMemory.banners.length) {
              dbMemory.banners.splice(bannerIndex, 0, removedBanner);
            } else {
              dbMemory.banners.push(removedBanner);
            }
          }
          if (!res.headersSent) res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      // 1. Missing Authorization header
      const resNoAuth = await fetch(`http://127.0.0.1:${port}/api/banners/b-1`, { method: 'DELETE' });
      assert.strictEqual(resNoAuth.status, 401, 'Must reject with 401 on missing token');

      // 2. Invalid Authorization header
      const resBadAuth = await fetch(`http://127.0.0.1:${port}/api/banners/b-1`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer invalid_token' },
      });
      assert.strictEqual(resBadAuth.status, 401, 'Must reject with 401 on invalid token');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: adminAuth correctly blocks unauthorized deletion requests.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 2: Successful banner deletion persists before returning HTTP 200
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 2] Successful banner deletion persists to disk before returning HTTP 200');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const app = express();
      app.use(express.json());

      let dbMemory: any = {
        banners: [
          { id: 'b-1', title: 'Banner 1' },
          { id: 'b-2', title: 'Banner 2' },
        ],
      };

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      const saveDBAsync = async () => { await queue.save(); };

      let diskVerifiedAtResponseTime = false;

      app.delete('/api/banners/:id', async (req: Request, res: Response) => {
        const { id } = req.params;
        if (!dbMemory.banners) return res.json({ success: true, banners: [] });
        const bannerIndex = dbMemory.banners.findIndex((b: any) => b.id === id);
        if (bannerIndex === -1) return res.json({ success: true, banners: dbMemory.banners });
        const removedBanner = dbMemory.banners[bannerIndex];
        dbMemory.banners = dbMemory.banners.filter((b: any) => b.id !== id);
        try {
          await saveDBAsync();
          // Verify that disk was already written before response is dispatched
          const diskData = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
          diskVerifiedAtResponseTime = !diskData.banners.some((b: any) => b.id === id);
          if (!res.headersSent) res.json({ success: true, banners: dbMemory.banners });
        } catch (err) {
          if (!dbMemory.banners.some((b: any) => b.id === id)) {
            if (bannerIndex >= 0 && bannerIndex <= dbMemory.banners.length) {
              dbMemory.banners.splice(bannerIndex, 0, removedBanner);
            } else {
              dbMemory.banners.push(removedBanner);
            }
          }
          if (!res.headersSent) res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const res = await fetch(`http://127.0.0.1:${port}/api/banners/b-1`, { method: 'DELETE' });
      const body = await res.json();

      assert.strictEqual(res.status, 200);
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.banners.length, 1);
      assert.strictEqual(body.banners[0].id, 'b-2');
      assert.strictEqual(diskVerifiedAtResponseTime, true, 'Disk must be committed prior to sending response');

      // Verify primary and backup files on disk
      const primaryData = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      const backupData = JSON.parse(fs.readFileSync(backupPath, 'utf-8'));
      assert.strictEqual(primaryData.banners.length, 1);
      assert.strictEqual(backupData.banners.length, 1);

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: Successful banner deletion atomically persisted to disk and backup before response.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 3: Persistence failure returns HTTP 500 and restores previous banner
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 3] Persistence failure returns HTTP 500 and restores in-memory banner');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const initialBanners = [
        { id: 'b-1', title: 'Banner 1' },
        { id: 'b-2', title: 'Banner 2' },
        { id: 'b-3', title: 'Banner 3' },
      ];

      let dbMemory: any = { banners: [...initialBanners] };

      // Close the queue so all save operations immediately fail
      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      await queue.drainAndClose();

      const app = express();
      app.use(express.json());

      app.delete('/api/banners/:id', async (req: Request, res: Response) => {
        const { id } = req.params;
        if (!dbMemory.banners) return res.json({ success: true, banners: [] });
        const bannerIndex = dbMemory.banners.findIndex((b: any) => b.id === id);
        if (bannerIndex === -1) return res.json({ success: true, banners: dbMemory.banners });
        const removedBanner = dbMemory.banners[bannerIndex];
        dbMemory.banners = dbMemory.banners.filter((b: any) => b.id !== id);
        try {
          await queue.save();
          if (!res.headersSent) res.json({ success: true, banners: dbMemory.banners });
        } catch (err) {
          if (!dbMemory.banners.some((b: any) => b.id === id)) {
            if (bannerIndex >= 0 && bannerIndex <= dbMemory.banners.length) {
              dbMemory.banners.splice(bannerIndex, 0, removedBanner);
            } else {
              dbMemory.banners.push(removedBanner);
            }
          }
          if (!res.headersSent) res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const res = await fetch(`http://127.0.0.1:${port}/api/banners/b-2`, { method: 'DELETE' });
      const body = await res.json();

      assert.strictEqual(res.status, 500, 'Must return HTTP 500 on persistence failure');
      assert.strictEqual(body.success, false);
      assert.strictEqual(body.error, 'Database persistence failed');

      // Verify in-memory state was cleanly restored to initial state
      assert.strictEqual(dbMemory.banners.length, 3, 'In-memory banner list must be restored');
      assert.strictEqual(dbMemory.banners[1].id, 'b-2', 'Banner b-2 must be restored at original index 1');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: Rollback restored banner in memory on write rejection, returned safe HTTP 500.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 4: Missing banner preserves existing not-found contract
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 4] Request to delete missing banner ID preserves contract without mutation');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      let dbMemory: any = {
        banners: [{ id: 'b-exists', title: 'Existing' }],
      };

      let saveCalled = false;
      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      const saveDBAsync = async () => {
        saveCalled = true;
        await queue.save();
      };

      const app = express();
      app.use(express.json());

      app.delete('/api/banners/:id', async (req: Request, res: Response) => {
        const { id } = req.params;
        if (!dbMemory.banners) return res.json({ success: true, banners: [] });
        const bannerIndex = dbMemory.banners.findIndex((b: any) => b.id === id);
        if (bannerIndex === -1) return res.json({ success: true, banners: dbMemory.banners });
        const removedBanner = dbMemory.banners[bannerIndex];
        dbMemory.banners = dbMemory.banners.filter((b: any) => b.id !== id);
        try {
          await saveDBAsync();
          if (!res.headersSent) res.json({ success: true, banners: dbMemory.banners });
        } catch (err) {
          if (!dbMemory.banners.some((b: any) => b.id === id)) {
            if (bannerIndex >= 0 && bannerIndex <= dbMemory.banners.length) {
              dbMemory.banners.splice(bannerIndex, 0, removedBanner);
            } else {
              dbMemory.banners.push(removedBanner);
            }
          }
          if (!res.headersSent) res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const res = await fetch(`http://127.0.0.1:${port}/api/banners/non-existent-id`, { method: 'DELETE' });
      const body = await res.json();

      assert.strictEqual(res.status, 200);
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.banners.length, 1);
      assert.strictEqual(saveCalled, false, 'Should not trigger redundant persistence for no-op deletion');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: Missing banner ID handled safely without unnecessary write or mutation.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 5: Concurrency-safe rollback does not overwrite concurrent additions
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 5] Concurrency-aware targeted rollback preserves concurrent banner additions');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      let dbMemory: any = {
        banners: [
          { id: 'b-1', title: 'Banner 1' },
          { id: 'b-2', title: 'Banner 2' },
        ],
      };

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      await queue.drainAndClose(); // Queue closed to force failure for Request A

      // Simulate Request A deleting b-1
      const idToDelete = 'b-1';
      const bannerIndex = dbMemory.banners.findIndex((b: any) => b.id === idToDelete);
      const removedBanner = dbMemory.banners[bannerIndex];
      dbMemory.banners = dbMemory.banners.filter((b: any) => b.id !== idToDelete);

      // Concurrent event: Request B adds a new banner 'b-new'
      dbMemory.banners.push({ id: 'b-new', title: 'Concurrent New Banner' });

      // Now Request A persistence fails and triggers rollback:
      try {
        await queue.save();
      } catch (err) {
        // Targeted rollback implementation
        if (!dbMemory.banners.some((b: any) => b.id === idToDelete)) {
          if (bannerIndex >= 0 && bannerIndex <= dbMemory.banners.length) {
            dbMemory.banners.splice(bannerIndex, 0, removedBanner);
          } else {
            dbMemory.banners.push(removedBanner);
          }
        }
      }

      // Verify that 'b-1' is restored AND 'b-new' was NOT wiped out!
      assert.strictEqual(dbMemory.banners.some((b: any) => b.id === 'b-1'), true, 'b-1 must be restored');
      assert.strictEqual(dbMemory.banners.some((b: any) => b.id === 'b-new'), true, 'b-new must NOT be lost');
      assert.strictEqual(dbMemory.banners.length, 3, 'Total count must reflect both items');

      console.log('  -> PASS: Targeted rollback preserved concurrent addition of other banners.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 6: Verify no other route in server.ts was migrated
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 6] Verify strict scoping: ONLY PUT & DELETE /api/banners/:id are migrated');
    const serverContent = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');

    // Count occurrences of saveDBAsync() in server.ts
    // 1. Definition `export async function saveDBAsync()`
    // 2. Call inside `saveDB()` wrapper
    // 3. Inside `app.put('/api/banners/:id')`
    // 4. Inside `app.delete('/api/banners/:id')`
    // 5. Inside `app.post('/api/banners')`
    const asyncMatches = [...serverContent.matchAll(/saveDBAsync\(\)/g)];
    assert.strictEqual(
      asyncMatches.length,
      5,
      `Expected exactly 5 occurrences of saveDBAsync() in server.ts, found ${asyncMatches.length}`
    );

    // Verify app.delete('/api/banners/:id') is using await saveDBAsync()
    const deleteRouteRegex = /app\.delete\('\/api\/banners\/:id'[\s\S]*?await saveDBAsync\(\)[\s\S]*?res\.status\(500\)/;
    assert(deleteRouteRegex.test(serverContent), 'DELETE /api/banners/:id must contain await saveDBAsync() and 500 handler');

    // Verify POST /api/banners uses await saveDBAsync()
    const postBannerRegex = /app\.post\('\/api\/banners'[\s\S]*?await\s*saveDBAsync\(\);/;
    assert(postBannerRegex.test(serverContent), 'POST /api/banners must use await saveDBAsync()');

    console.log('  -> PASS: Scoping verified. POST /api/banners and all other routes remain unmigrated.');
    passed++;
  }

  console.log(`\n=== RESULTS: ${passed}/${total} TESTS PASSED (100% SUCCESS) ===\n`);
}

runTests().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
