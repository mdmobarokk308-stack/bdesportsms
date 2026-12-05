/**
 * BD ESPORTS MS — CANCELLED MATCH REFUND & PLAYER PRIZE DISQUALIFICATION E2E TEST
 *
 * Uses isolated temp PersistenceRuntime (never touches data/db.json or data/db.backup.json)
 * and boots real Express server on port 0 via startServer(0).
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

function makeTinyPngBase64(seedByte = 1) {
  const buf = Buffer.alloc(128, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf[64] = seedByte & 0xff;
  return buf.toString('base64');
}

async function run() {
  if (process.env.NODE_ENV !== 'test') {
    process.env.NODE_ENV = 'test';
  }
  delete process.env.GEMINI_API_KEY;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_cancel_disq_'));
  const primaryPath = path.join(tempDir, 'db.json');
  const backupPath = path.join(tempDir, 'db.backup.json');
  const journalDir = path.join(tempDir, 'journal');

  const { createPersistenceRuntime } = await import('../src/server/persistenceRuntime.ts');
  const runtime = createPersistenceRuntime({ primaryPath, backupPath, journalDir });

  const serverMod = await import('../server.ts');
  const { setPersistenceRuntimeForTest, getDBMemory, setDBMemory, startServer } = serverMod;

  setPersistenceRuntimeForTest(runtime);

  const cleanDb = {
    users: [],
    sessions: [],
    adminSessions: [],
    matches: [],
    transactions: [],
    notifications: [],
    scheduledNotifications: [],
    pushSubscriptions: [],
    topupPackages: [],
    topupCategories: [],
    topupProducts: [],
    banners: [],
    vouchers: [],
    deletedMatchIds: [],
    tournamentSubmissions: [],
    tournamentAuditLogs: [],
    prizeAwards: [],
    securityState: { bannedDevices: [] },
    notice: { title: 'Notice', message: '', active: false },
    settings: {
      adminPin: '7788',
      moderatorPin: '1234',
      depositMode: 'admin_review',
    },
  };
  setDBMemory(cleanDb);

  const httpServer = await startServer(0);
  const port = httpServer.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Admin Auth
    const pinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(pinRes.status, 200);
    assert.strictEqual(pinRes.data.success, true);
    const adminToken = pinRes.data.token;
    assert(adminToken, 'Admin token required');

    // Helper: create user + approve ৳300 deposit
    async function registerAndFundUser(username, ign, uid, initialDeposit = 300) {
      const regRes = await reqJson(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          username,
          email: `${username}@test.local`,
          phone: `017${Math.floor(10000000 + Math.random() * 89999999)}`,
          password: 'Password123!',
          freeFireUid: uid,
          freeFireIgn: ign,
        },
      });
      assert(regRes.status === 200 || regRes.status === 201, `Register failed for ${username}: ${JSON.stringify(regRes.data)}`);
      const userToken = regRes.data.token;
      const userObj = regRes.data.user;

      if (initialDeposit > 0) {
        const depRes = await reqJson(baseUrl, '/api/transactions', {
          method: 'POST',
          token: userToken,
          body: {
            transaction: {
              id: `t-dep-${username}-${Date.now()}`,
              type: 'deposit',
              method: 'bKash',
              amount: initialDeposit,
              senderNumber: '01755667788',
              trxId: `TRX${Math.floor(1000 + Math.random() * 9000)}${String(Date.now()).slice(-6)}`,
              status: 'pending',
              date: new Date().toISOString().replace('T', ' ').slice(0, 19),
              description: 'Initial deposit',
            },
          },
        });
        assert(depRes.status === 200 || depRes.status === 201, `Deposit failed: ${JSON.stringify(depRes.data)}`);
        const txnId = depRes.data.transaction.id;
        const appRes = await reqJson(baseUrl, `/api/transactions/${txnId}`, {
          method: 'PUT',
          token: adminToken,
          body: { status: 'approved' },
        });
        assert.strictEqual(appRes.status, 200);
      }
      return { user: userObj, token: userToken };
    }

    const p1 = await registerAndFundUser('player_one', 'HackKing', '9000111', 300);
    const p2 = await registerAndFundUser('player_two', 'FairPro', '9000222', 300);
    const duo = await registerAndFundUser('duo_captain', 'DuoLead', '9000333', 300);

    // =========================================================================
    // TEST A: Cancel Empty Match (0 players)
    // =========================================================================
    console.log('TEST A: Cancel empty match with 0 joined players...');
    const emptyMatch = {
      id: 'm-empty-cancel',
      title: 'Empty BR Scrim',
      category: 'br_match',
      categoryLabel: 'BR MATCH',
      entryType: 'Solo',
      scheduleTime: '08:00 PM',
      winPrize: 100,
      entryFee: 30,
      perKill: 10,
      map: 'Bermuda',
      version: 'MOBILE',
      totalSlots: 48,
      joinedPlayers: [],
      status: 'upcoming',
    };
    await reqJson(baseUrl, '/api/matches', {
      method: 'POST',
      token: adminToken,
      body: { match: emptyMatch },
    });

    const cancelEmptyRes = await reqJson(baseUrl, `/api/matches/${emptyMatch.id}/cancel`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'কম প্লেয়ার হওয়ায় বাতিল', refundImmediately: true },
    });
    assert.strictEqual(cancelEmptyRes.status, 200);
    assert.strictEqual(cancelEmptyRes.data.success, true);
    assert.strictEqual(cancelEmptyRes.data.match.status, 'cancelled');
    assert.strictEqual(cancelEmptyRes.data.match.matchLifecycleStatus, 'CANCELLED');
    assert.strictEqual(cancelEmptyRes.data.match.cancelReason, 'কম প্লেয়ার হওয়ায় বাতিল');
    assert.strictEqual(cancelEmptyRes.data.refundedItems.length, 0);

    // =========================================================================
    // TEST B: Cancel Paid Match + Partial Refund + Bulk Refund + Idempotency
    // =========================================================================
    console.log('TEST B: Paid match cancel -> roster inspection -> partial refund -> bulk refund -> idempotency...');
    const paidMatch = {
      id: 'm-paid-cancel',
      title: 'Paid BR Refund Test',
      category: 'br_match',
      categoryLabel: 'BR MATCH',
      entryType: 'Duo',
      scheduleTime: '09:00 PM',
      winPrize: 200,
      entryFee: 50,
      perKill: 15,
      map: 'Bermuda',
      version: 'MOBILE',
      totalSlots: 48,
      joinedPlayers: [],
      status: 'upcoming',
    };
    await reqJson(baseUrl, '/api/matches', {
      method: 'POST',
      token: adminToken,
      body: { match: paidMatch },
    });

    // p1 Solo (pays 50), p2 Solo (pays 50), duo Duo (pays 100 for 2 slots)
    const j1 = await reqJson(baseUrl, `/api/matches/${paidMatch.id}/join`, {
      method: 'POST',
      token: p1.token,
      body: { slot: 1, inGameName: 'HackKing', inGameUid: '9000111', entryMode: 'Solo' },
    });
    assert.strictEqual(j1.status, 200);

    const j2 = await reqJson(baseUrl, `/api/matches/${paidMatch.id}/join`, {
      method: 'POST',
      token: p2.token,
      body: { slot: 2, inGameName: 'FairPro', inGameUid: '9000222', entryMode: 'Solo' },
    });
    assert.strictEqual(j2.status, 200);

    const jDuo = await reqJson(baseUrl, `/api/matches/${paidMatch.id}/join`, {
      method: 'POST',
      token: duo.token,
      body: {
        slot: 3,
        inGameName: 'DuoLead',
        inGameUid: '9000333',
        entryMode: 'Duo',
        inGameName2: 'DuoMate',
        inGameUid2: '9000444',
      },
    });
    assert.strictEqual(jDuo.status, 200);

    const getUser = (id) => getDBMemory().users.find((u) => u.id === id);
    assert.strictEqual(getUser(p1.user.id).balance, 250);
    assert.strictEqual(getUser(p2.user.id).balance, 250);
    assert.strictEqual(getUser(duo.user.id).balance, 200);

    // Cancel WITHOUT immediate refund
    const cancelPaidRes = await reqJson(baseUrl, `/api/matches/${paidMatch.id}/cancel`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'সার্ভার মেইনটেন্যান্স', refundImmediately: false },
    });
    assert.strictEqual(cancelPaidRes.status, 200);
    assert.strictEqual(cancelPaidRes.data.match.status, 'cancelled');
    assert.strictEqual(getUser(p1.user.id).balance, 250, 'Balances unchanged until Admin triggers refund');

    // Inspect refund-status roster
    const statusRes = await reqJson(baseUrl, `/api/matches/${paidMatch.id}/refund-status`, {
      token: adminToken,
    });
    assert.strictEqual(statusRes.status, 200);
    assert.strictEqual(statusRes.data.roster.length, 3);
    const p1Roster = statusRes.data.roster.find((r) => r.userId === p1.user.id);
    const duoRoster = statusRes.data.roster.find((r) => r.userId === duo.user.id);
    assert.strictEqual(p1Roster.paidAmount, 50);
    assert.strictEqual(p1Roster.alreadyRefunded, false);
    assert.strictEqual(duoRoster.paidAmount, 100);
    assert.deepStrictEqual(duoRoster.slots, [3, 4]);

    // Partial refund for p1 only
    const partialRefRes = await reqJson(baseUrl, `/api/matches/${paidMatch.id}/refund-players`, {
      method: 'POST',
      token: adminToken,
      body: { userIds: [p1.user.id] },
    });
    assert.strictEqual(partialRefRes.status, 200);
    assert.strictEqual(partialRefRes.data.refundedItems.length, 1);
    assert.strictEqual(partialRefRes.data.refundedItems[0].amount, 50);
    assert.strictEqual(getUser(p1.user.id).balance, 300, 'p1 fully refunded');
    assert.strictEqual(getUser(p2.user.id).balance, 250, 'p2 still unrefunded');
    assert.strictEqual(getUser(duo.user.id).balance, 200, 'duo still unrefunded');

    // Bulk refund remaining players
    const bulkRefRes = await reqJson(baseUrl, `/api/matches/${paidMatch.id}/refund-players`, {
      method: 'POST',
      token: adminToken,
      body: { refundAll: true },
    });
    assert.strictEqual(bulkRefRes.status, 200);
    assert.strictEqual(bulkRefRes.data.refundedItems.length, 2, 'Only p2 and duo refunded');
    assert.strictEqual(getUser(p1.user.id).balance, 300, 'p1 NOT double-refunded');
    assert.strictEqual(getUser(p2.user.id).balance, 300, 'p2 refunded 50');
    assert.strictEqual(getUser(duo.user.id).balance, 300, 'duo refunded 100');

    // Idempotent second bulk call
    const repeatRefRes = await reqJson(baseUrl, `/api/matches/${paidMatch.id}/refund-players`, {
      method: 'POST',
      token: adminToken,
      body: { refundAll: true },
    });
    assert.strictEqual(repeatRefRes.status, 200);
    assert.strictEqual(repeatRefRes.data.refundedItems.length, 0);
    assert.strictEqual(getUser(p1.user.id).balance, 300);
    assert.strictEqual(getUser(p2.user.id).balance, 300);
    assert.strictEqual(getUser(duo.user.id).balance, 300);

    // =========================================================================
    // TEST C: BR Disqualify by Name/IGN AFTER Finalize & BEFORE Distribute
    // =========================================================================
    console.log('TEST C: BR Disqualify after AI/finalize -> cuts Win + Kill prize to ৳0...');
    const brMatch = {
      id: 'm-br-disq',
      title: 'BR Hack Disqualify Test',
      category: 'br_match',
      categoryLabel: 'BR MATCH',
      entryType: 'Solo',
      scheduleTime: '10:00 PM',
      winPrize: 100,
      entryFee: 20,
      perKill: 20,
      map: 'Bermuda',
      version: 'MOBILE',
      totalSlots: 48,
      joinedPlayers: [],
      status: 'upcoming',
    };
    await reqJson(baseUrl, '/api/matches', {
      method: 'POST',
      token: adminToken,
      body: { match: brMatch },
    });

    await reqJson(baseUrl, `/api/matches/${brMatch.id}/join`, {
      method: 'POST',
      token: p1.token,
      body: { slot: 1, inGameName: 'HackKing', inGameUid: '9000111', entryMode: 'Solo' },
    });
    await reqJson(baseUrl, `/api/matches/${brMatch.id}/join`, {
      method: 'POST',
      token: p2.token,
      body: { slot: 2, inGameName: 'FairPro', inGameUid: '9000222', entryMode: 'Solo' },
    });

    // Mark match ongoing with completed gameplay duration & open evidence submission window
    const dbRef = getDBMemory();
    const brObj = dbRef.matches.find((m) => m.id === brMatch.id);
    const nowTs = Date.now();
    brObj.status = 'ongoing';
    brObj.matchLifecycleStatus = 'RESULT_SUBMISSION';
    brObj.actualStartedAt = nowTs - 1_800_000;
    brObj.lockedDurationMinutes = 20;
    brObj.estimatedEndAt = nowTs - 60_000;
    brObj.resultSubmissionOpenedAt = nowTs - 60_000;
    brObj.evidenceDeadlineAt = nowTs + 1_800_000;

    const p1PreBal = getUser(p1.user.id).balance; // 280
    const p2PreBal = getUser(p2.user.id).balance; // 280

    // Both players submit evidence
    const sub1 = await reqJson(baseUrl, `/api/matches/${brMatch.id}/evidence`, {
      method: 'POST',
      token: p1.token,
      body: {
        userIgn: 'HackKing',
        userUid: '9000111',
        files: [{ fileName: 'win1.png', mimeType: 'image/png', base64Data: makeTinyPngBase64(11) }],
        playerClaim: { claimedRank: 1, claimedKills: 4, claimedOutcome: 'WIN' },
      },
    });
    assert.strictEqual(sub1.status, 200);

    const sub2 = await reqJson(baseUrl, `/api/matches/${brMatch.id}/evidence`, {
      method: 'POST',
      token: p2.token,
      body: {
        userIgn: 'FairPro',
        userUid: '9000222',
        files: [{ fileName: 'win2.png', mimeType: 'image/png', base64Data: makeTinyPngBase64(22) }],
        playerClaim: { claimedRank: 2, claimedKills: 2, claimedOutcome: 'LOSS' },
      },
    });
    assert.strictEqual(sub2.status, 200);

    // Admin approves both with overrides (Rank 1 + 4 kills = 180, Rank 2 + 2 kills = 40)
    const rev1 = await reqJson(baseUrl, `/api/matches/${brMatch.id}/evidence/${sub1.data.submission.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'APPROVE', notes: 'Initial approve', overrideRank: 1, overrideKills: 4 },
    });
    assert.strictEqual(rev1.status, 200);

    const rev2 = await reqJson(baseUrl, `/api/matches/${brMatch.id}/evidence/${sub2.data.submission.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'APPROVE', notes: 'Approved', overrideRank: 2, overrideKills: 2 },
    });
    assert.strictEqual(rev2.status, 200);

    // Finalize results first
    const finRes = await reqJson(baseUrl, `/api/matches/${brMatch.id}/finalize-results`, {
      method: 'POST',
      token: adminToken,
    });
    assert.strictEqual(finRes.status, 200);
    const finP1 = finRes.data.results.find((r) => r.ign === 'HackKing');
    const finP2 = finRes.data.results.find((r) => r.ign === 'FairPro');
    assert.strictEqual(finP1.prize, 180);
    assert.strictEqual(finP2.prize, 90);

    // Now Admin searches & disqualifies HackKing before distribute-prizes!
    const disqRes = await reqJson(baseUrl, `/api/matches/${brMatch.id}/disqualify-player`, {
      method: 'POST',
      token: adminToken,
      body: { query: 'HackKing', reason: 'Aimbot / Hack Detected' },
    });
    assert.strictEqual(disqRes.status, 200);
    const updatedBr = disqRes.data.match;
    const dqP1Result = updatedBr.results.find((r) => r.ign === 'HackKing');
    const dqP2Result = updatedBr.results.find((r) => r.ign === 'FairPro');
    assert.strictEqual(dqP1Result.disqualified, true);
    assert.strictEqual(dqP1Result.prize, 0, 'Disqualified player win + kill prize must be 0');
    assert.strictEqual(dqP2Result.prize, 90, 'Fair player keeps 2nd place + kill prize 90');

    // Distribute prizes -> HackKing gets ৳0, FairPro gets +৳90
    const distRes = await reqJson(baseUrl, `/api/matches/${brMatch.id}/distribute-prizes`, {
      method: 'POST',
      token: adminToken,
    });
    assert.strictEqual(distRes.status, 200);
    assert.strictEqual(getUser(p1.user.id).balance, p1PreBal, 'HackKing balance must NOT increase');
    assert.strictEqual(getUser(p2.user.id).balance, p2PreBal + 90, 'FairPro receives ৳90');

    // =========================================================================
    // TEST D: Lone Wolf Disqualify by UID + Undo + Re-disqualify
    // =========================================================================
    console.log('TEST D: Lone Wolf disqualify by UID -> Undo -> Re-disqualify...');
    const lwMatch = {
      id: 'm-lw-disq',
      title: 'LW 1v1 Rule Check',
      category: 'lone_wolf_1v1',
      categoryLabel: 'LONE WOLF 1VS1',
      entryType: 'Solo',
      scheduleTime: '11:00 PM',
      winPrize: 100,
      entryFee: 60,
      perKill: 0,
      map: 'Bermuda',
      version: 'MOBILE',
      totalSlots: 2,
      joinedPlayers: [],
      status: 'upcoming',
    };
    await reqJson(baseUrl, '/api/matches', {
      method: 'POST',
      token: adminToken,
      body: { match: lwMatch },
    });

    await reqJson(baseUrl, `/api/matches/${lwMatch.id}/join`, {
      method: 'POST',
      token: p1.token,
      body: { slot: 1, inGameName: 'HackKing', inGameUid: '9000111', entryMode: 'Solo' },
    });
    await reqJson(baseUrl, `/api/matches/${lwMatch.id}/join`, {
      method: 'POST',
      token: p2.token,
      body: { slot: 2, inGameName: 'FairPro', inGameUid: '9000222', entryMode: 'Solo' },
    });

    const lwObj = getDBMemory().matches.find((m) => m.id === lwMatch.id);
    const lwNow = Date.now();
    lwObj.status = 'ongoing';
    lwObj.matchLifecycleStatus = 'RESULT_SUBMISSION';
    lwObj.actualStartedAt = lwNow - 900_000;
    lwObj.lockedDurationMinutes = 8;
    lwObj.estimatedEndAt = lwNow - 60_000;
    lwObj.resultSubmissionOpenedAt = lwNow - 60_000;
    lwObj.evidenceDeadlineAt = lwNow + 1_800_000;

    const lwSub1 = await reqJson(baseUrl, `/api/matches/${lwMatch.id}/evidence`, {
      method: 'POST',
      token: p1.token,
      body: {
        userIgn: 'HackKing',
        userUid: '9000111',
        files: [{ fileName: 'lw1.png', mimeType: 'image/png', base64Data: makeTinyPngBase64(33) }],
        playerClaim: { claimedRank: 1, claimedKills: 5, claimedOutcome: 'WIN' },
      },
    });
    const lwSub2 = await reqJson(baseUrl, `/api/matches/${lwMatch.id}/evidence`, {
      method: 'POST',
      token: p2.token,
      body: {
        userIgn: 'FairPro',
        userUid: '9000222',
        files: [{ fileName: 'lw2.png', mimeType: 'image/png', base64Data: makeTinyPngBase64(44) }],
        playerClaim: { claimedRank: 2, claimedKills: 1, claimedOutcome: 'LOSS' },
      },
    });
    await reqJson(baseUrl, `/api/matches/${lwMatch.id}/evidence/${lwSub1.data.submission.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'APPROVE', notes: 'OK', overrideRank: 1, overrideKills: 5 },
    });
    await reqJson(baseUrl, `/api/matches/${lwMatch.id}/evidence/${lwSub2.data.submission.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'APPROVE', notes: 'OK', overrideRank: 2, overrideKills: 1 },
    });
    await reqJson(baseUrl, `/api/matches/${lwMatch.id}/finalize-results`, {
      method: 'POST',
      token: adminToken,
    });

    // Disqualify p1 by UID
    const lwDisq = await reqJson(baseUrl, `/api/matches/${lwMatch.id}/disqualify-player`, {
      method: 'POST',
      token: adminToken,
      body: { query: '9000111', reason: 'Grenade rule violation' },
    });
    assert.strictEqual(lwDisq.status, 200);
    assert.strictEqual(lwDisq.data.match.results.find((r) => r.uid === '9000111').prize, 0);
    const disqKey = lwDisq.data.disqualifiedPlayer.key;

    // Undo disqualification -> prize restored to 100
    const undoRes = await reqJson(baseUrl, `/api/matches/${lwMatch.id}/disqualify-player/${encodeURIComponent(disqKey)}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.strictEqual(undoRes.status, 200);
    assert.strictEqual(undoRes.data.match.results.find((r) => r.uid === '9000111').prize, 100);

    // Re-disqualify by username -> distributes 0
    const p1BalBeforeLwDist = getUser(p1.user.id).balance;
    const reDisq = await reqJson(baseUrl, `/api/matches/${lwMatch.id}/disqualify-player`, {
      method: 'POST',
      token: adminToken,
      body: { query: 'player_one', reason: 'Confirmed rule violation' },
    });
    assert.strictEqual(reDisq.status, 200);
    const lwDist = await reqJson(baseUrl, `/api/matches/${lwMatch.id}/distribute-prizes`, {
      method: 'POST',
      token: adminToken,
    });
    assert.strictEqual(lwDist.status, 200);
    assert.strictEqual(getUser(p1.user.id).balance, p1BalBeforeLwDist, 'Re-disqualified winner receives 0');

    console.log('✅ ALL CANCELLED MATCH REFUND & PLAYER DISQUALIFICATION TESTS PASSED!');
  } finally {
    await new Promise((resolve) => httpServer.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });

    const postDbHash = sha256File(PROD_DB_PATH);
    const postBackupHash = sha256File(PROD_BACKUP_PATH);
    assert.strictEqual(postDbHash, preDbHash, 'Production data/db.json was touched!');
    assert.strictEqual(postBackupHash, preBackupHash, 'Production data/db.backup.json was touched!');
  }
}

run().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
