/**
 * BD ESPORTS MS — Phase 3.5A.4B.17A-R4A
 * Auto-Delivery & Voucher Stock Safety Regression Suite (Cases A-I)
 *
 * Runs strictly against an isolated temporary DB + SafePersistenceQueue.
 * Zero mutations to data/dev/db.dev.json*, data/db.json*, or src/data/*.ts.
 */

process.env.NODE_ENV = 'test';

import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';

import {
  startServer,
  getDBMemory,
  setDBMemory,
  setPersistenceQueueForTest,
  persistenceQueue as originalQueue,
  PEER_TARGETS,
} from '../server';
import { SafePersistenceQueue } from '../src/server/dbPersistence';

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

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

async function runAutoDeliverySafetyTests() {
  console.log('===============================================================');
  console.log(' BD ESPORTS MS — PHASE 17A-R4A AUTO-DELIVERY SAFETY TEST SUITE');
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

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-esports-r4a-'));
  const tmpPrimary = path.join(tmpDir, 'db.json');
  const tmpBackup = path.join(tmpDir, 'db.backup.json');

  const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));

  let failDiskWrite = false;
  const controlledQueue = new SafePersistenceQueue(tmpPrimary, tmpBackup, () => getDBMemory(), {
    writePrimary: (target, content) => {
      if (failDiskWrite) {
        throw new Error('SIMULATED_R4A_DISK_WRITE_FAILURE');
      }
      fs.writeFileSync(target, content, 'utf-8');
    },
  });

  const makeSandboxDb = (): any => ({
    users: [
      {
        id: 'u_r4a_1',
        username: 'r4a_player',
        email: 'r4a@test.local',
        phone: '01711112222',
        passwordHash: 'x',
        balance: 0,
        diamondBalance: 1000,
        freeFireUid: '1234567890',
        isBanned: false,
      },
    ],
    matches: [],
    deletedMatchIds: [],
    notice: { enabled: false, title: '', message: '' },
    transactions: [
      {
        id: 'tx_pending_80uc',
        orderId: 'ORD-VCH-80-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'unipin_voucher',
        fulfillmentType: 'VOUCHER_CODE',
        packageId: 'unipin_80uc',
        packageName: '80 UC UniPin Voucher',
        amount: 165,
        status: 'pending',
        targetUid: 'u_r4a_1',
        date: new Date().toISOString(),
        description: '80 UC UniPin Voucher',
      },
      {
        id: 'tx_already_completed_legacy',
        orderId: 'ORD-VCH-COMP-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'unipin_voucher',
        fulfillmentType: 'VOUCHER_CODE',
        packageId: 'unipin_80uc',
        packageName: '80 UC UniPin Voucher',
        amount: 165,
        status: 'Completed',
        deliveredCode: 'OLD-LEGACY-CODE\nPIN : 9999',
        targetUid: 'u_r4a_1',
        date: new Date().toISOString(),
        description: 'Legacy completed voucher order',
      },
      {
        id: 'tx_approved_no_code',
        orderId: 'ORD-VCH-NOCODE-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'unipin_voucher',
        fulfillmentType: 'VOUCHER_CODE',
        packageId: 'unipin_80uc',
        packageName: '80 UC UniPin Voucher',
        amount: 165,
        status: 'approved',
        targetUid: 'u_r4a_1',
        date: new Date().toISOString(),
        description: 'Manually approved order without code',
      },
      {
        id: 'tx_rejected_vch',
        orderId: 'ORD-VCH-REJ-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'unipin_voucher',
        fulfillmentType: 'VOUCHER_CODE',
        packageId: 'unipin_80uc',
        packageName: '80 UC UniPin Voucher',
        amount: 165,
        status: 'rejected',
        targetUid: 'u_r4a_1',
        date: new Date().toISOString(),
        description: 'Rejected voucher order',
      },
      {
        id: 'tx_cancelled_vch',
        orderId: 'ORD-VCH-CAN-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'unipin_voucher',
        fulfillmentType: 'VOUCHER_CODE',
        packageId: 'unipin_80uc',
        packageName: '80 UC UniPin Voucher',
        amount: 165,
        status: 'cancelled',
        targetUid: 'u_r4a_1',
        date: new Date().toISOString(),
        description: 'Cancelled voucher order',
      },
      {
        id: 'tx_override_attempt',
        orderId: 'ORD-VCH-OVR-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'unipin_voucher',
        fulfillmentType: 'VOUCHER_CODE',
        packageId: 'unipin_80uc',
        packageName: '80 UC UniPin Voucher',
        amount: 165,
        status: 'pending',
        targetUid: 'u_r4a_1',
        date: new Date().toISOString(),
        description: 'Client override check',
      },
      {
        id: 'tx_out_of_stock_160uc',
        orderId: 'ORD-VCH-160-OOS',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'unipin_voucher',
        fulfillmentType: 'VOUCHER_CODE',
        packageId: 'unipin_160uc',
        packageName: '160 UC UniPin Voucher',
        amount: 330,
        status: 'pending',
        targetUid: 'u_r4a_1',
        date: new Date().toISOString(),
        description: '160 UC UniPin Voucher',
      },
      {
        id: 'tx_direct_uid',
        orderId: 'ORD-UID-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'idcode_bd',
        fulfillmentType: 'DIRECT_UID_TOPUP',
        packageId: 'bd_115',
        packageName: '115 Diamond',
        amount: 85,
        status: 'pending',
        targetUid: '1234567890',
        date: new Date().toISOString(),
        description: 'Direct UID order',
      },
      {
        id: 'tx_ingame_airdrop',
        orderId: 'ORD-IG-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'ff_ingame_airdrop',
        fulfillmentType: 'INGAME_ACCOUNT',
        packageId: 'ingame_099',
        packageName: '$0.99 Airdrop',
        amount: 110,
        status: 'pending',
        targetUid: 'player@gmail.com',
        date: new Date().toISOString(),
        description: 'In-Game airdrop order',
      },
      {
        id: 'tx_sync_pin_order',
        orderId: 'ORD-SYNC-PIN-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'unipin_voucher',
        fulfillmentType: 'VOUCHER_CODE',
        packageId: 'unipin_80uc',
        packageName: '80 UC UniPin Voucher',
        amount: 165,
        status: 'pending',
        targetUid: 'u_r4a_1',
        date: new Date().toISOString(),
        description: 'Peer sync Code+PIN test',
      },
      {
        id: 'tx_rollback_test',
        orderId: 'ORD-VCH-RB-1',
        userId: 'u_r4a_1',
        type: 'topup_purchase',
        categoryId: 'unipin_voucher',
        fulfillmentType: 'VOUCHER_CODE',
        packageId: 'unipin_80uc',
        packageName: '80 UC UniPin Voucher',
        amount: 165,
        status: 'pending',
        targetUid: 'u_r4a_1',
        date: new Date().toISOString(),
        description: 'Disk rollback order',
      },
    ],
    notifications: [],
    vouchers: [
      {
        id: 'v_80uc_1',
        code: 'UPBD-80UC-ALPHA-001',
        pin: '1111-2222-3333',
        packageCategory: 'UniPin Voucher (80 UC)',
        isUsed: false,
        addedDate: '2026-11-25T10:00:00.000Z',
      },
      {
        id: 'v_80uc_2',
        code: 'UPBD-80UC-BETA-002',
        pin: '4444-5555-6666',
        packageCategory: 'UniPin Voucher (80 UC)',
        isUsed: false,
        addedDate: '2026-11-25T10:01:00.000Z',
      },
      {
        id: 'v_25uc_only',
        code: 'UPBD-25UC-KEEP-001',
        pin: '7777-8888-9999',
        packageCategory: 'UniPin Voucher (25 UC)',
        isUsed: false,
        addedDate: '2026-11-25T10:02:00.000Z',
      },
      {
        id: 'v_weekly_keep',
        code: 'WKLY-KEEP-001',
        packageCategory: 'Weekly',
        isUsed: false,
        addedDate: '2026-11-25T10:03:00.000Z',
      },
    ],
    processedSyncEventIds: [],
    topupCategories: [],
    topupProducts: [],
    topupPackages: [],
    archivedTopupPackageIds: [],
    banners: [],
    settings: { adminPin: '7788' },
  });

  const seeded = makeSandboxDb();
  setDBMemory(seeded);
  fs.writeFileSync(tmpPrimary, JSON.stringify(seeded, null, 2));
  fs.writeFileSync(tmpBackup, JSON.stringify(seeded, null, 2));
  setPersistenceQueueForTest(controlledQueue);

  const server = await startServer(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  let passed = 0;
  const ok = (label: string) => {
    passed++;
    console.log(`✅ [PASS] ${label}`);
  };

  try {
    const pinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(pinRes.status, 200, 'Admin PIN verification must succeed');
    const adminToken = pinRes.data.token as string;
    assert(adminToken, 'Expected adminToken');

    // CASE A: Pending VOUCHER_CODE order succeeds once & claims 1 exact matching voucher
    {
      const res = await reqJson(baseUrl, '/api/bot/auto-topup', {
        method: 'POST',
        token: adminToken,
        body: {
          orderId: 'ORD-VCH-80-1',
          playerUid: 'u_r4a_1',
          packageCategory: '80 UC UniPin Voucher',
        },
      });
      assert.strictEqual(res.status, 200, `Case A expected 200, got ${res.status}: ${JSON.stringify(res.data)}`);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.status, 'approved', 'Canonical status must be approved');
      assert.strictEqual(res.data.deliveredCode, 'UPBD-80UC-ALPHA-001\nPIN : 1111-2222-3333');
      assert.strictEqual(res.data.transaction.status, 'approved');
      assert.strictEqual(res.data.transaction.isAutoDelivered, true);

      const db = getDBMemory();
      const v1 = db.vouchers.find((v: any) => v.id === 'v_80uc_1');
      const v2 = db.vouchers.find((v: any) => v.id === 'v_80uc_2');
      const v25 = db.vouchers.find((v: any) => v.id === 'v_25uc_only');
      const vWk = db.vouchers.find((v: any) => v.id === 'v_weekly_keep');
      assert.strictEqual(v1.isUsed, true);
      assert.strictEqual(v1.usedForOrderId, 'ORD-VCH-80-1');
      assert.strictEqual(v2.isUsed, false, 'Second 80 UC voucher must remain unused');
      assert.strictEqual(v25.isUsed, false, '25 UC voucher must remain untouched');
      assert.strictEqual(vWk.isUsed, false, 'Weekly voucher must remain untouched');
      ok('Case A: Pending VOUCHER_CODE order claims exactly 1 matching voucher and sets canonical status=approved');
    }

    // CASE B: Idempotent retry on approved AND legacy Completed orders claims ZERO extra vouchers
    {
      const unusedBefore = getDBMemory().vouchers.filter((v: any) => !v.isUsed).length;

      const retryApproved = await reqJson(baseUrl, '/api/bot/auto-topup', {
        method: 'POST',
        token: adminToken,
        body: { orderId: 'ORD-VCH-80-1', playerUid: 'u_r4a_1' },
      });
      assert.strictEqual(retryApproved.status, 200);
      assert.strictEqual(retryApproved.data.success, true);
      assert.strictEqual(retryApproved.data.idempotent, true);
      assert.strictEqual(retryApproved.data.deliveredCode, 'UPBD-80UC-ALPHA-001\nPIN : 1111-2222-3333');

      const retryCompleted = await reqJson(baseUrl, '/api/bot/auto-topup', {
        method: 'POST',
        token: adminToken,
        body: { orderId: 'ORD-VCH-COMP-1', playerUid: 'u_r4a_1' },
      });
      assert.strictEqual(retryCompleted.status, 200);
      assert.strictEqual(retryCompleted.data.success, true);
      assert.strictEqual(retryCompleted.data.idempotent, true);
      assert.strictEqual(retryCompleted.data.deliveredCode, 'OLD-LEGACY-CODE\nPIN : 9999');

      const unusedAfter = getDBMemory().vouchers.filter((v: any) => !v.isUsed).length;
      assert.strictEqual(unusedAfter, unusedBefore, 'Retries must NEVER claim another voucher');
      ok('Case B: Retry on approved / Completed orders is idempotent and claims zero additional vouchers');
    }

    // CASE C: Approved without deliveredCode, rejected, and cancelled orders fail closed with 409
    {
      const unusedBefore = getDBMemory().vouchers.filter((v: any) => !v.isUsed).length;

      for (const blockedOrderId of ['ORD-VCH-NOCODE-1', 'ORD-VCH-REJ-1', 'ORD-VCH-CAN-1']) {
        const res = await reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: blockedOrderId, playerUid: 'u_r4a_1' },
        });
        assert.strictEqual(res.status, 409, `${blockedOrderId} must be rejected with 409, got ${res.status}`);
        assert.strictEqual(res.data.success, false);
      }

      const unusedAfter = getDBMemory().vouchers.filter((v: any) => !v.isUsed).length;
      assert.strictEqual(unusedAfter, unusedBefore, 'Blocked 409 orders must not mutate voucher stock');
      ok('Case C: Approved-without-code, rejected, and cancelled orders fail closed (409) without claiming stock');
    }

    // CASE D: Client-supplied voucherCode override in /api/bot/auto-topup body is IGNORED
    {
      const res = await reqJson(baseUrl, '/api/bot/auto-topup', {
        method: 'POST',
        token: adminToken,
        body: {
          orderId: 'ORD-VCH-OVR-1',
          playerUid: 'u_r4a_1',
          voucherCode: 'FORGED-CLIENT-CODE-9999',
        },
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(
        res.data.deliveredCode,
        'UPBD-80UC-BETA-002\nPIN : 4444-5555-6666',
        'Server must ignore client voucherCode override and claim authoritative vault item'
      );
      assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_80uc_2').isUsed, true);
      ok('Case D: Client-supplied voucherCode override is ignored; server claims vault authoritatively');
    }

    // CASE E: Out-of-stock / mismatched denomination returns 400 and leaves order pending + stock intact
    {
      const unusedBefore = getDBMemory().vouchers.filter((v: any) => !v.isUsed).length;
      const res = await reqJson(baseUrl, '/api/bot/auto-topup', {
        method: 'POST',
        token: adminToken,
        body: { orderId: 'ORD-VCH-160-OOS', playerUid: 'u_r4a_1' },
      });
      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.data.success, false);
      const tx = getDBMemory().transactions.find((t: any) => t.orderId === 'ORD-VCH-160-OOS');
      assert.strictEqual(tx.status, 'pending');
      assert.strictEqual(tx.deliveredCode, undefined);
      assert.strictEqual(getDBMemory().vouchers.filter((v: any) => !v.isUsed).length, unusedBefore);
      ok('Case E: Out-of-stock / mismatched voucher denomination returns 400 with zero mutation');
    }

    // CASE F: Non-voucher orders (DIRECT_UID_TOPUP & INGAME_ACCOUNT) blocked with HTTP 400
    {
      const unusedBefore = getDBMemory().vouchers.filter((v: any) => !v.isUsed).length;
      for (const nonVchId of ['ORD-UID-1', 'ORD-IG-1']) {
        const res = await reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: nonVchId, playerUid: '1234567890' },
        });
        assert.strictEqual(res.status, 400, `${nonVchId} must be rejected with 400`);
        assert.strictEqual(res.data.success, false);
      }
      assert.strictEqual(getDBMemory().vouchers.filter((v: any) => !v.isUsed).length, unusedBefore);
      ok('Case F: DIRECT_UID_TOPUP and INGAME_ACCOUNT orders are blocked (400) from voucher auto-delivery');
    }

    // CASE G: Frontend executeAutoBotTopup failure & validation + AdminPanel static checks
    {
      const prevWindow = (globalThis as any).window;
      const prevLocalStorage = (globalThis as any).localStorage;
      const prevFetch = globalThis.fetch;

      const memStorage = createMemoryStorage();
      const listeners = new Map<string, Set<Function>>();
      (globalThis as any).localStorage = memStorage;
      (globalThis as any).window = {
        location: { protocol: 'http:', hostname: 'localhost', port: '3000', origin: 'http://localhost:3000', pathname: '/', search: '' },
        addEventListener: (ev: string, fn: Function) => {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev)!.add(fn);
        },
        removeEventListener: (ev: string, fn: Function) => listeners.get(ev)?.delete(fn),
        dispatchEvent: () => true,
      };

      try {
        const apiMod = await import('../src/api');
        apiMod.clearAdminToken();

        let fetchCalls = 0;
        (globalThis as any).fetch = async () => {
          fetchCalls++;
          return { ok: true, status: 200, json: async () => ({ success: true, deliveredCode: 'SHOULD_NOT_RUN' }) };
        };

        // G1: Missing admin token -> explicit failure without fetch
        const noTok = await apiMod.executeAutoBotTopup({ orderId: 'O1', playerUid: 'U1' });
        assert.strictEqual(noTok.success, false);
        assert(noTok.error && noTok.error.length > 0);
        assert.strictEqual(fetchCalls, 0);

        apiMod.setAdminToken('adm_r4a_test_token_12345678901234567890');

        // G2: Non-2xx 400/409 -> returns structured failure with server message and stops retrying peers
        fetchCalls = 0;
        (globalThis as any).fetch = async () => {
          fetchCalls++;
          return {
            ok: false,
            status: 409,
            json: async () => ({ success: false, error: 'Order already delivered' }),
          };
        };
        const err409 = await apiMod.executeAutoBotTopup({ orderId: 'O1', playerUid: 'U1' });
        assert.strictEqual(err409.success, false);
        assert.strictEqual(err409.status, 409);
        assert.strictEqual(err409.error, 'Order already delivered');
        assert.strictEqual(fetchCalls, 1, '4xx must fail closed immediately without looping fallback endpoints');

        // G3: 200 OK with malformed JSON -> fails closed (never truthy)
        (globalThis as any).fetch = async () => ({
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON');
          },
        });
        const badJson = await apiMod.executeAutoBotTopup({ orderId: 'O1', playerUid: 'U1' });
        assert.strictEqual(badJson.success, false);

        // G4: 200 OK with success:true but missing deliveredCode -> fails closed
        (globalThis as any).fetch = async () => ({
          ok: true,
          status: 200,
          json: async () => ({ success: true, message: 'ok' }),
        });
        const missingCode = await apiMod.executeAutoBotTopup({ orderId: 'O1', playerUid: 'U1' });
        assert.strictEqual(missingCode.success, false);

        // G5: Network error -> fails closed
        (globalThis as any).fetch = async () => {
          throw new Error('ECONNREFUSED');
        };
        const netErr = await apiMod.executeAutoBotTopup({ orderId: 'O1', playerUid: 'U1' });
        assert.strictEqual(netErr.success, false);
        assert(netErr.error && netErr.error.includes('ECONNREFUSED'));

        // G6: Valid 200 response -> returns success + deliveredCode + vouchers
        (globalThis as any).fetch = async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            message: 'Delivered',
            deliveredCode: 'CODE-1\nPIN : PIN-1',
            transaction: { id: 'tx1', status: 'approved' },
            vouchers: [{ id: 'v1', code: 'CODE-1', pin: 'PIN-1', isUsed: true }],
          }),
        });
        const okRes = await apiMod.executeAutoBotTopup({ orderId: 'O1', playerUid: 'U1' });
        assert.strictEqual(okRes.success, true);
        assert.strictEqual(okRes.deliveredCode, 'CODE-1\nPIN : PIN-1');
        assert.strictEqual(Array.isArray(okRes.vouchers), true);

        // G7: Static invariants in AdminPanel.tsx
        const adminPanelSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AdminPanel.tsx'), 'utf-8');
        const handlerSlice = adminPanelSrc.slice(
          adminPanelSrc.indexOf('const handleInstantAutoDeliver'),
          adminPanelSrc.indexOf('const handleCopyUid')
        );
        assert.strictEqual(
          handlerSlice.includes('autoFulfillOrderFromVault'),
          false,
          'handleInstantAutoDeliver must not pre-claim voucher stock on client'
        );
        assert.strictEqual(
          handlerSlice.includes('onApproveTransaction'),
          false,
          'handleInstantAutoDeliver must not fall back to client manual approval on bot failure'
        );
        assert.strictEqual(
          handlerSlice.includes('saveVouchersToStorage'),
          false,
          'handleInstantAutoDeliver must not bulk overwrite server voucher vault from client'
        );
        assert.strictEqual(
          adminPanelSrc.includes("orderFulfillment === 'VOUCHER_CODE' && !isFulfilledOrTerminal"),
          true,
          'Auto-Deliver button must be hidden when order is approved/completed/rejected/cancelled/delivered'
        );
      } finally {
        globalThis.fetch = prevFetch;
        (globalThis as any).window = prevWindow;
        (globalThis as any).localStorage = prevLocalStorage;
      }
      ok('Case G: Frontend executeAutoBotTopup failure paths & AdminPanel server-authoritative gating verified');
    }

    // CASE H & CASE I: Peer sync Code+PIN matching + persistence/peer-sync rollback
    {
      // Add an unused Code+PIN voucher for peer sync & rollback tests via real API
      const addSyncV = await reqJson(baseUrl, '/api/vouchers', {
        method: 'POST',
        token: adminToken,
        body: {
          voucher: {
            id: 'v_80uc_sync_pin',
            code: 'UPBD-80UC-SYNC-003',
            pin: '9090-8080-7070',
            packageCategory: 'UniPin Voucher (80 UC)',
            isUsed: false,
            addedDate: '2026-11-25T10:05:00.000Z',
          },
        },
      });
      assert.strictEqual(addSyncV.status, 200);

      // Test /api/internal/redemption-result-sync directly with Code+PIN voucher & idempotent retry
      const syncPayload1 = {
        eventId: 'evt-r4a-pin-1',
        version: '1.0',
        orderId: 'ORD-SYNC-PIN-1',
        voucherId: 'v_80uc_sync_pin',
        voucherIds: ['v_80uc_sync_pin'],
        playerUid: 'u_r4a_1',
        deliveredCode: 'UPBD-80UC-SYNC-003\nPIN : 9090-8080-7070',
        status: 'approved',
        timestamp: new Date().toISOString(),
      };
      const syncOk = await reqJson(baseUrl, '/api/internal/redemption-result-sync', {
        method: 'POST',
        token: adminToken,
        body: syncPayload1,
      });
      assert.strictEqual(syncOk.status, 200);
      assert.strictEqual(syncOk.data.success, true);

      const syncedTx = getDBMemory().transactions.find((t: any) => t.orderId === 'ORD-SYNC-PIN-1');
      const syncedV = getDBMemory().vouchers.find((v: any) => v.id === 'v_80uc_sync_pin');
      assert.strictEqual(syncedTx.status, 'approved');
      assert.strictEqual(syncedV.isUsed, true);

      // Replay with DIFFERENT eventId on already-used Code+PIN voucher for SAME order -> must succeed 200 (not false 409!)
      const syncReplay = await reqJson(baseUrl, '/api/internal/redemption-result-sync', {
        method: 'POST',
        token: adminToken,
        body: { ...syncPayload1, eventId: 'evt-r4a-pin-2-retry' },
      });
      assert.strictEqual(syncReplay.status, 200, 'Retry of Code+PIN sync for same order must be idempotent 200');

      // Conflict: trying to sync same voucher for a DIFFERENT pending order must return 409
      const syncConflict = await reqJson(baseUrl, '/api/internal/redemption-result-sync', {
        method: 'POST',
        token: adminToken,
        body: {
          ...syncPayload1,
          eventId: 'evt-r4a-pin-conflict',
          orderId: 'ORD-VCH-RB-1',
        },
      });
      assert.strictEqual(syncConflict.status, 409);

      // Add a fresh unused voucher for rollback & peer sync capture tests via real API
      const addRbV = await reqJson(baseUrl, '/api/vouchers', {
        method: 'POST',
        token: adminToken,
        body: {
          voucher: {
            id: 'v_80uc_rb_1',
            code: 'UPBD-80UC-RB-004',
            pin: '1212-3434-5656',
            packageCategory: 'UniPin Voucher (80 UC)',
            isUsed: false,
            addedDate: '2026-11-25T10:06:00.000Z',
          },
        },
      });
      assert.strictEqual(addRbV.status, 200);

      // Case I1: Disk persistence failure -> 500 & full RAM rollback
      failDiskWrite = true;
      const diskFailRes = await reqJson(baseUrl, '/api/bot/auto-topup', {
        method: 'POST',
        token: adminToken,
        body: { orderId: 'ORD-VCH-RB-1', playerUid: 'u_r4a_1' },
      });
      failDiskWrite = false;
      assert.strictEqual(diskFailRes.status, 500);
      assert.strictEqual(diskFailRes.data.success, false);
      assert.strictEqual(getDBMemory().transactions.find((t: any) => t.orderId === 'ORD-VCH-RB-1').status, 'pending');
      assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_80uc_rb_1').isUsed, false);

      // Case H2 + I2: Peer sync captures exact DB voucherId (NOT formatted PIN string) & rolls back when peer rejects
      let capturedSyncBody: any = null;
      let peerShouldFail = true;
      const mockPeer = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => (raw += c));
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          if (req.url === '/api/internal/cluster-lock') {
            const p = JSON.parse(raw || '{}');
            return res.end(JSON.stringify({ acquired: true, holderId: p.holderId }));
          }
          if (req.url === '/api/internal/cluster-unlock') {
            return res.end(JSON.stringify({ success: true }));
          }
          if (req.url === '/api/internal/cluster-lock-renew') {
            const p = JSON.parse(raw || '{}');
            return res.end(JSON.stringify({ renewed: true, holderId: p.holderId, expiresAt: Date.now() + 5000 }));
          }
          if (req.url === '/api/internal/redemption-result-sync') {
            capturedSyncBody = JSON.parse(raw || '{}');
            if (peerShouldFail) {
              res.statusCode = 500;
              return res.end(JSON.stringify({ success: false, error: 'Simulated peer failure' }));
            }
            return res.end(JSON.stringify({ success: true }));
          }
          res.end(JSON.stringify({ success: true }));
        });
      });
      await new Promise<void>((resolve) => mockPeer.listen(0, '127.0.0.1', () => resolve()));
      const peerPort = (mockPeer.address() as AddressInfo).port;
      const prevPeerToken = process.env.PEER_SYNC_TOKEN;
      process.env.PEER_SYNC_TOKEN = 'test-peer-r4a-secret';
      PEER_TARGETS.length = 0;
      PEER_TARGETS.push(`http://127.0.0.1:${peerPort}`);

      try {
        // Peer failure -> 500 & rollback on RAM + disk
        const peerFailRes = await reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: 'ORD-VCH-RB-1', playerUid: 'u_r4a_1' },
        });
        assert.strictEqual(peerFailRes.status, 500);
        assert.strictEqual(peerFailRes.data.success, false);
        assert(capturedSyncBody, 'Peer sync payload must have been sent');
        assert.strictEqual(capturedSyncBody.voucherId, 'v_80uc_rb_1', 'syncEvent.voucherId must be DB voucher ID, not formatted PIN');
        assert.deepStrictEqual(capturedSyncBody.voucherIds, ['v_80uc_rb_1']);
        assert.strictEqual(capturedSyncBody.status, 'approved');
        assert.strictEqual(getDBMemory().transactions.find((t: any) => t.orderId === 'ORD-VCH-RB-1').status, 'pending');
        assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_80uc_rb_1').isUsed, false);

        // Peer success -> 200 & committed
        peerShouldFail = false;
        const peerOkRes = await reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: 'ORD-VCH-RB-1', playerUid: 'u_r4a_1' },
        });
        assert.strictEqual(peerOkRes.status, 200);
        assert.strictEqual(peerOkRes.data.success, true);
        assert.strictEqual(getDBMemory().transactions.find((t: any) => t.orderId === 'ORD-VCH-RB-1').status, 'approved');
        assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_80uc_rb_1').isUsed, true);
      } finally {
        PEER_TARGETS.length = 0;
        if (prevPeerToken === undefined) delete process.env.PEER_SYNC_TOKEN;
        else process.env.PEER_SYNC_TOKEN = prevPeerToken;
        await new Promise<void>((resolve) => mockPeer.close(() => resolve()));
      }

      ok('Cases H & I: Peer sync DB voucherId, Code+PIN idempotency, and disk/peer rollback verified');
    }

    // Verify zero mutation to watched files & DBs
    for (const filePath of watchedFiles) {
      assert.strictEqual(
        sha256(filePath),
        preHashes[filePath],
        `Protected file must remain untouched: ${path.relative(process.cwd(), filePath)}`
      );
    }
    ok('Zero mutation verified for src/data/*.ts and dev/prod DB files');

    console.log(`\nALL ${passed} AUTO-DELIVERY SAFETY TEST GROUPS PASSED!`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setPersistenceQueueForTest(originalQueue);
    setDBMemory(initialMemory);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runAutoDeliverySafetyTests().catch((err) => {
  console.error('❌ AUTO-DELIVERY SAFETY TEST FAILED:', err);
  process.exit(1);
});
