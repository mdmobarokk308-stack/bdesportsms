/**
 * Helper to trigger external browser launch from Android WebViews (WebIntoApp / PWA)
 * without triggering OEM app store (Palm Store, Play Store) interception.
 */
export function triggerExternalBrowser(targetUrl: string, cleanPath?: string) {
  if (typeof window === 'undefined') return;
  const win = window as any;
  
  let path = cleanPath;
  if (!path) {
    try {
      const parsed = new URL(targetUrl, window.location.origin);
      path = parsed.pathname + parsed.search;
    } catch {
      path = targetUrl;
    }
  }

  const cleanHost = window.location.host;

  // 1. Try known Android bridge methods
  const bridgeList = [
    () => win.Android?.openExternalUrl?.(targetUrl),
    () => win.Android?.openBrowser?.(targetUrl),
    () => win.Android?.openUrl?.(targetUrl),
    () => win.WebIntoApp?.openExternalUrl?.(targetUrl),
    () => win.WebIntoApp?.openBrowser?.(targetUrl),
    () => win.AndroidNotification?.openUrl?.(targetUrl),
  ];
  for (const fn of bridgeList) {
    try {
      if (typeof fn === 'function') {
        const res = fn();
        if (res !== false) return;
      }
    } catch {}
  }

  // 2. Direct browsable Android Intent without package restriction
  // (CRITICAL: Do NOT include package=com.android.chrome; because Transsion Palm Store intercepts package intents!)
  const browsableIntent = `intent://${cleanHost}${path}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end`;
  try {
    window.location.href = browsableIntent;
    return;
  } catch {}

  // 3. Fallback to standard window.open
  try {
    const opened = window.open(targetUrl, '_system');
    if (opened) return;
  } catch {}

  try {
    window.open(targetUrl, '_blank');
  } catch {}
}
