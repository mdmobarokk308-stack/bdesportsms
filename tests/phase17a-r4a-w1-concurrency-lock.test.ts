/**
 * BD ESPORTS MS — Phase 17A-R4A-W1
 * Isolated Real-Route Concurrency & Cluster-Lock Lease-Loss Safety Suite
 *
 * Uses startServer(0), NODE_ENV=test, os.tmpdir(), and SafePersistenceQueue
 * with zero mutations to data/dev/db.dev.json*, data/db.json*, or src/data/*.ts.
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
  activeClusterLocks,
  PEER_TARGETS,
} from '../server';
import { SafePersistenceQueue } from '../src/server/dbPersistence';

function sha256(filePath: string): string {
  if (!fs.existsSync(filePath)) return 'MISSING';
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function reqJson(
  baseUrl: string,
  route: string,
  opts: { method?: string; token?: string; body?: any } = {}
) {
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

async function runConcurrencyAndLockTests() {
  console.log('====================================================================');
  console.log(' BD ESPORTS MS — PHASE 17A-R4A-W1 CONCURRENCY & LOCK SAFETY SUITE');
  console.log('====================================================================\n');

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

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-esports-w1-conc-'));
  const tmpPrimary = path.join(tmpDir, 'db.json');
  const tmpBackup = path.join(tmpDir, 'db.backup.json');

  const initialMemory = JSON.parse(JSON.stringify(getDBMemory()));

  let primaryWriteCount = 0;
  let onWriteBackupHook: (() => void) | null = null;

  const controlledQueue = new SafePersistenceQueue(tmpPrimary, tmpBackup, () => getDBMemory(), {
    writePrimary: (target, content) => {
      primaryWriteCount++;
      fs.writeFileSync(target, content, 'utf-8');
    },
    writeBackup: (target, content) => {
      fs.writeFileSync(target, content, 'utf-8');
      if (onWriteBackupHook) {
        onWriteBackupHook();
      }
    },
  });

  const makeBaseDb = (): any => ({
    users: [],
    sessions: [],
    adminSessions: [],
    matches: [],
    deletedMatchIds: [],
    notice: { enabled: false, title: '', message: '' },
    transactions: [],
    notifications: [],
    vouchers: [],
    processedSyncEventIds: [],
    topupCategories: [],
    topupProducts: [],
    topupPackages: [
      {
        id: 'unipin_80uc',
        categoryId: 'unipin_voucher',
        categoryTitle: 'UniPin Voucher [BD]',
        productId: 'p7',
        productTitle: 'UNIPIN VOUCHER',
        name: '80 UC UniPin Voucher',
        diamondAmount: 0,
        price: 165,
        buyRate: 150,
        isOutOfStock: false,
        fulfillmentType: 'VOUCHER_CODE',
        isConfigured: true,
        isActive: true,
        voucherDenomination: '80 UC',
        type: 'Voucher',
      },
      {
        id: 'unipin_80uc_2x',
        categoryId: 'unipin_voucher',
        categoryTitle: 'UniPin Voucher [BD]',
        productId: 'p7',
        productTitle: 'UNIPIN VOUCHER',
        name: '2x 80 UC UniPin Voucher',
        diamondAmount: 0,
        price: 330,
        buyRate: 300,
        isOutOfStock: false,
        fulfillmentType: 'VOUCHER_CODE',
        isConfigured: true,
        isActive: true,
        voucherDenomination: '80 UC',
        type: 'Voucher',
      },
    ],
    archivedTopupPackageIds: [],
    banners: [],
    settings: { adminPin: '7788' },
  });

  const seedDb = (mutateFn: (db: any) => void) => {
    const prevAdminSessions = Array.isArray(getDBMemory()?.adminSessions)
      ? JSON.parse(JSON.stringify(getDBMemory().adminSessions))
      : [];
    const db = makeBaseDb();
    db.adminSessions = prevAdminSessions;
    mutateFn(db);
    setDBMemory(db);
    fs.writeFileSync(tmpPrimary, JSON.stringify(db, null, 2));
    fs.writeFileSync(tmpBackup, JSON.stringify(db, null, 2));
    delete activeClusterLocks['voucher-redemption'];
  };

  seedDb(() => {});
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
    assert.strictEqual(pinRes.status, 200, 'Admin PIN login must succeed');
    const adminToken = pinRes.data.token as string;
    assert(adminToken, 'Expected admin token');

    // Scenario 1: Two simultaneous Promise.all requests to /api/bot/auto-topup for the SAME order
    {
      seedDb((db) => {
        db.transactions.push({
          id: 'tx_s1_1',
          orderId: 'ORD-S1-SAME',
          userId: 'u_s1',
          type: 'topup_purchase',
          categoryId: 'unipin_voucher',
          fulfillmentType: 'VOUCHER_CODE',
          packageId: 'unipin_80uc',
          packageName: '80 UC UniPin Voucher',
          amount: 165,
          status: 'pending',
          targetUid: 'u_s1',
          date: new Date().toISOString(),
        });
        db.vouchers.push(
          {
            id: 'v_s1_1',
            code: 'UPBD-S1-FIRST',
            pin: '1111',
            packageCategory: 'UniPin Voucher (80 UC)',
            isUsed: false,
            addedDate: '2026-11-28T10:00:00.000Z',
          },
          {
            id: 'v_s1_2',
            code: 'UPBD-S1-SECOND',
            pin: '2222',
            packageCategory: 'UniPin Voucher (80 UC)',
            isUsed: false,
            addedDate: '2026-11-28T10:01:00.000Z',
          }
        );
      });

      const [r1, r2] = await Promise.all([
        reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: 'ORD-S1-SAME', playerUid: 'u_s1' },
        }),
        reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: 'ORD-S1-SAME', playerUid: 'u_s1' },
        }),
      ]);

      assert.strictEqual(r1.status, 200);
      assert.strictEqual(r2.status, 200);
      assert.strictEqual(r1.data.success, true);
      assert.strictEqual(r2.data.success, true);
      assert.strictEqual(r1.data.deliveredCode, r2.data.deliveredCode, 'Both callers must see the same deliveredCode');
      assert.strictEqual(
        [r1.data.idempotent, r2.data.idempotent].filter(Boolean).length,
        1,
        'Exactly one concurrent caller must receive idempotent=true'
      );

      const usedVouchers = getDBMemory().vouchers.filter((v: any) => v.isUsed);
      assert.strictEqual(usedVouchers.length, 1, 'Only 1 voucher may be claimed for the same order');
      assert.strictEqual(usedVouchers[0].id, 'v_s1_1');
      assert.strictEqual(getDBMemory().vouchers.find((v: any) => v.id === 'v_s1_2').isUsed, false);
      ok('Scenario 1: Concurrent /api/bot/auto-topup for same order claims exactly 1 voucher (idempotent)');
    }

    // Scenario 2: Two different pending orders competing via Promise.all for 1 matching voucher
    {
      seedDb((db) => {
        db.transactions.push(
          {
            id: 'tx_s2_a',
            orderId: 'ORD-S2-A',
            userId: 'u_s2',
            type: 'topup_purchase',
            categoryId: 'unipin_voucher',
            fulfillmentType: 'VOUCHER_CODE',
            packageId: 'unipin_80uc',
            packageName: '80 UC UniPin Voucher',
            amount: 165,
            status: 'pending',
            targetUid: 'u_s2',
            date: new Date().toISOString(),
          },
          {
            id: 'tx_s2_b',
            orderId: 'ORD-S2-B',
            userId: 'u_s2',
            type: 'topup_purchase',
            categoryId: 'unipin_voucher',
            fulfillmentType: 'VOUCHER_CODE',
            packageId: 'unipin_80uc',
            packageName: '80 UC UniPin Voucher',
            amount: 165,
            status: 'pending',
            targetUid: 'u_s2',
            date: new Date().toISOString(),
          }
        );
        db.vouchers.push({
          id: 'v_s2_only',
          code: 'UPBD-S2-SINGLE',
          pin: '3333',
          packageCategory: 'UniPin Voucher (80 UC)',
          isUsed: false,
          addedDate: '2026-11-28T10:00:00.000Z',
        });
      });

      const results = await Promise.all([
        reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: 'ORD-S2-A', playerUid: 'u_s2' },
        }),
        reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: 'ORD-S2-B', playerUid: 'u_s2' },
        }),
      ]);

      const winners = results.filter((r) => r.status === 200 && r.data?.success === true);
      const losers = results.filter((r) => r.status === 400 && r.data?.success === false);
      assert.strictEqual(winners.length, 1, 'Exactly one order must win the single voucher');
      assert.strictEqual(losers.length, 1, 'The competing order must fail with 400 out of stock');

      const db = getDBMemory();
      const vOnly = db.vouchers.find((v: any) => v.id === 'v_s2_only');
      assert.strictEqual(vOnly.isUsed, true);
      const winnerOrderId = winners[0].data.transaction.orderId;
      const loserOrderId = winnerOrderId === 'ORD-S2-A' ? 'ORD-S2-B' : 'ORD-S2-A';
      assert.strictEqual(vOnly.usedForOrderId, winnerOrderId);
      assert.strictEqual(db.transactions.find((t: any) => t.orderId === loserOrderId).status, 'pending');
      assert.strictEqual(db.transactions.find((t: any) => t.orderId === loserOrderId).deliveredCode, undefined);
      ok('Scenario 2: Two orders racing for 1 voucher produce exactly 1 winner (200) and 1 clean failure (400)');
    }

    // Scenario 3: 2x multi-voucher order with partial stock shortage (only 1 matching voucher)
    {
      seedDb((db) => {
        db.transactions.push({
          id: 'tx_s3_2x',
          orderId: 'ORD-S3-2X-SHORT',
          userId: 'u_s3',
          type: 'topup_purchase',
          categoryId: 'unipin_voucher',
          fulfillmentType: 'VOUCHER_CODE',
          packageId: 'unipin_80uc_2x',
          packageName: '2x 80 UC UniPin Voucher',
          amount: 330,
          status: 'pending',
          targetUid: 'u_s3',
          date: new Date().toISOString(),
        });
        db.vouchers.push({
          id: 'v_s3_partial_1',
          code: 'UPBD-S3-ONLY-1',
          pin: '4444',
          packageCategory: 'UniPin Voucher (80 UC)',
          isUsed: false,
          addedDate: '2026-11-28T10:00:00.000Z',
        });
      });

      const res = await reqJson(baseUrl, '/api/bot/auto-topup', {
        method: 'POST',
        token: adminToken,
        body: { orderId: 'ORD-S3-2X-SHORT', playerUid: 'u_s3' },
      });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.data.success, false);
      const db = getDBMemory();
      assert.strictEqual(db.vouchers.find((v: any) => v.id === 'v_s3_partial_1').isUsed, false, 'Partial stock must NOT be consumed');
      assert.strictEqual(db.transactions.find((t: any) => t.orderId === 'ORD-S3-2X-SHORT').status, 'pending');
      ok('Scenario 3: 2x order with only 1 matching voucher fails closed (400) with zero partial claim');
    }

    // Scenario 4: 2x multi-voucher order with sufficient stock (2 matching + 1 extra)
    {
      seedDb((db) => {
        db.transactions.push({
          id: 'tx_s4_2x',
          orderId: 'ORD-S4-2X-OK',
          userId: 'u_s4',
          type: 'topup_purchase',
          categoryId: 'unipin_voucher',
          fulfillmentType: 'VOUCHER_CODE',
          packageId: 'unipin_80uc_2x',
          packageName: '2x 80 UC UniPin Voucher',
          amount: 330,
          status: 'pending',
          targetUid: 'u_s4',
          date: new Date().toISOString(),
        });
        db.vouchers.push(
          {
            id: 'v_s4_1',
            code: 'UPBD-S4-ONE',
            pin: '5151',
            packageCategory: 'UniPin Voucher (80 UC)',
            isUsed: false,
            addedDate: '2026-11-28T10:00:00.000Z',
          },
          {
            id: 'v_s4_2',
            code: 'UPBD-S4-TWO',
            pin: '5252',
            packageCategory: 'UniPin Voucher (80 UC)',
            isUsed: false,
            addedDate: '2026-11-28T10:01:00.000Z',
          },
          {
            id: 'v_s4_extra',
            code: 'UPBD-S4-EXTRA',
            pin: '5353',
            packageCategory: 'UniPin Voucher (80 UC)',
            isUsed: false,
            addedDate: '2026-11-28T10:02:00.000Z',
          }
        );
      });

      const res = await reqJson(baseUrl, '/api/bot/auto-topup', {
        method: 'POST',
        token: adminToken,
        body: { orderId: 'ORD-S4-2X-OK', playerUid: 'u_s4' },
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.claimedVoucherIds.length, 2);
      assert.strictEqual(
        res.data.deliveredCode,
        'UPBD-S4-ONE\nPIN : 5151\nUPBD-S4-TWO\nPIN : 5252'
      );
      const db = getDBMemory();
      assert.strictEqual(db.vouchers.find((v: any) => v.id === 'v_s4_1').isUsed, true);
      assert.strictEqual(db.vouchers.find((v: any) => v.id === 'v_s4_2').isUsed, true);
      assert.strictEqual(db.vouchers.find((v: any) => v.id === 'v_s4_extra').isUsed, false);
      ok('Scenario 4: 2x order with sufficient stock claims exact 2 vouchers and leaves extra untouched');
    }

    // Scenario 5: Concurrent /api/topup/order (wallet) racing /api/bot/auto-topup for 1 matching voucher
    {
      seedDb(() => {});
      // Register a real test user session and fund diamond balance
      const regRes = await reqJson(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          username: 'w1_race_player',
          email: 'w1_race@test.local',
          phone: '01755556666',
          password: 'StrongPassword123!',
        },
      });
      assert(regRes.status === 200 || regRes.status === 201, `Register failed: ${regRes.status}`);
      const userToken = regRes.data.token as string;
      const userId = regRes.data.user.id as string;

      const db = getDBMemory();
      db.transactions.push(
        {
          id: 'tx_s5_dep',
          userId,
          type: 'deposit',
          walletModule: 'diamond',
          amount: 500,
          status: 'approved',
          date: new Date().toISOString(),
        },
        {
          id: 'tx_s5_bot_pending',
          orderId: 'ORD-S5-BOT',
          userId: 'u_other',
          type: 'topup_purchase',
          categoryId: 'unipin_voucher',
          fulfillmentType: 'VOUCHER_CODE',
          packageId: 'unipin_80uc',
          packageName: '80 UC UniPin Voucher',
          amount: 165,
          status: 'pending',
          targetUid: 'u_other',
          date: new Date().toISOString(),
        }
      );
      const usr = db.users.find((u: any) => u.id === userId);
      if (usr) usr.diamondBalance = 500;
      db.vouchers.push({
        id: 'v_s5_shared_1',
        code: 'UPBD-S5-SHARED',
        pin: '6666',
        packageCategory: 'UniPin Voucher (80 UC)',
        isUsed: false,
        addedDate: '2026-11-28T10:00:00.000Z',
      });
      fs.writeFileSync(tmpPrimary, JSON.stringify(db, null, 2));
      fs.writeFileSync(tmpBackup, JSON.stringify(db, null, 2));

      const [walletOrderRes, botOrderRes] = await Promise.all([
        reqJson(baseUrl, '/api/topup/order', {
          method: 'POST',
          token: userToken,
          body: {
            packageId: 'unipin_80uc',
            paymentMethod: 'wallet',
            idempotencyKey: 'idem-s5-wallet-1',
          },
        }),
        reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: 'ORD-S5-BOT', playerUid: 'u_other' },
        }),
      ]);

      const outcomes = [walletOrderRes, botOrderRes];
      const succeeded = outcomes.filter((r) => r.status === 200 && r.data?.success === true);
      const failed = outcomes.filter((r) => r.status === 400 && r.data?.success === false);
      assert.strictEqual(succeeded.length, 1, `Expected 1 winner between wallet order & bot auto-topup, got wallet=${walletOrderRes.status}, bot=${botOrderRes.status}`);
      assert.strictEqual(failed.length, 1, 'Expected losing route to fail closed with 400');

      const postDb = getDBMemory();
      const vShared = postDb.vouchers.find((v: any) => v.id === 'v_s5_shared_1');
      assert.strictEqual(vShared.isUsed, true);

      const currentUser = postDb.users.find((u: any) => u.id === userId);
      if (walletOrderRes.status === 200) {
        assert.strictEqual(currentUser.diamondBalance, 500 - 165);
        assert.strictEqual(postDb.transactions.find((t: any) => t.orderId === 'ORD-S5-BOT').status, 'pending');
      } else {
        assert.strictEqual(currentUser.diamondBalance, 500, 'Wallet user must NOT be debited when losing voucher race');
        assert.strictEqual(postDb.transactions.find((t: any) => t.idempotencyKey === 'idem-s5-wallet-1'), undefined);
      }
      ok('Scenario 5: Concurrent /api/topup/order and /api/bot/auto-topup serialize cleanly with zero double-allocation');
    }

    // Scenario 6A & 6B: Simulated lock lease loss after initial persistence (+ peer replication failure) prevents stale rollback overwrite
    {
      // 6A: Peer replication failure AFTER cluster lock lease loss/steal must NOT call saveDBAsync() or overwrite disk
      seedDb((db) => {
        db.transactions.push({
          id: 'tx_s6a',
          orderId: 'ORD-S6A-LOCKLOSS',
          userId: 'u_s6',
          type: 'topup_purchase',
          categoryId: 'unipin_voucher',
          fulfillmentType: 'VOUCHER_CODE',
          packageId: 'unipin_80uc',
          packageName: '80 UC UniPin Voucher',
          amount: 165,
          status: 'pending',
          targetUid: 'u_s6',
          date: new Date().toISOString(),
        });
        db.vouchers.push({
          id: 'v_s6a_1',
          code: 'UPBD-S6A-CODE',
          pin: '7777',
          packageCategory: 'UniPin Voucher (80 UC)',
          isUsed: false,
          addedDate: '2026-11-28T10:00:00.000Z',
        });
      });

      const newerSentinelTx = {
        id: 'tx_newer_other_node',
        orderId: 'ORD-NEWER-NODE-2',
        userId: 'u_other_node',
        type: 'topup_purchase',
        status: 'approved',
        date: new Date().toISOString(),
      };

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
            // Simulate lease loss / another node winning lock AFTER initialSaveSucceeded + writing newer data to shared storage
            activeClusterLocks['voucher-redemption'] = {
              holderId: 'other-cluster-node-winner',
              acquiredAt: Date.now(),
              expiresAt: Date.now() + 5000,
            };
            const onDisk = JSON.parse(fs.readFileSync(tmpPrimary, 'utf-8'));
            onDisk.transactions.push(newerSentinelTx);
            fs.writeFileSync(tmpPrimary, JSON.stringify(onDisk, null, 2));

            res.statusCode = 500;
            return res.end(JSON.stringify({ success: false, error: 'Simulated peer failure after lease steal' }));
          }
          res.end(JSON.stringify({ success: true }));
        });
      });

      await new Promise<void>((resolve) => mockPeer.listen(0, '127.0.0.1', () => resolve()));
      const peerPort = (mockPeer.address() as AddressInfo).port;
      const prevPeerToken = process.env.PEER_SYNC_TOKEN;
      process.env.PEER_SYNC_TOKEN = 'test-peer-w1-secret';
      PEER_TARGETS.length = 0;
      PEER_TARGETS.push(`http://127.0.0.1:${peerPort}`);

      try {
        primaryWriteCount = 0;
        const res6a = await reqJson(baseUrl, '/api/bot/auto-topup', {
          method: 'POST',
          token: adminToken,
          body: { orderId: 'ORD-S6A-LOCKLOSS', playerUid: 'u_s6' },
        });

        assert.strictEqual(res6a.status, 503, `Expected 503 fail-closed on lease loss + peer failure, got ${res6a.status}`);
        assert.strictEqual(res6a.data.success, false);
        assert.strictEqual(primaryWriteCount, 1, 'saveDBAsync() must ONLY have run once (initial save); rollback must NEVER write stale snapshot to disk');

        const diskAfter6a = JSON.parse(fs.readFileSync(tmpPrimary, 'utf-8'));
        assert(
          diskAfter6a.transactions.some((t: any) => t.id === 'tx_newer_other_node'),
          'Newer data committed to storage after lease loss must NEVER be overwritten by stale rollback'
        );
        assert.strictEqual(
          diskAfter6a.vouchers.find((v: any) => v.id === 'v_s6a_1').isUsed,
          true,
          'Initial persisted voucher state must not be reverted on disk without valid lock'
        );
      } finally {
        PEER_TARGETS.length = 0;
        if (prevPeerToken === undefined) delete process.env.PEER_SYNC_TOKEN;
        else process.env.PEER_SYNC_TOKEN = prevPeerToken;
        await new Promise<void>((resolve) => mockPeer.close(() => resolve()));
      }

      // 6B: LOCK_LEASE_LOST right after initial saveDBAsync() succeeds (checkLeaseOrThrow #4) must also refuse stale disk rollback
      seedDb((db) => {
        db.transactions.push({
          id: 'tx_s6b',
          orderId: 'ORD-S6B-LEASELOST',
          userId: 'u_s6',
          type: 'topup_purchase',
          categoryId: 'unipin_voucher',
          fulfillmentType: 'VOUCHER_CODE',
          packageId: 'unipin_80uc',
          packageName: '80 UC UniPin Voucher',
          amount: 165,
          status: 'pending',
          targetUid: 'u_s6',
          date: new Date().toISOString(),
        });
        db.vouchers.push({
          id: 'v_s6b_1',
          code: 'UPBD-S6B-CODE',
          pin: '8888',
          packageCategory: 'UniPin Voucher (80 UC)',
          isUsed: false,
          addedDate: '2026-11-28T10:00:00.000Z',
        });
      });

      primaryWriteCount = 0;
      onWriteBackupHook = () => {
        // Expire local cluster lock right as initial save finishes so checkLeaseOrThrow() #4 throws LOCK_LEASE_LOST
        onWriteBackupHook = null;
        if (activeClusterLocks['voucher-redemption']) {
          activeClusterLocks['voucher-redemption'].expiresAt = Date.now() - 50;
        }
      };

      const res6b = await reqJson(baseUrl, '/api/bot/auto-topup', {
        method: 'POST',
        token: adminToken,
        body: { orderId: 'ORD-S6B-LEASELOST', playerUid: 'u_s6' },
      });
      onWriteBackupHook = null;

      assert.strictEqual(res6b.status, 503, `Expected 503 on LOCK_LEASE_LOST after initial save, got ${res6b.status}`);
      assert.strictEqual(res6b.data.success, false);
      assert.strictEqual(primaryWriteCount, 1, 'LOCK_LEASE_LOST after initial save must NEVER invoke saveDBAsync() for stale rollback');
      const diskAfter6b = JSON.parse(fs.readFileSync(tmpPrimary, 'utf-8'));
      assert.strictEqual(diskAfter6b.transactions.find((t: any) => t.orderId === 'ORD-S6B-LEASELOST').status, 'approved');
      assert.strictEqual(diskAfter6b.vouchers.find((v: any) => v.id === 'v_s6b_1').isUsed, true);

      ok('Scenario 6: Lock lease loss after initial persistence (+ peer failure) fails closed 503 without stale disk rollback overwrite');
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

    console.log(`\nALL ${passed} W1 CONCURRENCY & CLUSTER-LOCK TEST GROUPS PASSED!`);
  } finally {
    onWriteBackupHook = null;
    PEER_TARGETS.length = 0;
    delete activeClusterLocks['voucher-redemption'];
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setPersistenceQueueForTest(originalQueue);
    setDBMemory(initialMemory);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runConcurrencyAndLockTests().catch((err) => {
  console.error('❌ W1 CONCURRENCY & LOCK TEST FAILED:', err);
  process.exit(1);
});
