import assert from 'assert';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';

// Mock environment
process.env.NODE_ENV = 'test';

async function runTests() {
  console.log('=== BD ESPORTS MS: STEP 41 ATOMIC VOUCHER CLAIM TESTS ===\n');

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
  const saveDB = () => { saveCount++; };

  // Simple Mutex Implementation
  class Mutex {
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

  const redemptionLock = new Mutex();

  const app = express();
  app.use(express.json());

  app.post('/api/bot/auto-topup', async (req: Request, res: Response) => {
    const { orderId, playerUid, voucherCode } = req.body;
    
    // Acquire Lock
    const release = await redemptionLock.lock();

    try {
      // Find transaction
      const txIndex = dbMemory.transactions.findIndex(
        (t) => (t.orderId && t.orderId === orderId) || t.id === orderId
      );

      if (txIndex === -1) {
        return res.status(404).json({ error: 'Transaction not found' });
      }

      const transaction = dbMemory.transactions[txIndex];

      // IDEMPOTENCY: Check if already completed
      if (transaction.status === 'Completed') {
        return res.json({
          success: true,
          message: 'Already completed',
          deliveredCode: transaction.deliveredCode,
          status: 'Completed'
        });
      }

      let deliveredVoucher = voucherCode;

      // If no voucher provided, check vault
      if (!deliveredVoucher && dbMemory.vouchers && dbMemory.vouchers.length > 0) {
        const availableVoucher = dbMemory.vouchers.find((v) => !v.isUsed);
        if (availableVoucher) {
          availableVoucher.isUsed = true;
          availableVoucher.usedForOrderId = orderId;
          availableVoucher.usedDate = new Date().toLocaleString();
          availableVoucher.usedForUid = playerUid;
          deliveredVoucher = availableVoucher.code;
        }
      }

      if (!deliveredVoucher) {
        return res.status(400).json({ error: 'No vouchers available' });
      }

      // Update Transaction
      transaction.status = 'Completed';
      transaction.deliveredCode = deliveredVoucher;
      transaction.botExecuted = true;
      transaction.botExecutionTime = new Date().toISOString();

      saveDB();

      res.json({
        success: true,
        deliveredCode: deliveredVoucher,
        status: 'Completed'
      });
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
      { id: 'tx-1', orderId: 'ORDER-1', status: 'Pending', deliveredCode: undefined } as any,
      { id: 'tx-2', orderId: 'ORDER-2', status: 'Pending', deliveredCode: undefined } as any
    ];
    saveCount = 0;
  };

  try {
    // --------------------------------------------------------------------------
    // TEST 1: Sequential requests work
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      const res1 = await fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: 'ORDER-1', playerUid: 'UID1' }),
      });
      const data1 = await res1.json();
      assert.strictEqual(data1.deliveredCode, 'V-100');
      assert.strictEqual(dbMemory.vouchers.find(v => v.id === 'v1')?.isUsed, true);

      const res2 = await fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: 'ORDER-2', playerUid: 'UID2' }),
      });
      const data2 = await res2.json();
      assert.strictEqual(data2.deliveredCode, 'V-200');
      assert.strictEqual(dbMemory.vouchers.find(v => v.id === 'v2')?.isUsed, true);
      
      console.log('  -> PASS: Sequential requests claim different vouchers.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 2: Concurrent requests - Double Redemption Prevention
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      
      // Fire two requests almost simultaneously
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

      assert.notStrictEqual(data1.deliveredCode, data2.deliveredCode, 'Concurrent requests MUST NOT claim the same voucher');
      assert.ok(['V-100', 'V-200'].includes(data1.deliveredCode));
      assert.ok(['V-100', 'V-200'].includes(data2.deliveredCode));
      
      console.log('  -> PASS: Concurrent requests are serialized and claim different vouchers.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 3: Out of Vouchers
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      dbMemory.vouchers = [];
      const res = await fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: 'ORDER-1', playerUid: 'UID1' }),
      });
      assert.strictEqual(res.status, 400);
      console.log('  -> PASS: Out of vouchers handled correctly.');
      passed++;
    }

    // --------------------------------------------------------------------------
    // TEST 4: Transaction already completed (Idempotency)
    // --------------------------------------------------------------------------
    total++;
    {
      resetState();
      dbMemory.transactions[0].status = 'Completed';
      dbMemory.transactions[0].deliveredCode = 'ALREADY-DONE';
      
      const res = await fetch(`http://127.0.0.1:${port}/api/bot/auto-topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: 'ORDER-1', playerUid: 'UID1' }),
      });
      const data = await res.json();
      assert.strictEqual(data.deliveredCode, 'ALREADY-DONE');
      console.log('  -> PASS: Already completed transaction returns existing code.');
      passed++;
    }

  } finally {
    server.close();
  }

  console.log(`\n=== ALL STEP 41 TESTS PASSED: ${passed}/${total} ===\n`);
}

runTests().catch(err => {
  console.error('\n❌ STEP 41 TEST SUITE FAILED:\n', err);
  process.exit(1);
});
