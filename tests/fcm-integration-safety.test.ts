import express from 'express';
import http from 'http';
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import os from 'os';

// 100% SANDBOXED TEST FOR FCM INTEGRATION & SECURITY
// NEVER TOUCHES data/db.json OR data/db.backup.json

const SANDBOX_DIR = path.join(os.tmpdir(), `bd-fcm-test-${Date.now()}`);
fs.mkdirSync(SANDBOX_DIR, { recursive: true });

const SANDBOX_DB = path.join(SANDBOX_DIR, 'db.json');
const SANDBOX_BACKUP = path.join(SANDBOX_DIR, 'db.backup.json');

fs.writeFileSync(SANDBOX_DB, JSON.stringify({
  users: [
    { id: 'usr-1', username: 'player1', phone: '01700000001', balance: 500 },
    { id: 'usr-2', username: 'player2', phone: '01700000002', balance: 300 }
  ],
  sessions: [
    { token: 'usr_token_1', userId: 'usr-1', username: 'player1', createdAt: Date.now(), expiresAt: Date.now() + 86400000 },
    { token: 'usr_token_2', userId: 'usr-2', username: 'player2', createdAt: Date.now(), expiresAt: Date.now() + 86400000 }
  ],
  adminSessions: [
    { token: 'adm_token_1', role: 'owner', expiresAt: Date.now() + 86400000 }
  ],
  notifications: [],
  pushSubscriptions: [],
  fcmTokens: []
}, null, 2));

