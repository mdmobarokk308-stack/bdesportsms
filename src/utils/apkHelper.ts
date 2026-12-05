export const DEFAULT_CATBOX_APK = '';

export function getApkDownloadUrl(): string {
  return '';
}

export function getCleanApkDownloadUrl(url?: string): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed || trimmed === '#' || trimmed === 'about:blank') return '';
  if (trimmed.startsWith('/') || trimmed.includes('localhost') || trimmed.includes('127.0.0.1')) {
    return '';
  }
  return trimmed;
}

export function triggerApkDownload(url?: string) {
  if (typeof window === 'undefined') return;
  const target = url || '/api/download-apk';
  try {
    const link = document.createElement('a');
    link.href = target;
    link.download = 'BD_ESPORTS_MS.apk';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {}
  // Direct location assign fallback ensures mobile Chrome and Android browsers trigger download immediately!
  setTimeout(() => {
    try {
      window.location.href = target;
    } catch {}
  }, 100);
}

export function isBlockedLegacyOrUnverifiedApkUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') return true;
  const trimmed = url.trim().toLowerCase();
  if (!trimmed || trimmed === '#' || trimmed === 'about:blank') return true;
  if (trimmed.startsWith('/') || trimmed.includes('localhost') || trimmed.includes('127.0.0.1')) return true;
  if (trimmed.includes('example.com') || trimmed.includes('test.apk')) return true;
  return false;
}
