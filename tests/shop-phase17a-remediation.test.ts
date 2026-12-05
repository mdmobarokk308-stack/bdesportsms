/**
 * BD ESPORTS MS — Phase 3.5A.4B.17A Shop Architecture Remediation Test Suite
 *
 * Tests all 13 Phase 17A invariants against isolated temporary DB files (zero mutation
 * to data/dev/db.dev.json*, data/db.json*, or src/data/*.ts):
 *  1. Category & Package authoritative fulfillmentType mapping
 *  2. Client fulfillmentType / categoryId / price override attempts ignored on server
 *  3. Unknown / missing categoryId fails closed with HTTP 400 (no silent voucher fallback)
 *  4. DIRECT_UID_TOPUP requires numeric Player UID, stays pending, NEVER consumes Voucher Vault
 *  5. POST /api/bot/auto-topup rejects DIRECT_UID_TOPUP and INGAME_ACCOUNT orders with HTTP 400
 *  6. Empty voucher stock marks ONLY matching VOUCHER_CODE SKUs out of stock, never UID packs
 *  7. VOUCHER_CODE Wallet Pay works WITHOUT Player UID, fails closed 400 BEFORE debiting on missing/mismatched stock, and claims exact denomination
 *  8. VOUCHER_CODE Send Money stays pending without consuming vault or delivering code prematurely
 *  9. voucherMatcher zero Generic wildcard + strict UC/Diamond token separation (20 UC != 200 UC, 115 Diamond != 1150 Diamond)
 * 10. INGAME_ACCOUNT requires credentials, stays pending, never touches voucher vault
 * 11. Unconfigured multipack / UniPin placeholders hidden from public catalog & rejected 400 on order; Admin price setup activates them
 * 12. All existing 31 verified Shop package prices preserved
 * 13. Frontend static separation checks (ShopScreen & AdminPanel) & zero mutation to src/data/*.ts + dev/prod DB files
 */

process.env.NODE_ENV = 'test';

import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';

import {
  startServer,
  resolveTopupFulfillmentType,
  getAuthoritativeTopupCategories,
  getAuthoritativeTopupPackages,
  getDBMemory,
  setDBMemory,
  setPersistenceQueueForTest,
} from '../server';
import { SafePersistenceQueue } from '../src/server/dbPersistence';
import {
  isVoucherMatchingOption,
  selectAuthoritativeVouchersFromVault,
  autoFulfillOrderFromVault,
} from '../src/utils/voucherMatcher';

