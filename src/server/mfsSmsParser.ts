export type MfsMethod = 'bKash' | 'Nagad' | 'Rocket' | 'Upay';

export interface ParsedMfsSmsResult {
  valid: boolean;
  isOutgoing?: boolean;
  method?: MfsMethod;
  amount?: number;
  trxId?: string;
  canonicalTrxId?: string;
  senderNumber?: string;
  rawMessage: string;
  reason?: string;
}

export const FAKE_TRX_PATTERNS = [
  '123456',
  '12345678',
  '000000',
  '111111',
  '222222',
  '333333',
  '444444',
  '555555',
  '666666',
  '777777',
  '888888',
  '999999',
  'TEST',
  'FAKE',
  'ASDF',
  'QWER',
  'DEMO',
  'DUMMY',
  'SAMPLE',
  'PAYMENT',
  'TRXID',
  'FREE',
  '012345',
  '987654',
  '654321',
  'ABCDEF',
  'XXXX',
];

export const DUMMY_BD_PHONES = new Set([
  '01312345678',
  '01412345678',
  '01512345678',
  '01612345678',
  '01712345678',
  '01812345678',
  '01912345678',
  '01787654321',
  '01887654321',
  '01987654321',
  '01701234567',
  '01801234567',
]);

export function canonicalizeTrxId(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 30);
}

export function sanitizeDisplayTrxId(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 30);
}

export function normalizeBdPhoneStrict(val: unknown): string {
  const digits = String(val ?? '').replace(/\D/g, '');
  if (digits.startsWith('880') && digits.length >= 13) return '0' + digits.slice(3, 13);
  if (digits.startsWith('88') && digits.length >= 13) return digits.slice(2, 13);
  if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
  return digits;
}

export function validateBdSenderPhone(val: unknown): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const normalized = normalizeBdPhoneStrict(val);
  if (!/^01[3-9]\d{8}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'অনুগ্রহ করে সঠিক ১১ ডিজিটের প্রেরক মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।',
    };
  }
  if (/^01[3-9](\d)\1{7}$/.test(normalized) || DUMMY_BD_PHONES.has(normalized)) {
    return {
      valid: false,
      normalized,
      reason: '⚠️ এটি একটি অবৈধ বা ডামি মোবাইল নম্বর! যে আসল নম্বর থেকে টাকা পাঠিয়েছেন সেটি দিন।',
    };
  }
  return { valid: true, normalized };
}

export function validateTrxIdFormat(raw: unknown): {
  valid: boolean;
  cleanTrx: string;
  canonicalTrx: string;
  reason?: string;
} {
  const cleanTrx = sanitizeDisplayTrxId(raw);
  const canonicalTrx = canonicalizeTrxId(raw);
  if (!canonicalTrx || canonicalTrx.length < 6 || canonicalTrx.length > 25) {
    return {
      valid: false,
      cleanTrx,
      canonicalTrx,
      reason: 'সঠিক Transaction ID (TrxID) দিন (কমপক্ষে ৬ অক্ষর/সংখ্যা)।',
    };
  }
  const isSpam =
    FAKE_TRX_PATTERNS.some((pat) => canonicalTrx.includes(pat)) ||
    /^([A-Z0-9])\1+$/.test(canonicalTrx) ||
    /^([A-Z0-9]{2})\1{2,}$/.test(canonicalTrx);
  if (isSpam) {
    return {
      valid: false,
      cleanTrx,
      canonicalTrx,
      reason: 'ভুয়া বা অবৈধ Transaction ID (TrxID) সনাক্ত হয়েছে! সঠিক বিকাশ/নগদ/রকেট TrxID দিন।',
    };
  }
  return { valid: true, cleanTrx, canonicalTrx };
}

