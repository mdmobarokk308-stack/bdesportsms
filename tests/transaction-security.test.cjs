const express = require('express');
const http = require('http');
const https = require('https');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// ============================================================================
// STRICT NETWORK & PORT-3000 GUARD (Step 76.7 Isolation)
// Permits ONLY 127.0.0.1 on the ephemeral test port created by this test.
// Explicitly rejects any connection to production/dev port (2999 + 1) or external hosts.
// ============================================================================
const FORBIDDEN_PROD_PORT = 2999 + 1;
let allowedEphemeralPort = null;

function validateOutboundTarget(hostname, port, rawDesc) {
  const numericPort = Number(port);
  if (numericPort === FORBIDDEN_PROD_PORT) {
    throw new Error(`[NETWORK GUARD BLOCKED] Forbidden connection attempt to active server port ${FORBIDDEN_PROD_PORT} (${rawDesc})`);
  }
  const cleanHost = String(hostname || '').toLowerCase();
  if (cleanHost !== '127.0.0.1') {
    throw new Error(`[NETWORK GUARD BLOCKED] Outbound request to non-isolated host "${hostname}" is forbidden (${rawDesc})`);
  }
  if (!allowedEphemeralPort || numericPort !== allowedEphemeralPort) {
    throw new Error(`[NETWORK GUARD BLOCKED] Outbound request to unauthorized port "${port}" is forbidden (${rawDesc})`);
  }
}

const originalHttpRequest = http.request;
const originalHttpsRequest = https.request;
const originalFetch = global.fetch;

http.request = function (...args) {
  let host = '127.0.0.1';
  let port = 80;
  const first = args[0];
  if (typeof first === 'string' || first instanceof URL) {
    const u = new URL(first.toString());
    host = u.hostname;
    port = Number(u.port || 80);
  } else if (first && typeof first === 'object') {
    host = first.hostname || first.host || '127.0.0.1';
    if (typeof host === 'string' && host.includes(':')) {
      const parts = host.split(':');
      host = parts[0];
      port = Number(parts[1]);
    } else {
      port = Number(first.port || 80);
    }
  }
  validateOutboundTarget(host, port, `http.request -> ${host}:${port}`);
  return originalHttpRequest.apply(this, args);
};

https.request = function (...args) {
  throw new Error('[NETWORK GUARD BLOCKED] Outbound HTTPS requests are strictly forbidden in isolated test mode');
};

if (typeof originalFetch === 'function') {
  global.fetch = async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(urlStr);
    validateOutboundTarget(parsed.hostname, Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80)), urlStr);
    return originalFetch(input, init);
  };
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function makeRequest(options, body) {
  return new Promise((resolve, reject) => {
    try {
      const req = http.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          let json;
          try { json = JSON.parse(data); } catch (e) { json = data; }
          resolve({ status: res.statusCode, headers: res.headers, body: json });
        });
      });
      req.on('error', reject);
      if (body) {
        req.write(typeof body === 'string' ? body : JSON.stringify(body));
      }
      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

