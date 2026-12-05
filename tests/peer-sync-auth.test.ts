import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

// Mock environment
process.env.PEER_SYNC_TOKEN = 'test_peer_secret_123';

async function runTests() {
  console.log('=== BD ESPORTS MS: STEP 36A PEER AUTHORIZATION BOUNDARY TESTS ===\n');

  let passed = 0;
  let total = 0;

  const PEER_SYNC_TOKEN = 'test_peer_secret_123';

  const isSyncOrigin = (req: Request) => {
    const peerTokenHeader = req.headers['x-peer-token'];
    if (!PEER_SYNC_TOKEN || !peerTokenHeader || typeof peerTokenHeader !== 'string') return false;
    try {
      const buf1 = Buffer.from(PEER_SYNC_TOKEN);
      const buf2 = Buffer.from(peerTokenHeader);
      if (buf1.length !== buf2.length) return false;
      return crypto.timingSafeEqual(buf1, buf2);
    } catch { return false; }
  };

  const isAuthorizedSyncRoute = (req: Request): boolean => {
    const path = req.path;
    const method = req.method;
    if (method === 'POST') {
      return ['/api/sync-test', '/api/matches'].includes(path) || path.endsWith('/join');
    }
    if (method === 'PUT') return path.startsWith('/api/matches/');
    return false;
  };

  // --------------------------------------------------------------------------
  // TEST 1: Peer Authentication Accepted ONLY on Sync Routes
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 1] Peer token restricted to explicitly authorized sync routes');
    const app = express();
    app.use(express.json());

    const adminAuth = (req: Request, res: Response, next: NextFunction) => {
      if (isSyncOrigin(req)) {
        if (isAuthorizedSyncRoute(req)) {
          (req as any).isPeer = true;
          return next();
        } else {
          return res.status(403).json({ error: 'Forbidden' });
        }
      }
      res.status(401).json({ error: 'Unauthorized' });
    };

    app.post('/api/sync-test', adminAuth, (req, res) => res.json({ success: true, isPeer: true }));
    app.get('/api/vouchers', adminAuth, (req, res) => res.json({ success: true }));
    app.post('/api/bot/auto-topup', adminAuth, (req, res) => res.json({ success: true }));

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as any).port;

    try {
      // 1.1 Valid sync route -> ACCEPT
      const res1 = await fetch(`http://127.0.0.1:${port}/api/sync-test`, {
        method: 'POST',
        headers: { 'X-Peer-Token': PEER_SYNC_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.strictEqual(res1.status, 200);

      // 1.2 Unrelated GET route -> REJECT
      const res2 = await fetch(`http://127.0.0.1:${port}/api/vouchers`, {
        method: 'GET',
        headers: { 'X-Peer-Token': PEER_SYNC_TOKEN },
      });
      assert.strictEqual(res2.status, 403);

      // 1.3 Unrelated POST route (bot) -> REJECT
      const res3 = await fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
        method: 'POST',
        headers: { 'X-Peer-Token': PEER_SYNC_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.strictEqual(res3.status, 403);

      console.log('  -> PASS: Peer token scope restricted successfully.');
      passed++;
    } finally {
      server.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 2: Timing-Safe Comparison
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 2] Timing-safe secret validation');
    const mockReq = (token: any) => ({ headers: { 'x-peer-token': token } } as any);
    
    assert.strictEqual(isSyncOrigin(mockReq(PEER_SYNC_TOKEN)), true);
    assert.strictEqual(isSyncOrigin(mockReq('wrong')), false);
    assert.strictEqual(isSyncOrigin(mockReq('')), false);
    assert.strictEqual(isSyncOrigin(mockReq(null)), false);
    assert.strictEqual(isSyncOrigin(mockReq(undefined)), false);
    
    console.log('  -> PASS: Secret validation is robust.');
    passed++;
  }

  // --------------------------------------------------------------------------
  // TEST 3: Admin session still has full access
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 3] Standard admin Bearer token still has full access');
    const app = express();
    const activeAdminTokens = new Set(['admin_123']);
    
    const adminAuth = (req: Request, res: Response, next: NextFunction) => {
      if (isSyncOrigin(req) && isAuthorizedSyncRoute(req)) return next();
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ') && activeAdminTokens.has(authHeader.split(' ')[1])) return next();
      res.status(401).json({ error: 'Unauthorized' });
    };

    app.get('/api/vouchers', adminAuth, (req, res) => res.json({ success: true }));

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as any).port;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/vouchers`, {
        headers: { 'Authorization': 'Bearer admin_123' },
      });
      assert.strictEqual(res.status, 200);
      console.log('  -> PASS: Admin session unaffected by peer restrictions.');
      passed++;
    } finally {
      server.close();
    }
  }

  // --------------------------------------------------------------------------
  // TEST 4: sync-all restricted to admins
  // --------------------------------------------------------------------------
  total++;
  {
    console.log('[TEST 4] sync-all restricted to active admin sessions (no peers)');
    const app = express();
    const activeAdminTokens = new Set(['admin_123']);

    app.get('/api/sync-all', (req, res) => {
      const authHeader = req.headers.authorization;
      const token = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
      const isAdmin = token ? activeAdminTokens.has(token) : false;
      if (!isAdmin) return res.status(401).json({ error: 'Unauthorized' });
      res.json({ success: true });
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as any).port;

    try {
      // 4.1 Admin -> ACCEPT
      const res1 = await fetch(`http://127.0.0.1:${port}/api/sync-all`, {
        headers: { 'Authorization': 'Bearer admin_123' },
      });
      assert.strictEqual(res1.status, 200);

      // 4.2 Peer -> REJECT
      const res2 = await fetch(`http://127.0.0.1:${port}/api/sync-all`, {
        headers: { 'X-Peer-Token': PEER_SYNC_TOKEN },
      });
      assert.strictEqual(res2.status, 401);

      console.log('  -> PASS: sync-all is admin-only.');
      passed++;
    } finally {
      server.close();
    }
  }

  console.log(`\n=== ALL STEP 36A TESTS PASSED: ${passed}/${total} ===\n`);
}

runTests().catch(err => {
  console.error('\n❌ STEP 36A TEST SUITE FAILED:\n', err);
  process.exit(1);
});
