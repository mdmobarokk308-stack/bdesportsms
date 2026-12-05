import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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
  };
}

async function runAdminPwaSeparationTests() {
  console.log('=== BD ESPORTS MS: DEDICATED ADMIN PWA SEPARATION & SECURITY SUITE ===');

  const root = process.cwd();

  // 1. Dedicated Entry Shell Verification (admin/index.html)
  const adminHtmlPath = path.join(root, 'admin/index.html');
  assert.equal(fs.existsSync(adminHtmlPath), true, 'admin/index.html must exist');
  const adminHtml = fs.readFileSync(adminHtmlPath, 'utf8');
  assert.match(adminHtml, /<link\s+rel=["']manifest["']\s+href=["']\/admin\.webmanifest["']/i);
  assert.match(adminHtml, /<link\s+rel=["']serviceworker["']\s+href=["']\/admin-sw\.js["']/i);
  assert.match(adminHtml, /src=["']\/src\/admin-main\.tsx["']/i);
  assert.equal(adminHtml.includes('/manifest.json'), false, 'admin/index.html must not link User manifest.json');
  assert.equal(adminHtml.includes('href="/sw.js"'), false, 'admin/index.html must not link User sw.js');
  assert.equal(adminHtml.includes('/src/main.tsx'), false, 'admin/index.html must not load User main.tsx');
  assert.equal(adminHtml.includes('accounts.google.com/gsi/client'), false, 'admin/index.html must not load Google User Sign-In script');
  console.log('✓ [1/6] Dedicated admin/index.html verified (strictly Admin manifest, SW, and entry script)');

  // 2. Dedicated Admin Entry & Root Component Isolation
  const adminMainSrc = fs.readFileSync(path.join(root, 'src/admin-main.tsx'), 'utf8');
  assert.match(adminMainSrc, /register\(['"]\/admin-sw\.js['"],\s*\{\s*scope:\s*['"]\/admin['"]/);
  assert.equal(adminMainSrc.includes("from './App'"), false, 'admin-main.tsx must not import User App');
  assert.equal(adminMainSrc.includes('UserApp'), false, 'admin-main.tsx must not reference UserApp');

  const adminAppSrc = fs.readFileSync(path.join(root, 'src/AdminApp.tsx'), 'utf8');
  const forbiddenUserImports = [
    'UserApp',
    'LoginScreen',
    'SignUpScreen',
    'ShopScreen',
    'PlayScreen',
    'ProfileScreen',
    'MyMatchesScreen',
    'MatchListScreen',
    'MatchDetailsScreen',
    'BottomNav',
    'LandingPage',
    'UserThemeContext',
    'FloatingAdminButton',
    'GoogleHandoffScreen',
    'WalletModal',
    'WithdrawModal',
    'JoinMatchModal',
    'fetchCurrentUserApi',
    'loginWithGoogleApi',
    'ff_tournament_user',
    'ff_tournament_transactions',
  ];
  for (const sym of forbiddenUserImports) {
    assert.equal(adminAppSrc.includes(sym), false, `src/AdminApp.tsx must NEVER include User symbol "${sym}"`);
  }
  assert.equal(/fetch\(\s*['"`]\/api\//.test(adminAppSrc), false, 'src/AdminApp.tsx must not contain bare fetch("/api/...")');
  assert.equal(/\b(window\.)?(alert|confirm)\s*\(/.test(adminAppSrc), false, 'src/AdminApp.tsx must not use alert() or confirm()');
  assert.match(adminAppSrc, /<AdminLayout[\s\S]*user=\{GUEST_USER\}/, 'AdminApp must pass GUEST_USER to AdminLayout');
  assert.match(adminAppSrc, /logoutAdminRemote\(\)/, 'AdminApp lock handler must call logoutAdminRemote()');
  console.log('✓ [2/6] src/admin-main.tsx & src/AdminApp.tsx verified strictly Admin-only (zero User UI/auth leakage)');

  // 3. Manifest & Service Worker Separation + Cache Protection
  const userManifest = JSON.parse(fs.readFileSync(path.join(root, 'public/manifest.json'), 'utf8'));
  const adminManifest = JSON.parse(fs.readFileSync(path.join(root, 'public/admin.webmanifest'), 'utf8'));
  assert.notEqual(adminManifest.id, userManifest.id, 'Admin manifest id must differ from User manifest id');
  assert.equal(adminManifest.id, 'com.bdesportsms.admin');
  assert.equal(adminManifest.start_url, '/admin');
  assert.equal(adminManifest.scope, '/admin');
  assert.equal(adminManifest.display, 'standalone');
  for (const icon of adminManifest.icons || []) {
    const f = path.join(root, 'public', String(icon.src).replace(/^\//, ''));
    assert.equal(fs.existsSync(f), true, `Missing admin icon: ${icon.src}`);
  }

  const adminSw = fs.readFileSync(path.join(root, 'public/admin-sw.js'), 'utf8');
  assert.match(adminSw, /reqUrl\.pathname\.startsWith\(["']\/api\/["']\)/);
  assert.match(adminSw, /reqUrl\.pathname\.startsWith\(["']\/auth\/["']\)/);
  assert.match(adminSw, /ADMIN_CLEAR_CACHE/);
  assert.match(adminSw, /Network-ONLY for Admin HTML pages/);

  const userSw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
  assert.match(userSw, /bd-admin-pwa-/, 'public/sw.js must preserve bd-admin-pwa-* caches');
  const userHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(userHtml, /bd-admin-pwa-/, 'index.html must preserve bd-admin-pwa-* caches');
  console.log('✓ [3/6] PWA manifests, scoped /admin-sw.js security rules, and shared-origin cache isolation verified');

  // 4. AdminPanel Lock-Screen Install Modal & InstallModal Desktop Support
  const adminPanelSrc = fs.readFileSync(path.join(root, 'src/components/AdminPanel.tsx'), 'utf8');
  const lockSectionMatch = adminPanelSrc.match(/if \(!isUnlocked\) \{[\s\S]*?\n  \}/);
  assert.ok(lockSectionMatch, 'Could not find !isUnlocked lock screen block in AdminPanel.tsx');
  assert.match(lockSectionMatch![0], /showAdminInstallModal && \(/, 'Lock screen must render InstallModal when showAdminInstallModal is true');

  const installModalSrc = fs.readFileSync(path.join(root, 'src/components/InstallModal.tsx'), 'utf8');
  assert.match(installModalSrc, /setDeviceType\('desktop'\)/, 'InstallModal must detect desktop browsers accurately');
  console.log('✓ [4/6] Admin lock-screen InstallModal rendering and Desktop install guidance verified');

  // 5. Runtime API Isolation (Admin context must NEVER leak X-User-Token or guestOrderTokens)
  const origFetch = globalThis.fetch;
  const origWin = (globalThis as any).window;
  const origDoc = (globalThis as any).document;
  const origLS = (globalThis as any).localStorage;
  const origSS = (globalThis as any).sessionStorage;
  try {
    const local = createMemoryStorage({
      bd_esports_user_token: 'usr_leaked_user_123',
      bd_esports_admin_token: 'adm_valid_owner_999',
      bd_esports_guest_order_tokens: JSON.stringify([{ orderId: 'MS-1', token: 'gst_123' }]),
    });
    const session = createMemoryStorage({ bd_active_panel: 'admin' });
    (globalThis as any).localStorage = local;
    (globalThis as any).sessionStorage = session;
    (globalThis as any).document = { cookie: '' };
    (globalThis as any).window = {
      location: {
        origin: 'https://app.test.local',
        hostname: 'app.test.local',
        pathname: '/admin',
        search: '',
        hash: '',
      },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true; },
    };

    const api = await import('../src/api');
    const sseUrl = api.buildTransactionEventsUrl();
    assert.equal(sseUrl.includes('adminToken=adm_valid_owner_999'), true, 'Admin SSE URL must include adminToken');
    assert.equal(sseUrl.includes('userToken='), false, 'Admin SSE URL must NEVER leak userToken');
    assert.equal(sseUrl.includes('guestOrderTokens='), false, 'Admin SSE URL must NEVER leak guestOrderTokens');

    const capturedHeaders: Record<string, string>[] = [];
    (globalThis as any).fetch = async (_url: string, init?: RequestInit) => {
      capturedHeaders.push((init?.headers as Record<string, string>) || {});
      return new Response(JSON.stringify({ matches: [], transactions: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    await api.fetchSyncAllData();
    assert.ok(capturedHeaders.length > 0);
    for (const hdr of capturedHeaders) {
      assert.equal(hdr['Authorization'], 'Bearer adm_valid_owner_999');
      assert.equal(hdr['X-User-Token'], undefined, 'Admin sync must NEVER send X-User-Token');
      assert.equal(hdr['X-Guest-Order-Tokens'], undefined, 'Admin sync must NEVER send X-Guest-Order-Tokens');
    }
    console.log('✓ [5/6] Runtime Admin API/SSE isolation verified (zero User token leakage)');
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as any).window = origWin;
    (globalThis as any).document = origDoc;
    (globalThis as any).localStorage = origLS;
    (globalThis as any).sessionStorage = origSS;
  }

  // 6. Vite Build Output Bundle Isolation Verification
  const distAdminHtmlPath = path.join(root, 'dist/admin/index.html');
  const distUserHtmlPath = path.join(root, 'dist/index.html');
  assert.equal(fs.existsSync(distAdminHtmlPath), true, 'dist/admin/index.html must be emitted by vite build');
  assert.equal(fs.existsSync(distUserHtmlPath), true, 'dist/index.html must be emitted by vite build');

  const distAdminHtml = fs.readFileSync(distAdminHtmlPath, 'utf8');
  const distUserHtml = fs.readFileSync(distUserHtmlPath, 'utf8');
  assert.match(distAdminHtml, /\/admin\.webmanifest/);
  assert.match(distAdminHtml, /\/admin-sw\.js/);

  const adminEntryScripts = Array.from(distAdminHtml.matchAll(/src="(\/assets\/[^"]+\.js)"/g)).map((m) => m[1]);
  const userEntryScripts = Array.from(distUserHtml.matchAll(/src="(\/assets\/[^"]+\.js)"/g)).map((m) => m[1]);
  assert.ok(adminEntryScripts.length > 0, 'dist/admin/index.html must include built Admin JS entry script');
  assert.notDeepEqual(adminEntryScripts, userEntryScripts, 'Admin entry JS must be distinct from User entry JS');

  // Verify the Admin entry bundle does NOT bundle UserApp UI
  const adminMainJsPath = path.join(root, 'dist', adminEntryScripts[0].replace(/^\//, ''));
  const adminMainJs = fs.readFileSync(adminMainJsPath, 'utf8');
  assert.equal(adminMainJs.includes('UserApp'), false, 'Admin entry JS bundle must not contain UserApp');
  assert.equal(adminMainJs.includes('LoginScreen'), false, 'Admin entry JS bundle must not contain LoginScreen');
  console.log('✓ [6/6] Production Vite build bundle separation verified (dist/admin/index.html vs dist/index.html)');

  console.log('\n🎉 ALL 6 DEDICATED ADMIN PWA SEPARATION TESTS PASSED!');
}

runAdminPwaSeparationTests().catch((err) => {
  console.error('❌ ADMIN PWA SEPARATION TEST FAILED:', err);
  process.exit(1);
});
