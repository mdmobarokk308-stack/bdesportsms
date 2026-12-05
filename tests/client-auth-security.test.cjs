const assert = require('assert');

// Test client-side token logic in isolation
function makeGetIsLoggedIn(storage, cookieGetter) {
  return function getIsLoggedIn() {
    try {
      const local = storage['bd_esports_user_token'];
      let token = null;
      if (local && local.startsWith('usr_')) {
        token = local;
      } else {
        const fromCookie = cookieGetter('bd_esports_user_token');
        if (fromCookie && fromCookie.startsWith('usr_')) {
          token = fromCookie;
        }
      }

      if (!token || !token.startsWith('usr_')) return false;
      return true;
    } catch {
      return false;
    }
  };
}

console.log('=== TESTING CLIENT-SIDE AUTH STATE SECURITY ===');

// Case 1: Attacker manually sets ff_is_logged_in: true in localStorage without a valid token
const fakeStorage1 = { 'ff_is_logged_in': 'true', 'ff_tournament_user': JSON.stringify({ username: 'hacker' }) };
const getIsLoggedIn1 = makeGetIsLoggedIn(fakeStorage1, () => null);
assert.strictEqual(getIsLoggedIn1(), false, 'Should NEVER allow login flag or cached profile alone to authenticate');
console.log('Case 1 Passed: Spoofed ff_is_logged_in flag without token is rejected!');

// Case 2: Malformed or non-usr token
const fakeStorage2 = { 'bd_esports_user_token': 'fake_token_not_usr' };
const getIsLoggedIn2 = makeGetIsLoggedIn(fakeStorage2, () => null);
assert.strictEqual(getIsLoggedIn2(), false, 'Token not starting with usr_ must be rejected');
console.log('Case 2 Passed: Non-usr token prefix is rejected!');

// Case 3: Legitimate usr_ token in localStorage
const fakeStorage3 = { 'bd_esports_user_token': 'usr_validtoken12345678901234567890123456789012' };
const getIsLoggedIn3 = makeGetIsLoggedIn(fakeStorage3, () => null);
assert.strictEqual(getIsLoggedIn3(), true, 'Valid usr_ token returns true');
console.log('Case 3 Passed: Valid usr_ token returns true!');

// Case 4: Token restored from resilient 365-day Cookie when localStorage was cleared by browser
const fakeStorage4 = {};
const getIsLoggedIn4 = makeGetIsLoggedIn(fakeStorage4, (name) => name === 'bd_esports_user_token' ? 'usr_fromcookie99887766554433221100' : null);
assert.strictEqual(getIsLoggedIn4(), true, 'Resilient cookie fallback restores token');
console.log('Case 4 Passed: Resilient dual-layer cookie fallback works seamlessly!');

console.log('\n=== ALL CLIENT AUTH LOGIC TESTS PASSED! ===');
