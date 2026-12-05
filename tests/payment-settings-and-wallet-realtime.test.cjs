/**
 * BD ESPORTS MS — PAYMENT SETTINGS PERSISTENCE, ADD MONEY / WALLET & REALTIME SSE E2E TEST
 *
 * Uses isolated temp PersistenceRuntime (never touches data/db.json or data/db.backup.json)
 * and boots real Express server on port 0 via startServer(0).
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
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

function connectSseClient(port, route) {
  return new Promise((resolve, reject) => {
    const events = [];
    const waiters = [];
    let buffer = '';

    const req = http.get({
      hostname: '127.0.0.1',
      port,
      path: route,
      headers: { Accept: 'text/event-stream' },
    }, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE connection failed with HTTP ${res.statusCode}`));
        return;
      }

      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() || '';
        for (const block of blocks) {
          if (!block.trim() || block.trim().startsWith(':')) continue;
          let eventName = 'message';
          const dataLines = [];
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length > 0) {
            let parsed = dataLines.join('\n');
            try {
              parsed = JSON.parse(parsed);
            } catch {}
            const evt = { event: eventName, data: parsed };
            events.push(evt);
            for (let i = waiters.length - 1; i >= 0; i--) {
              const w = waiters[i];
              if (w.predicate(evt)) {
                clearTimeout(w.timer);
                waiters.splice(i, 1);
                w.resolve(evt);
              }
            }
          }
        }
      });

      const waitForEvent = (predicate, timeoutMs = 4000) => {
        const existing = events.find(predicate);
        if (existing) return Promise.resolve(existing);
        return new Promise((resWait, rejWait) => {
          const timer = setTimeout(() => {
            const idx = waiters.findIndex((w) => w.resolve === resWait);
            if (idx >= 0) waiters.splice(idx, 1);
            rejWait(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms. Received: ${JSON.stringify(events)}`));
          }, timeoutMs);
          waiters.push({ predicate, resolve: resWait, timer });
        });
      };

      const close = () => {
        try {
          req.destroy();
          res.destroy();
        } catch {}
      };

      resolve({ events, waitForEvent, close });
    });

    req.on('error', reject);
  });
}

async function run() {
  process.env.NODE_ENV = 'test';
  delete process.env.GEMINI_API_KEY;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_pay_realtime_'));
  const primaryPath = path.join(tempDir, 'db.json');
  const backupPath = path.join(tempDir, 'db.backup.json');
  const journalDir = path.join(tempDir, 'journal');

  const { createPersistenceRuntime } = await import('../src/server/persistenceRuntime.ts');
  const { sortTransactionsDesc } = await import('../src/utils/orderUtils.ts');
  const runtime = createPersistenceRuntime({ primaryPath, backupPath, journalDir });

  const serverMod = await import('../server.ts');
  const { setPersistenceRuntimeForTest, setDBMemory, startServer } = serverMod;

  setPersistenceRuntimeForTest(runtime);

  const cleanDb = {
    users: [],
    sessions: [],
    adminSessions: [],
    securityState: { failedPinAttempts: 0, lockUntil: 0, logs: [] },
    settings: {
      bkashNumber: '01612456053',
      nagadNumber: '01612456053',
      rocketNumber: '01612456053',
      tournamentBkashNumber: '01612456053',
      tournamentNagadNumber: '01612456053',
      tournamentRocketNumber: '01612456053',
      topupBkashNumber: '01612456053',
      topupNagadNumber: '01612456053',
      topupRocketNumber: '01612456053',
      adminPin: '7788',
      moderatorPin: '1234',
      depositMode: 'admin_review',
    },
    notice: { id: 'n1', title: 'Notice', message: 'Welcome', isActive: false },
    deletedMatchIds: [],
    matches: [],
    transactions: [],
    notifications: [],
    vouchers: [],
    banners: [],
    topupCategories: [],
    topupProducts: [],
    topupPackages: [],
    scheduledNotifications: [],
    tournamentSubmissions: [],
    tournamentAuditLogs: [],
    prizeAwards: [],
  };

  setDBMemory(cleanDb);

  const httpServer = await startServer(0);
  const port = httpServer.address().port;
  assert.notStrictEqual(port, 3000, 'Isolated test server must NOT bind to port 3000');
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`[Setup] Isolated real server started on ${baseUrl}`);

  let sseClient = null;
  try {
    // 1. Register user + verify admin PIN
    const reg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'wallet_tester',
        email: 'wallettest@example.com',
        phone: '01711223344',
        password: 'Password123!',
        freeFireUid: '1122334455',
        freeFireIgn: 'WalletTesterFF',
      },
    });
    assert(reg.status === 200 || reg.status === 201, `Expected 200/201 from register, got ${reg.status}: ${JSON.stringify(reg.data)}`);
    assert(reg.data.token, 'User session token required');
    const userToken = reg.data.token;
    const userId = reg.data.user.id;

    const pinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(pinRes.status, 200);
    assert.strictEqual(pinRes.data.role, 'owner');
    const adminToken = pinRes.data.token;

    // 2. Unauthenticated POST /api/settings must return 401
    const unauthSettings = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      body: { bkashNumber: '01799998888' },
    });
    assert.strictEqual(unauthSettings.status, 401, 'Unauthenticated settings update must be rejected with 401');
    console.log('[PASS] 1. Unauthenticated POST /api/settings rejected (401)');

    // 3. Connect SSE client with user token
    sseClient = await connectSseClient(port, `/api/events/transactions?userToken=${encodeURIComponent(userToken)}`);
    const connectedEvt = await sseClient.waitForEvent((e) => e.event === 'connected');
    assert.strictEqual(connectedEvt.data.ok, true);
    assert.strictEqual(connectedEvt.data.scopedUser, true);
    assert.strictEqual(connectedEvt.data.isOwner, false);
    console.log('[PASS] 2. SSE stream connected for user session');

    // 4. Admin updates payment numbers -> persisted on disk + SSE broadcasts settings_updated immediately
    const saveSettingsRes = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: adminToken,
      body: {
        settings: {
          bkashNumber: '01755667788',
          nagadNumber: '01855667788',
          rocketNumber: '01955667788',
          tournamentBkashNumber: '01755667788',
          tournamentNagadNumber: '01855667788',
          tournamentRocketNumber: '01955667788',
          topupBkashNumber: '01755667788',
          topupNagadNumber: '01855667788',
          topupRocketNumber: '01955667788',
        },
      },
    });
    assert.strictEqual(saveSettingsRes.status, 200);
    assert.strictEqual(saveSettingsRes.data.settings.bkashNumber, '01755667788');
    assert.strictEqual(saveSettingsRes.data.settings.tournamentBkashNumber, '01755667788');
    assert.strictEqual(saveSettingsRes.data.settings.topupBkashNumber, '01755667788');

    const sseSettingsEvt = await sseClient.waitForEvent(
      (e) => e.event === 'settings_updated' && e.data?.settings?.bkashNumber === '01755667788'
    );
    assert.strictEqual(sseSettingsEvt.data.settings.tournamentNagadNumber, '01855667788');
    assert.strictEqual(sseSettingsEvt.data.settings.topupRocketNumber, '01955667788');

    // Check GET /api/settings and GET /api/sync-all and persisted JSON on disk
    const getSettingsRes = await reqJson(baseUrl, '/api/settings');
    assert.strictEqual(getSettingsRes.status, 200);
    assert.strictEqual(getSettingsRes.data.settings.bkashNumber, '01755667788');
    assert.strictEqual(getSettingsRes.data.settings.tournamentBkashNumber, '01755667788');
    assert.strictEqual(getSettingsRes.data.settings.topupBkashNumber, '01755667788');

    const syncAllRes = await reqJson(baseUrl, '/api/sync-all', { token: userToken });
    assert.strictEqual(syncAllRes.status, 200);
    assert.strictEqual(syncAllRes.data.settings.bkashNumber, '01755667788');
    assert.strictEqual(syncAllRes.data.settings.tournamentNagadNumber, '01855667788');

    const diskPrimary = JSON.parse(fs.readFileSync(primaryPath, 'utf8'));
    assert.strictEqual(diskPrimary.settings.bkashNumber, '01755667788');
    assert.strictEqual(diskPrimary.settings.tournamentBkashNumber, '01755667788');
    assert.strictEqual(diskPrimary.settings.topupBkashNumber, '01755667788');
    console.log('[PASS] 3. Admin payment number update persisted to disk, GET /api/settings, /api/sync-all, and SSE settings_updated');

    // 5. Partial update (e.g. only topupBkashNumber or noticeText) must NOT wipe or revert tournament numbers
    const partialRes = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: adminToken,
      body: { settings: { noticeText: 'Server Notice Updated' } },
    });
    assert.strictEqual(partialRes.status, 200);
    assert.strictEqual(partialRes.data.settings.bkashNumber, '01755667788');
    assert.strictEqual(partialRes.data.settings.tournamentBkashNumber, '01755667788');
    assert.strictEqual(partialRes.data.settings.noticeText, 'Server Notice Updated');
    console.log('[PASS] 4. Partial settings save preserves all saved payment numbers');

    // 6. Add Money deposit validation & real-time SSE approve/revoke flow
    const adminNumDeposit = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: userToken,
      body: {
        transaction: {
          id: 'dep_bad_admin_num',
          type: 'deposit',
          amount: 250,
          method: 'bKash',
          senderNumber: '01755667788', // admin's receiving number!
          trxId: 'REALTRX9001',
        },
      },
    });
    assert.strictEqual(adminNumDeposit.status, 400, 'Deposit using admin receiving number must be rejected with 400');

    const spamDeposit = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: userToken,
      body: {
        transaction: {
          id: 'dep_spam',
          type: 'deposit',
          amount: 250,
          method: 'bKash',
          senderNumber: '01711223344',
          trxId: '123456',
        },
      },
    });
    assert.strictEqual(spamDeposit.status, 400, 'Spam TrxID must be rejected with 400');

    const validDep = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: userToken,
      body: {
        transaction: {
          id: 'dep_valid_250',
          type: 'deposit',
          amount: 250,
          method: 'bKash',
          senderNumber: '01711223344',
          trxId: 'BK89XZ4421',
          description: 'Wallet Deposit via bKash (TrxID: BK89XZ4421)',
          status: 'approved', // server must force to pending
          createdAt: Date.now() - 2000,
        },
      },
    });
    assert.strictEqual(validDep.status, 200);
    assert.strictEqual(validDep.data.transaction.status, 'pending');
    assert.strictEqual(validDep.data.balance, 0);

    // Duplicate TrxID must return 409
    const dupDep = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: userToken,
      body: {
        transaction: {
          id: 'dep_dup_250',
          type: 'deposit',
          amount: 250,
          method: 'bKash',
          senderNumber: '01711223344',
          trxId: 'bk89xz4421',
        },
      },
    });
    assert.strictEqual(dupDep.status, 409, 'Duplicate TrxID must be rejected with 409');
    console.log('[PASS] 5. Deposit validation blocks admin number (400), spam TrxID (400), duplicate TrxID (409), forces pending');

    // Admin approves deposit -> user receives SSE transaction_updated with balance: 250
    const approveRes = await reqJson(baseUrl, '/api/transactions/dep_valid_250', {
      method: 'PUT',
      token: adminToken,
      body: { status: 'approved' },
    });
    assert.strictEqual(approveRes.status, 200);
    assert.strictEqual(approveRes.data.transaction.status, 'approved');
    assert.strictEqual(approveRes.data.balance, 250);

    const sseApproveEvt = await sseClient.waitForEvent(
      (e) => e.event === 'transaction_updated' && e.data?.transaction?.id === 'dep_valid_250' && e.data?.transaction?.status === 'approved'
    );
    assert.strictEqual(sseApproveEvt.data.balance, 250);
    console.log('[PASS] 6. Deposit approved by Admin -> authoritative balance 250 streamed via SSE');

    // Admin fraud-revokes approved deposit -> user balance reverses to 0 via SSE
    const revokeRes = await reqJson(baseUrl, '/api/transactions/dep_valid_250', {
      method: 'PUT',
      token: adminToken,
      body: { status: 'rejected' },
    });
    assert.strictEqual(revokeRes.status, 200);
    assert.strictEqual(revokeRes.data.transaction.status, 'rejected');
    assert.strictEqual(revokeRes.data.balance, 0);

    const sseRevokeEvt = await sseClient.waitForEvent(
      (e) => e.event === 'transaction_updated' && e.data?.transaction?.id === 'dep_valid_250' && e.data?.transaction?.status === 'rejected'
    );
    assert.strictEqual(sseRevokeEvt.data.balance, 0);
    console.log('[PASS] 7. Fraud revoke reversed deposit & streamed balance 0 via SSE');

    // 7. Admin manual balance adjustment (uses adminAuth) + Withdraw + Withdraw reject refund
    const manualAddRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: adminToken,
      body: {
        transaction: {
          id: 'adj_add_500',
          userId,
          type: 'deposit',
          amount: 500,
          method: 'Admin',
          description: 'Admin Manual Add: Bonus',
          status: 'approved',
          createdAt: Date.now() - 1000,
        },
      },
    });
    assert.strictEqual(manualAddRes.status, 200);
    assert.strictEqual(manualAddRes.data.transaction.status, 'approved');
    assert.strictEqual(manualAddRes.data.balance, 500);

    const withdrawRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: userToken,
      body: {
        transaction: {
          id: 'wd_150',
          type: 'withdraw',
          amount: 150,
          method: 'Nagad',
          senderNumber: '01711223344',
          description: 'Withdraw to Nagad (01711223344)',
          createdAt: Date.now(),
        },
      },
    });
    assert.strictEqual(withdrawRes.status, 200);
    assert.strictEqual(withdrawRes.data.transaction.status, 'pending');
    assert.strictEqual(withdrawRes.data.balance, 350);

    const rejectWdRes = await reqJson(baseUrl, '/api/transactions/wd_150', {
      method: 'PUT',
      token: adminToken,
      body: { status: 'rejected' },
    });
    assert.strictEqual(rejectWdRes.status, 200);
    assert.strictEqual(rejectWdRes.data.balance, 500);

    const sseWdRefundEvt = await sseClient.waitForEvent(
      (e) => e.event === 'transaction_updated' && e.data?.transaction?.id === 'wd_150' && e.data?.transaction?.status === 'rejected'
    );
    assert.strictEqual(sseWdRefundEvt.data.balance, 500);

    // Verify descending timestamp sort order on transactions
    const sorted = sortTransactionsDesc([
      validDep.data.transaction,
      manualAddRes.data.transaction,
      withdrawRes.data.transaction,
    ]);
    assert.deepStrictEqual(sorted.map((t) => t.id), ['wd_150', 'adj_add_500', 'dep_valid_250']);
    console.log('[PASS] 8. Admin balance add, pending withdraw reserve (350), withdraw reject refund (500), and newest-first sorting verified');
  } finally {
    if (sseClient) sseClient.close();
    if (typeof httpServer.gracefulShutdown === 'function') {
      await httpServer.gracefulShutdown('TEST', { exitProcess: false });
    } else {
      await new Promise((res) => httpServer.close(res));
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }

  const postDbHash = sha256File(PROD_DB_PATH);
  const postBackupHash = sha256File(PROD_BACKUP_PATH);
  assert.strictEqual(postDbHash, preDbHash, 'Production data/db.json MUST NOT be modified');
  assert.strictEqual(postBackupHash, preBackupHash, 'Production data/db.backup.json MUST NOT be modified');
  console.log(`\n[PASS] Production DB & backup SHA-256 unchanged: ${postDbHash}`);
  console.log('=== ALL PAYMENT SETTINGS & WALLET REALTIME TESTS PASSED! ===\n');
}

run().catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
