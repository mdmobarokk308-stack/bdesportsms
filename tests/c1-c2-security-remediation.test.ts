/**
 * BD ESPORTS MS — PHASE 1: C1 & C2 SECURITY REMEDIATION REGRESSION SUITE
 *
 * Strictly isolated against temporary files in os.tmpdir().
 * Never modifies production/dev DB files or src/data/*.ts.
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
  setPushDispatchListenerForTest,
} from '../server';
import { SafePersistenceQueue } from '../src/server/dbPersistence';

function sha256(filePath: string): string {
  if (!fs.existsSync(filePath)) return 'MISSING';
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function reqJson(
  baseUrl: string,
  route: string,
  opts: { method?: string; token?: string; headers?: Record<string, string>; body?: any } = {}
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(opts.headers || {}),
  };
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, rawText: text };
}

function openSseClient(
  urlStr: string,
  headers: Record<string, string> = {}
): Promise<{ events: string[]; close: () => void }> {
  return new Promise((resolve, reject) => {
    const events: string[] = [];
    const req = http.get(urlStr, { headers }, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE failed with status ${res.statusCode}`));
        return;
      }
      res.setEncoding('utf8');
      let resolved = false;
      res.on('data', (chunk: string) => {
        events.push(chunk);
        if (!resolved && chunk.includes('event: connected')) {
          resolved = true;
          resolve({
            events,
            close: () => {
              try {
                res.destroy();
                req.destroy();
              } catch {}
            },
          });
        }
      });
    });
    req.on('error', reject);
  });
}

async function runTests() {
  console.log('===================================================================');
  console.log(' BD ESPORTS MS — C1 ROOM & C2 IN-GAME CREDENTIAL REMEDIATION SUITE');
  console.log('===================================================================\n');

  const watchedFiles = [
    path.resolve(process.cwd(), 'data/dev/db.dev.json'),
    path.resolve(process.cwd(), 'data/dev/db.dev.backup.json'),
    path.resolve(process.cwd(), 'data/db.json'),
    path.resolve(process.cwd(), 'data/db.backup.json'),
  ];
  const preHashes = Object.fromEntries(watchedFiles.map((f) => [f, sha256(f)]));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-esports-c1-c2-'));
  const tmpPrimary = path.join(tmpDir, 'db.json');
  const tmpBackup = path.join(tmpDir, 'db.backup.json');
  const originalDb = JSON.parse(JSON.stringify(getDBMemory()));
  const prevAllowPush = process.env.ALLOW_TEST_PUSH_DISPATCH;
  process.env.ALLOW_TEST_PUSH_DISPATCH = 'true';

  const sandboxDb: any = {
    users: [],
    sessions: [],
    adminSessions: [],
    matches: [
      {
        id: 'match-c1-joined',
        title: 'C1 Alpha Room Match',
        category: 'br_match',
        categoryLabel: 'BR Match',
        entryType: 'Solo',
        scheduleTime: new Date(Date.now() + 3600_000).toISOString(),
        winPrize: 500,
        entryFee: 50,
        perKill: 10,
        map: 'Bermuda',
        version: 'MOBILE',
        totalSlots: 48,
        joinedPlayers: [],
        status: 'upcoming',
        roomId: 'SECRET-ROOM-101',
        roomPass: 'SECRET-PASS-999',
        createdAt: Date.now(),
      },
      {
        id: 'match-c1-other',
        title: 'C1 Beta Unjoined Match',
        category: 'lone_wolf',
        categoryLabel: 'Lone Wolf',
        entryType: 'Solo',
        scheduleTime: new Date(Date.now() + 7200_000).toISOString(),
        winPrize: 200,
        entryFee: 20,
        perKill: 0,
        map: 'Bermuda',
        version: 'MOBILE',
        totalSlots: 2,
        joinedPlayers: [],
        status: 'upcoming',
        roomId: 'SECRET-ROOM-202',
        roomPass: 'SECRET-PASS-888',
        createdAt: Date.now(),
      },
    ],
    deletedMatchIds: [],
    transactions: [],
    notifications: [
      {
        id: 'NOTIF-ROOM-match-c1-joined-SECRET-ROOM-101',
        matchId: 'match-c1-joined',
        category: 'room',
        linkTab: 'my_matches',
        title: '🔑 রুম আইডি ও পাসওয়ার্ড দেওয়া হয়েছে! (C1 Alpha Room Match)',
        message: 'Room ID: SECRET-ROOM-101 | Pass: SECRET-PASS-999',
        timestamp: 'just now',
        read: false,
      },
    ],
    deletedNotificationIds: [],
    vouchers: [],
    topupCategories: [],
    topupProducts: [],
    topupPackages: [],
    archivedTopupPackageIds: [],
    banners: [],
    pushSubscriptions: [
      {
        endpoint: 'https://push.test/anon-guest',
        audience: 'user',
        keys: { p256dh: 'x', auth: 'y' },
      },
    ],
    fcmTokens: [],
    settings: {
      adminPin: '7788',
      moderatorPin: '1234',
      bkashNumber: '01612456053',
      nagadNumber: '01612456053',
    },
  };

  setDBMemory(sandboxDb);
  fs.writeFileSync(tmpPrimary, JSON.stringify(sandboxDb, null, 2));
  fs.writeFileSync(tmpBackup, JSON.stringify(sandboxDb, null, 2));
  const sandboxQueue = new SafePersistenceQueue(tmpPrimary, tmpBackup, () => getDBMemory());
  setPersistenceQueueForTest(sandboxQueue);

  const dispatchedPushes: any[] = [];
  setPushDispatchListenerForTest((payload) => {
    dispatchedPushes.push(payload);
  });

  const server = await startServer(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  let passed = 0;
  const ok = (name: string) => {
    passed++;
    console.log(`✅ [PASS] ${name}`);
  };

  try {
    // Seed Owner, Moderator, Alice, Bob
    const ownerRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(ownerRes.status, 200);
    const ownerToken = ownerRes.data.token as string;

    const modRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '1234' },
    });
    assert.strictEqual(modRes.status, 200);
    assert.strictEqual(modRes.data.role, 'moderator');
    const modToken = modRes.data.token as string;

    const aliceReg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'alice_sec',
        email: 'alice_sec@test.local',
        phone: '01711112222',
        password: 'StrongPassword123!',
      },
    });
    assert(aliceReg.status === 200 || aliceReg.status === 201);
    const aliceToken = aliceReg.data.token as string;
    const aliceId = aliceReg.data.user.id as string;

    const bobReg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'bob_sec',
        email: 'bob_sec@test.local',
        phone: '01733334444',
        password: 'StrongPassword123!',
      },
    });
    assert(bobReg.status === 200 || bobReg.status === 201);
    const bobToken = bobReg.data.token as string;
    const bobId = bobReg.data.user.id as string;

    // Give Alice balance (tournament + diamond) and Bob tournament balance
    getDBMemory().transactions.push(
      {
        id: 'txn_seed_alice_tour',
        userId: aliceId,
        type: 'deposit',
        walletModule: 'tournament',
        amount: 1000,
        status: 'approved',
        date: new Date().toISOString(),
      },
      {
        id: 'txn_seed_alice_dia',
        userId: aliceId,
        type: 'deposit',
        walletModule: 'diamond',
        amount: 2000,
        status: 'approved',
        date: new Date().toISOString(),
      },
      {
        id: 'txn_seed_bob_tour',
        userId: bobId,
        type: 'deposit',
        walletModule: 'tournament',
        amount: 500,
        status: 'approved',
        date: new Date().toISOString(),
      }
    );

    // =========================================================================
    // C1 TESTS — ROOM ID & ROOM PASSWORD ACCESS CONTROL
    // =========================================================================

    // C1-1: Unauthenticated visitor sees NO roomId / roomPass / NOTIF-ROOM-*
    for (const ep of ['/api/matches', '/api/sync-all', '/api/notifications']) {
      const r = await reqJson(baseUrl, ep);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.rawText.includes('SECRET-ROOM-'), false, `Unauthenticated ${ep} leaked roomId`);
      assert.strictEqual(r.rawText.includes('SECRET-PASS-'), false, `Unauthenticated ${ep} leaked roomPass`);
    }
    ok('C1.1 Unauthenticated visitor cannot read roomId/roomPass or room notifications');

    // C1-2: Guest user cannot read roomId/roomPass, and RoomDetailsModal has no guest bypass
    const guestSync = await reqJson(baseUrl, '/api/sync-all', {
      headers: { 'x-user-token': 'guest_invalid' },
    });
    assert.strictEqual(guestSync.status, 200);
    assert.strictEqual(guestSync.rawText.includes('SECRET-ROOM-'), false);
    assert.strictEqual(guestSync.rawText.includes('SECRET-PASS-'), false);
    const roomModalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/RoomDetailsModal.tsx'), 'utf8');
    assert.strictEqual(roomModalSrc.includes('isJoined || user.isGuest'), false, 'RoomDetailsModal must not bypass for user.isGuest');
    assert.strictEqual(roomModalSrc.includes('!user.isGuest'), true, 'RoomDetailsModal must explicitly block guests');
    ok('C1.2 Guest visitor blocked on API and RoomDetailsModal guest bypass removed');

    // C1-3: Non-member authenticated user (Bob) sees NO roomId / roomPass / room notif
    for (const ep of ['/api/matches', '/api/sync-all', '/api/notifications']) {
      const r = await reqJson(baseUrl, ep, { token: bobToken });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.rawText.includes('SECRET-ROOM-'), false, `Non-member ${ep} leaked roomId`);
      assert.strictEqual(r.rawText.includes('SECRET-PASS-'), false, `Non-member ${ep} leaked roomPass`);
    }
    ok('C1.3 Non-member authenticated user cannot read roomId/roomPass or room notifications');

    // C1-4: Alice joins match-c1-joined -> sees roomId/roomPass ONLY for match-c1-joined
    const joinRes = await reqJson(baseUrl, '/api/matches/match-c1-joined/join', {
      method: 'POST',
      token: aliceToken,
      body: { slot: 1, inGameName: 'AliceFF', inGameUid: '111222333' },
    });
    assert.strictEqual(joinRes.status, 200);
    assert.strictEqual(joinRes.data.match.roomId, 'SECRET-ROOM-101');
    assert.strictEqual(joinRes.data.match.roomPass, 'SECRET-PASS-999');

    const aliceMatches = await reqJson(baseUrl, '/api/matches', { token: aliceToken });
    const aliceJoinedM = aliceMatches.data.find((m: any) => m.id === 'match-c1-joined');
    const aliceUnjoinedM = aliceMatches.data.find((m: any) => m.id === 'match-c1-other');
    assert.strictEqual(aliceJoinedM.roomId, 'SECRET-ROOM-101');
    assert.strictEqual(aliceJoinedM.roomPass, 'SECRET-PASS-999');
    assert.strictEqual(aliceUnjoinedM.roomId, undefined);
    assert.strictEqual(aliceUnjoinedM.roomPass, undefined);

    const aliceSync = await reqJson(baseUrl, '/api/sync-all', { token: aliceToken });
    const aliceSyncJoined = aliceSync.data.matches.find((m: any) => m.id === 'match-c1-joined');
    const aliceSyncOther = aliceSync.data.matches.find((m: any) => m.id === 'match-c1-other');
    assert.strictEqual(aliceSyncJoined.roomId, 'SECRET-ROOM-101');
    assert.strictEqual(aliceSyncOther.roomId, undefined);
    assert(aliceSync.data.notifications.some((n: any) => n.id.includes('NOTIF-ROOM-match-c1-joined')));
    ok('C1.4 Joined participant receives credentials only for their joined match');

    // C1-5: PUT /api/matches/:id room reveal push dispatches ONLY to joined userId, NEVER global
    dispatchedPushes.length = 0;
    const putRoomRes = await reqJson(baseUrl, '/api/matches/match-c1-joined', {
      method: 'PUT',
      token: ownerToken,
      body: { roomId: 'UPDATED-ROOM-777', roomPass: 'UPDATED-PASS-777' },
    });
    assert.strictEqual(putRoomRes.status, 200);
    const roomPushes = dispatchedPushes.filter((p) => p.category === 'room' || String(p.id || '').startsWith('NOTIF-ROOM-'));
    assert.strictEqual(roomPushes.length, 1, `Expected push ONLY for 1 joined player, got ${roomPushes.length}`);
    assert.strictEqual(roomPushes[0].userId, aliceId, 'Room reveal push must strictly target joined userId');
    assert.strictEqual(roomPushes.some((p) => !p.userId || p.userId === bobId), false);

    // Updating unjoined match with 0 joined players must emit ZERO room pushes
    dispatchedPushes.length = 0;
    const putEmptyRoom = await reqJson(baseUrl, '/api/matches/match-c1-other', {
      method: 'PUT',
      token: ownerToken,
      body: { roomId: 'EMPTY-ROOM-303', roomPass: 'EMPTY-PASS-303' },
    });
    assert.strictEqual(putEmptyRoom.status, 200);
    assert.strictEqual(
      dispatchedPushes.filter((p) => p.category === 'room' || String(p.id || '').startsWith('NOTIF-ROOM-')).length,
      0,
      'Room update on match with 0 joined players must not push credentials globally'
    );
    ok('C1.5 Room reveal push strictly scoped to joined participants');

    // C1-6: Alice leaves match -> roomId/roomPass & room notification immediately revoked
    const leaveRes = await reqJson(baseUrl, '/api/matches/match-c1-joined/leave', {
      method: 'POST',
      token: aliceToken,
    });
    assert.strictEqual(leaveRes.status, 200);
    assert.strictEqual(leaveRes.data.match.roomId, undefined, 'Leave response must strip roomId');
    assert.strictEqual(leaveRes.data.match.roomPass, undefined, 'Leave response must strip roomPass');

    for (const ep of ['/api/matches', '/api/sync-all', '/api/notifications']) {
      const r = await reqJson(baseUrl, ep, { token: aliceToken });
      assert.strictEqual(r.rawText.includes('UPDATED-ROOM-777'), false, `Post-leave ${ep} leaked roomId`);
      assert.strictEqual(r.rawText.includes('UPDATED-PASS-777'), false, `Post-leave ${ep} leaked roomPass`);
    }
    ok('C1.6 Leaving match immediately revokes room credentials and notifications');

    // C1-7: Authorized Owner & Moderator can access rooms; forged token rejected
    for (const admTok of [ownerToken, modToken]) {
      const mRes = await reqJson(baseUrl, '/api/matches', { token: admTok });
      assert.strictEqual(mRes.status, 200);
      assert(mRes.data.some((m: any) => m.roomId === 'UPDATED-ROOM-777'));
    }
    const forgedMatches = await reqJson(baseUrl, '/api/matches', { token: 'adm_forged_token_xyz' });
    assert.strictEqual(forgedMatches.rawText.includes('UPDATED-ROOM-777'), false);
    ok('C1.7 Authorized Owner/Moderator access preserved; forged token stripped');

    // =========================================================================
    // C2 TESTS — IN-GAME ACCOUNT SECRETS PROTECTION
    // =========================================================================

    const TEST_PASS = 'SYNTHETIC_IG_PASS_987';
    const TEST_BACKUP = 'SYNTH-BK-1122-3344';
    const TEST_ACC = 'alice_fb_test@example.com';

    // Open SSE listeners for Owner, Moderator, Alice, Bob BEFORE order creation
    const ownerSse = await openSseClient(`${baseUrl}/api/events/transactions?adminToken=${encodeURIComponent(ownerToken)}`);
    const modSse = await openSseClient(`${baseUrl}/api/events/transactions?adminToken=${encodeURIComponent(modToken)}`);
    const aliceSse = await openSseClient(`${baseUrl}/api/events/transactions?userToken=${encodeURIComponent(aliceToken)}`);
    const bobSse = await openSseClient(`${baseUrl}/api/events/transactions?userToken=${encodeURIComponent(bobToken)}`);

    try {
      // C2-1: Alice creates INGAME_ACCOUNT wallet order -> response omits password/backupCodes/inGameDetails
      const orderRes = await reqJson(baseUrl, '/api/topup/order', {
        method: 'POST',
        token: aliceToken,
        body: {
          packageId: 'drop_099',
          accountType: 'Facebook',
          accountNumber: TEST_ACC,
          accountPassword: TEST_PASS,
          backupCodes: TEST_BACKUP,
          paymentMethod: 'wallet',
          idempotencyKey: 'c2_idemp_wallet_1',
        },
      });
      assert.strictEqual(orderRes.status, 200, `Expected 200, got ${orderRes.status}: ${orderRes.rawText}`);
      assert.strictEqual(orderRes.rawText.includes(TEST_PASS), false, 'Order response leaked accountPassword');
      assert.strictEqual(orderRes.rawText.includes(TEST_BACKUP), false, 'Order response leaked backupCodes');
      assert.strictEqual(orderRes.data.transaction.inGameDetails, undefined, 'Order response leaked inGameDetails');
      assert.strictEqual(orderRes.data.transaction.inGameDetailsMeta?.hasCredentials, true);
      const createdTxnId = orderRes.data.transaction.id as string;

      // C2-2: Idempotency retry omits inGameDetails / secrets
      const retryRes = await reqJson(baseUrl, '/api/topup/order', {
        method: 'POST',
        token: aliceToken,
        body: {
          packageId: 'drop_099',
          accountType: 'Facebook',
          accountNumber: TEST_ACC,
          accountPassword: TEST_PASS,
          backupCodes: TEST_BACKUP,
          paymentMethod: 'wallet',
          idempotencyKey: 'c2_idemp_wallet_1',
        },
      });
      assert.strictEqual(retryRes.status, 200);
      assert.strictEqual(retryRes.data.isDuplicateRetry, true);
      assert.strictEqual(retryRes.data.transaction.inGameDetails, undefined, 'Retry response leaked inGameDetails');
      assert.strictEqual(retryRes.rawText.includes(TEST_BACKUP), false);
      ok('C2.1-C2.2 INGAME_ACCOUNT order & idempotency retry strip credentials from response');

      // C2-3: Guest Send Money INGAME_ACCOUNT order + guest sync token projection
      const guestOrderRes = await reqJson(baseUrl, '/api/topup/order', {
        method: 'POST',
        body: {
          packageId: 'drop_099',
          accountType: 'Gmail',
          accountNumber: 'guest_gm@example.com',
          accountPassword: 'GUEST_SECRET_PASS',
          backupCodes: 'GUEST-BK-9988',
          paymentMethod: 'bkash',
          senderNumber: '01755556666',
          trxId: 'C2BKASH998877',
          idempotencyKey: 'c2_idemp_guest_1',
        },
      });
      assert.strictEqual(guestOrderRes.status, 200, `Guest order failed: ${guestOrderRes.rawText}`);
      assert.strictEqual(guestOrderRes.rawText.includes('GUEST_SECRET_PASS'), false);
      assert.strictEqual(guestOrderRes.rawText.includes('GUEST-BK-9988'), false);
      assert.strictEqual(guestOrderRes.data.transaction.inGameDetails, undefined);
      const guestAccessToken = guestOrderRes.data.guestAccessToken as string;
      const guestOrderId = guestOrderRes.data.orderId as string;
      assert(guestAccessToken, 'Guest order must issue guestAccessToken');

      const guestOrderSync = await reqJson(baseUrl, '/api/sync-all', {
        headers: {
          'x-guest-order-tokens': JSON.stringify({ [guestOrderId]: guestAccessToken }),
        },
      });
      assert.strictEqual(guestOrderSync.status, 200);
      assert.strictEqual(guestOrderSync.data.transactions.length, 1);
      assert.strictEqual(guestOrderSync.rawText.includes('GUEST-BK-9988'), false);
      assert.strictEqual(guestOrderSync.rawText.includes('GUEST_SECRET_PASS'), false);
      assert.strictEqual(guestOrderSync.data.transactions[0].inGameDetails, undefined);
      ok('C2.3 Guest INGAME_ACCOUNT order & tracked sync never expose credentials');

      // C2-4: /api/sync-all for Alice (owner of order), Bob (unrelated), Moderator (unauthorized)
      const aliceSyncC2 = await reqJson(baseUrl, '/api/sync-all', { token: aliceToken });
      assert.strictEqual(aliceSyncC2.rawText.includes(TEST_PASS), false);
      assert.strictEqual(aliceSyncC2.rawText.includes(TEST_BACKUP), false);
      assert.strictEqual(
        aliceSyncC2.data.transactions.every((t: any) => t.inGameDetails === undefined && t.backupCodes === undefined && t.accountPassword === undefined),
        true
      );

      const bobSyncC2 = await reqJson(baseUrl, '/api/sync-all', { token: bobToken });
      assert.strictEqual(bobSyncC2.rawText.includes(TEST_BACKUP), false);
      assert.strictEqual(bobSyncC2.rawText.includes(TEST_ACC), false);
      assert.strictEqual(bobSyncC2.data.transactions.some((t: any) => t.id === createdTxnId), false);

      const modSyncC2 = await reqJson(baseUrl, '/api/sync-all', { token: modToken });
      assert.strictEqual(modSyncC2.status, 200);
      assert.deepStrictEqual(modSyncC2.data.transactions, [], 'Moderator sync-all must receive zero transactions');
      assert.strictEqual(modSyncC2.rawText.includes(TEST_BACKUP), false);
      ok('C2.4 sync-all isolates and redacts in-game secrets for Alice, Bob, and Moderator');

      // C2-5: SSE streams never leak secrets to Alice, Bob, or Moderator (while Owner receives order for fulfillment)
      await new Promise((r) => setTimeout(r, 100));
      const aliceSseText = aliceSse.events.join('');
      const bobSseText = bobSse.events.join('');
      const modSseText = modSse.events.join('');
      const ownerSseText = ownerSse.events.join('');
      assert.strictEqual(aliceSseText.includes(TEST_BACKUP), false, 'Alice SSE leaked backupCodes');
      assert.strictEqual(aliceSseText.includes(TEST_PASS), false, 'Alice SSE leaked password');
      assert.strictEqual(bobSseText.includes(TEST_BACKUP), false, 'Bob SSE leaked backupCodes');
      assert.strictEqual(modSseText.includes(TEST_BACKUP), false, 'Moderator SSE leaked backupCodes');
      assert.strictEqual(modSseText.includes(createdTxnId), false, 'Moderator SSE received private transaction');
      assert.strictEqual(ownerSseText.includes(createdTxnId), true, 'Owner SSE must receive order event');
      ok('C2.5 SSE stream enforces strict credential stripping and Owner-only routing');

      // C2-6: POST /api/transactions by Bob must NOT leak all users' transactions or inGameDetails
      const bobDeposit = await reqJson(baseUrl, '/api/transactions', {
        method: 'POST',
        token: bobToken,
        body: {
          transaction: {
            id: `TXN-BOB-${Date.now()}`,
            type: 'deposit',
            walletModule: 'tournament',
            amount: 150,
            method: 'bKash',
            senderNumber: '01733334444',
            trxId: 'BOBTRX776655',
            accountPassword: 'INJECTED_PASSWORD',
            backupCodes: 'INJECTED_BACKUP',
            inGameDetails: { accountNumber: 'x', backupCodes: 'y' },
          },
        },
      });
      assert.strictEqual(bobDeposit.status, 200, `Bob deposit failed: ${bobDeposit.rawText}`);
      assert.strictEqual(bobDeposit.data.transactions, undefined, 'User POST /api/transactions must NEVER return full transactions array');
      assert.strictEqual(bobDeposit.rawText.includes(TEST_BACKUP), false, 'User POST /api/transactions leaked other user backupCodes');
      assert.strictEqual(bobDeposit.rawText.includes('INJECTED_PASSWORD'), false);
      assert.strictEqual(bobDeposit.rawText.includes('INJECTED_BACKUP'), false);
      ok('C2.6 User POST /api/transactions no longer dumps full DB transactions or secret fields');

      // C2-7: Explicit Authorization on /api/transactions, /api/admin/transactions/:id/credentials, PUT /api/transactions/:id
      assert.strictEqual((await reqJson(baseUrl, '/api/transactions')).status, 401);
      assert.strictEqual((await reqJson(baseUrl, '/api/transactions', { token: aliceToken })).status, 401);
      assert.strictEqual((await reqJson(baseUrl, '/api/transactions', { token: modToken })).status, 403);

      assert.strictEqual((await reqJson(baseUrl, `/api/admin/transactions/${createdTxnId}/credentials`)).status, 401);
      assert.strictEqual((await reqJson(baseUrl, `/api/admin/transactions/${createdTxnId}/credentials`, { token: aliceToken })).status, 401);
      assert.strictEqual((await reqJson(baseUrl, `/api/admin/transactions/${createdTxnId}/credentials`, { token: modToken })).status, 403);

      const ownerCreds = await reqJson(baseUrl, `/api/admin/transactions/${createdTxnId}/credentials`, { token: ownerToken });
      assert.strictEqual(ownerCreds.status, 200);
      assert.strictEqual(ownerCreds.data.inGameDetails?.accountNumber, TEST_ACC);
      assert.strictEqual(ownerCreds.data.inGameDetails?.backupCodes, TEST_BACKUP);
      assert.strictEqual(ownerCreds.data.inGameDetails?.accountPassword, undefined, 'Password must never be stored/returned');

      // Moderator cannot approve/modify transaction
      const modApprove = await reqJson(baseUrl, `/api/transactions/${createdTxnId}`, {
        method: 'PUT',
        token: modToken,
        body: { status: 'approved' },
      });
      assert.strictEqual(modApprove.status, 403);

      // Owner CAN fulfill order
      const ownerApprove = await reqJson(baseUrl, `/api/transactions/${createdTxnId}`, {
        method: 'PUT',
        token: ownerToken,
        body: { status: 'approved', deliveredCode: 'COMPLETED-INGAME' },
      });
      assert.strictEqual(ownerApprove.status, 200);
      assert.strictEqual(ownerApprove.data.transaction.status, 'approved');
      ok('C2.7 Owner-only credential retrieval & fulfillment enforced; Moderator/User/Unauth blocked');
    } finally {
      ownerSse.close();
      modSse.close();
      aliceSse.close();
      bobSse.close();
    }

    // Verify zero mutation to watched DB files
    for (const f of watchedFiles) {
      assert.strictEqual(sha256(f), preHashes[f], `Protected file mutated during test: ${f}`);
    }
    ok('DB.1 Zero mutation to production/dev database & backup files');

    console.log(`\nALL ${passed} C1 & C2 SECURITY REGRESSION CHECKS PASSED.`);
  } finally {
    setPushDispatchListenerForTest(null);
    if (prevAllowPush === undefined) {
      delete process.env.ALLOW_TEST_PUSH_DISPATCH;
    } else {
      process.env.ALLOW_TEST_PUSH_DISPATCH = prevAllowPush;
    }
    setDBMemory(originalDb);
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('❌ C1/C2 SECURITY TEST FAILED:', err);
  process.exit(1);
});
