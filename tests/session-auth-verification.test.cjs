const express = require('express');
const http = require('http');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// ISOLATED TEST SUITE FOR USER SESSION PERSISTENCE, TOKEN SECURITY & RECOVERY
// 100% SANDBOXED IN /tmp: NEVER TOUCHES data/db.json OR data/db.backup.json

const SANDBOX_DIR = path.join(os.tmpdir(), `bd-auth-test-${Date.now()}`);
fs.mkdirSync(SANDBOX_DIR, { recursive: true });

const SANDBOX_DB = path.join(SANDBOX_DIR, 'db.json');
const SANDBOX_BACKUP = path.join(SANDBOX_DIR, 'db.backup.json');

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

// Scrypt password hashing helpers (identical to server.ts)
const hashPasswordAsync = (password) => {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${salt}:${derivedKey.toString('hex')}`);
    });
  });
};

const verifyPasswordAsync = (password, storedHash) => {
  return new Promise((resolve) => {
    if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) {
      return resolve(false);
    }
    const [salt, key] = storedHash.split(':');
    if (!salt || !key) return resolve(false);
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
      if (err) return resolve(false);
      try {
        const keyBuffer = Buffer.from(key, 'hex');
        if (keyBuffer.length !== derivedKey.length) return resolve(false);
        const match = crypto.timingSafeEqual(derivedKey, keyBuffer);
        resolve(match);
      } catch {
        resolve(false);
      }
    });
  });
};

async function buildTestServer(initialDbData) {
  const app = express();
  app.use(express.json());

  let dbMemory = JSON.parse(JSON.stringify(initialDbData));
  const activeUserSessions = new Map();
  const USER_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;

  function saveSandboxDB() {
    fs.writeFileSync(SANDBOX_DB, JSON.stringify(dbMemory, null, 2), 'utf-8');
    fs.writeFileSync(SANDBOX_BACKUP, JSON.stringify(dbMemory, null, 2), 'utf-8');
  }

  // Restore sessions on startup from DB (exact logic from server.ts)
  if (Array.isArray(dbMemory.sessions)) {
    const now = Date.now();
    dbMemory.sessions.forEach((s) => {
      if (s.expiresAt > now) {
        activeUserSessions.set(s.token, {
          userId: s.userId,
          username: s.username,
          createdAt: s.createdAt,
          expiresAt: s.expiresAt,
        });
      }
    });
    dbMemory.sessions = dbMemory.sessions.filter((s) => s.expiresAt > now);
  } else {
    dbMemory.sessions = [];
  }

  function registerSession(token, session) {
    activeUserSessions.set(token, session);
    if (!Array.isArray(dbMemory.sessions)) dbMemory.sessions = [];
    dbMemory.sessions = dbMemory.sessions.filter((s) => s.token !== token);
    dbMemory.sessions.push({ token, ...session });
    saveSandboxDB();
  }

  function removeSession(token) {
    activeUserSessions.delete(token);
    if (Array.isArray(dbMemory.sessions)) {
      dbMemory.sessions = dbMemory.sessions.filter((s) => s.token !== token);
      saveSandboxDB();
    }
  }

  // userAuth middleware (exact logic from server.ts)
  const userAuth = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, error: 'Unauthorized: User authentication required' });
    }

    const token = authHeader.split(' ')[1];
    if (!token || !token.startsWith('usr_')) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Invalid user session token' });
    }

    let session = activeUserSessions.get(token);

    // On-demand recovery from persistent database
    if (!session && Array.isArray(dbMemory.sessions)) {
      const found = dbMemory.sessions.find((s) => s.token === token && s.expiresAt > Date.now());
      if (found) {
        session = {
          userId: found.userId,
          username: found.username,
          createdAt: found.createdAt,
          expiresAt: found.expiresAt,
        };
        activeUserSessions.set(token, session);
      }
    }

    if (!session) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Session expired or invalid' });
    }

    const now = Date.now();
    if (now > session.expiresAt) {
      activeUserSessions.delete(token);
      if (Array.isArray(dbMemory.sessions)) {
        dbMemory.sessions = dbMemory.sessions.filter((s) => s.token !== token);
        saveSandboxDB();
      }
      return res.status(401).json({ success: false, error: 'Unauthorized: Session expired' });
    }

    // Rolling session refresh
    session.expiresAt = now + USER_SESSION_TTL_MS;
    if (Array.isArray(dbMemory.sessions)) {
      const s = dbMemory.sessions.find((entry) => entry.token === token);
      if (s) {
        s.expiresAt = session.expiresAt;
      }
    }

    req.user = { userId: session.userId, username: session.username };
    next();
  };

  // 1. Register endpoint
  app.post('/api/auth/register', async (req, res) => {
    const { username, email, phone, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ success: false, error: 'Missing fields' });
    }

    if (!Array.isArray(dbMemory.users)) dbMemory.users = [];
    const exists = dbMemory.users.some((u) => u.username.toLowerCase() === username.toLowerCase());
    if (exists) {
      return res.status(409).json({ success: false, error: 'Username already taken' });
    }

    const passwordHash = await hashPasswordAsync(password);
    const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const now = Date.now();
    const newUser = {
      id: userId,
      username,
      email: email || '',
      phone: phone || '',
      passwordHash,
      createdAt: now,
      lastLogin: now,
    };
    dbMemory.users.push(newUser);

    const sessionToken = `usr_${crypto.randomBytes(32).toString('hex')}`;
    const session = {
      userId: newUser.id,
      username: newUser.username,
      createdAt: now,
      expiresAt: now + USER_SESSION_TTL_MS,
    };
    registerSession(sessionToken, session);

    return res.status(201).json({
      success: true,
      token: sessionToken,
      user: { id: newUser.id, username: newUser.username, email: newUser.email },
    });
  });

  // 2. Login endpoint
  app.post('/api/auth/login', async (req, res) => {
    const { identifier, password } = req.body || {};
    if (!identifier || !password) {
      return res.status(400).json({ success: false, error: 'Missing identifier or password' });
    }

    const cleanId = identifier.trim().toLowerCase();
    const targetUser = (dbMemory.users || []).find(
      (u) => u.username.toLowerCase() === cleanId || (u.email && u.email.toLowerCase() === cleanId)
    );

    if (!targetUser) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' });
    }

    const isValid = await verifyPasswordAsync(password, targetUser.passwordHash);
    if (!isValid) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' });
    }

    const now = Date.now();
    targetUser.lastLogin = now;
    const sessionToken = `usr_${crypto.randomBytes(32).toString('hex')}`;
    const session = {
      userId: targetUser.id,
      username: targetUser.username,
      createdAt: now,
      expiresAt: now + USER_SESSION_TTL_MS,
    };
    registerSession(sessionToken, session);

    return res.json({
      success: true,
      token: sessionToken,
      user: { id: targetUser.id, username: targetUser.username, email: targetUser.email },
    });
  });

  // 3. Current user me endpoint
  app.get('/api/auth/me', userAuth, (req, res) => {
    const targetUser = (dbMemory.users || []).find((u) => u.id === req.user.userId);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    const token = req.headers.authorization.split(' ')[1];
    return res.json({
      success: true,
      token,
      user: { id: targetUser.id, username: targetUser.username, email: targetUser.email },
    });
  });

  // 4. Logout endpoint
  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      if (token) removeSession(token);
    }
    return res.json({ success: true, message: 'Logged out' });
  });

  // 5. Protected match join endpoint
  app.post('/api/matches/:id/join', userAuth, (req, res) => {
    return res.json({
      success: true,
      message: `Joined by user ${req.user.username} (${req.user.userId})`,
    });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  return {
    port,
    close: () => new Promise((resolve) => server.close(resolve)),
    getDbData: () => dbMemory,
  };
}

async function runTests() {
  console.log('=== BD ESPORTS MS: COMPREHENSIVE AUTHENTICATION & SESSION VERIFICATION ===\n');

  const initialData = {
    users: [],
    sessions: [],
    matches: [{ id: 'match-1', title: 'FF Bermuda Duo' }],
  };
  fs.writeFileSync(SANDBOX_DB, JSON.stringify(initialData, null, 2), 'utf-8');
  fs.writeFileSync(SANDBOX_BACKUP, JSON.stringify(initialData, null, 2), 'utf-8');

  // Launch Server Instance 1
  let serverInstance = await buildTestServer(initialData);
  let port = serverInstance.port;

  try {
    // TEST 1: Register User A
    console.log('TEST 1: Registering User A with email & password...');
    const regRes = await makeRequest(port, { path: '/api/auth/register', method: 'POST', headers: { 'Content-Type': 'application/json' } }, {
      username: 'gamer_pro',
      email: 'gamer_pro@gmail.com',
      password: 'StrongPassword123',
    });
    assert.strictEqual(regRes.status, 201, 'Registration should return 201 Created');
    assert.ok(regRes.body.token && regRes.body.token.startsWith('usr_'), 'Token must start with usr_');
    const userAToken = regRes.body.token;
    const userAId = regRes.body.user.id;
    console.log(`  -> Passed! User A registered: ${userAId}, Token: ${userAToken.slice(0, 16)}...`);

    // TEST 2: Validate User A Session via /api/auth/me
    console.log('TEST 2: Verifying active session via /api/auth/me...');
    const meRes = await makeRequest(port, {
      path: '/api/auth/me',
      method: 'GET',
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.strictEqual(meRes.status, 200, '/api/auth/me should return 200');
    assert.strictEqual(meRes.body.user.username, 'gamer_pro');
    console.log('  -> Passed! Authoritative user identity verified by server.');

    // TEST 3: Login with correct password
    console.log('TEST 3: Logging in with correct credentials...');
    const loginRes = await makeRequest(port, { path: '/api/auth/login', method: 'POST', headers: { 'Content-Type': 'application/json' } }, {
      identifier: 'gamer_pro@gmail.com',
      password: 'StrongPassword123',
    });
    assert.strictEqual(loginRes.status, 200);
    assert.ok(loginRes.body.token);
    const loginToken = loginRes.body.token;
    console.log('  -> Passed! Login succeeded, new rolling session issued.');

    // TEST 4: Login with wrong password
    console.log('TEST 4: Attempting login with incorrect password...');
    const wrongRes = await makeRequest(port, { path: '/api/auth/login', method: 'POST', headers: { 'Content-Type': 'application/json' } }, {
      identifier: 'gamer_pro',
      password: 'WrongPassword999',
    });
    assert.strictEqual(wrongRes.status, 401);
    console.log('  -> Passed! Server strictly rejected invalid password with 401.');

    // TEST 5: Verify Persistence to Disk
    console.log('TEST 5: Verifying session persistence to disk (db.json)...');
    const diskData = JSON.parse(fs.readFileSync(SANDBOX_DB, 'utf-8'));
    assert.ok(Array.isArray(diskData.sessions), 'Sessions array must exist in db.json');
    const savedSession = diskData.sessions.find((s) => s.token === loginToken);
    assert.ok(savedSession, 'Session token must be physically present in db.json');
    assert.ok(savedSession.expiresAt > Date.now() + 360 * 864e5, 'Session expiry must be ~365 days');
    console.log(`  -> Passed! Session saved on disk. Expiry: ${new Date(savedSession.expiresAt).toISOString()}`);

    // TEST 6: Simulated Server Crash & Restart Recovery
    console.log('TEST 6: Simulating Server Crash & Restart...');
    await serverInstance.close();
    console.log('  Server shut down. Starting fresh instance reading from persistent disk...');
    
    // Read persisted state from disk
    const reloadedDbData = JSON.parse(fs.readFileSync(SANDBOX_DB, 'utf-8'));
    serverInstance = await buildTestServer(reloadedDbData);
    port = serverInstance.port;

    // Verify previously issued token still works on new server instance!
    const postRestartRes = await makeRequest(port, {
      path: '/api/auth/me',
      method: 'GET',
      headers: { Authorization: `Bearer ${loginToken}` },
    });
    assert.strictEqual(postRestartRes.status, 200, 'Session must survive server restart');
    assert.strictEqual(postRestartRes.body.user.username, 'gamer_pro');
    console.log('  -> Passed! Session recovered 100% after server restart without re-login!');

    // TEST 7: Register User B and verify cross-account isolation
    console.log('TEST 7: Registering User B and verifying cross-account isolation...');
    const regBRes = await makeRequest(port, { path: '/api/auth/register', method: 'POST', headers: { 'Content-Type': 'application/json' } }, {
      username: 'gamer_b',
      email: 'gamer_b@gmail.com',
      password: 'PasswordB456!',
    });
    const userBToken = regBRes.body.token;

    const meBRes = await makeRequest(port, {
      path: '/api/auth/me',
      method: 'GET',
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    assert.strictEqual(meBRes.body.user.username, 'gamer_b');
    assert.notStrictEqual(meBRes.body.user.id, userAId, 'User B must have distinct identity');

    // Test joining match with User B's token
    const joinRes = await makeRequest(port, {
      path: '/api/matches/match-1/join',
      method: 'POST',
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    assert.strictEqual(joinRes.status, 200);
    assert.ok(joinRes.body.message.includes('gamer_b'));
    console.log('  -> Passed! User isolation strictly enforced by server-side token identity.');

    // TEST 8: Protected endpoint rejects unauthenticated request
    console.log('TEST 8: Testing protected match join without token...');
    const unauthJoin = await makeRequest(port, {
      path: '/api/matches/match-1/join',
      method: 'POST',
      headers: {},
    });
    assert.strictEqual(unauthJoin.status, 401, 'Must reject unauthenticated match join');
    console.log('  -> Passed! 401 Unauthorized returned when token is missing.');

    // TEST 9: Protected endpoint rejects forged/tampered token
    console.log('TEST 9: Testing protected endpoint with forged token...');
    const fakeJoin = await makeRequest(port, {
      path: '/api/matches/match-1/join',
      method: 'POST',
      headers: { Authorization: 'Bearer usr_forged_fake_token_1234567890' },
    });
    assert.strictEqual(fakeJoin.status, 401, 'Must reject invalid token');
    console.log('  -> Passed! 401 Unauthorized returned for forged token.');

    // TEST 10: User Logout & Revocation
    console.log('TEST 10: Testing User Logout and Session Revocation...');
    const logoutRes = await makeRequest(port, {
      path: '/api/auth/logout',
      method: 'POST',
      headers: { Authorization: `Bearer ${loginToken}` },
    });
    assert.strictEqual(logoutRes.status, 200);

    // Verify revoked token can no longer access /api/auth/me
    const afterLogoutRes = await makeRequest(port, {
      path: '/api/auth/me',
      method: 'GET',
      headers: { Authorization: `Bearer ${loginToken}` },
    });
    assert.strictEqual(afterLogoutRes.status, 401, 'Revoked token must return 401');
    console.log('  -> Passed! Revoked token cannot access user panel or APIs.');

    console.log('\n=== ALL 10 TESTS PASSED SUCCESSFULLY! ===');
  } finally {
    await serverInstance.close();
    try {
      fs.rmSync(SANDBOX_DIR, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('TEST SUITE FAILED:', err);
  process.exit(1);
});
