/**
 * BD ESPORTS MS — DEPOSIT APPROVAL CREDITING & TOURNAMENT/DIAMOND SECTION ISOLATION E2E TEST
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
            rejWait(new Error(`Timed out waiting for SSE event. Received: ${JSON.stringify(events)}`));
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

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_approve_iso_'));
  const primaryPath = path.join(tempDir, 'db.json');
  const backupPath = path.join(tempDir, 'db.backup.json');
  const journalDir = path.join(tempDir, 'journal');

  const { createPersistenceRuntime } = await import('../src/server/persistenceRuntime.ts');
  const runtime = createPersistenceRuntime({ primaryPath, backupPath, journalDir });

  const serverMod = await import('../server.ts');
  const { setPersistenceRuntimeForTest, setDBMemory, startServer } = serverMod;

  setPersistenceRuntimeForTest(runtime);

  const googleUserId = 'usr_g_testuser_001';
  const googleUserToken = 'usr_tok_google_user_test_001';
  const cleanDb = {
    users: [
      {
        id: googleUserId,
        username: 'googleplayer',
        email: 'googleplayer@example.com',
        balance: 0,
        status: true,
        reseller: false,
        createdAt: Date.now(),
      },
    ],
    sessions: [
      {
        token: googleUserToken,
        userId: googleUserId,
        createdAt: Date.now(),
        expiresAt: Date.now() + 86400_000,
      },
    ],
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
    deletedNotificationIds: [],
    vouchers: [],
    banners: [],
    topupCategories: [],
    topupProducts: [],
    topupPackages: [],
    mfsSmsRecords: [],
    pushSubscriptions: [],
  };

  setDBMemory(cleanDb);

  const server = await startServer(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  let sseClient = null;

  try {
    // 1. Unlock Owner Admin
    const pinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(pinRes.status, 200);
    assert.strictEqual(pinRes.data.success, true);
    const ownerToken = pinRes.data.token;
    assert.ok(ownerToken, 'Expected owner token');

    // 2. Connect SSE with BOTH adminToken AND userToken (same-browser preview case!)
    sseClient = await connectSseClient(
      port,
      `/api/events/transactions?adminToken=${encodeURIComponent(ownerToken)}&userToken=${encodeURIComponent(googleUserToken)}`
    );
    const connectedEvt = await sseClient.waitForEvent((e) => e.event === 'connected');
    assert.strictEqual(connectedEvt.data.scopedUser, true, 'SSE must scope user even when ownerToken is present');

    // 3. Google user (phone === undefined) submits deposit with senderNumber '01755667788'
    const depId = `TXN-${Date.now()}-101`;
    const depRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: googleUserToken,
      body: {
        transaction: {
          id: depId,
          type: 'deposit',
          method: 'bKash',
          amount: 250,
          senderNumber: '01755667788',
          trxId: 'CKE8899AAP',
          userId: googleUserId,
          userPhone: '01755667788',
          userName: 'googleplayer',
          status: 'pending',
          date: new Date().toLocaleString(),
          description: 'Deposit via bKash',
        },
      },
    });
    assert.strictEqual(depRes.status, 200);
    assert.strictEqual(depRes.data.success, true);

    // 4. Admin approves deposit via PUT /api/transactions/:id
    const appRes = await reqJson(baseUrl, `/api/transactions/${depId}`, {
      method: 'PUT',
      token: ownerToken,
      body: { status: 'approved' },
    });
    assert.strictEqual(appRes.status, 200);
    assert.strictEqual(appRes.data.success, true);
    assert.strictEqual(appRes.data.balance, 250, 'Server PUT /api/transactions/:id must return credited balance 250');

    // 5. SSE receives transaction_updated WITH updated balance 250
    const updEvt = await sseClient.waitForEvent(
      (e) => e.event === 'transaction_updated' && e.data?.transaction?.id === depId
    );
    assert.strictEqual(updEvt.data.balance, 250, 'SSE event must deliver updated balance 250');

    // 6. /api/sync-all called with BOTH Owner Bearer AND X-User-Token must still return user.balance = 250
    const combinedSync = await reqJson(baseUrl, '/api/sync-all', {
      token: ownerToken,
      headers: { 'X-User-Token': googleUserToken },
    });
    assert.strictEqual(combinedSync.status, 200);
    assert.strictEqual(combinedSync.data.user?.balance, 250, 'Combined Owner + X-User-Token sync must return user.balance 250');

    // Standalone user sync must also return balance 250
    const userSync = await reqJson(baseUrl, '/api/sync-all', {
      token: googleUserToken,
    });
    assert.strictEqual(userSync.status, 200);
    assert.strictEqual(userSync.data.user?.balance, 250, 'User sync-all must return user.balance 250');

    // Verify client-side fallback calculation matches (Google user with phone === undefined)
    const userPhone = undefined;
    const myTxns = (userSync.data.transactions || []).filter((t) =>
      t.userId ? t.userId === googleUserId : !t.userPhone || t.userPhone === userPhone
    );
    const calcBal = myTxns
      .filter((t) => t.type === 'deposit' && t.status === 'approved')
      .reduce((acc, t) => acc + (t.amount || 0), 0);
    assert.strictEqual(calcBal, 250, 'Client myTxns fallback must include approved deposit for Google user without phone');

    // 7. Admin edits user balance via PUT /api/admin/users/:id -> must credit to 400 + emit SSE
    const editRes = await reqJson(baseUrl, `/api/admin/users/${googleUserId}`, {
      method: 'PUT',
      token: ownerToken,
      body: { balance: 400 },
    });
    assert.strictEqual(editRes.status, 200);
    assert.strictEqual(editRes.data.success, true);
    assert.strictEqual(editRes.data.balance, 400);

    const adjEvt = await sseClient.waitForEvent(
      (e) => e.event === 'transaction_created' && e.data?.transaction?.method === 'Admin Adjust'
    );
    assert.strictEqual(adjEvt.data.balance, 400, 'Edit User balance adjustment must emit SSE balance 400');

    // 8. Verify strict isolation between Diamond Top-Up & Tournament payment numbers in /api/settings
    const setTourRes = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: ownerToken,
      body: {
        settings: {
          tournamentBkashNumber: '01711112222',
          bkashNumber: '01711112222',
          tournamentNagadNumber: '01811112222',
          nagadNumber: '01811112222',
          tournamentRocketNumber: '01911112222',
          rocketNumber: '01911112222',
        },
      },
    });
    assert.strictEqual(setTourRes.status, 200);
    assert.strictEqual(setTourRes.data.settings.tournamentBkashNumber, '01711112222');
    assert.strictEqual(setTourRes.data.settings.topupBkashNumber, '01612456053', 'Updating Tournament must NOT alter Diamond topupBkashNumber');

    const setTopupRes = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: ownerToken,
      body: {
        settings: {
          topupBkashNumber: '01799998888',
          topupNagadNumber: '01899998888',
          topupRocketNumber: '01999998888',
        },
      },
    });
    assert.strictEqual(setTopupRes.status, 200);
    assert.strictEqual(setTopupRes.data.settings.topupBkashNumber, '01799998888');
    assert.strictEqual(setTopupRes.data.settings.topupNagadNumber, '01899998888');
    assert.strictEqual(setTopupRes.data.settings.topupRocketNumber, '01999998888');
    assert.strictEqual(setTopupRes.data.settings.tournamentBkashNumber, '01711112222', 'Updating Diamond must NOT alter tournamentBkashNumber');
    assert.strictEqual(setTopupRes.data.settings.bkashNumber, '01711112222', 'Updating Diamond must NOT alter wallet bkashNumber');
    assert.strictEqual(setTopupRes.data.settings.tournamentNagadNumber, '01811112222', 'Updating Diamond must NOT alter tournamentNagadNumber');
    assert.strictEqual(setTopupRes.data.settings.tournamentRocketNumber, '01911112222', 'Updating Diamond must NOT alter tournamentRocketNumber');

    console.log('✅ ALL DEPOSIT APPROVAL CREDITING & T/D SECTION ISOLATION TESTS PASSED');
  } finally {
    if (sseClient) sseClient.close();
    await new Promise((r) => server.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
    const postDbHash = sha256File(PROD_DB_PATH);
    const postBackupHash = sha256File(PROD_BACKUP_PATH);
    assert.strictEqual(postDbHash, preDbHash, 'Production db.json must remain untouched!');
    assert.strictEqual(postBackupHash, preBackupHash, 'Production db.backup.json must remain untouched!');
  }
}

run().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
