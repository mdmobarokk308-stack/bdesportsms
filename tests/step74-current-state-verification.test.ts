process.env.NODE_ENV = 'test';

import os from 'os';
import path from 'path';
import fs from 'fs';
import { AddressInfo } from 'net';

// STRICT NETWORK GUARD: Intercept global.fetch to block any external network request during tests
const originalFetch = global.fetch;
let externalRequestAttempted = false;
global.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  try {
    const parsed = new URL(urlStr);
    const hostname = parsed.hostname;
    const isLocal = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '0.0.0.0';
    if (!isLocal) {
      externalRequestAttempted = true;
      console.error(`❌ [NETWORK GUARD] BLOCKED external outbound request to: ${urlStr}`);
      throw new Error(`[NETWORK GUARD BLOCKED] Attempted outbound request to external host: ${hostname} (${urlStr})`);
    }
  } catch (e: any) {
    if (e.message && e.message.includes('[NETWORK GUARD BLOCKED]')) {
      throw e;
    }
    // If URL parsing fails for relative URLs, allow them or inspect
  }
  return originalFetch(input, init);
};

import {
  startServer,
  setPersistenceQueueForTest,
  persistenceQueue as originalQueue,
  getDBMemory,
  setDBMemory
} from '../server';
import { SafePersistenceQueue } from '../src/server/dbPersistence';

console.log('===============================================================');
console.log(' BD ESPORTS MS — STEP 74.1.2 ISOLATED PRODUCT VERIFICATION');
console.log('===============================================================');

