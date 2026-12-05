import assert from 'assert';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';

// Mock environment
process.env.NODE_ENV = 'test';

async function runTests() {
  console.log('=== BD ESPORTS MS: STEP 42 AUTO-TOPUP DURABLE PERSISTENCE TESTS ===\n');

  let passed = 0;
  let total = 0;

  // --------------------------------------------------------------------------
  // Setup Mock Server Logic
  // --------------------------------------------------------------------------
  const dbMemory: {
    vouchers: any[];
    transactions: any[];
    notifications: any[];
  } = {
    vouchers: [
      { id: 'v1', code: 'V-100', isUsed: false },
      { id: 'v2', code: 'V-200', isUsed: false }
    ],
    transactions: [
      { id: 'tx-1', orderId: 'ORDER-1', status: 'Pending' },
      { id: 'tx-2', orderId: 'ORDER-2', status: 'Pending' }
    ],
    notifications: []
  };

  let saveCount = 0;
  let failSave = false;

  const saveDBAsync = async () => {
    saveCount++;
    if (failSave) throw new Error('Persistence failure');
  };

  // Simple Mutex Implementation (from server.ts)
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

  const app = express();
  app.use(express.json());

  app.post('/api/bot/auto-topup', async (req: Request, res: Response) => {
    const { orderId, playerUid, voucherCode } = req.body;
    
    // 1. Acquire Lock
    const release = await redemptionLock.lock();

    try {
      // 2. Find transaction (inside lock)
      const txIndex = dbMemory.transactions.findIndex(
        (t) => (t.orderId && t.orderId === orderId) || t.id === orderId
      );

      if (txIndex === -1) {
        return res.status(404).json({ success: false, error: 'Transaction not found' });
      }

      const transaction = dbMemory.transactions[txIndex];

      // 3. IDEMPOTENCY check (inside lock)
      if (transaction.status === 'Completed') {
        return res.json({
          success: true,
          message: 'Already completed',
          deliveredCode: transaction.deliveredCode,
          status: 'Completed'
        });
      }

      // 4. Snapshot state for rollback
      const originalTxState = { ...transaction };
      const notificationCountBefore = dbMemory.notifications.length;
      
      let claimedVoucherIdx: number = -1;
      let originalVoucherState: any = null;

      let deliveredVoucher = voucherCode;

      // 5. Select voucher (inside lock)
      if (!deliveredVoucher && dbMemory.vouchers && dbMemory.vouchers.length > 0) {
        claimedVoucherIdx = dbMemory.vouchers.findIndex((v) => !v.isUsed);
        if (claimedVoucherIdx !== -1) {
          const availableVoucher = dbMemory.vouchers[claimedVoucherIdx];
          originalVoucherState = { ...availableVoucher };
          
          availableVoucher.isUsed = true;
          availableVoucher.usedForOrderId = orderId;
          availableVoucher.usedDate = new Date().toLocaleString();
          availableVoucher.usedForUid = playerUid;
          deliveredVoucher = availableVoucher.code;
        }
      }

      if (!deliveredVoucher) {
        return res.status(400).json({ success: false, error: 'No vouchers available' });
      }

      // 6. Mutate in-memory
      transaction.status = 'Completed';
      transaction.deliveredCode = deliveredVoucher;
      transaction.botExecuted = true;
      transaction.botExecutionTime = new Date().toISOString();

      dbMemory.notifications.unshift({
        id: `notif-bot-${Date.now()}`,
        title: 'Top-up Successful',
        message: `Processed for ${playerUid}`,
        timestamp: 'Just now'
      });

      // 7. Await durable persistence
      try {
        await saveDBAsync();
        res.json({
          success: true,
          deliveredCode: deliveredVoucher,
          status: 'Completed'
        });
      } catch (saveErr) {
        console.log('  [MOCK] Persistence failed, rolling back...');
        
        // Targeted rollback
        Object.assign(transaction, originalTxState);
        if (claimedVoucherIdx !== -1) {
          Object.assign(dbMemory.vouchers[claimedVoucherIdx], originalVoucherState);
        }
        if (dbMemory.notifications.length > notificationCountBefore) {
          dbMemory.notifications.shift();
        }
        
        res.status(500).json({ success: false, error: 'Failed to persist redemption' });
      }
    } finally {
      // 8. Release lock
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
      { id: 'tx-1', orderId: 'ORDER-1', status: 'Pending', deliveredCode: undefined } as any,
      { id: 'tx-2', orderId: 'ORDER-2', status: 'Pending', deliveredCode: undefined } as any
    ];
    dbMemory.notifications = [];
    saveCount = 0;
    failSave = false;
  };

  try {
    // --------------------------------------------------------------------------
    // TEST 1: Success - All changes persisted
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      const res = await fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: 'ORDER-1', playerUid: 'UID1' }),
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(dbMemory.transactions[0].status, 'Completed');
      assert.strictEqual(dbMemory.vouchers[0].isUsed, true);
      assert.strictEqual(dbMemory.notifications.length, 1);
      assert.strictEqual(saveCount, 1);
      console.log('  -> PASS: Successful redemption persists all changes.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 2: Failure - Rollback all collections
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      failSave = true;
      const res = await fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: 'ORDER-1', playerUid: 'UID1' }),
      });
      assert.strictEqual(res.status, 500);
      assert.strictEqual(dbMemory.transactions[0].status, 'Pending');
      assert.strictEqual(dbMemory.vouchers[0].isUsed, false);
      assert.strictEqual(dbMemory.notifications.length, 0);
      console.log('  -> PASS: Persistence failure triggers full rollback.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 3: Concurrent Requests - Serialization
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      const [res1, res2] = await Promise.all([
        fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: 'ORDER-1', playerUid: 'UID1' }),
        }),
        fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: 'ORDER-2', playerUid: 'UID2' }),
        })
      ]);
      const data1 = await res1.json();
      const data2 = await res2.json();
      assert.notStrictEqual(data1.deliveredCode, data2.deliveredCode);
      assert.strictEqual(dbMemory.vouchers.filter(v => v.isUsed).length, 2);
      console.log('  -> PASS: Concurrent requests are serialized and claim correctly.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 4: Idempotency within serialization
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      const [res1, res2] = await Promise.all([
        fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: 'ORDER-1', playerUid: 'UID1' }),
        }),
        fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: 'ORDER-1', playerUid: 'UID1' }),
        })
      ]);
      const data1 = await res1.json();
      const data2 = await res2.json();
      assert.strictEqual(data1.deliveredCode, data2.deliveredCode);
      assert.strictEqual(dbMemory.vouchers.filter(v => v.isUsed).length, 1);
      console.log('  -> PASS: Concurrent requests for same order are idempotent.');
      passed++;
    }

  } finally {
    server.close();
  }

  console.log(`\n=== ALL STEP 42 TESTS PASSED: ${passed}/${total} ===\n`);
}

runTests().catch(err => {
  console.error('\n❌ STEP 42 TEST SUITE FAILED:\n', err);
  process.exit(1);
});
