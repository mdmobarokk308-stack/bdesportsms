import assert from 'assert';
import http from 'http';
import express from 'express';

// Ensure NODE_ENV is set to 'test' before any application modules are evaluated
process.env.NODE_ENV = 'test';

async function runStep65ComprehensiveTests() {
  console.log('=== BD ESPORTS MS: STEP 65 COMPREHENSIVE PEER CONFIG & LOCK LEASE SAFETY TESTS ===\n');

  // Dynamic import after setting NODE_ENV = 'test'
  const {
    parsePeerTargets,
    acquireClusterLock,
    releaseClusterLock,
    renewClusterLock,
    startLockHeartbeat,
    isClusterLockValid,
    activeClusterLocks,
    NODE_INSTANCE_ID
  } = await import('../server');

  let passed = 0;
  let total = 0;

  // ==========================================================================
  // TEST GROUP 1: PRODUCTION PEER CONFIGURATION TESTS
  // ==========================================================================
  console.log('--- TEST GROUP 1: PRODUCTION PEER CONFIGURATION VALIDATION ---');

  // Test 1.1: Production + valid HTTPS PEER_TARGETS
  total++;
  try {
    const validConfig = 'https://node1.bd-esports.com, https://node2.bd-esports.com/ path/ignored';
    const parsed = parsePeerTargets(validConfig, true);
    assert.deepStrictEqual(parsed, [
      'https://node1.bd-esports.com',
      'https://node2.bd-esports.com'
    ]);
    console.log(' -> PASS 1.1: Production + valid HTTPS PEER_TARGETS parses and normalizes correctly.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.1:', err.message);
  }

  // Test 1.2: Production + missing PEER_TARGETS (throws critical deployment error)
  total++;
  try {
    delete process.env.ALLOW_STANDALONE_PRODUCTION;
    assert.throws(
      () => parsePeerTargets(undefined, true),
      /\[CRITICAL DEPLOYMENT ERROR\] Missing or empty PEER_TARGETS in production environment/
    );
    console.log(' -> PASS 1.2: Production + missing PEER_TARGETS throws critical deployment error.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.2:', err.message);
  }

  // Test 1.3: Production + empty/whitespace PEER_TARGETS (throws critical deployment error)
  total++;
  try {
    delete process.env.ALLOW_STANDALONE_PRODUCTION;
    assert.throws(
      () => parsePeerTargets('   ', true),
      /\[CRITICAL DEPLOYMENT ERROR\] Missing or empty PEER_TARGETS in production environment/
    );
    console.log(' -> PASS 1.3: Production + empty/whitespace PEER_TARGETS throws deployment error.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.3:', err.message);
  }

  // Test 1.4: Production + malformed URL (throws critical deployment error)
  total++;
  try {
    assert.throws(
      () => parsePeerTargets('https://valid-node.com, not-a-valid-url', true),
      /\[CRITICAL DEPLOYMENT ERROR\] Invalid PEER_TARGETS URL/
    );
    console.log(' -> PASS 1.4: Production + malformed URL rejected with deployment error.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.4:', err.message);
  }

  // Test 1.5: Production + HTTP URL (throws error - HTTPS required in prod)
  total++;
  try {
    assert.throws(
      () => parsePeerTargets('http://insecure-node.com', true),
      /PEER_TARGETS URL must use HTTPS in production/
    );
    console.log(' -> PASS 1.5: Production + HTTP URL rejected (HTTPS enforced).');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.5:', err.message);
  }

  // Test 1.6: Production + duplicate URLs (deduplicates)
  total++;
  try {
    const parsed = parsePeerTargets('https://node1.com, https://node1.com/', true);
    assert.deepStrictEqual(parsed, ['https://node1.com']);
    console.log(' -> PASS 1.6: Production + duplicate peer URLs eliminated.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.6:', err.message);
  }

  // Test 1.7: Production + development endpoint (ais-dev) rejected
  total++;
  try {
    assert.throws(
      () => parsePeerTargets('https://ais-dev-fyq32vnxoepq7ozn6a6rxw-735800820908.asia-southeast1.run.app', true),
      /Production PEER_TARGETS must not contain development or preview endpoints/
    );
    console.log(' -> PASS 1.7: Production + ais-dev development endpoint rejected.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.7:', err.message);
  }

  // Test 1.8: Production + preview endpoint (ais-pre) rejected
  total++;
  try {
    assert.throws(
      () => parsePeerTargets('https://ais-pre-fyq32vnxoepq7ozn6a6rxw-735800820908.asia-southeast1.run.app', true),
      /Production PEER_TARGETS must not contain development or preview endpoints/
    );
    console.log(' -> PASS 1.8: Production + ais-pre preview endpoint rejected.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.8:', err.message);
  }

  // Test 1.9: Production + AI Studio shared alias (ai.studio) rejected
  total++;
  try {
    assert.throws(
      () => parsePeerTargets('https://bd-esports-ms.ai.studio', true),
      /Production PEER_TARGETS must not contain development or preview endpoints/
    );
    console.log(' -> PASS 1.9: Production + ai.studio domain endpoint rejected.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.9:', err.message);
  }

  // Test 1.10: Development without PEER_TARGETS returns dev fallback
  total++;
  try {
    const parsedDev = parsePeerTargets(undefined, false);
    assert.strictEqual(parsedDev.length, 3);
    assert.ok(parsedDev.includes('https://ais-dev-fyq32vnxoepq7ozn6a6rxw-735800820908.asia-southeast1.run.app'));
    console.log(' -> PASS 1.10: Development fallback preserved when isProd is false.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 1.10:', err.message);
  }

  // Test 1.11: Explicit standalone production flag returns []
  total++;
  try {
    process.env.ALLOW_STANDALONE_PRODUCTION = 'true';
    const parsedStandalone = parsePeerTargets(undefined, true);
    assert.deepStrictEqual(parsedStandalone, []);
    delete process.env.ALLOW_STANDALONE_PRODUCTION;
    console.log(' -> PASS 1.11: Explicit ALLOW_STANDALONE_PRODUCTION=true allows standalone mode in production.');
    passed++;
  } catch (err: any) {
    delete process.env.ALLOW_STANDALONE_PRODUCTION;
    console.error(' -> FAIL 1.11:', err.message);
  }

  // ==========================================================================
  // TEST GROUP 2: CRITICAL CONCURRENCY & LOCK LEASE LOSS TESTS
  // ==========================================================================
  console.log('\n--- TEST GROUP 2: CRITICAL CONCURRENCY & LOCK LEASE LOSS ---');

  const PEER_TOKEN = 'test_peer_sync_token_step65_adv';
  process.env.PEER_SYNC_TOKEN = PEER_TOKEN;

  // Ephemeral test HTTP peer server
  const peerApp = express();
  peerApp.use(express.json());

  const peerLocks: Record<string, { holderId: string; expiresAt: number }> = {};
  let failPeerRenew = false;

  peerApp.post('/api/internal/cluster-lock', (req, res) => {
    const { lockId, holderId, ttlMs } = req.body;
    const now = Date.now();
    const existing = peerLocks[lockId];
    if (existing && existing.expiresAt > now && existing.holderId !== holderId) {
      return res.status(409).json({ acquired: false, error: 'Locked by other' });
    }
    peerLocks[lockId] = { holderId, expiresAt: now + ttlMs };
    res.json({ acquired: true, holderId });
  });

  peerApp.post('/api/internal/cluster-lock-renew', (req, res) => {
    if (failPeerRenew) {
      return res.status(500).json({ renewed: false, error: 'Simulated network partition' });
    }
    const { lockId, holderId, extensionMs } = req.body;
    const now = Date.now();
    const existing = peerLocks[lockId];
    if (!existing || existing.holderId !== holderId || existing.expiresAt <= now) {
      return res.status(409).json({ renewed: false, error: 'Lock not held or expired' });
    }
    existing.expiresAt = now + extensionMs;
    res.json({ renewed: true, holderId, expiresAt: existing.expiresAt });
  });

  peerApp.post('/api/internal/cluster-unlock', (req, res) => {
    const { lockId, holderId } = req.body;
    if (peerLocks[lockId] && peerLocks[lockId].holderId === holderId) {
      delete peerLocks[lockId];
    }
    res.json({ success: true });
  });

  const peerServer = http.createServer(peerApp);
  await new Promise<void>((resolve) => peerServer.listen(0, '127.0.0.1', resolve));
  const peerPort = (peerServer.address() as any).port;
  const peerUrl = `http://127.0.0.1:${peerPort}`;

  // Test 2.1: Heartbeat succeeds normally during a long critical section
  total++;
  try {
    const lockId = 'adv-lock-heartbeat-1';
    delete activeClusterLocks[lockId];

    const acquireRes = await acquireClusterLock(lockId, 300, [peerUrl]);
    assert.strictEqual(acquireRes.acquired, true);

    const heartbeat = startLockHeartbeat(lockId, 1000, 100, [peerUrl]);

    // Sleep 450ms (longer than initial 300ms TTL)
    await new Promise((r) => setTimeout(r, 450));

    assert.strictEqual(heartbeat.hasLostLease(), false);
    assert.doesNotThrow(() => heartbeat.checkLeaseOrThrow());

    heartbeat.stop();
    await releaseClusterLock(lockId, [peerUrl]);
    console.log(' -> PASS 2.1: Heartbeat maintains active lease across long critical section.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 2.1:', err.message);
  }

  // Test 2.2: Heartbeat failure causes owner to lose lease and throws LOCK_LEASE_LOST
  total++;
  try {
    const lockId = 'adv-lock-loss-2';
    delete activeClusterLocks[lockId];

    const acquireRes = await acquireClusterLock(lockId, 200, [peerUrl]);
    assert.strictEqual(acquireRes.acquired, true);

    // Simulate peer partition/failure
    failPeerRenew = true;
    const heartbeat = startLockHeartbeat(lockId, 500, 50, [peerUrl]);

    // Wait for initial lock to expire (250ms)
    await new Promise((r) => setTimeout(r, 260));

    assert.strictEqual(isClusterLockValid(lockId), false, 'Lock must be invalid after expiry without renewal');
    assert.strictEqual(heartbeat.hasLostLease(), true, 'Heartbeat must flag lease as lost');
    assert.throws(
      () => heartbeat.checkLeaseOrThrow(),
      /LOCK_LEASE_LOST/
    );

    heartbeat.stop();
    failPeerRenew = false;
    delete activeClusterLocks[lockId];
    delete peerLocks[lockId];
    console.log(' -> PASS 2.2: Heartbeat failure flags lease loss and checkLeaseOrThrow aborts safely.');
    passed++;
  } catch (err: any) {
    failPeerRenew = false;
    console.error(' -> FAIL 2.2:', err.message);
  }

  // Test 2.3: Second node acquires expired lock while first node loses ownership
  total++;
  try {
    const lockId = 'adv-lock-takeover-3';
    delete activeClusterLocks[lockId];

    // Node A acquires lock with 150ms TTL
    const nodeALock = await acquireClusterLock(lockId, 150, [peerUrl]);
    assert.strictEqual(nodeALock.acquired, true);

    // Wait 250ms so Node A's lock expires
    await new Promise((r) => setTimeout(r, 250));

    // Node B simulates acquiring the lock on peer
    const now = Date.now();
    peerLocks[lockId] = { holderId: 'node-instance-b', expiresAt: now + 2000 };

    // Node A's lease is lost
    assert.strictEqual(isClusterLockValid(lockId), false);

    // Node A attempts renewal -> REJECTED because local lock expired
    const renewed = await renewClusterLock(lockId, 2000, [peerUrl]);
    assert.strictEqual(renewed, false);

    // Node A attempts unlock -> Node B's lock on peer MUST NOT be deleted
    // Local delete happens only if holderId matches
    await releaseClusterLock(lockId, [peerUrl]);
    assert.strictEqual(peerLocks[lockId]?.holderId, 'node-instance-b', 'Node B lock on peer must remain intact');

    delete peerLocks[lockId];
    delete activeClusterLocks[lockId];
    console.log(' -> PASS 2.3: Stale Node A cannot renew or unlock after Node B acquires expired lock.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 2.3:', err.message);
  }

  // Test 2.4: Non-owner renewal and unlock rejected
  total++;
  try {
    const lockId = 'adv-lock-unauthorized-4';
    activeClusterLocks[lockId] = {
      holderId: 'legitimate-owner-123',
      acquiredAt: Date.now(),
      expiresAt: Date.now() + 5000
    };

    // Node instance (current node) is not legitimate owner
    assert.strictEqual(isClusterLockValid(lockId), false);
    const renewed = await renewClusterLock(lockId, 5000, [peerUrl]);
    assert.strictEqual(renewed, false);

    await releaseClusterLock(lockId, [peerUrl]);
    assert.strictEqual(activeClusterLocks[lockId]?.holderId, 'legitimate-owner-123', 'Non-owner release must not delete lock');

    delete activeClusterLocks[lockId];
    console.log(' -> PASS 2.4: Non-owner renewal and unlock are strictly rejected.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 2.4:', err.message);
  }

  // Test 2.5: Crash / abandoned lock naturally expires without blocking future nodes
  total++;
  try {
    const lockId = 'adv-lock-abandoned-5';
    activeClusterLocks[lockId] = {
      holderId: 'crashed-node-instance',
      acquiredAt: Date.now() - 3000,
      expiresAt: Date.now() - 500 // Stale
    };

    // New node acquires lock
    const acquireRes = await acquireClusterLock(lockId, 2000, [peerUrl]);
    assert.strictEqual(acquireRes.acquired, true);
    assert.strictEqual(activeClusterLocks[lockId].holderId, NODE_INSTANCE_ID);

    await releaseClusterLock(lockId, [peerUrl]);
    console.log(' -> PASS 2.5: Stale abandoned lock from crashed node is cleanly reclaimed by new node.');
    passed++;
  } catch (err: any) {
    console.error(' -> FAIL 2.5:', err.message);
  }

  // Clean up mock server
  await new Promise<void>((resolve) => peerServer.close(() => resolve()));

  console.log(`\n==================================================`);
  console.log(`STEP 65 TEST SUMMARY: ${passed}/${total} PASSED`);
  console.log(`==================================================`);

  if (passed !== total) {
    throw new Error(`Step 65 tests failed: ${passed}/${total} passed`);
  }
}

runStep65ComprehensiveTests().catch((err) => {
  console.error('CRITICAL STEP 65 TEST FAILURE:', err);
  process.exit(1);
});
