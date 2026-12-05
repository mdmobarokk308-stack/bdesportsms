import assert from 'assert';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

// Mock environment
process.env.NODE_ENV = 'test';
const PEER_SYNC_TOKEN = 'test_secret_peer_token_step45';

async function runTests() {
  console.log('=== BD ESPORTS MS: STEP 45 REDEMPTION RESULT SYNC RECEIVER TESTS ===\n');

  let passed = 0;
  let total = 0;

  // --------------------------------------------------------------------------
  // Setup Mock Server Logic (mirrors server.ts Step 45 implementation)
  // --------------------------------------------------------------------------
  const dbMemory: {
    vouchers: any[];
    transactions: any[];
    notifications: any[];
    processedSyncEventIds: string[];
  } = {
    vouchers: [
      { id: 'v1', code: 'V-100', isUsed: false },
      { id: 'v2', code: 'V-200', isUsed: false }
    ],
    transactions: [
      { id: 'tx-1', orderId: 'ORDER-1', status: 'Pending', playerUid: 'UID-1' },
      { id: 'tx-2', orderId: 'ORDER-2', status: 'Pending', playerUid: 'UID-2' }
    ],
    notifications: [],
    processedSyncEventIds: []
  };

  let saveCount = 0;
  let failSave = false;
  let forwardCalls: any[] = [];

  const saveDBAsync = async () => {
    saveCount++;
    if (failSave) throw new Error('Persistence failure');
  };

  const forwardToPeersMock = (path: string, method: string, body?: any) => {
    forwardCalls.push({ path, method, body });
  };

  class SimpleMutex {
    private queue: Promise<void> = Promise.resolve();
    async lock(): Promise<() => void> {
      let release: () => void;
      const next = new Promise<void>((resolve) => { release = resolve; });
      const current = this.queue;
      this.queue = next;
      await current;
      return release!;
    }
  }

  const redemptionLock = new SimpleMutex();

  const isAuthorizedSyncRoute = (req: express.Request): boolean => {
    const path = req.path;
    const method = req.method;
    if (method === 'POST') {
      return [
        '/api/settings',
        '/api/matches',
        '/api/transactions',
        '/api/push/subscribe',
        '/api/notifications',
        '/api/notifications/clear',
        '/api/vouchers',
        '/api/banners',
        '/api/internal/redemption-result-sync'
      ].includes(path) || path.endsWith('/join');
    }
    return false;
  };

  const isSyncOrigin = (req: express.Request) => {
    const peerTokenHeader = req.headers['x-peer-token'];
    if (!PEER_SYNC_TOKEN || !peerTokenHeader || typeof peerTokenHeader !== 'string') return false;
    try {
      const buf1 = Buffer.from(PEER_SYNC_TOKEN);
      const buf2 = Buffer.from(peerTokenHeader);
      if (buf1.length !== buf2.length) return false;
      return crypto.timingSafeEqual(buf1, buf2);
    } catch {
      return false;
    }
  };

  const adminAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (isSyncOrigin(req)) {
      if (isAuthorizedSyncRoute(req)) {
        (req as any).isPeer = true;
        return next();
      } else {
        return res.status(403).json({ error: 'Forbidden: Peer token not authorized for this route' });
      }
    }
    const authHeader = req.headers.authorization;
    if (authHeader === 'Bearer valid_admin_token') {
      return next();
    }
    res.status(401).json({ error: 'Unauthorized' });
  };

  const app = express();
  app.use(express.json());

  // Existing auto-topup endpoint (unchanged)
  app.post('/api/bot/auto-topup', adminAuth, async (req, res) => {
    res.json({ success: true, message: 'Existing route untouched' });
  });

  // Dedicated receiver endpoint
  app.post('/api/internal/redemption-result-sync', adminAuth, async (req, res) => {
    if (!req.body || typeof req.body !== 'object') {
      return res.status(400).json({ success: false, error: 'Invalid payload format' });
    }

    const { eventId, version, orderId, voucherId, playerUid, deliveredCode, timestamp } = req.body;

    if (
      !eventId || typeof eventId !== 'string' || eventId.trim().length === 0 || eventId.length > 128 ||
      (version !== '1.0' && version !== 1) ||
      !orderId || typeof orderId !== 'string' || orderId.trim().length === 0 || orderId.length > 128 ||
      !voucherId || typeof voucherId !== 'string' || voucherId.trim().length === 0 || voucherId.length > 128 ||
      !playerUid || typeof playerUid !== 'string' || playerUid.trim().length === 0 || playerUid.length > 128 ||
      !deliveredCode || typeof deliveredCode !== 'string' || deliveredCode.trim().length === 0 || deliveredCode.length > 256 ||
      !timestamp || typeof timestamp !== 'string' || timestamp.trim().length === 0 || timestamp.length > 128
    ) {
      return res.status(400).json({ success: false, error: 'Malformed or incomplete sync event payload' });
    }

    const release = await redemptionLock.lock();

    try {
      if (!dbMemory.processedSyncEventIds) {
        dbMemory.processedSyncEventIds = [];
      }

      if (dbMemory.processedSyncEventIds.includes(eventId)) {
        return res.json({
          success: true,
          message: 'Event already processed (idempotent)',
          eventId,
        });
      }

      const txIndex = dbMemory.transactions.findIndex(
        (t) => (t.orderId && t.orderId === orderId) || t.id === orderId
      );

      if (txIndex === -1) {
        return res.status(404).json({ success: false, error: 'Transaction not found for sync event' });
      }

      const transaction = dbMemory.transactions[txIndex];

      if (transaction.status === 'Completed') {
        if (transaction.deliveredCode === deliveredCode) {
          if (!dbMemory.processedSyncEventIds.includes(eventId)) {
            dbMemory.processedSyncEventIds.push(eventId);
            await saveDBAsync();
          }
          return res.json({
            success: true,
            message: 'Order already completed with identical result',
            eventId,
          });
        } else {
          return res.status(409).json({
            success: false,
            error: 'Conflict: Transaction already completed with a different delivered code',
          });
        }
      }

      const voucherIndex = dbMemory.vouchers
        ? dbMemory.vouchers.findIndex((v) => v.id === voucherId || v.code === voucherId)
        : -1;

      if (voucherIndex === -1) {
        return res.status(404).json({ success: false, error: 'Voucher specified in sync event not found' });
      }

      const voucher = dbMemory.vouchers[voucherIndex];

      if (voucher.isUsed) {
        if (voucher.usedForOrderId === orderId && voucher.code === deliveredCode) {
          // Consistent
        } else {
          return res.status(409).json({
            success: false,
            error: 'Conflict: Voucher specified in sync event is already used for another order or code mismatch',
          });
        }
      }

      const originalTxState = { ...transaction };
      const originalVoucherState = { ...voucher };
      const notificationCountBefore = dbMemory.notifications.length;
      const processedEventIdsBefore = [...dbMemory.processedSyncEventIds];

      voucher.isUsed = true;
      voucher.usedForOrderId = orderId;
      voucher.usedDate = timestamp;
      voucher.usedForUid = playerUid;

      transaction.status = 'Completed';
      transaction.deliveredCode = deliveredCode;
      transaction.botExecuted = true;
      transaction.botExecutionTime = timestamp;
      transaction.botProvider = 'BD_ESPORTS_AUTO_BOT_SYNC_v1';

      dbMemory.notifications.unshift({
        id: `notif-sync-${Date.now()}`,
        title: 'Auto-Topup Synced',
        message: `Processed for ${playerUid}`,
        timestamp: 'Just now',
      });

      dbMemory.processedSyncEventIds.push(eventId);

      try {
        await saveDBAsync();
        res.json({
          success: true,
          message: 'Redemption result synced successfully',
          eventId,
        });
      } catch (saveErr) {
        Object.assign(transaction, originalTxState);
        Object.assign(voucher, originalVoucherState);
        if (dbMemory.notifications.length > notificationCountBefore) {
          dbMemory.notifications.shift();
        }
        dbMemory.processedSyncEventIds = processedEventIdsBefore;

        if (!res.headersSent) {
          res.status(500).json({ success: false, error: 'Database persistence failed during sync' });
        }
      }
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Internal server error during sync' });
      }
    } finally {
      release();
    }
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;

  const resetState = () => {
    dbMemory.vouchers = [
      { id: 'v1', code: 'V-100', isUsed: false },
      { id: 'v2', code: 'V-200', isUsed: false }
    ];
    dbMemory.transactions = [
      { id: 'tx-1', orderId: 'ORDER-1', status: 'Pending', playerUid: 'UID-1', deliveredCode: undefined } as any,
      { id: 'tx-2', orderId: 'ORDER-2', status: 'Pending', playerUid: 'UID-2', deliveredCode: undefined } as any
    ];
    dbMemory.notifications = [];
    dbMemory.processedSyncEventIds = [];
    saveCount = 0;
    failSave = false;
    forwardCalls = [];
  };

  try {
    // --------------------------------------------------------------------------
    // TEST 1: Unauthorized peer rejected (no token or invalid token)
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      const res = await fetch(`http://127.0.0.1:${port}/api/internal/redemption-result-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Peer-Token': 'invalid_token' },
        body: JSON.stringify({ eventId: 'evt-1' }),
      });
      assert.strictEqual(res.status, 401);
      console.log('  -> PASS: Unauthorized peer rejected.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 2: Authorized peer can access ONLY dedicated endpoint, NOT auto-topup
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      const resAutoTopup = await fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Peer-Token': PEER_SYNC_TOKEN },
        body: JSON.stringify({ orderId: 'ORDER-1' }),
      });
      assert.strictEqual(resAutoTopup.status, 403, 'Peer token must be rejected on /api/bot/auto-topup');
      console.log('  -> PASS: Peer token blocked on /api/bot/auto-topup (not whitelisted).');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 3: Malformed event rejected (400)
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      const res = await fetch(`http://127.0.0.1:${port}/api/internal/redemption-result-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Peer-Token': PEER_SYNC_TOKEN },
        body: JSON.stringify({ eventId: 'evt-1', version: '1.0' /* missing orderId, voucherId, etc. */ }),
      });
      assert.strictEqual(res.status, 400);
      console.log('  -> PASS: Malformed sync event rejected.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 4: Valid event applies exact voucher & order result without voucher search
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      const eventPayload = {
        eventId: 'evt-100',
        version: '1.0',
        orderId: 'ORDER-1',
        voucherId: 'v2', // Intentionally specifying v2 (not v1) to prove exact matching
        playerUid: 'UID-1',
        deliveredCode: 'V-200',
        timestamp: '2026-09-24T12:00:00Z'
      };

      const res = await fetch(`http://127.0.0.1:${port}/api/internal/redemption-result-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Peer-Token': PEER_SYNC_TOKEN },
        body: JSON.stringify(eventPayload),
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(dbMemory.transactions[0].status, 'Completed');
      assert.strictEqual(dbMemory.transactions[0].deliveredCode, 'V-200');
      assert.strictEqual(dbMemory.vouchers.find(v => v.id === 'v2')?.isUsed, true);
      assert.strictEqual(dbMemory.vouchers.find(v => v.id === 'v1')?.isUsed, false); // v1 untouched!
      assert.strictEqual(dbMemory.processedSyncEventIds.includes('evt-100'), true);
      assert.strictEqual(forwardCalls.length, 0); // Receiver never invokes forwardToPeers
      console.log('  -> PASS: Valid event applies exact voucher without searching.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 5: Duplicate event ID is idempotent (200)
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      const eventPayload = {
        eventId: 'evt-100',
        version: '1.0',
        orderId: 'ORDER-1',
        voucherId: 'v1',
        playerUid: 'UID-1',
        deliveredCode: 'V-100',
        timestamp: '2026-09-24T12:00:00Z'
      };

      await fetch(`http://127.0.0.1:${port}/api/internal/redemption-result-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Peer-Token': PEER_SYNC_TOKEN },
        body: JSON.stringify(eventPayload),
      });

      const resDup = await fetch(`http://127.0.0.1:${port}/api/internal/redemption-result-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Peer-Token': PEER_SYNC_TOKEN },
        body: JSON.stringify(eventPayload),
      });

      const dataDup = await resDup.json();
      assert.strictEqual(resDup.status, 200);
      assert.strictEqual(dataDup.success, true);
      assert.strictEqual(saveCount, 1); // Not re-persisted
      console.log('  -> PASS: Duplicate event ID handled idempotently.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 6: Conflicting transaction state rejected (409)
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      dbMemory.transactions[0].status = 'Completed';
      dbMemory.transactions[0].deliveredCode = 'DIFFERENT-CODE';

      const eventPayload = {
        eventId: 'evt-101',
        version: '1.0',
        orderId: 'ORDER-1',
        voucherId: 'v1',
        playerUid: 'UID-1',
        deliveredCode: 'V-100',
        timestamp: '2026-09-24T12:00:00Z'
      };

      const res = await fetch(`http://127.0.0.1:${port}/api/internal/redemption-result-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Peer-Token': PEER_SYNC_TOKEN },
        body: JSON.stringify(eventPayload),
      });

      assert.strictEqual(res.status, 409);
      assert.strictEqual(dbMemory.transactions[0].deliveredCode, 'DIFFERENT-CODE'); // Untouched
      console.log('  -> PASS: Conflicting transaction state rejected with 409.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 7: Persistence failure rolls back state (500)
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      failSave = true;

      const eventPayload = {
        eventId: 'evt-102',
        version: '1.0',
        orderId: 'ORDER-1',
        voucherId: 'v1',
        playerUid: 'UID-1',
        deliveredCode: 'V-100',
        timestamp: '2026-09-24T12:00:00Z'
      };

      const res = await fetch(`http://127.0.0.1:${port}/api/internal/redemption-result-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Peer-Token': PEER_SYNC_TOKEN },
        body: JSON.stringify(eventPayload),
      });

      assert.strictEqual(res.status, 500);
      assert.strictEqual(dbMemory.transactions[0].status, 'Pending');
      assert.strictEqual(dbMemory.vouchers[0].isUsed, false);
      assert.strictEqual(dbMemory.processedSyncEventIds.length, 0);
      console.log('  -> PASS: Persistence failure triggers full rollback.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 8: Concurrent duplicate events handled safely and lock released
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();

      const eventPayload = {
        eventId: 'evt-103',
        version: '1.0',
        orderId: 'ORDER-1',
        voucherId: 'v1',
        playerUid: 'UID-1',
        deliveredCode: 'V-100',
        timestamp: '2026-09-24T12:00:00Z'
      };

      const [res1, res2] = await Promise.all([
        fetch(`http://127.0.0.1:${port}/api/internal/redemption-result-sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Peer-Token': PEER_SYNC_TOKEN },
          body: JSON.stringify(eventPayload),
        }),
        fetch(`http://127.0.0.1:${port}/api/internal/redemption-result-sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Peer-Token': PEER_SYNC_TOKEN },
          body: JSON.stringify(eventPayload),
        })
      ]);

      const data1 = await res1.json();
      const data2 = await res2.json();

      assert.strictEqual(res1.status, 200);
      assert.strictEqual(res2.status, 200);
      assert.strictEqual(data1.success, true);
      assert.strictEqual(data2.success, true);
      assert.strictEqual(dbMemory.processedSyncEventIds.filter(id => id === 'evt-103').length, 1);
      console.log('  -> PASS: Concurrent duplicate events handled safely and lock released.');
      passed++;
    }

  } finally {
    server.close();
  }

  console.log(`\n=== ALL STEP 45 TESTS PASSED: ${passed}/${total} ===\n`);
}

runTests().catch(err => {
  console.error('\n❌ STEP 45 TEST SUITE FAILED:\n', err);
  process.exit(1);
});
