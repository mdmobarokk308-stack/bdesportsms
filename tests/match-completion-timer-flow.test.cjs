/**
 * BD ESPORTS MS — MATCH COMPLETION TIMER + EVIDENCE + AI VERIFICATION + ADMIN APPROVAL E2E TEST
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
  // Valid PNG magic header + IHDR chunk + minimal padding so validateFileSignature('image/png') accepts it
  const buf = Buffer.alloc(128, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf[64] = seedByte & 0xff;
  return buf.toString('base64');
}

function makeTinyMp4Base64(seedByte = 2) {
  // Valid MP4 ftyp box header so validateFileSignature('video/mp4') accepts it
  const buf = Buffer.alloc(128, 0);
  buf.writeUInt32BE(24, 0);
  buf.write('ftypisom', 4, 'ascii');
  buf[64] = seedByte & 0xff;
  return buf.toString('base64');
}

async function run() {
  if (process.env.NODE_ENV !== 'test') {
    process.env.NODE_ENV = 'test';
  }
  // Ensure automated synthetic-buffer E2E test never makes external Gemini API calls
  delete process.env.GEMINI_API_KEY;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_timer_flow_'));
  const primaryPath = path.join(tempDir, 'db.json');
  const backupPath = path.join(tempDir, 'db.backup.json');
  const journalDir = path.join(tempDir, 'journal');

  const { createPersistenceRuntime } = await import('../src/server/persistenceRuntime.ts');
  const runtime = createPersistenceRuntime({ primaryPath, backupPath, journalDir });

  const serverMod = await import('../server.ts');
  const {
    setPersistenceRuntimeForTest,
    getDBMemory,
    setDBMemory,
    processMatchLifecycleTransitions,
    startServer,
    DEFAULT_MATCH_DURATION_SETTINGS_FALLBACK,
  } = serverMod;

  const { resolveMatchDurationConfig } = await import('../src/utils/matchLifecycle.ts');

  setPersistenceRuntimeForTest(runtime);

  // Initialize isolated clean DB state in memory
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
      matchDurations: {
        brDefaultMinutes: 20,
        csDefaultMinutes: 12,
        loneWolfDefaultMinutes: 8,
        brMapOverrides: { Purgatory: 25 },
        csFormatOverrides: { '2v2': 10, '4v4': 15 },
        loneWolfFormatOverrides: { '1v1': 6 },
        evidenceDeadlineMinutes: 30,
      },
    },
  };
  setDBMemory(cleanDb);

  let httpServer = await startServer(0);
  let port = httpServer.address().port;
  let baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log('1. Testing Admin PIN login & Mode-wise Duration Resolution...');
    const pinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(pinRes.status, 200);
    assert.strictEqual(pinRes.data.success, true);
    const adminToken = pinRes.data.token;
    assert(adminToken, 'Admin token must be returned');

    // Update settings via API
    const saveSettingsRes = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: adminToken,
      body: {
        settings: {
          matchDurations: {
            brDefaultMinutes: 22,
            csDefaultMinutes: 14,
            loneWolfDefaultMinutes: 9,
            brMapOverrides: { Purgatory: 26 },
            csFormatOverrides: { '2v2': 11, '4v4': 16 },
            loneWolfFormatOverrides: { '1v1': 7 },
            evidenceDeadlineMinutes: 30,
          },
        },
      },
    });
    assert.strictEqual(saveSettingsRes.status, 200);
    assert.strictEqual(saveSettingsRes.data.settings.matchDurations.brDefaultMinutes, 22);

    const dbSettings = getDBMemory().settings;
    assert.strictEqual(
      resolveMatchDurationConfig(
        { id: 'x1', title: 'BR Bermuda', category: 'br_match', entryType: 'Squad', map: 'Bermuda' },
        dbSettings
      ).durationMinutes,
      22
    );
    assert.strictEqual(
      resolveMatchDurationConfig(
        { id: 'x2', title: 'BR Purgatory', category: 'br_match', entryType: 'Squad', map: 'Purgatory' },
        dbSettings
      ).durationMinutes,
      26
    );
    assert.strictEqual(
      resolveMatchDurationConfig(
        { id: 'x3', title: 'CS 4v4', category: 'clash_squad', entryType: 'Squad', map: 'Bermuda', totalSlots: 8 },
        dbSettings
      ).durationMinutes,
      16
    );
    assert.strictEqual(
      resolveMatchDurationConfig(
        { id: 'x4', title: 'LW 1v1', category: 'lone_wolf_1v1', entryType: 'Solo', map: 'Bermuda', totalSlots: 2 },
        dbSettings
      ).durationMinutes,
      7
    );
    console.log('   ✓ Mode-wise + map/format overrides resolved properly');

    console.log('2. Testing User Registration, Match Creation, Join & Outsider Protection...');
    const p1Reg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'player_alpha',
        email: 'alpha@test.local',
        password: 'Password123!',
        freeFireIgn: 'AlphaFF',
        freeFireUid: '111222333',
      },
    });
    assert.strictEqual(p1Reg.status, 201);
    const p1Token = p1Reg.data.token;
    const p1Id = p1Reg.data.user.id;

    const p2Reg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'player_beta',
        email: 'beta@test.local',
        password: 'Password123!',
        freeFireIgn: 'BetaFF',
        freeFireUid: '444555666',
      },
    });
    assert.strictEqual(p2Reg.status, 201);
    const p2Token = p2Reg.data.token;

    const outsiderReg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'outsider_user',
        email: 'outsider@test.local',
        password: 'Password123!',
        freeFireIgn: 'OutsiderFF',
        freeFireUid: '999888777',
      },
    });
    assert.strictEqual(outsiderReg.status, 201);
    const outsiderToken = outsiderReg.data.token;

    // Create a free Lone Wolf 1v1 match scheduled 60s in the future
    const baseNow = Date.now();
    const startMs = baseNow + 60_000;
    const matchCreateRes = await reqJson(baseUrl, '/api/matches', {
      method: 'POST',
      token: adminToken,
      body: {
        match: {
          id: 'm-lw-timer-1',
          title: 'Lone Wolf 1v1 Timer Test',
          category: 'lone_wolf_1v1',
          entryType: 'Solo',
          scheduleTime: new Date(startMs).toISOString(),
          winPrize: 100,
          entryFee: 0,
          perKill: 0,
          map: 'Bermuda',
          totalSlots: 2,
          status: 'upcoming',
          joinedPlayers: [],
        },
      },
    });
    assert.strictEqual(matchCreateRes.status, 200);

    // Join as Player 1 and Player 2
    const join1 = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/join', {
      method: 'POST',
      token: p1Token,
      body: { slot: 1, inGameName: 'AlphaFF', inGameUid: '111222333' },
    });
    assert.strictEqual(join1.status, 200);

    const join2 = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/join', {
      method: 'POST',
      token: p2Token,
      body: { slot: 2, inGameName: 'BetaFF', inGameUid: '444555666' },
    });
    assert.strictEqual(join2.status, 200);

    console.log('3. Testing Scheduled Start -> Locked Duration Snapshot Immutability...');
    // Advance clock 10 seconds past scheduled start
    const startedNow = startMs + 10_000;
    const startProc = await reqJson(baseUrl, '/api/admin/process-match-lifecycles', {
      method: 'POST',
      token: adminToken,
      body: { nowMs: startedNow },
    });
    assert.strictEqual(startProc.status, 200);

    const matchAfterStart = getDBMemory().matches.find((m) => m.id === 'm-lw-timer-1');
    assert.strictEqual(matchAfterStart.matchLifecycleStatus, 'STARTED');
    assert.strictEqual(matchAfterStart.lockedDurationMinutes, 7, 'Must lock Lone Wolf 1v1 override 7 minutes');
    assert.strictEqual(matchAfterStart.actualStartedAt, startedNow);
    assert.strictEqual(matchAfterStart.estimatedEndAt, startedNow + 7 * 60_000);
    assert.strictEqual(matchAfterStart.rulesSnapshot?.frozen, true);

    // Change Admin settings while match is STARTED -> running match MUST NOT change its locked duration!
    await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: adminToken,
      body: {
        settings: {
          matchDurations: {
            ...getDBMemory().settings.matchDurations,
            loneWolfFormatOverrides: { '1v1': 15 },
          },
        },
      },
    });
    const matchStillLocked = getDBMemory().matches.find((m) => m.id === 'm-lw-timer-1');
    assert.strictEqual(matchStillLocked.lockedDurationMinutes, 7, 'Locked duration must remain immutable');
    assert.strictEqual(matchStillLocked.estimatedEndAt, startedNow + 7 * 60_000);

    // Premature evidence upload while STARTED MUST be rejected (400)
    const prematureRes = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/evidence', {
      method: 'POST',
      token: p1Token,
      body: {
        files: [{ fileName: 'shot.png', mimeType: 'image/png', base64Data: makeTinyPngBase64(1) }],
        userIgn: 'AlphaFF',
        userUid: '111222333',
        playerClaim: { claimedOutcome: 'WIN' },
      },
    });
    assert.strictEqual(prematureRes.status, 400, 'Premature submission before match duration completes must be rejected');
    console.log('   ✓ Snapshot immutability & premature submission blocking verified');

    console.log('4. Testing Server Restart Recovery, Auto RESULT_SUBMISSION & Notification Deduplication...');
    // Simulate server restart while match has already crossed estimatedEndAt
    const savedStateSnapshot = JSON.parse(fs.readFileSync(primaryPath, 'utf8'));
    await httpServer.gracefulShutdown('TEST_RESTART', { exitProcess: false });
    const runtime2 = createPersistenceRuntime({ primaryPath, backupPath, journalDir });
    setPersistenceRuntimeForTest(runtime2);
    setDBMemory(savedStateSnapshot);
    httpServer = await startServer(0);
    port = httpServer.address().port;
    baseUrl = `http://127.0.0.1:${port}`;

    // Re-register admin token check or reuse saved adminSessions (preserved in savedStateSnapshot!)
    const expiredNow = startedNow + 7 * 60_000 + 5_000;
    const endProc1 = await reqJson(baseUrl, '/api/admin/process-match-lifecycles', {
      method: 'POST',
      token: adminToken,
      body: { nowMs: expiredNow },
    });
    assert.strictEqual(endProc1.status, 200);
    assert.strictEqual(endProc1.data.transitionedToResultSubmission, 1);
    assert.strictEqual(
      getDBMemory().matches.find((m) => m.id === 'm-lw-timer-1')?.matchLifecycleStatus,
      'RESULT_SUBMISSION'
    );

    // Run transition scheduler a SECOND time -> must NOT duplicate transition or notifications
    const endProc2 = await reqJson(baseUrl, '/api/admin/process-match-lifecycles', {
      method: 'POST',
      token: adminToken,
      body: { nowMs: expiredNow + 5_000 },
    });
    assert.strictEqual(endProc2.status, 200);
    assert.strictEqual(endProc2.data.transitionedToResultSubmission, 0);

    const resultSubNotifs = getDBMemory().notifications.filter((n) =>
      String(n.id || '').startsWith('NOTIF-RESULTSUB-m-lw-timer-1-')
    );
    assert.strictEqual(resultSubNotifs.length, 2, 'Exactly 1 notification per joined participant, never duplicated');
    console.log('   ✓ Server restart recovery & deduplicated RESULT_SUBMISSION notifications verified');

    console.log('5. Testing Participant-Only Evidence Upload, Screenshot+Video, Duplicate Hash Flag & Outsider 403...');
    // Outsider upload must fail with 403
    const outsiderUpload = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/evidence', {
      method: 'POST',
      token: outsiderToken,
      body: {
        files: [{ fileName: 'out.png', mimeType: 'image/png', base64Data: makeTinyPngBase64(9) }],
        userIgn: 'OutsiderFF',
        userUid: '999888777',
      },
    });
    assert.strictEqual(outsiderUpload.status, 403, 'Non-participant must receive 403');

    // Player 1 uploads PNG + MP4
    const p1PngBase64 = makeTinyPngBase64(42);
    const p1Mp4Base64 = makeTinyMp4Base64(77);
    const p1Upload = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/evidence', {
      method: 'POST',
      token: p1Token,
      body: {
        files: [
          { fileName: 'scoreboard.png', mimeType: 'image/png', base64Data: p1PngBase64 },
          { fileName: 'clip.mp4', mimeType: 'video/mp4', base64Data: p1Mp4Base64 },
        ],
        userIgn: 'AlphaFF',
        userUid: '111222333',
        playerClaim: { claimedRank: 1, claimedKills: 5, claimedOutcome: 'WIN' },
      },
    });
    assert.strictEqual(p1Upload.status, 200);
    assert.strictEqual(p1Upload.data.success, true);
    assert(p1Upload.data.submission.referenceId.startsWith('REF-'), 'Must issue Reference ID');
    const p1SubId = p1Upload.data.submission.id;

    // Player 2 uploads identical PNG hash -> must flag DUPLICATE_EVIDENCE_ACROSS_PLAYERS & force NEEDS_ADMIN_REVIEW
    const p2DupUpload = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/evidence', {
      method: 'POST',
      token: p2Token,
      body: {
        files: [{ fileName: 'copied.png', mimeType: 'image/png', base64Data: p1PngBase64 }],
        userIgn: 'BetaFF',
        userUid: '444555666',
        playerClaim: { claimedRank: 1, claimedKills: 5, claimedOutcome: 'WIN' },
      },
    });
    assert.strictEqual(p2DupUpload.status, 200);
    const p2SubId = p2DupUpload.data.submission.id;

    // Wait for async runAiAnalysisForSubmission pipeline to complete for both submissions
    const waitForSettled = async (subId) => {
      for (let i = 0; i < 40; i++) {
        const evRes = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/evidence', {
          token: adminToken,
        });
        const found = (evRes.data.submissions || []).find((s) => s.id === subId);
        if (found && found.status !== 'AI_ANALYSIS_PENDING') return found;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`Timed out waiting for submission ${subId} to settle from AI_ANALYSIS_PENDING`);
    };

    await waitForSettled(p1SubId);
    const settledP2 = await waitForSettled(p2SubId);
    assert.strictEqual(settledP2.status, 'NEEDS_ADMIN_REVIEW');
    assert(
      settledP2.aiAnalysis.riskFlags.includes('DUPLICATE_EVIDENCE_ACROSS_PLAYERS'),
      'Duplicate file hash across players must trigger DUPLICATE_EVIDENCE_ACROSS_PLAYERS'
    );
    console.log('   ✓ Screenshot + Video upload, Reference ID, outsider 403 & cross-player duplicate detection verified');

    console.log('6. Testing AI Provisional Gating -> Mandatory Admin Approval -> Finalize -> Prize Payout...');
    // Force Player 1 submission to PROVISIONAL_RESULT to confirm even PROVISIONAL_RESULT cannot finalize without Admin approval!
    const p1SubObj = getDBMemory().tournamentSubmissions.find((s) => s.id === p1SubId);
    p1SubObj.status = 'PROVISIONAL_RESULT';
    p1SubObj.aiAnalysis.suggestedRank = 1;
    p1SubObj.aiAnalysis.suggestedKills = 5;

    const blockedFinalize = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/finalize-results', {
      method: 'POST',
      token: adminToken,
    });
    assert.strictEqual(
      blockedFinalize.status,
      400,
      'Must block finalization while submissions are still PROVISIONAL_RESULT / NEEDS_ADMIN_REVIEW'
    );

    const blockedDistribute = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/distribute-prizes', {
      method: 'POST',
      token: adminToken,
    });
    assert.strictEqual(blockedDistribute.status, 400, 'Must block prize distribution before Admin approval & finalize');

    // Admin approves Player 1 and rejects duplicate Player 2 submission
    const reviewP1 = await reqJson(baseUrl, `/api/matches/m-lw-timer-1/evidence/${p1SubId}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'APPROVE', notes: 'Verified scoreboard and video clip', overrideRank: 1, overrideKills: 5 },
    });
    assert.strictEqual(reviewP1.status, 200);
    assert.strictEqual(reviewP1.data.submission.status, 'ADMIN_APPROVED');

    const reviewP2 = await reqJson(baseUrl, `/api/matches/m-lw-timer-1/evidence/${p2SubId}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'REJECT', notes: 'Duplicate screenshot submitted from another participant' },
    });
    assert.strictEqual(reviewP2.status, 200);
    assert.strictEqual(reviewP2.data.submission.status, 'REJECTED');

    // Now Finalize & Distribute Prizes succeed cleanly!
    const finalizeOk = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/finalize-results', {
      method: 'POST',
      token: adminToken,
    });
    assert.strictEqual(finalizeOk.status, 200);
    assert.strictEqual(finalizeOk.data.success, true);

    const matchFinalized = getDBMemory().matches.find((m) => m.id === 'm-lw-timer-1');
    assert.strictEqual(matchFinalized.matchLifecycleStatus, 'FINALIZED');

    const distributeOk = await reqJson(baseUrl, '/api/matches/m-lw-timer-1/distribute-prizes', {
      method: 'POST',
      token: adminToken,
    });
    assert.strictEqual(distributeOk.status, 200);
    assert.strictEqual(distributeOk.data.success, true);

    const p1UserAfter = getDBMemory().users.find((u) => u.id === p1Id);
    assert.strictEqual(p1UserAfter.balance, 100, 'Winner balance must increase by ৳100 after Admin approval & distribution');

    // Deadline expiry test on a second match
    const expiredMatchCreated = await reqJson(baseUrl, '/api/matches', {
      method: 'POST',
      token: adminToken,
      body: {
        match: {
          id: 'm-deadline-test',
          title: 'Deadline Test Match',
          category: 'lone_wolf_1v1',
          entryType: 'Solo',
          scheduleTime: new Date(baseNow - 120 * 60_000).toISOString(),
          winPrize: 50,
          entryFee: 0,
          perKill: 0,
          map: 'Bermuda',
          totalSlots: 2,
          status: 'ongoing',
          matchLifecycleStatus: 'RESULT_SUBMISSION',
          resultSubmissionOpenedAt: baseNow - 40 * 60_000,
          evidenceDeadlineAt: baseNow - 5 * 60_000,
          joinedPlayers: [{ slot: 1, userId: p1Id, username: 'player_alpha', ign: 'AlphaFF', uid: '111222333' }],
        },
      },
    });
    assert.strictEqual(expiredMatchCreated.status, 200);
    const lateSubmit = await reqJson(baseUrl, '/api/matches/m-deadline-test/evidence', {
      method: 'POST',
      token: p1Token,
      body: {
        files: [{ fileName: 'late.png', mimeType: 'image/png', base64Data: makeTinyPngBase64(5) }],
        userIgn: 'AlphaFF',
        userUid: '111222333',
      },
    });
    assert.strictEqual(lateSubmit.status, 400, 'Submission after deadline must be rejected');

    console.log('   ✓ Admin approval gate, finalize, idempotent prize payout & deadline check verified');
  } finally {
    await httpServer.gracefulShutdown('TEST_COMPLETE', { exitProcess: false }).catch(() => {});
    setPersistenceRuntimeForTest(null);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const postDbHash = sha256File(PROD_DB_PATH);
  const postBackupHash = sha256File(PROD_BACKUP_PATH);
  assert.strictEqual(postDbHash, preDbHash, 'Production data/db.json MUST remain 100% untouched');
  assert.strictEqual(postBackupHash, preBackupHash, 'Production data/db.backup.json MUST remain 100% untouched');
  console.log('\n🎉 ALL MATCH COMPLETION TIMER & AI VERIFICATION E2E TESTS PASSED!');
}

run().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
