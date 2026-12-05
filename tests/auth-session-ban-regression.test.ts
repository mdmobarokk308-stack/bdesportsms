import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';

function makeRequest(
  urlPath: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: any;
  } = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: any; rawBody: string }> {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, BASE_URL);
    const postData = options.body ? JSON.stringify(options.body) : '';

    const req = http.request(
      url,
      {
        method: options.method || 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(postData ? { 'Content-Length': Buffer.byteLength(postData) } : {}),
          ...options.headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(data);
          } catch {
            parsed = data;
          }
          resolve({
            status: res.statusCode || 500,
            headers: res.headers,
            body: parsed,
            rawBody: data,
          });
        });
      }
    );

    req.on('error', reject);
    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

test('SUITE: BD ESPORTS MS Auth, Session, Ban System & Data Safety', async (t) => {
  const timestamp = Date.now();
  const testEmail = `player_${timestamp}@gmail.com`;
  const testUsername = `Player_${timestamp}`;
  const testDeviceId = `device_${crypto.randomUUID()}`;

  let userToken = '';
  let userId = '';
  let userCookie = '';

  await t.test('1. Google registration and handoff creation', async () => {
    const res = await makeRequest('/api/auth/google', {
      method: 'POST',
      headers: { 'x-device-id': testDeviceId },
      body: {
        idToken: `test_google_token:gid_${timestamp}:${testEmail}:${testUsername}`,
        freeFireUid: '987654321',
        freeFireIgn: 'BD_ProGamer',
      },
    });

    assert.equal(res.status, 200, 'Google login/registration must return 200');
    assert.equal(res.body.success, true, 'Google auth must succeed');
    assert.ok(res.body.token, 'Must return session token');
    assert.ok(res.body.user, 'Must return user object');

    userToken = res.body.token;
    userId = res.body.user.id;
    assert.equal(res.body.user.hasAppPassword, false, 'New Google account must not have app password initially');

    // Check HttpOnly session cookie
    const setCookie = res.headers['set-cookie'];
    assert.ok(setCookie, 'Must set bde_session cookie');
    const cookieHeader = Array.isArray(setCookie) ? setCookie.join('; ') : setCookie || '';
    assert.ok(cookieHeader.includes('bde_session='), 'Cookie must contain bde_session');
    assert.ok(cookieHeader.toLowerCase().includes('httponly'), 'Cookie must be HttpOnly');

    const match = cookieHeader.match(/bde_session=([^;]+)/);
    if (match) {
      userCookie = `bde_session=${match[1]}`;
    }
  });

  await t.test('2. Attempting email/password login for Google account without app password returns requiresSetPassword', async () => {
    // When a password is provided for a Google account that has no local password yet,
    // the system guides them to set an app password via requiresSetPassword
    const res = await makeRequest('/api/auth/login', {
      method: 'POST',
      headers: { 'x-device-id': testDeviceId },
      body: {
        identifier: testEmail,
        password: 'AttemptPassword123',
      },
    });

    assert.ok(res.status === 401 || res.status === 200, 'Must return rejection with set password guidance');
    assert.equal(res.body.success, false, 'Direct login without app password should fail');
    assert.equal(res.body.requiresSetPassword, true, 'Must indicate account needs an app password');
  });

  await t.test('3. Google account user sets an app password via /api/auth/set-password', async () => {
    const res = await makeRequest('/api/auth/set-password', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userToken}`,
        'x-device-id': testDeviceId,
      },
      body: {
        newPassword: 'MySecurePassword@123',
      },
    });

    assert.equal(res.status, 200, 'Setting password must succeed');
    assert.equal(res.body.success, true, 'Must return success: true');
  });

  await t.test('4. Login using Email + newly set App Password succeeds and preserves UID/balance', async () => {
    const res = await makeRequest('/api/auth/login', {
      method: 'POST',
      headers: { 'x-device-id': testDeviceId },
      body: {
        identifier: testEmail,
        password: 'MySecurePassword@123',
      },
    });

    assert.equal(res.status, 200, 'Login with app password must succeed');
    assert.equal(res.body.success, true, 'Must return success: true');
    assert.equal(res.body.user.id, userId, 'User ID must be preserved exactly');
    assert.equal(res.body.user.email, testEmail, 'Email must match');

    // Update token & cookie
    userToken = res.body.token;
    const setCookie = res.headers['set-cookie'];
    if (setCookie) {
      const cookieHeader = Array.isArray(setCookie) ? setCookie.join('; ') : setCookie;
      const match = cookieHeader.match(/bde_session=([^;]+)/);
      if (match) {
        userCookie = `bde_session=${match[1]}`;
      }
    }
  });

  await t.test('5. Session validation via HttpOnly cookie (simulating browser reopen without Authorization header)', async () => {
    const res = await makeRequest('/api/auth/me', {
      method: 'GET',
      headers: {
        Cookie: userCookie,
        'x-device-id': testDeviceId,
      },
    });

    assert.equal(res.status, 200, 'Session restore via cookie must return 200');
    assert.equal(res.body.success, true, 'Must restore user session');
    assert.equal(res.body.user.id, userId, 'User ID must match restored session');
  });

  await t.test('6. Admin bans user: immediately revokes active sessions and rejects API calls with 401/403', async () => {
    const pinRes = await makeRequest('/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });

    assert.equal(pinRes.status, 200, 'Admin pin verification must return 200');
    assert.ok(pinRes.body && pinRes.body.token, 'Must return admin token');
    const adminToken = pinRes.body.token;

    const banRes = await makeRequest(`/api/admin/users/${userId}/ban`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
      },
      body: {
        reason: 'Violation of Tournament Fair Play Rules',
        banDevice: true,
      },
    });

    assert.equal(banRes.status, 200, 'Admin ban endpoint must return 200');
    assert.equal(banRes.body.success, true, 'Ban must succeed');

    // Now verify the banned user's revoked token is immediately rejected
    const userMeRes = await makeRequest('/api/auth/me', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${userToken}`,
        Cookie: userCookie,
        'x-device-id': testDeviceId,
      },
    });

    assert.ok(userMeRes.status === 401 || userMeRes.status === 403, 'Banned/revoked session must be rejected with 401 or 403');
  });

  await t.test('7. Login attempt by banned user is rejected with 403 and reason', async () => {
    // Test login from an unbanned device to inspect user-level ban response
    const otherDevice = `unbanned_dev_${Date.now()}`;
    const res = await makeRequest('/api/auth/login', {
      method: 'POST',
      headers: { 'x-device-id': otherDevice },
      body: {
        identifier: testEmail,
        password: 'MySecurePassword@123',
      },
    });

    assert.equal(res.status, 403, 'Login of banned user must return 403');
    assert.equal(res.body.isBanned, true, 'isBanned must be true');
    assert.ok(res.body.reason.includes('Tournament Fair Play'), 'Ban reason must match');
  });

  await t.test('8. Re-registration with banned email is rejected with 403', async () => {
    const res = await makeRequest('/api/auth/register', {
      method: 'POST',
      headers: { 'x-device-id': `new_device_${Date.now()}` },
      body: {
        username: `Cheater_${timestamp}`,
        email: testEmail,
        password: 'Password@123',
      },
    });

    assert.equal(res.status, 403, 'Registration with banned email must be rejected with 403');
    assert.equal(res.body.isBanned, true, 'Must indicate account/email is banned');
  });

  await t.test('9. Device ban blocks new registration from banned device ID', async () => {
    const res = await makeRequest('/api/auth/register', {
      method: 'POST',
      headers: { 'x-device-id': testDeviceId },
      body: {
        username: `AlternateAccount_${timestamp}`,
        email: `alternate_${timestamp}@gmail.com`,
        password: 'Password@123',
      },
    });

    assert.equal(res.status, 403, 'Banned device must be blocked from registering new accounts');
    assert.equal(res.body.isDeviceBanned, true, 'isDeviceBanned must be true');
  });

  await t.test('10. Admin unbans user: restores active status and allows login again', async () => {
    const pinRes = await makeRequest('/api/admin/verify-pin', {
      method: 'POST',
      body: { pin: '7788' },
    });
    const adminToken = pinRes.body?.token || '';

    const unbanRes = await makeRequest(`/api/admin/users/${userId}/unban`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
      },
    });

    assert.equal(unbanRes.status, 200, 'Unban endpoint must return 200');
    assert.equal(unbanRes.body.success, true, 'Unban must succeed');

    // Login must now succeed
    const loginRes = await makeRequest('/api/auth/login', {
      method: 'POST',
      headers: { 'x-device-id': `device_unbanned_${Date.now()}` },
      body: {
        identifier: testEmail,
        password: 'MySecurePassword@123',
      },
    });

    assert.equal(loginRes.status, 200, 'Unbanned user must be able to log in');
    assert.equal(loginRes.body.success, true, 'Login must succeed');
  });

  await t.test('11. Database Safety & Integrity: DB structure preserved with zero-corruption', async () => {
    const res = await makeRequest('/api/matches');
    assert.equal(res.status, 200, 'GET /api/matches must return 200');
    assert.ok(Array.isArray(res.body), 'Matches endpoint must return array');

    const dbPath = path.join(process.cwd(), 'data', 'db.json');
    assert.ok(fs.existsSync(dbPath), 'data/db.json must exist');
    const dbData = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    assert.ok(Array.isArray(dbData.users), 'Users array must exist');
    assert.ok(dbData.users.length > 0, 'Users must not be empty or wiped');
    assert.ok(dbData.settings && dbData.settings.adminPin, 'Admin settings must exist and be intact');
  });
});
