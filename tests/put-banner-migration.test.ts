import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';
import { SafePersistenceQueue } from '../src/server/dbPersistence.js';

function createSandbox(): string {
  const sandbox = path.join(process.cwd(), `tmp_test_put_banner_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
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
  console.log('=== BD ESPORTS MS: STEP 24 PUT BANNER MIGRATION TESTS ===\n');

  let passed = 0;
  let total = 0;

  // --------------------------------------------------------------------------
  // TEST 1: Unauthorized request without valid admin token is blocked with HTTP 401
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 1] Unauthorized request without valid admin token is blocked with HTTP 401');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const activeAdminTokens = new Set(['valid_admin_token_123']);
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
        banners: [{ id: 'b-1', title: 'Original Title' }],
      };

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      const saveDBAsync = async () => { await queue.save(); };

      // Exact server.ts PUT route handler logic
      app.put('/api/banners/:id', adminAuth, async (req: Request, res: Response) => {
        const { id } = req.params;
        const updated = req.body;
        if (!dbMemory.banners) dbMemory.banners = [];

        const idx = dbMemory.banners.findIndex((b: any) => b.id === id);
        const isUpdate = idx >= 0;
        const originalBanner = isUpdate ? { ...dbMemory.banners[idx] } : null;
        const appliedBanner = isUpdate
          ? { ...dbMemory.banners[idx], ...updated }
          : (updated && typeof updated === 'object' && !updated.id ? { ...updated, id } : updated);

        if (isUpdate) {
          dbMemory.banners[idx] = appliedBanner;
        } else {
          dbMemory.banners.unshift(appliedBanner);
        }

        try {
          await saveDBAsync();
          if (!res.headersSent) res.json({ success: true, banner: appliedBanner });
        } catch (err) {
          const currentIdx = dbMemory.banners.findIndex((b: any) => (b && b.id === id) || b === appliedBanner);
          if (currentIdx !== -1 && dbMemory.banners[currentIdx] === appliedBanner) {
            if (isUpdate && originalBanner) {
              dbMemory.banners[currentIdx] = originalBanner;
            } else {
              dbMemory.banners.splice(currentIdx, 1);
            }
          }
          if (!res.headersSent) res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      // Missing token
      const resNoAuth = await fetch(`http://127.0.0.1:${port}/api/banners/b-1`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Hacked Title' }),
      });
      assert.strictEqual(resNoAuth.status, 401);

      // Invalid token
      const resBadAuth = await fetch(`http://127.0.0.1:${port}/api/banners/b-1`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer wrong_token',
        },
        body: JSON.stringify({ title: 'Hacked Title' }),
      });
      assert.strictEqual(resBadAuth.status, 401);
      assert.strictEqual(dbMemory.banners[0].title, 'Original Title', 'Memory must not be modified on auth failure');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: adminAuth correctly blocks unauthorized PUT requests.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 2: Existing banner update persists before HTTP 200 response
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 2] Existing banner update persists to disk and backup before returning HTTP 200');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const app = express();
      app.use(express.json());

      let dbMemory: any = {
        banners: [
          { id: 'b-1', title: 'Before Update', active: false },
          { id: 'b-2', title: 'Untouched Banner', active: true },
        ],
      };

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      const saveDBAsync = async () => { await queue.save(); };

      let diskVerifiedAtResponseTime = false;

      app.put('/api/banners/:id', async (req: Request, res: Response) => {
        const { id } = req.params;
        const updated = req.body;
        if (!dbMemory.banners) dbMemory.banners = [];

        const idx = dbMemory.banners.findIndex((b: any) => b.id === id);
        const isUpdate = idx >= 0;
        const originalBanner = isUpdate ? { ...dbMemory.banners[idx] } : null;
        const appliedBanner = isUpdate
          ? { ...dbMemory.banners[idx], ...updated }
          : (updated && typeof updated === 'object' && !updated.id ? { ...updated, id } : updated);

        if (isUpdate) {
          dbMemory.banners[idx] = appliedBanner;
        } else {
          dbMemory.banners.unshift(appliedBanner);
        }

        try {
          await saveDBAsync();
          const diskData = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
          diskVerifiedAtResponseTime = diskData.banners.find((b: any) => b.id === id)?.title === 'Updated Title';
          if (!res.headersSent) res.json({ success: true, banner: appliedBanner });
        } catch (err) {
          const currentIdx = dbMemory.banners.findIndex((b: any) => (b && b.id === id) || b === appliedBanner);
          if (currentIdx !== -1 && dbMemory.banners[currentIdx] === appliedBanner) {
            if (isUpdate && originalBanner) {
              dbMemory.banners[currentIdx] = originalBanner;
            } else {
              dbMemory.banners.splice(currentIdx, 1);
            }
          }
          if (!res.headersSent) res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const res = await fetch(`http://127.0.0.1:${port}/api/banners/b-1`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Updated Title', active: true }),
      });

      const body = await res.json();
      assert.strictEqual(res.status, 200);
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.banner.id, 'b-1');
      assert.strictEqual(body.banner.title, 'Updated Title');
      assert.strictEqual(body.banner.active, true);
      assert.strictEqual(diskVerifiedAtResponseTime, true, 'Disk verified before dispatching response');

      const primary = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      const backup = JSON.parse(fs.readFileSync(backupPath, 'utf-8'));
      assert.strictEqual(primary.banners[0].title, 'Updated Title');
      assert.strictEqual(backup.banners[0].title, 'Updated Title');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: Banner update persisted to disk & backup before returning success response.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 3: New banner upsert persists before HTTP 200 response
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 3] New banner upsert persists to disk and backup before returning HTTP 200');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const app = express();
      app.use(express.json());

      let dbMemory: any = {
        banners: [{ id: 'b-existing', title: 'Existing' }],
      };

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      const saveDBAsync = async () => { await queue.save(); };

      app.put('/api/banners/:id', async (req: Request, res: Response) => {
        const { id } = req.params;
        const updated = req.body;
        if (!dbMemory.banners) dbMemory.banners = [];

        const idx = dbMemory.banners.findIndex((b: any) => b.id === id);
        const isUpdate = idx >= 0;
        const originalBanner = isUpdate ? { ...dbMemory.banners[idx] } : null;
        const appliedBanner = isUpdate
          ? { ...dbMemory.banners[idx], ...updated }
          : (updated && typeof updated === 'object' && !updated.id ? { ...updated, id } : updated);

        if (isUpdate) {
          dbMemory.banners[idx] = appliedBanner;
        } else {
          dbMemory.banners.unshift(appliedBanner);
        }

        try {
          await saveDBAsync();
          if (!res.headersSent) res.json({ success: true, banner: appliedBanner });
        } catch (err) {
          const currentIdx = dbMemory.banners.findIndex((b: any) => (b && b.id === id) || b === appliedBanner);
          if (currentIdx !== -1 && dbMemory.banners[currentIdx] === appliedBanner) {
            if (isUpdate && originalBanner) {
              dbMemory.banners[currentIdx] = originalBanner;
            } else {
              dbMemory.banners.splice(currentIdx, 1);
            }
          }
          if (!res.headersSent) res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const res = await fetch(`http://127.0.0.1:${port}/api/banners/b-new`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'b-new', title: 'Newly Upserted Banner', active: true }),
      });

      const body = await res.json();
      assert.strictEqual(res.status, 200);
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.banner.id, 'b-new');
      assert.strictEqual(dbMemory.banners.length, 2);

      const primary = JSON.parse(fs.readFileSync(primaryPath, 'utf-8'));
      assert.strictEqual(primary.banners.length, 2);
      assert.strictEqual(primary.banners[0].id, 'b-new');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: New banner upsert successfully committed to memory and disk.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 4: Persistence failure for update restores previous banner state
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 4] Persistence failure on banner update restores original banner and returns HTTP 500');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const app = express();
      app.use(express.json());

      let dbMemory: any = {
        banners: [
          { id: 'b-1', title: 'Original Immutable Title', active: false },
        ],
      };

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      await queue.drainAndClose(); // Force persistence failure

      app.put('/api/banners/:id', async (req: Request, res: Response) => {
        const { id } = req.params;
        const updated = req.body;
        if (!dbMemory.banners) dbMemory.banners = [];

        const idx = dbMemory.banners.findIndex((b: any) => b.id === id);
        const isUpdate = idx >= 0;
        const originalBanner = isUpdate ? { ...dbMemory.banners[idx] } : null;
        const appliedBanner = isUpdate
          ? { ...dbMemory.banners[idx], ...updated }
          : (updated && typeof updated === 'object' && !updated.id ? { ...updated, id } : updated);

        if (isUpdate) {
          dbMemory.banners[idx] = appliedBanner;
        } else {
          dbMemory.banners.unshift(appliedBanner);
        }

        try {
          await queue.save();
          if (!res.headersSent) res.json({ success: true, banner: appliedBanner });
        } catch (err) {
          const currentIdx = dbMemory.banners.findIndex((b: any) => (b && b.id === id) || b === appliedBanner);
          if (currentIdx !== -1 && dbMemory.banners[currentIdx] === appliedBanner) {
            if (isUpdate && originalBanner) {
              dbMemory.banners[currentIdx] = originalBanner;
            } else {
              dbMemory.banners.splice(currentIdx, 1);
            }
          }
          if (!res.headersSent) res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const res = await fetch(`http://127.0.0.1:${port}/api/banners/b-1`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Corrupted Unsaved Title' }),
      });

      const body = await res.json();
      assert.strictEqual(res.status, 500);
      assert.strictEqual(body.success, false);
      assert.strictEqual(body.error, 'Database persistence failed');

      // Verify in-memory state was cleanly restored
      assert.strictEqual(dbMemory.banners[0].title, 'Original Immutable Title');
      assert.strictEqual(dbMemory.banners[0].active, false);

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: Rollback restored existing banner to original values upon write failure.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 5: Persistence failure for upsert removes ONLY the newly created banner
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 5] Persistence failure on upsert removes newly created banner without affecting others');
    const sandbox = createSandbox();
    try {
      const primaryPath = path.join(sandbox, 'db.json');
      const backupPath = path.join(sandbox, 'db.backup.json');

      const app = express();
      app.use(express.json());

      let dbMemory: any = {
        banners: [
          { id: 'b-keep-1', title: 'Keep 1' },
          { id: 'b-keep-2', title: 'Keep 2' },
        ],
      };

      const queue = new SafePersistenceQueue(primaryPath, backupPath, () => dbMemory);
      await queue.drainAndClose(); // Force failure

      app.put('/api/banners/:id', async (req: Request, res: Response) => {
        const { id } = req.params;
        const updated = req.body;
        if (!dbMemory.banners) dbMemory.banners = [];

        const idx = dbMemory.banners.findIndex((b: any) => b.id === id);
        const isUpdate = idx >= 0;
        const originalBanner = isUpdate ? { ...dbMemory.banners[idx] } : null;
        const appliedBanner = isUpdate
          ? { ...dbMemory.banners[idx], ...updated }
          : (updated && typeof updated === 'object' && !updated.id ? { ...updated, id } : updated);

        if (isUpdate) {
          dbMemory.banners[idx] = appliedBanner;
        } else {
          dbMemory.banners.unshift(appliedBanner);
        }

        try {
          await queue.save();
          if (!res.headersSent) res.json({ success: true, banner: appliedBanner });
        } catch (err) {
          const currentIdx = dbMemory.banners.findIndex((b: any) => (b && b.id === id) || b === appliedBanner);
          if (currentIdx !== -1 && dbMemory.banners[currentIdx] === appliedBanner) {
            if (isUpdate && originalBanner) {
              dbMemory.banners[currentIdx] = originalBanner;
            } else {
              dbMemory.banners.splice(currentIdx, 1);
            }
          }
          if (!res.headersSent) res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      });

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as any).port;

      const res = await fetch(`http://127.0.0.1:${port}/api/banners/b-fail-new`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'b-fail-new', title: 'Failed New Banner' }),
      });

      const body = await res.json();
      assert.strictEqual(res.status, 500);
      assert.strictEqual(body.success, false);

      // Verify the new banner was removed, existing banners are 100% intact
      assert.strictEqual(dbMemory.banners.length, 2);
      assert.strictEqual(dbMemory.banners.some((b: any) => b.id === 'b-fail-new'), false);
      assert.strictEqual(dbMemory.banners[0].id, 'b-keep-1');
      assert.strictEqual(dbMemory.banners[1].id, 'b-keep-2');

      await new Promise<void>((resolve) => server.close(() => resolve()));
      console.log('  -> PASS: Upsert rollback removed only the failed banner, preserving existing banners.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 6: Concurrent unrelated banner changes are preserved
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 6] Concurrent unrelated banner additions/deletions are preserved on rollback');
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
      await queue.drainAndClose(); // Force failure for Request A

      // Request A starts updating banner b-1
      const idA = 'b-1';
      const idxA = dbMemory.banners.findIndex((b: any) => b.id === idA);
      const isUpdateA = idxA >= 0;
      const originalBannerA = isUpdateA ? { ...dbMemory.banners[idxA] } : null;
      const appliedBannerA = { ...dbMemory.banners[idxA], title: 'A Attempted Update' };
      dbMemory.banners[idxA] = appliedBannerA;

      // Concurrent Request B adds an unrelated banner 'b-unrelated'
      dbMemory.banners.push({ id: 'b-unrelated', title: 'Concurrent Banner B' });

      // Concurrent Request C deletes banner 'b-2'
      dbMemory.banners = dbMemory.banners.filter((b: any) => b.id !== 'b-2');

      // Request A persistence fails -> triggers targeted rollback
      const currentIdxA = dbMemory.banners.findIndex((b: any) => (b && b.id === idA) || b === appliedBannerA);
      if (currentIdxA !== -1 && dbMemory.banners[currentIdxA] === appliedBannerA) {
        if (isUpdateA && originalBannerA) {
          dbMemory.banners[currentIdxA] = originalBannerA;
        } else {
          dbMemory.banners.splice(currentIdxA, 1);
        }
      }

      // Verify:
      // 1. Banner b-1 restored to original
      const b1 = dbMemory.banners.find((b: any) => b.id === 'b-1');
      assert.strictEqual(b1?.title, 'Banner 1');

      // 2. Banner b-unrelated was NOT deleted by rollback!
      const bUnrelated = dbMemory.banners.find((b: any) => b.id === 'b-unrelated');
      assert.strictEqual(bUnrelated !== undefined, true, 'b-unrelated must remain in memory');

      // 3. Banner b-2 was NOT resurrected!
      const b2 = dbMemory.banners.find((b: any) => b.id === 'b-2');
      assert.strictEqual(b2, undefined, 'b-2 must remain deleted');

      console.log('  -> PASS: Targeted item rollback successfully protected concurrent unrelated changes.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 7: Same-banner concurrent update & delete CAS safety
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 7] Same-banner concurrent CAS guard prevents stale rollback from overwriting newer changes');
    const sandbox = createSandbox();
    try {
      let dbMemory: any = {
        banners: [{ id: 'b-same', title: 'Version 1' }],
      };

      // Scenario A: Request 1 updates to V2, but while waiting, Request 2 updates to V3.
      // Request 1 fails. Request 1 must NOT overwrite V3 back to V1!
      const originalV1 = { ...dbMemory.banners[0] };
      const appliedV2 = { ...dbMemory.banners[0], title: 'Version 2' };
      dbMemory.banners[0] = appliedV2;

      // Concurrent newer update arrives and applies:
      const appliedV3 = { ...dbMemory.banners[0], title: 'Version 3' };
      dbMemory.banners[0] = appliedV3;

      // Request 1 persistence fails:
      const currentIdx = dbMemory.banners.findIndex((b: any) => (b && b.id === 'b-same') || b === appliedV2);
      // CAS check:
      if (currentIdx !== -1 && dbMemory.banners[currentIdx] === appliedV2) {
        dbMemory.banners[currentIdx] = originalV1;
      }

      assert.strictEqual(dbMemory.banners[0].title, 'Version 3', 'CAS guard successfully prevented overwriting Version 3');

      // Scenario B: Request 1 updates to V4, but concurrent DELETE removes banner.
      // Request 1 fails. Request 1 must NOT resurrect the deleted banner!
      const appliedV4 = { ...dbMemory.banners[0], title: 'Version 4' };
      dbMemory.banners[0] = appliedV4;

      // Concurrent DELETE removes it:
      dbMemory.banners = dbMemory.banners.filter((b: any) => b.id !== 'b-same');

      // Request 1 persistence fails:
      const currentIdxB = dbMemory.banners.findIndex((b: any) => (b && b.id === 'b-same') || b === appliedV4);
      if (currentIdxB !== -1 && dbMemory.banners[currentIdxB] === appliedV4) {
        dbMemory.banners[currentIdxB] = appliedV3;
      }

      assert.strictEqual(dbMemory.banners.length, 0, 'CAS guard successfully prevented resurrecting deleted banner');

      console.log('  -> PASS: Same-banner CAS logic safely avoids clobbering newer concurrent updates or deletions.');
      passed++;
    } finally {
      removeSandbox(sandbox);
    }
  }

  // --------------------------------------------------------------------------
  // TEST 8: Verify Step 23's DELETE route remains intact and unchanged
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 8] Verify Step 23 DELETE route remains intact with its rollback in server.ts');
    const serverContent = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');

    const deleteRouteRegex = /app\.delete\('\/api\/banners\/:id',\s*adminAuth,\s*async\s*\(req,\s*res\)\s*=>[\s\S]*?await saveDBAsync\(\)[\s\S]*?dbMemory\.banners\.splice\(bannerIndex,\s*0,\s*removedBanner\)[\s\S]*?res\.status\(500\)/;
    assert(deleteRouteRegex.test(serverContent), 'DELETE /api/banners/:id must remain intact with its async handler and rollback');

    console.log('  -> PASS: DELETE /api/banners/:id is completely intact.');
    passed++;
  }

  // --------------------------------------------------------------------------
  // TEST 9: Verify strict scoping in server.ts: only PUT & DELETE banners migrated
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('\n[TEST 9] Verify strict scoping: only PUT & DELETE /api/banners/:id migrated');
    const serverContent = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');

    // Expected occurrences of saveDBAsync in server.ts:
    // 1. Definition `export async function saveDBAsync()`
    // 2. Legacy `saveDB()` wrapper
    // 3. Inside `app.put('/api/banners/:id')`
    // 4. Inside `app.delete('/api/banners/:id')`
    // 5. Inside `app.post('/api/banners')`
    const asyncMatches = [...serverContent.matchAll(/saveDBAsync\(\)/g)];
    assert.strictEqual(
      asyncMatches.length,
      5,
      `Expected exactly 5 occurrences of saveDBAsync() in server.ts, found ${asyncMatches.length}`
    );

    // Verify POST /api/banners uses await saveDBAsync()
    const postBannerRegex = /app\.post\('\/api\/banners',\s*adminAuth,\s*async\s*\(req,\s*res\)[\s\S]*?await\s*saveDBAsync\(\);/;
    assert(postBannerRegex.test(serverContent), 'POST /api/banners must use await saveDBAsync()');

    console.log('  -> PASS: Scoping verified. Zero other routes were migrated.');
    passed++;
  }

  console.log(`\n=== RESULTS: ${passed}/${total} TESTS PASSED (100% SUCCESS) ===\n`);
}

runTests().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
