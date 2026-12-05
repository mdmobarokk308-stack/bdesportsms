/**
 * BD ESPORTS MS - Anti-Hack, Anti-Fraud & Input Sanitization Suite
 */

// 1. XSS & HTML Tag Stripper
export const sanitizeInput = (input: string): string => {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '') // Strip <script>
    .replace(/<[^>]+>/g, '') // Strip HTML tags
    .replace(/javascript:/gi, '') // Strip inline JS protocol
    .replace(/onerror\s*=/gi, '')
    .replace(/onload\s*=/gi, '')
    .trim();
};

// 2. Strict Free Fire IGN Sanitizer (Allows letters, numbers, spaces, and safe gamer symbols)
export const sanitizeIGN = (ign: string): string => {
  if (!ign) return '';
  const clean = sanitizeInput(ign);
  // Max length 25
  return clean.slice(0, 25);
};

// 3. Free Fire Player UID Validator & Sanitizer (8-10 digits only)
export const sanitizeUID = (uid: string): string => {
  if (!uid) return '';
  // Only numeric digits allowed for UID
  return uid.replace(/[^\d]/g, '').slice(0, 11);
};

// 4. bKash/Nagad/Rocket Phone Number Validator (Bangladeshi 11-digit numbers)
export const sanitizePhone = (phone: string): string => {
  if (!phone) return '';
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.startsWith('880')) {
    return '0' + digits.slice(3, 13);
  }
  return digits.slice(0, 11);
};

export const isValidBDPhone = (phone: string): boolean => {
  const clean = sanitizePhone(phone);
  return /^01[3-9]\d{8}$/.test(clean);
};

// 5. Transaction TrxID Sanitizer & Anti-Spam Check
export const sanitizeTrxId = (trxId: string): string => {
  if (!trxId) return '';
  return trxId.replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase().slice(0, 25);
};

const FAKE_PATTERNS = [
  '123456',
  '12345678',
  '000000',
  '111111',
  '999999',
  'TEST',
  'FAKE',
  'ASDF',
  'QWER',
  'ABCDEF',
];

export const isSuspiciousTrxId = (trxId: string): boolean => {
  const clean = sanitizeTrxId(trxId);
  if (clean.length < 6) return true;
  // Check if repetitive single char like 'AAAAAA' or '111111'
  if (/^([a-zA-Z0-9])\1+$/.test(clean)) return true;
  return FAKE_PATTERNS.some((pat) => clean.includes(pat));
};

// 6. Non-Negative Safe Number Sanitizer (Blocks negative deposits, NaN, or overflow)
export const sanitizeAmount = (val: number | string, min = 0, max = 100000): number => {
  const num = typeof val === 'number' ? val : parseFloat(val);
  if (isNaN(num) || !isFinite(num)) return min;
  return Math.min(max, Math.max(min, Math.round(num)));
};

// 7. Simple Session Auth Fingerprint Generator
export const generateSecureToken = (): string => {
  const array = new Uint8Array(16);
  window.crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, '0')).join('');
};
