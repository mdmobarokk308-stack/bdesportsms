import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

async function runTests() {
  const {
    isDedicatedAdminEntryLocation,
    isGoogleHandoffLocation,
    resolveIsAdminMode,
    isAdminRouteLocation,
    isUserPreviewLocation,
  } = await import('../src/App');
  const { resolveAdminTabTarget, PANEL_D_ADMIN_TABS } = await import('../src/components/AdminPanel');

  // 1. ADMIN GOOGLE HANDOFF ISOLATION
  assert.equal(isDedicatedAdminEntryLocation({ pathname: '/admin' }), true);
  assert.equal(isDedicatedAdminEntryLocation({ pathname: '/admin/dashboard' }), true);
  assert.equal(isGoogleHandoffLocation({ pathname: '/admin', search: '?ticket=123' }), false);
  assert.equal(isGoogleHandoffLocation({ pathname: '/admin/', search: '?ticket=abc' }), false);
  assert.equal(isGoogleHandoffLocation({ pathname: '/admin/sub', search: '?ticket=123' }), false);
  assert.equal(isGoogleHandoffLocation({ pathname: '/admin/auth/google-handoff', search: '?ticket=123' }), false);

  // Legitimate Google handoff routes on User App continue to resolve true
  assert.equal(isGoogleHandoffLocation({ pathname: '/', search: '?ticket=123' }), true);
  assert.equal(isGoogleHandoffLocation({ pathname: '/auth/google-handoff', search: '' }), true);
  assert.equal(isGoogleHandoffLocation({ pathname: '/auth/google-handoff', search: '?ticket=xyz' }), true);
  assert.equal(isGoogleHandoffLocation({ pathname: '/', search: '?tab=shop' }), false);

  // 2. ADMIN TOP-UP SHORTCUT PANEL MODE
  assert.equal(PANEL_D_ADMIN_TABS.has('topup_orders'), true);
  assert.deepEqual(resolveAdminTabTarget('topup_orders', 'T'), {
    activeTab: 'topup_orders',
    panelMode: 'D',
  });
  assert.deepEqual(resolveAdminTabTarget('diamond_deposits', 'T'), {
    activeTab: 'diamond_deposits',
    panelMode: 'D',
  });
  assert.deepEqual(resolveAdminTabTarget('dashboard', 'T'), {
    activeTab: 'dashboard',
    panelMode: 'D',
  });
  // Panel T shortcuts preserve T
  assert.deepEqual(resolveAdminTabTarget('matches', 'T'), {
    activeTab: 'matches',
    panelMode: 'T',
  });
  assert.deepEqual(resolveAdminTabTarget('deposits', 'T'), {
    activeTab: 'deposits',
    panelMode: 'T',
  });
  // Unknown tab is ignored safely
  assert.deepEqual(resolveAdminTabTarget('non_existent_tab', 'T'), {
    activeTab: null,
    panelMode: 'T',
  });

  // Check AdminPanel.tsx guards initialPanel mount effect so ?adminTab=topup_orders isn't overwritten
  const adminPanelSrc = fs.readFileSync(path.resolve('src/components/AdminPanel.tsx'), 'utf8');
  assert.ok(adminPanelSrc.includes('prevInitialPanelRef'), 'AdminPanel should guard initialPanel mount clobber');

  // 3. UNUSED ADMIN CLOSE PROP REMOVED
  const adminLayoutSrc = fs.readFileSync(path.resolve('src/components/AdminLayout.tsx'), 'utf8');
  assert.equal(adminLayoutSrc.includes('onCloseAdmin'), false, 'AdminLayout.tsx must not contain unused onCloseAdmin');
  assert.ok(adminLayoutSrc.includes('onLockAdmin'), 'AdminLayout.tsx must retain active onLockAdmin');

  // 4. FLOATING ADMIN BUTTON / SESSION FLAG ISOLATION ON USER '/'
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  assert.equal(
    appSrc.includes("sessionStorage.getItem('bd_is_admin_app') === 'true'"),
    false,
    'computeIsAdminMode must not elevate User / route from stale bd_is_admin_app'
  );
  // Outside iframe, navigating to '/' after visiting '/admin' yields isAdminMode === false
  assert.equal(
    resolveIsAdminMode({
      inIframe: false,
      isAdminRoute: isAdminRouteLocation({ pathname: '/', search: '', hash: '' }),
      isUserPreview: isUserPreviewLocation({ search: '', hash: '' }),
    }),
    false
  );
  // Inside AI Studio preview iframe, Admin mode remains enabled
  assert.equal(
    resolveIsAdminMode({
      inIframe: true,
      isAdminRoute: false,
      isUserPreview: false,
    }),
    true
  );
  // Explicit admin route outside iframe remains enabled (unless ?view=user)
  assert.equal(
    resolveIsAdminMode({
      inIframe: false,
      isAdminRoute: isAdminRouteLocation({ pathname: '/admin', search: '', hash: '' }),
      isUserPreview: false,
    }),
    true
  );
  assert.equal(
    resolveIsAdminMode({
      inIframe: false,
      isAdminRoute: isAdminRouteLocation({ pathname: '/', search: '?admin=true&view=user', hash: '' }),
      isUserPreview: isUserPreviewLocation({ search: '?admin=true&view=user', hash: '' }),
    }),
    false
  );

  console.log('✅ ALL ADMIN PWA ROUTING & UI EDGE-CASE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
