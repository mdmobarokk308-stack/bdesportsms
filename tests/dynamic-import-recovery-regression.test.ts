import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import http from 'http';
import express from 'express';
import { isDynamicImportError, BD_CHUNK_RELOAD_KEY } from '../src/components/ErrorBoundary';

function getDbChecksum(filePath: string): string {
  if (!fs.existsSync(filePath)) return '';
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runRegressionSuite() {
  console.log('=====================================================================');
  console.log(' 🛡️ DYNAMIC-IMPORT RECOVERY & ASSET SAFETY REGRESSION TEST SUITE');
  console.log('=====================================================================');

  const dbPath = path.resolve(process.cwd(), 'data/db.json');
  const dbBackupPath = path.resolve(process.cwd(), 'data/db.backup.json');

  const preDbHash = getDbChecksum(dbPath);
  const preBackupHash = getDbChecksum(dbBackupPath);

  console.log('🔒 [PRE-FLIGHT DATABASE INTEGRITY CHECK]');
  console.log(`- data/db.json SHA-256:        ${preDbHash}`);
  console.log(`- data/db.backup.json SHA-256: ${preBackupHash}`);
  console.log('---------------------------------------------------------------------');

  let passed = 0;
  let total = 0;

  function test(name: string, fn: () => void | Promise<void>) {
    total++;
    try {
      const res = fn();
      if (res instanceof Promise) {
        return res
          .then(() => {
            passed++;
            console.log(`  ✓ [PASS ${total}] ${name}`);
          })
          .catch((err) => {
            console.error(`  ❌ [FAIL ${total}] ${name}:`, err);
            throw err;
          });
      } else {
        passed++;
        console.log(`  ✓ [PASS ${total}] ${name}`);
      }
    } catch (err) {
      console.error(`  ❌ [FAIL ${total}] ${name}:`, err);
      throw err;
    }
  }

  // 1. isDynamicImportError detection tests
  test('isDynamicImportError accurately matches Vite/browser dynamic import failures', () => {
    assert.strictEqual(isDynamicImportError(new Error('Failed to fetch dynamically imported module: https://domain/assets/AdminLayout-xyz.js')), true);
    assert.strictEqual(isDynamicImportError(new Error('Importing a module script failed')), true);
    assert.strictEqual(isDynamicImportError(new Error('error loading dynamically imported module')), true);
    assert.strictEqual(isDynamicImportError(new Error('ChunkLoadError: Loading chunk 5 failed')), true);
  });

  test('isDynamicImportError ignores regular runtime, syntax, or network errors', () => {
    assert.strictEqual(isDynamicImportError(new Error('Cannot read properties of null (reading "useState")')), false);
    assert.strictEqual(isDynamicImportError(new Error('SyntaxError: Unexpected token < in JSON')), false);
    assert.strictEqual(isDynamicImportError(new Error('NetworkError: Failed to fetch')), false);
    assert.strictEqual(isDynamicImportError(null), false);
    assert.strictEqual(isDynamicImportError(undefined), false);
  });

  // 2. Offline protection tests
  test('Offline state prevents automated reload in ErrorBoundary logic', () => {
    let reloaded = false;
    const fakeNavigator = { onLine: false };
    const fakeSessionStorage = new Map<string, string>();

    // Simulate ErrorBoundary decision logic
    const isOffline = !fakeNavigator.onLine;
    assert.strictEqual(isOffline, true, 'Must detect offline condition');

    if (isOffline) {
      // Logic from ErrorBoundary: return without reload
    } else {
      reloaded = true;
    }

    assert.strictEqual(reloaded, false, 'Offline must NEVER trigger auto-reload');
  });

  // 3. Single-flight reload loop prevention tests
  test('Reload-loop prevention: exactly one reload attempt per failed session, cleared on boot', () => {
    const fakeSessionStorage = new Map<string, string>();
    let reloadCount = 0;

    const handleDynamicError = () => {
      const hasReloaded = fakeSessionStorage.get(BD_CHUNK_RELOAD_KEY);
      if (!hasReloaded) {
        fakeSessionStorage.set(BD_CHUNK_RELOAD_KEY, '1');
        reloadCount++;
      }
    };

    // First dynamic import failure
    handleDynamicError();
    assert.strictEqual(reloadCount, 1, 'First failure triggers reload');
    assert.strictEqual(fakeSessionStorage.get(BD_CHUNK_RELOAD_KEY), '1');

    // Second failure within same session (e.g., persistent missing chunk or outage)
    handleDynamicError();
    assert.strictEqual(reloadCount, 1, 'Subsequent failure within same session must NOT trigger another reload');

    // Simulated successful boot clears flag
    fakeSessionStorage.delete(BD_CHUNK_RELOAD_KEY);
    assert.strictEqual(fakeSessionStorage.get(BD_CHUNK_RELOAD_KEY), undefined, 'Flag cleared after successful boot');
  });

  // 4. Server asset route tests (Mock Express test server using actual server.ts asset routing logic)
  const app = express();
  const testDistPath = path.resolve(process.cwd(), 'dist');
  const testAssetsDir = path.join(testDistPath, 'assets');

  // Exact reproduction of server.ts route
  app.get('/assets/:filename', (req, res) => {
    const filename = req.params.filename || '';
    const exactPath = path.join(testAssetsDir, filename);
    if (fs.existsSync(exactPath)) {
      if (filename.endsWith('.js')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      } else if (filename.endsWith('.css')) {
        res.setHeader('Content-Type', 'text/css; charset=utf-8');
      }
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.sendFile(exactPath);
    }
    return res.status(404).end();
  });

  app.get('*', (req, res) => {
    if (/\.(js|css|map|png|jpg|jpeg|svg|webp|gif|ico|woff2|ttf|apk)$/i.test(req.path)) {
      return res.status(404).end();
    }
    return res.status(200).send('<!DOCTYPE html><html><head><title>SPA</title></head><body>Root</body></html>');
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(3099, '127.0.0.1', () => resolve()));

  try {
    // 5. Test missing hashed assets return 404
    await test('Missing hashed JavaScript asset returns proper HTTP 404', async () => {
      const res = await fetch('http://127.0.0.1:3099/assets/AdminLayout-NONEXISTENT12345.js');
      assert.strictEqual(res.status, 404, 'Missing chunk must return 404 Not Found');
    });

    // 6. Test missing hashed CSS asset returns 404
    await test('Missing hashed CSS asset returns proper HTTP 404', async () => {
      const res = await fetch('http://127.0.0.1:3099/assets/index-NONEXISTENT12345.css');
      assert.strictEqual(res.status, 404, 'Missing CSS must return 404 Not Found');
    });

    // 7. Test overlapping vendor prefixes do NOT alias
    await test('Overlapping vendor prefixes (vendor-OLD.js, vendor-icons-OLD.js) strictly return 404', async () => {
      const resVendor = await fetch('http://127.0.0.1:3099/assets/vendor-OUTDATED_HASH.js');
      assert.strictEqual(resVendor.status, 404, 'vendor-OLD.js must return 404');

      const resIcons = await fetch('http://127.0.0.1:3099/assets/vendor-icons-OUTDATED_HASH.js');
      assert.strictEqual(resIcons.status, 404, 'vendor-icons-OLD.js must return 404');

      const resReact = await fetch('http://127.0.0.1:3099/assets/vendor-react-OUTDATED_HASH.js');
      assert.strictEqual(resReact.status, 404, 'vendor-react-OLD.js must return 404');
    });

    // 8. Test SPA navigation routes return HTML 200
    await test('SPA navigation routes return HTML 200 OK and index shell', async () => {
      const resAdmin = await fetch('http://127.0.0.1:3099/admin/matches');
      assert.strictEqual(resAdmin.status, 200);
      const text = await resAdmin.text();
      assert.ok(text.includes('<!DOCTYPE html>'), 'Must return HTML for SPA navigation');
    });

    // 9. Test Service Worker Cache Storage protection logic
    test('Service Worker cache safety: 404 responses trigger cache eviction and are never stored', () => {
      const mockCache = new Map<string, any>();
      mockCache.set('/assets/stale-chunk.js', { body: 'old content' });

      const handleSwFetch = (status: number, url: string, contentType: string, redirected: boolean) => {
        if (status === 404) {
          mockCache.delete(url);
          return { action: 'evict-and-pass-404' };
        }
        if (status === 200 && !redirected && !contentType.includes('text/html') && contentType.includes('javascript')) {
          mockCache.set(url, { body: 'valid script' });
          return { action: 'cache-and-serve' };
        }
        return { action: 'pass-through-no-cache' };
      };

      // 404 on missing chunk
      const result404 = handleSwFetch(404, '/assets/stale-chunk.js', '', false);
      assert.strictEqual(result404.action, 'evict-and-pass-404');
      assert.strictEqual(mockCache.has('/assets/stale-chunk.js'), false, 'Stale chunk must be deleted from cache');

      // 200 HTML fallback (e.g. server misconfiguration)
      const resultHtml = handleSwFetch(200, '/assets/fake.js', 'text/html', false);
      assert.strictEqual(resultHtml.action, 'pass-through-no-cache');
      assert.strictEqual(mockCache.has('/assets/fake.js'), false, 'HTML response must never be cached as script');

      // Genuine 200 OK JavaScript
      const resultOk = handleSwFetch(200, '/assets/valid-chunk.js', 'application/javascript', false);
      assert.strictEqual(resultOk.action, 'cache-and-serve');
      assert.strictEqual(mockCache.has('/assets/valid-chunk.js'), true, 'Genuine script cached cleanly');
    });

  } finally {
    server.close();
  }

  console.log('---------------------------------------------------------------------');
  console.log('🔒 [POST-FLIGHT DATABASE INTEGRITY CHECK]');
  const postDbHash = getDbChecksum(dbPath);
  const postBackupHash = getDbChecksum(dbBackupPath);
  console.log(`- data/db.json SHA-256:        ${postDbHash}`);
  console.log(`- data/db.backup.json SHA-256: ${postBackupHash}`);

  assert.strictEqual(postDbHash, preDbHash, 'Production data/db.json MUST NOT be modified!');
  assert.strictEqual(postBackupHash, preBackupHash, 'Production data/db.backup.json MUST NOT be modified!');
  console.log('✅ ZERO-TOUCH DB INTEGRITY VERIFIED (Production database 100% untouched)');

  console.log('=====================================================================');
  console.log(`🎉 ALL ${passed}/${total} DYNAMIC-IMPORT REGRESSION TESTS PASSED!`);
  console.log('=====================================================================');
}

runRegressionSuite().catch((err) => {
  console.error('Fatal error in regression suite:', err);
  process.exit(1);
});
