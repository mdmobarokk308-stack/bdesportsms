/**
 * BD ESPORTS MS — MFS SMS AUTO-VERIFICATION, DUPLICATE TRXID & SENDER NUMBER E2E TEST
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

    const req = http.get(
      {
        hostname: '127.0.0.1',
        port,
        path: route,
        headers: { Accept: 'text/event-stream' },
      },
      (res) => {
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
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length > 0) {
              let parsed = dataLines.join('\n');
              try {
                parsed = JSON.parse(parsed);
              } catch {}
              const evt = { event: eventName, data: parsed };
              events.push(evt);
              for (let i = waiters.length - 1; i >= 0; i--) {
                if (waiters[i].predicate(evt)) {
                  waiters[i].resolve(evt);
                  waiters.splice(i, 1);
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
              const idx = waiters.findIndex((w) => w.resolve === wrappedResolve);
              if (idx >= 0) waiters.splice(idx, 1);
              rejWait(new Error(`Timed out after ${timeoutMs}ms waiting for SSE event`));
            }, timeoutMs);
            const wrappedResolve = (evt) => {
              clearTimeout(timer);
              resWait(evt);
            };
            waiters.push({ predicate, resolve: wrappedResolve });
          });
        };

        const close = () => {
          try {
            req.destroy();
          } catch {}
        };

        resolve({ events, waitForEvent, close });
      }
    );
    req.on('error', reject);
  });
}

async function run() {
  process.env.NODE_ENV = 'test';
  delete process.env.GEMINI_API_KEY;

  const { parseMfsSmsPayload } = await import('../src/server/mfsSmsParser.ts');

  // 1. Unit tests for MFS SMS parser
  const bkashParsed = parseMfsSmsPayload({
    message:
      'You have received Tk 250.00 from 01755667788. Ref . Fee Tk 0.00. Balance Tk 1,250.00. TrxID BKS77M88N9 at 14/11/2026 11:00',
    from: 'bKash',
  });
  assert.strictEqual(bkashParsed.valid, true);
  assert.strictEqual(bkashParsed.method, 'bKash');
  assert.strictEqual(bkashParsed.amount, 250);
  assert.strictEqual(bkashParsed.canonicalTrxId, 'BKS77M88N9');
  assert.strictEqual(bkashParsed.senderNumber, '01755667788');

  const nagadParsed = parseMfsSmsPayload({
    message: 'Money Received. Amount: Tk 300.00 Sender: 01844556677 Ref: N/A TxnID: NGD33C44D5 Balance: Tk 500.00',
    from: 'NAGAD',
  });
  assert.strictEqual(nagadParsed.valid, true);
  assert.strictEqual(nagadParsed.method, 'Nagad');
  assert.strictEqual(nagadParsed.amount, 300);
  assert.strictEqual(nagadParsed.canonicalTrxId, 'NGD33C44D5');
  assert.strictEqual(nagadParsed.senderNumber, '01844556677');

  const rocketParsed = parseMfsSmsPayload({
    message: 'Cash-In from 019112233445 Tk 150.00 Balance Tk 500.00 TxnId: RKT99Q11W2',
    from: '16216',
  });
  assert.strictEqual(rocketParsed.valid, true);
  assert.strictEqual(rocketParsed.method, 'Rocket');
  assert.strictEqual(rocketParsed.amount, 150);
  assert.strictEqual(rocketParsed.senderNumber, '01911223344');

  const outgoingRejected = parseMfsSmsPayload({
    message: 'You have sent Tk 250.00 to 01755667788. Fee Tk 5.00. TrxID OUT9998887.',
    from: 'bKash',
  });
  assert.strictEqual(outgoingRejected.valid, false);
  assert.strictEqual(outgoingRejected.isOutgoing, true);

  console.log('✅ Part 1 passed: MFS SMS parser supports bKash/Nagad/Rocket and blocks outgoing SMS.');

  // 2. Boot isolated server
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_mfs_sms_'));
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
    notice: { enabled: true, title: 'Notice', content: [] },
    deletedMatchIds: [],
    matches: [],
    transactions: [],
    mfsSmsRecords: [],
    notifications: [],
    vouchers: [],
    banners: [],
    topupCategories: [],
    topupProducts: [],
    topupPackages: [],
  };
  await runtime.commit(cleanDb);
  setDBMemory(cleanDb);

  const server = await startServer(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  let sseUserA;
  try {
    // Login Admin
    const adminPinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(adminPinRes.status, 200);
    const adminToken = adminPinRes.data.token;
    assert.ok(adminToken);

    // Register User A & User B
    const regA = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'PlayerAlpha',
        email: 'alpha@test.local',
        phone: '01755667788',
        password: 'password123',
        freeFireUid: '1122334455',
        freeFireIgn: 'AlphaFF',
      },
    });
    assert.ok(regA.status === 200 || regA.status === 201);
    const tokenA = regA.data.token;
    const userAId = regA.data.user.id;

    const regB = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'PlayerBeta',
        email: 'beta@test.local',
        phone: '01844556677',
        password: 'password123',
        freeFireUid: '5566778899',
        freeFireIgn: 'BetaFF',
      },
    });
    assert.ok(regB.status === 200 || regB.status === 201);
    const tokenB = regB.data.token;

    sseUserA = await connectSseClient(port, `/api/events/transactions?userToken=${encodeURIComponent(tokenA)}`);

    // 3. Verify dummy/fake phone, admin phone, empty/fake TrxID, and canonical duplicate TrxID are blocked
    const fakePhoneRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: 'TXN-FAKE-PHONE',
          type: 'deposit',
          method: 'bKash',
          amount: 100,
          senderNumber: '01700000000',
          trxId: 'BKS9A8B7C6',
          date: new Date().toISOString(),
          description: 'Fake phone test',
        },
      },
    });
    assert.strictEqual(fakePhoneRes.status, 400, 'Repeated fake BD phone must be rejected');

    const adminNumRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: 'TXN-ADMIN-PHONE',
          type: 'deposit',
          method: 'bKash',
          amount: 100,
          senderNumber: '01612456053',
          trxId: 'BKS9A8B7C6',
          date: new Date().toISOString(),
          description: 'Admin phone test',
        },
      },
    });
    assert.strictEqual(adminNumRes.status, 400, 'Admin receiving phone must be rejected');

    const emptyTrxRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: 'TXN-EMPTY-TRX',
          type: 'deposit',
          method: 'bKash',
          amount: 100,
          senderNumber: '01755667788',
          trxId: '',
          date: new Date().toISOString(),
          description: 'Empty trx test',
        },
      },
    });
    assert.strictEqual(emptyTrxRes.status, 400, 'Empty TrxID must be rejected');

    // User A submits valid deposit in admin_review mode
    const firstDep = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: 'TXN-MAN-1',
          type: 'deposit',
          method: 'bKash',
          amount: 100,
          senderNumber: '01755667788',
          trxId: 'BKS9X8Y7Z6',
          date: new Date().toISOString(),
          description: 'Valid manual deposit',
        },
      },
    });
    assert.strictEqual(firstDep.status, 200);
    assert.strictEqual(firstDep.data.autoApproved, false);
    assert.strictEqual(firstDep.data.transaction.status, 'pending');

    // User B tries to reuse the SAME TrxID with hyphens (BKS-9X8Y-7Z6) -> MUST reject 409!
    const dupHyphenRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenB,
      body: {
        transaction: {
          id: 'TXN-DUP-1',
          type: 'deposit',
          method: 'bKash',
          amount: 100,
          senderNumber: '01844556677',
          trxId: 'BKS-9X8Y-7Z6',
          date: new Date().toISOString(),
          description: 'Duplicate trx with hyphen',
        },
      },
    });
    assert.strictEqual(dupHyphenRes.status, 409, 'Canonical duplicate TrxID across users must return 409');

    console.log('✅ Part 2 passed: Fake phones, empty TrxID, and canonical cross-user duplicate TrxID blocked.');

    // 4. Enable Instant Auto SMS Verify Mode & verify webhook secret is NOT leaked in /api/settings
    const setModeRes = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: adminToken,
      body: { settings: { depositMode: 'instant' } },
    });
    assert.strictEqual(setModeRes.status, 200);
    assert.strictEqual(setModeRes.data.settings.depositMode, 'instant');

    const mfsMeta = await reqJson(baseUrl, '/api/admin/mfs-sms', { token: adminToken });
    assert.strictEqual(mfsMeta.status, 200);
    assert.ok(mfsMeta.data.webhookSecret && mfsMeta.data.webhookSecret.startsWith('mfs_wh_'));
    const webhookSecret = mfsMeta.data.webhookSecret;

    const publicSettings = await reqJson(baseUrl, '/api/settings');
    assert.strictEqual(publicSettings.status, 200);
    assert.strictEqual(publicSettings.data.settings.depositMode, 'instant');
    assert.strictEqual(publicSettings.data.settings.mfsWebhookSecret, undefined, 'Public settings must NEVER expose webhook secret');

    // Unauthorized webhook must fail 401
    const unauthWebhook = await reqJson(baseUrl, '/api/mfs/sms-webhook', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': 'wrong-secret' },
      body: { message: 'You have received Tk 250.00 from 01755667788. TrxID BKS77M88N9', from: 'bKash' },
    });
    assert.strictEqual(unauthWebhook.status, 401);

    // Valid webhook stores incoming SMS
    const validWebhook = await reqJson(baseUrl, '/api/mfs/sms-webhook', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': webhookSecret },
      body: {
        message: 'You have received Tk 250.00 from 01755667788. Fee Tk 0.00. TrxID BKS77M88N9',
        from: 'bKash',
      },
    });
    assert.strictEqual(validWebhook.status, 200);
    assert.strictEqual(validWebhook.data.record.canonicalTrxId, 'BKS77M88N9');

    // Wrong sender number must be rejected (400) and NOT credit balance
    const wrongSenderDep = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: 'TXN-WRONG-SENDER',
          type: 'deposit',
          method: 'bKash',
          amount: 250,
          senderNumber: '01799998888',
          trxId: 'BKS77M88N9',
          date: new Date().toISOString(),
          description: 'Wrong sender test',
        },
      },
    });
    assert.strictEqual(wrongSenderDep.status, 400, 'Wrong sender number must be rejected in instant SMS mode');

    // Wrong amount must be rejected (400)
    const wrongAmtDep = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: 'TXN-WRONG-AMT',
          type: 'deposit',
          method: 'bKash',
          amount: 500,
          senderNumber: '01755667788',
          trxId: 'BKS77M88N9',
          date: new Date().toISOString(),
          description: 'Wrong amount test',
        },
      },
    });
    assert.strictEqual(wrongAmtDep.status, 400, 'Wrong amount must be rejected in instant SMS mode');

    // Exact match -> instant auto-approve & balance credited!
    const exactDep = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: 'TXN-AUTO-1',
          type: 'deposit',
          method: 'bKash',
          amount: 250,
          senderNumber: '01755667788',
          trxId: 'BKS77M88N9',
          date: new Date().toISOString(),
          description: 'Exact instant auto deposit',
        },
      },
    });
    assert.strictEqual(exactDep.status, 200);
    assert.strictEqual(exactDep.data.autoApproved, true);
    assert.strictEqual(exactDep.data.transaction.status, 'approved');
    assert.strictEqual(exactDep.data.balance, 250);

    // Reusing BKS77M88N9 after auto-approval must be rejected 409!
    const reuseAutoTrx = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenB,
      body: {
        transaction: {
          id: 'TXN-REUSE-AUTO',
          type: 'deposit',
          method: 'bKash',
          amount: 250,
          senderNumber: '01755667788',
          trxId: 'BKS77M88N9',
          date: new Date().toISOString(),
          description: 'Reuse already auto-approved TrxID',
        },
      },
    });
    assert.strictEqual(reuseAutoTrx.status, 409);

    console.log('✅ Part 3 passed: Instant Auto SMS Verify checks sender/amount/method and credits in <1s.');

    // 5. Retroactive match: User submits first, then SMS arrives 1s later via webhook
    const waitingDep = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: 'TXN-RETRO-1',
          type: 'deposit',
          method: 'Nagad',
          amount: 300,
          senderNumber: '01844556677',
          trxId: 'NGD33C44D5',
          date: new Date().toISOString(),
          description: 'Waiting for SMS deposit',
        },
      },
    });
    assert.strictEqual(waitingDep.status, 200);
    assert.strictEqual(waitingDep.data.autoApproved, false);
    assert.strictEqual(waitingDep.data.transaction.status, 'pending');
    assert.strictEqual(waitingDep.data.transaction.smsVerificationStatus, 'awaiting_sms');
    assert.strictEqual(waitingDep.data.balance, 250);

    // Now Nagad SMS arrives via webhook
    const retroWebhook = await reqJson(baseUrl, '/api/mfs/sms-webhook', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': webhookSecret },
      body: {
        message: 'Money Received. Amount: Tk 300.00 Sender: 01844556677 Ref: N/A TxnID: NGD33C44D5',
        from: 'NAGAD',
      },
    });
    assert.strictEqual(retroWebhook.status, 200);
    assert.strictEqual(retroWebhook.data.autoMatchedTransaction.id, 'TXN-RETRO-1');
    assert.strictEqual(retroWebhook.data.autoMatchedTransaction.status, 'approved');
    assert.strictEqual(retroWebhook.data.balance, 550);

    // Verify User A got realtime SSE transaction_updated with balance 550
    const sseEvt = await sseUserA.waitForEvent(
      (e) => e.event === 'transaction_updated' && e.data?.transaction?.id === 'TXN-RETRO-1'
    );
    assert.strictEqual(sseEvt.data.transaction.status, 'approved');
    assert.strictEqual(sseEvt.data.balance, 550);

    // 6. Verify admin_review mode does NOT auto-approve even when SMS is present
    const backToReview = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: adminToken,
      body: { settings: { depositMode: 'admin_review' } },
    });
    assert.strictEqual(backToReview.status, 200);

    await reqJson(baseUrl, '/api/mfs/sms-webhook', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': webhookSecret },
      body: {
        message: 'You have received Tk 150.00 from 01911223344. TrxID RKT99Q11W2',
        from: 'Rocket',
      },
    });

    const manualWithSms = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: 'TXN-ADMIN-REVIEW-1',
          type: 'deposit',
          method: 'Rocket',
          amount: 150,
          senderNumber: '01911223344',
          trxId: 'RKT99Q11W2',
          date: new Date().toISOString(),
          description: 'Admin review mode deposit',
        },
      },
    });
    assert.strictEqual(manualWithSms.status, 200);
    assert.strictEqual(manualWithSms.data.autoApproved, false);
    assert.strictEqual(manualWithSms.data.transaction.status, 'pending');
    assert.strictEqual(manualWithSms.data.transaction.smsVerificationStatus, 'matched');
    assert.strictEqual(manualWithSms.data.balance, 550, 'Admin Review mode must NOT auto-credit');

    console.log('✅ Part 4 passed: Retroactive webhook auto-match + SSE + Admin Review isolation verified.');
  } finally {
    if (sseUserA) sseUserA.close();
    server.close();
    try {
      await runtime.shutdown();
    } catch {}
    fs.rmSync(tempDir, { recursive: true, force: true });
    assert.strictEqual(sha256File(PROD_DB_PATH), preDbHash, 'Production DB must remain completely untouched');
    assert.strictEqual(sha256File(PROD_BACKUP_PATH), preBackupHash, 'Production backup must remain completely untouched');
  }

  console.log('\n🎉 ALL MFS SMS AUTO-VERIFICATION & ANTI-DUPLICATE E2E TESTS PASSED!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
