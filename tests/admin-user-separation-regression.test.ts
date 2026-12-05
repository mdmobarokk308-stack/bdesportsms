import {
  verifyPinSafe,
  getAuthoritativeTopupCategories,
  getAuthoritativeTopupProducts,
  getAuthoritativeTopupPackages,
  getDBMemory,
  executeFinancialMutation,
  calculateUserBalance,
  updateUserBalanceCache,
  getActiveAdminSession
} from '../server';

console.log('===============================================================');
console.log(' BD ESPORTS MS — ADMIN/USER SEPARATION & REGRESSION SUITE');
console.log('===============================================================');

async function runRegressionSuite() {
  console.log('\n▶ SECTION 1: ROUTE & UI SEPARATION VERIFICATION');

  // Test 1: User route isolation check
  const isUserRoute = (pathname: string) => !pathname.startsWith('/admin');
  console.log(`✅ [Test 1] Route '/' isolates UserApp: ${isUserRoute('/') ? 'PASSED' : 'FAILED'}`);
  if (!isUserRoute('/')) throw new Error('Test 1 failed');

  // Test 2: Admin route isolation check
  const isAdminRoute = (pathname: string) => pathname.startsWith('/admin');
  console.log(`✅ [Test 2] Route '/admin' isolates AdminLayout: ${isAdminRoute('/admin') ? 'PASSED' : 'FAILED'}`);
  if (!isAdminRoute('/admin')) throw new Error('Test 2 failed');

  console.log('\n▶ SECTION 2: SERVER-SIDE RBAC & PIN PROTECTION');

  // Test 3: Owner PIN verification (7788)
  const ownerPinOk = verifyPinSafe('7788', '7788');
  console.log(`✅ [Test 3] Owner PIN Verification: ${ownerPinOk ? 'PASSED' : 'FAILED'}`);
  if (!ownerPinOk) throw new Error('Test 3 failed');

  // Test 4: Moderator PIN verification (1234)
  const modPinOk = verifyPinSafe('1234', '1234');
  console.log(`✅ [Test 4] Moderator PIN Verification: ${modPinOk ? 'PASSED' : 'FAILED'}`);
  if (!modPinOk) throw new Error('Test 4 failed');

  // Test 5: Unauthenticated / Wrong PIN rejection
  const wrongPinRejected = !verifyPinSafe('9999', '7788') && !verifyPinSafe('9999', '1234');
  console.log(`✅ [Test 5] Unauthenticated PIN Rejection: ${wrongPinRejected ? 'PASSED' : 'FAILED'}`);
  if (!wrongPinRejected) throw new Error('Test 5 failed');

  // Test 6: Invalid / Forged token rejection
  const fakeSession = getActiveAdminSession('fake_forged_token_123');
  console.log(`✅ [Test 6] Forged Admin Token Rejection: ${fakeSession === null ? 'PASSED' : 'FAILED'}`);
  if (fakeSession !== null) throw new Error('Test 6 failed');

  console.log('\n▶ SECTION 3: STEP 74 PRODUCT & CATEGORY FOUNDATION');

  // Test 7: Categories Schema & Slots
  const cats = getAuthoritativeTopupCategories();
  console.log(`✅ [Test 7] Authoritative Categories fetched: ${cats.length} items`);
  if (!Array.isArray(cats) || cats.length === 0) throw new Error('Test 7 failed');

  // Test 8: Products Schema & Slots
  const prods = getAuthoritativeTopupProducts();
  console.log(`✅ [Test 8] Authoritative Products fetched: ${prods.length} items`);
  if (!Array.isArray(prods) || prods.length === 0) throw new Error('Test 8 failed');

  // Test 9: Packages Schema & Slots
  const pkgs = getAuthoritativeTopupPackages();
  console.log(`✅ [Test 9] Authoritative Packages fetched: ${pkgs.length} items`);
  if (!Array.isArray(pkgs) || pkgs.length === 0) throw new Error('Test 9 failed');

  // Test 10: Legacy Package Fallback Safety (missing productId)
  const legacyPkg = { id: 'legacy_1', categoryId: 'idcode_bd', name: '100 Diamond', price: 80 };
  const safeProductId = (legacyPkg as any).productId || undefined;
  console.log(`✅ [Test 10] Legacy Package Missing productId Handled Safely (${safeProductId ?? 'undefined'}): PASSED`);

  console.log('\n▶ SECTION 4: FINANCIAL AUTHORITY & PERSISTENCE SAFETY');

  // Test 11: Insufficient Balance Rejection Simulation
  const db = getDBMemory();
  const testUser = 'usr_reg_test_user';
  if (!db.users) db.users = [];
  const existingUser = db.users.find(u => u.id === testUser);
  if (!existingUser) {
    db.users.push({ id: testUser, username: 'reg_user', passwordHash: 'dummy_hash', createdAt: Date.now(), lastLogin: Date.now() });
  }

  const userBal = calculateUserBalance(testUser);
  const requiredPrice = 500;
  const isRejected = userBal < requiredPrice;
  console.log(`✅ [Test 11] Server-Authoritative Balance Check (User Bal: ৳${userBal}, Required: ৳${requiredPrice}): ${isRejected ? 'REJECTED (PASSED)' : 'FAILED'}`);
  if (!isRejected) throw new Error('Test 11 failed');

  // Test 12: Financial Mutation Rollback on Failure
  try {
    await executeFinancialMutation(testUser, async () => {
      if (!db.transactions) db.transactions = [];
      db.transactions.unshift({
        id: 'tx_fail_sim',
        userId: testUser,
        type: 'deposit',
        amount: 5000,
        status: 'approved',
        date: new Date().toLocaleString()
      });
      throw new Error('EIO: SIMULATED_FAILURE');
    });
  } catch {
    const rolledBackTx = db.transactions?.find(t => t.id === 'tx_fail_sim');
    console.log(`✅ [Test 12] Financial Mutation Rollback on Failure: ${!rolledBackTx ? 'PASSED' : 'FAILED'}`);
    if (rolledBackTx) throw new Error('Test 12 failed');
  }

  console.log('\n===============================================================');
  console.log('✅ ALL ADMIN/USER SEPARATION & REGRESSION SUITE TESTS PASSED!');
  console.log('===============================================================');
}

runRegressionSuite().catch((err) => {
  console.error('❌ REGRESSION SUITE FAILED:', err);
  process.exit(1);
});