function detectMethod(rawText: string, explicitMethod?: string, senderHint?: string): MfsMethod | undefined {
  const combined = `${explicitMethod || ''} ${senderHint || ''} ${rawText}`.toLowerCase();
  if (combined.includes('bkash') || combined.includes('b-kash') || combined.includes('বিকাশ') || /\b16247\b/.test(combined)) return 'bKash';
  if (combined.includes('nagad') || combined.includes('নগদ') || /\b16167\b/.test(combined)) return 'Nagad';
  if (combined.includes('rocket') || combined.includes('dbbl') || combined.includes('রকেট') || /\b16216\b/.test(combined)) return 'Rocket';
  if (combined.includes('upay') || combined.includes('উপায়') || /\b16268\b/.test(combined)) return 'Upay';
  if (/txnid\s*[:#-]?\s*[a-z0-9]/i.test(rawText) && /money received|cash in received/i.test(rawText)) return 'Nagad';
  if (/trxid\s*[:#-]?\s*[a-z0-9]/i.test(rawText) && /you have received tk/i.test(rawText)) return 'bKash';
  return undefined;
}

export function parseMfsSmsPayload(input: {
  message?: string;
  text?: string;
  body?: string;
  sms?: string;
  from?: string;
  sender?: string;
  method?: string;
  amount?: number | string;
  trxId?: string;
  senderNumber?: string;
}): ParsedMfsSmsResult {
  const rawMessage = String(input.message || input.text || input.body || input.sms || '').trim();
  const senderHint = String(input.from || input.sender || '').trim();

  // Reject outgoing / sent / cash-out messages unconditionally so they cannot spoof incoming deposits
  const lowerMsg = rawMessage.toLowerCase();
  const hasOutgoingSignal =
    /(you have sent|send[\s-]*money|cash[\s-]*out|mobile recharge|recharged|you paid|payment of tk.*to)/i.test(
      lowerMsg
    );

  if (rawMessage && hasOutgoingSignal) {
    return {
      valid: false,
      isOutgoing: true,
      rawMessage,
      reason: 'এটি আউটগোয়িং/সেন্ড করা SMS — ডিপোজিট ভেরিফিকেশনের জন্য শুধুমাত্র টাকা রিসিভ করা SMS গ্রহণযোগ্য।',
    };
  }

  let method = detectMethod(rawMessage, input.method, senderHint);
  if (!method && input.method) {
    const m = String(input.method).trim().toLowerCase();
    if (m === 'bkash') method = 'bKash';
    else if (m === 'nagad') method = 'Nagad';
    else if (m === 'rocket') method = 'Rocket';
    else if (m === 'upay') method = 'Upay';
  }

  // Parse Amount
  let parsedAmount: number | undefined;
  if (input.amount !== undefined && input.amount !== null && String(input.amount).trim() !== '') {
    const num = Number(String(input.amount).replace(/,/g, ''));
    if (Number.isFinite(num) && num > 0) parsedAmount = Math.round(num);
  }
  if (!parsedAmount && rawMessage) {
    const amtPatterns = [
      /(?:received|amount\s*[:=]?|cash[\s-]*in(?:\s+from\s+\S+)?(?:\s+of)?|credited)\s*(?:tk\.?|bdt)\s*([\d,]+(?:\.\d{1,2})?)/i,
      /(?:amount\s*[:=]\s*)(?:tk\.?|bdt)?\s*([\d,]+(?:\.\d{1,2})?)/i,
      /(?:tk\.?|bdt)\s*([\d,]+(?:\.\d{1,2})?)/i,
    ];
    for (const pat of amtPatterns) {
      const m = rawMessage.match(pat);
      if (m && m[1]) {
        const val = Number(m[1].replace(/,/g, ''));
        if (Number.isFinite(val) && val > 0) {
          parsedAmount = Math.round(val);
          break;
        }
      }
    }
  }

  // Parse TrxID
  let rawTrx = String(input.trxId || '').trim();
  if (!rawTrx && rawMessage) {
    const trxPatterns = [
      /(?:trxid|txnid|trx\s*id|txn\s*id|transaction\s*id)\s*[:#=\-]?\s*([a-z0-9_-]{5,25})/i,
    ];
    for (const pat of trxPatterns) {
      const m = rawMessage.match(pat);
      if (m && m[1]) {
        rawTrx = m[1].trim();
        break;
      }
    }
  }
  const trxCheck = validateTrxIdFormat(rawTrx);

  // Parse Sender Number
  let senderNumber: string | undefined;
  if (input.senderNumber) {
    const norm = normalizeBdPhoneStrict(input.senderNumber);
    if (/^01[3-9]\d{8}$/.test(norm)) senderNumber = norm;
  }
  if (!senderNumber && rawMessage) {
    const senderMatch = rawMessage.match(
      /(?:from\s+|sender\s*[:=]?\s*|a\/c\s*[:=]?\s*)((?:\+?88)?01[3-9]\d{8,9})/i
    );
    if (senderMatch && senderMatch[1]) {
      let digits = senderMatch[1].replace(/\D/g, '');
      if (digits.startsWith('880') && digits.length >= 13) digits = '0' + digits.slice(3);
      else if (digits.startsWith('88') && digits.length >= 13) digits = digits.slice(2);
      // Rocket accounts can be 12 digits (11-digit phone + 1 check digit)
      if (digits.length === 12 && /^01[3-9]\d{9}$/.test(digits)) {
        digits = digits.slice(0, 11);
      }
      if (/^01[3-9]\d{8}$/.test(digits)) {
        senderNumber = digits;
      }
    }
  }

  if (!method) {
    return {
      valid: false,
      rawMessage,
      reason: 'SMS থেকে পেমেন্ট মেথড (bKash/Nagad/Rocket/Upay) সনাক্ত করা যায়নি।',
    };
  }
  if (!parsedAmount || parsedAmount <= 0) {
    return {
      valid: false,
      method,
      rawMessage,
      reason: 'SMS থেকে টাকার পরিমাণ (Amount) সনাক্ত করা যায়নি।',
    };
  }
  if (!trxCheck.valid) {
    return {
      valid: false,
      method,
      amount: parsedAmount,
      rawMessage,
      reason: trxCheck.reason || 'SMS থেকে সঠিক TrxID সনাক্ত করা যায়নি।',
    };
  }

  return {
    valid: true,
    method,
    amount: parsedAmount,
    trxId: trxCheck.cleanTrx,
    canonicalTrxId: trxCheck.canonicalTrx,
    senderNumber,
    rawMessage,
  };
}
