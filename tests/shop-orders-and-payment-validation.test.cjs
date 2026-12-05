/**
 * BD ESPORTS MS — SHOP MY ORDERS SYNC, NOTIFICATION ROUTING & ADMIN RECEIVER VALIDATION E2E TEST
 *
 * Uses isolated temp PersistenceRuntime (never touches data/db.json or data/db.backup.json)
 * and boots real Express server on port 0 via startServer(0).
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROD_DB_PATH = path.resolve('data/db.json');
const PROD_BACKUP_PATH = path.resolve('data/db.backup.json');

function sha256File(p) {
  if (!fs.existsSync(p)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

const preDbHash = sha256File(PROD_DB_PATH);
const preBackupHash = sha256File(PROD_BACKUP_PATH);
assert.strictEqual(preDbHash, preBackupHash, 'Production DB & backup must match before tests');

async function reqJson(baseUrl, route, options = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function run() {
  process.env.NODE_ENV = 'test';
  delete process.env.GEMINI_API_KEY;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_shop_orders_'));
  const primaryPath = path.join(tempDir, 'db.json');
  const backupPath = path.join(tempDir, 'db.backup.json');
  const journalDir = path.join(tempDir, 'journal');

  const { createPersistenceRuntime } = await import('../src/server/persistenceRuntime.ts');
  const runtime = createPersistenceRuntime({ primaryPath, backupPath, journalDir });

  const serverMod = await import('../server.ts');
  const { setPersistenceRuntimeForTest, setDBMemory, startServer } = serverMod;

  setPersistenceRuntimeForTest(runtime);

  const cleanDb = {
    users: [],
    sessions: [],
    adminSessions: [],
    matches: [],
    transactions: [],
    notifications: [],
    scheduledNotifications: [],
    pushSubscriptions: [],
    topupPackages: [
      { id: 'bd_25', name: '25 Diamond', price: 20, categoryId: 'idcode_bd', isOutOfStock: false },
      { id: 'bd_115', name: '115 Diamond', price: 78, categoryId: 'idcode_bd', isOutOfStock: false },
    ],
    topupCategories: [],
    topupProducts: [],
    banners: [],
    vouchers: [],
    deletedMatchIds: [],
    tournamentSubmissions: [],
    tournamentAuditLogs: [],
    prizeAwards: [],
    securityState: { bannedDevices: [] },
    notice: { title: 'Notice', message: '', active: false },
    settings: {
      adminPin: '7788',
      moderatorPin: '1234',
      depositMode: 'admin_review',
      bkashNumber: '01711112222',
      nagadNumber: '01811112222',
      rocketNumber: '01911112222',
      topupBkashNumber: '01612456053',
      topupNagadNumber: '01612456053',
    },
  };
  setDBMemory(cleanDb);

  const httpServer = await startServer(0);
  const port = httpServer.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Admin & User authentication
    const pinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(pinRes.status, 200);
    const adminToken = pinRes.data.token;
    assert(adminToken, 'Admin token required');

    const regA = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'buyer_alpha',
        email: 'alpha@test.local',
        phone: '01755001122',
        password: 'Password123!',
        freeFireUid: '6791758668',
        freeFireIgn: 'AlphaFF',
      },
    });
    assert(regA.status === 200 || regA.status === 201, `Expected 200/201 from register, got ${regA.status}`);
    const userTokenA = regA.data.token;
    const userIdA = regA.data.user.id;

    const regB = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'buyer_beta',
        email: 'beta@test.local',
        phone: '01755003344',
        password: 'Password123!',
        freeFireUid: '9988776655',
        freeFireIgn: 'BetaFF',
      },
    });
    assert(regB.status === 200 || regB.status === 201, `Expected 200/201 from register, got ${regB.status}`);
    const userTokenB = regB.data.token;

    // 2. Reject Admin receiving numbers as senderNumber in Direct Topup Order
    for (const badSender of ['01612456053', '+8801612456053', '01711112222', '01811112222', '12345']) {
      const badOrderRes = await reqJson(baseUrl, '/api/topup/order', {
        method: 'POST',
        token: userTokenA,
        body: {
          packageId: 'bd_25',
          playerUid: '6791758668',
          paymentMethod: 'bkash',
          senderNumber: badSender,
          trxId: 'DKC0EMM001',
        },
      });
      assert.strictEqual(
        badOrderRes.status,
        400,
        `Should reject admin/invalid senderNumber "${badSender}" with 400, got ${badOrderRes.status}`
      );
      assert.strictEqual(badOrderRes.data.success, false);
    }

    // 3. Reject Admin receiving numbers as senderNumber in Wallet Deposit
    const badDepositRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: userTokenA,
      body: {
        transaction: {
          id: 'TXN-BAD-ADMIN-NUM',
          type: 'deposit',
          method: 'bKash',
          amount: 100,
          senderNumber: '01711112222',
          trxId: 'DEPADM9911',
          status: 'pending',
        },
      },
    });
    assert.strictEqual(badDepositRes.status, 400, 'Deposit with admin receiving number must be rejected');

    // 4. Reject spam TrxID in Direct Topup Order
    const spamOrderRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userTokenA,
      body: {
        packageId: 'bd_25',
        playerUid: '6791758668',
        paymentMethod: 'bkash',
        senderNumber: '01836196844',
        trxId: 'TEST1234',
      },
    });
    assert.strictEqual(spamOrderRes.status, 400, 'Spam TrxID must be rejected');

    // 5. Place real Direct Send Money Order as User A
    const orderResA = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userTokenA,
      body: {
        packageId: 'bd_25',
        playerUid: '6791758668',
        paymentMethod: 'bkash',
        senderNumber: '01836196844',
        trxId: 'DKC0EMMRTG',
      },
    });
    assert.strictEqual(orderResA.status, 200);
    assert.strictEqual(orderResA.data.success, true);
    assert.strictEqual(orderResA.data.status, 'pending');
    assert.strictEqual(orderResA.data.transaction.userId, userIdA);
    assert.strictEqual(orderResA.data.transaction.trxId, 'DKC0EMMRTG');
    const orderIdA = orderResA.data.orderId;
    const txnIdA = orderResA.data.transaction.id;

    // 6. Duplicate TrxID must return 409
    const dupRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userTokenA,
      body: {
        packageId: 'bd_25',
        playerUid: '6791758668',
        paymentMethod: 'bkash',
        senderNumber: '01836196844',
        trxId: 'DKC0EMMRTG',
      },
    });
    assert.strictEqual(dupRes.status, 409, 'Duplicate TrxID must return 409');

    // 7. User A sees pending order via /api/sync-all (even if Bearer has stale admin token + X-User-Token)
    const syncA1 = await reqJson(baseUrl, '/api/sync-all', {
      token: 'stale-expired-token',
      headers: { 'X-User-Token': userTokenA },
    });
    assert.strictEqual(syncA1.status, 200);
    assert(
      syncA1.data.transactions.some((t) => t.orderId === orderIdA && t.status === 'pending'),
      'User A must see newly placed pending order in /api/sync-all'
    );
    const notifOrderA = syncA1.data.notifications.find((n) => n.id === `NOTIF-ORDER-${orderIdA}`);
    assert(notifOrderA, 'Order notification must exist for User A');
    assert.strictEqual(notifOrderA.linkTab, 'shop');
    assert.strictEqual(notifOrderA.openOrders, true);

    // 8. User B must NOT see User A's order without orderId
    const syncB = await reqJson(baseUrl, '/api/sync-all', { token: userTokenB });
    assert.strictEqual(syncB.status, 200);
    assert(
      !syncB.data.transactions.some((t) => t.orderId === orderIdA),
      'User B must NOT see User A order'
    );

    // 9. Guest Direct Send Money order + cryptographic guestAccessToken recovery (bare X-My-Order-Ids must NOT expose order)
    const guestOrderRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      body: {
        packageId: 'bd_115',
        playerUid: '5544332211',
        paymentMethod: 'nagad',
        senderNumber: '01922334455',
        trxId: 'NGD9988776',
      },
    });
    assert.strictEqual(guestOrderRes.status, 200);
    assert.strictEqual(guestOrderRes.data.success, true);
    const guestOrderId = guestOrderRes.data.orderId;
    const guestTxnId = guestOrderRes.data.transaction.id;
    const guestAccessToken = guestOrderRes.data.guestAccessToken;
    assert(
      typeof guestOrderId === 'string' && /^MS-[A-F0-9]{16}$/.test(guestOrderId),
      `Expected 16-hex cryptographic orderId, got ${guestOrderId}`
    );
    assert(
      typeof guestAccessToken === 'string' && /^gst_[a-f0-9]{64}$/.test(guestAccessToken),
      'Guest direct-pay order must return cryptographic guestAccessToken'
    );

    const bareOrderLookup = await reqJson(baseUrl, '/api/sync-all', {
      headers: { 'X-My-Order-Ids': guestOrderId },
    });
    assert.strictEqual(bareOrderLookup.status, 200);
    assert(
      !bareOrderLookup.data.transactions.some((t) => t.orderId === guestOrderId),
      'Bare X-My-Order-Ids without guestAccessToken must NOT expose guest order'
    );

    const guestSyncBefore = await reqJson(baseUrl, '/api/sync-all', {
      headers: { 'X-Guest-Order-Tokens': `${guestOrderId}:${guestAccessToken}` },
    });
    assert.strictEqual(guestSyncBefore.status, 200);
    assert(
      guestSyncBefore.data.transactions.some((t) => t.orderId === guestOrderId && t.status === 'pending'),
      'Guest direct-pay order must be returned via X-Guest-Order-Tokens'
    );
    assert(
      !guestSyncBefore.data.transactions.some((t) => t.orderId === orderIdA),
      'Guest X-Guest-Order-Tokens must NOT expose unrelated orders'
    );

    // 10. Connect real-time SSE streams BEFORE Admin approves orders to verify immediate push (no manual refresh)
    const openSseListener = (url) => {
      const events = [];
      const controller = new AbortController();
      let connectedResolve;
      const connectedPromise = new Promise((r) => (connectedResolve = r));

      const readerPromise = (async () => {
        const res = await fetch(url, {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal,
        });
        assert.strictEqual(res.status, 200, `Expected 200 from SSE ${url}`);
        assert((res.headers.get('content-type') || '').includes('text/event-stream'));

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            if (!frame.trim() || frame.trim().startsWith(':')) continue;
            let evtName = 'message';
            let dataLine = '';
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) evtName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
            }
            if (evtName === 'connected') {
              connectedResolve();
            } else if (dataLine) {
              try {
                events.push({ event: evtName, data: JSON.parse(dataLine) });
              } catch {}
            }
          }
        }
      })().catch((err) => {
        if (err && err.name !== 'AbortError') throw err;
      });

      return {
        events,
        waitConnected: () =>
          Promise.race([
            connectedPromise,
            new Promise((_, rej) => setTimeout(() => rej(new Error('SSE connect timeout')), 2000)),
          ]),
        close: () => {
          controller.abort();
          return readerPromise;
        },
      };
    };

    const sseUserA = openSseListener(`${baseUrl}/api/events/transactions?userToken=${encodeURIComponent(userTokenA)}`);
    const sseUserB = openSseListener(`${baseUrl}/api/events/transactions?userToken=${encodeURIComponent(userTokenB)}`);
    const sseGuest = openSseListener(`${baseUrl}/api/events/transactions?guestOrderTokens=${encodeURIComponent(`${guestOrderId}:${guestAccessToken}`)}`);

    await Promise.all([sseUserA.waitConnected(), sseUserB.waitConnected(), sseGuest.waitConnected()]);

    try {
      // 11. Admin approves User A's order with manual deliveredCode -> User A gets immediate SSE event, User B does NOT
      const approveResA = await reqJson(baseUrl, `/api/transactions/${txnIdA}`, {
        method: 'PUT',
        token: adminToken,
        body: {
          status: 'approved',
          deliveredCode: 'BDMB-T-S-9988\nPIN : 1122-3344-5566-7788',
        },
      });
      assert.strictEqual(approveResA.status, 200);
      assert.strictEqual(approveResA.data.success, true);
      assert.strictEqual(approveResA.data.transaction.status, 'approved');
      assert.strictEqual(approveResA.data.notification.openOrders, true);
      assert.strictEqual(approveResA.data.notification.category, 'shop');
      assert(typeof approveResA.data.transaction.createdAt === 'number', 'createdAt timestamp must be stored');
      assert(typeof approveResA.data.transaction.updatedAt === 'number', 'updatedAt timestamp must be stored');

      // Wait briefly for SSE delivery (< 500ms)
      const waitUntil = async (fn, msg) => {
        const deadline = Date.now() + 1500;
        while (Date.now() < deadline) {
          if (fn()) return;
          await new Promise((r) => setTimeout(r, 25));
        }
        assert(fn(), msg);
      };

      await waitUntil(
        () => sseUserA.events.some((e) => e.event === 'transaction_updated' && e.data?.transaction?.orderId === orderIdA),
        'User A must receive immediate SSE transaction_updated event when admin approves order'
      );

      const sseEventA = sseUserA.events.find(
        (e) => e.event === 'transaction_updated' && e.data?.transaction?.orderId === orderIdA
      );
      assert.strictEqual(sseEventA.data.transaction.status, 'approved');
      assert.strictEqual(sseEventA.data.transaction.deliveredCode, 'BDMB-T-S-9988\nPIN : 1122-3344-5566-7788');
      assert.strictEqual(
        sseUserB.events.some((e) => e.data?.transaction?.orderId === orderIdA),
        false,
        'User B must NOT receive User A SSE order update'
      );

      const syncA2 = await reqJson(baseUrl, '/api/sync-all', { token: userTokenA });
      const updatedOrderA = syncA2.data.transactions.find((t) => t.orderId === orderIdA);
      assert(updatedOrderA, 'Approved order must remain visible for User A');
      assert.strictEqual(updatedOrderA.status, 'approved');
      assert.strictEqual(updatedOrderA.deliveredCode, 'BDMB-T-S-9988\nPIN : 1122-3344-5566-7788');

      // 12. Admin approves guest order too -> guest SSE receives sanitized update immediately + X-Guest-Order-Tokens sync sees it
      const approveGuestRes = await reqJson(baseUrl, `/api/transactions/${guestTxnId}`, {
        method: 'PUT',
        token: adminToken,
        body: { status: 'approved' },
      });
      assert.strictEqual(approveGuestRes.status, 200);

      await waitUntil(
        () => sseGuest.events.some((e) => e.event === 'transaction_updated' && e.data?.transaction?.orderId === guestOrderId),
        'Guest must receive immediate SSE transaction_updated event for verified guestOrderToken'
      );
      const guestSseEvt = sseGuest.events.find(
        (e) => e.event === 'transaction_updated' && e.data?.transaction?.orderId === guestOrderId
      );
      assert.strictEqual(guestSseEvt.data.transaction.status, 'approved');
      assert.strictEqual(guestSseEvt.data.transaction.trxId, undefined, 'Guest SSE payload must not leak TrxID');
      assert.strictEqual(guestSseEvt.data.transaction.senderNumber, undefined, 'Guest SSE payload must not leak senderNumber');

      const guestSyncAfter = await reqJson(baseUrl, '/api/sync-all', {
        headers: { 'X-Guest-Order-Tokens': `${guestOrderId}:${guestAccessToken}` },
      });
      const updatedGuestOrder = guestSyncAfter.data.transactions.find((t) => t.orderId === guestOrderId);
      assert(updatedGuestOrder, 'Approved guest order must remain visible with valid token');
      assert.strictEqual(updatedGuestOrder.status, 'approved');
    } finally {
      await Promise.all([sseUserA.close(), sseUserB.close(), sseGuest.close()]);
    }

    // 13. Verify orderUtils descending timestamp sort and Pending / Approved / Rejected grouping
    const {
      getTransactionTimestamp,
      sortTransactionsDesc,
      groupAndSortOrders,
      normalizeOrderStatusGroup,
    } = await import('../src/utils/orderUtils.ts');

    const sampleOrders = [
      { id: 'TXN-1700000001000-1', orderId: 'MS-1', status: 'pending', date: '1/1/2026, 10:00:00 AM' },
      { id: 'TXN-1700000005000-2', orderId: 'MS-2', status: 'approved', createdAt: 1700000005000, date: '1/1/2026, 10:05:00 AM' },
      { id: 'TXN-1700000003000-3', orderId: 'MS-3', status: 'pending', createdAt: 1700000003000, date: '1/1/2026, 10:03:00 AM' },
      { id: 'TXN-1700000002000-4', orderId: 'MS-4', status: 'rejected', createdAt: 1700000002000, date: '1/1/2026, 10:02:00 AM' },
      { id: 'TXN-1700000006000-5', orderId: 'MS-5', status: 'Completed', createdAt: 1700000006000, date: '1/1/2026, 10:06:00 AM' },
      { id: 'TXN-1700000004000-6', orderId: 'MS-6', status: 'cancelled', createdAt: 1700000004000, date: '1/1/2026, 10:04:00 AM' },
    ];

    assert.strictEqual(getTransactionTimestamp(sampleOrders[0]), 1700000001000);
    assert.strictEqual(normalizeOrderStatusGroup('Completed'), 'approved');
    assert.strictEqual(normalizeOrderStatusGroup('cancelled'), 'rejected');
    assert.strictEqual(normalizeOrderStatusGroup('pending'), 'pending');

    const descSorted = sortTransactionsDesc(sampleOrders);
    assert.deepStrictEqual(
      descSorted.map((o) => o.orderId),
      ['MS-5', 'MS-2', 'MS-6', 'MS-3', 'MS-4', 'MS-1'],
      'sortTransactionsDesc must order newest timestamp first'
    );

    const grouped = groupAndSortOrders(sampleOrders);
    assert.deepStrictEqual(grouped.pending.map((o) => o.orderId), ['MS-3', 'MS-1']);
    assert.deepStrictEqual(grouped.approved.map((o) => o.orderId), ['MS-5', 'MS-2']);
    assert.deepStrictEqual(grouped.rejected.map((o) => o.orderId), ['MS-6', 'MS-4']);

    console.log('✅ ALL SHOP ORDERS, REALTIME SSE & SORT/GROUPING TESTS PASSED!');
  } finally {
    if (typeof httpServer.gracefulShutdown === 'function') {
      await httpServer.gracefulShutdown('TEST_DONE', { exitProcess: false });
    } else {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    fs.rmSync(tempDir, { recursive: true, force: true });

    const postDbHash = sha256File(PROD_DB_PATH);
    const postBackupHash = sha256File(PROD_BACKUP_PATH);
    assert.strictEqual(postDbHash, preDbHash, 'Production data/db.json MUST NOT be modified by tests');
    assert.strictEqual(postBackupHash, preBackupHash, 'Production data/db.backup.json MUST NOT be modified by tests');
  }
}

run().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
