import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyAuthenticatedLoginUser,
  clearClientSessionCaches,
  clearTransactionAndOrderCaches,
  filterOutFakeTransactions,
  resolveInitialSessionState,
  writeScopedUserTransactionCache,
} from '../src/App';
import { GUEST_USER } from '../src/data/mockData';
import type { Transaction, User } from '../src/types';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    dump(): Record<string, string> {
      return Object.fromEntries(map.entries());
    },
  };
}

const makeTxn = (overrides: Partial<Transaction>): Transaction => ({
  id: 'TXN-1',
  userId: 'usr-a',
  userName: 'UserA',
  type: 'deposit',
  amount: 100,
  status: 'approved',
  date: '2026-11-24',
  description: 'Test transaction',
  ...overrides,
});

console.log('=== PHASE 3.5A: LOGIN, LOGOUT & USER DATA ISOLATION TESTS ===');

// ---------------------------------------------------------------------------
// SCENARIO 1: User A logout clears transaction/order caches while preserving
// unrelated user settings & preferences
// ---------------------------------------------------------------------------
{
  const storage = createMemoryStorage({
    ff_tournament_user: JSON.stringify({ id: 'usr-a', username: 'UserA', balance: 300, diamondBalance: 75 }),
    ff_is_logged_in: 'true',
    ff_tournament_transactions: JSON.stringify([makeTxn({ id: 'TXN-A1', userId: 'usr-a', amount: 300 })]),
    bd_esports_my_local_orders: JSON.stringify([makeTxn({ id: 'ORD-A1', userId: 'usr-a', type: 'topup_purchase', amount: 75 })]),
    bd_esports_my_order_ids: JSON.stringify(['ORD-A1']),
    bd_esports_guest_order_tokens: JSON.stringify({ 'ORD-A1': 'tok-a1' }),
    // Unrelated preferences/settings that MUST be preserved on logout:
    bd_esports_settings: JSON.stringify({ bkashNumber: '01612456053', depositMode: 'manual' }),
    permanent_owner_bkash: '01612456053',
    bd_esports_banners: JSON.stringify([{ id: 'b1', title: 'Banner' }]),
    ff_tournament_matches: JSON.stringify([{ id: 'm1', title: 'BR Match' }]),
    bd_esports_theme: 'dark',
  });

  clearClientSessionCaches(storage);

  assert.equal(storage.getItem('ff_tournament_user'), null, 'ff_tournament_user must be cleared on logout');
  assert.equal(storage.getItem('ff_is_logged_in'), null, 'ff_is_logged_in must be cleared on logout');
  assert.equal(storage.getItem('ff_tournament_transactions'), null, 'ff_tournament_transactions must be cleared on logout');
  assert.equal(storage.getItem('bd_esports_my_local_orders'), null, 'bd_esports_my_local_orders must be cleared on logout');
  assert.equal(storage.getItem('bd_esports_my_order_ids'), null, 'bd_esports_my_order_ids must be cleared on logout');
  assert.equal(storage.getItem('bd_esports_guest_order_tokens'), null, 'bd_esports_guest_order_tokens must be cleared on logout');

  // Unrelated settings & preferences remain intact
  assert.ok(storage.getItem('bd_esports_settings'), 'App settings must remain preserved on logout');
  assert.equal(storage.getItem('permanent_owner_bkash'), '01612456053', 'Payment settings cache must remain preserved');
  assert.ok(storage.getItem('bd_esports_banners'), 'Banners cache must remain preserved');
  assert.ok(storage.getItem('ff_tournament_matches'), 'Matches cache must remain preserved');
  assert.equal(storage.getItem('bd_esports_theme'), 'dark', 'User theme preference must remain preserved');

  // Also verify App.tsx handleLogout wires synchronous token clear, setTransactions([]), clearClientSessionCaches, and race-safe async cleanup
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf-8');
  const logoutSectionMatch = appSrc.match(/const handleLogout = async \(\) => \{[\s\S]*?logoutUserApi\([\s\S]*?\};/);
  assert.ok(logoutSectionMatch, 'handleLogout must exist in src/App.tsx');
  const logoutBody = logoutSectionMatch![0];
  assert.ok(logoutBody.includes('setTransactions([])'), 'handleLogout must clear React transactions state immediately');
  assert.ok(logoutBody.includes('clearClientSessionCaches'), 'handleLogout must clear session & transaction caches');
  assert.ok(logoutBody.includes('clearUserToken()'), 'handleLogout must clear user token synchronously');
  assert.ok(
    logoutBody.indexOf('const tokenToRevoke = getUserToken()') < logoutBody.indexOf('clearUserToken()'),
    'handleLogout must capture tokenToRevoke before calling clearUserToken()'
  );
  assert.ok(
    logoutBody.indexOf('clearUserToken()') < logoutBody.indexOf('logoutUserApi('),
    'handleLogout must clear local user token synchronously BEFORE async revocation'
  );
  assert.ok(
    logoutBody.includes('clearLocalStorage: false'),
    'handleLogout must pass clearLocalStorage: false so delayed logout cannot wipe a newer account token'
  );
  assert.ok(
    !logoutBody.includes('finally {'),
    'handleLogout must NOT contain a delayed finally token-wipe block'
  );
  assert.ok(
    appSrc.includes("if (user.isGuest || !user.id || user.id === 'guest') {\n        localStorage.removeItem('ff_tournament_user');"),
    'User persistence effect must remove ff_tournament_user for guest instead of writing GUEST_USER back'
  );
  assert.match(
    appSrc,
    /useEffect\(\(\)\s*=>\s*\{[\s\S]*?writeScopedUserTransactionCache\(\{[\s\S]*?\}\);\s*\},\s*\[transactions,\s*user\.id,\s*user\.isGuest/,
    'Transactions persistence effect must delegate cache updates/cleanup to writeScopedUserTransactionCache'
  );

  // Behavioral verification of writeScopedUserTransactionCache using isolated in-memory storage:
  const txnOwnedA = makeTxn({ id: 'TXN-OWN-A', userId: 'usr-a', amount: 300 });
  const txnForeignB = makeTxn({ id: 'TXN-FOR-B', userId: 'usr-b', userName: 'UserB', amount: 500 });
  const txnUnscoped = makeTxn({ id: 'TXN-UNSCOPED', userId: undefined, amount: 250 });

  // 1. Guest user: existing transaction cache must be removed
  {
    const guestStore = createMemoryStorage({ ff_tournament_transactions: JSON.stringify([txnOwnedA]) });
    const written = writeScopedUserTransactionCache({
      transactions: [txnOwnedA],
      activeUserId: 'guest',
      isGuest: true,
      activeToken: 'usr_guest_spoof',
      onAdminView: false,
      storage: guestStore,
    });
    assert.deepEqual(written, [], 'Guest session must not persist transactions');
    assert.equal(guestStore.getItem('ff_tournament_transactions'), null, 'Guest session must remove existing transaction cache');
  }

  // 2. Invalid or missing authenticated user / missing usr_ token
  {
    const noIdStore = createMemoryStorage({ ff_tournament_transactions: JSON.stringify([txnOwnedA]) });
    assert.deepEqual(
      writeScopedUserTransactionCache({
        transactions: [txnOwnedA],
        activeUserId: '',
        isGuest: false,
        activeToken: 'usr_valid_a',
        onAdminView: false,
        storage: noIdStore,
      }),
      [],
      'Missing activeUserId must not persist transactions'
    );
    assert.equal(noIdStore.getItem('ff_tournament_transactions'), null, 'Missing activeUserId must remove transaction cache');

    const badIdStore = createMemoryStorage({ ff_tournament_transactions: JSON.stringify([txnOwnedA]) });
    assert.deepEqual(
      writeScopedUserTransactionCache({
        transactions: [txnOwnedA],
        activeUserId: 'admin-system',
        isGuest: false,
        activeToken: 'usr_valid_a',
        onAdminView: false,
        storage: badIdStore,
      }),
      [],
      'Reserved/invalid activeUserId must not persist transactions'
    );
    assert.equal(badIdStore.getItem('ff_tournament_transactions'), null, 'Reserved/invalid activeUserId must remove transaction cache');

    const badTokenStore = createMemoryStorage({ ff_tournament_transactions: JSON.stringify([txnOwnedA]) });
    assert.deepEqual(
      writeScopedUserTransactionCache({
        transactions: [txnOwnedA],
        activeUserId: 'usr-a',
        isGuest: false,
        activeToken: 'invalid_token',
        onAdminView: false,
        storage: badTokenStore,
      }),
      [],
      'Missing or non-usr_ token must not persist transactions'
    );
    assert.equal(badTokenStore.getItem('ff_tournament_transactions'), null, 'Missing or non-usr_ token must remove transaction cache');
  }

  // 3. Empty transaction list: existing cache must be removed
  {
    const emptyStore = createMemoryStorage({ ff_tournament_transactions: JSON.stringify([txnOwnedA]) });
    const written = writeScopedUserTransactionCache({
      transactions: [],
      activeUserId: 'usr-a',
      isGuest: false,
      activeToken: 'usr_valid_a',
      onAdminView: false,
      storage: emptyStore,
    });
    assert.deepEqual(written, [], 'Empty transactions list must return []');
    assert.equal(emptyStore.getItem('ff_tournament_transactions'), null, 'Empty transactions list must remove existing ff_tournament_transactions');
  }

  // 4. Foreign transaction must not be persisted
  {
    const foreignStore = createMemoryStorage({ ff_tournament_transactions: JSON.stringify([txnOwnedA]) });
    const written = writeScopedUserTransactionCache({
      transactions: [txnForeignB],
      activeUserId: 'usr-a',
      isGuest: false,
      activeToken: 'usr_valid_a',
      onAdminView: false,
      storage: foreignStore,
    });
    assert.deepEqual(written, [], 'Foreign transactions must be filtered out');
    assert.equal(foreignStore.getItem('ff_tournament_transactions'), null, 'Foreign-only transactions must clear existing cache rather than persist foreign data');
  }

  // 5. Unscoped transaction must not be persisted
  {
    const unscopedStore = createMemoryStorage({ ff_tournament_transactions: JSON.stringify([txnOwnedA]) });
    const written = writeScopedUserTransactionCache({
      transactions: [txnUnscoped],
      activeUserId: 'usr-a',
      isGuest: false,
      activeToken: 'usr_valid_a',
      onAdminView: false,
      storage: unscopedStore,
    });
    assert.deepEqual(written, [], 'Unscoped transactions without valid matching userId must be rejected');
    assert.equal(unscopedStore.getItem('ff_tournament_transactions'), null, 'Unscoped-only transactions must not leave stale cache');
  }

  // 6. Valid authenticated user: only exact matching userId transactions persisted
  {
    const validStore = createMemoryStorage();
    const written = writeScopedUserTransactionCache({
      transactions: [txnOwnedA, txnForeignB, txnUnscoped],
      activeUserId: 'usr-a',
      isGuest: false,
      activeToken: 'usr_valid_a',
      onAdminView: false,
      storage: validStore,
    });
    assert.deepEqual(written.map((t) => t.id), ['TXN-OWN-A'], 'Only transactions owned by activeUserId may be returned');
    const stored = JSON.parse(validStore.getItem('ff_tournament_transactions') || '[]');
    assert.deepEqual(stored.map((t: Transaction) => t.id), ['TXN-OWN-A'], 'Only transactions matching activeUserId may be persisted');
  }

  // 7. Admin context: admin-wide transactions must not overwrite normal user's transaction cache
  {
    const existingUserCache = JSON.stringify([txnOwnedA]);
    const adminStore = createMemoryStorage({ ff_tournament_transactions: existingUserCache });
    const written = writeScopedUserTransactionCache({
      transactions: [txnOwnedA, txnForeignB, txnUnscoped],
      activeUserId: 'usr-a',
      isGuest: false,
      activeToken: 'usr_valid_a',
      onAdminView: true,
      storage: adminStore,
    });
    assert.deepEqual(written, [], 'Admin context must not return or persist admin-wide transactions into user cache');
    assert.equal(
      adminStore.getItem('ff_tournament_transactions'),
      existingUserCache,
      'Admin-wide transaction data must not overwrite the normal user transaction cache'
    );
  }
  console.log('✓ Test 1 Passed: Logout clears transaction/order state & caches synchronously while preserving unrelated settings');
}

// ---------------------------------------------------------------------------
// SCENARIO 2: Guest Mode cannot see User A's transactions & guest balances stay 0
// ---------------------------------------------------------------------------
{
  const staleUserA = JSON.stringify({
    id: 'usr-a',
    username: 'UserA',
    balance: 500,
    diamondBalance: 250,
    isGuest: false,
  });
  const staleTxnsA = JSON.stringify([
    makeTxn({ id: 'TXN-A1', userId: 'usr-a', amount: 500 }),
    makeTxn({ id: 'TXN-A2', userId: 'usr-a', walletModule: 'diamond', amount: 250 }),
  ]);

  const guestInit = resolveInitialSessionState({
    isLoggedIn: false,
    rawUser: staleUserA,
    rawTransactions: staleTxnsA,
  });

  assert.equal(guestInit.user.id, GUEST_USER.id);
  assert.equal(guestInit.user.isGuest, true);
  assert.equal(guestInit.user.balance, 0, 'Guest tournament balance must always be 0');
  assert.equal(guestInit.user.diamondBalance, 0, 'Guest diamond balance must always be 0');
  assert.deepEqual(guestInit.transactions, [], 'Guest Mode must never expose User A transactions');
  assert.equal(guestInit.shouldRemoveUserCache, true, 'Stale user cache must be flagged for removal in Guest Mode');
  assert.equal(guestInit.shouldRemoveTxnCache, true, 'Stale transaction cache must be flagged for removal in Guest Mode');
  console.log('✓ Test 2 Passed: Guest Mode isolates transactions and keeps balances at 0');
}

// ---------------------------------------------------------------------------
// SCENARIO 3: User B logging in / initializing cannot inherit User A's
// transactions or profile fields
// ---------------------------------------------------------------------------
{
  const userAState: User = {
    ...GUEST_USER,
    id: 'usr-a',
    username: 'UserA',
    email: 'a@example.com',
    phone: '01711111111',
    balance: 450,
    diamondBalance: 180,
    matchesJoined: 12,
    totalWon: 900,
    freeFireUid: '111222333',
    freeFireIgn: 'KingA',
    isGuest: false,
  };

  // Direct account switch from User A -> User B
  const { nextUser: userB, switchedAccount } = applyAuthenticatedLoginUser(userAState, {
    username: 'UserB',
    email: 'b@example.com',
    authProvider: 'password',
    userId: 'usr-b',
    freeFireUid: '',
    freeFireIgn: '',
    balance: 50,
    diamondBalance: 25,
  });

  assert.equal(switchedAccount, true, 'Switching from User A to User B must set switchedAccount=true');
  assert.equal(userB.id, 'usr-b');
  assert.equal(userB.username, 'UserB');
  assert.equal(userB.email, 'b@example.com');
  assert.equal(userB.phone, '', 'User B must not inherit User A phone number');
  assert.equal(userB.matchesJoined, 0, 'User B must not inherit User A matchesJoined');
  assert.equal(userB.totalWon, 0, 'User B must not inherit User A totalWon');
  assert.equal(userB.balance, 50);
  assert.equal(userB.diamondBalance, 25);
  assert.equal(userB.isGuest, false);

  // Also test startup initialization when ff_tournament_user is User B,
  // but ff_tournament_transactions still contains User A's transactions (including an unscoped legacy txn)
  const contaminatedTxns = JSON.stringify([
    makeTxn({ id: 'TXN-A1', userId: 'usr-a', amount: 500 }),
    makeTxn({ id: 'TXN-UNSCOPED', userId: undefined, amount: 999 }),
  ]);
  const userBInit = resolveInitialSessionState({
    isLoggedIn: true,
    rawUser: JSON.stringify({ id: 'usr-b', username: 'UserB', phone: '01822222222', isGuest: false }),
    rawTransactions: contaminatedTxns,
  });

  assert.deepEqual(userBInit.transactions, [], 'User B must not inherit User A or tainted unscoped transactions');
  assert.equal(userBInit.user.balance, 0);
  assert.equal(userBInit.user.diamondBalance, 0);
  assert.equal(userBInit.shouldRemoveTxnCache, true);

  // Verify clearTransactionAndOrderCaches clears transaction/order keys WITHOUT clearing ff_is_logged_in
  const loginStorage = createMemoryStorage({
    ff_is_logged_in: 'true',
    bd_esports_user_token: 'usr_token_b',
    ff_tournament_transactions: contaminatedTxns,
    bd_esports_my_local_orders: JSON.stringify([makeTxn({ id: 'ORD-A1', userId: 'usr-a' })]),
    bd_esports_my_order_ids: JSON.stringify(['ORD-A1']),
    bd_esports_guest_order_tokens: JSON.stringify({ 'ORD-A1': 'tok-a' }),
  });
  clearTransactionAndOrderCaches(loginStorage);
  assert.equal(loginStorage.getItem('ff_is_logged_in'), 'true', 'Login flag must stay intact on account switch cleanup');
  assert.equal(loginStorage.getItem('bd_esports_user_token'), 'usr_token_b', 'Active user token must stay intact on account switch cleanup');
  assert.equal(loginStorage.getItem('ff_tournament_transactions'), null);
  assert.equal(loginStorage.getItem('bd_esports_my_local_orders'), null);
  assert.equal(loginStorage.getItem('bd_esports_my_order_ids'), null);
  assert.equal(loginStorage.getItem('bd_esports_guest_order_tokens'), null);
  console.log('✓ Test 3 Passed: User B cannot inherit User A transactions or account metadata');
}

// ---------------------------------------------------------------------------
// SCENARIO 4: Missing, empty, non-array, or malformed ff_tournament_transactions
// handled safely with consistent balance/diamondBalance hydration
// ---------------------------------------------------------------------------
{
  const cachedUserWithStaleDiamond = JSON.stringify({
    id: 'usr-c',
    username: 'UserC',
    balance: 140,
    diamondBalance: 999, // Previous bug allowed this to leak when rawTransactions === null!
    isGuest: false,
  });

  for (const [label, rawTxns, expectedRemoveTxn] of [
    ['missing (null)', null, false],
    ['empty array string', '[]', false],
    ['malformed JSON', '{bad-json', true],
    ['non-array JSON object', '{"id":"TXN-1"}', true],
  ] as Array<[string, string | null, boolean]>) {
    const res = resolveInitialSessionState({
      isLoggedIn: true,
      rawUser: cachedUserWithStaleDiamond,
      rawTransactions: rawTxns,
    });
    assert.deepEqual(res.transactions, [], `Case "${label}": transactions must be []`);
    assert.equal(res.user.balance, 0, `Case "${label}": tournament balance must be 0`);
    assert.equal(res.user.diamondBalance, 0, `Case "${label}": diamondBalance must be 0 (consistent with balance)`);
    assert.equal(res.user.isGuest, false, `Case "${label}": valid logged-in user must not be turned into guest`);
    assert.equal(res.shouldRemoveTxnCache, expectedRemoveTxn, `Case "${label}": shouldRemoveTxnCache mismatch`);
  }
  console.log('✓ Test 4 Passed: Missing/malformed/non-array ff_tournament_transactions safely hydrates 0/0 consistently');
}

// ---------------------------------------------------------------------------
// SCENARIO 5 & 6: Password login and Google login flows preserve server
// diamondBalance and remain compatible when diamondBalance is omitted
// ---------------------------------------------------------------------------
{
  const loginScreenSrc = fs.readFileSync(path.resolve('src/components/LoginScreen.tsx'), 'utf-8');
  const googleModalSrc = fs.readFileSync(path.resolve('src/components/GoogleSignInModal.tsx'), 'utf-8');
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf-8');

  // Verify LoginScreenProps accepts 9th diamondBalance argument
  assert.match(
    loginScreenSrc,
    /onLogin:\s*\([\s\S]*?balance\?:\s*number,\s*diamondBalance\?:\s*number\s*\)\s*=>\s*void/,
    'LoginScreenProps.onLogin must declare diamondBalance?: number as 9th parameter'
  );

  // Verify all 3 LoginScreen onLogin call sites (password, direct Google, GoogleSignInModal) pass 9 args
  const onLoginCalls = [...loginScreenSrc.matchAll(/onLogin\(([\s\S]*?)\);/g)];
  assert.equal(onLoginCalls.length, 3, 'LoginScreen.tsx must have exactly 3 onLogin calls (password, Google, GoogleSignInModal)');
  for (const match of onLoginCalls) {
    assert.ok(
      match[1].includes('diamondBalance'),
      `Every onLogin call in LoginScreen.tsx must forward diamondBalance cleanly:\n${match[0]}`
    );
  }

  // Verify GoogleAccount declares diamondBalance?: number and ALL 4 onSelectAccount calls propagate diamondBalance
  assert.match(
    googleModalSrc,
    /export interface GoogleAccount\s*\{[\s\S]*?diamondBalance\?:\s*number;/,
    'GoogleAccount interface must declare optional diamondBalance?: number'
  );
  const selectAccountCalls = [...googleModalSrc.matchAll(/onSelectAccount\(\{([\s\S]*?)\}\);/g)];
  assert.equal(selectAccountCalls.length, 4, 'GoogleSignInModal.tsx must have exactly 4 onSelectAccount call sites');
  for (const match of selectAccountCalls) {
    assert.ok(
      match[1].includes('diamondBalance:'),
      `Every onSelectAccount call in GoogleSignInModal.tsx must propagate diamondBalance cleanly:\n${match[0]}`
    );
    assert.ok(
      !match[1].includes('diamondBalance: res.user.balance') && !match[1].includes('diamondBalance: exchangeRes.user.balance'),
      `GoogleSignInModal.tsx must NEVER map wallet balance into diamondBalance:\n${match[0]}`
    );
  }

  // Verify App.tsx Google redirect auto-login also passes diamondBalance
  assert.match(
    appSrc,
    /checkRedirectAuthResult\(\)[\s\S]*?handleLogin\([\s\S]*?res\.user\.balance[\s\S]*?diamondBalance[\s\S]*?\);/,
    'App.tsx Google redirect auto-login must forward diamondBalance to handleLogin'
  );

  // Runtime check: Google login WITH server diamondBalance vs omitted diamondBalance
  const googleWithDiamond = applyAuthenticatedLoginUser(GUEST_USER, {
    username: 'GooglePro',
    email: 'gp@gmail.com',
    authProvider: 'google',
    userId: 'usr_g_1',
    balance: 120,
    diamondBalance: 340,
  });
  assert.equal(googleWithDiamond.nextUser.balance, 120);
  assert.equal(googleWithDiamond.nextUser.diamondBalance, 340);

  const googleWithoutDiamond = applyAuthenticatedLoginUser(GUEST_USER, {
    username: 'GoogleModalUser',
    email: 'gm@gmail.com',
    authProvider: 'google',
    userId: 'usr_g_2',
    balance: 120,
    diamondBalance: undefined,
  });
  assert.equal(googleWithoutDiamond.nextUser.balance, 120);
  assert.equal(
    googleWithoutDiamond.nextUser.diamondBalance,
    0,
    'Missing diamondBalance on new login must default to 0 and NEVER copy wallet balance'
  );
  console.log('✓ Test 5 & 6 Passed: Password & all 4 Google login modal paths propagate independent diamondBalance cleanly');
}

// ---------------------------------------------------------------------------
// SCENARIO 7: Wallet balance and diamondBalance remain completely independent
// ---------------------------------------------------------------------------
{
  const txnsForUserD: Transaction[] = [
    // Tournament deposit: +200, match entry: -50 => Tournament balance = 150
    makeTxn({ id: 'T1', userId: 'usr-d', type: 'deposit', walletModule: 'tournament', amount: 200, status: 'approved' }),
    makeTxn({ id: 'T2', userId: 'usr-d', type: 'match_entry', amount: 50, status: 'approved' }),
    // Diamond deposit: +500, wallet diamond purchase: -120 => Diamond balance = 380
    makeTxn({ id: 'D1', userId: 'usr-d', type: 'deposit', walletModule: 'diamond', amount: 500, status: 'approved' }),
    makeTxn({ id: 'D2', userId: 'usr-d', type: 'topup_purchase', paymentMethod: 'wallet', amount: 120, status: 'approved' }),
    // Direct-pay topup purchase should NOT deduct diamond wallet
    makeTxn({ id: 'D3', userId: 'usr-d', type: 'topup_purchase', paymentMethod: 'bKash', amount: 99, status: 'approved' }),
  ];

  const initD = resolveInitialSessionState({
    isLoggedIn: true,
    rawUser: JSON.stringify({ id: 'usr-d', username: 'UserD', isGuest: false }),
    rawTransactions: JSON.stringify(txnsForUserD),
  });
  assert.equal(initD.user.balance, 150, 'Tournament balance must equal 200 - 50 = 150');
  assert.equal(initD.user.diamondBalance, 380, 'Diamond balance must equal 500 - 120 = 380');

  const { nextUser: afterLogin } = applyAuthenticatedLoginUser(initD.user, {
    username: 'UserD',
    userId: 'usr-d',
    authProvider: 'password',
    balance: 0,
    diamondBalance: 410,
  });
  assert.equal(afterLogin.balance, 0, 'Wallet balance 0 must not be overwritten by diamondBalance');
  assert.equal(afterLogin.diamondBalance, 410, 'Diamond balance 410 must not be overwritten by wallet balance');
  console.log('✓ Test 7 Passed: Tournament balance and Diamond balance stay completely independent');
}

// ---------------------------------------------------------------------------
// SCENARIO 8: Legitimate authenticated session restoration still works without
// accidentally logging out valid users
// ---------------------------------------------------------------------------
{
  const validTxns = [
    makeTxn({ id: 'V1', userId: 'usr-valid', type: 'deposit', walletModule: 'tournament', amount: 250, status: 'approved' }),
    makeTxn({ id: 'V2', userId: 'usr-valid', type: 'deposit', walletModule: 'diamond', amount: 90, status: 'approved' }),
  ];

  const restored = resolveInitialSessionState({
    isLoggedIn: true,
    rawUser: JSON.stringify({
      id: 'usr-valid',
      username: 'ValidGamer',
      email: 'valid@example.com',
      phone: '01755555555',
      isGuest: false,
    }),
    rawTransactions: JSON.stringify(validTxns),
  });
  assert.equal(restored.user.isGuest, false);
  assert.equal(restored.user.id, 'usr-valid');
  assert.equal(restored.user.balance, 250);
  assert.equal(restored.user.diamondBalance, 90);
  assert.equal(restored.transactions.length, 2);
  assert.equal(restored.shouldRemoveUserCache, false);
  assert.equal(restored.shouldRemoveTxnCache, false);

  const partialRestore = resolveInitialSessionState({
    isLoggedIn: true,
    rawUser: '{corrupt-json',
    rawTransactions: null,
  });
  assert.equal(partialRestore.user.balance, 0);
  assert.equal(partialRestore.user.diamondBalance, 0);
  assert.deepEqual(partialRestore.transactions, []);
  assert.equal(partialRestore.shouldRemoveUserCache, true);

  const filtered = filterOutFakeTransactions([
    makeTxn({ id: 'w-999' }),
    makeTxn({ id: 'SEC-SPOOF-1' }),
    makeTxn({ id: 'TXN-REAL-1', userId: 'usr-valid' }),
  ]);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'TXN-REAL-1');

  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf-8');
  assert.ok(
    appSrc.includes('Network issue during startup check; preserving authenticated local state.'),
    'Startup network fallback for valid usr_ tokens must remain intact'
  );
  console.log('✓ Test 8 Passed: Legitimate authenticated session restoration works without accidental logout');
}

// ===========================================================================
// PHASE 3.5A.2 RUNTIME SECURITY & ISOLATION TESTS (Executing real api.ts + App helpers)
// ===========================================================================
import {
  applySyncedUserState,
  filterOwnedLocalOrders,
  resolveStartupOfflineAuthDecision,
  shouldAcceptSseTransaction,
} from '../src/App';
import {
  clearUserToken,
  fetchMatchEvidence,
  fetchRemoteNotifications,
  fetchSyncAllData,
  getUserToken,
  logoutUserApi,
  placeTopupOrderRemote,
  setUserToken,
  unregisterFcmTokenRemote,
} from '../src/api';

function installBrowserTestEnv(opts?: { pathname?: string; search?: string; hash?: string }) {
  const storage = createMemoryStorage();
  const dispatchedEvents: Array<{ type: string; detail: any }> = [];
  let cookieStr = '';

  const win: any = {
    location: {
      origin: 'https://app.test.local',
      hostname: 'app.test.local',
      pathname: opts?.pathname ?? '/',
      search: opts?.search ?? '',
      hash: opts?.hash ?? '',
    },
    dispatchEvent(evt: any) {
      dispatchedEvents.push({ type: evt?.type, detail: evt?.detail });
      return true;
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const doc: any = {
    get cookie() {
      return cookieStr;
    },
    set cookie(val: string) {
      const [pair] = String(val).split(';');
      const eqIdx = pair.indexOf('=');
      if (eqIdx > 0) {
        const key = pair.slice(0, eqIdx).trim();
        const value = pair.slice(eqIdx + 1).trim();
        const parts = new Map<string, string>();
        for (const chunk of cookieStr.split(';').filter(Boolean)) {
          const idx = chunk.indexOf('=');
          if (idx > 0) parts.set(chunk.slice(0, idx).trim(), chunk.slice(idx + 1).trim());
        }
        if (val.includes('Max-Age=0')) {
          parts.delete(key);
        } else {
          parts.set(key, value);
        }
        cookieStr = Array.from(parts.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
      }
    },
  };

  class MockCustomEvent {
    type: string;
    detail: any;
    constructor(type: string, init?: { detail?: any }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }

  (globalThis as any).localStorage = storage;
  (globalThis as any).window = win;
  (globalThis as any).document = doc;
  (globalThis as any).CustomEvent = MockCustomEvent;

  return { storage, dispatchedEvents, win, doc };
}

async function runPhase35A2AsyncTests() {
  const origFetch = globalThis.fetch;

  try {
    // -----------------------------------------------------------------------
    // SCENARIO 9: fetchSyncAllData MUST NOT write ff_tournament_transactions
    // directly & preserves authoritative user payload
    // -----------------------------------------------------------------------
    {
      const { storage } = installBrowserTestEnv({ pathname: '/' });
      storage.setItem('bd_esports_user_token', 'usr_token_a_12345');

      (globalThis as any).fetch = async () =>
        new Response(
          JSON.stringify({
            settings: { bkashNumber: '01612456053' },
            notice: { enabled: true, title: 'Hi', content: [] },
            matches: [],
            transactions: [makeTxn({ id: 'TXN-STALE-A', userId: 'usr-a', amount: 350 })],
            notifications: [],
            banners: [],
            vouchers: [],
            user: {
              id: 'usr-a',
              username: 'UserA',
              balance: 350,
              diamondBalance: 125,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );

      const syncRes = await fetchSyncAllData();
      assert.ok(syncRes, 'fetchSyncAllData must return sync object');
      assert.equal(
        storage.getItem('ff_tournament_transactions'),
        null,
        'fetchSyncAllData must NEVER directly write ff_tournament_transactions before App epoch/token checks'
      );
      assert.ok(syncRes!.user, 'fetchSyncAllData must extract and return data.user');
      assert.equal(syncRes!.user.id, 'usr-a');
      assert.equal(syncRes!.user.balance, 350);
      assert.equal(syncRes!.user.diamondBalance, 125);
      console.log('✓ Test 9 Passed: fetchSyncAllData omits direct ff_tournament_transactions write & preserves authoritative user');
    }

    // -----------------------------------------------------------------------
    // SCENARIO 10: Admin token fallback blocked in normal user context,
    // preserved in legitimate admin context (sync-all, notifications, topup, evidence)
    // -----------------------------------------------------------------------
    {
      const { storage, win } = installBrowserTestEnv({ pathname: '/' });
      storage.setItem('bd_esports_admin_token', 'adm_secret_owner_999');
      // Normal user is Guest (no user token) OR regular user (usr_normal_1)

      const seenAuthHeaders: Array<{ url: string; auth: string | null }> = [];
      (globalThis as any).fetch = async (url: string, init?: RequestInit) => {
        const hdrs = (init?.headers || {}) as Record<string, string>;
        seenAuthHeaders.push({
          url: String(url),
          auth: hdrs['Authorization'] || hdrs['authorization'] || null,
        });
        if (String(url).includes('/api/notifications')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            success: true,
            settings: { bkashNumber: '01612456053' },
            notice: { enabled: true, title: 'Hi', content: [] },
            matches: [],
            transactions: [],
            notifications: [],
            banners: [],
            vouchers: [],
            submissions: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      };

      // Case A: Normal user context (Guest) with stale adminToken in storage
      await fetchSyncAllData();
      await fetchRemoteNotifications();
      await placeTopupOrderRemote({
        packageId: 'pkg-1',
        playerUid: '123456',
        paymentMethod: 'bkash',
      });
      await fetchMatchEvidence('m-1');

      for (const reqLog of seenAuthHeaders) {
        assert.notEqual(
          reqLog.auth,
          'Bearer adm_secret_owner_999',
          `Normal user context (${reqLog.url}) must NEVER send adminToken`
        );
      }

      // Case B: Normal logged-in user (usr_normal_1) still has adminToken cached
      seenAuthHeaders.length = 0;
      storage.setItem('bd_esports_user_token', 'usr_normal_1');
      await fetchSyncAllData();
      await fetchRemoteNotifications();
      await fetchMatchEvidence('m-1');
      for (const reqLog of seenAuthHeaders) {
        assert.equal(
          reqLog.auth,
          'Bearer usr_normal_1',
          `Normal authenticated user context (${reqLog.url}) must send userToken only`
        );
      }

      // Case C: Legitimate admin context (/admin route) STILL uses adminToken
      seenAuthHeaders.length = 0;
      win.location.pathname = '/admin';
      await fetchSyncAllData();
      await fetchRemoteNotifications();
      await fetchMatchEvidence('m-1');
      assert.ok(
        seenAuthHeaders.every((r) => r.auth === 'Bearer adm_secret_owner_999'),
        'Legitimate admin context must continue using adminToken'
      );
      console.log('✓ Test 10 Passed: Admin token blocked in normal user context and preserved in admin context');
    }

    // -----------------------------------------------------------------------
    // SCENARIO 11: Authoritative sync user hydration & cross-user rejection
    // -----------------------------------------------------------------------
    {
      const userAPrev: User = {
        ...GUEST_USER,
        id: 'usr-a',
        username: 'UserA',
        balance: 10,
        diamondBalance: 20,
        isGuest: false,
      };

      // Server authoritative update for User A (independent balances)
      const updatedA = applySyncedUserState({
        prevUser: userAPrev,
        remoteUser: { id: 'usr-a', username: 'UserA', balance: 400, diamondBalance: 75 },
        remoteTransactions: [],
        tokenAtStart: 'usr_a_token',
      });
      assert.equal(updatedA.balance, 400);
      assert.equal(updatedA.diamondBalance, 75);
      assert.equal(updatedA.isGuest, false);

      // Foreign user mismatch rejected
      const mismatchRes = applySyncedUserState({
        prevUser: userAPrev,
        remoteUser: { id: 'usr-foreign', username: 'Hacker', balance: 99999, diamondBalance: 99999 },
        remoteTransactions: [],
        tokenAtStart: 'usr_a_token',
      });
      assert.equal(mismatchRes.id, 'usr-a', 'Foreign synced user must NOT overwrite active user');
      assert.equal(mismatchRes.balance, 10);

      // Hydrating from partial offline state (prevUser was INITIAL_USER/guest while usr_ token was valid)
      const hydrated = applySyncedUserState({
        prevUser: { ...GUEST_USER },
        remoteUser: { id: 'usr-a', username: 'UserA', balance: 250, diamondBalance: 0 },
        remoteTransactions: [],
        tokenAtStart: 'usr_a_token',
      });
      assert.equal(hydrated.id, 'usr-a');
      assert.equal(hydrated.balance, 250);
      assert.equal(hydrated.diamondBalance, 0, 'diamondBalance 0 must never fall back to wallet balance');
      assert.equal(hydrated.isGuest, false);

      // Fallback when remoteUser omits balance / diamondBalance -> computes independently from txns
      const fallbackRes = applySyncedUserState({
        prevUser: userAPrev,
        remoteUser: { id: 'usr-a', username: 'UserA' },
        remoteTransactions: [
          makeTxn({ id: 'T1', userId: 'usr-a', type: 'deposit', walletModule: 'tournament', amount: 180, status: 'approved' }),
          makeTxn({ id: 'D1', userId: 'usr-a', type: 'deposit', walletModule: 'diamond', amount: 65, status: 'approved' }),
        ],
        tokenAtStart: 'usr_a_token',
      });
      assert.equal(fallbackRes.balance, 180);
      assert.equal(fallbackRes.diamondBalance, 65);
      console.log('✓ Test 11 Passed: Sync user hydration keeps balances independent & rejects foreign user payloads');
    }

    // -----------------------------------------------------------------------
    // SCENARIO 12: Delayed User A logout cannot wipe User B's token/session
    // & captures exact User A token for revocation and FCM unregistration
    // -----------------------------------------------------------------------
    {
      const { storage, dispatchedEvents } = installBrowserTestEnv({ pathname: '/' });

      let resolveLogoutFetch!: () => void;
      const logoutRequestPromise = new Promise<void>((r) => {
        resolveLogoutFetch = r;
      });

      const revokedLogoutTokens: string[] = [];
      const fcmDeleteAuthTokens: string[] = [];

      (globalThis as any).fetch = async (url: string, init?: RequestInit) => {
        const hdrs = (init?.headers || {}) as Record<string, string>;
        const auth = hdrs['Authorization'] || hdrs['authorization'] || '';
        if (String(url).includes('/api/auth/logout')) {
          revokedLogoutTokens.push(auth);
          await logoutRequestPromise;
        } else if (String(url).includes('/api/fcm/token')) {
          fcmDeleteAuthTokens.push(auth);
        }
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };

      // Step 1: User A logged in
      setUserToken('usr_token_A_1111');
      dispatchedEvents.length = 0;

      // Simulate handleLogout synchronous pre-await actions
      const tokenToRevoke = getUserToken();
      clearUserToken(); // Synchronous token clear for User A!
      assert.equal(getUserToken(), null, 'User A token must be cleared synchronously on logout');
      assert.equal(
        dispatchedEvents.filter((e) => e.type === 'user_auth_changed').length,
        1,
        'Logout must fire user_auth_changed once, without duplicate events'
      );

      // Kick off delayed async logout + FCM unregistration with captured User A token
      const fcmPromise = unregisterFcmTokenRemote('fcm_dev_token_A', {
        audience: 'user',
        authToken: tokenToRevoke || undefined,
      });
      const logoutPromise = logoutUserApi({
        token: tokenToRevoke,
        clearLocalStorage: false,
      });

      // Step 2: BEFORE User A's async requests resolve, User B logs in!
      setUserToken('usr_token_B_2222');
      storage.setItem('ff_is_logged_in', 'true');

      // Step 3: User A's delayed network calls finish now
      resolveLogoutFetch();
      await Promise.all([fcmPromise, logoutPromise]);

      // Verify User B's token/session survived completely untouched!
      assert.equal(getUserToken(), 'usr_token_B_2222', 'Delayed User A logout must NEVER wipe User B token');
      assert.equal(storage.getItem('ff_is_logged_in'), 'true', 'Delayed User A logout must NEVER wipe User B ff_is_logged_in');
      assert.ok(
        revokedLogoutTokens.length >= 1 && revokedLogoutTokens.every((t) => t === 'Bearer usr_token_A_1111'),
        'Server logout must revoke captured User A token across endpoints, not User B'
      );
      assert.ok(
        fcmDeleteAuthTokens.length >= 1 && fcmDeleteAuthTokens.every((t) => t === 'Bearer usr_token_A_1111'),
        'FCM unregister must use captured User A token across endpoints, not User B'
      );

      // Even if logoutUserApi is called directly with explicit token & default clearLocalStorage when User B took over:
      await logoutUserApi({ token: 'usr_token_A_1111' });
      assert.equal(getUserToken(), 'usr_token_B_2222', 'logoutUserApi must refuse clearing storage if active token already belongs to User B');
      console.log('✓ Test 12 Passed: Delayed User A logout revokes User A token & cannot wipe User B session');
    }

    // -----------------------------------------------------------------------
    // SCENARIO 13: Offline startup edge — valid usr_ token preserved when
    // ff_tournament_user is missing or corrupted; guest never authenticated
    // -----------------------------------------------------------------------
    {
      const missingProfile = resolveStartupOfflineAuthDecision({
        token: 'usr_valid_offline_token',
        rawUser: null,
      });
      assert.equal(missingProfile.authState, 'authenticated', 'Valid usr_ token offline must stay authenticated when ff_tournament_user is missing');
      assert.equal(missingProfile.clearCorruptUserCache, false);

      const corruptProfile = resolveStartupOfflineAuthDecision({
        token: 'usr_valid_offline_token',
        rawUser: '{broken-json',
      });
      assert.equal(corruptProfile.authState, 'authenticated', 'Valid usr_ token offline must stay authenticated when ff_tournament_user is corrupt');
      assert.equal(corruptProfile.clearCorruptUserCache, true, 'Corrupt ff_tournament_user must be flagged for removal');

      const guestNoToken = resolveStartupOfflineAuthDecision({
        token: null,
        rawUser: JSON.stringify({ id: 'usr-a', username: 'UserA' }),
      });
      assert.equal(guestNoToken.authState, 'login', 'Unauthenticated guest without usr_ token must NEVER authenticate');

      const fakeToken = resolveStartupOfflineAuthDecision({
        token: 'spoofed_token',
        rawUser: null,
      });
      assert.equal(fakeToken.authState, 'login', 'Non-usr token must NEVER authenticate');
      console.log('✓ Test 13 Passed: Offline startup preserves valid usr_ sessions safely & blocks unauthenticated guests');
    }

    // -----------------------------------------------------------------------
    // SCENARIO 14: Guest & account-owned bd_esports_my_local_orders / SSE isolation
    // -----------------------------------------------------------------------
    {
      const trackedGuestIds = new Set<string>(['ORD-GUEST-1']);

      const mixedOrders: Transaction[] = [
        makeTxn({ id: 'ORD-A', orderId: 'ORD-A', userId: 'usr-a', type: 'topup_purchase', amount: 100 }),
        makeTxn({ id: 'ORD-B', orderId: 'ORD-B', userId: 'usr-b', type: 'topup_purchase', amount: 200 }),
        makeTxn({ id: 'ORD-GUEST-1', orderId: 'ORD-GUEST-1', userId: 'usr_direct_abc', type: 'topup_purchase', amount: 50 }),
        makeTxn({ id: 'TXN-DEP-A', userId: 'usr-a', type: 'deposit', amount: 500 }),
      ];

      // Guest mode rejects Account A & B orders and non-topup txns
      const guestOrders = filterOwnedLocalOrders(mixedOrders, {
        activeUserId: 'guest',
        isGuest: true,
        trackedOrderIds: trackedGuestIds,
      });
      assert.deepEqual(
        guestOrders.map((o) => o.id),
        ['ORD-GUEST-1'],
        'Guest local orders must exclude authenticated account orders'
      );

      // Account B rejects Account A & Guest orders
      const userBOrders = filterOwnedLocalOrders(mixedOrders, {
        activeUserId: 'usr-b',
        isGuest: false,
        trackedOrderIds: trackedGuestIds,
      });
      assert.deepEqual(
        userBOrders.map((o) => o.id),
        ['ORD-B'],
        'User B local orders must exclude Account A and Guest orders'
      );

      // SSE guard blocks foreign user transaction in User B normal view
      assert.equal(
        shouldAcceptSseTransaction(makeTxn({ id: 'SSE-A', userId: 'usr-a' }), {
          activeUserId: 'usr-b',
          isGuest: false,
          onAdminView: false,
        }),
        false,
        'User B SSE handler must reject User A transaction'
      );

      // SSE guard blocks Account A order in Guest mode
      assert.equal(
        shouldAcceptSseTransaction(makeTxn({ id: 'SSE-A2', userId: 'usr-a', type: 'topup_purchase', orderId: 'ORD-A' }), {
          activeUserId: 'guest',
          isGuest: true,
          onAdminView: false,
          trackedOrderIds: trackedGuestIds,
        }),
        false,
        'Guest SSE handler must reject Account A order'
      );

      // Verify handleSuccessShopOrder no longer writes ff_tournament_transactions in guest mode
      const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf-8');
      assert.match(
        appSrc,
        /handleSuccessShopOrder[\s\S]*?if \(isGuestSession\) \{\s*localStorage\.removeItem\('ff_tournament_transactions'\);/,
        'handleSuccessShopOrder must never write ff_tournament_transactions for Guest sessions'
      );
      console.log('✓ Test 14 Passed: Guest & per-account local orders and SSE updates stay strictly isolated');
    }

    console.log('\n🎉 ALL 14 PHASE 3.5A + 3.5A.2 TESTS PASSED!');
  } finally {
    globalThis.fetch = origFetch;
  }
}

runPhase35A2AsyncTests().catch((err) => {
  console.error('❌ PHASE 3.5A.2 TEST FAILED:', err);
  process.exit(1);
});
