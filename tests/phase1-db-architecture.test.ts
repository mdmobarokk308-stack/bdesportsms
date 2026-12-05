process.env.NODE_ENV = 'test';

import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

import {
  resolveAppEnvironment,
  resolveAppEnvironmentPaths,
  inspectStorageDurability,
} from '../src/server/dbEnvironment';
import {
  validateDBStructure,
  validateFinancialIntegrity,
  atomicWriteFileSync,
  sha256Hex,
} from '../src/server/dbPersistence';
import {
  PersistenceRecoveryJournal,
  CommitStatus,
} from '../src/server/persistenceRecoveryJournal';
import { createPersistenceRuntime } from '../src/server/persistenceRuntime';
import { ensureEvidenceStorageDir, EVIDENCE_STORAGE_DIR } from '../src/server/tournamentEngine';
import { createApiRouter } from '../src/server/apiRouter';
import {
  initializeProductionPersistence,
  resetProductionPersistenceForTest,
  ensureNonProductionDBInitialized,
  FatalStartupError,
  setDBMemory,
  getDBMemory,
  saveDBAsync,
  executeNonFinancialMutation,
  executeFinancialMutation,
  processMatchLifecycleTransitions,
  startServer,
} from '../server';

function makeSandbox(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSandbox(dir: string): void {
  if (dir && fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function buildRealisticDBSnapshot(versionTag: string) {
  return {
    users: [
      {
        id: 'u-real-1',
        username: 'player_alpha',
        email: 'alpha@example.com',
        phone: '01711111111',
        passwordHash: 'scrypt:test-placeholder-hash',
        balance: 700,
        diamondBalance: 250,
        referredBy: 'u-ref-0',
        referrerId: 'u-ref-0',
        referralRewardPaid: true,
        createdAt: 1700000000000,
        lastLogin: 1700001000000,
      },
    ],
    sessions: [],
    adminSessions: [],
    securityState: { failedAttemptsCount: 0, lockoutUntilTime: 0, blockedAttacksCount: 0 },
    settings: {
      bkashNumber: '01612456053',
      nagadNumber: '01612456053',
      rocketNumber: '01612456053',
      telegramLink: 'https://t.me/bdesportsms',
      apkDownloadUrl: '',
      adminPin: '7788',
      noticeText: `Notice ${versionTag}`,
    },
    notice: { enabled: true, title: 'Live Notice', content: ['Rule 1'] },
    matches: [
      {
        id: `m-${versionTag}`,
        title: `Championship ${versionTag}`,
        category: 'clash_squad',
        entryType: 'Squad',
        entryFee: 50,
        winPrize: 200,
        totalSlots: 8,
        joinedPlayers: [{ slot: 1, userId: 'u-real-1', username: 'player_alpha', ign: 'ALPHA', uid: '12345678' }],
        status: 'completed',
        prizeDistributed: true,
      },
    ],
    transactions: [
      {
        id: `tx-dep-${versionTag}`,
        type: 'deposit',
        method: 'bKash',
        canonicalTrxId: `BKS${versionTag.toUpperCase()}01`,
        amount: 500,
        userId: 'u-real-1',
        status: 'approved',
        date: '2026-11-19 00:00:00',
        description: 'Wallet deposit',
      },
      {
        id: `tx-prize-${versionTag}`,
        type: 'match_prize',
        trxId: `AWARD-m-${versionTag}-v1-u-real-1`,
        amount: 200,
        userId: 'u-real-1',
        status: 'approved',
        date: '2026-11-19 01:00:00',
        description: 'Match prize',
      },
    ],
    prizeAwards: [
      {
        awardId: `AWARD-m-${versionTag}-v1-u-real-1`,
        matchId: `m-${versionTag}`,
        userId: 'u-real-1',
        username: 'player_alpha',
        rank: 1,
        amount: 200,
        distributedAt: 1700002000000,
        status: 'PAID',
        ledgerTrxId: `tx-prize-${versionTag}`,
      },
    ],
    tournamentSubmissions: [
      {
        id: `sub-${versionTag}`,
        matchId: `m-${versionTag}`,
        userId: 'u-real-1',
        username: 'player_alpha',
        userIgn: 'ALPHA',
        userUid: '12345678',
        files: [],
        submittedAt: 1700001500000,
        status: 'APPROVED',
      },
    ],
    tournamentAuditLogs: [],
    notifications: [
      {
        id: `notif-${versionTag}`,
        userId: 'u-real-1',
        title: 'Prize Credited',
        message: 'You won ৳200',
        timestamp: 'just now',
        read: false,
      },
    ],
    banners: [],
    vouchers: [{ id: 'v-1', code: 'TEST-CODE', packageCategory: '25 Diamond', addedDate: '2026-11-19', isUsed: false }],
    mfsSmsRecords: [],
    topupCategories: [],
    topupProducts: [],
    topupPackages: [],
    deletedMatchIds: [],
    fcmTokens: [],
    pushSubscriptions: [],
  };
}

async function runTests() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — PHASE 1 DATABASE ARCHITECTURE & PERSISTENCE SUITE');
  console.log('=====================================================================\n');

  const prodFilePath = path.resolve(process.cwd(), 'data/db.json');
  const prodBackupPath = path.resolve(process.cwd(), 'data/db.backup.json');
  const prodExistsBefore = fs.existsSync(prodFilePath);
  const prodBackupExistsBefore = fs.existsSync(prodBackupPath);
  const rootSandbox = makeSandbox('bdesports-phase1-db-');

  let passed = 0;
  let total = 0;

  try {
    // -----------------------------------------------------------------------
    // TEST 1: Strict Environment Separation & Dev-vs-Prod Isolation
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 1] Strict Environment Separation (dev, preview, production paths never collide)');
      const fakeCwd = path.join(rootSandbox, 'env_cwd');

      const devPaths = resolveAppEnvironmentPaths({
        cwd: fakeCwd,
        env: { NODE_ENV: 'development' },
        argv: ['node', 'server.ts'],
      });
      const previewPaths = resolveAppEnvironmentPaths({
        cwd: fakeCwd,
        env: { NODE_ENV: 'development', APP_ENV: 'preview' },
        argv: ['node', 'server.ts'],
      });
      const previewUrlPaths = resolveAppEnvironmentPaths({
        cwd: fakeCwd,
        env: { NODE_ENV: 'production', APP_URL: 'https://ais-pre-abc.asia-southeast1.run.app' },
        argv: ['node', 'server.ts'],
      });
      const prodPaths = resolveAppEnvironmentPaths({
        cwd: fakeCwd,
        env: { NODE_ENV: 'production', APP_URL: 'https://bd-esports-ms.example.com' },
        argv: ['node', 'server.ts'],
      });

      assert.strictEqual(devPaths.environment, 'development');
      assert.strictEqual(devPaths.allowAutoInitMissingDb, true);
      assert.strictEqual(devPaths.primaryPath, path.join(fakeCwd, 'data', 'dev', 'db.dev.json'));

      assert.strictEqual(previewPaths.environment, 'preview');
      assert.strictEqual(previewPaths.allowAutoInitMissingDb, true);
      assert.strictEqual(previewPaths.primaryPath, path.join(fakeCwd, 'data', 'preview', 'db.preview.json'));

      assert.strictEqual(previewUrlPaths.environment, 'preview');
      assert.strictEqual(prodPaths.environment, 'production');
      assert.strictEqual(prodPaths.allowAutoInitMissingDb, false);
      assert.strictEqual(prodPaths.primaryPath, path.join(fakeCwd, 'data', 'db.json'));

      // Dev auto-init must create ONLY dev DB, NEVER prod DB
      const devInitialized = ensureNonProductionDBInitialized(devPaths, buildRealisticDBSnapshot('dev'));
      assert.strictEqual(devInitialized, true);
      assert.strictEqual(fs.existsSync(devPaths.primaryPath), true);
      assert.strictEqual(fs.existsSync(devPaths.backupPath), true);
      assert.strictEqual(fs.existsSync(prodPaths.primaryPath), false, 'Dev init MUST NEVER create prod db.json');

      // Prod ensureNonProductionDBInitialized MUST refuse and return false
      const prodAttempt = ensureNonProductionDBInitialized(prodPaths, buildRealisticDBSnapshot('prod_bad'));
      assert.strictEqual(prodAttempt, false);
      assert.strictEqual(fs.existsSync(prodPaths.primaryPath), false, 'Production must NEVER auto-init missing DB');

      console.log('  -> PASS: Dev, preview, and production storage strictly separated; prod never initialized by dev.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 2: Ephemeral Host Detection & Removal of False Remote-Mirror Bypass
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 2] Ephemeral Host Durability Detection (No False Remote-Mirror Bypass)');
      const fakeCwd = path.join(rootSandbox, 'durability_cwd');
      const prodPaths = resolveAppEnvironmentPaths({
        cwd: fakeCwd,
        env: { NODE_ENV: 'production' },
        argv: ['node', 'server.ts'],
      });

      const cloudRunNoMount = inspectStorageDurability(prodPaths, {
        NODE_ENV: 'production',
        K_SERVICE: 'bd-esports-service',
      });
      assert.strictEqual(cloudRunNoMount.platform, 'cloud_run');
      assert.strictEqual(cloudRunNoMount.isEphemeralRisk, true);
      assert.strictEqual(cloudRunNoMount.hasRemoteMirror, false);
      assert(cloudRunNoMount.warningMessage?.includes('EPHEMERAL_STORAGE_RISK'));

      // Fix 1 regression: DB_REMOTE_MIRROR_URL, GCS_PERSISTENCE_BUCKET, DB_SNAPSHOT_DIR must NOT clear isEphemeralRisk
      const renderWithMirrorVars = inspectStorageDurability(prodPaths, {
        NODE_ENV: 'production',
        RENDER: 'true',
        DB_SNAPSHOT_DIR: path.join(rootSandbox, 'mirror'),
        DB_REMOTE_MIRROR_URL: 'https://mirror.example.com/db',
        GCS_PERSISTENCE_BUCKET: 'bdesports-unverified-bucket',
      });
      assert.strictEqual(renderWithMirrorVars.platform, 'render');
      assert.strictEqual(renderWithMirrorVars.hasRemoteMirror, false);
      assert.strictEqual(renderWithMirrorVars.isEphemeralRisk, true, 'Unverified mirror env vars MUST NOT clear isEphemeralRisk');
      assert(renderWithMirrorVars.warningMessage?.includes('DB_REMOTE_MIRROR_URL'));
      assert(renderWithMirrorVars.warningMessage?.includes('GCS_PERSISTENCE_BUCKET'));

      const cloudRunWithMirrorVars = inspectStorageDurability(prodPaths, {
        NODE_ENV: 'production',
        K_SERVICE: 'bd-esports-service',
        DB_REMOTE_MIRROR_URL: 'https://mirror.example.com/db',
        GCS_PERSISTENCE_BUCKET: 'bdesports-unverified-bucket',
        DB_SNAPSHOT_DIR: '/tmp/snapshot-only',
      });
      assert.strictEqual(cloudRunWithMirrorVars.hasRemoteMirror, false);
      assert.strictEqual(cloudRunWithMirrorVars.isEphemeralRisk, true, 'Cloud Run without separate mount must remain at ephemeral risk');

      console.log('  -> PASS: False remote-mirror durability bypass removed; unverified vars never mark storage durable.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 3: Production Fail-Closed Defaults (Ephemeral Block, Standalone Auth, Missing DB)
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 3] Production Process Fails Closed By Default on Ephemeral Storage, Missing Peer Config, & Missing DB');

      // Sub-test 3a (Fix 4): Production without PEER_TARGETS and without explicit ALLOW_STANDALONE_PRODUCTION=true MUST fail
      const noPeerCwd = path.join(rootSandbox, 'prod_no_peer_cwd');
      fs.mkdirSync(noPeerCwd, { recursive: true });
      let noPeerExit = false;
      let noPeerOutput = '';
      try {
        execFileSync('npx', ['tsx', path.join(process.cwd(), 'server.ts')], {
          cwd: noPeerCwd,
          env: {
            ...process.env,
            NODE_ENV: 'production',
            APP_URL: 'https://bd-esports-ms.example.com',
            PEER_TARGETS: '',
            ALLOW_STANDALONE_PRODUCTION: '',
            PERSISTENT_DATA_DIR: path.join(rootSandbox, 'prod_no_peer_data'),
            PORT: '0',
          },
          timeout: 15000,
          stdio: 'pipe',
        });
      } catch (err: any) {
        noPeerExit = err.status !== 0;
        noPeerOutput = `${err.stdout?.toString() || ''}\n${err.stderr?.toString() || ''}`;
      }
      assert.strictEqual(noPeerExit, true, 'Production without PEER_TARGETS or ALLOW_STANDALONE_PRODUCTION=true must exit non-zero');
      assert(
        noPeerOutput.includes('Missing or empty PEER_TARGETS in production environment'),
        `Expected peer config failure message, got: ${noPeerOutput.slice(0, 400)}`
      );
      // Fix 3 check: failed prod startup must NOT create <cwd>/data or data/evidence
      assert.strictEqual(fs.existsSync(path.join(noPeerCwd, 'data')), false, 'Failed startup must NOT create cwd/data');

      // Sub-test 3b (Fix 1 & Fix 2): Ephemeral host halts BY DEFAULT (without REQUIRE_DURABLE_STORAGE=true) even if mirror env vars are set
      const ephemeralCwd = path.join(rootSandbox, 'prod_ephemeral_cwd');
      const ephemeralSandbox = path.join(rootSandbox, 'prod_ephemeral_blocked');
      fs.mkdirSync(ephemeralCwd, { recursive: true });
      fs.mkdirSync(ephemeralSandbox, { recursive: true });
      let blockedExit = false;
      let blockedOutput = '';
      try {
        execFileSync('npx', ['tsx', path.join(process.cwd(), 'server.ts')], {
          cwd: ephemeralCwd,
          env: {
            ...process.env,
            NODE_ENV: 'production',
            K_SERVICE: 'bd-esports-prod',
            APP_URL: 'https://bd-esports-ms.example.com',
            REQUIRE_DURABLE_STORAGE: '',
            PERSISTENT_DATA_DIR: ephemeralSandbox,
            DB_SNAPSHOT_DIR: path.join(rootSandbox, 'fake_snapshot_dir'),
            DB_REMOTE_MIRROR_URL: 'https://mirror.example.com/db',
            GCS_PERSISTENCE_BUCKET: 'fake-gcs-bucket',
            ALLOW_STANDALONE_PRODUCTION: 'true',
            PORT: '0',
          },
          timeout: 15000,
          stdio: 'pipe',
        });
      } catch (err: any) {
        blockedExit = err.status !== 0;
        blockedOutput = `${err.stdout?.toString() || ''}\n${err.stderr?.toString() || ''}`;
      }
      assert.strictEqual(blockedExit, true, 'Production on ephemeral disk MUST fail closed by default');
      assert(
        blockedOutput.includes('EPHEMERAL_STORAGE_BLOCKED'),
        `Expected EPHEMERAL_STORAGE_BLOCKED by default, got: ${blockedOutput.slice(0, 400)}`
      );
      assert.strictEqual(fs.existsSync(path.join(ephemeralCwd, 'data')), false, 'Ephemeral blocked startup must NOT create cwd/data');

      // Sub-test 3c: On non-cloud host with explicit non-/tmp PERSISTENT_DATA_DIR + ALLOW_STANDALONE_PRODUCTION=true, production reaches BOTH_DB_FILES_MISSING fail-closed check
      const nonTmpParent = fs.existsSync('/var/tmp') ? '/var/tmp' : os.homedir();
      const prodSandbox = fs.mkdtempSync(path.join(nonTmpParent, 'bdesports-phase1-failclosed-'));
      const prodCwd = path.join(rootSandbox, 'prod_missing_db_cwd');
      fs.mkdirSync(prodCwd, { recursive: true });

      let exitedNonZero = false;
      let outputStr = '';
      try {
        try {
          execFileSync('npx', ['tsx', path.join(process.cwd(), 'server.ts')], {
            cwd: prodCwd,
            env: {
              ...process.env,
              NODE_ENV: 'production',
              K_SERVICE: '',
              K_REVISION: '',
              RENDER: '',
              RENDER_SERVICE_ID: '',
              RENDER_INSTANCE_ID: '',
              APP_URL: 'https://bd-esports-ms.example.com',
              PERSISTENT_DATA_DIR: prodSandbox,
              REQUIRE_DURABLE_STORAGE: '',
              ALLOW_STANDALONE_PRODUCTION: 'true',
              PORT: '0',
            },
            timeout: 15000,
            stdio: 'pipe',
          });
        } catch (err: any) {
          exitedNonZero = err.status !== 0;
          outputStr = `${err.stdout?.toString() || ''}\n${err.stderr?.toString() || ''}`;
        }

        assert.strictEqual(exitedNonZero, true, 'Production server must exit non-zero when DB files are missing');
        assert(
          outputStr.includes('BOTH_DB_FILES_MISSING'),
          `Expected BOTH_DB_FILES_MISSING in output, got: ${outputStr.slice(0, 400)}`
        );
        assert.strictEqual(fs.existsSync(path.join(prodSandbox, 'db.json')), false, 'Production must NOT create empty db.json');
        assert.strictEqual(fs.existsSync(path.join(prodSandbox, 'db.backup.json')), false, 'Production must NOT create empty db.backup.json');
        assert.strictEqual(fs.existsSync(path.join(prodCwd, 'data')), false, 'Missing DB exit must NOT create cwd/data or data/evidence');
      } finally {
        rmSandbox(prodSandbox);
      }

      console.log('  -> PASS: Production halted fail-closed on missing peer auth, ephemeral storage (default), and missing DB.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 4: Server Restart Persistence & Snapshot Mirroring
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 4] Multi-Restart Persistence Across Shutdown & Startup Cycles + Mirror Sync');
      const restartDir = path.join(rootSandbox, 'restart_cycle');
      const mirrorDir = path.join(rootSandbox, 'restart_mirror');
      fs.mkdirSync(restartDir, { recursive: true });
      const pPath = path.join(restartDir, 'db.json');
      const bPath = path.join(restartDir, 'db.backup.json');

      const v1Data = buildRealisticDBSnapshot('v1');
      atomicWriteFileSync(pPath, JSON.stringify(v1Data, null, 2));
      atomicWriteFileSync(bPath, JSON.stringify(v1Data, null, 2));

      const boot1 = initializeProductionPersistence({
        primaryPath: pPath,
        backupPath: bPath,
        journalDir: restartDir,
        quarantineDir: restartDir,
        isTest: true,
        onCommitSuccess: async (_d, content) => {
          fs.mkdirSync(mirrorDir, { recursive: true });
          atomicWriteFileSync(path.join(mirrorDir, 'db.snapshot.json'), content);
        },
      });
      setDBMemory(boot1.data);

      // Mutate wallet/transaction/match state & save durably via saveDBAsync
      const updated = buildRealisticDBSnapshot('v2');
      updated.users[0].balance = 999;
      setDBMemory(updated);
      await saveDBAsync();
      await resetProductionPersistenceForTest();

      // Verify mirror file created & matching SHA-256
      const pSha = sha256Hex(fs.readFileSync(pPath, 'utf-8'));
      const bSha = sha256Hex(fs.readFileSync(bPath, 'utf-8'));
      const mSha = sha256Hex(fs.readFileSync(path.join(mirrorDir, 'db.snapshot.json'), 'utf-8'));
      assert.strictEqual(pSha, bSha);
      assert.strictEqual(pSha, mSha);

      // Simulate restart #2 -> load from disk again
      const boot2 = initializeProductionPersistence({
        primaryPath: pPath,
        backupPath: bPath,
        journalDir: restartDir,
        quarantineDir: restartDir,
        isTest: true,
      });
      assert.strictEqual(boot2.data.users[0].balance, 999);
      assert.strictEqual(boot2.data.prizeAwards[0].awardId, 'AWARD-m-v2-v1-u-real-1');
      assert.strictEqual(boot2.data.tournamentSubmissions[0].id, 'sub-v2');
      assert.strictEqual(boot2.data.notifications[0].id, 'notif-v2');
      await resetProductionPersistenceForTest();

      console.log('  -> PASS: All users, wallets, transactions, matches, evidence, referrals, and notifications survived restart.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 5: Interrupted Write Recovery (INIT Rollback & PRIMARY_DONE Forward Repair)
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 5] Interrupted Writes via Recovery Journal (INIT rollback & PRIMARY_DONE forward repair)');
      // 5a: Interrupted at INIT after partial/corrupt or mismatched primary while backup matches previousChecksum
      const initCrashDir = path.join(rootSandbox, 'crash_init');
      fs.mkdirSync(initCrashDir, { recursive: true });
      const pPathA = path.join(initCrashDir, 'db.json');
      const bPathA = path.join(initCrashDir, 'db.backup.json');
      const v1 = buildRealisticDBSnapshot('v1_safe');
      const v2 = buildRealisticDBSnapshot('v2_interrupted');
      const v1Raw = JSON.stringify(v1, null, 2);
      const v1Hash = sha256Hex(v1Raw);

      atomicWriteFileSync(pPathA, '{CORRUPT_MID_WRITE');
      atomicWriteFileSync(bPathA, v1Raw);

      const journalA = new PersistenceRecoveryJournal(initCrashDir);
      await journalA.writeIntent('commit-init-1', v2, v1Hash);

      const runtimeA = createPersistenceRuntime({
        primaryPath: pPathA,
        backupPath: bPathA,
        journalDir: initCrashDir,
        quarantineDir: initCrashDir,
        validateSchema: validateDBStructure,
        strictCorruptJournal: true,
        checkFileParityWhenNoJournal: true,
        isTest: true,
      });
      const recA = runtimeA.initializeSync();
      assert.strictEqual(recA.recovered, true);
      assert.strictEqual(recA.recoveredFrom, 'backup');
      assert.strictEqual(recA.journalRecovery, 'ROLLBACK_TO_BACKUP');
      assert.strictEqual(recA.data.matches[0].id, 'm-v1_safe');
      assert.strictEqual(sha256Hex(fs.readFileSync(pPathA, 'utf-8')), v1Hash);
      assert.strictEqual(fs.existsSync(journalA.getJournalPath()), false);

      // 5b: Interrupted at PRIMARY_DONE (primary has v2, backup still has v1) -> forward-repair backup
      const pdCrashDir = path.join(rootSandbox, 'crash_primary_done');
      fs.mkdirSync(pdCrashDir, { recursive: true });
      const pPathB = path.join(pdCrashDir, 'db.json');
      const bPathB = path.join(pdCrashDir, 'db.backup.json');
      const v2Raw = JSON.stringify(v2, null, 2);
      const v2Hash = sha256Hex(v2Raw);

      atomicWriteFileSync(pPathB, v2Raw);
      atomicWriteFileSync(bPathB, v1Raw);

      const journalB = new PersistenceRecoveryJournal(pdCrashDir);
      await journalB.writeIntent('commit-pd-1', v2, v1Hash);
      await journalB.updateStatus(CommitStatus.PRIMARY_DONE);

      const runtimeB = createPersistenceRuntime({
        primaryPath: pPathB,
        backupPath: bPathB,
        journalDir: pdCrashDir,
        quarantineDir: pdCrashDir,
        validateSchema: validateDBStructure,
        strictCorruptJournal: true,
        checkFileParityWhenNoJournal: true,
        isTest: true,
      });
      const recB = runtimeB.initializeSync();
      assert.strictEqual(recB.recovered, true);
      assert.strictEqual(recB.recoveredFrom, 'primary');
      assert.strictEqual(recB.journalRecovery, 'RECOVER_FROM_PRIMARY');
      assert.strictEqual(recB.data.matches[0].id, 'm-v2_interrupted');
      assert.strictEqual(sha256Hex(fs.readFileSync(bPathB, 'utf-8')), v2Hash);
      assert.strictEqual(fs.existsSync(journalB.getJournalPath()), false);

      console.log('  -> PASS: Journal crash recovery accurately rolled back INIT and forward-repaired PRIMARY_DONE.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 6: Corrupt Journal & Corrupt DB Fail-Closed Protection
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 6] Corrupt Recovery Journal & Dual Corruption Fail Closed Without Resetting Data');
      const cjDir = path.join(rootSandbox, 'corrupt_journal');
      fs.mkdirSync(cjDir, { recursive: true });
      const pPath = path.join(cjDir, 'db.json');
      const bPath = path.join(cjDir, 'db.backup.json');
      const validRaw = JSON.stringify(buildRealisticDBSnapshot('cj'), null, 2);
      atomicWriteFileSync(pPath, validRaw);
      atomicWriteFileSync(bPath, validRaw);
      fs.writeFileSync(path.join(cjDir, '.persistence_journal.json'), '{MALFORMED_JOURNAL');

      let threwCorruptJournal = false;
      try {
        initializeProductionPersistence({
          primaryPath: pPath,
          backupPath: bPath,
          journalDir: cjDir,
          quarantineDir: cjDir,
          isTest: true,
        });
      } catch (err: any) {
        if (err instanceof FatalStartupError && err.code === 'CORRUPT_RECOVERY_JOURNAL') {
          threwCorruptJournal = true;
        }
      }
      assert.strictEqual(threwCorruptJournal, true, 'Must throw CORRUPT_RECOVERY_JOURNAL fail-closed');
      assert.strictEqual(fs.readFileSync(pPath, 'utf-8'), validRaw, 'Valid primary must never be overwritten');
      assert.strictEqual(fs.readFileSync(bPath, 'utf-8'), validRaw, 'Valid backup must never be overwritten');

      console.log('  -> PASS: Corrupt journal halted fail-closed and preserved existing files.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 7: Duplicate Financial Transaction & Prize Award Rejection
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 7] Duplicate Financial Transaction & Prize Award Prevention');
      const dupPrize = buildRealisticDBSnapshot('dup1');
      dupPrize.prizeAwards.push({ ...dupPrize.prizeAwards[0] });
      const resAwardDup = validateFinancialIntegrity(dupPrize);
      assert.strictEqual(resAwardDup.valid, false);
      assert(resAwardDup.error?.includes('Duplicate prizeAwards.awardId'));

      const dupLedger = buildRealisticDBSnapshot('dup2');
      dupLedger.transactions.push({ ...dupLedger.transactions[1], id: 'tx-prize-dup-different-id' });
      const resLedgerDup = validateFinancialIntegrity(dupLedger);
      assert.strictEqual(resLedgerDup.valid, false);
      assert(resLedgerDup.error?.includes('Duplicate prize award ledger trxId'));

      const dupDeposit = buildRealisticDBSnapshot('dup3');
      dupDeposit.transactions.push({ ...dupDeposit.transactions[0], id: 'tx-dep-second-id' });
      const resDepositDup = validateFinancialIntegrity(dupDeposit);
      assert.strictEqual(resDepositDup.valid, false);
      assert(resDepositDup.error?.includes('Duplicate approved deposit TrxID'));

      // Verify saveDBAsync rejects invalid duplicate financial mutation
      const dupSaveDir = path.join(rootSandbox, 'dup_save');
      fs.mkdirSync(dupSaveDir, { recursive: true });
      const dpPath = path.join(dupSaveDir, 'db.json');
      const dbPath = path.join(dupSaveDir, 'db.backup.json');
      const cleanSnapshot = buildRealisticDBSnapshot('clean');
      atomicWriteFileSync(dpPath, JSON.stringify(cleanSnapshot, null, 2));
      atomicWriteFileSync(dbPath, JSON.stringify(cleanSnapshot, null, 2));
      const cleanHash = sha256Hex(fs.readFileSync(dpPath, 'utf-8'));

      initializeProductionPersistence({
        primaryPath: dpPath,
        backupPath: dbPath,
        journalDir: dupSaveDir,
        quarantineDir: dupSaveDir,
        isTest: true,
      });
      setDBMemory(dupPrize as any);
      let rejectedSave = false;
      try {
        await saveDBAsync();
      } catch (err: any) {
        if (err?.message?.includes('FINANCIAL_INTEGRITY_VIOLATION')) {
          rejectedSave = true;
        }
      }
      await resetProductionPersistenceForTest();
      assert.strictEqual(rejectedSave, true, 'saveDBAsync must reject duplicate prize/financial transactions');
      assert.strictEqual(sha256Hex(fs.readFileSync(dpPath, 'utf-8')), cleanHash, 'Disk files must remain unchanged');

      console.log('  -> PASS: Duplicate prizeAwards, duplicate prize ledger payouts, and duplicate deposits blocked.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 9 (Fix 3 & Fix 5): Lazy Evidence Dir Creation & Quarantined Legacy apiRouter
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 9] Module Import Has Zero Top-Level data/ Side Effects & Legacy apiRouter Quarantined');
      const importCwd = path.join(rootSandbox, 'import_only_cwd');
      fs.mkdirSync(importCwd, { recursive: true });
      execFileSync(
        'npx',
        [
          'tsx',
          '-e',
          `import ${JSON.stringify(path.join(process.cwd(), 'src/server/tournamentEngine.ts'))}; import ${JSON.stringify(path.join(process.cwd(), 'src/server/apiRouter.ts'))}; import ${JSON.stringify(path.join(process.cwd(), 'server.ts'))};`,
        ],
        {
          cwd: importCwd,
          env: { ...process.env, NODE_ENV: 'test' },
          timeout: 15000,
          stdio: 'pipe',
        }
      );
      assert.strictEqual(fs.existsSync(path.join(importCwd, 'data')), false, 'Importing modules must NOT create data/ directory');
      assert.strictEqual(
        fs.existsSync(path.join(importCwd, 'data', 'evidence')),
        false,
        'Importing modules must NOT create data/evidence/ directory'
      );

      // Verify createApiRouter() fails closed with LEGACY_API_ROUTER_QUARANTINED
      let threwQuarantine = false;
      try {
        (createApiRouter as any)();
      } catch (err: any) {
        if (String(err?.message || '').includes('LEGACY_API_ROUTER_QUARANTINED')) {
          threwQuarantine = true;
        }
      }
      assert.strictEqual(threwQuarantine, true, 'Quarantined createApiRouter() must throw LEGACY_API_ROUTER_QUARANTINED');
      assert.strictEqual(typeof ensureEvidenceStorageDir, 'function');
      assert(EVIDENCE_STORAGE_DIR.endsWith(path.sep + 'evidence'));
      assert.strictEqual(EVIDENCE_STORAGE_DIR, resolveAppEnvironmentPaths().evidenceDir);

      console.log('  -> PASS: Zero top-level data/ or data/evidence/ directory side effects and apiRouter safely quarantined.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 10 (Fix 6): Non-Financial Rollback Helper + Live HTTP Route Rollback + Financial Rollback Preservation
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 10] Non-Financial Mutation Rollback, Route Rollback & Financial Rollback Preservation');
      const rbDir = path.join(rootSandbox, 'rollback_routes');
      const backupSubdir = path.join(rbDir, 'bak_dir');
      fs.mkdirSync(backupSubdir, { recursive: true });
      const pPath = path.join(rbDir, 'db.json');
      const bPath = path.join(backupSubdir, 'db.backup.json');

      const seed = buildRealisticDBSnapshot('rb') as any;
      seed.matches[0].status = 'ongoing';
      seed.matches[0].prizeDistributed = false;
      seed.matches[0].matchLifecycleStatus = 'STARTED';
      seed.matches[0].autoEndAt = Date.now() - 5000;
      seed.matches[0].estimatedDurationMinutes = 10;
      seed.sessions = [
        {
          token: 'usr_rollback_test_tok',
          userId: 'u-real-1',
          username: 'player_alpha',
          createdAt: Date.now() - 1000,
          expiresAt: Date.now() + 86400000,
        },
      ];
      seed.adminSessions = [
        {
          token: 'adm_rollback_owner_tok',
          role: 'owner',
          createdAt: Date.now() - 1000,
          expiresAt: Date.now() + 86400000,
        },
      ];
      const seedRaw = JSON.stringify(seed, null, 2);
      atomicWriteFileSync(pPath, seedRaw);
      atomicWriteFileSync(bPath, seedRaw);

      initializeProductionPersistence({
        primaryPath: pPath,
        backupPath: bPath,
        journalDir: rbDir,
        quarantineDir: rbDir,
        compensateOnBackupFailure: true,
        isTest: true,
      });
      setDBMemory(JSON.parse(seedRaw));

      // Induce deterministic disk failure during backup write (replacing backupSubdir with a file causes ENOTDIR -> backup fails -> atomicPersist compensates & rejects)
      const induceSaveFailure = () => {
        if (fs.existsSync(backupSubdir)) {
          fs.rmSync(backupSubdir, { recursive: true, force: true });
          fs.writeFileSync(backupSubdir, 'blocked');
        }
      };
      const restoreBackupDir = () => {
        if (fs.existsSync(backupSubdir) && !fs.statSync(backupSubdir).isDirectory()) {
          fs.rmSync(backupSubdir, { force: true });
        }
        fs.mkdirSync(backupSubdir, { recursive: true });
        atomicWriteFileSync(bPath, fs.readFileSync(pPath, 'utf-8'));
      };

      // 10a: executeNonFinancialMutation commits cleanly when disk works, rolls back when save fails
      let rbHookCalled = false;
      await executeNonFinancialMutation(
        ['settings'],
        () => {
          getDBMemory().settings.noticeText = 'Committed Notice';
        },
        () => {
          rbHookCalled = true;
        }
      );
      assert.strictEqual(rbHookCalled, false);
      assert.strictEqual(getDBMemory().settings.noticeText, 'Committed Notice');

      induceSaveFailure();
      let helperFailed = false;
      try {
        await executeNonFinancialMutation(
          ['settings', 'notifications'],
          () => {
            getDBMemory().settings.noticeText = 'Failed Notice Should Rollback';
            getDBMemory().notifications.unshift({ id: 'notif-bad', title: 'Bad', message: 'Bad', timestamp: 'now', read: false });
          },
          () => {
            rbHookCalled = true;
          }
        );
      } catch {
        helperFailed = true;
      }
      assert.strictEqual(helperFailed, true, 'executeNonFinancialMutation must propagate saveDBAsync error');
      assert.strictEqual(rbHookCalled, true, 'onRollback hook must run when saveDBAsync fails');
      assert.strictEqual(getDBMemory().settings.noticeText, 'Committed Notice', 'settings must roll back to committed value');
      assert.strictEqual(
        getDBMemory().notifications.some((n: any) => n.id === 'notif-bad'),
        false,
        'notifications must roll back when saveDBAsync fails'
      );

      // 10b: processMatchLifecycleTransitions rolls back match status / audit / notifications on saveDBAsync failure
      let lifecycleFailed = false;
      try {
        await processMatchLifecycleTransitions(Date.now());
      } catch {
        lifecycleFailed = true;
      }
      assert.strictEqual(lifecycleFailed, true, 'processMatchLifecycleTransitions must propagate save failure');
      assert.strictEqual(getDBMemory().matches[0].matchLifecycleStatus, 'STARTED', 'Match lifecycle status must roll back');
      assert.strictEqual((getDBMemory().tournamentAuditLogs || []).length, 0, 'Lifecycle audit log must roll back');

      // 10c: Real Express HTTP non-financial routes roll back cleanly on save failure
      const server = await startServer(0);
      const addr = server.address() as any;
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      try {
        // Profile update failure rollback
        const profileRes = await fetch(`${baseUrl}/api/auth/profile`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer usr_rollback_test_tok',
          },
          body: JSON.stringify({ email: 'mutated@example.com', username: 'hacked_name' }),
        });
        assert.strictEqual(profileRes.status, 500);
        assert.strictEqual(getDBMemory().users[0].email, 'alpha@example.com', 'User email must roll back on save failure');
        assert.strictEqual(getDBMemory().users[0].username, 'player_alpha', 'Username must roll back on save failure');

        // Ban user failure rollback (status + bannedEmails + session revocation + audit)
        const banRes = await fetch(`${baseUrl}/api/admin/users/u-real-1/ban`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer adm_rollback_owner_tok',
          },
          body: JSON.stringify({ reason: 'Test ban failure' }),
        });
        assert.strictEqual(banRes.status, 500);
        assert.strictEqual(getDBMemory().users[0].status, undefined);
        assert.notStrictEqual((getDBMemory().users[0] as any).isBanned, true, 'isBanned must roll back on save failure');
        assert.strictEqual((getDBMemory().sessions || []).some((s: any) => s.token === 'usr_rollback_test_tok'), true, 'Revoked session must roll back');
        assert.strictEqual(((getDBMemory() as any).adminAuditLogs || []).length, 0, 'Admin audit log must roll back');

        // Rotate MFS secret failure rollback
        const rotateRes = await fetch(`${baseUrl}/api/admin/mfs-sms/rotate-secret`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer adm_rollback_owner_tok',
          },
          body: JSON.stringify({}),
        });
        assert.strictEqual(rotateRes.status, 500);
        assert.strictEqual(getDBMemory().settings.mfsWebhookSecret, undefined, 'mfsWebhookSecret must roll back');

        // Disqualify player failure rollback
        const dqRes = await fetch(`${baseUrl}/api/matches/m-rb/disqualify-player`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer adm_rollback_owner_tok',
          },
          body: JSON.stringify({ userId: 'u-real-1', reason: 'Rollback test' }),
        });
        assert.strictEqual(dqRes.status, 500);
        assert.strictEqual(getDBMemory().matches[0].disqualifiedPlayers, undefined, 'disqualifiedPlayers must roll back');
        assert.strictEqual((getDBMemory().tournamentSubmissions || [])[0].status, 'APPROVED', 'submission status must roll back');

        // Financial rollback still works identically via executeFinancialMutation
        const prevBalance = getDBMemory().users[0].balance;
        const prevTxnCount = getDBMemory().transactions.length;
        let finFailed = false;
        try {
          await executeFinancialMutation('u-real-1', () => {
            getDBMemory().transactions.unshift({
              id: 'tx-fin-rb',
              type: 'withdraw',
              amount: 100,
              userId: 'u-real-1',
              status: 'approved',
              date: '2026-11-19',
              description: 'Rollback test withdraw',
            });
          });
        } catch {
          finFailed = true;
        }
        assert.strictEqual(finFailed, true, 'executeFinancialMutation must throw when save fails');
        assert.strictEqual(getDBMemory().transactions.length, prevTxnCount, 'Financial transaction must roll back');
        assert.strictEqual(getDBMemory().users[0].balance, prevBalance, 'User balance must roll back');

        // Restore disk directory & verify clean save still works afterward
        restoreBackupDir();
        const okProfileRes = await fetch(`${baseUrl}/api/auth/profile`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer usr_rollback_test_tok',
          },
          body: JSON.stringify({ freeFireIgn: 'UPDATED_ALPHA' }),
        });
        assert.strictEqual(okProfileRes.status, 200);
        assert.strictEqual((getDBMemory().users[0] as any).freeFireIgn, 'UPDATED_ALPHA');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await resetProductionPersistenceForTest();
      }

      console.log('  -> PASS: Non-financial routes, lifecycle transitions, and financial mutations all rolled back cleanly on save failure.');
      passed++;
    }

    // -----------------------------------------------------------------------
    // TEST 8: Verify Zero Untouched / Unwanted Production DB Artifacts
    // -----------------------------------------------------------------------
    total++;
    {
      console.log('[TEST 8] Production Zero-Touch Verification');
      assert.strictEqual(fs.existsSync(prodFilePath), prodExistsBefore, 'Production db.json existence must not change');
      assert.strictEqual(
        fs.existsSync(prodBackupPath),
        prodBackupExistsBefore,
        'Production db.backup.json existence must not change'
      );
      assert.strictEqual(
        fs.existsSync(path.resolve(process.cwd(), 'data/evidence')),
        false,
        'Test run must not create data/evidence/ in workspace'
      );
      console.log('  -> PASS: Zero unauthorized writes to production storage.');
      passed++;
    }

    console.log(`\n=====================================================================`);
    console.log(`PHASE 1 DB ARCHITECTURE TEST RESULTS: ${passed}/${total} TESTS PASSED (100%)`);
    console.log(`=====================================================================\n`);
  } finally {
    await resetProductionPersistenceForTest().catch(() => {});
    rmSandbox(rootSandbox);
  }
}

runTests().catch((err) => {
  console.error('❌ PHASE 1 DB TEST SUITE FAILED:', err);
  process.exit(1);
});
