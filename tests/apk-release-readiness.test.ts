import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  DEFAULT_SETTINGS,
  PROD_SERVER_URL,
  getBaseApiUrl,
  getSyncEndpoints,
  sanitizeSettingsForStorage,
  purgeLegacyPinStorage,
} from '../src/api';
import { DEFAULT_CATBOX_APK, getCleanApkDownloadUrl, isBlockedLegacyOrUnverifiedApkUrl } from '../src/utils/apkHelper';

async function runApkReleaseReadinessTests() {
  console.log('=====================================================================');
  console.log(' BD ESPORTS MS — APK RELEASE READINESS GATE VERIFICATION (STEP 76.1)');
  console.log('=====================================================================');

  const originalWindow = (globalThis as any).window;
  const originalLocalStorage = (globalThis as any).localStorage;
  const originalSessionStorage = (globalThis as any).sessionStorage;
  let passed = 0;

  const restoreGlobals = () => {
    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
    if (originalLocalStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = originalLocalStorage;
    }
    if (originalSessionStorage === undefined) {
      delete (globalThis as any).sessionStorage;
    } else {
      (globalThis as any).sessionStorage = originalSessionStorage;
    }
  };

  try {
    // Test 1
    assert.strictEqual(DEFAULT_SETTINGS.adminPin, '', 'DEFAULT_SETTINGS.adminPin must be empty');
    assert.strictEqual(DEFAULT_SETTINGS.moderatorPin, '', 'DEFAULT_SETTINGS.moderatorPin must be empty');
    assert.strictEqual(DEFAULT_SETTINGS.apkDownloadUrl, '', 'DEFAULT_SETTINGS.apkDownloadUrl must be empty until verified APK exists');
    assert.strictEqual(DEFAULT_CATBOX_APK, '', 'DEFAULT_CATBOX_APK must be empty');
    console.log('✅ [1/10] PASS: DEFAULT_SETTINGS and DEFAULT_CATBOX_APK do not embed hardcoded PINs or unverified APK URLs');
    passed++;

    // Test 2: Stale APK Artifact Quarantine & URL Blocker (Blocker 1)
    assert.strictEqual(
      fs.existsSync(path.join(process.cwd(), 'public/BD_ESPORTS_MS_v1.0.apk')),
      false,
      'Stale WebIntoApp APK must not exist in public/'
    );
    assert.strictEqual(
      fs.existsSync(path.join(process.cwd(), 'dist/BD_ESPORTS_MS_v1.0.apk')),
      false,
      'Stale WebIntoApp APK must not exist in dist/'
    );
    assert.strictEqual(getCleanApkDownloadUrl('/BD_ESPORTS_MS_v1.0.apk'), '');
    assert.strictEqual(getCleanApkDownloadUrl('http://localhost:3000/app.apk'), '');
    assert.strictEqual(getCleanApkDownloadUrl('https://127.0.0.1/app.apk'), '');
    assert.strictEqual(
      getCleanApkDownloadUrl('https://www.mediafire.com/file/dfhh2o2c0c4ps5f/app-release.apk/file'),
      'https://www.mediafire.com/file/dfhh2o2c0c4ps5f/app-release.apk/file'
    );
    assert.strictEqual(
      getCleanApkDownloadUrl('https://github.com/bdesports/releases/download/v2.0/com.bdesports.ms.apk'),
      'https://github.com/bdesports/releases/download/v2.0/com.bdesports.ms.apk'
    );
    console.log('✅ [2/10] PASS: Stale WebIntoApp local static APK is removed and real HTTPS APK URLs are supported');
    passed++;

    // Test 3: Zero Plaintext PIN Persistence in Browser Storage (Blocker 2)
    const adminPanelSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AdminPanel.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    const apiSrc = fs.readFileSync(path.join(process.cwd(), 'src/api.ts'), 'utf8');

    assert.strictEqual(adminPanelSrc.includes("|| '1234'"), false, 'AdminPanel.tsx must not fallback to 1234');
    assert.strictEqual(adminPanelSrc.includes("|| '5678'"), false, 'AdminPanel.tsx must not fallback to 5678');
    assert.strictEqual(appSrc.includes("|| '1234'"), false, 'App.tsx must not fallback to 1234');
    assert.strictEqual(appSrc.includes("|| '5678'"), false, 'App.tsx must not fallback to 5678');

    for (const [name, src] of [['AdminPanel.tsx', adminPanelSrc], ['App.tsx', appSrc], ['api.ts', apiSrc]] as const) {
      assert.strictEqual(/localStorage\.setItem\(\s*['"`](owner_admin_pin|permanent_owner_pin|moderator_admin_pin|permanent_moderator_pin)['"`]/.test(src), false, `${name} must never persist PIN keys in localStorage`);
      assert.strictEqual(/localStorage\.getItem\(\s*['"`](owner_admin_pin|permanent_owner_pin|moderator_admin_pin|permanent_moderator_pin)['"`]/.test(src), false, `${name} must never read PIN keys from localStorage`);
    }

    const sanitized = sanitizeSettingsForStorage({
      ...DEFAULT_SETTINGS,
      adminPin: '9999',
      moderatorPin: '8888',
      apkDownloadUrl: 'https://www.mediafire.com/file/dfhh2o2c0c4ps5f/app-release.apk/file',
    });
    assert.strictEqual(sanitized.adminPin, '');
    assert.strictEqual(sanitized.moderatorPin, '');
    assert.strictEqual(sanitized.apkDownloadUrl, 'https://www.mediafire.com/file/dfhh2o2c0c4ps5f/app-release.apk/file');

    const mockStore: Record<string, string> = {
      owner_admin_pin: '7788',
      permanent_owner_pin: '7788',
      moderator_admin_pin: '1234',
      permanent_moderator_pin: '1234',
      bd_esports_settings: JSON.stringify({ ...DEFAULT_SETTINGS, adminPin: '7788', moderatorPin: '1234' }),
    };
    (globalThis as any).localStorage = {
      getItem: (k: string) => mockStore[k] ?? null,
      setItem: (k: string, v: string) => { mockStore[k] = v; },
      removeItem: (k: string) => { delete mockStore[k]; },
    };
    (globalThis as any).sessionStorage = {
      removeItem: (k: string) => { delete mockStore[k]; },
    };
    purgeLegacyPinStorage();
    assert.strictEqual(mockStore.owner_admin_pin, undefined);
    assert.strictEqual(mockStore.permanent_owner_pin, undefined);
    assert.strictEqual(mockStore.moderator_admin_pin, undefined);
    assert.strictEqual(mockStore.permanent_moderator_pin, undefined);
    const cleanedSettings = JSON.parse(mockStore.bd_esports_settings);
    assert.strictEqual(cleanedSettings.adminPin, '');
    assert.strictEqual(cleanedSettings.moderatorPin, '');
    restoreGlobals();
    console.log('✅ [3/10] PASS: Zero plaintext Admin/Moderator PIN storage in localStorage/sessionStorage');
    passed++;

    // Test 4: Production Bundle Secret Scan
    const distAssetsDir = path.join(process.cwd(), 'dist/assets');
    assert.strictEqual(fs.existsSync(distAssetsDir), true, 'dist/assets must exist');
    const jsFiles = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.js'));
    assert.strictEqual(jsFiles.length > 0, true, 'Built JS bundle must exist in dist/assets');
    for (const file of jsFiles) {
      const content = fs.readFileSync(path.join(distAssetsDir, file), 'utf8');
      assert.strictEqual(content.includes('VAPID_PRIVATE_KEY'), false, 'Bundle must not contain VAPID_PRIVATE_KEY');
      assert.strictEqual(content.includes('PEER_SYNC_SECRET'), false, 'Bundle must not contain PEER_SYNC_SECRET');
      assert.strictEqual(content.includes('adminPin:"1234"'), false, 'Bundle must not contain adminPin:"1234"');
      assert.strictEqual(content.includes('moderatorPin:"5678"'), false, 'Bundle must not contain moderatorPin:"5678"');
      assert.strictEqual(content.includes('BD_ESPORTS_MS_.apk'), false, 'Bundle must not embed unverified MediaFire APK default');
    }
    console.log('✅ [4/10] PASS: Zero hardcoded fallback PINs, server secrets, or unverified APK links in production bundle');
    passed++;

    // Test 5: Fake Instant Payment Gateway & Client Vault Auto-Fulfill Removed (Blocker 3)
    const shopSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ShopScreen.tsx'), 'utf8');
    assert.strictEqual(shopSrc.includes('showInstantGateway'), false, 'ShopScreen must not include fake showInstantGateway modal');
    assert.strictEqual(shopSrc.includes('handleConfirmInstantPayment'), false, 'ShopScreen must not include fake handleConfirmInstantPayment');
    assert.strictEqual(shopSrc.includes('autoFulfillOrderFromVault'), false, 'ShopScreen must not perform client-side autoFulfillOrderFromVault');
    assert.strictEqual(shopSrc.includes('syncVouchersToServer'), false, 'ShopScreen must not mutate voucher vault from client purchase');
    assert.strictEqual(appSrc.includes("type: 'topup_purchase'"), false, 'App.tsx must not fabricate client-side topup_purchase transactions');
    console.log('✅ [5/10] PASS: Fake client-side Instant Pay gateway and client voucher vault bypass are completely removed');
    passed++;

    // Test 6: APK / TWA / Capacitor / WebView API Routing
    (globalThis as any).window = {
      location: {
        protocol: 'https:',
        hostname: 'bd-esports-ms-free-fire-tournament.ai.studio',
        origin: 'https://bd-esports-ms-free-fire-tournament.ai.studio',
      },
    };
    assert.strictEqual(getBaseApiUrl(), '');
    assert.strictEqual(getSyncEndpoints()[0], '');

    for (const loc of [
      { protocol: 'file:', hostname: '', origin: 'file://' },
      { protocol: 'capacitor:', hostname: 'localhost', origin: 'capacitor://localhost' },
      { protocol: 'ionic:', hostname: 'localhost', origin: 'ionic://localhost' },
      { protocol: 'content:', hostname: '', origin: 'null' },
      { protocol: 'https:', hostname: 'localhost', port: '', origin: 'https://localhost' },
    ]) {
      (globalThis as any).window = { location: loc };
      assert.strictEqual(getBaseApiUrl(), PROD_SERVER_URL, `Expected PROD_SERVER_URL for ${JSON.stringify(loc)}`);
      assert.deepStrictEqual(getSyncEndpoints(), [PROD_SERVER_URL]);
    }

    (globalThis as any).window = {
      Capacitor: { isNativePlatform: true },
      location: {
        protocol: 'http:',
        hostname: 'localhost',
        port: '8080',
        origin: 'http://localhost:8080',
      },
    };
    assert.strictEqual(getBaseApiUrl(), PROD_SERVER_URL);
    assert.deepStrictEqual(getSyncEndpoints(), [PROD_SERVER_URL]);
    restoreGlobals();
    console.log('✅ [6/10] PASS: getBaseApiUrl() and getSyncEndpoints() resolve properly for Web, TWA, Capacitor, and File/Content/Null WebView origins');
    passed++;

    // Test 7: Zero Bare Relative /api Calls in Frontend and Service Workers
    const checkBareFetch = (dir: string): string[] => {
      const violations: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'server') {
            violations.push(...checkBareFetch(fullPath));
          }
        } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
          const content = fs.readFileSync(fullPath, 'utf8');
          if (/fetch\(\s*['"`]\/api\//.test(content)) {
            violations.push(fullPath);
          }
        }
      }
      return violations;
    };
    const bareApiFetches = checkBareFetch(path.join(process.cwd(), 'src'));
    assert.deepStrictEqual(bareApiFetches, []);

    const swContent = fs.readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');
    const pwaSwContent = fs.readFileSync(path.join(process.cwd(), 'public/pwabuilder-sw.js'), 'utf8');
    assert.strictEqual(/fetch\(\s*['"`]\/api\//.test(swContent), false, 'public/sw.js must not call bare /api/');
    assert.strictEqual(/fetch\(\s*['"`]\/api\//.test(pwaSwContent), false, 'public/pwabuilder-sw.js must not call bare /api/');
    console.log('✅ [7/10] PASS: Zero bare relative fetch("/api/...") calls in frontend src/ and service workers');
    passed++;

    // Test 8
    const checkDialogs = (dir: string): string[] => {
      const violations: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          violations.push(...checkDialogs(fullPath));
        } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
          const content = fs.readFileSync(fullPath, 'utf8');
          if (/\b(window\.)?(alert|confirm)\s*\(/.test(content)) {
            violations.push(fullPath);
          }
        }
      }
      return violations;
    };
    const dialogViolations = checkDialogs(path.join(process.cwd(), 'src'));
    assert.deepStrictEqual(dialogViolations, []);
    console.log('✅ [8/10] PASS: Zero blocking alert() or window.confirm() calls exist in frontend src/');
    passed++;

    // Test 9
    const manifestPath = path.join(process.cwd(), 'public/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.strictEqual(manifest.id, 'com.bdesportsms.bdesportsms');
    assert.strictEqual(manifest.display, 'standalone');
    assert.strictEqual(manifest.start_url, '/');
    assert.strictEqual(manifest.widgets, undefined);

    for (const icon of manifest.icons || []) {
      const iconFile = path.join(process.cwd(), 'public', icon.src.replace(/^\//, ''));
      assert.strictEqual(fs.existsSync(iconFile), true, `Missing manifest icon: ${icon.src}`);
    }
    for (const shot of manifest.screenshots || []) {
      const shotFile = path.join(process.cwd(), 'public', shot.src.replace(/^\//, ''));
      assert.strictEqual(fs.existsSync(shotFile), true, `Missing manifest screenshot: ${shot.src}`);
    }

    const assetLinksRoot = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/assetlinks.json'), 'utf8'));
    const assetLinksWellKnown = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'public/.well-known/assetlinks.json'), 'utf8')
    );
    assert.strictEqual(assetLinksRoot[0]?.target?.package_name, 'com.bdesportsms.bdesportsms');
    assert.strictEqual(assetLinksRoot[1]?.target?.package_name, 'com.bdesportsms.admin');
    assert.strictEqual(assetLinksWellKnown[0]?.target?.package_name, 'com.bdesportsms.bdesportsms');
    assert.strictEqual(assetLinksWellKnown[1]?.target?.package_name, 'com.bdesportsms.admin');

    const adminManifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/admin.webmanifest'), 'utf8'));
    assert.strictEqual(adminManifest.id, 'com.bdesportsms.admin');
    assert.strictEqual(swContent.includes('const CACHE = "bd-esports-ms-cache-v2.7.0"'), true);
    assert.strictEqual(pwaSwContent.includes('const CACHE = "bd-esports-ms-cache-v2.7.0"'), true);
    console.log('✅ [9/10] PASS: PWA manifest.json, admin.webmanifest, Service Worker cache v2.7.0, and TWA assetlinks.json are valid and all referenced assets exist on disk');
    passed++;

    // Test 10
    const dbHash = crypto.createHash('sha256').update(fs.readFileSync('data/db.json')).digest('hex');
    const backupHash = crypto.createHash('sha256').update(fs.readFileSync('data/db.backup.json')).digest('hex');
    assert.strictEqual(dbHash.length, 64, 'db.json SHA-256 must be valid');
    assert.strictEqual(dbHash, backupHash, 'db.json and db.backup.json SHA-256 hashes must be identical');
    console.log('✅ [10/10] PASS: Production database files (db.json & db.backup.json) match exact SHA-256 hash:', dbHash);
    passed++;

    console.log(`\nALL ${passed}/10 APK RELEASE READINESS TESTS PASSED!`);
  } finally {
    restoreGlobals();
  }
}

runApkReleaseReadinessTests().catch((err) => {
  console.error('❌ APK Release Readiness Test Failed:', err);
  process.exit(1);
});