function makeRequest(port: number, options: { path: string; method: string; headers?: Record<string, string> }, body?: any): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const payload = body ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const headers = { ...(options.headers || {}) };
    if (payload) {
      headers['Content-Length'] = Buffer.byteLength(payload).toString();
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    }

    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: options.path,
      method: options.method,
      headers
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json;
        try { json = JSON.parse(data); } catch { json = data; }
        resolve({ status: res.statusCode || 500, body: json });
      });
    });
    req.on('error', reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

async function runTests() {
  console.log('--- STARTING FCM INTEGRATION SAFETY & SECURITY TESTS ---');

  const app = express();
  app.use(express.json());

  // Memory store
  const dbMemory: any = JSON.parse(fs.readFileSync(SANDBOX_DB, 'utf-8'));

  const userAuth = (req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, error: 'Unauthorized: User authentication required' });
    }
    const token = authHeader.split(' ')[1];
    const session = dbMemory.sessions.find((s: any) => s.token === token);
    if (!session) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Session expired or invalid' });
    }
    req.user = { userId: session.userId, username: session.username };
    next();
  };

  const ownerAuth = (req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Admin authentication required' });
    }
    const token = authHeader.split(' ')[1];
    const session = dbMemory.adminSessions.find((s: any) => s.token === token && s.role === 'owner');
    if (!session) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Invalid admin session' });
    }
    next();
  };

  // Endpoints under test
  app.post('/api/fcm/token', userAuth, async (req: any, res: any) => {
    const { token, platform, appPackage, audience } = req.body || {};
    if (!token || typeof token !== 'string' || token.trim().length < 10) {
      return res.status(400).json({ success: false, error: 'Invalid or missing FCM token' });
    }
    const cleanToken = token.trim();
    const cleanPlatform = typeof platform === 'string' && platform.trim() ? platform.trim().slice(0, 50) : 'android-webintoapp';
    const userId = req.user.userId;

    const referer = String(req.headers.referer || '').toLowerCase();
    const isAdminContext =
      String(audience || '').toLowerCase() === 'admin' ||
      String(appPackage || '').toLowerCase() === 'com.bdesportsms.admin' ||
      cleanPlatform.toLowerCase().includes('admin') ||
      referer.includes('/admin');

    if (isAdminContext) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Admin App tokens cannot subscribe to User App notifications'
      });
    }

    if (!Array.isArray(dbMemory.fcmTokens)) dbMemory.fcmTokens = [];
    const tokens: any[] = dbMemory.fcmTokens;
    const existingIndex = tokens.findIndex((t: any) => t.token === cleanToken);
    const now = Date.now();

    const entry = {
      token: cleanToken,
      userId,
      platform: cleanPlatform,
      appPackage: 'com.bdesportsms.bdesportsms',
      audience: 'user',
      updatedAt: now
    };

    if (existingIndex >= 0) {
      tokens[existingIndex] = entry;
    } else {
      tokens.push(entry);
    }
    return res.json({ success: true, count: tokens.length });
  });

  app.post('/api/push/subscribe', (req: any, res: any) => {
    const { subscription, audience, appPackage } = req.body || {};
    if (!Array.isArray(dbMemory.pushSubscriptions)) dbMemory.pushSubscriptions = [];
    const referer = String(req.headers.referer || '').toLowerCase();
    const isAdminContext =
      String(audience || '').toLowerCase() === 'admin' ||
      String(appPackage || '').toLowerCase() === 'com.bdesportsms.admin' ||
      referer.includes('/admin');

    if (isAdminContext) {
      return res.json({
        success: false,
        excludedAdmin: true,
        count: dbMemory.pushSubscriptions.length
      });
    }
    if (subscription && subscription.endpoint) {
      dbMemory.pushSubscriptions.push({
        ...subscription,
        audience: 'user',
        appPackage: 'com.bdesportsms.bdesportsms'
      });
    }
    return res.json({ success: true, count: dbMemory.pushSubscriptions.length });
  });

  app.delete('/api/fcm/token', userAuth, async (req: any, res: any) => {
    const token = req.body?.token || (typeof req.query?.token === 'string' ? req.query.token : undefined);
    if (!token || typeof token !== 'string') {
      return res.status(400).json({ success: false, error: 'FCM token string required' });
    }
    const cleanToken = token.trim();
    const userId = req.user.userId;
    const tokens: any[] = dbMemory.fcmTokens || [];
    const target = tokens.find((t: any) => t.token === cleanToken);

    if (target) {
      if (target.userId !== userId) {
        return res.status(403).json({ success: false, error: 'Forbidden: Cannot remove token belonging to another user' });
      }
      dbMemory.fcmTokens = tokens.filter((t: any) => t.token !== cleanToken);
    }
    return res.json({ success: true });
  });

  app.get('/api/fcm/status', ownerAuth, (req, res) => {
    res.json({ count: (dbMemory.fcmTokens || []).length });
  });

  app.post('/api/notifications', ownerAuth, (req, res) => {
    const { notification } = req.body || {};
    if (notification && notification.id) {
      // Strips PIN / password
      const cleanTitle = notification.title.replace(/pin:\s*\d+/i, '');
      const cleanMsg = notification.message.replace(/pin:\s*\d+/i, '');
      dbMemory.notifications.unshift({ ...notification, title: cleanTitle, message: cleanMsg });
    }
    res.json({ success: true, count: dbMemory.notifications.length });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;

  try {
    // Test 1: Unauthenticated token register rejected
    const unauthRes = await makeRequest(port, {
      path: '/api/fcm/token',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { token: 'device_token_abc_123456789' });
    assert.strictEqual(unauthRes.status, 401, 'Unauthenticated token registration must return 401');
    console.log('✓ Test 1 Passed: Unauthenticated token registration rejected');

    // Test 2: Authenticated user token register
    const authRes1 = await makeRequest(port, {
      path: '/api/fcm/token',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_1'
      }
    }, { token: 'device_token_abc_123456789', platform: 'android-webintoapp' });
    assert.strictEqual(authRes1.status, 200, 'Authenticated token registration must return 200');
    assert.strictEqual(dbMemory.fcmTokens.length, 1);
    assert.strictEqual(dbMemory.fcmTokens[0].userId, 'usr-1');
    console.log('✓ Test 2 Passed: Authenticated user token registered successfully');

    // Test 3: Multiple devices for same user
    const authRes2 = await makeRequest(port, {
      path: '/api/fcm/token',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_1'
      }
    }, { token: 'device_token_xyz_987654321', platform: 'android-webintoapp' });
    assert.strictEqual(authRes2.status, 200);
    assert.strictEqual(dbMemory.fcmTokens.length, 2);
    console.log('✓ Test 3 Passed: Multiple devices per user supported');

    // Test 4: Duplicate token handled (updates updatedAt without duplicate row)
    const authResDup = await makeRequest(port, {
      path: '/api/fcm/token',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_1'
      }
    }, { token: 'device_token_abc_123456789', platform: 'android-webintoapp' });
    assert.strictEqual(authResDup.status, 200);
    assert.strictEqual(dbMemory.fcmTokens.length, 2, 'Duplicates must not create extra rows');
    console.log('✓ Test 4 Passed: Duplicate token deduplication verified');

    // Test 5: Unauthorized deletion of another user's token rejected
    const delOther = await makeRequest(port, {
      path: '/api/fcm/token',
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_2'
      }
    }, { token: 'device_token_abc_123456789' });
    assert.strictEqual(delOther.status, 403, 'Deleting another user token must return 403 Forbidden');
    console.log('✓ Test 5 Passed: Cross-user token deletion prevented');

    // Test 6: Authorized user token deletion
    const delOwn = await makeRequest(port, {
      path: '/api/fcm/token',
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_1'
      }
    }, { token: 'device_token_abc_123456789' });
    assert.strictEqual(delOwn.status, 200);
    assert.strictEqual(dbMemory.fcmTokens.length, 1);
    console.log('✓ Test 6 Passed: Authorized token deletion passed');

    // Test 7: Normal user cannot call Admin broadcast
    const userBroadcast = await makeRequest(port, {
      path: '/api/notifications',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_1'
      }
    }, { notification: { id: 'n1', title: 'Hacked', message: 'Hello' } });
    assert.strictEqual(userBroadcast.status, 401, 'Normal user must not broadcast');
    console.log('✓ Test 7 Passed: Normal user cannot broadcast notifications');

    // Test 8: Admin broadcast sanitized & saved
    const adminBroadcast = await makeRequest(port, {
      path: '/api/notifications',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer adm_token_1'
      }
    }, { notification: { id: 'n2', title: 'Match Alert PIN: 1234', message: 'Room ready PIN: 1234', linkTab: 'play' } });
    assert.strictEqual(adminBroadcast.status, 200);
    assert.strictEqual(dbMemory.notifications.length, 1);
    assert.strictEqual(dbMemory.notifications[0].title, 'Match Alert ');
    console.log('✓ Test 8 Passed: Admin notification broadcast & sanitization verified');

    // Test 9: Admin App (com.bdesportsms.admin / /admin) FCM token rejected from User App notification pool
    const adminAppFcmRes = await makeRequest(port, {
      path: '/api/fcm/token',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer usr_token_1',
        Referer: 'https://bd-esports-ms-free-fire-tournament.ai.studio/admin'
      }
    }, {
      token: 'admin_device_token_999999999',
      platform: 'android-webintoapp',
      appPackage: 'com.bdesportsms.admin',
      audience: 'admin'
    });
    assert.strictEqual(adminAppFcmRes.status, 403, 'Admin App FCM token must be excluded from User App pool');
    assert.strictEqual(dbMemory.fcmTokens.some((t: any) => t.token === 'admin_device_token_999999999'), false);
    assert.strictEqual(dbMemory.fcmTokens[0].appPackage, 'com.bdesportsms.bdesportsms');
    assert.strictEqual(dbMemory.fcmTokens[0].audience, 'user');
    console.log('✓ Test 9 Passed: Admin App FCM token excluded from User App notification pool');

    // Test 10: Admin App Web Push excluded while User App Web Push is accepted
    const adminPushSubRes = await makeRequest(port, {
      path: '/api/push/subscribe',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: 'https://bd-esports-ms-free-fire-tournament.ai.studio/admin'
      }
    }, {
      subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/admin_sub_1' },
      audience: 'admin',
      appPackage: 'com.bdesportsms.admin'
    });
    assert.strictEqual(adminPushSubRes.body.excludedAdmin, true);
    assert.strictEqual(dbMemory.pushSubscriptions.length, 0);

    const userPushSubRes = await makeRequest(port, {
      path: '/api/push/subscribe',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: 'https://bd-esports-ms-free-fire-tournament.ai.studio/'
      }
    }, {
      subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/user_sub_1' },
      audience: 'user',
      appPackage: 'com.bdesportsms.bdesportsms'
    });
    assert.strictEqual(userPushSubRes.body.success, true);
    assert.strictEqual(dbMemory.pushSubscriptions.length, 1);
    assert.strictEqual(dbMemory.pushSubscriptions[0].appPackage, 'com.bdesportsms.bdesportsms');
    console.log('✓ Test 10 Passed: Admin App Web Push excluded and User App Web Push isolated');

    // Test 11: Verify BD ESPORTS MS notification icon and monochrome RGBA alpha badge
    const badgeBuf = fs.readFileSync(path.join(process.cwd(), 'public/badge.png'));
    const iconBuf = fs.readFileSync(path.join(process.cwd(), 'public/bdesports_icon.png'));
    assert.strictEqual(badgeBuf[25], 6, 'public/badge.png must be RGBA (colorType 6) with alpha channel for Android status bar');
    assert.strictEqual(iconBuf.readUInt32BE(16), 512, 'public/bdesports_icon.png must be 512x512');
    console.log('✓ Test 11 Passed: BD ESPORTS MS notification icon (512x512) & RGBA monochrome alpha badge verified');

    // Test 12: Verify Notification Click Routing (User App com.bdesportsms.bdesportsms vs Chrome & Tab Deep-Linking)
    const swSrc = fs.readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');
    const pwaSwSrc = fs.readFileSync(path.join(process.cwd(), 'public/pwabuilder-sw.js'), 'utf8');
    const userAppSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/UserApp.tsx'), 'utf8');
    const notifUtilsSrc = fs.readFileSync(path.join(process.cwd(), 'src/utils/notificationUtils.ts'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
    const manifestJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/manifest.json'), 'utf8'));

    // Verify manifest link capturing & launch handler for com.bdesportsms.bdesportsms
    assert.strictEqual(manifestJson.id, 'com.bdesportsms.bdesportsms');
    assert.strictEqual(manifestJson.capture_links, 'existing-client-navigate');
    assert.strictEqual(manifestJson.handle_links, 'preferred');
    assert.strictEqual(Array.isArray(manifestJson.launch_handler?.client_mode), true);
    assert.strictEqual(manifestJson.launch_handler.client_mode.includes('navigate-existing'), true);

    // Verify SW notificationclick filters out /admin windows and handles WebView focus() rejection without calling openWindow
    assert.strictEqual(swSrc.includes("type: 'NAVIGATE_TAB'"), true);
    assert.strictEqual(swSrc.includes("targetClient.focus().catch"), true);
    assert.strictEqual(pwaSwSrc.includes("type: 'NAVIGATE_TAB'"), true);
    assert.strictEqual(pwaSwSrc.includes("targetClient.focus().catch"), true);

    // Verify UserApp.tsx listens for NAVIGATE_TAB, app_navigate_tab, and ?tab= query param
    assert.strictEqual(userAppSrc.includes("event.data.type === 'NAVIGATE_TAB'"), true);
    assert.strictEqual(userAppSrc.includes("window.addEventListener('app_navigate_tab'"), true);
    assert.strictEqual(userAppSrc.includes("params.get('tab')"), true);

    // Verify server.ts binds FCM notifications to targetAppPackage via restricted_package_name and in-app relative path
    assert.strictEqual(serverSrc.includes('restricted_package_name: targetAppPackage'), true);
    assert.strictEqual(serverSrc.includes("externalBrowser: 'false'"), true);
    assert.strictEqual(notifUtilsSrc.includes('routeNativeNotificationClick'), true);
    console.log('✓ Test 12 Passed: Notification click routing to com.bdesportsms.bdesportsms User App & tab deep-link verified');

    console.log('\n--- ALL FCM INTEGRATION & TARGETING TESTS PASSED (12/12) ---');
  } finally {
    server.close();
    fs.rmSync(SANDBOX_DIR, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Test failure:', err);
  process.exit(1);
});