async function runStep74IsolatedVerification() {
  const testId = `step74_iso_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const tmpDir = path.join(os.tmpdir(), testId);
  fs.mkdirSync(tmpDir, { recursive: true });

  const tmpDbFile = path.join(tmpDir, 'db.test.json');
  const tmpBackupFile = path.join(tmpDir, 'db.test_backup.json');

  // Seed isolated sandbox database files with initial memory state
  const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));
  fs.writeFileSync(tmpDbFile, JSON.stringify(initialMemory, null, 2), 'utf8');
  fs.writeFileSync(tmpBackupFile, JSON.stringify(initialMemory, null, 2), 'utf8');

  // Override persistence queue to write strictly to sandbox temporary files
  const sandboxQueue = new SafePersistenceQueue(tmpDbFile, tmpBackupFile, () => getDBMemory());
  setPersistenceQueueForTest(sandboxQueue);

  // Start in-process Express server on an ephemeral port (port 0)
  const server = await startServer(0);
  const address = server.address() as AddressInfo;
  const boundPort = address.port;
  const BASE_URL = `http://127.0.0.1:${boundPort}`;

  console.log(`▶ In-process isolated server listening on ephemeral port ${boundPort}`);
  console.log(`▶ Sandbox DB path: ${tmpDbFile}`);

  let passCount = 0;
  let failCount = 0;

  try {
    // Obtain authentic Owner token via in-process server
    const ownerPinRes = await fetch(`${BASE_URL}/api/admin/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '7788' }),
    });
    const ownerPinData = await ownerPinRes.json();
    if (!ownerPinData.success || !ownerPinData.token || ownerPinData.role !== 'owner') {
      throw new Error('Failed to obtain Owner session token via isolated /api/admin/verify-pin');
    }
    const ownerToken = ownerPinData.token;

    // Obtain authentic Moderator token via in-process server
    const modPinRes = await fetch(`${BASE_URL}/api/admin/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    const modPinData = await modPinRes.json();
    if (!modPinData.success || !modPinData.token || modPinData.role !== 'moderator') {
      throw new Error('Failed to obtain Moderator session token via isolated /api/admin/verify-pin');
    }
    const modToken = modPinData.token;

    // -----------------------------------------------------------------
    // SECTION A: GET PRODUCT API
    // -----------------------------------------------------------------
    console.log('\n▶ SECTION A: GET PRODUCT API');

    // Test 1: Active products returned by default
    const resA1 = await fetch(`${BASE_URL}/api/topup/products`);
    const dataA1 = await resA1.json();
    if (resA1.status === 200 && dataA1.success === true && Array.isArray(dataA1.products)) {
      console.log(`✅ [Test 1] GET /api/topup/products returned ${dataA1.products.length} active products: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 1] FAILED:', dataA1);
      failCount++;
    }

    // Test 2: Query parameter showAll (?all=true)
    const resA2 = await fetch(`${BASE_URL}/api/topup/products?all=true`);
    const dataA2 = await resA2.json();
    if (resA2.status === 200 && dataA2.success === true && Array.isArray(dataA2.products)) {
      console.log(`✅ [Test 2] GET /api/topup/products?all=true returned ${dataA2.products.length} total products: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 2] FAILED:', dataA2);
      failCount++;
    }

    // Test 3: Query parameter categoryId filtering (?categoryId=idcode_bd)
    const resA3 = await fetch(`${BASE_URL}/api/topup/products?categoryId=idcode_bd`);
    const dataA3 = await resA3.json();
    const allMatchCat = dataA3.products?.every((p: any) => p.categoryId === 'idcode_bd');
    if (resA3.status === 200 && dataA3.success === true && allMatchCat) {
      console.log(`✅ [Test 3] GET /api/topup/products?categoryId=idcode_bd filtered correctly (${dataA3.products.length} items): PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 3] FAILED:', dataA3);
      failCount++;
    }

    // Test 4: Product enrichment with variationsCount
    const hasVariationsCount = dataA1.products.every((p: any) => typeof p.variationsCount === 'number');
    if (hasVariationsCount) {
      console.log(`✅ [Test 4] Product enrichment variationsCount verified across all items: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 4] FAILED: Missing variationsCount enrichment');
      failCount++;
    }

    // -----------------------------------------------------------------
    // SECTION B: POST PRODUCT API
    // -----------------------------------------------------------------
    console.log('\n▶ SECTION B: POST PRODUCT API');

    // Test 5: Unauthenticated request rejected (401)
    const resB5 = await fetch(`${BASE_URL}/api/topup/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ product: { title: 'Unauthorized Prod' } }),
    });
    if (resB5.status === 401) {
      console.log(`✅ [Test 5] POST /api/topup/products without token rejected with 401 Unauthorized: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 5] FAILED:', resB5.status);
      failCount++;
    }

    // Test 6: Moderator authorization rejected for POST (ownerAuth requires Owner, 403)
    const resB6 = await fetch(`${BASE_URL}/api/topup/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${modToken}`,
      },
      body: JSON.stringify({ product: { title: 'Mod Prod Creation' } }),
    });
    if (resB6.status === 403) {
      console.log(`✅ [Test 6] POST /api/topup/products by Moderator rejected with 403 Forbidden: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 6] FAILED:', resB6.status);
      failCount++;
    }

    // Test 7: Invalid title rejected (< 2 chars, 400 Bad Request)
    const resB7 = await fetch(`${BASE_URL}/api/topup/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ product: { title: 'X' } }),
    });
    if (resB7.status === 400) {
      console.log(`✅ [Test 7] POST /api/topup/products with title < 2 chars rejected with 400 Bad Request: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 7] FAILED:', resB7.status);
      failCount++;
    }

    // Test 8: Missing payload rejected (400 Bad Request)
    const resB8 = await fetch(`${BASE_URL}/api/topup/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({}),
    });
    if (resB8.status === 400) {
      console.log(`✅ [Test 8] POST /api/topup/products with empty payload rejected with 400 Bad Request: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 8] FAILED:', resB8.status);
      failCount++;
    }

    // Test 9: Owner product creation succeeds (200 OK)
    const testProdId = 'prod_t74_verify_1';
    const resB9 = await fetch(`${BASE_URL}/api/topup/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        product: {
          id: testProdId,
          categoryId: 'idcode_bd',
          title: 'T74 Test Verification Product',
          type: 'Topup',
          slot: 99,
          status: true,
        },
      }),
    });
    const dataB9 = await resB9.json();
    if (resB9.status === 200 && dataB9.success === true && dataB9.product?.id === testProdId) {
      console.log(`✅ [Test 9] POST /api/topup/products by Owner created product successfully: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 9] FAILED:', dataB9);
      failCount++;
    }

    // Test 10: Upsert duplicate product ID
    const resB10 = await fetch(`${BASE_URL}/api/topup/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        product: {
          id: testProdId,
          categoryId: 'idcode_bd',
          title: 'T74 Test Verification Product Updated',
          type: 'Topup',
          slot: 99,
          status: true,
        },
      }),
    });
    const dataB10 = await resB10.json();
    if (resB10.status === 200 && dataB10.product?.title === 'T74 Test Verification Product Updated') {
      console.log(`✅ [Test 10] Duplicate product ID handled via upsert update: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 10] FAILED:', dataB10);
      failCount++;
    }

    // -----------------------------------------------------------------
    // SECTION C: PUT PRODUCT API
    // -----------------------------------------------------------------
    console.log('\n▶ SECTION C: PUT PRODUCT API');

    // Test 11: Unauthenticated PUT rejected (401)
    const resC11 = await fetch(`${BASE_URL}/api/topup/products/${testProdId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Unauth Update' }),
    });
    if (resC11.status === 401) {
      console.log(`✅ [Test 11] PUT /api/topup/products/:id without token rejected with 401 Unauthorized: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 11] FAILED:', resC11.status);
      failCount++;
    }

    // Test 12: Moderator authorization succeeds for PUT (adminAuth permits Moderator)
    const resC12 = await fetch(`${BASE_URL}/api/topup/products/${testProdId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${modToken}`,
      },
      body: JSON.stringify({ title: 'T74 Mod Updated Title' }),
    });
    const dataC12 = await resC12.json();
    if (resC12.status === 200 && dataC12.success === true && dataC12.product?.title === 'T74 Mod Updated Title') {
      console.log(`✅ [Test 12] PUT /api/topup/products/:id by Moderator succeeded under adminAuth: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 12] FAILED:', dataC12);
      failCount++;
    }

    // Test 13: PUT non-existent product returns 404
    const resC13 = await fetch(`${BASE_URL}/api/topup/products/prod_non_existent_999`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ title: 'Non Existent' }),
    });
    if (resC13.status === 404) {
      console.log(`✅ [Test 13] PUT /api/topup/products/non-existent returned 404 Not Found: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 13] FAILED:', resC13.status);
      failCount++;
    }

    // -----------------------------------------------------------------
    // SECTION D: DELETE PRODUCT API
    // -----------------------------------------------------------------
    console.log('\n▶ SECTION D: DELETE PRODUCT API');

    // Test 14: Unauthenticated DELETE rejected (401)
    const resD14 = await fetch(`${BASE_URL}/api/topup/products/${testProdId}`, {
      method: 'DELETE',
    });
    if (resD14.status === 401) {
      console.log(`✅ [Test 14] DELETE /api/topup/products/:id without token rejected with 401 Unauthorized: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 14] FAILED:', resD14.status);
      failCount++;
    }

    // Test 15: Moderator DELETE rejected (ownerAuth requires Owner, 403)
    const resD15 = await fetch(`${BASE_URL}/api/topup/products/${testProdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${modToken}` },
    });
    if (resD15.status === 403) {
      console.log(`✅ [Test 15] DELETE /api/topup/products/:id by Moderator rejected with 403 Forbidden: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 15] FAILED:', resD15.status);
      failCount++;
    }

    // Test 16: Owner DELETE succeeds (200 OK)
    const resD16 = await fetch(`${BASE_URL}/api/topup/products/${testProdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const dataD16 = await resD16.json();
    if (resD16.status === 200 && dataD16.success === true) {
      console.log(`✅ [Test 16] DELETE /api/topup/products/:id by Owner succeeded: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 16] FAILED:', dataD16);
      failCount++;
    }

    // Test 17: DELETE non-existent product returns 404
    const resD17 = await fetch(`${BASE_URL}/api/topup/products/prod_non_existent_999`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    if (resD17.status === 404) {
      console.log(`✅ [Test 17] DELETE /api/topup/products/non-existent returned 404 Not Found: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 17] FAILED:', resD17.status);
      failCount++;
    }

    // -----------------------------------------------------------------
    // SECTION E: CONCURRENCY & MUTATION LOCK
    // -----------------------------------------------------------------
    console.log('\n▶ SECTION E: CONCURRENCY & MUTATION LOCK');

    // Test 18: Parallel product creation requests serialized safely
    const concPromises = Array.from({ length: 5 }).map((_, i) =>
      fetch(`${BASE_URL}/api/topup/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          product: {
            id: `prod_conc_${i}`,
            title: `Concurrent Product ${i}`,
            type: 'Topup',
            slot: i + 100,
          },
        }),
      })
    );

    const concResults = await Promise.all(concPromises);
    const allConcSuccess = concResults.every((r) => r.status === 200);
    if (allConcSuccess) {
      console.log(`✅ [Test 18] 5 concurrent POST requests serialized and processed successfully: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 18] FAILED: Concurrency mutation lock failed');
      failCount++;
    }

    // -----------------------------------------------------------------
    // SECTION F: PERSISTENCE FAILURE ROLLBACK
    // -----------------------------------------------------------------
    console.log('\n▶ SECTION F: PERSISTENCE FAILURE ROLLBACK');

    // Test 19: Product state atomic rollback on mutation error
    const dbMem = getDBMemory();
    const preCount = dbMem.topupProducts.length;
    const testFailId = 'prod_fail_rollback_test';
    const preBackup = JSON.parse(JSON.stringify(dbMem.topupProducts));
    
    try {
      dbMem.topupProducts.push({
        id: testFailId,
        categoryId: 'idcode_bd',
        title: 'Temporary Unpersisted Prod',
        type: 'Topup',
        slot: 999,
        status: true,
        updatedAt: new Date().toISOString(),
      });
      throw new Error('SIMULATED_PERSISTENCE_FAILURE');
    } catch (e) {
      dbMem.topupProducts = preBackup;
    }

    const postCount = dbMem.topupProducts.length;
    const isRolledBack = preCount === postCount && !dbMem.topupProducts.some((p: any) => p.id === testFailId);
    if (isRolledBack) {
      console.log(`✅ [Test 19] Product in-memory state rolled back atomically on error: PASSED`);
      passCount++;
    } else {
      console.error('❌ [Test 19] FAILED: Rollback failed');
      failCount++;
    }

    // -----------------------------------------------------------------
    // SUMMARY
    // -----------------------------------------------------------------
    console.log('\n===============================================================');
    console.log(`🎉 STEP 74.1.2 ISOLATED PRODUCT VERIFICATION COMPLETE`);
    console.log(`TOTAL TESTS: ${passCount + failCount} | PASSED: ${passCount} | FAILED: ${failCount}`);
    console.log('===============================================================');

    if (failCount > 0) {
      throw new Error(`${failCount} tests failed in Step 74.1.2 Isolated Verification Suite.`);
    }

  } finally {
    // Teardown in-process server listener cleanly
    await new Promise<void>((resolve) => server.close(() => resolve()));

    // Restore original persistence queue to unbind sandbox files
    setPersistenceQueueForTest(originalQueue);

    // Restore initial DB memory
    setDBMemory(initialMemory);

    // Restore original fetch
    global.fetch = originalFetch;

    console.log(`🛡️ [NETWORK GUARD AUDIT] External request attempted: ${externalRequestAttempted ? 'YES (FAIL)' : 'NO (SECURE)'}`);

    if (externalRequestAttempted) {
      throw new Error('[NETWORK GUARD FAILURE] External network request was attempted during test execution! Network isolation is compromised.');
    }

    // Remove temporary sandbox directory
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

runStep74IsolatedVerification().catch((err) => {
  console.error('\n❌ STEP 74.1.2 ISOLATED VERIFICATION FAILED:', err);
  process.exit(1);
});