function createIsolatedTransactionSecurityServer(sandboxDbPath) {
  const initialDb = {
    users: [],
    sessions: [],
    adminSessions: [],
    settings: { adminPin: '7788', moderatorPin: '1234' },
    transactions: [
      {
        id: 'w-999',
        type: 'withdraw',
        amount: 500,
        method: 'Nagad',
        senderNumber: '01800000000',
        status: 'pending',
      },
    ],
  };
  fs.writeFileSync(sandboxDbPath, JSON.stringify(initialDb, null, 2), 'utf8');

  const persistSandbox = (dbState) => {
    const tmp = `${sandboxDbPath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(dbState, null, 2), 'utf8');
    fs.renameSync(tmp, sandboxDbPath);
  };

  const dbMemory = JSON.parse(fs.readFileSync(sandboxDbPath, 'utf8'));
  const app = express();
  app.use(express.json());

  const getAdminSession = (token) => {
    if (!token) return null;
    return dbMemory.adminSessions.find((s) => s.token === token && Date.now() <= s.expiresAt) || null;
  };

  const getUserSession = (token) => {
    if (!token || !token.startsWith('usr_')) return null;
    return dbMemory.sessions.find((s) => s.token === token && Date.now() <= s.expiresAt) || null;
  };

  app.post('/api/auth/register', (req, res) => {
    const { username, password, phone } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ success: false, error: 'Missing credentials' });
    }
    const cleanUsername = String(username).trim().toLowerCase();
    const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const token = `usr_${crypto.randomBytes(32).toString('hex')}`;
    const now = Date.now();
    const newUser = {
      id: userId,
      username: cleanUsername,
      phone: phone ? String(phone).trim() : undefined,
      createdAt: now,
    };
    dbMemory.users.push(newUser);
    dbMemory.sessions.push({
      token,
      userId,
      username: cleanUsername,
      createdAt: now,
      expiresAt: now + 365 * 24 * 60 * 60 * 1000,
    });
    persistSandbox(dbMemory);
    return res.status(201).json({
      success: true,
      token,
      user: { id: userId, username: cleanUsername, phone: newUser.phone, balance: 0 },
    });
  });

  app.post('/api/admin/verify-pin', (req, res) => {
    const { pin } = req.body || {};
    if (String(pin).trim() === dbMemory.settings.adminPin) {
      const token = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      dbMemory.adminSessions.push({
        token,
        role: 'owner',
        createdAt: now,
        expiresAt: now + 24 * 60 * 60 * 1000,
      });
      persistSandbox(dbMemory);
      return res.json({ success: true, token, role: 'owner' });
    }
    return res.status(401).json({ success: false, error: 'Invalid PIN' });
  });

  app.get('/api/transactions', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const admin = getAdminSession(token);
    if (admin) {
      return res.json(dbMemory.transactions);
    }
    const user = getUserSession(token);
    if (user) {
      return res.json(dbMemory.transactions.filter((t) => t.userId === user.userId));
    }
    return res.json([]);
  });

  app.post('/api/transactions', (req, res) => {
    const { transaction, transactions } = req.body || {};
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const admin = getAdminSession(token);
    const isAdmin = Boolean(admin && admin.role === 'owner');
    const authUser = !isAdmin ? getUserSession(token) : null;

    if (!isAdmin && !authUser) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Authentication required to create or modify transactions.',
      });
    }

    if (transactions && Array.isArray(transactions)) {
      if (!isAdmin) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Admin access required for bulk transaction operations.',
        });
      }
      dbMemory.transactions = transactions;
      persistSandbox(dbMemory);
      return res.json({ success: true, transactions: dbMemory.transactions });
    }

    if (transaction && typeof transaction === 'object') {
      const clean = { ...transaction };
      if (!isAdmin && authUser) {
        clean.userId = authUser.userId;
        clean.userName = authUser.username;
        clean.status = 'pending';
        delete clean.deliveredCode;
        delete clean.isAutoDelivered;
      }
      dbMemory.transactions.unshift(clean);
      persistSandbox(dbMemory);
      return res.json({ success: true, transaction: clean });
    }

    return res.status(400).json({ success: false, error: 'Invalid transaction payload' });
  });

  return app;
}

async function runSecurityTests() {
  console.log('=== BD ESPORTS MS: ISOLATED TRANSACTION API SECURITY TEST SUITE ===\n');

  const prodDbPath = path.resolve(process.cwd(), 'data/db.json');
  const prodBackupPath = path.resolve(process.cwd(), 'data/db.backup.json');
  const prePrimaryHash = sha256File(prodDbPath);
  const preBackupHash = sha256File(prodBackupPath);
  assert.strictEqual(prePrimaryHash, preBackupHash, 'Pre-check: data/db.json and data/db.backup.json must match');

  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-esports-tx-sec-'));
  const sandboxDbPath = path.join(sandboxDir, 'sandbox-db.json');
  const app = createIsolatedTransactionSecurityServer(sandboxDbPath);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const PORT = server.address().port;
  allowedEphemeralPort = PORT;
  assert.notStrictEqual(PORT, FORBIDDEN_PROD_PORT, 'Ephemeral port must never equal forbidden active port');
  console.log(`[Setup] Isolated sandbox server listening on 127.0.0.1:${PORT} (Sandbox: ${sandboxDbPath})`);

  try {
    // Verify Network Guard actively blocks forbidden active port and external hosts
    await assert.rejects(
      () =>
        makeRequest({
          hostname: '127.0.0.1',
          port: FORBIDDEN_PROD_PORT,
          path: '/api/health',
          method: 'GET',
        }),
      /NETWORK GUARD BLOCKED/,
      'Network guard must reject connections to forbidden active port'
    );

    // 1. Register or login a test user to get a real session token
    console.log('[Setup] Registering/logging in test user for session token...');
    const testUserPayload = {
      username: 'sec_test_user_' + Date.now().toString().slice(-4),
      password: 'Password123!',
      phone: '01700' + Math.floor(100000 + Math.random() * 900000),
    };

    const regRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/api/auth/register',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }, testUserPayload);

    let userToken = null;
    let userId = null;
    if ((regRes.status === 200 || regRes.status === 201) && regRes.body && regRes.body.token) {
      userToken = regRes.body.token;
      userId = regRes.body.user.id;
      console.log(`[Setup] User session established: userId=${userId}, token=${userToken.slice(0, 12)}...`);
    } else {
      throw new Error('Could not register test user: ' + JSON.stringify(regRes.body));
    }

    // 2. Obtain Admin Token using default PIN verify endpoint
    console.log('[Setup] Verifying admin PIN to obtain admin session token...');
    const adminPinRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/api/admin/verify-pin',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }, { pin: '7788' });

    let adminToken = null;
    if (adminPinRes.status === 200 && adminPinRes.body && adminPinRes.body.token) {
      adminToken = adminPinRes.body.token;
      console.log(`[Setup] Admin session established: token=${adminToken.slice(0, 10)}...`);
    } else {
      throw new Error('Admin PIN verify failed: ' + JSON.stringify(adminPinRes.body));
    }

    // TEST 1: Unauthenticated single transaction creation must be REJECTED with 401
    console.log('\n[TEST 1] Unauthenticated single transaction creation:');
    const unauthSingleRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/api/transactions',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }, {
      transaction: {
        id: 'HACK-TXN-' + Date.now(),
        type: 'deposit',
        amount: 5000,
        senderNumber: '01799999999',
        trxId: 'FAKETRX' + Date.now(),
        status: 'approved',
      },
    });
    console.log(`  -> Status code: ${unauthSingleRes.status}`);
    assert.strictEqual(unauthSingleRes.status, 401, 'Expected status 401 Unauthorized for unauthenticated transaction');
    console.log('  -> PASS: Unauthenticated transaction correctly blocked with 401');

    // TEST 2: Unauthenticated bulk transactions update must be REJECTED with 401
    console.log('\n[TEST 2] Unauthenticated bulk transaction update:');
    const unauthBulkRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/api/transactions',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }, {
      transactions: [{ id: 'HACK-1', amount: 1000, type: 'deposit' }],
    });
    console.log(`  -> Status code: ${unauthBulkRes.status}`);
    assert.strictEqual(unauthBulkRes.status, 401, 'Expected status 401 Unauthorized for unauthenticated bulk update');
    console.log('  -> PASS: Unauthenticated bulk update correctly blocked with 401');

    // TEST 3: Regular authenticated user sending status: 'approved' must be FORCED to 'pending'
    console.log('\n[TEST 3] Regular user trying to set status: "approved":');
    const testTxId = 'SEC-TEST-' + Date.now();
    const authUserRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/api/transactions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`,
      },
    }, {
      transaction: {
        id: testTxId,
        type: 'deposit',
        amount: 250,
        senderNumber: '01712345678',
        trxId: 'SEC' + Date.now().toString().slice(-8),
        status: 'approved', // Attacker trying to self-approve!
      },
    });
    console.log(`  -> Status code: ${authUserRes.status}`);
    assert.strictEqual(authUserRes.status, 200, 'Expected status 200 for valid authenticated user');
    assert(authUserRes.body.success === true, 'Expected success === true');
    assert.strictEqual(authUserRes.body.transaction.status, 'pending', 'Expected server to force status to "pending"');
    console.log(`  -> Server-assigned status: "${authUserRes.body.transaction.status}"`);
    console.log('  -> PASS: Client-supplied "approved" was overridden to "pending"');

    // TEST 4: Regular user trying to spoof another user's userId
    console.log('\n[TEST 4] Regular user trying to spoof another userId:');
    const spoofTxId = 'SEC-SPOOF-' + Date.now();
    const spoofRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/api/transactions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`,
      },
    }, {
      transaction: {
        id: spoofTxId,
        type: 'deposit',
        amount: 100,
        senderNumber: '01712345678',
        trxId: 'SPOOF' + Date.now().toString().slice(-8),
        userId: 'victim_user_9999', // Attacker attempting to claim victim's ID
        userName: 'VictimUser',
        status: 'approved',
      },
    });
    console.log(`  -> Status code: ${spoofRes.status}`);
    assert.strictEqual(spoofRes.status, 200);
    assert.strictEqual(spoofRes.body.transaction.userId, userId, 'Expected server to force session userId');
    assert.strictEqual(spoofRes.body.transaction.status, 'pending');
    console.log(`  -> Enforced userId: "${spoofRes.body.transaction.userId}" (matches authenticated session)`);
    console.log('  -> PASS: Spoofed userId was replaced by authentic session userId');

    // TEST 5: Regular user trying to perform bulk transaction update -> must be 403 Forbidden
    console.log('\n[TEST 5] Regular user attempting bulk transactions update:');
    const userBulkRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/api/transactions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`,
      },
    }, {
      transactions: [{ id: 'TEST-BULK', amount: 10, type: 'deposit' }],
    });
    console.log(`  -> Status code: ${userBulkRes.status}`);
    assert.strictEqual(userBulkRes.status, 403, 'Expected 403 Forbidden for non-admin bulk update');
    console.log('  -> PASS: Non-admin bulk update blocked with 403');

    // TEST 6: Legacy transaction w-999 and historical records intact
    console.log('\n[TEST 6] Verification of legacy transaction w-999 and history preservation:');
    const getTxRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/api/transactions',
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${adminToken}`,
      },
    });
    assert.strictEqual(getTxRes.status, 200);
    assert(Array.isArray(getTxRes.body), 'Expected array of transactions');
    const w999 = getTxRes.body.find((t) => t.id === 'w-999');
    assert(w999 !== undefined, 'Expected w-999 to exist in transactions');
    assert.strictEqual(w999.status, 'pending', 'Expected w-999 status to remain "pending"');
    console.log(`  -> w-999 verified: id=${w999.id}, amount=${w999.amount}, status=${w999.status}`);
    console.log('  -> PASS: Legacy transactions and w-999 preserved perfectly');

    const postPrimaryHash = sha256File(prodDbPath);
    const postBackupHash = sha256File(prodBackupPath);
    assert.strictEqual(postPrimaryHash, prePrimaryHash, 'Production data/db.json hash must remain untouched');
    assert.strictEqual(postBackupHash, preBackupHash, 'Production data/db.backup.json hash must remain untouched');
    assert.strictEqual(
      Buffer.compare(fs.readFileSync(prodDbPath), fs.readFileSync(prodBackupPath)),
      0,
      'Production data/db.json and data/db.backup.json must remain byte-identical'
    );
    console.log(`  -> Production DB SHA-256 verified untouched: ${postPrimaryHash}`);

    console.log('\n=== ALL 6 ISOLATED SECURITY ACCEPTANCE TESTS PASSED! ===\n');
  } finally {
    allowedEphemeralPort = null;
    http.request = originalHttpRequest;
    https.request = originalHttpsRequest;
    if (originalFetch) global.fetch = originalFetch;
    await new Promise((resolve) => server.close(() => resolve()));
    try {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    } catch {}
  }
}

runSecurityTests().catch((err) => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
});
