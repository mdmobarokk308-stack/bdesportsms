/**
 * BD ESPORTS MS — DUAL-WALLET & 2-WORKSPACE (T/D) ISOLATION E2E VERIFICATION TEST
 *
 * Strictly isolated via os.tmpdir() PersistenceRuntime & startServer(0).
 * Never modifies data/db.json or data/db.backup.json (asserted via SHA-256 pre/post).
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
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

async function run() {
  process.env.NODE_ENV = 'test';
  delete process.env.GEMINI_API_KEY;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_dual_wallet_'));
  const primaryPath = path.join(tempDir, 'db.json');
  const backupPath = path.join(tempDir, 'db.backup.json');
  const journalDir = path.join(tempDir, 'journal');

  const { createPersistenceRuntime } = await import('../src/server/persistenceRuntime.ts');
  const runtime = createPersistenceRuntime({ primaryPath, backupPath, journalDir });

  const serverMod = await import('../server.ts');
  const { setPersistenceRuntimeForTest, setDBMemory, startServer } = serverMod;

  setPersistenceRuntimeForTest(runtime);

  const referrerId = 'usr_referrer_dual_001';
  const playerId = 'usr_player_dual_002';
  const playerToken = 'usr_tok_dual_player_002';
  const referrerToken = 'usr_tok_dual_referrer_001';

  const cleanDb = {
    users: [
      {
        id: referrerId,
        username: 'refmaster',
        phone: '01710000001',
        balance: 0,
        diamondBalance: 0,
        status: true,
        reseller: false,
        createdAt: Date.now(),
      },
      {
        id: playerId,
        username: 'dualplayer',
        phone: '01710000002',
        referredBy: 'refmaster',
        referrerId: referrerId,
        referralRewardPaid: false,
        referralFirstDepositProcessed: false,
        balance: 0,
        diamondBalance: 0,
        status: true,
        reseller: false,
        createdAt: Date.now(),
      },
    ],
    sessions: [
      {
        token: playerToken,
        userId: playerId,
        createdAt: Date.now(),
        expiresAt: Date.now() + 86400_000,
      },
      {
        token: referrerToken,
        userId: referrerId,
        createdAt: Date.now(),
        expiresAt: Date.now() + 86400_000,
      },
    ],
    adminSessions: [],
    securityState: { failedPinAttempts: 0, lockUntil: 0, logs: [] },
    settings: {
      bkashNumber: '01610001111',
      nagadNumber: '01610001112',
      rocketNumber: '01610001113',
      upayNumber: '01610001114',
      tournamentBkashNumber: '01610001111',
      tournamentNagadNumber: '01610001112',
      tournamentRocketNumber: '01610001113',
      tournamentUpayNumber: '01610001114',
      topupBkashNumber: '01820002221',
      topupNagadNumber: '01820002222',
      topupRocketNumber: '01820002223',
      topupUpayNumber: '01820002224',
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
    topupCategories: [
      { id: 'idcode_bd', title: 'BD UID TopUp', image: '', sortOrder: 1 },
    ],
    topupProducts: [
      { id: 'prod_bd', categoryId: 'idcode_bd', name: 'Free Fire BD', image: '', badge: 'Instant' },
    ],
    topupPackages: [
      { id: 'pkg_25', categoryId: 'idcode_bd', productId: 'prod_bd', name: '25 Diamond', diamondAmount: 25, price: 20, buyRate: 18, isOutOfStock: false },
      { id: 'pkg_115', categoryId: 'idcode_bd', productId: 'prod_bd', name: '115 Diamond', diamondAmount: 115, price: 80, buyRate: 72, isOutOfStock: false },
    ],
    mfsSmsRecords: [],
    pushSubscriptions: [],
  };

  setDBMemory(cleanDb);

  const server = await startServer(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 0. Admin PIN unlock
    const pinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(pinRes.status, 200);
    const ownerToken = pinRes.data.token;
    assert.ok(ownerToken, 'Expected ownerToken');

    // -------------------------------------------------------------------------
    // TEST 1: Tournament Deposit (walletModule: 'tournament', >= 200) credits ONLY Tournament balance + ৳5 Referral Bonus
    // -------------------------------------------------------------------------
    const tDepId = `TXN-T-${Date.now()}`;
    const tDepRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: playerToken,
      body: {
        transaction: {
          id: tDepId,
          type: 'deposit',
          walletModule: 'tournament',
          method: 'bKash',
          amount: 250,
          senderNumber: '01755000111',
          trxId: 'TOUR250TRX',
          userId: playerId,
          userPhone: '01710000002',
          userName: 'dualplayer',
          status: 'pending',
          date: new Date().toLocaleString(),
          description: 'Tournament Add Money via bKash',
        },
      },
    });
    assert.strictEqual(tDepRes.status, 200);
    assert.strictEqual(tDepRes.data.transaction.walletModule, 'tournament');

    const tApproveRes = await reqJson(baseUrl, `/api/transactions/${tDepId}`, {
      method: 'PUT',
      token: ownerToken,
      body: { status: 'approved' },
    });
    assert.strictEqual(tApproveRes.status, 200);
    assert.strictEqual(tApproveRes.data.balance, 250, 'Tournament deposit must credit Tournament wallet (250)');
    assert.strictEqual(tApproveRes.data.diamondBalance, 0, 'Tournament deposit must NOT credit Diamond wallet (must remain 0)');

    // Check referrer got ৳5 in Tournament balance ONLY, never Diamond wallet
    const refSync = await reqJson(baseUrl, '/api/sync-all', { token: referrerToken });
    assert.strictEqual(refSync.data.user.balance, 5, 'Referrer must receive ৳5 bonus in Tournament wallet');
    assert.strictEqual(refSync.data.user.diamondBalance, 0, 'Referrer Diamond wallet must remain 0');

    // -------------------------------------------------------------------------
    // TEST 2: Wallet Pay Order FAILS when Tournament=250 but Diamond=0
    // -------------------------------------------------------------------------
    const failOrderRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: playerToken,
      body: {
        packageId: 'pkg_115',
        playerUid: '123456789',
        paymentMethod: 'wallet',
        idempotencyKey: `FAIL-${Date.now()}`,
      },
    });
    assert.strictEqual(failOrderRes.status, 400, 'Wallet Pay must fail when Diamond balance is 0 even though Tournament balance is 250');
    assert.ok(String(failOrderRes.data.error || '').includes('ডায়মন্ড ওয়ালেট'), 'Error must specifically cite Diamond Wallet balance');

    // -------------------------------------------------------------------------
    // TEST 3: Diamond Deposit (walletModule: 'diamond') credits ONLY diamondBalance
    // -------------------------------------------------------------------------
    const dDepId = `TXN-D-${Date.now()}`;
    const dDepRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: playerToken,
      body: {
        transaction: {
          id: dDepId,
          type: 'deposit',
          walletModule: 'diamond',
          method: 'Upay',
          amount: 120,
          senderNumber: '01755000222',
          trxId: 'DIAM120TRX',
          userId: playerId,
          userPhone: '01710000002',
          userName: 'dualplayer',
          status: 'pending',
          date: new Date().toLocaleString(),
          description: 'Diamond Shop Add Money via Upay',
        },
      },
    });
    assert.strictEqual(dDepRes.status, 200);
    assert.strictEqual(dDepRes.data.transaction.walletModule, 'diamond');

    const dApproveRes = await reqJson(baseUrl, `/api/transactions/${dDepId}`, {
      method: 'PUT',
      token: ownerToken,
      body: { status: 'approved' },
    });
    assert.strictEqual(dApproveRes.status, 200);
    assert.strictEqual(dApproveRes.data.diamondBalance, 120, 'Diamond deposit must credit diamondBalance = 120');
    assert.strictEqual(dApproveRes.data.balance, 250, 'Diamond deposit must NOT alter Tournament balance (still 250)');
    assert.strictEqual(dApproveRes.data.notification?.linkTab, 'diamond_wallet', 'Diamond deposit approval notification must route to diamond_wallet');

    // -------------------------------------------------------------------------
    // TEST 4: Wallet Pay Topup Order debits ONLY diamondBalance (120 -> 40), Tournament remains 250
    // -------------------------------------------------------------------------
    const okOrderRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: playerToken,
      body: {
        packageId: 'pkg_115',
        playerUid: '987654321',
        paymentMethod: 'wallet',
        idempotencyKey: `OK-${Date.now()}`,
      },
    });
    assert.strictEqual(okOrderRes.status, 200);
    assert.strictEqual(okOrderRes.data.success, true);
    assert.strictEqual(okOrderRes.data.newDiamondBalance, 40, '120 - 80 = 40 diamondBalance');
    assert.strictEqual(okOrderRes.data.balance, 250, 'Tournament balance must stay untouched at 250');

    // Rejecting Wallet Pay order must refund diamondBalance back to 120
    const rejectWalletOrderRes = await reqJson(baseUrl, `/api/transactions/${okOrderRes.data.transaction.id}`, {
      method: 'PUT',
      token: ownerToken,
      body: { status: 'rejected' },
    });
    assert.strictEqual(rejectWalletOrderRes.status, 200);
    assert.strictEqual(rejectWalletOrderRes.data.diamondBalance, 120, 'Rejecting Wallet Pay order must refund 80 to Diamond wallet (back to 120)');
    assert.strictEqual(rejectWalletOrderRes.data.balance, 250, 'Tournament balance unchanged at 250');
    assert.ok(String(rejectWalletOrderRes.data.notification?.message || '').includes('রিফান্ড'), 'Wallet order rejection notification should mention refund');

    // -------------------------------------------------------------------------
    // TEST 5: Direct Send Money Topup Order stays pending, never touches wallets, & rejection must NOT say refund
    // -------------------------------------------------------------------------
    const directRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: playerToken,
      body: {
        packageId: 'pkg_25',
        playerUid: '555666777',
        paymentMethod: 'upay',
        senderNumber: '01755000333',
        trxId: 'UPAYDIRECT9',
        idempotencyKey: `DIRECT-${Date.now()}`,
      },
    });
    assert.strictEqual(directRes.status, 200);
    assert.strictEqual(directRes.data.transaction.status, 'pending', 'Direct Send Money must stay pending');
    assert.strictEqual(directRes.data.transaction.method, 'Upay');

    const midSync = await reqJson(baseUrl, '/api/sync-all', { token: playerToken });
    assert.strictEqual(midSync.data.user.balance, 250);
    assert.strictEqual(midSync.data.user.diamondBalance, 120);

    const rejectDirectRes = await reqJson(baseUrl, `/api/transactions/${directRes.data.transaction.id}`, {
      method: 'PUT',
      token: ownerToken,
      body: { status: 'rejected' },
    });
    assert.strictEqual(rejectDirectRes.status, 200);
    assert.strictEqual(rejectDirectRes.data.diamondBalance, 120, 'Rejecting Direct Send Money must NOT add fake refund to Diamond wallet');
    assert.strictEqual(rejectDirectRes.data.balance, 250);
    assert.ok(!String(rejectDirectRes.data.notification?.message || '').includes('রিফান্ড'), 'Direct Send Money rejection message must NOT falsely claim wallet refund');

    // -------------------------------------------------------------------------
    // TEST 6: Duplicate TrxID & Admin Receiver Number Blocked
    // -------------------------------------------------------------------------
    const dupTrxRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: playerToken,
      body: {
        packageId: 'pkg_25',
        playerUid: '555666777',
        paymentMethod: 'bkash',
        senderNumber: '01755000444',
        trxId: 'TOUR250TRX', // Already used in TEST 1
      },
    });
    assert.strictEqual(dupTrxRes.status, 409, 'Duplicate TrxID across Tournament/Diamond must be rejected with HTTP 409');

    const adminSenderRes = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: playerToken,
      body: {
        transaction: {
          id: `TXN-BAD-${Date.now()}`,
          type: 'deposit',
          walletModule: 'diamond',
          method: 'Upay',
          amount: 100,
          senderNumber: '01820002224', // Admin topupUpayNumber!
          trxId: 'ADMSEND001',
          userId: playerId,
        },
      },
    });
    assert.strictEqual(adminSenderRes.status, 400, 'Sending from Admin topupUpayNumber must be rejected');

    // -------------------------------------------------------------------------
    // TEST 7: Admin PUT /api/admin/users/:id adjusts Tournament & Diamond balances independently
    // -------------------------------------------------------------------------
    const adjRes = await reqJson(baseUrl, `/api/admin/users/${playerId}`, {
      method: 'PUT',
      token: ownerToken,
      body: { balance: 300, diamondBalance: 175 },
    });
    assert.strictEqual(adjRes.status, 200);
    assert.strictEqual(adjRes.data.balance, 300);
    assert.strictEqual(adjRes.data.diamondBalance, 175);

    const afterAdjSync = await reqJson(baseUrl, '/api/sync-all', { token: playerToken });
    assert.strictEqual(afterAdjSync.data.user.balance, 300);
    assert.strictEqual(afterAdjSync.data.user.diamondBalance, 175);

    // -------------------------------------------------------------------------
    // TEST 8: 4-MFS Payment Settings Strictly Isolated (Upay included)
    // -------------------------------------------------------------------------
    const setRes = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: ownerToken,
      body: {
        settings: {
          tournamentUpayNumber: '01777771111',
          upayNumber: '01777771111',
        },
      },
    });
    assert.strictEqual(setRes.status, 200);
    assert.strictEqual(setRes.data.settings.tournamentUpayNumber, '01777771111');
    assert.strictEqual(setRes.data.settings.topupUpayNumber, '01820002224', 'Updating Tournament Upay must NOT affect Diamond topupUpayNumber');

    const setTopupUpayRes = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: ownerToken,
      body: {
        settings: {
          topupUpayNumber: '01999998888',
        },
      },
    });
    assert.strictEqual(setTopupUpayRes.status, 200);
    assert.strictEqual(setTopupUpayRes.data.settings.topupUpayNumber, '01999998888');
    assert.strictEqual(setTopupUpayRes.data.settings.tournamentUpayNumber, '01777771111', 'Updating Diamond Upay must NOT affect tournamentUpayNumber');

    console.log('✅ ALL DUAL-WALLET & 2-WORKSPACE (T/D) ISOLATION TESTS PASSED (8/8)');
  } finally {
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
