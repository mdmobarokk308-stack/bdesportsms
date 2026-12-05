import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Transaction } from '../src/types';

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
    clear(): void {
      map.clear();
    },
    dump(): Record<string, string> {
      return Object.fromEntries(map.entries());
    },
  };
}

function installMockBrowser(opts?: { pathname?: string; search?: string; hash?: string }) {
  const local = createMemoryStorage();
  const session = createMemoryStorage();
  const win: any = {
    location: {
      origin: 'https://app.test.local',
      hostname: 'app.test.local',
      pathname: opts?.pathname ?? '/',
      search: opts?.search ?? '',
      hash: opts?.hash ?? '',
      href: 'https://app.test.local/',
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
    atob(b64: string) {
      return Buffer.from(b64, 'base64').toString('binary');
    },
  };
  win.self = win;
  win.top = win;
  const doc: any = { cookie: '' };
  class MockCustomEvent {
    type: string;
    detail: any;
    constructor(type: string, init?: { detail?: any }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  class MockEvent {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  }

  (globalThis as any).localStorage = local;
  (globalThis as any).sessionStorage = session;
  (globalThis as any).window = win;
  (globalThis as any).document = doc;
  (globalThis as any).CustomEvent = MockCustomEvent;
  (globalThis as any).Event = MockEvent;
  return { local, session, win, doc };
}

const makeTxn = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: 'TXN-1',
  type: 'deposit',
  amount: 100,
  status: 'approved',
  date: '2026-11-25',
  description: 'Test txn',
  ...overrides,
});

async function runTests() {
  const origFetch = globalThis.fetch;

  try {
    console.log('=== PHASE 3.5A.4B.2: TRANSACTION CACHE OWNERSHIP & ADMIN HANDLER ISOLATION ===');

    const env = installMockBrowser({ pathname: '/', search: '', hash: '' });
    const api = await import('../src/api');

    // -----------------------------------------------------------------------
    // PART A: src/api.ts saveTransactionRemote cache ownership runtime tests
    // -----------------------------------------------------------------------
    {
      // A1. Stale async response after logout / account switch must NOT write ff_tournament_transactions
      env.local.clear();
      env.session.clear();
      env.win.location.pathname = '/';
      env.win.location.search = '';

      api.setUserToken('usr_token_a');
      env.local.setItem('ff_tournament_user', JSON.stringify({ id: 'usr-a', username: 'UserA', isGuest: false }));
      env.local.setItem('ff_tournament_transactions', JSON.stringify([makeTxn({ id: 'OLD-A', userId: 'usr-a' })]));

      let resolveDelayedSave!: (val: Response) => void;
      (globalThis as any).fetch = async () =>
        new Promise<Response>((resolve) => {
          resolveDelayedSave = resolve;
        });

      const pendingSave = api.saveTransactionRemote(makeTxn({ id: 'TXN-STALE-A', userId: 'usr-a' }));
      // User A logs out & User B logs in while request is in flight
      api.clearUserToken();
      api.setUserToken('usr_token_b');
      env.local.setItem('ff_tournament_user', JSON.stringify({ id: 'usr-b', username: 'UserB', isGuest: false }));
      env.local.removeItem('ff_tournament_transactions');

      resolveDelayedSave(
        new Response(
          JSON.stringify({
            success: true,
            transaction: makeTxn({ id: 'TXN-STALE-A', userId: 'usr-a' }),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );
      const staleRes = await pendingSave;
      assert.equal(staleRes.success, true);
      assert.equal(
        env.local.getItem('ff_tournament_transactions'),
        null,
        'Stale saveTransactionRemote response after account switch must NEVER write User A txn to cache'
      );

      // A2. Unscoped or mismatched server txn must NEVER be written; Admin context must NEVER write TRANSACTIONS_KEY
      api.clearUserToken();
      api.setUserToken('usr_token_b');
      env.local.setItem('ff_tournament_user', JSON.stringify({ id: 'usr-b', username: 'UserB', isGuest: false }));
      env.local.setItem(
        'ff_tournament_transactions',
        JSON.stringify([
          makeTxn({ id: 'CONTAM-A', userId: 'usr-a' }),
          makeTxn({ id: 'UNSCOPED-1' }),
          makeTxn({ id: 'OWN-B1', userId: 'usr-b' }),
        ])
      );

      // Unscoped response must not pollute cache
      (globalThis as any).fetch = async () =>
        new Response(JSON.stringify({ success: true, transaction: makeTxn({ id: 'UNSCOPED-NEW' }) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      await api.saveTransactionRemote(makeTxn({ id: 'UNSCOPED-NEW' }));
      const afterUnscoped = JSON.parse(env.local.getItem('ff_tournament_transactions') || '[]');
      assert.equal(
        afterUnscoped.some((t: any) => t.id === 'UNSCOPED-NEW'),
        false,
        'Unscoped transaction must never be cached in ff_tournament_transactions'
      );

      // Legitimate owned response writes ONLY User B txns and strips foreign/unscoped entries
      (globalThis as any).fetch = async () =>
        new Response(JSON.stringify({ success: true, transaction: makeTxn({ id: 'OWN-B2', userId: 'usr-b' }) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      await api.saveTransactionRemote(makeTxn({ id: 'OWN-B2', userId: 'usr-b' }));
      const ownedCache = JSON.parse(env.local.getItem('ff_tournament_transactions') || '[]');
      assert.deepEqual(
        ownedCache.map((t: any) => t.id),
        ['OWN-B2', 'OWN-B1'],
        'saveTransactionRemote must cache only explicitly owned User B transactions and purge foreign/unscoped ones'
      );

      // Admin context must never write ff_tournament_transactions
      env.win.location.pathname = '/admin';
      env.win.location.search = '';
      (globalThis as any).fetch = async () =>
        new Response(JSON.stringify({ success: true, transaction: makeTxn({ id: 'ADM-TXN', userId: 'usr-b' }) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      await api.saveTransactionRemote(makeTxn({ id: 'ADM-TXN', userId: 'usr-b' }));
      const afterAdminCtx = JSON.parse(env.local.getItem('ff_tournament_transactions') || '[]');
      assert.equal(
        afterAdminCtx.some((t: any) => t.id === 'ADM-TXN'),
        false,
        'saveTransactionRemote in Admin context must never write ff_tournament_transactions'
      );
      env.win.location.pathname = '/';

      console.log('✓ Part A Passed: src/api.ts saveTransactionRemote cache ownership & stale-session isolation verified');
    }

    // -----------------------------------------------------------------------
    // PART B: Static verification of Admin handler isolation in src/App.tsx
    // -----------------------------------------------------------------------
    {
      const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf-8');
      assert.doesNotMatch(
        appSrc,
        /if\s*\(\s*!target\.userId\s*\|\|\s*target\.userId\s*===\s*user\.id\s*\)/,
        'handleApproveTransaction must not fall back to !target.userId'
      );
      assert.doesNotMatch(
        appSrc,
        /targetUserId\s*&&\s*targetUserId\.trim\(\)\)\s*\|\|\s*user\.id/,
        'handleAdjustUserBalance must not fall back to user.id'
      );
      assert.doesNotMatch(
        appSrc,
        /handleAdminDirectPayout[\s\S]{0,600}userId:\s*user\.id/,
        'handleAdminDirectPayout must not attribute payout to logged-in user.id'
      );
      console.log('✓ Part B Passed: src/App.tsx static Admin isolation guards verified');
    }

    // -----------------------------------------------------------------------
    // PART C: Runtime verification of exported src/App.tsx helpers
    // -----------------------------------------------------------------------
    {
      const appMod = await import('../src/App');
      const {
        filterStrictlyOwnedUserTransactions,
        writeScopedUserTransactionCache,
        filterOwnedLocalOrders,
        shouldAcceptSseTransaction,
        resolveInitialSessionState,
        resolveExplicitAdminTargetUserId,
        shouldApplyAdminActionToLocalUser,
      } = appMod;

      const mixed: Transaction[] = [
        makeTxn({ id: 'OWN-A', userId: 'usr-a', amount: 300 }),
        makeTxn({ id: 'FOREIGN-B', userId: 'usr-b', amount: 500 }),
        makeTxn({ id: 'UNSCOPED-1', amount: 900 }),
        makeTxn({ id: 'GUEST-1', userId: 'guest', amount: 50 }),
        makeTxn({ id: 'ADMIN-1', userId: 'admin', amount: 50 }),
      ];

      // 1. filterStrictlyOwnedUserTransactions excludes foreign, unscoped, guest, admin
      assert.deepEqual(
        filterStrictlyOwnedUserTransactions(mixed, 'usr-a').map((t) => t.id),
        ['OWN-A']
      );
      assert.deepEqual(filterStrictlyOwnedUserTransactions(mixed, 'guest'), []);
      assert.deepEqual(filterStrictlyOwnedUserTransactions(mixed, ''), []);

      // 2. writeScopedUserTransactionCache blocks Guest, missing token, Admin view, and writes only owned txns
      const storage = createMemoryStorage({ ff_tournament_transactions: '[{"id":"STALE"}]' });
      writeScopedUserTransactionCache({
        transactions: mixed,
        activeUserId: 'usr-a',
        isGuest: false,
        activeToken: 'usr_valid_a',
        onAdminView: true,
        storage,
      });
      assert.equal(
        storage.getItem('ff_tournament_transactions'),
        '[{"id":"STALE"}]',
        'Admin view must not overwrite user ff_tournament_transactions with Admin-wide txns'
      );

      writeScopedUserTransactionCache({
        transactions: mixed,
        activeUserId: 'usr-a',
        isGuest: false,
        activeToken: 'usr_valid_a',
        onAdminView: false,
        storage,
      });
      assert.deepEqual(
        JSON.parse(storage.getItem('ff_tournament_transactions') || '[]').map((t: any) => t.id),
        ['OWN-A']
      );

      writeScopedUserTransactionCache({
        transactions: mixed,
        activeUserId: 'guest',
        isGuest: true,
        activeToken: null,
        onAdminView: false,
        storage,
      });
      assert.equal(storage.getItem('ff_tournament_transactions'), null, 'Guest mode must remove ff_tournament_transactions');

      // 3. SSE & Local order strict ownership (reject unscoped and untracked guest orders)
      assert.equal(
        shouldAcceptSseTransaction(makeTxn({ id: 'SSE-UNSCOPED' }), {
          activeUserId: 'usr-a',
          isGuest: false,
          onAdminView: false,
        }),
        false,
        'Authenticated user SSE must reject unscoped transaction without userId'
      );
      assert.equal(
        shouldAcceptSseTransaction(makeTxn({ id: 'SSE-OTHER-GUEST', userId: 'usr_direct_other', type: 'topup_purchase', orderId: 'MS-OTHER' }), {
          activeUserId: 'guest',
          isGuest: true,
          onAdminView: false,
          trackedOrderIds: new Set(['MS-MY-1']),
        }),
        false,
        'Guest SSE must reject untracked usr_direct_ orders'
      );
      assert.deepEqual(
        filterOwnedLocalOrders(
          [makeTxn({ id: 'OTHER-GUEST', orderId: 'MS-OTHER', userId: 'usr_direct_other', type: 'topup_purchase' })],
          { activeUserId: 'guest', isGuest: true, trackedOrderIds: new Set() }
        ),
        [],
        'Guest with empty trackedOrderIds must not inherit untracked guest orders'
      );

      // 4. resolveInitialSessionState rejects unscoped transactions even without foreign userIds
      const initUnscoped = resolveInitialSessionState({
        isLoggedIn: true,
        rawUser: JSON.stringify({ id: 'usr-a', username: 'UserA', isGuest: false }),
        rawTransactions: JSON.stringify([makeTxn({ id: 'UNSCOPED-BAL', amount: 999 })]),
      });
      assert.deepEqual(initUnscoped.transactions, []);
      assert.equal(initUnscoped.user.balance, 0);
      assert.equal(initUnscoped.shouldRemoveTxnCache, true);

      // 5. Admin handler target user validation & local user mutation isolation
      assert.equal(resolveExplicitAdminTargetUserId(undefined).valid, false);
      assert.equal(resolveExplicitAdminTargetUserId('').valid, false);
      assert.equal(resolveExplicitAdminTargetUserId('guest').valid, false);
      assert.equal(resolveExplicitAdminTargetUserId('admin').valid, false);
      assert.equal(resolveExplicitAdminTargetUserId('usr-b').valid, true);
      assert.equal(resolveExplicitAdminTargetUserId('usr_direct_abc').valid, true);

      assert.equal(
        shouldApplyAdminActionToLocalUser({
          targetUserId: 'usr-b',
          activeUser: { id: 'usr-a', isGuest: false },
          activeToken: 'usr_token_a',
          serverTxnUserId: 'usr-b',
        }),
        false,
        'Admin action for User B must NEVER update User A local profile/balance'
      );
      assert.equal(
        shouldApplyAdminActionToLocalUser({
          targetUserId: 'usr-a',
          activeUser: { id: 'usr-a', isGuest: false },
          activeToken: 'usr_token_a',
          serverTxnUserId: 'usr-b',
        }),
        false,
        'Server transaction ownership mismatch must block local user mutation'
      );
      assert.equal(
        shouldApplyAdminActionToLocalUser({
          targetUserId: 'usr-a',
          activeUser: { id: 'usr-a', isGuest: false },
          activeToken: 'usr_token_a',
          serverTxnUserId: 'usr-a',
        }),
        true,
        'Exact verified owner match allows local user balance update'
      );

      console.log('✓ Part C Passed: src/App.tsx runtime isolation helpers verified');
    }

    console.log('\n🎉 ALL PHASE 3.5A.4B.2 TESTS PASSED!');
  } finally {
    globalThis.fetch = origFetch;
  }
}

runTests().catch((err) => {
  console.error('❌ PHASE 3.5A.4B.2 TEST FAILED:', err);
  process.exit(1);
});
