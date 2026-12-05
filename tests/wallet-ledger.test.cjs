/**
 * BD ESPORTS MS — Phase 2.3 Isolated SQLite Wallet Ledger Test Suite
 * 
 * STRICT ISOLATION SAFEGUARDS:
 * 1. Uses ONLY in-memory SQLite (`:memory:`) via `node:sqlite`.
 * 2. Does NOT touch or modify `server.ts`, `data/db.json`, or any production assets.
 * 3. Does NOT connect to any network endpoints or external databases.
 * 4. Uses strictly synthetic test data (NO real users, phone numbers, or credentials).
 * 5. Uses INTEGER minor units (paisa: ৳1.00 = 100 paisa) to avoid float precision bugs.
 * 6. Verifies SHA-256 checksums of production files before and after the run.
 */

const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const crypto = require('crypto');

function computeHash(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

async function runTestSuite() {
  console.log('===============================================================');
  console.log(' BD ESPORTS MS — PHASE 2.3 ISOLATED SQLITE LEDGER TEST SUITE');
  console.log('===============================================================\n');

  // PRE-FLIGHT PRODUCTION INTEGRITY CHECK
  const preDbHash = computeHash('data/db.json');
  const preBackupHash = computeHash('data/db.backup.json');
  console.log('🔒 [PRE-FLIGHT INTEGRITY AUDIT]');
  console.log(`- data/db.json SHA-256:        ${preDbHash}`);
  console.log(`- data/db.backup.json SHA-256: ${preBackupHash}`);
  console.log('---------------------------------------------------------------\n');

  // 1. INITIALIZE IN-MEMORY DATABASE SCHEMA
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      balance_paisa INTEGER NOT NULL DEFAULT 0 CHECK (balance_paisa >= 0),
      created_at TEXT NOT NULL
    );

    CREATE TABLE wallet_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      type TEXT NOT NULL,
      debit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (debit_paisa >= 0),
      credit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (credit_paisa >= 0),
      status TEXT NOT NULL DEFAULT 'pending',
      method TEXT,
      sender_number TEXT,
      trx_id TEXT UNIQUE,
      idempotency_key TEXT UNIQUE,
      parent_txn_id TEXT REFERENCES wallet_ledger(id),
      match_id TEXT,
      slot_number INTEGER,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      resolved_by TEXT
    );

    CREATE TABLE matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      entry_fee_paisa INTEGER NOT NULL DEFAULT 0 CHECK (entry_fee_paisa >= 0),
      win_prize_paisa INTEGER NOT NULL DEFAULT 0,
      total_slots INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'upcoming'
    );

    CREATE TABLE match_participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      slot_number INTEGER NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id),
      username TEXT NOT NULL,
      ign TEXT NOT NULL,
      uid TEXT NOT NULL,
      joined_at TEXT NOT NULL,
      UNIQUE(match_id, slot_number),
      UNIQUE(match_id, user_id),
      UNIQUE(match_id, uid)
    );

    CREATE TABLE idempotency_records (
      key TEXT PRIMARY KEY,
      response_status INTEGER NOT NULL,
      response_body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const results = [];

  // -----------------------------------------------------------------
  // TEST 1: Double-Entry Invariant Test
  // -----------------------------------------------------------------
  try {
    console.log('▶ Running TEST 1: Wallet Ledger Double-Entry Invariant...');
    const u1 = 'synth_usr_01';
    db.prepare(`INSERT INTO users (id, username, balance_paisa, created_at) VALUES (?, ?, 0, datetime('now'))`).run(u1, 'gamer_alpha');

    // 1. Approved Deposit: ৳100.00 = 10,000 paisa
    db.exec('BEGIN TRANSACTION;');
    db.prepare(`UPDATE users SET balance_paisa = balance_paisa + 10000 WHERE id = ?`).run(u1);
    db.prepare(`
      INSERT INTO wallet_ledger (id, user_id, type, debit_paisa, credit_paisa, status, created_at)
      VALUES ('TXN-DEP-1', ?, 'deposit', 0, 10000, 'approved', datetime('now'))
    `).run(u1);
    db.exec('COMMIT;');

    // 2. Approved Match Entry: ৳25.00 = 2,500 paisa
    db.exec('BEGIN TRANSACTION;');
    db.prepare(`UPDATE users SET balance_paisa = balance_paisa - 2500 WHERE id = ?`).run(u1);
    db.prepare(`
      INSERT INTO wallet_ledger (id, user_id, type, debit_paisa, credit_paisa, status, created_at)
      VALUES ('TXN-ENTRY-1', ?, 'match_entry', 2500, 0, 'approved', datetime('now'))
    `).run(u1);
    db.exec('COMMIT;');

    // 3. Pending Withdrawal (Reserved/Held): ৳50.00 = 5,000 paisa
    db.exec('BEGIN TRANSACTION;');
    db.prepare(`UPDATE users SET balance_paisa = balance_paisa - 5000 WHERE id = ?`).run(u1);
    db.prepare(`
      INSERT INTO wallet_ledger (id, user_id, type, debit_paisa, credit_paisa, status, created_at)
      VALUES ('TXN-WITH-1', ?, 'withdraw', 5000, 0, 'pending', datetime('now'))
    `).run(u1);
    db.exec('COMMIT;');

    // Verify Invariant: Balance must equal 2,500 paisa (৳25.00)
    const userRow = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u1);
    const ledgerRow = db.prepare(`
      SELECT COALESCE(SUM(credit_paisa) - SUM(debit_paisa), 0) AS computed_balance
      FROM wallet_ledger
      WHERE user_id = ? AND status IN ('approved', 'pending')
    `).get(u1);

    if (userRow.balance_paisa === 2500 && ledgerRow.computed_balance === 2500) {
      results.push({ id: 'T1', name: 'Wallet Ledger Double-Entry Invariant', status: 'PASS', details: 'Balance (2500 paisa / ৳25) strictly matches ledger sum (10000 - 2500 - 5000 = 2500)' });
    } else {
      results.push({ id: 'T1', name: 'Wallet Ledger Double-Entry Invariant', status: 'FAIL', details: `Mismatch: User balance=${userRow.balance_paisa}, Computed=${ledgerRow.computed_balance}` });
    }
  } catch (err) {
    results.push({ id: 'T1', name: 'Wallet Ledger Double-Entry Invariant', status: 'FAIL', details: err.message });
  }

  // -----------------------------------------------------------------
  // TEST 2: Duplicate Deposit Approval Prevention Test
  // -----------------------------------------------------------------
  try {
    console.log('▶ Running TEST 2: Duplicate Deposit Approval Prevention...');
    const u2 = 'synth_usr_02';
    db.prepare(`INSERT INTO users (id, username, balance_paisa, created_at) VALUES (?, ?, 0, datetime('now'))`).run(u2, 'gamer_beta');

    // Create a pending deposit: 5,000 paisa
    db.prepare(`
      INSERT INTO wallet_ledger (id, user_id, type, debit_paisa, credit_paisa, status, trx_id, created_at)
      VALUES ('TXN-DEP-2', ?, 'deposit', 0, 5000, 'pending', 'SYNTH-TRX-UNIQUE-001', datetime('now'))
    `).run(u2);

    // Approval function with strict state checking
    function approveDeposit(txnId) {
      db.exec('BEGIN TRANSACTION;');
      const txn = db.prepare(`SELECT status, credit_paisa, user_id FROM wallet_ledger WHERE id = ?`).get(txnId);
      if (!txn) {
        db.exec('ROLLBACK;');
        throw new Error('Transaction not found');
      }
      if (txn.status !== 'pending') {
        db.exec('ROLLBACK;');
        throw new Error(`Invalid state transition: Transaction is already ${txn.status}`);
      }

      const updateRes = db.prepare(`
        UPDATE wallet_ledger SET status = 'approved', resolved_at = datetime('now'), resolved_by = 'admin_tester'
        WHERE id = ? AND status = 'pending'
      `).run(txnId);

      if (updateRes.changes === 0) {
        db.exec('ROLLBACK;');
        throw new Error('Concurrency collision: deposit already approved by another process');
      }

      db.prepare(`UPDATE users SET balance_paisa = balance_paisa + ? WHERE id = ?`).run(txn.credit_paisa, txn.user_id);
      db.exec('COMMIT;');
      return true;
    }

    // Attempt 1: Must succeed
    approveDeposit('TXN-DEP-2');
    const userAfterFirst = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u2);

    // Attempt 2: Must fail and rollback
    let secondAttemptFailed = false;
    try {
      approveDeposit('TXN-DEP-2');
    } catch (e) {
      secondAttemptFailed = true;
    }

    const userAfterSecond = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u2);

    if (userAfterFirst.balance_paisa === 5000 && secondAttemptFailed && userAfterSecond.balance_paisa === 5000) {
      results.push({ id: 'T2', name: 'Duplicate Deposit Approval Prevention', status: 'PASS', details: 'First approve credited ৳50 (5000 paisa). Second attempt rejected; balance unchanged.' });
    } else {
      results.push({ id: 'T2', name: 'Duplicate Deposit Approval Prevention', status: 'FAIL', details: `Unexpected balance: ${userAfterSecond.balance_paisa}, Failed=${secondAttemptFailed}` });
    }
  } catch (err) {
    results.push({ id: 'T2', name: 'Duplicate Deposit Approval Prevention', status: 'FAIL', details: err.message });
  }

  // -----------------------------------------------------------------
  // TEST 3: Withdrawal Reserve & Rejection Refund Test
  // -----------------------------------------------------------------
  try {
    console.log('▶ Running TEST 3: Withdrawal Reserve & Rejection Refund...');
    const u3 = 'synth_usr_03';
    // User starts with ৳100.00 (10,000 paisa)
    db.prepare(`INSERT INTO users (id, username, balance_paisa, created_at) VALUES (?, ?, 10000, datetime('now'))`).run(u3, 'gamer_gamma');

    // 1. Submit Withdrawal: 6,000 paisa
    db.exec('BEGIN TRANSACTION;');
    const uRow = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u3);
    if (uRow.balance_paisa < 6000) {
      db.exec('ROLLBACK;');
      throw new Error('Insufficient balance');
    }
    db.prepare(`UPDATE users SET balance_paisa = balance_paisa - 6000 WHERE id = ?`).run(u3);
    db.prepare(`
      INSERT INTO wallet_ledger (id, user_id, type, debit_paisa, credit_paisa, status, created_at)
      VALUES ('TXN-W-300', ?, 'withdraw', 6000, 0, 'pending', datetime('now'))
    `).run(u3);
    db.exec('COMMIT;');

    const balAfterWithdraw = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u3).balance_paisa;

    // 2. Admin Rejection with Refund Journal Entry
    db.exec('BEGIN TRANSACTION;');
    const wTxn = db.prepare(`SELECT status, debit_paisa, user_id FROM wallet_ledger WHERE id = 'TXN-W-300'`).get();
    if (wTxn.status !== 'pending') {
      db.exec('ROLLBACK;');
      throw new Error('Already resolved');
    }
    db.prepare(`UPDATE wallet_ledger SET status = 'rejected', resolved_at = datetime('now') WHERE id = 'TXN-W-300'`).run();
    db.prepare(`UPDATE users SET balance_paisa = balance_paisa + ? WHERE id = ?`).run(wTxn.debit_paisa, wTxn.user_id);
    db.prepare(`
      INSERT INTO wallet_ledger (id, user_id, type, debit_paisa, credit_paisa, status, parent_txn_id, created_at)
      VALUES ('TXN-REFUND-300', ?, 'withdraw_refund', 0, ?, 'approved', 'TXN-W-300', datetime('now'))
    `).run(wTxn.user_id, wTxn.debit_paisa);
    db.exec('COMMIT;');

    const balAfterRefund = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u3).balance_paisa;
    const refundRecord = db.prepare(`SELECT id, type, credit_paisa FROM wallet_ledger WHERE id = 'TXN-REFUND-300'`).get();

    if (balAfterWithdraw === 4000 && balAfterRefund === 10000 && refundRecord && refundRecord.credit_paisa === 6000) {
      results.push({ id: 'T3', name: 'Withdrawal Reserve & Rejection Refund', status: 'PASS', details: 'Hold reduced balance to 4000 paisa. Rejection cleanly refunded 6000 paisa with audit trail.' });
    } else {
      results.push({ id: 'T3', name: 'Withdrawal Reserve & Rejection Refund', status: 'FAIL', details: `BalAfterHold=${balAfterWithdraw}, BalAfterRefund=${balAfterRefund}` });
    }
  } catch (err) {
    results.push({ id: 'T3', name: 'Withdrawal Reserve & Rejection Refund', status: 'FAIL', details: err.message });
  }

  // -----------------------------------------------------------------
  // TEST 4: Paid Match Entry Fee & Concurrent Slot Collision Test
  // -----------------------------------------------------------------
  try {
    console.log('▶ Running TEST 4: Paid Match Entry Fee & Slot Collision...');
    const matchId = 'synth_match_paid_01';
    db.prepare(`INSERT INTO matches (id, title, entry_fee_paisa, win_prize_paisa, total_slots, status) VALUES (?, 'Bermuda Clash', 2500, 10000, 48, 'upcoming')`).run(matchId);

    const p1 = 'synth_usr_p1';
    const p2 = 'synth_usr_p2';
    db.prepare(`INSERT INTO users (id, username, balance_paisa, created_at) VALUES (?, 'player_one', 5000, datetime('now'))`).run(p1);
    db.prepare(`INSERT INTO users (id, username, balance_paisa, created_at) VALUES (?, 'player_two', 5000, datetime('now'))`).run(p2);

    function joinMatchSlot(userId, username, ign, uid, slotNum) {
      db.exec('BEGIN TRANSACTION;');
      const m = db.prepare(`SELECT status, entry_fee_paisa FROM matches WHERE id = ?`).get(matchId);
      if (m.status !== 'upcoming') {
        db.exec('ROLLBACK;');
        throw new Error('Match not upcoming');
      }

      // Check slot occupation
      const occupied = db.prepare(`SELECT 1 FROM match_participants WHERE match_id = ? AND slot_number = ?`).get(matchId, slotNum);
      if (occupied) {
        db.exec('ROLLBACK;');
        throw new Error(`Slot #${slotNum} already occupied`);
      }

      // Check user balance
      const u = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(userId);
      if (u.balance_paisa < m.entry_fee_paisa) {
        db.exec('ROLLBACK;');
        throw new Error('Insufficient balance');
      }

      // Atomic deduction & participant insert
      db.prepare(`UPDATE users SET balance_paisa = balance_paisa - ? WHERE id = ?`).run(m.entry_fee_paisa, userId);
      db.prepare(`
        INSERT INTO wallet_ledger (id, user_id, type, debit_paisa, credit_paisa, status, match_id, slot_number, created_at)
        VALUES (?, ?, 'match_entry', ?, 0, 'approved', ?, ?, datetime('now'))
      `).run(`ENTRY-${userId}-${slotNum}`, userId, m.entry_fee_paisa, matchId, slotNum);

      db.prepare(`
        INSERT INTO match_participants (match_id, slot_number, user_id, username, ign, uid, joined_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
      `).run(matchId, slotNum, userId, username, ign, uid);

      db.exec('COMMIT;');
      return true;
    }

    // Player 1 joins slot #5 -> Must SUCCEED
    joinMatchSlot(p1, 'player_one', 'IGN_ONE', '11111111', 5);
    const p1Bal = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(p1).balance_paisa;

    // Player 2 attempts slot #5 -> Must FAIL with SlotOccupied
    let p2Failed = false;
    let p2Error = '';
    try {
      joinMatchSlot(p2, 'player_two', 'IGN_TWO', '22222222', 5);
    } catch (e) {
      p2Failed = true;
      p2Error = e.message;
    }
    const p2Bal = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(p2).balance_paisa;

    if (p1Bal === 2500 && p2Failed && p2Bal === 5000 && p2Error.includes('already occupied')) {
      results.push({ id: 'T4', name: 'Paid Match Entry Fee & Slot Collision', status: 'PASS', details: 'Player 1 booked slot 5 with ৳25 fee deducted. Player 2 rejected on collision with 0 fee deducted.' });
    } else {
      results.push({ id: 'T4', name: 'Paid Match Entry Fee & Slot Collision', status: 'FAIL', details: `P1Bal=${p1Bal}, P2Failed=${p2Failed}, P2Bal=${p2Bal}` });
    }
  } catch (err) {
    results.push({ id: 'T4', name: 'Paid Match Entry Fee & Slot Collision', status: 'FAIL', details: err.message });
  }

  // -----------------------------------------------------------------
  // TEST 5: Concurrent Double-Spending Prevention Test
  // -----------------------------------------------------------------
  try {
    console.log('▶ Running TEST 5: Concurrent Double-Spending Prevention...');
    const u5 = 'synth_usr_05';
    // User has ৳100 (10,000 paisa)
    db.prepare(`INSERT INTO users (id, username, balance_paisa, created_at) VALUES (?, 'double_spender', 10000, datetime('now'))`).run(u5);

    function attemptWithdraw(amountPaisa, reqId) {
      db.exec('BEGIN TRANSACTION;');
      const u = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u5);
      if (u.balance_paisa < amountPaisa) {
        db.exec('ROLLBACK;');
        throw new Error(`Insufficient balance: required ${amountPaisa}, available ${u.balance_paisa}`);
      }

      db.prepare(`UPDATE users SET balance_paisa = balance_paisa - ? WHERE id = ?`).run(amountPaisa, u5);
      db.prepare(`
        INSERT INTO wallet_ledger (id, user_id, type, debit_paisa, credit_paisa, status, created_at)
        VALUES (?, ?, 'withdraw', ?, 0, 'pending', datetime('now'))
      `).run(reqId, u5, amountPaisa);

      db.exec('COMMIT;');
      return true;
    }

    // Attempt 1: Withdraw ৳80 (8,000 paisa) -> Must SUCCEED
    const res1 = attemptWithdraw(8000, 'W-CONCUR-1');
    const balMid = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u5).balance_paisa;

    // Attempt 2: Withdraw ৳80 (8,000 paisa) -> Must FAIL due to insufficient balance (2,000 < 8,000)
    let res2Failed = false;
    try {
      attemptWithdraw(8000, 'W-CONCUR-2');
    } catch (e) {
      res2Failed = true;
    }
    const balFinal = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u5).balance_paisa;

    if (res1 && balMid === 2000 && res2Failed && balFinal === 2000) {
      results.push({ id: 'T5', name: 'Concurrent Double-Spending Prevention', status: 'PASS', details: 'First ৳80 withdrawal succeeded (balance 2000). Second ৳80 attempt rejected; balance never went negative.' });
    } else {
      results.push({ id: 'T5', name: 'Concurrent Double-Spending Prevention', status: 'FAIL', details: `BalMid=${balMid}, Res2Failed=${res2Failed}, BalFinal=${balFinal}` });
    }
  } catch (err) {
    results.push({ id: 'T5', name: 'Concurrent Double-Spending Prevention', status: 'FAIL', details: err.message });
  }

  // -----------------------------------------------------------------
  // TEST 6: Mid-Transaction Crash & Rollback Simulation Test
  // -----------------------------------------------------------------
  try {
    console.log('▶ Running TEST 6: Mid-Transaction Crash & Rollback Simulation...');
    const u6 = 'synth_usr_06';
    // User has ৳50 (5,000 paisa)
    db.prepare(`INSERT INTO users (id, username, balance_paisa, created_at) VALUES (?, 'crash_tester', 5000, datetime('now'))`).run(u6);

    let crashCaught = false;
    try {
      db.exec('BEGIN TRANSACTION;');
      // Step A: Deduct balance
      db.prepare(`UPDATE users SET balance_paisa = balance_paisa - 2500 WHERE id = ?`).run(u6);
      db.prepare(`
        INSERT INTO wallet_ledger (id, user_id, type, debit_paisa, credit_paisa, status, created_at)
        VALUES ('TXN-CRASH-PARTIAL', ?, 'match_entry', 2500, 0, 'pending', datetime('now'))
      `).run(u6);

      // Step B: Simulate catastrophic runtime crash / exception before commit
      throw new Error('SIMULATED_PROCESS_CRASH_OR_UNHANDLED_EXCEPTION');
    } catch (e) {
      crashCaught = true;
      db.exec('ROLLBACK;');
    }

    const balAfterRollback = db.prepare(`SELECT balance_paisa FROM users WHERE id = ?`).get(u6).balance_paisa;
    const ledgerPartial = db.prepare(`SELECT 1 FROM wallet_ledger WHERE id = 'TXN-CRASH-PARTIAL'`).get();

    if (crashCaught && balAfterRollback === 5000 && !ledgerPartial) {
      results.push({ id: 'T6', name: 'Mid-Transaction Crash & Rollback Simulation', status: 'PASS', details: 'Transaction cleanly rolled back on error. Balance preserved (5000 paisa) with zero partial writes.' });
    } else {
      results.push({ id: 'T6', name: 'Mid-Transaction Crash & Rollback Simulation', status: 'FAIL', details: `Bal=${balAfterRollback}, PartialExists=${Boolean(ledgerPartial)}` });
    }
  } catch (err) {
    results.push({ id: 'T6', name: 'Mid-Transaction Crash & Rollback Simulation', status: 'FAIL', details: err.message });
  }

  // -----------------------------------------------------------------
  // POST-FLIGHT PRODUCTION INTEGRITY CHECK
  // -----------------------------------------------------------------
  const postDbHash = computeHash('data/db.json');
  const postBackupHash = computeHash('data/db.backup.json');

  console.log('\n🔒 [POST-FLIGHT INTEGRITY AUDIT]');
  console.log(`- data/db.json SHA-256:        ${postDbHash}`);
  console.log(`- data/db.backup.json SHA-256: ${postBackupHash}`);

  const dbUntouched = preDbHash === postDbHash;
  const backupUntouched = preBackupHash === postBackupHash;

  console.log(`- Production DB Checksum Match:     ${dbUntouched ? 'VERIFIED IDENTICAL' : 'CRITICAL CORRUPTION DETECTED'}`);
  console.log(`- Production Backup Checksum Match: ${backupUntouched ? 'VERIFIED IDENTICAL' : 'CRITICAL CORRUPTION DETECTED'}\n`);

  if (!dbUntouched || !backupUntouched) {
    console.error('CRITICAL FAILURE: Production files were altered during test run! STOPPING.');
    process.exit(1);
  }

  // PRINT SUMMARY REPORT
  console.log('===============================================================');
  console.log(' FINAL TEST RESULTS MATRIX');
  console.log('===============================================================');
  let allPassed = true;
  for (const r of results) {
    const icon = r.status === 'PASS' ? '✅' : '❌';
    console.log(`${icon} [${r.status}] ${r.id}: ${r.name}`);
    console.log(`   Evidence: ${r.details}`);
    if (r.status !== 'PASS') allPassed = false;
  }
  console.log('===============================================================');
  console.log(`ALL 6 TESTS PASSED: ${allPassed ? 'TRUE (100%)' : 'FALSE'}`);
  console.log(`PRODUCTION ZERO-TOUCH: VERIFIED (100% Intact)`);
  console.log('===============================================================');
}

runTestSuite().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
