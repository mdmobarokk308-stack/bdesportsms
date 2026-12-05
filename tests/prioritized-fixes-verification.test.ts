/**
 * BD ESPORTS MS — PRIORITIZED BUG FIX & FEATURE COMPLETION VERIFICATION SUITE
 *
 * Uses isolated temp PersistenceRuntime (never touches data/db.json or data/db.backup.json)
 * and boots real Express server on port 0 via startServer(0).
 */

import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import {
  parseVoucherInputText,
  autoFulfillOrderFromVault,
} from '../src/utils/voucherMatcher';
import { sanitizeSettingsForStorage, DEFAULT_SETTINGS } from '../src/api';

const PROD_DB_PATH = path.resolve('data/db.json');
const PROD_BACKUP_PATH = path.resolve('data/db.backup.json');

function sha256File(p: string): string | null {
  if (!fs.existsSync(p)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

const preDbHash = sha256File(PROD_DB_PATH);
const preBackupHash = sha256File(PROD_BACKUP_PATH);
assert.strictEqual(preDbHash, preBackupHash, 'Production DB & backup must match before tests');

async function reqJson(
  baseUrl: string,
  route: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
) {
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

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdesports_prioritized_fixes_'));
  const primaryPath = path.join(tempDir, 'db.json');
  const backupPath = path.join(tempDir, 'db.backup.json');
  const journalDir = path.join(tempDir, 'journal');

  const { createPersistenceRuntime } = await import('../src/server/persistenceRuntime');
  const runtime = createPersistenceRuntime({ primaryPath, backupPath, journalDir });

  const serverMod = await import('../server');
  const { setPersistenceRuntimeForTest, setDBMemory, getDBMemory, startServer } = serverMod;

  setPersistenceRuntimeForTest(runtime);

  const cleanDb: any = {
    users: [],
    sessions: [],
    adminSessions: [],
    matches: [],
    transactions: [],
    notifications: [],
    scheduledNotifications: [],
    pushSubscriptions: [],
    mfsSmsRecords: [],
    topupPackages: [
      { id: 'bd_25', categoryId: 'idcode_bd', name: '25 Diamond', diamondAmount: 25, price: 20, isOutOfStock: false },
      { id: 'bd_115', categoryId: 'idcode_bd', name: '115 Diamond', diamondAmount: 115, price: 78, isOutOfStock: false },
    ],
    topupCategories: [
      { id: 'idcode_bd', title: 'BD UID TOPUP', subtitle: 'Instant', isActive: true, order: 1 },
    ],
    topupProducts: [],
    banners: [],
    vouchers: [],
    cms: { menus: [], pages: [], sliders: [], popups: [] },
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
      bkashNumber: '01711112222',
      nagadNumber: '01811112222',
      rocketNumber: '01911112222',
      upayNumber: '01611112222',
      tournamentBkashNumber: '01711112222',
      tournamentNagadNumber: '01811112222',
      tournamentRocketNumber: '01911112222',
      tournamentUpayNumber: '01611112222',
      topupBkashNumber: '01612456053',
      topupNagadNumber: '01612456053',
      topupRocketNumber: '01612456053',
      topupUpayNumber: '01612456053',
    },
  };

  setDBMemory(cleanDb);
  const server = await startServer(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // -------------------------------------------------------------------------
    // 1. Voucher Matcher: parseVoucherInputText (3-4 args, addedDate/addedAt) & string auto-delivery
    // -------------------------------------------------------------------------
    console.log('1. Verifying parseVoucherInputText & autoFulfillOrderFromVault...');
    const parsedVault = parseVoucherInputText('CODE-100\nCODE-200', 'Weekly', 'Batch A', 'PIN-1\nPIN-2');
    assert.strictEqual(parsedVault.length, 2);
    assert.strictEqual(parsedVault[0].note, 'Batch A');
    assert.strictEqual(parsedVault[0].pin, 'PIN-1');
    assert.strictEqual(parsedVault[1].pin, 'PIN-2');
    assert(parsedVault[0].addedDate && parsedVault[0].addedAt, 'Both addedDate and addedAt must be populated');
    assert.strictEqual(parsedVault[0].addedDate, parsedVault[0].addedAt);

    const parsedThreeArgs = parseVoucherInputText('SOLO-VOUCHER', 'Weekly', 'Quick Note');
    assert.strictEqual(parsedThreeArgs.length, 1);
    assert.strictEqual(parsedThreeArgs[0].note, 'Quick Note');
    assert.strictEqual(parsedThreeArgs[0].pin, undefined);

    const fulfillRes = autoFulfillOrderFromVault('Weekly', '987654321', 'MS-10001', parsedVault);
    assert.strictEqual(typeof fulfillRes.deliveredVoucher, 'string', 'deliveredVoucher must be a string');
    assert(fulfillRes.deliveredVoucher?.includes('CODE-100'), 'deliveredVoucher must include matched code');
    assert(fulfillRes.deliveredVoucher?.includes('PIN-1'), 'deliveredVoucher must include matched PIN');
    assert.strictEqual(fulfillRes.updatedVault[0].isUsed, true);
    assert.strictEqual(fulfillRes.updatedVault[1].isUsed, false);

    // Login Owner + Register 2 Users
    const pinRes = await reqJson(baseUrl, '/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    assert.strictEqual(pinRes.status, 200);
    const ownerToken: string = pinRes.data.token;
    assert(ownerToken, 'Owner token required');

    const regA = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'user_alpha',
        email: 'alpha@test.local',
        phone: '01755667788',
        password: 'Password123!',
        freeFireUid: '123456789',
        freeFireIgn: 'AlphaPro',
      },
    });
    assert(regA.status === 200 || regA.status === 201);
    const tokenA: string = regA.data.token;

    const regB = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'user_bravo',
        email: 'bravo@test.local',
        phone: '01855667799',
        password: 'Password123!',
        freeFireUid: '987654321',
        freeFireIgn: 'BravoPro',
      },
    });
    assert(regB.status === 200 || regB.status === 201);
    const tokenB: string = regB.data.token;

    // -------------------------------------------------------------------------
    // 2. Top-up Package Delete / Archive / Visibility / Purchase Rejection
    // -------------------------------------------------------------------------
    console.log('2. Verifying DELETE /api/topup/packages/:id & archived package isolation...');
    const createCustomRes = await reqJson(baseUrl, '/api/topup/packages', {
      method: 'POST',
      token: ownerToken,
      body: {
        package: {
          id: 'pkg_custom_temp',
          categoryId: 'idcode_bd',
          name: '99 Custom Diamond',
          diamondAmount: 99,
          price: 65,
        },
      },
    });
    assert.strictEqual(createCustomRes.status, 200);

    // Unreferenced custom package -> hard deleted
    const delCustomRes = await reqJson(baseUrl, '/api/topup/packages/pkg_custom_temp', {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.strictEqual(delCustomRes.status, 200);
    assert.strictEqual(delCustomRes.data.archived, false);

    // Built-in package -> soft-archived
    const delBuiltInRes = await reqJson(baseUrl, '/api/topup/packages/bd_25', {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.strictEqual(delBuiltInRes.status, 200);
    assert.strictEqual(delBuiltInRes.data.archived, true);

    // Public GET must exclude archived packages and expose archivedIds
    const publicPkgs = await reqJson(baseUrl, '/api/topup/packages');
    assert.strictEqual(publicPkgs.status, 200);
    assert(!publicPkgs.data.packages.some((p: any) => p.id === 'bd_25'), 'Public catalog must hide archived package');
    assert(Array.isArray(publicPkgs.data.archivedIds) && publicPkgs.data.archivedIds.includes('bd_25'), 'Public catalog must expose archivedIds');

    // Public ?all=true WITHOUT admin token must STILL hide archived package
    const publicSpoofAll = await reqJson(baseUrl, '/api/topup/packages?all=true');
    assert(!publicSpoofAll.data.packages.some((p: any) => p.id === 'bd_25'), 'Unauthenticated ?all=true must not expose archived package');

    // Admin ?all=true MUST include archived package
    const adminAllPkgs = await reqJson(baseUrl, '/api/topup/packages?all=true', { token: ownerToken });
    assert(adminAllPkgs.data.packages.some((p: any) => p.id === 'bd_25' && p.isArchived === true), 'Admin ?all=true must show archived package');

    // Purchasing archived package must fail with HTTP 400
    const buyArchivedRes = await reqJson(baseUrl, '/api/topup/order', {
      method: 'POST',
      token: tokenA,
      body: { packageId: 'bd_25', playerUid: '123456789', paymentMethod: 'wallet' },
    });
    assert.strictEqual(buyArchivedRes.status, 400, 'Archived package purchase must be rejected');

    // -------------------------------------------------------------------------
    // 3. Concurrent Duplicate Canonical TrxID Lock Serialization
    // -------------------------------------------------------------------------
    console.log('3. Verifying concurrent duplicate canonical TrxID lock (deposit & direct topup)...');
    const [depRace1, depRace2] = await Promise.all([
      reqJson(baseUrl, '/api/transactions', {
        method: 'POST',
        token: tokenA,
        body: {
          transaction: {
            id: `TXN-RACE-A-${Date.now()}`,
            type: 'deposit',
            walletModule: 'tournament',
            method: 'bKash',
            amount: 100,
            senderNumber: '01755667788',
            trxId: 'TRX-RACE-9988',
            date: new Date().toISOString(),
          },
        },
      }),
      reqJson(baseUrl, '/api/transactions', {
        method: 'POST',
        token: tokenB,
        body: {
          transaction: {
            id: `TXN-RACE-B-${Date.now()}`,
            type: 'deposit',
            walletModule: 'tournament',
            method: 'bKash',
            amount: 100,
            senderNumber: '01855667799',
            trxId: 'trxrAcE9988',
            date: new Date().toISOString(),
          },
        },
      }),
    ]);
    const depStatuses = [depRace1.status, depRace2.status].sort((a, b) => a - b);
    assert.deepStrictEqual(depStatuses, [200, 409], `Expected [200, 409] for concurrent deposit TrxID, got ${JSON.stringify(depStatuses)}`);

    const [directRace1, directRace2] = await Promise.all([
      reqJson(baseUrl, '/api/topup/order', {
        method: 'POST',
        token: tokenA,
        body: {
          packageId: 'bd_115',
          playerUid: '123456789',
          paymentMethod: 'bkash',
          senderNumber: '01755667788',
          trxId: 'DIRECT-TRX-77',
        },
      }),
      reqJson(baseUrl, '/api/topup/order', {
        method: 'POST',
        token: tokenB,
        body: {
          packageId: 'bd_115',
          playerUid: '987654321',
          paymentMethod: 'bkash',
          senderNumber: '01855667799',
          trxId: 'directtrx77',
        },
      }),
    ]);
    const directStatuses = [directRace1.status, directRace2.status].sort((a, b) => a - b);
    assert.deepStrictEqual(directStatuses, [200, 409], `Expected [200, 409] for concurrent direct topup TrxID, got ${JSON.stringify(directStatuses)}`);

    // -------------------------------------------------------------------------
    // 4. CMS & Mail SMTP Password Security
    // -------------------------------------------------------------------------
    console.log('4. Verifying /api/cms & mailSettings.smtpPassword stripping/preservation...');
    const saveCmsRes = await reqJson(baseUrl, '/api/cms', {
      method: 'POST',
      token: ownerToken,
      body: {
        cms: {
          menus: [{ id: 'm1', label: 'Shop', slug: 'shop', visible: true, order: 1 }],
          pages: [{ id: 'p1', title: 'Rules', slug: 'rules', content: 'Be fair', active: true }],
          sliders: [{ id: 's1', title: 'Mega Offer', imageUrl: 'https://example.com/1.png', active: true, order: 1 }],
          popups: [{ id: 'pop1', title: 'Notice', description: 'Welcome', active: false }],
        },
      },
    });
    assert.strictEqual(saveCmsRes.status, 200);
    assert.strictEqual(saveCmsRes.data.cms.menus[0].label, 'Shop');

    const getCmsRes = await reqJson(baseUrl, '/api/cms');
    assert.strictEqual(getCmsRes.status, 200);
    assert.strictEqual(getCmsRes.data.cms.pages[0].slug, 'rules');

    const syncAllRes = await reqJson(baseUrl, '/api/sync-all', { token: tokenA });
    assert.strictEqual(syncAllRes.status, 200);
    assert.strictEqual(syncAllRes.data.cms.sliders[0].title, 'Mega Offer');

    // Save mailSettings with smtpPassword
    const setMailRes1 = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: ownerToken,
      body: {
        settings: {
          depositMode: 'instant',
          mailSettings: {
            smtpFromAddress: 'mail@test.local',
            smtpHostname: 'smtp.test.local',
            smtpPort: '587',
            smtpUsername: 'mailer',
            smtpPassword: 'super-secret-smtp-password',
          },
        },
      },
    });
    assert.strictEqual(setMailRes1.status, 200);
    assert.strictEqual(setMailRes1.data.settings.mailSettings.smtpPassword, undefined, 'POST /api/settings must strip smtpPassword');
    assert.strictEqual(setMailRes1.data.settings.mailSettings.hasSmtpPassword, true);

    // Update mailSettings with blank smtpPassword -> server preserves previous secret, client still doesn't see it
    const setMailRes2 = await reqJson(baseUrl, '/api/settings', {
      method: 'POST',
      token: ownerToken,
      body: {
        settings: {
          mailSettings: {
            smtpFromAddress: 'mail2@test.local',
            smtpPassword: '',
          },
        },
      },
    });
    assert.strictEqual(setMailRes2.status, 200);
    assert.strictEqual(setMailRes2.data.settings.mailSettings.smtpPassword, undefined);
    assert.strictEqual(setMailRes2.data.settings.mailSettings.hasSmtpPassword, true);
    assert.strictEqual(getDBMemory().settings.mailSettings.smtpPassword, 'super-secret-smtp-password');

    const getSettingsRes = await reqJson(baseUrl, '/api/settings');
    assert.strictEqual(getSettingsRes.data.settings.mailSettings.smtpPassword, undefined);
    assert.strictEqual(getSettingsRes.data.settings.mailSettings.hasSmtpPassword, true);

    const syncAfterMail = await reqJson(baseUrl, '/api/sync-all', { token: tokenA });
    assert.strictEqual(syncAfterMail.data.settings.mailSettings.smtpPassword, undefined);
    assert.strictEqual(syncAfterMail.data.settings.mailSettings.hasSmtpPassword, true);

    const sanitizedStorage = sanitizeSettingsForStorage({
      ...DEFAULT_SETTINGS,
      adminPin: '7788',
      moderatorPin: '1234',
      mailSettings: {
        smtpFromAddress: 'a@b.c',
        smtpPassword: 'leak-attempt-password',
        hasSmtpPassword: true,
      },
    });
    assert.strictEqual(sanitizedStorage.adminPin, '');
    assert.strictEqual(sanitizedStorage.moderatorPin, '');
    assert.strictEqual(sanitizedStorage.mailSettings?.smtpPassword, undefined);

    // -------------------------------------------------------------------------
    // 5. Match Join (authoritative balance + walletModule) & Match Cancel-Before-Delete
    // -------------------------------------------------------------------------
    console.log('5. Verifying match join authoritative balance & cancel-before-delete refund...');
    // Approve User A's winning deposit from the race test (or create fresh 100 deposit if User B won the race)
    const userADepositWon = depRace1.status === 200 ? depRace1.data.transaction : null;
    let userAFundTxnId = userADepositWon?.id;
    if (!userAFundTxnId) {
      const freshDep = await reqJson(baseUrl, '/api/transactions', {
        method: 'POST',
        token: tokenA,
        body: {
          transaction: {
            id: `TXN-TOUR-FUND-${Date.now()}`,
            type: 'deposit',
            walletModule: 'tournament',
            method: 'bKash',
            amount: 100,
            senderNumber: '01755667788',
            trxId: 'TOURFUND100A',
            date: new Date().toISOString(),
          },
        },
      });
      userAFundTxnId = freshDep.data.transaction.id;
    }
    const approveTourDep = await reqJson(baseUrl, `/api/transactions/${userAFundTxnId}`, {
      method: 'PUT',
      token: ownerToken,
      body: { status: 'approved' },
    });
    assert.strictEqual(approveTourDep.status, 200);

    const createMatchRes = await reqJson(baseUrl, '/api/matches', {
      method: 'POST',
      token: ownerToken,
      body: {
        match: {
          id: 'm-join-cancel',
          title: 'Prioritized Fix Scrim',
          category: 'br_match',
          categoryLabel: 'BR MATCH',
          entryType: 'Solo',
          scheduleTime: '09:00 PM',
          winPrize: 200,
          entryFee: 40,
          perKill: 10,
          map: 'Bermuda',
          version: 'MOBILE',
          totalSlots: 48,
          joinedPlayers: [],
          status: 'upcoming',
        },
      },
    });
    assert.strictEqual(createMatchRes.status, 200);

    const joinRes = await reqJson(baseUrl, '/api/matches/m-join-cancel/join', {
      method: 'POST',
      token: tokenA,
      body: {
        inGameName: 'AlphaPro',
        inGameUid: '123456789',
        slot: 1,
      },
    });
    assert.strictEqual(joinRes.status, 200);
    assert.strictEqual(joinRes.data.balance, 60, 'POST /api/matches/:id/join must return authoritative balance 60');
    const joinTxn = (getDBMemory().transactions || []).find(
      (t: any) => t.type === 'match_entry' && t.orderId === 'm-join-cancel'
    );
    assert(joinTxn, 'match_entry transaction must be recorded');
    assert.strictEqual(joinTxn.walletModule, 'tournament');

    // Cancel with refundImmediately: true BEFORE deleting match
    const cancelRes = await reqJson(baseUrl, '/api/matches/m-join-cancel/cancel', {
      method: 'POST',
      token: ownerToken,
      body: { reason: 'Admin cancel before delete', refundImmediately: true },
    });
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(cancelRes.data.refundedItems.length, 1);

    const deleteMatchRes = await reqJson(baseUrl, '/api/matches/m-join-cancel', {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.strictEqual(deleteMatchRes.status, 200);

    const syncPostDelete = await reqJson(baseUrl, '/api/sync-all', { token: tokenA });
    assert.strictEqual(syncPostDelete.data.user.balance, 100, 'Tournament balance must be refunded to 100 before match deletion');
    assert(!syncPostDelete.data.matches.some((m: any) => m.id === 'm-join-cancel'), 'Deleted match must be removed');

    // -------------------------------------------------------------------------
    // 6. MFS SMS Webhook Security, Unconditional Outgoing Rejection & Diamond Prefix
    // -------------------------------------------------------------------------
    console.log('6. Verifying /api/mfs/sms-webhook secret header, fail-closed sender, outgoing block & rate limit...');
    const adminSmsInfo = await reqJson(baseUrl, '/api/admin/mfs-sms', { token: ownerToken });
    assert.strictEqual(adminSmsInfo.status, 200);
    const webhookSecret: string = adminSmsInfo.data.webhookSecret;
    assert(webhookSecret, 'Webhook secret required');

    // Reject query-param secret & body secret
    const querySecretRes = await reqJson(baseUrl, `/api/mfs/sms-webhook?secret=${encodeURIComponent(webhookSecret)}`, {
      method: 'POST',
      body: { message: 'You have received Tk 100.00 from 01755667788. TrxID QSEC112233' },
    });
    assert.strictEqual(querySecretRes.status, 401, 'Query param secret must be rejected with 401');

    const bodySecretRes = await reqJson(baseUrl, '/api/mfs/sms-webhook', {
      method: 'POST',
      body: {
        secret: webhookSecret,
        message: 'You have received Tk 100.00 from 01755667788. TrxID BSEC112233',
      },
    });
    assert.strictEqual(bodySecretRes.status, 401, 'Body secret must be rejected with 401');

    // Unconditional outgoing SMS rejection even when incoming keywords are also present
    const outgoingSpoofRes = await reqJson(baseUrl, '/api/mfs/sms-webhook', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': webhookSecret },
      body: {
        from: 'bKash',
        message: 'You have sent Tk 500.00 to 01755667788. You have received cashback Tk 5.00. TrxID OUTSPOOF99',
      },
    });
    assert.strictEqual(outgoingSpoofRes.status, 400);
    assert.strictEqual(outgoingSpoofRes.data.isOutgoing, true, 'Outgoing SMS must always be rejected even with incoming words');

    // Missing sender phone in SMS must fail closed (stay pending + mismatch)
    const noSenderDep = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: `TXN-NOSEND-${Date.now()}`,
          type: 'deposit',
          walletModule: 'diamond',
          method: 'bKash',
          amount: 250,
          senderNumber: '01755667788',
          trxId: 'NOSEND7711',
          date: new Date().toISOString(),
        },
      },
    });
    assert.strictEqual(noSenderDep.status, 200);

    const noSenderSmsRes = await reqJson(baseUrl, '/api/mfs/sms-webhook', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': webhookSecret },
      body: {
        from: 'bKash',
        message: 'You have received Tk 250.00. Fee Tk 0.00. Balance Tk 1000.00. TrxID NOSEND7711',
      },
    });
    assert.strictEqual(noSenderSmsRes.status, 200);
    assert.strictEqual(noSenderSmsRes.data.autoMatchedTransaction, undefined, 'Missing SMS sender must not auto-approve');
    assert(noSenderSmsRes.data.mismatchDetected, 'Missing SMS sender must flag mismatchDetected');

    // Matched Diamond deposit -> Diamond Wallet prefix & credits ONLY diamondBalance
    const diamondDep = await reqJson(baseUrl, '/api/transactions', {
      method: 'POST',
      token: tokenA,
      body: {
        transaction: {
          id: `TXN-DIAMOND-AUTO-${Date.now()}`,
          type: 'deposit',
          walletModule: 'diamond',
          method: 'bKash',
          amount: 300,
          senderNumber: '01755667788',
          trxId: 'DIAMOND300X',
          date: new Date().toISOString(),
        },
      },
    });
    assert.strictEqual(diamondDep.status, 200);

    const diamondSmsRes = await reqJson(baseUrl, '/api/mfs/sms-webhook', {
      method: 'POST',
      headers: { 'X-Webhook-Secret': webhookSecret },
      body: {
        from: 'bKash',
        message: 'You have received Tk 300.00 from 01755667788. Fee Tk 0.00. Balance Tk 1300.00. TrxID DIAMOND300X',
      },
    });
    assert.strictEqual(diamondSmsRes.status, 200);
    assert(diamondSmsRes.data.autoMatchedTransaction, 'Valid diamond deposit SMS must auto-match');
    assert.strictEqual(diamondSmsRes.data.autoMatchedTransaction.status, 'approved');
    assert(
      diamondSmsRes.data.autoMatchedTransaction.description.startsWith('💎 Diamond Wallet '),
      'Auto-verified diamond deposit must have Diamond Wallet prefix'
    );
    assert.strictEqual(diamondSmsRes.data.diamondBalance, 300);
    assert.strictEqual(diamondSmsRes.data.balance, 100, 'Tournament balance must stay untouched at 100');

    // Rate limit (>25 requests inside 10s window) -> 429
    let hit429 = false;
    for (let i = 0; i < 30; i++) {
      const burstRes = await reqJson(baseUrl, '/api/mfs/sms-webhook', {
        method: 'POST',
        body: { message: 'ping' },
      });
      if (burstRes.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.strictEqual(hit429, true, 'Webhook burst > 25 req/10s must trigger HTTP 429 rate limit');

    console.log('✅ ALL PRIORITIZED FIXES VERIFICATION CHECKS PASSED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
    const postDbHash = sha256File(PROD_DB_PATH);
    const postBackupHash = sha256File(PROD_BACKUP_PATH);
    assert.strictEqual(postDbHash, preDbHash, 'Production data/db.json was modified!');
    assert.strictEqual(postBackupHash, preBackupHash, 'Production data/db.backup.json was modified!');
    console.log(`🔒 Production DB & Backup SHA-256 verified untouched: ${postDbHash}`);
  }
}

run().catch((err) => {
  console.error('❌ Verification suite failed:', err);
  process.exit(1);
});
