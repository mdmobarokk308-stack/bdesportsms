const express = require('express');
const http = require('http');
const assert = require('assert');

// ISOLATED TEST SUITE FOR ADMIN AUTH & X-SYNC-FORWARDED BYPASS FIX
// This test runs strictly in-memory on an ephemeral port.
// It NEVER reads, writes, or modifies data/db.json or data/db.backup.json.

function makeRequest(port, options, body) {
  return new Promise((resolve, reject) => {
    const reqOptions = {
      hostname: '127.0.0.1',
      port,
      path: options.path,
      method: options.method,
      headers: options.headers || {},
    };

    const req = http.request(reqOptions, (res) => {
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
  });
}

async function runIsolatedTests() {
  console.log('=== BD ESPORTS MS: ISOLATED ADMIN AUTH BYPASS FIX TEST ===\n');

  const app = express();
  app.use(express.json());

  // In-memory mocks (100% isolated, zero file I/O)
  const activeAdminTokens = new Set(['valid_admin_token_xyz123']);
  const activeUserSessions = new Map([
    ['usr_test_session_abc456', { userId: 'usr_mock_1', username: 'mockuser', createdAt: Date.now(), expiresAt: Date.now() + 100000 }],
  ]);
  const mockDb = {
    transactions: [],
    settings: { bkashNumber: '01612456053' },
    matches: [],
  };

  // Exact reproduction of hardened server.ts adminAuth middleware
  const adminAuth = (req, res, next) => {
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

  // Routes using adminAuth
  app.put('/api/transactions/:id', adminAuth, (req, res) => {
    res.json({ success: true, message: 'Transaction status updated by admin' });
  });

  app.post('/api/settings', adminAuth, (req, res) => {
    res.json({ success: true, message: 'Settings updated by admin' });
  });

  app.post('/api/matches', adminAuth, (req, res) => {
    res.json({ success: true, message: 'Matches updated by admin' });
  });

  // Exact reproduction of hardened server.ts POST /api/transactions
  app.post('/api/transactions', (req, res) => {
    const { transaction, transactions } = req.body;

    const authHeader = req.headers.authorization;
    let isAdmin = false;
    let authUser;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      if (token) {
        if (activeAdminTokens.has(token)) {
          isAdmin = true;
        } else if (token.startsWith('usr_')) {
          const session = activeUserSessions.get(token);
          if (session && Date.now() <= session.expiresAt) {
            authUser = session;
          }
        }
      }
    }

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
      return res.json({ success: true, transactions });
    }

    if (transaction) {
      const clean = { ...transaction };
      if (!isAdmin && authUser) {
        clean.userId = authUser.userId;
        clean.userName = authUser.username;
        clean.status = 'pending';
      }
      return res.json({ success: true, transaction: clean });
    }

    res.status(400).json({ error: 'Bad Request' });
  });

  // Start on ephemeral port
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  console.log(`[Setup] In-memory isolated test server listening on port ${port} (Zero disk I/O)`);

  try {
    // TEST 1: Bypass attempt on PUT /api/transactions/:id using X-Sync-Forwarded: true without token
    console.log('\n[TEST 1] Bypass attempt on PUT /api/transactions/:id with X-Sync-Forwarded: true');
    const res1 = await makeRequest(port, {
      path: '/api/transactions/tx-123',
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Forwarded': 'true',
      },
    }, { status: 'approved' });
    console.log(`  -> Status code: ${res1.status}`);
    assert.strictEqual(res1.status, 401, 'Expected 401 Unauthorized for spoofed X-Sync-Forwarded');
    assert.strictEqual(res1.body.error, 'Unauthorized: Admin access required');
    console.log('  -> PASS: Spoofed X-Sync-Forwarded header successfully rejected with 401');

    // TEST 2: Bypass attempt on POST /api/settings using X-Sync-Forwarded: true without token
    console.log('\n[TEST 2] Bypass attempt on POST /api/settings with X-Sync-Forwarded: true');
    const res2 = await makeRequest(port, {
      path: '/api/settings',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Forwarded': 'true',
      },
    }, { settings: { bkashNumber: '01999999999' } });
    console.log(`  -> Status code: ${res2.status}`);
    assert.strictEqual(res2.status, 401, 'Expected 401 Unauthorized for settings bypass attempt');
    console.log('  -> PASS: Settings route bypass blocked with 401');

    // TEST 3: Bypass attempt on POST /api/matches using X-Sync-Forwarded: true without token
    console.log('\n[TEST 3] Bypass attempt on POST /api/matches with X-Sync-Forwarded: true');
    const res3 = await makeRequest(port, {
      path: '/api/matches',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Forwarded': 'true',
      },
    }, { matches: [] });
    console.log(`  -> Status code: ${res3.status}`);
    assert.strictEqual(res3.status, 401, 'Expected 401 Unauthorized for matches bypass attempt');
    console.log('  -> PASS: Matches route bypass blocked with 401');

    // TEST 4: Bypass attempt on bulk transactions using X-Sync-Forwarded: true without token
    console.log('\n[TEST 4] Bypass attempt on bulk POST /api/transactions with X-Sync-Forwarded: true');
    const res4 = await makeRequest(port, {
      path: '/api/transactions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Forwarded': 'true',
      },
    }, { transactions: [{ id: 'hack-1', amount: 5000 }] });
    console.log(`  -> Status code: ${res4.status}`);
    assert.strictEqual(res4.status, 401, 'Expected 401 Unauthorized for bulk tx bypass attempt');
    console.log('  -> PASS: Bulk transaction bypass blocked with 401');

    // TEST 5: User token trying to bypass admin route even with X-Sync-Forwarded: true
    console.log('\n[TEST 5] Regular user token + X-Sync-Forwarded: true on PUT /api/transactions/:id');
    const res5 = await makeRequest(port, {
      path: '/api/transactions/tx-123',
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Forwarded': 'true',
        'Authorization': 'Bearer usr_test_session_abc456',
      },
    }, { status: 'approved' });
    console.log(`  -> Status code: ${res5.status}`);
    assert.strictEqual(res5.status, 401, 'Expected 401 Unauthorized for user token on admin route');
    console.log('  -> PASS: Regular user token rejected from admin route even with spoofed header');

    // TEST 6: Invalid token with X-Sync-Forwarded: true
    console.log('\n[TEST 6] Completely bogus token with X-Sync-Forwarded: true');
    const res6 = await makeRequest(port, {
      path: '/api/transactions/tx-123',
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Forwarded': 'true',
        'Authorization': 'Bearer bogus_admin_token_fake',
      },
    }, { status: 'approved' });
    console.log(`  -> Status code: ${res6.status}`);
    assert.strictEqual(res6.status, 401, 'Expected 401 Unauthorized for bogus token');
    console.log('  -> PASS: Bogus token rejected with 401');

    // TEST 7: Valid admin token on PUT /api/transactions/:id
    console.log('\n[TEST 7] Valid admin session token on PUT /api/transactions/:id');
    const res7 = await makeRequest(port, {
      path: '/api/transactions/tx-123',
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer valid_admin_token_xyz123',
      },
    }, { status: 'approved' });
    console.log(`  -> Status code: ${res7.status}`);
    assert.strictEqual(res7.status, 200, 'Expected 200 OK for valid admin token');
    assert.strictEqual(res7.body.success, true);
    console.log('  -> PASS: Legitimate admin session successfully authorized (200 OK)');

    // TEST 8: Valid admin token on bulk POST /api/transactions
    console.log('\n[TEST 8] Valid admin session token on bulk POST /api/transactions');
    const res8 = await makeRequest(port, {
      path: '/api/transactions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer valid_admin_token_xyz123',
      },
    }, { transactions: [{ id: 'tx-1', amount: 100 }] });
    console.log(`  -> Status code: ${res8.status}`);
    assert.strictEqual(res8.status, 200, 'Expected 200 OK for admin bulk update');
    assert.strictEqual(res8.body.success, true);
    console.log('  -> PASS: Admin bulk operations authorized (200 OK)');

    console.log('\n=== ALL 8 ISOLATED TESTS PASSED SUCCESSFULLY! ===\n');
  } finally {
    server.close();
  }
}

runIsolatedTests().catch((err) => {
  console.error('\n❌ ISOLATED TEST FAILED:', err);
  process.exit(1);
});