function sha256(filePath: string): string {
  if (!fs.existsSync(filePath)) return 'MISSING';
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function reqJson(baseUrl: string, route: string, opts: { method?: string; token?: string; body?: any } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

async function runPhase17ATests() {
  console.log('===============================================================');
  console.log(' BD ESPORTS MS — PHASE 17A SHOP REMEDIATION VERIFICATION SUITE');
  console.log('===============================================================\n');

  const watchedFiles = [
    path.resolve(process.cwd(), 'data/dev/db.dev.json'),
    path.resolve(process.cwd(), 'data/dev/db.dev.backup.json'),
    path.resolve(process.cwd(), 'data/db.json'),
    path.resolve(process.cwd(), 'data/db.backup.json'),
    path.resolve(process.cwd(), 'src/data/topupData.ts'),
    path.resolve(process.cwd(), 'src/data/tournamentRulesData.ts'),
    path.resolve(process.cwd(), 'src/data/mockData.ts'),
    path.resolve(process.cwd(), 'src/data/categoryImages.ts'),
  ];
  const preHashes = Object.fromEntries(watchedFiles.map((f) => [f, sha256(f)]));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-esports-17a-'));
  const tmpPrimary = path.join(tmpDir, 'db.json');
  const tmpBackup = path.join(tmpDir, 'db.backup.json');

  const originalDb = JSON.parse(JSON.stringify(getDBMemory()));

  const sandboxDb: any = {
    users: [
      {
        id: 'u_17a_rich',
        username: 'rich_player',
        email: 'rich17a@test.local',
        phone: '01700001717',
        passwordHash: 'x',
        balance: 0,
        diamondBalance: 5000,
        freeFireUid: '1234567890',
        isBanned: false,
      },
    ],
    matches: [],
    deletedMatchIds: [],
    transactions: [
      {
        id: 'txn_seed_17a',
        userId: 'u_17a_rich',
        type: 'deposit',
        walletModule: 'diamond',
        amount: 5000,
        status: 'approved',
        date: new Date().toISOString(),
      },
    ],
    notifications: [],
    vouchers: [],
    topupCategories: [],
    topupProducts: [],
    topupPackages: [],
    archivedTopupPackageIds: [],
    banners: [],
    settings: { adminPin: '7788' },
  };

  setDBMemory(sandboxDb);
  fs.writeFileSync(tmpPrimary, JSON.stringify(sandboxDb, null, 2));
  fs.writeFileSync(tmpBackup, JSON.stringify(sandboxDb, null, 2));
  const sandboxQueue = new SafePersistenceQueue(tmpPrimary, tmpBackup, () => getDBMemory());
  setPersistenceQueueForTest(sandboxQueue);

  const server = await startServer(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  let passed = 0;
  const ok = (name: string) => {
    passed++;
    console.log(`✅ [PASS] ${name}`);
  };

  try {
    // Obtain owner admin token & user auth token
    const pinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(pinRes.status, 200, 'Admin PIN verification must succeed');
    const adminToken = pinRes.data.token;
    assert(adminToken, 'Admin token must be returned');

    // Register a real user session via /api/auth/register
    const regRes = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'shop17a_user',
        email: 'shop17a_user@test.local',
        phone: '01788889999',
        password: 'StrongPassword123!',
      },
    });
    assert(regRes.status === 200 || regRes.status === 201, `Test user registration must succeed, got ${regRes.status}`);
    const userToken = regRes.data.token;
    const testUserId = regRes.data.user.id;
    // Credit test user's diamond wallet directly in sandbox
    const memUser = getDBMemory().users.find((u: any) => u.id === testUserId);
    memUser.diamondBalance = 5000;
    getDBMemory().transactions.push({
      id: 'txn_seed_u17a',
      userId: testUserId,
      type: 'deposit',
      walletModule: 'diamond',
      amount: 5000,
      status: 'approved',
      date: new Date().toISOString(),
    });

    // TEST 1: Authoritative category & package fulfillment classification
    const cats = getAuthoritativeTopupCategories();
    const expectedDirectIds = [
      'idcode_bd',
      'indonesia_uid',
      'levelup_bd',
      'weekly_lite_bd',
      'weekly_bd',
      'monthly_bd',
      'weekly_monthly_offer',
    ];
    for (const cid of expectedDirectIds) {
      const cat = cats.find((c) => c.id === cid);
      assert(cat, `Missing category ${cid}`);
      assert.strictEqual(cat.fulfillmentType, 'DIRECT_UID_TOPUP', `${cid} must be DIRECT_UID_TOPUP`);
    }
    const ingameCat = cats.find((c) => c.id === 'ff_ingame_airdrop');
    assert(ingameCat && ingameCat.fulfillmentType === 'INGAME_ACCOUNT', 'ff_ingame_airdrop must be INGAME_ACCOUNT');
    const voucherCat = cats.find((c) => c.id === 'unipin_voucher');
    assert(voucherCat && voucherCat.fulfillmentType === 'VOUCHER_CODE', 'unipin_voucher must be VOUCHER_CODE');
    assert.strictEqual(resolveTopupFulfillmentType('unknown_cat'), null, 'Unknown category must return null');
    ok('1. Server-authoritative category fulfillment classification verified');

    // TEST 2: Existing 31 verified Shop package prices preserved + multipack & UniPin unconfigured placeholders hidden publicly
    const allPkgs = getAuthoritativeTopupPackages();
    const expectedPrices: Record<string, number> = {
      bd_25: 20,
      bd_50: 35,
      bd_115: 79,
      bd_240: 158,
      bd_355: 237,
      bd_480: 316,
      bd_505: 336,
      bd_610: 400,
      bd_850: 558,
      bd_1090: 716,
      bd_1240: 800,
      bd_2530: 1610,
      bd_5060: 3220,
      bd_10120: 6440,
      bd_weekly: 158,
      bd_monthly: 790,
      indo_50: 65,
      indo_70: 90,
      indo_140: 180,
      indo_355: 445,
      indo_720: 890,
      indo_weekly: 255,
      indo_monthly: 800,
      drop_099: 120,
      drop_199: 240,
      drop_299: 350,
      bd_levelup: 165,
      bd_weekly_lite: 42,
      bd_2x_weekly: 315,
      bd_2x_monthly: 1580,
      combo_w1_m1: 940,
    };
    for (const [id, price] of Object.entries(expectedPrices)) {
      const found = allPkgs.find((p) => p.id === id);
      assert(found, `Missing default package ${id}`);
      assert.strictEqual(found.price, price, `Price mismatch for ${id}`);
    }

    const publicCatalogRes = await reqJson(baseUrl, '/api/topup/packages');
    assert.strictEqual(publicCatalogRes.status, 200);
    const pubIds = new Set(publicCatalogRes.data.packages.map((p: any) => p.id));
    assert(!pubIds.has('bd_1x_weekly'), 'Unconfigured bd_1x_weekly must be hidden from public catalog');
    assert(!pubIds.has('bd_3x_monthly'), 'Unconfigured bd_3x_monthly must be hidden from public catalog');
    assert(!pubIds.has('unipin_80uc'), 'Unconfigured unipin_80uc must be hidden from public catalog');
    assert(pubIds.has('bd_2x_weekly'), 'Configured bd_2x_weekly must remain visible');
    assert(pubIds.has('bd_2x_monthly'), 'Configured bd_2x_monthly must remain visible');
    ok('2. Existing 31 verified prices preserved & unconfigured placeholders hidden publicly');

    // TEST 3: Empty voucher vault must NEVER mark DIRECT_UID_TOPUP packages out of stock
    assert.strictEqual(getDBMemory().vouchers.length, 0);
    for (const uidPkgId of ['bd_25', 'bd_115', 'bd_weekly', 'bd_2x_weekly', 'bd_monthly', 'bd_levelup', 'combo_w1_m1']) {
      const pkg = publicCatalogRes.data.packages.find((p: any) => p.id === uidPkgId);
      assert(pkg, `Missing ${uidPkgId} in public catalog`);
      assert.strictEqual(pkg.isOutOfStock, false, `${uidPkgId} must stay in stock when vault is empty`);
    }
    ok('3. Empty voucher vault does NOT mark DIRECT_UID_TOPUP packages out of stock');

    // TEST 4: Unconfigured SKU fails closed with 400 on order
    const unconfOrder = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: { packageId: 'bd_3x_weekly', playerUid: '2849182391', paymentMethod: 'wallet' },
    });
    assert.strictEqual(unconfOrder.status, 400, 'Unconfigured package order must return 400');
    const unconfUni = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: { packageId: 'unipin_80uc', paymentMethod: 'wallet' },
    });
    assert.strictEqual(unconfUni.status, 400, 'Unconfigured UniPin package order must return 400');
    ok('4. Unconfigured placeholder packages fail closed with 400');

    // TEST 5: Missing / unknown categoryId fails closed with 400 (cannot bypass UID or fall back to voucher)
    getDBMemory().topupPackages = getAuthoritativeTopupPackages().map((p) => ({ ...p }));
    getDBMemory().topupPackages.push({
      id: 'bad_unknown_cat_pkg',
      categoryId: 'does_not_exist_cat',
      categoryTitle: 'Unknown',
      name: 'Corrupt Pack',
      price: 50,
      buyRate: 40,
      diamondAmount: 50,
      isOutOfStock: false,
      isConfigured: true,
      isActive: true,
    });
    const unknownCatRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: { packageId: 'bad_unknown_cat_pkg', playerUid: '2849182391', paymentMethod: 'wallet' },
    });
    assert.strictEqual(unknownCatRes.status, 400, 'Unknown categoryId must fail closed with 400');
    ok('5. Missing/unknown categoryId fails closed with HTTP 400');

    // TEST 6: DIRECT_UID_TOPUP validation, client override rejection, never consumes voucher vault, and bot auto-topup rejects it
    // Seed a voucher that WOULD have falsely matched Weekly or 115 Diamond under old buggy behavior!
    getDBMemory().vouchers.push({
      id: 'v_trap_115',
      code: 'TRAP-115-CODE',
      pin: '1111-2222-3333-4444',
      packageCategory: 'UniPin Voucher (80 UC)',
      isUsed: false,
      addedDate: new Date().toISOString(),
    });

    const badUidOrder = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: {
        packageId: 'bd_weekly',
        playerUid: 'abc',
        paymentMethod: 'wallet',
        fulfillmentType: 'VOUCHER_CODE', // malicious client override attempt!
        categoryId: 'unipin_voucher',
      },
    });
    assert.strictEqual(badUidOrder.status, 400, 'DIRECT_UID_TOPUP with invalid UID must return 400 despite client override');

    const getUserBal = () => getDBMemory().users.find((u: any) => u.id === testUserId)?.diamondBalance;
    const balBeforeUidOrder = getUserBal();
    const validUidOrder = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: {
        packageId: 'bd_weekly',
        playerUid: '2849182391',
        paymentMethod: 'wallet',
        fulfillmentType: 'VOUCHER_CODE', // malicious client override attempt!
        categoryId: 'unipin_voucher',
        price: 1, // malicious price override attempt!
      },
    });
    assert.strictEqual(validUidOrder.status, 200);
    assert.strictEqual(validUidOrder.data.transaction.fulfillmentType, 'DIRECT_UID_TOPUP');
    assert.strictEqual(validUidOrder.data.transaction.categoryId, 'idcode_bd');
    assert.strictEqual(validUidOrder.data.transaction.amount, 158, 'Server must ignore client price override');
    assert.strictEqual(validUidOrder.data.transaction.status, 'pending', 'DIRECT_UID_TOPUP must stay pending');
    assert.strictEqual(validUidOrder.data.isAutoDelivered, false);
    assert(!validUidOrder.data.deliveredCode, 'DIRECT_UID_TOPUP must NEVER receive a voucher code');
    assert.strictEqual(getUserBal(), balBeforeUidOrder - 158);
    assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_trap_115').isUsed, false, 'Vault voucher must remain unused');

    const botOnUid = await reqJson(baseUrl, '/api/bot/auto-topup', {
      method: 'POST',
      token: adminToken,
      body: { orderId: validUidOrder.data.orderId, playerUid: '2849182391', packageCategory: 'Weekly' },
    });
    assert.strictEqual(botOnUid.status, 400, '/api/bot/auto-topup must reject DIRECT_UID_TOPUP orders with 400');
    assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_trap_115').isUsed, false);
    ok('6. DIRECT_UID_TOPUP stays pending, ignores client overrides, never touches voucher vault, rejected by bot auto-topup');

    // TEST 7: INGAME_ACCOUNT validation, stays pending, rejected by bot auto-topup
    const badIngame = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: { packageId: 'drop_099', accountType: 'Facebook', accountNumber: '01700001111', paymentMethod: 'wallet' },
    });
    assert.strictEqual(badIngame.status, 400, 'INGAME_ACCOUNT missing password/backupCodes must fail 400');

    const okIngame = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: {
        packageId: 'drop_099',
        accountType: 'Facebook',
        accountNumber: '01700001111',
        accountPassword: 'pass',
        backupCodes: '123456',
        paymentMethod: 'wallet',
      },
    });
    assert.strictEqual(okIngame.status, 200);
    assert.strictEqual(okIngame.data.transaction.fulfillmentType, 'INGAME_ACCOUNT');
    assert.strictEqual(okIngame.data.transaction.status, 'pending');
    assert(!okIngame.data.deliveredCode);

    const botOnIngame = await reqJson(baseUrl, '/api/bot/auto-topup', {
      method: 'POST',
      token: adminToken,
      body: { orderId: okIngame.data.orderId, playerUid: '01700001111' },
    });
    assert.strictEqual(botOnIngame.status, 400, '/api/bot/auto-topup must reject INGAME_ACCOUNT orders with 400');
    ok('7. INGAME_ACCOUNT requires credentials, stays pending, and rejected by bot auto-topup');

    // TEST 8: Admin configures UniPin UC & Multipack variants -> becomes visible publicly -> stock & Wallet Pay + Send Money separation
    const cfgUni80 = await reqJson(baseUrl, '/api/topup/packages/unipin_80uc', {
      method: 'PUT',
      token: adminToken,
      body: { price: 82, buyRate: 76, isActive: true, isConfigured: true, isOutOfStock: false },
    });
    assert.strictEqual(cfgUni80.status, 200);

    const cfgUni20 = await reqJson(baseUrl, '/api/topup/packages/unipin_20uc', {
      method: 'PUT',
      token: adminToken,
      body: { price: 22, buyRate: 19, isActive: true, isConfigured: true, isOutOfStock: false },
    });
    assert.strictEqual(cfgUni20.status, 200);

    const cfgUni200Check = await reqJson(baseUrl, '/api/topup/packages/unipin_240uc', {
      method: 'PUT',
      token: adminToken,
      body: { price: 245, buyRate: 230, isActive: true, isConfigured: true, isOutOfStock: false },
    });
    assert.strictEqual(cfgUni200Check.status, 200);

    const catAfterCfg = await reqJson(baseUrl, '/api/topup/packages');
    const pub80 = catAfterCfg.data.packages.find((p: any) => p.id === 'unipin_80uc');
    const pub20 = catAfterCfg.data.packages.find((p: any) => p.id === 'unipin_20uc');
    const pub240 = catAfterCfg.data.packages.find((p: any) => p.id === 'unipin_240uc');
    assert(pub80 && pub80.price === 82 && pub80.isOutOfStock === false, 'unipin_80uc has 80 UC stock so in stock');
    assert(pub20 && pub20.isOutOfStock === true, 'unipin_20uc has no 20 UC stock so must be isOutOfStock');
    assert(pub240 && pub240.isOutOfStock === true, 'unipin_240uc has no 240 UC stock so must be isOutOfStock');

    // Attempt Wallet Pay on unipin_20uc when ONLY 80 UC voucher exists -> MUST fail 400 BEFORE debiting wallet!
    const balBeforeFailUni = getUserBal();
    const failUni20 = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: { packageId: 'unipin_20uc', paymentMethod: 'wallet' }, // NO playerUid!
    });
    assert.strictEqual(failUni20.status, 400, 'VOUCHER_CODE order with mismatched/missing stock must fail 400');
    assert.strictEqual(getUserBal(), balBeforeFailUni, 'Wallet balance must NOT be debited when voucher stock fails');

    // Wallet Pay on unipin_80uc WITHOUT playerUid -> succeeds, claims exact 80 UC voucher, auto-delivers!
    const okUni80 = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: { packageId: 'unipin_80uc', paymentMethod: 'wallet' },
    });
    assert.strictEqual(okUni80.status, 200, 'VOUCHER_CODE Wallet Pay must succeed without Player UID');
    assert.strictEqual(okUni80.data.transaction.fulfillmentType, 'VOUCHER_CODE');
    assert.strictEqual(okUni80.data.transaction.status, 'approved');
    assert.strictEqual(okUni80.data.isAutoDelivered, true);
    assert(okUni80.data.deliveredCode && okUni80.data.deliveredCode.includes('TRAP-115-CODE'));
    assert.strictEqual(getUserBal(), balBeforeFailUni - 82);
    assert.strictEqual(okUni80.data.newDiamondBalance, balBeforeFailUni - 82);
    assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_trap_115').isUsed, true);

    // Send Money on unipin_80uc when vault is now empty -> stays pending, never delivers code prematurely
    const sendMoneyUni = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: userToken,
      body: {
        packageId: 'unipin_80uc',
        paymentMethod: 'bkash',
        senderNumber: '01755556666',
        trxId: 'TRX17A8899',
      },
    });
    assert.strictEqual(sendMoneyUni.status, 200);
    assert.strictEqual(sendMoneyUni.data.transaction.fulfillmentType, 'VOUCHER_CODE');
    assert.strictEqual(sendMoneyUni.data.transaction.status, 'pending');
    assert(!sendMoneyUni.data.deliveredCode, 'Send Money VOUCHER_CODE order must stay pending without deliveredCode');
    ok('8. VOUCHER_CODE Wallet Pay (no UID, atomic stock guard) & Send Money pending flow verified');

    // TEST 9: voucherMatcher strictness (no Generic wildcard, no 20 UC -> 200 UC, no 115 -> 1150)
    assert.strictEqual(
      isVoucherMatchingOption('General Voucher', '80 UC UniPin Voucher', 'unipin_80uc', '80 UC'),
      false,
      'General Voucher must NEVER match'
    );
    assert.strictEqual(
      isVoucherMatchingOption('UniPin Voucher (20 UC)', '200 UC UniPin Voucher', 'unipin_200uc', '200 UC'),
      false,
      '20 UC must NEVER match 200 UC'
    );
    assert.strictEqual(
      isVoucherMatchingOption('UniPin Voucher (200 UC)', '20 UC UniPin Voucher', 'unipin_20uc', '20 UC'),
      false,
      '200 UC must NEVER match 20 UC'
    );
    assert.strictEqual(
      isVoucherMatchingOption('115 Diamond', '1150 Diamond'),
      false,
      '115 Diamond must NEVER match 1150 Diamond'
    );
    assert.strictEqual(
      isVoucherMatchingOption('UniPin Voucher (80 UC)', '80 UC UniPin Voucher', 'unipin_80uc', '80 UC'),
      true,
      'Exact 80 UC must match'
    );

    const vaultForMatcher = [
      { id: 'vg', code: 'GEN', packageCategory: 'General Voucher', isUsed: false, addedDate: '2026-01-01' },
      { id: 'v20', code: 'UC20', packageCategory: 'UniPin Voucher (20 UC)', isUsed: false, addedDate: '2026-01-01' },
    ];
    assert.strictEqual(
      selectAuthoritativeVouchersFromVault('200 UC UniPin Voucher', 'unipin_200uc', vaultForMatcher, {
        fulfillmentType: 'VOUCHER_CODE',
        voucherDenomination: '200 UC',
      }).hasFullStock,
      false
    );
    assert.strictEqual(
      autoFulfillOrderFromVault('25 Diamond', '2849182391', 'ORD1', vaultForMatcher, 'bd_25', {
        fulfillmentType: 'DIRECT_UID_TOPUP',
      }).deliveredVoucher,
      undefined
    );
    ok('9. voucherMatcher zero-Generic & strict UC/Diamond token separation verified');

    // TEST 10: Static verification on ShopScreen.tsx & AdminPanel.tsx
    const shopSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ShopScreen.tsx'), 'utf-8');
    const adminSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AdminPanel.tsx'), 'utf-8');
    assert(shopSrc.includes("topupCategoryId: 'weekly_monthly_offer'"), 'Shop slide must route to weekly_monthly_offer');
    assert(shopSrc.includes("fType !== 'VOUCHER_CODE'"), 'ShopScreen stock check must isolate VOUCHER_CODE');
    assert(!adminSrc.includes("General Voucher"), 'AdminPanel dropdown must not offer General Voucher wildcard');
    assert(adminSrc.includes("orderFulfillment === 'VOUCHER_CODE'"), 'AdminPanel auto-deliver button must gate on VOUCHER_CODE');
    ok('10. Frontend static separation checks passed');

    // TEST 11: Verify protected files & dev/prod DB files were completely untouched
    for (const f of watchedFiles) {
      assert.strictEqual(sha256(f), preHashes[f], `Protected file mutated during test: ${f}`);
    }
    ok('11. Protected src/data/* & data/* DB checksums remain byte-identical');

    console.log(`\n🎉 ALL ${passed} PHASE 17A VERIFICATION TESTS PASSED!`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setDBMemory(originalDb);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const f of watchedFiles) {
      assert.strictEqual(sha256(f), preHashes[f], `Post-cleanup checksum mismatch on ${f}`);
    }
  }
}

runPhase17ATests().catch((err) => {
  console.error('❌ PHASE 17A TEST FAILED:', err);
  process.exit(1);
});
