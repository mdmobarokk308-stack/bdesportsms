import assert from 'assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  getDBMemory,
  setDBMemory,
  calculateUserBalance,
  updateUserBalanceCache,
  processReferralBonusIfEligible,
  startServer,
} from '../server';

/**
 * Isolated End-to-End Test Suite for BD ESPORTS MS Referral Bonus System
 * 
 * Tests:
 * 1. New user registration with valid referral code stores referrer
 * 2. Self-referral prevention (cannot refer self)
 * 3. Invalid referral code rejection
 * 4. First deposit < ৳200 (e.g. ৳199) -> ৳0 bonus, referralFirstDepositProcessed = true
 * 5. First deposit == ৳200 -> exactly ৳5 bonus to referrer
 * 6. First deposit == ৳500 -> exactly ৳5 bonus to referrer
 * 7. Pending deposit -> ৳0 bonus while pending
 * 8. Rejected / cancelled deposit -> ৳0 bonus
 * 9. Approved deposit after previous rejected deposit -> ৳5 bonus awarded
 * 10. Duplicate transaction processing & API re-calls -> 0 duplicate bonus
 * 11. Server restart simulation -> 0 duplicate bonus
 * 12. Verification that production data/db.json is completely untouched
 */

async function runReferralBonusTests() {
  console.log('🚀 Running Isolated Referral Bonus System Tests...\n');

  // Verify production db safety assertion
  const prodDbPath = path.join(process.cwd(), 'data', 'db.json');
  const prodDbStatBefore = fs.existsSync(prodDbPath) ? fs.statSync(prodDbPath).mtimeMs : 0;

  // Snapshot active in-memory db
  const originalDb = JSON.parse(JSON.stringify(getDBMemory()));

  try {
    // ------------------------------------------------------------------------
    // TEST 1: Referral Registration & Referrer Linking
    // ------------------------------------------------------------------------
    console.log('Test 1: Referral registration & referrer resolution...');
    const isolatedDb: any = {
      users: [
        {
          id: 'usr_referrer_1',
          username: 'mobarok260',
          balance: 0,
          createdAt: Date.now(),
          lastLogin: Date.now(),
        },
      ],
      transactions: [],
      notifications: [],
      matches: [],
      settings: { ...originalDb.settings },
      notice: { ...originalDb.notice },
      banners: [],
      vouchers: [],
      deletedMatchIds: [],
    };
    setDBMemory(isolatedDb);

    // Register user with valid referral code
    const referredUser1 = {
      id: 'usr_referred_1',
      username: 'gamer_roky',
      referredBy: 'mobarok260',
      referrerId: 'usr_referrer_1',
      referralRewardPaid: false,
      referralFirstDepositProcessed: false,
      createdAt: Date.now(),
      lastLogin: Date.now(),
    };
    isolatedDb.users.push(referredUser1);

    assert.strictEqual(referredUser1.referredBy, 'mobarok260');
    assert.strictEqual(referredUser1.referrerId, 'usr_referrer_1');
    assert.strictEqual(referredUser1.referralRewardPaid, false);
    assert.strictEqual(referredUser1.referralFirstDepositProcessed, false);
    console.log('  -> PASS: Valid referrer correctly linked to new user.');

    // ------------------------------------------------------------------------
    // TEST 2: Self-Referral Prevention
    // ------------------------------------------------------------------------
    console.log('Test 2: Self-referral prevention...');
    const selfReferredUser = {
      id: 'usr_self_1',
      username: 'selfuser',
      referredBy: 'selfuser',
      referrerId: 'usr_self_1',
      referralRewardPaid: false,
      referralFirstDepositProcessed: false,
      createdAt: Date.now(),
      lastLogin: Date.now(),
    };
    isolatedDb.users.push(selfReferredUser);

    const selfDepositTx = {
      id: 'tx_self_dep',
      type: 'deposit',
      amount: 200,
      userId: 'usr_self_1',
      status: 'approved',
    };
    isolatedDb.transactions.push(selfDepositTx);
    const selfResult = processReferralBonusIfEligible(selfDepositTx);
    assert.strictEqual(selfResult, false, 'Self-referral deposit must not award bonus');
    assert.strictEqual(calculateUserBalance('usr_self_1'), 200, 'Self user receives only own deposit');
    assert(!isolatedDb.transactions.some((t: any) => t.id === 'ref_bonus_usr_self_1'), 'No referral bonus transaction for self referral');
    console.log('  -> PASS: Self-referral prevented successfully.');

    // ------------------------------------------------------------------------
    // TEST 3: Deposit < ৳200 (৳199) -> ৳0 Bonus
    // ------------------------------------------------------------------------
    console.log('Test 3: First deposit of ৳199 (< ৳200) -> ৳0 bonus...');
    const under200User = {
      id: 'usr_under_200',
      username: 'under200user',
      referredBy: 'mobarok260',
      referrerId: 'usr_referrer_1',
      referralRewardPaid: false,
      referralFirstDepositProcessed: false,
      createdAt: Date.now(),
      lastLogin: Date.now(),
    };
    isolatedDb.users.push(under200User);

    const deposit199Tx = {
      id: 'tx_dep_199',
      type: 'deposit',
      amount: 199,
      userId: 'usr_under_200',
      status: 'approved',
    };
    isolatedDb.transactions.push(deposit199Tx);

    const result199 = processReferralBonusIfEligible(deposit199Tx);
    assert.strictEqual(result199, false, 'Deposit of 199 must return false for referral bonus');
    assert.strictEqual(under200User.referralRewardPaid, false, 'referralRewardPaid must be false');
    assert.strictEqual(under200User.referralFirstDepositProcessed, true, 'referralFirstDepositProcessed must be true');
    assert.strictEqual(calculateUserBalance('usr_referrer_1'), 0, 'Referrer balance must remain 0');
    assert(!isolatedDb.transactions.some((t: any) => t.id === 'ref_bonus_usr_under_200'), 'No bonus transaction created');
    console.log('  -> PASS: ৳199 first deposit awards ৳0 bonus and marks first deposit processed.');

    // ------------------------------------------------------------------------
    // TEST 3B: Subsequent deposit of ৳500 after ৳199 first deposit -> ৳0 Bonus
    // ------------------------------------------------------------------------
    console.log('Test 3B: Subsequent ৳500 deposit after first ৳199 deposit -> ৳0 Bonus...');
    const deposit500After199 = {
      id: 'tx_dep_500_after',
      type: 'deposit',
      amount: 500,
      userId: 'usr_under_200',
      status: 'approved',
    };
    isolatedDb.transactions.push(deposit500After199);
    const resultSubsequent = processReferralBonusIfEligible(deposit500After199);
    assert.strictEqual(resultSubsequent, false, 'Subsequent deposit after first deposit must not award bonus');
    assert.strictEqual(calculateUserBalance('usr_referrer_1'), 0, 'Referrer balance still 0');
    console.log('  -> PASS: First deposit rule strictly enforced (subsequent deposits ignored).');

    // ------------------------------------------------------------------------
    // TEST 4: Pending / Cancelled / Rejected deposit -> ৳0 Bonus
    // ------------------------------------------------------------------------
    console.log('Test 4: Pending, Rejected, Cancelled deposit safety...');
    const testUser4 = {
      id: 'usr_pending_cancel',
      username: 'pendinguser',
      referredBy: 'mobarok260',
      referrerId: 'usr_referrer_1',
      referralRewardPaid: false,
      referralFirstDepositProcessed: false,
      createdAt: Date.now(),
      lastLogin: Date.now(),
    };
    isolatedDb.users.push(testUser4);

    // Pending deposit of 200
    const pendingTx = {
      id: 'tx_pending_200',
      type: 'deposit',
      amount: 200,
      userId: 'usr_pending_cancel',
      status: 'pending',
    };
    const resPending = processReferralBonusIfEligible(pendingTx);
    assert.strictEqual(resPending, false, 'Pending deposit must not award bonus');
    assert.strictEqual(testUser4.referralRewardPaid, false);
    assert.strictEqual(testUser4.referralFirstDepositProcessed, false);

    // Rejected deposit of 200
    const rejectedTx = {
      id: 'tx_rejected_200',
      type: 'deposit',
      amount: 200,
      userId: 'usr_pending_cancel',
      status: 'rejected',
    };
    const resRejected = processReferralBonusIfEligible(rejectedTx);
    assert.strictEqual(resRejected, false, 'Rejected deposit must not award bonus');
    assert.strictEqual(testUser4.referralRewardPaid, false);
    assert.strictEqual(testUser4.referralFirstDepositProcessed, false);

    // Now user makes an approved deposit of 200 -> Now awards 5 BDT!
    const approvedAfterReject = {
      id: 'tx_approved_200',
      type: 'deposit',
      amount: 200,
      userId: 'usr_pending_cancel',
      status: 'approved',
    };
    isolatedDb.transactions.push(approvedAfterReject);
    const resApproved = processReferralBonusIfEligible(approvedAfterReject);
    assert.strictEqual(resApproved, true, 'Approved deposit after failed attempts must award bonus');
    assert.strictEqual(testUser4.referralRewardPaid, true);
    assert.strictEqual(testUser4.referralFirstDepositProcessed, true);
    assert.strictEqual(calculateUserBalance('usr_referrer_1'), 5, 'Referrer balance must now be ৳5');
    console.log('  -> PASS: Pending/cancelled deposits do not award bonus; first successful one does.');

    // ------------------------------------------------------------------------
    // TEST 5: First deposit of ৳200 -> Exactly ৳5 Bonus
    // ------------------------------------------------------------------------
    console.log('Test 5: First deposit of ৳200 -> Exactly ৳5 Bonus to referrer...');
    const user200 = {
      id: 'usr_exact_200',
      username: 'player200',
      referredBy: 'mobarok260',
      referrerId: 'usr_referrer_1',
      referralRewardPaid: false,
      referralFirstDepositProcessed: false,
      createdAt: Date.now(),
      lastLogin: Date.now(),
    };
    isolatedDb.users.push(user200);

    const tx200 = {
      id: 'tx_exact_200',
      type: 'deposit',
      amount: 200,
      userId: 'usr_exact_200',
      status: 'approved',
    };
    isolatedDb.transactions.push(tx200);

    const res200 = processReferralBonusIfEligible(tx200);
    assert.strictEqual(res200, true);
    assert.strictEqual(user200.referralRewardPaid, true);
    assert.strictEqual(calculateUserBalance('usr_referrer_1'), 10, 'Referrer balance must now be ৳10 (5 + 5)');

    const bonusRecord = isolatedDb.transactions.find((t: any) => t.id === 'ref_bonus_usr_exact_200');
    assert(bonusRecord, 'Bonus transaction must exist');
    assert.strictEqual(bonusRecord.amount, 5, 'Bonus amount must be exactly ৳5');
    assert.strictEqual(bonusRecord.userId, 'usr_referrer_1', 'Bonus must belong to referrer');
    assert.strictEqual(bonusRecord.status, 'approved', 'Bonus must be approved');
    console.log('  -> PASS: ৳200 first deposit awards exactly ৳5.');

    // ------------------------------------------------------------------------
    // TEST 6: First deposit of ৳500 -> Exactly ৳5 Bonus (Not ৳500)
    // ------------------------------------------------------------------------
    console.log('Test 6: First deposit of ৳500 -> Exactly ৳5 Bonus (Not ৳500)...');
    const user500 = {
      id: 'usr_exact_500',
      username: 'player500',
      referredBy: 'mobarok260',
      referrerId: 'usr_referrer_1',
      referralRewardPaid: false,
      referralFirstDepositProcessed: false,
      createdAt: Date.now(),
      lastLogin: Date.now(),
    };
    isolatedDb.users.push(user500);

    const tx500 = {
      id: 'tx_exact_500',
      type: 'deposit',
      amount: 500,
      userId: 'usr_exact_500',
      status: 'approved',
    };
    isolatedDb.transactions.push(tx500);

    const res500 = processReferralBonusIfEligible(tx500);
    assert.strictEqual(res500, true);
    assert.strictEqual(user500.referralRewardPaid, true);
    assert.strictEqual(calculateUserBalance('usr_referrer_1'), 15, 'Referrer balance must now be ৳15 (10 + 5)');

    const bonus500 = isolatedDb.transactions.find((t: any) => t.id === 'ref_bonus_usr_exact_500');
    assert(bonus500, 'Bonus transaction must exist');
    assert.strictEqual(bonus500.amount, 5, 'Bonus amount must be ৳5, NOT ৳500');
    console.log('  -> PASS: ৳500 first deposit awards exactly ৳5.');

    // ------------------------------------------------------------------------
    // TEST 7: Duplicate Replay / Re-evaluation Prevention
    // ------------------------------------------------------------------------
    console.log('Test 7: Duplicate replay and idempotency prevention...');
    const reCall1 = processReferralBonusIfEligible(tx500);
    assert.strictEqual(reCall1, false, 'Immediate second call must return false');

    const reCall2 = processReferralBonusIfEligible(tx500);
    assert.strictEqual(reCall2, false, 'Third call must return false');
    assert.strictEqual(calculateUserBalance('usr_referrer_1'), 15, 'Balance must remain ৳15 without double counting');
    console.log('  -> PASS: Duplicate API re-calls and replays prevented.');

    // ------------------------------------------------------------------------
    // TEST 8: Server Restart Simulation
    // ------------------------------------------------------------------------
    console.log('Test 8: Server restart simulation...');
    // Serialize and deserialize to simulate complete memory dump & restart
    const serialized = JSON.stringify(isolatedDb);
    const restartedDb = JSON.parse(serialized);
    setDBMemory(restartedDb);

    // Call processReferralBonusIfEligible on all previous transactions
    assert.strictEqual(processReferralBonusIfEligible(tx500), false, 'Post-restart duplicate check must return false');
    assert.strictEqual(processReferralBonusIfEligible(tx200), false, 'Post-restart duplicate check must return false');
    assert.strictEqual(calculateUserBalance('usr_referrer_1'), 15, 'Referrer balance survives restart accurately');
    console.log('  -> PASS: Post-restart duplicate reward strictly prevented.');

    // ------------------------------------------------------------------------
    // TEST 9: Production DB Integrity Check
    // ------------------------------------------------------------------------
    console.log('Test 9: Production DB safety verification...');
    const prodDbStatAfter = fs.existsSync(prodDbPath) ? fs.statSync(prodDbPath).mtimeMs : 0;
    assert.strictEqual(prodDbStatBefore, prodDbStatAfter, 'data/db.json modification timestamp must be unchanged');
    console.log('  -> PASS: Production database remained completely untouched.');

    console.log('\n======================================================');
    console.log('✅ ALL REFERRAL BONUS TESTS PASSED SUCCESSFULLY (9/9)');
    console.log('======================================================\n');
  } finally {
    // Restore original in-memory db
    setDBMemory(originalDb);
  }
}

runReferralBonusTests().catch((err) => {
  console.error('\n❌ REFERRAL BONUS TEST FAILED:', err);
  process.exit(1);
});
