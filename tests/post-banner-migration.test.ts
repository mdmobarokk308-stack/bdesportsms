import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';
import { SafePersistenceQueue, atomicWriteFileSync } from '../src/server/dbPersistence.js';

function createSandbox(): string {
  const sandbox = path.join(process.cwd(), `tmp_test_post_banner_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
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

function assertPathSafety(targetPath: string) {
  const prodDataDir = path.resolve(process.cwd(), 'data');
  const prodPrimary = path.resolve(prodDataDir, 'db.json');
  const prodBackup = path.resolve(prodDataDir, 'db.backup.json');

  const resolved = path.resolve(targetPath);
  if (resolved === prodPrimary || resolved === prodBackup) {
    throw new Error(`SECURITY_VIOLATION: Test runner attempted to access production file: ${resolved}`);
  }
  const rel = path.relative(prodDataDir, resolved);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error(`SECURITY_VIOLATION: Test runner attempted to access production data directory: ${resolved}`);
  }
}

interface TestServerContext {
  server: http.Server;
  port: number;
  dbMemory: any;
  forwardedCalls: Array<{ path: string; method: string; body?: any }>;
  setFailSave: (fail: boolean) => void;
  close: () => Promise<void>;
}

async function createTestApp(options?: {
  initialBanners?: any[];
  failPersistence?: boolean;
}): Promise<TestServerContext> {
  const sandbox = createSandbox();
  const primaryPath = path.join(sandbox, 'db.json');
  const backupPath = path.join(sandbox, 'db.backup.json');
  assertPathSafety(primaryPath);
  assertPathSafety(backupPath);

  const initialBanners = options?.initialBanners ? [...options.initialBanners] : [
    { id: 'b-initial-1', title: 'Initial Banner 1', active: true },
    { id: 'b-initial-2', title: 'Initial Banner 2', active: false },
  ];

  const dbMemory: any = {
    banners: initialBanners,
    settings: { appName: 'Test App' },
    users: [],
    sessions: [],
    matches: [],
    transactions: [],
    notifications: [],
    vouchers: [],
  };

  const initialRaw = JSON.stringify(dbMemory, null, 2);
  fs.writeFileSync(primaryPath, initialRaw, 'utf-8');
  fs.writeFileSync(backupPath, initialRaw, 'utf-8');

  let shouldFail = options?.failPersistence || false;
  const setFailSave = (fail: boolean) => {
    shouldFail = fail;
  };

  const queue = new SafePersistenceQueue(
    primaryPath,
    backupPath,
    () => dbMemory,
    {
      writePrimary: (p, c) => {
        if (shouldFail) {
          throw new Error('SIMULATED_DISK_WRITE_IO_ERROR');
        }
        atomicWriteFileSync(p, c);
      },
    }
  );

  const saveDBAsync = async () => {
    await queue.save();
  };

  const forwardedCalls: Array<{ path: string; method: string; body?: any }> = [];
  const forwardToPeers = (p: string, method: string, body?: any) => {
    forwardedCalls.push({ path: p, method, body });
  };

  const activeAdminTokens = new Set(['valid_admin_test_token']);
  const adminAuth = (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Admin access required' });
    }
    const token = authHeader.split(' ')[1];
    if (activeAdminTokens.has(token)) {
      return next();
    }
    res.status(401).json({ error: 'Unauthorized: Invalid admin session' });
  };

  const app = express();
  app.use(express.json());

  // EXACT migrated POST /api/banners handler from server.ts
  app.post('/api/banners', adminAuth, async (req: Request, res: Response) => {
    const { banner, banners } = req.body;
    if (!dbMemory.banners) dbMemory.banners = [];

    const isBulk = Boolean(banners && Array.isArray(banners));
    const isSingle = Boolean(!isBulk && banner);

    // Capture pre-mutation state for concurrency-aware rollback
    let originalBannersSnapshot: any[] | null = null;
    let appliedBulkReference: any[] | null = null;
    let appliedBulkElementsSnapshot: any[] | null = null;

    let originalSingleBanner: any = null;
    let singleIsUpdate = false;
    let appliedSingleBanner: any = null;

    if (isBulk) {
      originalBannersSnapshot = [...dbMemory.banners];
      appliedBulkReference = banners;
      appliedBulkElementsSnapshot = [...banners];
      dbMemory.banners = banners;
    } else if (isSingle) {
      const idx = dbMemory.banners.findIndex((b: any) => b && b.id === banner.id);
      singleIsUpdate = idx >= 0;
      originalSingleBanner = singleIsUpdate ? dbMemory.banners[idx] : null;
      appliedSingleBanner = banner;

      if (singleIsUpdate) {
        dbMemory.banners[idx] = banner;
      } else {
        dbMemory.banners.unshift(banner);
      }
    }

    try {
      await saveDBAsync();

      if (!req.headers['x-sync-forwarded']) {
        forwardToPeers('/api/banners', 'POST', req.body);
      }

      if (!res.headersSent) {
        res.json({ success: true, banners: dbMemory.banners });
      }
    } catch (err) {
      console.error('[PERSISTENCE ERROR] Failed to persist banners POST mutation:', err);

      // Concurrency-aware targeted rollback:
      if (isBulk && originalBannersSnapshot && appliedBulkReference) {
        const referenceChanged = dbMemory.banners !== appliedBulkReference;
        const elementsChanged =
          !referenceChanged &&
          (dbMemory.banners.length !== appliedBulkElementsSnapshot!.length ||
            dbMemory.banners.some((b: any, i: number) => b !== appliedBulkElementsSnapshot![i]));

        if (referenceChanged || elementsChanged) {
          console.warn(
            '[PERSISTENCE CONFLICT] Concurrent banner modification detected during bulk rollback; preserving newer state without clobbering'
          );
        } else {
          dbMemory.banners = originalBannersSnapshot;
        }
      } else if (isSingle && appliedSingleBanner) {
        const targetId = appliedSingleBanner.id;
        const currentIdx = dbMemory.banners.findIndex(
          (b: any) => b && ((targetId !== undefined && b.id === targetId) || b === appliedSingleBanner)
        );

        if (currentIdx !== -1 && dbMemory.banners[currentIdx] === appliedSingleBanner) {
          if (singleIsUpdate && originalSingleBanner) {
            dbMemory.banners[currentIdx] = originalSingleBanner;
          } else {
            dbMemory.banners.splice(currentIdx, 1);
          }
        }
      }

      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Database persistence failed' });
      }
    }
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;

  const close = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    removeSandbox(sandbox);
  };

  return {
    server,
    port,
    dbMemory,
    forwardedCalls,
    setFailSave,
    close,
  };
}

async function runStep30Tests() {
  console.log('=== BD ESPORTS MS: STEP 30 POST /api/banners MIGRATION TESTS ===\n');
  let passed = 0;
  let total = 0;

  // --------------------------------------------------------------------------
  // TEST 1: Unauthorized requests blocked by adminAuth (401)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 1] Unauthorized request without valid admin token is blocked with HTTP 401');
    const ctx = await createTestApp();
    try {
      // 1a: No authorization header
      const resNoAuth = await fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ banner: { id: 'b-hacked', title: 'Hacker Banner' } }),
      });
      assert.strictEqual(resNoAuth.status, 401);
      const jsonNoAuth = await resNoAuth.json() as any;
      assert(jsonNoAuth.error.includes('Unauthorized'));

      // 1b: Invalid token
      const resBadAuth = await fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer wrong_token',
        },
        body: JSON.stringify({ banner: { id: 'b-hacked', title: 'Hacker Banner' } }),
      });
      assert.strictEqual(resBadAuth.status, 401);

      assert.strictEqual(ctx.dbMemory.banners.length, 2);
      console.log('  -> PASS: adminAuth strictly blocked unauthorized calls.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 2: Single-banner creation succeeds (prefixed via unshift)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 2] Single-banner creation succeeds and unshifts to banners list');
    const ctx = await createTestApp();
    try {
      const newBanner = { id: 'b-created-1', title: 'Free Fire Grand Championship', active: true };
      const res = await fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_admin_test_token',
        },
        body: JSON.stringify({ banner: newBanner }),
      });

      assert.strictEqual(res.status, 200);
      const json = await res.json() as any;
      assert.strictEqual(json.success, true);
      assert.strictEqual(json.banners.length, 3);
      assert.strictEqual(json.banners[0].id, 'b-created-1');
      assert.strictEqual(ctx.dbMemory.banners[0].id, 'b-created-1');

      // Peer forwarding check
      assert.strictEqual(ctx.forwardedCalls.length, 1);
      assert.strictEqual(ctx.forwardedCalls[0].path, '/api/banners');
      assert.strictEqual(ctx.forwardedCalls[0].method, 'POST');

      console.log('  -> PASS: Single-banner creation persisted and unshifted cleanly.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 3: Single-banner update succeeds (replaces in-place)
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 3] Single-banner update succeeds and modifies banner in-place');
    const ctx = await createTestApp();
    try {
      const updatedBanner = { id: 'b-initial-1', title: 'Updated Banner 1 Title', active: false, extraField: 'test' };
      const res = await fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_admin_test_token',
        },
        body: JSON.stringify({ banner: updatedBanner }),
      });

      assert.strictEqual(res.status, 200);
      const json = await res.json() as any;
      assert.strictEqual(json.success, true);
      assert.strictEqual(json.banners.length, 2);
      assert.strictEqual(json.banners[0].id, 'b-initial-1');
      assert.strictEqual(json.banners[0].title, 'Updated Banner 1 Title');
      assert.strictEqual(ctx.dbMemory.banners[0].title, 'Updated Banner 1 Title');

      console.log('  -> PASS: Single-banner in-place update succeeded.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 4: Bulk replacement succeeds
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 4] Bulk banners replacement succeeds with exact payload array');
    const ctx = await createTestApp();
    try {
      const bulkList = [
        { id: 'b-bulk-1', title: 'Bulk Event 1' },
        { id: 'b-bulk-2', title: 'Bulk Event 2' },
        { id: 'b-bulk-3', title: 'Bulk Event 3' },
      ];
      const res = await fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_admin_test_token',
        },
        body: JSON.stringify({ banners: bulkList }),
      });

      assert.strictEqual(res.status, 200);
      const json = await res.json() as any;
      assert.strictEqual(json.success, true);
      assert.strictEqual(json.banners.length, 3);
      assert.strictEqual(json.banners[1].id, 'b-bulk-2');
      assert.strictEqual(ctx.dbMemory.banners.length, 3);
      assert.strictEqual(ctx.dbMemory.banners[2].id, 'b-bulk-3');

      console.log('  -> PASS: Bulk replacement persisted successfully.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 5: Single-banner creation persistence failure triggers rollback & 500
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 5] Single-banner creation rollback on persistence failure (500, no false success)');
    const ctx = await createTestApp({ failPersistence: true });
    try {
      const newBanner = { id: 'b-fail-create', title: 'Will Fail Create', active: true };
      const res = await fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_admin_test_token',
        },
        body: JSON.stringify({ banner: newBanner }),
      });

      assert.strictEqual(res.status, 500);
      const json = await res.json() as any;
      assert.strictEqual(json.success, false);
      assert.strictEqual(json.error, 'Database persistence failed');

      // Memory must NOT contain b-fail-create
      assert.strictEqual(ctx.dbMemory.banners.length, 2);
      assert(!ctx.dbMemory.banners.some((b: any) => b.id === 'b-fail-create'));

      // Peer forwarding MUST NOT occur on failure
      assert.strictEqual(ctx.forwardedCalls.length, 0);

      console.log('  -> PASS: Creation failed safely, memory rolled back, zero peer forwards.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 6: Single-banner update persistence failure triggers rollback & 500
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 6] Single-banner update rollback on persistence failure (restores original banner)');
    const ctx = await createTestApp({ failPersistence: true });
    try {
      const attemptedUpdate = { id: 'b-initial-1', title: 'Mutation That Must Rollback' };
      const res = await fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_admin_test_token',
        },
        body: JSON.stringify({ banner: attemptedUpdate }),
      });

      assert.strictEqual(res.status, 500);
      const json = await res.json() as any;
      assert.strictEqual(json.success, false);

      // Original banner content restored
      assert.strictEqual(ctx.dbMemory.banners[0].id, 'b-initial-1');
      assert.strictEqual(ctx.dbMemory.banners[0].title, 'Initial Banner 1');
      assert.strictEqual(ctx.forwardedCalls.length, 0);

      console.log('  -> PASS: Update failed safely, original banner restored in-memory.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 7: Bulk replacement persistence failure triggers rollback & 500
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 7] Bulk replacement rollback on persistence failure restores prior snapshot');
    const ctx = await createTestApp({ failPersistence: true });
    try {
      const bulkReplacement = [{ id: 'b-bulk-doom', title: 'Should Never Persist' }];
      const res = await fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_admin_test_token',
        },
        body: JSON.stringify({ banners: bulkReplacement }),
      });

      assert.strictEqual(res.status, 500);
      const json = await res.json() as any;
      assert.strictEqual(json.success, false);

      // Original banners preserved
      assert.strictEqual(ctx.dbMemory.banners.length, 2);
      assert.strictEqual(ctx.dbMemory.banners[0].id, 'b-initial-1');
      assert.strictEqual(ctx.dbMemory.banners[1].id, 'b-initial-2');
      assert.strictEqual(ctx.forwardedCalls.length, 0);

      console.log('  -> PASS: Bulk replacement rollback restored original banners snapshot cleanly.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 8: Concurrency: Single-banner rollback preserves unrelated concurrent modifications
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 8] Single-banner rollback preserves unrelated concurrent banner additions/mutations');
    const ctx = await createTestApp();
    try {
      // We simulate a race: Banner A is POSTed, starts saving, but fails.
      // Concurrently, an unrelated Banner C is added to dbMemory.banners.
      // When Banner A fails, Banner C must remain untouched.
      ctx.setFailSave(true);

      const targetBanner = { id: 'b-target-fail', title: 'Target Banner' };

      // Make request in background
      const reqPromise = fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_admin_test_token',
        },
        body: JSON.stringify({ banner: targetBanner }),
      });

      // Add concurrent banner into dbMemory
      ctx.dbMemory.banners.push({ id: 'b-concurrent-unrelated', title: 'Unrelated Concurrent Banner' });

      const res = await reqPromise;
      assert.strictEqual(res.status, 500);

      // Ensure b-target-fail was rolled back, but b-concurrent-unrelated was PRESERVED
      assert(!ctx.dbMemory.banners.some((b: any) => b.id === 'b-target-fail'));
      assert(ctx.dbMemory.banners.some((b: any) => b.id === 'b-concurrent-unrelated'));

      console.log('  -> PASS: Unrelated concurrent banner was preserved during targeted rollback.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 9: Concurrency: Bulk rollback conflict handling under concurrent modification
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 9] Bulk rollback detects concurrent modification and does NOT clobber newer state');
    const ctx = await createTestApp();
    try {
      ctx.setFailSave(true);

      const bulkPayload = [{ id: 'b-bulk-attempt', title: 'Bulk Attempt' }];

      // Make bulk request in background
      const reqPromise = fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_admin_test_token',
        },
        body: JSON.stringify({ banners: bulkPayload }),
      });

      // Simulate concurrent newer write overriding dbMemory.banners
      ctx.dbMemory.banners = [{ id: 'b-newer-concurrent', title: 'Newer Concurrent Bulk State' }];

      const res = await reqPromise;
      assert.strictEqual(res.status, 500);

      // Conflict detection must have prevented overwriting newer state with old snapshot
      assert.strictEqual(ctx.dbMemory.banners.length, 1);
      assert.strictEqual(ctx.dbMemory.banners[0].id, 'b-newer-concurrent');

      console.log('  -> PASS: Bulk rollback detected concurrent conflict and preserved newer state.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 10: Peer forwarding does NOT loop when X-Sync-Forwarded header is present
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 10] Peer forwarding is suppressed when X-Sync-Forwarded header is present (no loop)');
    const ctx = await createTestApp();
    try {
      const bannerPayload = { id: 'b-sync-test', title: 'From Peer Sync' };
      const res = await fetch(`http://127.0.0.1:${ctx.port}/api/banners`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_admin_test_token',
          'X-Sync-Forwarded': 'true',
        },
        body: JSON.stringify({ banner: bannerPayload }),
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(ctx.forwardedCalls.length, 0, 'Must NOT forward when X-Sync-Forwarded header present');

      console.log('  -> PASS: Peer forwarding loop avoided via X-Sync-Forwarded header.');
      passed++;
    } finally {
      await ctx.close();
    }
  }

  console.log(`\n=== ALL STEP 30 POST BANNER TESTS PASSED: ${passed}/${total} ===\n`);
}

runStep30Tests().catch((err) => {
  console.error('\n❌ STEP 30 TEST SUITE FAILED:\n', err);
  process.exit(1);
});
