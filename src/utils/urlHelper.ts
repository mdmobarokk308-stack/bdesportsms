export function sanitizeUrl(url?: string): string {
  return url || '#';
}

export function formatTelegramUrl(input?: string): string {
  if (!input) return 'https://t.me/bdesportsms';
  const trimmed = input.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  const clean = trimmed.replace(/^@/, '');
  return `https://t.me/${clean}`;
}

export function formatWhatsAppUrl(input?: string, text?: string): string {
  if (!input) {
    const base = 'https://wa.me/';
    return text ? `${base}?text=${encodeURIComponent(text)}` : base;
  }
  const trimmed = input.trim();
  let base = '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    base = trimmed;
  } else {
    const clean = trimmed.replace(/[^0-9]/g, '');
    base = `https://wa.me/${clean}`;
  }
  if (text) {
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}text=${encodeURIComponent(text)}`;
  }
  return base;
}

export function openExternalUrl(url?: string): void {
  if (!url || url === '#') return;
  try {
    const newWindow = window.open(url, '_blank', 'noopener,noreferrer');
    if (!newWindow || newWindow.closed || typeof newWindow.closed === 'undefined') {
      window.location.href = url;
    }
  } catch (e) {
    window.location.href = url;
  }
}
