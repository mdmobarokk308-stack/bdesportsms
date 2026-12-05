import {
  AppNotice,
  AppNotification,
  AppSettings,
  BannerSlide,
  Match,
  ScheduledNotification,
  Transaction,
  TournamentRulesSnapshot,
  TournamentEvidenceSubmission,
  PrizeAwardRecord,
  TournamentAuditLog,
  MfsSmsRecord,
  CmsContent,
} from './types';
import { getCleanApkDownloadUrl } from './utils/apkHelper';

export const DEFAULT_SETTINGS: AppSettings = {
  bkashNumber: '01612456053',
  nagadNumber: '01612456053',
  rocketNumber: '01612456053',
  upayNumber: '01612456053',
  tournamentBkashNumber: '01612456053',
  tournamentNagadNumber: '01612456053',
  tournamentRocketNumber: '01612456053',
  tournamentUpayNumber: '01612456053',
  topupBkashNumber: '01612456053',
  topupNagadNumber: '01612456053',
  topupRocketNumber: '01612456053',
  topupUpayNumber: '01612456053',
  tournamentTelegramLink: 'https://t.me/bdesportsms',
  tournamentMessengerLink: 'https://m.me/bdesportsms',
  tournamentWhatsappLink: '',
  topupWhatsappLink: 'https://wa.me/8801612456053',
  topupMessengerLink: 'https://m.me/',
  topupTelegramLink: 'https://t.me/bdesportsms',
  telegramLink: 'https://t.me/bdesportsms',
  apkDownloadUrl: '',
  adminApkDownloadUrl: '',
  noticeText: 'Free Fire আজকের মেগা টুর্নামেন্টে জয়েন করুন ও জিতুন আকর্ষণীয় প্রাইজমানি!',
  depositMode: 'admin_review',
  adminPin: '',
  moderatorPin: '',
  autoPushConfig: {
    enabled: false,
    title: 'সকালের ম্যাচ এড করা আছে',
    message: 'জয়েন করে নিন',
    intervalMinutes: 60,
    category: 'match',
    linkTab: 'play',
  },
  tournamentImages: {},
  topupImages: {},
};

// Local storage backup keys
const SETTINGS_KEY = 'bd_esports_settings';
const MATCHES_KEY = 'ff_tournament_matches';
const TRANSACTIONS_KEY = 'ff_tournament_transactions';
const NOTIFICATIONS_KEY = 'ff_app_notifications';
const NOTICE_KEY = 'ff_app_entry_notice';
const MY_ORDER_IDS_KEY = 'bd_esports_my_order_ids';
const GUEST_ORDER_TOKENS_KEY = 'bd_esports_guest_order_tokens';

export function getTrackedTopupOrderIds(): string[] {
  try {
    const raw = localStorage.getItem(MY_ORDER_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((id) => String(id || '').trim()).filter(Boolean).slice(0, 50)
      : [];
  } catch {
    return [];
  }
}

export function getGuestOrderTokensMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(GUEST_ORDER_TOKENS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const cleanId = String(k || '').trim();
      const cleanTok = String(v || '').trim();
      if (cleanId && /^gst_[a-f0-9]{32,128}$/i.test(cleanTok)) {
        out[cleanId] = cleanTok;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function formatGuestOrderTokensParam(): string {
  const map = getGuestOrderTokensMap();
  const entries = Object.entries(map).slice(0, 50);
  if (entries.length === 0) return '';
  return entries.map(([id, tok]) => `${id}:${tok}`).join(',');
}

export function trackTopupOrderId(orderId?: string | null, guestAccessToken?: string | null): void {
  if (!orderId || typeof orderId !== 'string') return;
  const clean = orderId.trim();
  if (!clean) return;
  try {
    const existing = getTrackedTopupOrderIds().filter((id) => id !== clean);
    localStorage.setItem(MY_ORDER_IDS_KEY, JSON.stringify([clean, ...existing].slice(0, 50)));
    if (guestAccessToken && typeof guestAccessToken === 'string') {
      const cleanToken = guestAccessToken.trim();
      if (/^gst_[a-f0-9]{32,128}$/i.test(cleanToken)) {
        const currentMap = getGuestOrderTokensMap();
        const nextEntries: Array<[string, string]> = [[clean, cleanToken]];
        for (const [k, v] of Object.entries(currentMap)) {
          if (k !== clean) nextEntries.push([k, v]);
          if (nextEntries.length >= 50) break;
        }
        localStorage.setItem(GUEST_ORDER_TOKENS_KEY, JSON.stringify(Object.fromEntries(nextEntries)));
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('topup_orders_tracked', { detail: { orderId: clean } }));
    }
  } catch {}
}
const BANNERS_KEY = 'bd_esports_banners';

const DUMMY_PLACEHOLDERS = ['01712345678', '01812345678', '019999888775', '01700000000', '01777777777'];

// Official stable public production URL for BD ESPORTS MS
export const PROD_SERVER_URL = 'https://bd-esports-ms-free-fire-tournament.ai.studio';
export const LIVE_SERVER_URL = PROD_SERVER_URL;

// Resolve single backend API URL fallback (supports Web/TWA relative path, VITE_API_BASE_URL, and packaged WebView/Capacitor origins)
export const getBaseApiUrl = (): string => {
  try {
    const envUrl = (import.meta as any).env?.VITE_API_BASE_URL;
    if (envUrl && typeof envUrl === 'string' && envUrl.trim() !== '') {
      return envUrl.trim().replace(/\/+$/, '');
    }
  } catch {}

  if (typeof window !== 'undefined') {
    if ((window as any).Capacitor?.isNativePlatform) {
      return PROD_SERVER_URL;
    }
    if (window.location) {
      const { protocol, hostname, port, origin } = window.location;
      if (
        protocol === 'file:' ||
        protocol === 'capacitor:' ||
        protocol === 'ionic:' ||
        protocol === 'content:' ||
        protocol === 'app:' ||
        origin === 'null' ||
        !hostname
      ) {
        return PROD_SERVER_URL;
      }
      // Packaged WebView asset loaders (e.g. Capacitor Android) use http(s)://localhost with no explicit port
      if ((hostname === 'localhost' || hostname === '127.0.0.1') && !port) {
        return PROD_SERVER_URL;
      }
    }
  }
  return '';
};

// Get sync endpoints: prioritize current server relative path for blazing fast performance on slow 2G/3G/4G networks
export const getSyncEndpoints = (): string[] => {
  return [getBaseApiUrl()];
};

export const SHARED_SERVER_URL = 'https://ais-pre-fyq32vnxoepq7ozn6a6rxw-735800820908.asia-southeast1.run.app';
export const DEV_SERVER_URL = 'https://ais-dev-fyq32vnxoepq7ozn6a6rxw-735800820908.asia-southeast1.run.app';

// Cross-origin notification & push subscription endpoints so Admin APK and User APK always reach each other regardless of build origin
export const getNotificationSyncEndpoints = (): string[] => {
  const base = getBaseApiUrl();
  if (typeof window === 'undefined') {
    return [base];
  }
  const hostname = window.location?.hostname || '';
  const port = window.location?.port || '';
  if ((hostname === 'localhost' || hostname === '127.0.0.1') && port) {
    return [base];
  }
  return Array.from(new Set([base, PROD_SERVER_URL, SHARED_SERVER_URL, DEV_SERVER_URL]));
};

const LEGACY_PIN_KEYS = [
  'owner_admin_pin',
  'permanent_owner_pin',
  'moderator_admin_pin',
  'permanent_moderator_pin',
] as const;

export function sanitizeSettingsForStorage(settings: AppSettings): AppSettings {
  const copy: AppSettings = {
    ...settings,
    apkDownloadUrl: getCleanApkDownloadUrl(settings.apkDownloadUrl),
    adminApkDownloadUrl: getCleanApkDownloadUrl(settings.adminApkDownloadUrl),
    adminPin: '',
    moderatorPin: '',
  };
  if (copy.mailSettings && typeof copy.mailSettings === 'object') {
    const { smtpPassword: _ignored, ...safeMail } = copy.mailSettings;
    copy.mailSettings = safeMail;
  }
  return copy;
}

export function persistSettingsLocalCaches(settings: Partial<AppSettings>): void {
  try {
    purgeLegacyPinStorage();
    const pickValid = (val?: string | null) => {
      const trimmed = String(val || '').trim();
      return trimmed && !DUMMY_PLACEHOLDERS.includes(trimmed) ? trimmed : '';
    };
    const tourBkash = pickValid(settings.tournamentBkashNumber) || pickValid(settings.bkashNumber);
    const tourNagad = pickValid(settings.tournamentNagadNumber) || pickValid(settings.nagadNumber);
    const tourRocket = pickValid(settings.tournamentRocketNumber) || pickValid(settings.rocketNumber);
    const tourUpay = pickValid(settings.tournamentUpayNumber) || pickValid(settings.upayNumber);
    const topBkash = pickValid(settings.topupBkashNumber);
    const topNagad = pickValid(settings.topupNagadNumber);
    const topRocket = pickValid(settings.topupRocketNumber);
    const topUpay = pickValid(settings.topupUpayNumber);

    if (tourBkash) {
      localStorage.setItem('admin_bkash_number', tourBkash);
      localStorage.setItem('permanent_owner_bkash', tourBkash);
      localStorage.setItem('tournament_bkash_number', tourBkash);
    }
    if (tourNagad) {
      localStorage.setItem('admin_nagad_number', tourNagad);
      localStorage.setItem('permanent_owner_nagad', tourNagad);
      localStorage.setItem('tournament_nagad_number', tourNagad);
    }
    if (tourRocket) {
      localStorage.setItem('admin_rocket_number', tourRocket);
      localStorage.setItem('permanent_owner_rocket', tourRocket);
      localStorage.setItem('tournament_rocket_number', tourRocket);
    }
    if (tourUpay) {
      localStorage.setItem('admin_upay_number', tourUpay);
      localStorage.setItem('permanent_owner_upay', tourUpay);
      localStorage.setItem('tournament_upay_number', tourUpay);
    }
    if (topBkash) localStorage.setItem('topup_bkash_number', topBkash);
    if (topNagad) localStorage.setItem('topup_nagad_number', topNagad);
    if (topRocket) localStorage.setItem('topup_rocket_number', topRocket);
    if (topUpay) localStorage.setItem('topup_upay_number', topUpay);

    if (settings.telegramLink) {
      localStorage.setItem('admin_telegram_link', settings.telegramLink);
      localStorage.setItem('permanent_owner_telegram', settings.telegramLink);
    }
    if (settings.messengerLink !== undefined) {
      localStorage.setItem('admin_messenger_link', settings.messengerLink);
      localStorage.setItem('permanent_owner_messenger', settings.messengerLink);
    }
    if (settings.apkDownloadUrl !== undefined) {
      const cleanApk = getCleanApkDownloadUrl(settings.apkDownloadUrl);
      if (cleanApk) {
        localStorage.setItem('admin_apk_download_url', cleanApk);
        localStorage.setItem('permanent_owner_apk_url', cleanApk);
      } else {
        localStorage.removeItem('admin_apk_download_url');
        localStorage.removeItem('permanent_owner_apk_url');
      }
    }
    if (settings.adminApkDownloadUrl !== undefined) {
      const cleanAdminApk = getCleanApkDownloadUrl(settings.adminApkDownloadUrl);
      if (cleanAdminApk) {
        localStorage.setItem('admin_panel_apk_url', cleanAdminApk);
        localStorage.setItem('permanent_owner_admin_apk_url', cleanAdminApk);
      } else {
        localStorage.removeItem('admin_panel_apk_url');
        localStorage.removeItem('permanent_owner_admin_apk_url');
      }
    }
    if (settings.noticeText) {
      localStorage.setItem('admin_notice_text', settings.noticeText);
      localStorage.setItem('permanent_owner_notice', settings.noticeText);
    }
    if (settings.autoPushConfig) {
      localStorage.setItem('admin_auto_push_config', JSON.stringify(settings.autoPushConfig));
    }
  } catch {}
}

export function sanitizeNotificationMessage(msg?: string): string {
  if (!msg || typeof msg !== 'string') return '';
  return msg
    .replace(/\s*\(PIN:\s*[^)]*\)/gi, '')
    .replace(/\s*\(অটো কোড:\s*[^)]*\)/gi, '')
    .replace(/\bBDMB[A-Z0-9-]{4,}\b/gi, '[REDACTED]')
    .replace(/\bUPBD[A-Z0-9-]{4,}\b/gi, '[REDACTED]')
    .replace(/\b\d{4}-\d{4}-\d{4}-\d{4}\b/g, '[REDACTED]')
    .trim();
}

export function sanitizeNotificationForClient(notif: AppNotification): AppNotification {
  return {
    ...notif,
    title: sanitizeNotificationMessage(notif.title),
    message: sanitizeNotificationMessage(notif.message),
  };
}

export function purgeLegacyPinStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      for (const key of LEGACY_PIN_KEYS) {
        localStorage.removeItem(key);
      }
      const rawSettings = localStorage.getItem(SETTINGS_KEY);
      if (rawSettings) {
        try {
          const parsed = JSON.parse(rawSettings);
          if (parsed && typeof parsed === 'object') {
            const sanitized = sanitizeSettingsForStorage(parsed);
            if (
              parsed.adminPin ||
              parsed.moderatorPin ||
              parsed.apkDownloadUrl !== sanitized.apkDownloadUrl ||
              parsed.adminApkDownloadUrl !== sanitized.adminApkDownloadUrl
            ) {
              localStorage.setItem(SETTINGS_KEY, JSON.stringify(sanitized));
            }
          }
        } catch {}
      }
      const savedApk = localStorage.getItem('admin_apk_download_url');
      if (savedApk && !getCleanApkDownloadUrl(savedApk)) {
        localStorage.removeItem('admin_apk_download_url');
      }
      const permApk = localStorage.getItem('permanent_owner_apk_url');
      if (permApk && !getCleanApkDownloadUrl(permApk)) {
        localStorage.removeItem('permanent_owner_apk_url');
      }
      const savedAdminApk = localStorage.getItem('admin_panel_apk_url');
      if (savedAdminApk && !getCleanApkDownloadUrl(savedAdminApk)) {
        localStorage.removeItem('admin_panel_apk_url');
      }
      const permAdminApk = localStorage.getItem('permanent_owner_admin_apk_url');
      if (permAdminApk && !getCleanApkDownloadUrl(permAdminApk)) {
        localStorage.removeItem('permanent_owner_admin_apk_url');
      }
    }
    if (typeof sessionStorage !== 'undefined') {
      for (const key of LEGACY_PIN_KEYS) {
        sessionStorage.removeItem(key);
      }
    }
  } catch {}
}

// Admin Session Management (Protected with try/catch and memory fallback for Android WebView compatibility)
let memoryAdminToken: string | null = null;

function normalizeValidAdminToken(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined' || trimmed.startsWith('usr_')) {
    return null;
  }
  return trimmed;
}

export const getAdminToken = (): string | null => {
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      const token = normalizeValidAdminToken(sessionStorage.getItem('bd_esports_admin_token'));
      if (token) return token;
    }
  } catch {}
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      const token = normalizeValidAdminToken(localStorage.getItem('bd_esports_admin_token'));
      if (token) return token;
    }
  } catch {}
  return normalizeValidAdminToken(memoryAdminToken);
};

export const setAdminToken = (token: string): void => {
  const validToken = normalizeValidAdminToken(token);
  if (!validToken) {
    clearAdminToken();
    return;
  }
  memoryAdminToken = validToken;
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      sessionStorage.setItem('bd_esports_admin_token', validToken);
    }
  } catch {}
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.setItem('bd_esports_admin_token', validToken);
    }
  } catch {}
};

export const clearAdminToken = (): void => {
  memoryAdminToken = null;
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      sessionStorage.removeItem('bd_esports_admin_token');
    }
  } catch {}
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.removeItem('bd_esports_admin_token');
    }
  } catch {}
  purgeLegacyPinStorage();
};

// Helper functions for persistent dual-layer storage (Cookie + LocalStorage)
function setPersistentCookie(name: string, value: string, days: number = 365): void {
  try {
    if (typeof document !== 'undefined') {
      const expires = new Date(Date.now() + days * 864e5).toUTCString();
      document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
    }
  } catch {}
}

function getPersistentCookie(name: string): string | null {
  try {
    if (typeof document !== 'undefined') {
      const match = document.cookie.match(new RegExp('(^|;\\s*)' + name + '=([^;]*)'));
      return match ? decodeURIComponent(match[2]) : null;
    }
  } catch {}
  return null;
}

function removePersistentCookie(name: string): void {
  try {
    if (typeof document !== 'undefined') {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
    }
  } catch {}
}

// User Session Management (Permanent Session with Cookie & LocalStorage Dual Persistence)
export const getUserToken = (): string | null => {
  try {
    const local = localStorage.getItem('bd_esports_user_token');
    if (local && local.startsWith('usr_')) return local;

    // Resilient fallback to cookie
    const fromCookie = getPersistentCookie('bd_esports_user_token');
    if (fromCookie && fromCookie.startsWith('usr_')) {
      localStorage.setItem('bd_esports_user_token', fromCookie);
      return fromCookie;
    }
  } catch {}
  return null;
};

export const setUserToken = (token: string): void => {
  try {
    const prevToken = localStorage.getItem('bd_esports_user_token');
    localStorage.setItem('bd_esports_user_token', token);
    setPersistentCookie('bd_esports_user_token', token, 365);
    localStorage.setItem('ff_is_logged_in', 'true');
    setPersistentCookie('ff_is_logged_in', 'true', 365);
    if (typeof window !== 'undefined' && token && token.startsWith('usr_') && prevToken !== token) {
      window.dispatchEvent(new CustomEvent('user_auth_changed', { detail: { authenticated: true } }));
    }
  } catch {}
};

export const clearUserToken = (): void => {
  try {
    const hadToken = Boolean(
      localStorage.getItem('bd_esports_user_token') ||
        getPersistentCookie('bd_esports_user_token') ||
        localStorage.getItem('ff_is_logged_in')
    );
    localStorage.removeItem('bd_esports_user_token');
    removePersistentCookie('bd_esports_user_token');
    localStorage.removeItem('ff_is_logged_in');
    removePersistentCookie('ff_is_logged_in');
    if (typeof window !== 'undefined' && hadToken) {
      window.dispatchEvent(new CustomEvent('user_auth_changed', { detail: { authenticated: false } }));
    }
  } catch {}
};

export const isAdminAppContextClient = (): boolean => {
  try {
    if (typeof window === 'undefined') return false;
    const pathname = (window.location?.pathname || '').toLowerCase();
    const hash = (window.location?.hash || '').toLowerCase();
    const search = window.location?.search || '';
    const params = new URLSearchParams(search);
    const viewParam = (params.get('view') || '').toLowerCase();
    const panelParam = (params.get('panel') || '').toLowerCase();
    const adminParam = (params.get('admin') || '').toLowerCase();

    if (viewParam === 'user' || hash.includes('view=user')) {
      return false;
    }

    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('bd_active_panel') === 'user') {
        return false;
      }
    } catch {}

    if (
      pathname === '/admin' ||
      pathname.startsWith('/admin/') ||
      pathname.startsWith('/admin-') ||
      pathname.endsWith('/admin') ||
      hash.includes('admin') ||
      panelParam === 'admin' ||
      adminParam === 'true'
    ) {
      return true;
    }

    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('bd_active_panel') === 'admin') {
        return true;
      }
    } catch {}

    return false;
  } catch {
    return false;
  }
};

export const buildTransactionEventsUrl = (): string => {
  const base = getBaseApiUrl();
  const params = new URLSearchParams();
  const userToken = getUserToken();
  const adminToken = getAdminToken();
  const guestOrderTokensParam = formatGuestOrderTokensParam();
  const isAdminContext = isAdminAppContextClient();

  if (!isAdminContext && userToken) params.set('userToken', userToken);
  if (isAdminContext && adminToken) params.set('adminToken', adminToken);
  if (!isAdminContext && guestOrderTokensParam) params.set('guestOrderTokens', guestOrderTokensParam);

  const qs = params.toString();
  return `${base}/api/events/transactions${qs ? `?${qs}` : ''}`;
};

// Privacy-respecting client install/device UUID (no IMEI, IMSI, or MAC)
export const getClientDeviceId = (): string => {
  try {
    if (typeof localStorage !== 'undefined') {
      let id = localStorage.getItem('bd_esports_device_id');
      if (!id || typeof id !== 'string' || id.length < 10) {
        id = `dev_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
        localStorage.setItem('bd_esports_device_id', id);
        setPersistentCookie('bde_device_id', id, 365);
      }
      return id;
    }
  } catch {}
  return 'web_client_default';
};

export const getIsLoggedIn = (): boolean => {
  try {
    const token = getUserToken();
    if (!token || !token.startsWith('usr_')) return false;
    return true;
  } catch {}
  return false;
};

export interface AuthResponse {
  success: boolean;
  token?: string;
  user?: {
    id: string;
    username: string;
    email?: string;
    phone?: string;
    balance?: number;
    diamondBalance?: number;
    createdAt?: number;
    freeFireUid?: string;
    freeFireIgn?: string;
    avatar?: string;
    hasAppPassword?: boolean;
  };
  error?: string;
  message?: string;
  requiresAccountLink?: boolean;
  requiresSetPassword?: boolean;
  isBanned?: boolean;
  isDeviceBanned?: boolean;
  reason?: string;
  email?: string;
}

export async function registerUserApi(payload: { username: string; password: string; email?: string; phone?: string; referralCode?: string }): Promise<AuthResponse> {
  const endpoints = getSyncEndpoints();
  const deviceId = getClientDeviceId();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/register` : '/api/auth/register';
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-id': deviceId,
        },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success && data.token) {
        setUserToken(data.token);
        return data;
      }
      return data;
    } catch (e) {
      console.warn(`Register failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'Network error or server unreachable' };
}

export async function loginUserApi(payload: { identifier: string; password: string }): Promise<AuthResponse> {
  const endpoints = getSyncEndpoints();
  const deviceId = getClientDeviceId();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/login` : '/api/auth/login';
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-id': deviceId,
        },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success && data.token) {
        setUserToken(data.token);
        localStorage.setItem('ff_is_logged_in', 'true');
        return data;
      }
      return data;
    } catch (e) {
      console.warn(`Login failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'Network error or server unreachable' };
}

export async function loginWithGoogleApi(payload: { 
  googleId?: string; 
  email?: string; 
  name?: string; 
  avatar?: string;
  idToken: string;
  existingPassword?: string;
}): Promise<AuthResponse> {
  const endpoints = getSyncEndpoints();
  const deviceId = getClientDeviceId();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/google` : '/api/auth/google';
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-id': deviceId,
        },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success && data.token) {
        setUserToken(data.token);
        localStorage.setItem('ff_is_logged_in', 'true');
        return data;
      }
      return data;
    } catch (e) {
      console.warn(`Google login failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'Network error or server unreachable' };
}

export async function initGoogleHandoffApi(): Promise<{
  success: boolean;
  ticketId?: string;
  handoffPath?: string;
  error?: string;
}> {
  const endpoints = getSyncEndpoints();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/google/handoff/init` : '/api/auth/google/handoff/init';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      return data;
    } catch (e) {
      console.warn(`Init Google handoff failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'সার্ভার সংযোগে ত্রুটি।' };
}

export async function pollGoogleHandoffApi(ticket: string): Promise<{
  success: boolean;
  status?: 'pending' | 'completed' | 'expired' | 'error';
  authCode?: string;
  requiresAccountLink?: boolean;
  email?: string;
  error?: string;
}> {
  const endpoints = getSyncEndpoints();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/google/handoff/poll?ticket=${encodeURIComponent(ticket)}` : `/api/auth/google/handoff/poll?ticket=${encodeURIComponent(ticket)}`;
      const res = await fetch(url);
      const data = await res.json();
      return data;
    } catch (e) {
      console.warn(`Poll Google handoff failed on ${base}:`, e);
    }
  }
  return { success: false, status: 'error', error: 'নেটওয়ার্ক সংযোগ ত্রুটি।' };
}

export async function completeGoogleHandoffApi(payload: {
  ticket: string;
  idToken: string;
  existingPassword?: string;
}): Promise<{ success: boolean; requiresAccountLink?: boolean; email?: string; error?: string; message?: string }> {
  const endpoints = getSyncEndpoints();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/google/handoff/complete` : '/api/auth/google/handoff/complete';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      return data;
    } catch (e) {
      console.warn(`Complete Google handoff failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'সার্ভার সংযোগে ত্রুটি।' };
}

export async function linkPasswordGoogleHandoffApi(payload: {
  ticket: string;
  password: string;
}): Promise<{ success: boolean; authCode?: string; error?: string; message?: string }> {
  const endpoints = getSyncEndpoints();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/google/handoff/link-password` : '/api/auth/google/handoff/link-password';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      return data;
    } catch (e) {
      console.warn(`Link password Google handoff failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'সার্ভার সংযোগে ত্রুটি।' };
}

export async function exchangeGoogleHandoffApi(payload: {
  ticket: string;
  authCode: string;
}): Promise<AuthResponse> {
  const endpoints = getSyncEndpoints();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/google/handoff/exchange` : '/api/auth/google/handoff/exchange';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success && data.token) {
        setUserToken(data.token);
        localStorage.setItem('ff_is_logged_in', 'true');
        return data;
      }
      return data;
    } catch (e) {
      console.warn(`Exchange Google handoff failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'সার্ভার সংযোগে ত্রুটি।' };
}

export async function fetchCurrentUserApi(): Promise<AuthResponse> {
  const token = getUserToken();
  const endpoints = getSyncEndpoints();
  const deviceId = getClientDeviceId();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/me` : '/api/auth/me';
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'x-device-id': deviceId,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          if (data.token) {
            setUserToken(data.token);
          } else if (token) {
            setUserToken(token);
          }
        }
        return data;
      } else if (res.status === 403) {
        const data = await res.json().catch(() => ({}));
        clearUserToken();
        return {
          success: false,
          isBanned: Boolean(data.isBanned),
          isDeviceBanned: Boolean(data.isDeviceBanned),
          error: data.error || 'অ্যাকাউন্টটি ব্যান করা হয়েছে।',
          reason: data.reason,
        };
      } else if (res.status === 401) {
        clearUserToken();
        return { success: false, error: 'Session expired' };
      }
    } catch (e) {
      console.warn(`Fetch current user failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'Network error or server unreachable' };
}

export async function refreshUserSessionApi(): Promise<AuthResponse> {
  const token = getUserToken();
  const endpoints = getSyncEndpoints();
  const deviceId = getClientDeviceId();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/refresh` : '/api/auth/refresh';
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-id': deviceId,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.token) {
          setUserToken(data.token);
        }
        return data;
      }
    } catch (e) {
      console.warn(`Refresh session failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'Network error or server unreachable' };
}

export async function logoutUserApi(options?: {
  token?: string | null;
  clearLocalStorage?: boolean;
}): Promise<void> {
  const hasExplicitToken = Boolean(options && Object.prototype.hasOwnProperty.call(options, 'token'));
  const token = hasExplicitToken ? (options?.token || null) : getUserToken();
  const endpoints = getSyncEndpoints();
  if (token) {
    for (const base of endpoints) {
      try {
        const url = base ? `${base}/api/auth/logout` : '/api/auth/logout';
        await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'include',
        });
      } catch {}
    }
  }
  if (options?.clearLocalStorage !== false) {
    if (!hasExplicitToken || (token && getUserToken() === token)) {
      clearUserToken();
    }
  }
}

export async function setPasswordApi(payload: { newPassword: string; currentPassword?: string }): Promise<AuthResponse> {
  const token = getUserToken();
  const endpoints = getSyncEndpoints();
  const deviceId = getClientDeviceId();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/set-password` : '/api/auth/set-password';
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-id': deviceId,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      return data;
    } catch (e) {
      console.warn(`Set password failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'Network error or server unreachable' };
}

export async function forgotPasswordApi(identifier: string): Promise<AuthResponse> {
  const endpoints = getSyncEndpoints();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/forgot-password` : '/api/auth/forgot-password';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier }),
      });
      return await res.json();
    } catch (e) {
      console.warn(`Forgot password failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'Network error' };
}

export async function resetPasswordApi(payload: { identifier: string; resetCode: string; newPassword: string }): Promise<AuthResponse> {
  const endpoints = getSyncEndpoints();
  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/auth/reset-password` : '/api/auth/reset-password';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return await res.json();
    } catch (e) {
      console.warn(`Reset password failed on ${base}:`, e);
    }
  }
  return { success: false, error: 'Network error' };
}

function getAdminTokenForBase(base: string): string | null {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      const rawMap = localStorage.getItem('bd_esports_admin_tokens_map');
      if (rawMap) {
        const parsed = JSON.parse(rawMap);
        const key = base || 'local';
        const mappedToken = parsed ? normalizeValidAdminToken(parsed[key]) : null;
        if (mappedToken) {
          return mappedToken;
        }
      }
    }
  } catch {}
  return getAdminToken();
}

function notifyAdminSessionExpired(): void {
  clearAdminToken();
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.removeItem('bd_esports_admin_tokens_map');
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bd_admin_session_expired'));
    }
  } catch {}
}

// Parallel multi-server write helpers (broadcasts to both Dev and Preview instances)
async function multiPost(path: string, body: any, customEndpoints?: string[]): Promise<boolean> {
  const endpoints = customEndpoints || getSyncEndpoints();
  const primaryBase = getBaseApiUrl();
  const hadAdminToken = !!getAdminToken();
  let anySuccess = false;
  let primaryUnauthorized = false;
  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const token = getAdminTokenForBase(base);
        if (!token) return;
        const url = base ? `${base}${path}` : path;
        const headers: any = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        });
        if (res.ok) {
          anySuccess = true;
        } else if (res.status === 401 && base === primaryBase && hadAdminToken) {
          primaryUnauthorized = true;
        }
      } catch {}
    })
  );
  if (!anySuccess && primaryUnauthorized) {
    notifyAdminSessionExpired();
  }
  return anySuccess;
}

async function multiPut(path: string, body: any): Promise<boolean> {
  const endpoints = getSyncEndpoints();
  const primaryBase = getBaseApiUrl();
  const hadAdminToken = !!getAdminToken();
  let anySuccess = false;
  let primaryUnauthorized = false;
  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const token = getAdminTokenForBase(base);
        if (!token) return;
        const url = base ? `${base}${path}` : path;
        const headers: any = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        const res = await fetch(url, {
          method: 'PUT',
          headers,
          body: JSON.stringify(body),
        });
        if (res.ok) {
          anySuccess = true;
        } else if (res.status === 401 && base === primaryBase && hadAdminToken) {
          primaryUnauthorized = true;
        }
      } catch {}
    })
  );
  if (!anySuccess && primaryUnauthorized) {
    notifyAdminSessionExpired();
  }
  return anySuccess;
}

async function multiDelete(path: string): Promise<boolean> {
  const endpoints = getSyncEndpoints();
  const primaryBase = getBaseApiUrl();
  const hadAdminToken = !!getAdminToken();
  let anySuccess = false;
  let primaryUnauthorized = false;
  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const token = getAdminTokenForBase(base);
        if (!token) return;
        const url = base ? `${base}${path}` : path;
        const headers: any = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        const res = await fetch(url, {
          method: 'DELETE',
          headers,
        });
        if (res.ok) {
          anySuccess = true;
        } else if (res.status === 401 && base === primaryBase && hadAdminToken) {
          primaryUnauthorized = true;
        }
      } catch {}
    })
  );
  if (!anySuccess && primaryUnauthorized) {
    notifyAdminSessionExpired();
  }
  return anySuccess;
}

export interface FullSyncData {
  settings: AppSettings;
  notice: AppNotice;
  matches: Match[];
  deletedMatchIds?: string[];
  transactions: Transaction[];
  notifications: AppNotification[];
  deletedNotificationIds?: string[];
  vouchers: any[];
  banners: BannerSlide[];
  cms?: CmsContent;
  user?: any;
}

export const isCategoryMatch = (matchCat: string, targetCat: string): boolean => {
  if (!matchCat || !targetCat) return false;
  if (matchCat === targetCat) return true;
  // Handle br_duo alias for br_match
  if ((matchCat === 'br_duo' && targetCat === 'br_match') || (matchCat === 'br_match' && targetCat === 'br_duo')) return true;
  const normMatch = matchCat.trim().toLowerCase().replace(/\s+/g, '_');
  const normTarget = targetCat.trim().toLowerCase().replace(/\s+/g, '_');
  if (normMatch === normTarget) return true;
  return false;
};

export async function fetchSyncAllData(): Promise<FullSyncData | null> {
  const endpoints = getSyncEndpoints();
  let primarySettings: AppSettings | null = null;
  let primaryNotice: AppNotice | null = null;
  let primaryCms: CmsContent | undefined = undefined;
  let primaryUser: FullSyncData['user'] = undefined;
  const matchMap = new Map<string, Match>();
  const deletedIds = new Set<string>();
  const deletedNotifIds = new Set<string>();
  const txMap = new Map<string, Transaction>();
  const notifMap = new Map<string, AppNotification>();
  const bannerMap = new Map<string, BannerSlide>();
  let mergedVouchers: any[] = [];
  let fetchedAny = false;

  // Load existing local deleted notification IDs
  try {
    const rawDelNotifs = localStorage.getItem('bd_esports_deleted_notif_ids');
    if (rawDelNotifs) {
      const parsed = JSON.parse(rawDelNotifs);
      if (Array.isArray(parsed)) {
        parsed.forEach((id: string) => deletedNotifIds.add(id));
      }
    }
  } catch {}

  const results = await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);
        const isAdminContext = isAdminAppContextClient();
        const userToken = getUserToken();
        const adminToken = isAdminContext ? (getAdminTokenForBase(base) || getAdminToken()) : null;
        const authToken = isAdminContext ? adminToken : userToken;
        const guestOrderTokensParam = formatGuestOrderTokensParam();
        const headers: Record<string, string> = { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' };
        if (authToken) {
          headers['Authorization'] = `Bearer ${authToken}`;
        }
        if (!isAdminContext && userToken) {
          headers['X-User-Token'] = userToken;
        }
        if (!isAdminContext && guestOrderTokensParam) {
          headers['X-Guest-Order-Tokens'] = guestOrderTokensParam;
        }
        const res = await fetch(`${base}/api/sync-all?t=${Date.now()}`, {
          signal: controller.signal,
          headers,
        });
        clearTimeout(timeoutId);
        if (res.ok) {
          const contentType = res.headers.get('content-type') || '';
          if (contentType.includes('application/json')) {
            return await res.json();
          }
        }
      } catch {}
      return null;
    })
  );

  results.forEach((r) => {
    if (r.status === 'fulfilled' && r.value) {
      const data = r.value;
      fetchedAny = true;

      if (Array.isArray(data.deletedMatchIds)) {
        data.deletedMatchIds.forEach((id: string) => deletedIds.add(id));
      }

      if (Array.isArray(data.deletedNotificationIds)) {
        data.deletedNotificationIds.forEach((id: string) => deletedNotifIds.add(id));
      }

      if (data.settings) {
        const s = data.settings;
        const cleanImgs = (m?: Record<string, string>) => {
          if (!m || typeof m !== 'object') return {};
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(m)) {
            if (v && typeof v === 'string' && v.trim() !== '') out[k] = v.trim();
          }
          return out;
        };
        const sTopup = cleanImgs(s.topupImages);
        const sTour = cleanImgs(s.tournamentImages);

        let localTopupSaved: Record<string, string> = {};
        let localTourSaved: Record<string, string> = {};
        try {
          const rawTop = localStorage.getItem('permanent_topup_images') || localStorage.getItem('bd_esports_topup_images');
          if (rawTop) localTopupSaved = cleanImgs(JSON.parse(rawTop));
        } catch {}
        try {
          const rawTour = localStorage.getItem('permanent_tournament_images') || localStorage.getItem('bd_esports_tournament_images');
          if (rawTour) localTourSaved = cleanImgs(JSON.parse(rawTour));
        } catch {}

        const savedAdminApk = localStorage.getItem('permanent_owner_admin_apk_url') || localStorage.getItem('admin_panel_apk_url') || '';
        const savedUserApk = localStorage.getItem('permanent_owner_apk_url') || localStorage.getItem('admin_apk_download_url') || '';
        const cleanAdminApk = getCleanApkDownloadUrl((s.adminApkDownloadUrl && s.adminApkDownloadUrl.trim() !== '') ? s.adminApkDownloadUrl.trim() : (savedAdminApk || DEFAULT_SETTINGS.adminApkDownloadUrl || ''));
        const cleanUserApk = getCleanApkDownloadUrl((s.apkDownloadUrl && s.apkDownloadUrl.trim() !== '') ? s.apkDownloadUrl.trim() : (savedUserApk || DEFAULT_SETTINGS.apkDownloadUrl || ''));
        const pickNum = (val?: string | null) => {
          const t = String(val || '').trim();
          return t && !DUMMY_PLACEHOLDERS.includes(t) ? t : '';
        };
        const serverTourBkash = pickNum(s.tournamentBkashNumber) || pickNum(s.bkashNumber);
        const serverTourNagad = pickNum(s.tournamentNagadNumber) || pickNum(s.nagadNumber);
        const serverTourRocket = pickNum(s.tournamentRocketNumber) || pickNum(s.rocketNumber);
        const serverTourUpay = pickNum(s.tournamentUpayNumber) || pickNum(s.upayNumber);
        const rawBkash =
          serverTourBkash ||
          pickNum(localStorage.getItem('tournament_bkash_number')) ||
          pickNum(localStorage.getItem('permanent_owner_bkash')) ||
          pickNum(localStorage.getItem('admin_bkash_number')) ||
          DEFAULT_SETTINGS.bkashNumber;
        const rawNagad =
          serverTourNagad ||
          pickNum(localStorage.getItem('tournament_nagad_number')) ||
          pickNum(localStorage.getItem('permanent_owner_nagad')) ||
          pickNum(localStorage.getItem('admin_nagad_number')) ||
          DEFAULT_SETTINGS.nagadNumber;
        const rawRocket =
          serverTourRocket ||
          pickNum(localStorage.getItem('tournament_rocket_number')) ||
          pickNum(localStorage.getItem('permanent_owner_rocket')) ||
          pickNum(localStorage.getItem('admin_rocket_number')) ||
          DEFAULT_SETTINGS.rocketNumber;
        const rawUpay =
          serverTourUpay ||
          pickNum(localStorage.getItem('tournament_upay_number')) ||
          pickNum(localStorage.getItem('permanent_owner_upay')) ||
          pickNum(localStorage.getItem('admin_upay_number')) ||
          DEFAULT_SETTINGS.upayNumber ||
          '01612456053';

        const merged: AppSettings = sanitizeSettingsForStorage({
          bkashNumber: rawBkash,
          nagadNumber: rawNagad,
          rocketNumber: rawRocket,
          upayNumber: rawUpay,
          tournamentBkashNumber: rawBkash,
          tournamentNagadNumber: rawNagad,
          tournamentRocketNumber: rawRocket,
          tournamentUpayNumber: rawUpay,
          topupBkashNumber: pickNum(s.topupBkashNumber) || pickNum(localStorage.getItem('topup_bkash_number')) || DEFAULT_SETTINGS.topupBkashNumber,
          topupNagadNumber: pickNum(s.topupNagadNumber) || pickNum(localStorage.getItem('topup_nagad_number')) || DEFAULT_SETTINGS.topupNagadNumber,
          topupRocketNumber: pickNum(s.topupRocketNumber) || pickNum(localStorage.getItem('topup_rocket_number')) || DEFAULT_SETTINGS.topupRocketNumber,
          topupUpayNumber: pickNum(s.topupUpayNumber) || pickNum(localStorage.getItem('topup_upay_number')) || DEFAULT_SETTINGS.topupUpayNumber,
          tournamentTelegramLink: s.tournamentTelegramLink || s.telegramLink || DEFAULT_SETTINGS.tournamentTelegramLink,
          tournamentMessengerLink: s.tournamentMessengerLink || DEFAULT_SETTINGS.tournamentMessengerLink,
          tournamentWhatsappLink: s.tournamentWhatsappLink !== undefined ? s.tournamentWhatsappLink : DEFAULT_SETTINGS.tournamentWhatsappLink,
          topupWhatsappLink: s.topupWhatsappLink || DEFAULT_SETTINGS.topupWhatsappLink,
          topupMessengerLink: s.topupMessengerLink || DEFAULT_SETTINGS.topupMessengerLink,
          topupTelegramLink: s.topupTelegramLink || DEFAULT_SETTINGS.topupTelegramLink,
          telegramLink: (s.telegramLink && s.telegramLink.trim() !== '') ? s.telegramLink.trim() : DEFAULT_SETTINGS.telegramLink,
          messengerLink: s.messengerLink !== undefined ? s.messengerLink : (localStorage.getItem('permanent_owner_messenger') || localStorage.getItem('admin_messenger_link') || undefined),
          apkDownloadUrl: cleanUserApk,
          adminApkDownloadUrl: cleanAdminApk,
          noticeText: s.noticeText !== undefined ? s.noticeText : DEFAULT_SETTINGS.noticeText,
          depositMode: s.depositMode || primarySettings?.depositMode,
          matchPublishMode: s.matchPublishMode || primarySettings?.matchPublishMode,
          adminPin: '',
          moderatorPin: '',
          autoPushConfig: s.autoPushConfig || DEFAULT_SETTINGS.autoPushConfig,
          matchDurations: s.matchDurations || primarySettings?.matchDurations || DEFAULT_SETTINGS.matchDurations,
          tournamentImages: { ...localTourSaved, ...(primarySettings?.tournamentImages || {}), ...sTour },
          topupImages: { ...localTopupSaved, ...(primarySettings?.topupImages || {}), ...sTopup },
          ...(s.generalSettings ? { generalSettings: s.generalSettings } : {}),
          ...(s.seoSettings ? { seoSettings: s.seoSettings } : {}),
          ...(s.mailSettings ? { mailSettings: s.mailSettings } : {}),
          ...(s.emailAddress !== undefined ? { emailAddress: s.emailAddress } : {}),
          ...(s.socialSettings ? { socialSettings: s.socialSettings } : {}),
        });
        persistSettingsLocalCaches(merged);
        if (!primarySettings) {
          primarySettings = merged;
        } else {
          primarySettings = {
            ...primarySettings,
            ...merged,
            tournamentImages: { ...localTourSaved, ...(primarySettings.tournamentImages || {}), ...sTour },
            topupImages: { ...localTopupSaved, ...(primarySettings.topupImages || {}), ...sTopup },
          };
        }
      }

      if (data.notice && !primaryNotice) {
        primaryNotice = data.notice;
      }

      if (data.cms && typeof data.cms === 'object' && !primaryCms) {
        primaryCms = data.cms;
      }

      if (Array.isArray(data.matches)) {
        data.matches.forEach((m: Match) => {
          if (m && m.id) {
            const existing = matchMap.get(m.id);
            if (!existing || (m.joinedPlayers && m.joinedPlayers.length >= (existing.joinedPlayers?.length || 0))) {
              matchMap.set(m.id, m);
            }
          }
        });
      }

      if (Array.isArray(data.transactions)) {
        data.transactions.forEach((t: Transaction) => {
          if (t && t.id) txMap.set(t.id, t);
        });
      }

      if (Array.isArray(data.notifications)) {
        data.notifications.forEach((n: AppNotification) => {
          if (n && n.id && !deletedNotifIds.has(n.id)) {
            notifMap.set(n.id, sanitizeNotificationForClient(n));
          }
        });
      }

      if (Array.isArray(data.banners) && data.banners.length > 0) {
        data.banners.forEach((b: BannerSlide) => {
          if (b && b.id) bannerMap.set(b.id, b);
        });
      }

      if (Array.isArray(data.vouchers) && data.vouchers.length > 0) {
        mergedVouchers = data.vouchers;
      }

      if (data.user && typeof data.user === 'object' && data.user.id) {
        const incomingUser = data.user;
        if (!primaryUser) {
          primaryUser = { ...incomingUser };
        } else if (String(primaryUser.id) === String(incomingUser.id)) {
          primaryUser = {
            ...primaryUser,
            ...incomingUser,
            ...(typeof incomingUser.balance === 'number'
              ? { balance: incomingUser.balance }
              : typeof primaryUser.balance === 'number'
              ? { balance: primaryUser.balance }
              : {}),
            ...(typeof incomingUser.diamondBalance === 'number'
              ? { diamondBalance: incomingUser.diamondBalance }
              : typeof primaryUser.diamondBalance === 'number'
              ? { diamondBalance: primaryUser.diamondBalance }
              : {}),
          };
        }
      }
    }
  });

  if (fetchedAny) {
    // Delete any matches marked as deleted
    deletedIds.forEach((delId) => {
      matchMap.delete(delId);
    });

    // Heal legacy permanent clear flag and apply refresh-clear / per-ID deletedNotifIds so cleared notifications stay gone while new Admin broadcasts always arrive
    try {
      localStorage.removeItem('bd_esports_notif_cleared_flag');
      // Re-read deletedNotifIds after network calls in case user refreshed while fetch was in flight
      const latestRawDeletedNotifs = localStorage.getItem('bd_esports_deleted_notif_ids');
      if (latestRawDeletedNotifs) {
        const parsedLatest = JSON.parse(latestRawDeletedNotifs);
        if (Array.isArray(parsedLatest)) {
          parsedLatest.forEach((id: string) => deletedNotifIds.add(String(id)));
        }
      }
    } catch {}

    const extractNotifTime = (n: AppNotification): number => {
      const idMatch = String(n.id || '').match(/(\d{10,15})/);
      if (idMatch) return Number(idMatch[1]);
      const parsed = Date.parse(n.timestamp || '');
      return Number.isNaN(parsed) ? 0 : parsed;
    };

    let clearedAt = 0;
    let pendingRefreshClear = false;
    try {
      clearedAt = Number(localStorage.getItem('bd_esports_notif_cleared_at') || '0') || 0;
      pendingRefreshClear = localStorage.getItem('bd_esports_pending_refresh_clear') === '1';
      if (pendingRefreshClear) {
        localStorage.removeItem('bd_esports_pending_refresh_clear');
      }
    } catch {}

    notifMap.forEach((n, id) => {
      const strId = String(id);
      const nTime = extractNotifTime(n);
      if (
        pendingRefreshClear ||
        deletedNotifIds.has(strId) ||
        (clearedAt > 0 && nTime > 0 && nTime <= clearedAt)
      ) {
        deletedNotifIds.add(strId);
        notifMap.delete(id);
      }
    });

    deletedNotifIds.forEach((delId) => {
      notifMap.delete(delId);
    });

    // Save updated deletedNotificationIds to local storage
    try {
      localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(deletedNotifIds)));
    } catch {}

    let readNotifIds = new Set<string>();
    try {
      const rawReadNotifs = localStorage.getItem('bd_esports_read_notif_ids');
      if (rawReadNotifs) {
        const parsedRead = JSON.parse(rawReadNotifs);
        if (Array.isArray(parsedRead)) {
          parsedRead.forEach((id: string) => readNotifIds.add(id));
        }
      }
    } catch {}

    const finalMatches = Array.from(matchMap.values());
    const finalNotifications = Array.from(notifMap.values())
      .map((n) => {
        const clean = sanitizeNotificationForClient(n);
        return readNotifIds.has(clean.id) ? { ...clean, read: true } : clean;
      })
      .sort((a, b) => extractNotifTime(b) - extractNotifTime(a));
    const finalSettings = sanitizeSettingsForStorage(primarySettings || DEFAULT_SETTINGS);
    const finalNotice = primaryNotice || { enabled: true, title: 'WELCOME TO BD ESPORTS MS 💖', content: [] };

    purgeLegacyPinStorage();
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(finalSettings)); } catch {}
    try { localStorage.setItem(MATCHES_KEY, JSON.stringify(finalMatches)); } catch {}
    try { localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(finalNotifications)); } catch {}
    try { localStorage.setItem('bd_esports_notifications', JSON.stringify(finalNotifications)); } catch {}
    if (bannerMap.size > 0) {
      try { localStorage.setItem(BANNERS_KEY, JSON.stringify(Array.from(bannerMap.values()))); } catch {}
    }
    if (isAdminAppContextClient() && getAdminToken() && mergedVouchers.length > 0) {
      try { localStorage.setItem('admin_voucher_vault', JSON.stringify(mergedVouchers)); } catch {}
    }

    return {
      settings: finalSettings,
      notice: finalNotice,
      matches: finalMatches,
      deletedMatchIds: Array.from(deletedIds),
      transactions: Array.from(txMap.values()),
      notifications: finalNotifications,
      deletedNotificationIds: Array.from(deletedNotifIds),
      vouchers: mergedVouchers,
      banners: Array.from(bannerMap.values()),
      cms: primaryCms,
      ...(primaryUser ? { user: primaryUser } : {}),
    };
  }

  // Local storage fallback if offline
  const savedMatches = localStorage.getItem(MATCHES_KEY);
  const savedSettings = localStorage.getItem(SETTINGS_KEY);
  const savedTx = localStorage.getItem(TRANSACTIONS_KEY);
  const savedNotifs = localStorage.getItem(NOTIFICATIONS_KEY);
  const savedNotice = localStorage.getItem(NOTICE_KEY);
  const savedBanners = localStorage.getItem(BANNERS_KEY);
  const savedVouchers = localStorage.getItem('admin_voucher_vault');

  if (savedMatches || savedSettings || savedTx || savedNotifs) {
    try {
      const parsedMatches = savedMatches ? JSON.parse(savedMatches) : [];
      const cleanMatches = Array.isArray(parsedMatches) ? parsedMatches.filter((m: any) => m && m.id) : [];
      const parsedTx = savedTx ? JSON.parse(savedTx) : [];
      const parsedNotifs = savedNotifs ? JSON.parse(savedNotifs) : [];
      const parsedBanners = savedBanners ? JSON.parse(savedBanners) : [];
      const parsedVouchers = savedVouchers ? JSON.parse(savedVouchers) : [];
      let parsedNotice = { enabled: true, title: 'WELCOME TO BD ESPORTS MS 💖', content: [] };
      if (savedNotice) {
        try { parsedNotice = JSON.parse(savedNotice); } catch {}
      }

      return {
        settings: savedSettings ? sanitizeSettingsForStorage(JSON.parse(savedSettings)) : DEFAULT_SETTINGS,
        notice: parsedNotice,
        matches: cleanMatches,
        transactions: Array.isArray(parsedTx) ? parsedTx : [],
        notifications: Array.isArray(parsedNotifs) ? parsedNotifs : [],
        vouchers: Array.isArray(parsedVouchers) ? parsedVouchers : [],
        banners: Array.isArray(parsedBanners) ? parsedBanners : [],
      };
    } catch {}
  }

  return null;
}

export async function fetchRemoteSettings(): Promise<{ settings: AppSettings; notice: AppNotice } | null> {
  const endpoints = getSyncEndpoints();
  let bestSettings: AppSettings | null = null;
  let bestNotice: AppNotice | null = null;

  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const headers: Record<string, string> = { 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' };
        const res = await fetch(`${base}/api/settings?t=${Date.now()}`, {
          headers,
        });
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = await res.json();
          if (data.settings) {
            const s = data.settings;
            const savedAdminApk = localStorage.getItem('permanent_owner_admin_apk_url') || localStorage.getItem('admin_panel_apk_url') || '';
            const savedUserApk = localStorage.getItem('permanent_owner_apk_url') || localStorage.getItem('admin_apk_download_url') || '';
            const cleanAdminApk = getCleanApkDownloadUrl((s.adminApkDownloadUrl && s.adminApkDownloadUrl.trim() !== '') ? s.adminApkDownloadUrl.trim() : (savedAdminApk || DEFAULT_SETTINGS.adminApkDownloadUrl || ''));
            const cleanUserApk = getCleanApkDownloadUrl((s.apkDownloadUrl && s.apkDownloadUrl.trim() !== '') ? s.apkDownloadUrl.trim() : (savedUserApk || DEFAULT_SETTINGS.apkDownloadUrl || ''));
            const pickNum = (val?: string | null) => {
              const t = String(val || '').trim();
              return t && !DUMMY_PLACEHOLDERS.includes(t) ? t : '';
            };
            const rawBkash =
              pickNum(s.tournamentBkashNumber) ||
              pickNum(s.bkashNumber) ||
              pickNum(localStorage.getItem('tournament_bkash_number')) ||
              pickNum(localStorage.getItem('permanent_owner_bkash')) ||
              pickNum(localStorage.getItem('admin_bkash_number')) ||
              DEFAULT_SETTINGS.bkashNumber;
            const rawNagad =
              pickNum(s.tournamentNagadNumber) ||
              pickNum(s.nagadNumber) ||
              pickNum(localStorage.getItem('tournament_nagad_number')) ||
              pickNum(localStorage.getItem('permanent_owner_nagad')) ||
              pickNum(localStorage.getItem('admin_nagad_number')) ||
              DEFAULT_SETTINGS.nagadNumber;
            const rawRocket =
              pickNum(s.tournamentRocketNumber) ||
              pickNum(s.rocketNumber) ||
              pickNum(localStorage.getItem('tournament_rocket_number')) ||
              pickNum(localStorage.getItem('permanent_owner_rocket')) ||
              pickNum(localStorage.getItem('admin_rocket_number')) ||
              DEFAULT_SETTINGS.rocketNumber;
            const rawUpay =
              pickNum(s.tournamentUpayNumber) ||
              pickNum(s.upayNumber) ||
              pickNum(localStorage.getItem('tournament_upay_number')) ||
              pickNum(localStorage.getItem('permanent_owner_upay')) ||
              pickNum(localStorage.getItem('admin_upay_number')) ||
              DEFAULT_SETTINGS.upayNumber ||
              '01612456053';
            const mergedSettings: AppSettings = sanitizeSettingsForStorage({
              bkashNumber: rawBkash,
              nagadNumber: rawNagad,
              rocketNumber: rawRocket,
              upayNumber: rawUpay,
              tournamentBkashNumber: rawBkash,
              tournamentNagadNumber: rawNagad,
              tournamentRocketNumber: rawRocket,
              tournamentUpayNumber: rawUpay,
              topupBkashNumber: pickNum(s.topupBkashNumber) || pickNum(localStorage.getItem('topup_bkash_number')) || DEFAULT_SETTINGS.topupBkashNumber,
              topupNagadNumber: pickNum(s.topupNagadNumber) || pickNum(localStorage.getItem('topup_nagad_number')) || DEFAULT_SETTINGS.topupNagadNumber,
              topupRocketNumber: pickNum(s.topupRocketNumber) || pickNum(localStorage.getItem('topup_rocket_number')) || DEFAULT_SETTINGS.topupRocketNumber,
              topupUpayNumber: pickNum(s.topupUpayNumber) || pickNum(localStorage.getItem('topup_upay_number')) || DEFAULT_SETTINGS.topupUpayNumber,
              tournamentTelegramLink: s.tournamentTelegramLink || s.telegramLink || DEFAULT_SETTINGS.tournamentTelegramLink,
              tournamentMessengerLink: s.tournamentMessengerLink || DEFAULT_SETTINGS.tournamentMessengerLink,
              tournamentWhatsappLink: s.tournamentWhatsappLink !== undefined ? s.tournamentWhatsappLink : DEFAULT_SETTINGS.tournamentWhatsappLink,
              topupWhatsappLink: s.topupWhatsappLink || DEFAULT_SETTINGS.topupWhatsappLink,
              topupMessengerLink: s.topupMessengerLink || DEFAULT_SETTINGS.topupMessengerLink,
              topupTelegramLink: s.topupTelegramLink || DEFAULT_SETTINGS.topupTelegramLink,
              telegramLink: (s.telegramLink && s.telegramLink.trim() !== '') ? s.telegramLink.trim() : DEFAULT_SETTINGS.telegramLink,
              messengerLink: s.messengerLink !== undefined ? s.messengerLink : (localStorage.getItem('permanent_owner_messenger') || localStorage.getItem('admin_messenger_link') || undefined),
              apkDownloadUrl: cleanUserApk,
              adminApkDownloadUrl: cleanAdminApk,
              noticeText: s.noticeText !== undefined ? s.noticeText : DEFAULT_SETTINGS.noticeText,
              depositMode: s.depositMode || bestSettings?.depositMode,
              matchPublishMode: s.matchPublishMode || bestSettings?.matchPublishMode,
              adminPin: '',
              moderatorPin: '',
              autoPushConfig: s.autoPushConfig || DEFAULT_SETTINGS.autoPushConfig,
              matchDurations: s.matchDurations || bestSettings?.matchDurations || DEFAULT_SETTINGS.matchDurations,
              tournamentImages: s.tournamentImages || bestSettings?.tournamentImages || {},
              topupImages: s.topupImages || bestSettings?.topupImages || {},
            });

            // Prefer settings with customized/edited values
            if (!bestSettings || (mergedSettings.bkashNumber !== DEFAULT_SETTINGS.bkashNumber && bestSettings.bkashNumber === DEFAULT_SETTINGS.bkashNumber)) {
              bestSettings = mergedSettings;
            }
          }
          if (data.notice) {
            bestNotice = data.notice;
          }
        }
      } catch (err) {
        // fail silently for single endpoint
      }
    })
  );

  if (bestSettings) {
    purgeLegacyPinStorage();
    // Cache into local storage as offline backup (never store plaintext PINs)
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(sanitizeSettingsForStorage(bestSettings)));
    persistSettingsLocalCaches(bestSettings);
  }

  if (bestNotice) {
    localStorage.setItem(NOTICE_KEY, JSON.stringify(bestNotice));
    localStorage.setItem('ff_app_entry_notice', JSON.stringify(bestNotice));
  }

  if (bestSettings || bestNotice) {
    return {
      settings: sanitizeSettingsForStorage(bestSettings || DEFAULT_SETTINGS),
      notice: bestNotice || { enabled: true, title: 'WELCOME TO BD ESPORTS MS 💖', content: [] },
    };
  }

  // Fallback to local storage if all fetch requests failed
  const savedSettings = localStorage.getItem(SETTINGS_KEY);
  const savedNotice = localStorage.getItem(NOTICE_KEY);
  if (savedSettings) {
    try {
      return {
        settings: sanitizeSettingsForStorage(JSON.parse(savedSettings)),
        notice: savedNotice ? JSON.parse(savedNotice) : { enabled: true, title: 'WELCOME TO BD ESPORTS MS 💖', content: [] },
      };
    } catch {}
  }

  return null;
}

export async function saveRemoteSettings(
  settings: Partial<AppSettings>,
  notice?: AppNotice
): Promise<boolean> {
  purgeLegacyPinStorage();
  const ok = await multiPost('/api/settings', { settings, notice });
  if (!ok) {
    return false;
  }

  // Only persist local settings backup caches AFTER server confirms persistence
  try {
    persistSettingsLocalCaches(settings);
    try {
      const existingRaw = localStorage.getItem(SETTINGS_KEY);
      const existing = existingRaw ? JSON.parse(existingRaw) : DEFAULT_SETTINGS;
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify(sanitizeSettingsForStorage({ ...existing, ...settings }))
      );
    } catch {}
    if (notice) {
      localStorage.setItem(NOTICE_KEY, JSON.stringify(notice));
    }
    if (settings.topupImages) {
      try {
        localStorage.removeItem('bd_esports_topup_images');
        localStorage.setItem('permanent_topup_images', JSON.stringify(settings.topupImages));
      } catch {}
    }
    if (settings.tournamentImages) {
      try {
        localStorage.removeItem('bd_esports_tournament_images');
        localStorage.setItem('permanent_tournament_images', JSON.stringify(settings.tournamentImages));
      } catch {}
    }
  } catch {}

  return true;
}

export async function fetchRemoteMatches(): Promise<Match[] | null> {
  const endpoints = getSyncEndpoints();
  const allMatchesMap = new Map<string, Match>();

  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const res = await fetch(`${base}/api/matches?t=${Date.now()}`, {
          headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' },
        });
        if (res.ok) {
          const list = await res.json();
          if (Array.isArray(list)) {
            list.forEach((m: any) => {
              if (m && m.id) {
                const existing = allMatchesMap.get(m.id);
                // Keep the one with more players or status info, or simply merge
                if (!existing || (m.joinedPlayers && m.joinedPlayers.length > (existing.joinedPlayers?.length || 0))) {
                  allMatchesMap.set(m.id, m);
                }
              }
            });
          }
        }
      } catch (err) {
        // fail silently for single endpoint
      }
    })
  );

  if (allMatchesMap.size > 0) {
    const cleanList = Array.from(allMatchesMap.values());
    localStorage.setItem(MATCHES_KEY, JSON.stringify(cleanList));
    return cleanList;
  }

  // Fallback to localStorage cache if network is unavailable
  const saved = localStorage.getItem(MATCHES_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch {}
  }

  return null;
}

export async function saveMatchesRemote(matches: Match[]): Promise<boolean> {
  localStorage.setItem(MATCHES_KEY, JSON.stringify(matches));
  return await multiPost('/api/matches', { matches });
}

export const syncMatchesToServer = saveMatchesRemote;

export async function updateMatchRemote(match: Match): Promise<boolean> {
  // Update local storage first
  const saved = localStorage.getItem(MATCHES_KEY);
  if (saved) {
    try {
      const parsed: Match[] = JSON.parse(saved);
      const updated = parsed.map((m) => (m.id === match.id ? match : m));
      localStorage.setItem(MATCHES_KEY, JSON.stringify(updated));
    } catch {}
  }

  const putPromise = multiPut(`/api/matches/${match.id}`, match);
  const postPromise = multiPost('/api/matches', { match });
  const [putOk, postOk] = await Promise.all([putPromise, postPromise]);
  return putOk || postOk;
}

export async function deleteMatchRemote(matchId: string): Promise<boolean> {
  // Update local storage first
  let updated: Match[] = [];
  const saved = localStorage.getItem(MATCHES_KEY);
  if (saved) {
    try {
      const parsed: Match[] = JSON.parse(saved);
      updated = parsed.filter((m) => m.id !== matchId);
      localStorage.setItem(MATCHES_KEY, JSON.stringify(updated));
    } catch {}
  }

  const deleteOk = await multiDelete(`/api/matches/${matchId}`);
  await multiPost('/api/matches', { matches: updated });
  return deleteOk;
}

export interface JoinMatchResult {
  success: boolean;
  message?: string;
  error?: string;
  match?: Match;
  joinedPlayer?: any;
  notification?: AppNotification;
  balance?: number;
}

export async function joinMatchApi(
  matchId: string,
  slot: number,
  inGameName: string,
  inGameUid: string = '',
  entryMode: 'Solo' | 'Duo' = 'Solo',
  inGameName2: string = '',
  inGameUid2: string = ''
): Promise<JoinMatchResult> {
  const token = getUserToken();
  if (!token) {
    return { success: false, error: 'অননুমোদিত অ্যাক্সেস। অনুগ্রহ করে প্রথমে লগইন করুন।' };
  }

  const endpoints = getSyncEndpoints();
  let bestResult: JoinMatchResult | null = null;

  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/matches/${matchId}/join` : `/api/matches/${matchId}/join`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          slot,
          inGameName,
          inGameUid,
          entryMode,
          inGameName2,
          inGameUid2,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        // Sync local cache with updated match
        if (data.match) {
          try {
            const saved = localStorage.getItem(MATCHES_KEY);
            if (saved) {
              const list: Match[] = JSON.parse(saved);
              const idx = list.findIndex((m) => m.id === matchId);
              if (idx >= 0) {
                list[idx] = data.match;
              } else {
                list.unshift(data.match);
              }
              localStorage.setItem(MATCHES_KEY, JSON.stringify(list));
            }
          } catch {}
        }
        return data;
      }
      if (data && data.error) {
        bestResult = data;
      }
    } catch (e) {
      // Continue to next endpoint
    }
  }

  return bestResult || { success: false, error: 'সার্ভারের সাথে সংযোগ বিচ্ছিন্ন। অনুগ্রহ করে পুনরায় চেষ্টা করুন।' };
}

export async function leaveMatchApi(matchId: string): Promise<JoinMatchResult> {
  const token = getUserToken();
  if (!token) {
    return { success: false, error: 'অননুমোদিত অ্যাক্সেস। অনুগ্রহ করে প্রথমে লগইন করুন।' };
  }

  const endpoints = getSyncEndpoints();
  let bestResult: JoinMatchResult | null = null;

  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/matches/${matchId}/leave` : `/api/matches/${matchId}/leave`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
      });

      const data = await res.json();
      if (res.ok && data.success) {
        if (data.match) {
          try {
            const saved = localStorage.getItem(MATCHES_KEY);
            if (saved) {
              const list: Match[] = JSON.parse(saved);
              const idx = list.findIndex((m) => m.id === matchId);
              if (idx >= 0) {
                list[idx] = data.match;
              }
              localStorage.setItem(MATCHES_KEY, JSON.stringify(list));
            }
          } catch {}
        }
        return data;
      }
      if (data && data.error) {
        bestResult = data;
      }
    } catch (e) {
      // Continue to next endpoint
    }
  }

  return bestResult || { success: false, error: 'সার্ভারের সাথে সংযোগ বিচ্ছিন্ন। অনুগ্রহ করে পুনরায় চেষ্টা করুন।' };
}

export async function fetchRemoteTransactions(): Promise<Transaction[] | null> {
  if (!isAdminAppContextClient()) return null;
  const adminToken = getAdminToken();
  if (!adminToken) return null;

  const endpoints = getSyncEndpoints();
  const allTxMap = new Map<string, Transaction>();

  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const scopedAdminToken = getAdminTokenForBase(base) || adminToken;
        if (!scopedAdminToken) return;
        const res = await fetch(`${base}/api/transactions?t=${Date.now()}`, {
          headers: {
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Pragma': 'no-cache',
            Authorization: `Bearer ${scopedAdminToken}`,
          },
        });
        if (res.ok) {
          const list = await res.json();
          if (Array.isArray(list)) {
            list.forEach((t: Transaction) => {
              if (t && t.id) {
                const existing = allTxMap.get(t.id);
                if (!existing || (t.status !== 'pending' && existing.status === 'pending')) {
                  allTxMap.set(t.id, t);
                }
              }
            });
          }
        }
      } catch {}
    })
  );

  if (allTxMap.size > 0) {
    return Array.from(allTxMap.values()).sort((a, b) => {
      try {
        return new Date(b.date).getTime() - new Date(a.date).getTime();
      } catch {
        return 0;
      }
    });
  }

  return null;
}

export async function saveTransactionRemote(
  txn: Transaction,
  options?: { useAdminAuth?: boolean }
): Promise<{
  success: boolean;
  error?: string;
  balance?: number;
  diamondBalance?: number;
  autoApproved?: boolean;
  transaction?: Transaction;
  notification?: AppNotification;
}> {
  const userToken = getUserToken();
  const endpoints = getSyncEndpoints();
  let bestError = 'সার্ভার ত্রুটি, অনুগ্রহ করে পুনরায় চেষ্টা করুন।';

  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/transactions` : '/api/transactions';
      const token = options?.useAdminAuth
        ? (getAdminTokenForBase(base) || getAdminToken())
        : userToken;
      if (options?.useAdminAuth && !token) {
        bestError = '🔒 অ্যাডমিন সেশন আনলক করা নেই!';
        continue;
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ transaction: txn }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const savedTxn: Transaction = data.transaction || txn;
        // Update local storage cache deduplicated ONLY for active, matching, non-admin authenticated user sessions
        const currentUserToken = getUserToken();
        const savedTxnUserId = typeof savedTxn?.userId === 'string' ? savedTxn.userId.trim() : '';
        const hasExplicitOwner = Boolean(
          savedTxnUserId &&
            savedTxnUserId !== 'guest' &&
            savedTxnUserId !== 'admin' &&
            savedTxnUserId !== 'admin-system'
        );
        let matchesActiveCachedUser = false;
        try {
          const rawCachedUser = localStorage.getItem('ff_tournament_user');
          if (rawCachedUser) {
            const parsedCachedUser = JSON.parse(rawCachedUser);
            const cachedUid = typeof parsedCachedUser?.id === 'string' ? parsedCachedUser.id.trim() : '';
            matchesActiveCachedUser = Boolean(
              parsedCachedUser &&
                !parsedCachedUser.isGuest &&
                cachedUid &&
                cachedUid !== 'guest' &&
                cachedUid === savedTxnUserId
            );
          }
        } catch {
          matchesActiveCachedUser = false;
        }
        if (
          !options?.useAdminAuth &&
          !isAdminAppContextClient() &&
          userToken &&
          userToken.startsWith('usr_') &&
          currentUserToken === userToken &&
          hasExplicitOwner &&
          matchesActiveCachedUser
        ) {
          const saved = localStorage.getItem(TRANSACTIONS_KEY);
          if (saved) {
            try {
              const parsed: Transaction[] = JSON.parse(saved);
              const filtered = Array.isArray(parsed)
                ? parsed.filter(
                    (t) =>
                      Boolean(
                        t &&
                          t.id &&
                          t.id !== savedTxn.id &&
                          t.userId &&
                          String(t.userId).trim() === savedTxnUserId
                      )
                  )
                : [];
              localStorage.setItem(TRANSACTIONS_KEY, JSON.stringify([savedTxn, ...filtered]));
            } catch {}
          }
        }
        return {
          success: true,
          autoApproved: Boolean(data.autoApproved),
          transaction: savedTxn,
          balance: typeof data.balance === 'number' ? data.balance : undefined,
          diamondBalance: typeof data.diamondBalance === 'number' ? data.diamondBalance : undefined,
          notification: data.notification,
        };
      }
      if (res.status === 401 && options?.useAdminAuth && getAdminToken()) {
        notifyAdminSessionExpired();
      }
      if (data && data.error) {
        bestError = data.error;
      }
    } catch {
      // continue
    }
  }
  return { success: false, error: bestError };
}

export async function updateTransactionStatusRemote(
  txnId: string,
  status: 'approved' | 'rejected',
  deliveredCode?: string
): Promise<{ success: boolean; transaction?: Transaction; balance?: number; diamondBalance?: number; error?: string }> {
  const payload: Record<string, any> = { status };
  if (typeof deliveredCode === 'string' && deliveredCode.trim().length > 0) {
    payload.deliveredCode = deliveredCode.trim();
  }
  const endpoints = getSyncEndpoints();
  const primaryBase = getBaseApiUrl();
  const hadAdminToken = !!getAdminToken();
  let primaryUnauthorized = false;
  let bestSuccess: { success: boolean; transaction?: Transaction; balance?: number; diamondBalance?: number } | null = null;
  let bestError = 'সার্ভারে অনুমোদন ব্যর্থ হয়েছে! অ্যাডমিন পিন আনলক ও ইন্টারনেট চেক করুন।';

  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const token = getAdminTokenForBase(base);
        if (!token) {
          bestError = '🔒 এই কাজের জন্য Owner অ্যাডমিন পিন দিয়ে আনলক করুন!';
          return;
        }
        const url = base ? `${base}/api/transactions/${txnId}` : `/api/transactions/${txnId}`;
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        const res = await fetch(url, {
          method: 'PUT',
          headers,
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.success !== false) {
          if (!bestSuccess || base === primaryBase) {
            bestSuccess = {
              success: true,
              transaction: data?.transaction,
              balance: typeof data?.balance === 'number' ? data.balance : undefined,
              diamondBalance: typeof data?.diamondBalance === 'number' ? data.diamondBalance : undefined,
            };
          }
        } else {
          if (res.status === 401 && base === primaryBase && hadAdminToken) {
            primaryUnauthorized = true;
          }
          if (res.status === 401 || res.status === 403) {
            bestError = data?.error || '🔒 এই কাজের জন্য Owner অ্যাডমিন পিন দিয়ে আনলক করুন!';
          } else if (data?.error && typeof data.error === 'string') {
            bestError = data.error;
          }
        }
      } catch {}
    })
  );

  if (bestSuccess) {
    return bestSuccess;
  }
  if (primaryUnauthorized) {
    notifyAdminSessionExpired();
  }
  return { success: false, error: bestError };
}

export async function verifyAdminPinRemote(pin: string): Promise<{ success: boolean; token?: string; role?: 'owner' | 'moderator'; message?: string; isLockedOut?: boolean; remainingSeconds?: number }> {
  try {
    const base = getBaseApiUrl();
    const res = await fetch(`${base}/api/admin/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    const data = await res.json();
    if (data && data.success && data.token) {
      const tokenMap: Record<string, string> = { [base || 'local']: data.token };
      const extraEndpoints = getNotificationSyncEndpoints().filter((ep) => ep !== base);
      await Promise.allSettled(
        extraEndpoints.map(async (ep) => {
          try {
            const peerRes = await fetch(`${ep}/api/admin/verify-pin`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pin }),
            });
            if (peerRes.ok) {
              const peerData = await peerRes.json();
              if (peerData && peerData.success && peerData.token) {
                tokenMap[ep || 'local'] = peerData.token;
              }
            }
          } catch {}
        })
      );
      try {
        localStorage.setItem('bd_esports_admin_tokens_map', JSON.stringify(tokenMap));
      } catch {}
    }
    return data;
  } catch (err) {
    return { success: false, message: 'Server connection failed' };
  }
}

export async function logoutAdminRemote(): Promise<void> {
  const token = getAdminToken();
  if (token) {
    const base = getBaseApiUrl();
    // Unbind Admin notification tokens/subscriptions before revoking session token
    try {
      const adminFcmToken = localStorage.getItem('bd_esports_admin_fcm_token');
      if (adminFcmToken) {
        await fetch(`${base}/api/fcm/token?token=${encodeURIComponent(adminFcmToken)}`, {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ token: adminFcmToken }),
        }).catch(() => {});
        localStorage.removeItem('bd_esports_admin_fcm_token');
      }
      const adminPushEndpoint = localStorage.getItem('bd_esports_admin_push_endpoint');
      if (adminPushEndpoint) {
        await fetch(`${base}/api/push/unsubscribe`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ endpoint: adminPushEndpoint, appPackage: 'com.bdesportsms.admin' }),
        }).catch(() => {});
        localStorage.removeItem('bd_esports_admin_push_endpoint');
      }
    } catch {}

    try {
      await fetch(`${base}/api/admin/logout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
    } catch {}
  }
  clearAdminToken();
  try {
    localStorage.removeItem('bd_esports_admin_tokens_map');
    localStorage.removeItem('bd_esports_pending_admin_fcm_token');
  } catch {}
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('admin_auth_changed', { detail: { authenticated: false } }));
    } catch {}
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker) {
        navigator.serviceWorker.getRegistration('/admin').then((reg) => {
          reg?.active?.postMessage({ type: 'ADMIN_CLEAR_CACHE' });
        }).catch(() => {});
      }
      if ('caches' in window && window.caches) {
        window.caches.keys().then((names) =>
          Promise.all(names.filter((n) => n.startsWith('bd-admin-pwa-')).map((n) => window.caches.delete(n)))
        ).catch(() => {});
      }
    } catch {}
  }
}

export async function fetchRemoteNotifications(): Promise<AppNotification[] | null> {
  const endpoints = getNotificationSyncEndpoints();
  const allNotifMap = new Map<string, AppNotification>();
  const isAdminContext = isAdminAppContextClient();

  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const authToken = isAdminContext
          ? (getAdminTokenForBase(base) || getAdminToken())
          : getUserToken();
        const headers: Record<string, string> = {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
        };
        if (authToken) {
          headers['Authorization'] = `Bearer ${authToken}`;
        }
        const res = await fetch(`${base}/api/notifications?t=${Date.now()}`, {
          headers,
        });
        if (res.ok) {
          const list = await res.json();
          if (Array.isArray(list)) {
            list.forEach((n: AppNotification) => {
              if (n && n.id) {
                allNotifMap.set(n.id, sanitizeNotificationForClient(n));
              }
            });
          }
        }
      } catch {}
    })
  );

  if (allNotifMap.size > 0) {
    const deletedNotifIds = new Set<string>();
    let clearedAt = 0;
    let pendingRefreshClear = false;
    try {
      const rawDeleted = localStorage.getItem('bd_esports_deleted_notif_ids');
      if (rawDeleted) {
        const parsed = JSON.parse(rawDeleted);
        if (Array.isArray(parsed)) parsed.forEach((id: string) => deletedNotifIds.add(String(id)));
      }
      clearedAt = Number(localStorage.getItem('bd_esports_notif_cleared_at') || '0') || 0;
      pendingRefreshClear = localStorage.getItem('bd_esports_pending_refresh_clear') === '1';
      if (pendingRefreshClear) {
        localStorage.removeItem('bd_esports_pending_refresh_clear');
      }
    } catch {}

    const extractNotifTime = (n: AppNotification): number => {
      const idMatch = String(n.id || '').match(/(\d{10,15})/);
      if (idMatch) return Number(idMatch[1]);
      const parsed = Date.parse(n.timestamp || '');
      return Number.isNaN(parsed) ? 0 : parsed;
    };

    allNotifMap.forEach((n, id) => {
      const strId = String(id);
      const nTime = extractNotifTime(n);
      if (
        pendingRefreshClear ||
        deletedNotifIds.has(strId) ||
        (clearedAt > 0 && nTime > 0 && nTime <= clearedAt)
      ) {
        deletedNotifIds.add(strId);
        allNotifMap.delete(id);
      }
    });

    try {
      localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(deletedNotifIds)));
    } catch {}

    const sortedList = Array.from(allNotifMap.values()).sort((a, b) => extractNotifTime(b) - extractNotifTime(a));
    try {
      localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(sortedList));
      localStorage.setItem('bd_esports_notifications', JSON.stringify(sortedList));
    } catch {}
    return sortedList;
  }

  // Fallback to local cache
  const saved = localStorage.getItem(NOTIFICATIONS_KEY);
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch {}
  }
  return null;
}

export async function broadcastNotificationRemote(rawNotification: AppNotification): Promise<boolean> {
  const notification = sanitizeNotificationForClient(rawNotification);
  // Update local storage first
  try {
    localStorage.removeItem('bd_esports_notif_cleared_flag');
    const rawDelNotifs = localStorage.getItem('bd_esports_deleted_notif_ids');
    if (rawDelNotifs) {
      const set = new Set(JSON.parse(rawDelNotifs));
      set.delete(notification.id);
      localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(set)));
    }
  } catch {}
  const saved = localStorage.getItem(NOTIFICATIONS_KEY);
  if (saved) {
    try {
      const parsed: AppNotification[] = JSON.parse(saved);
      const filtered = parsed.filter((n) => n.id !== notification.id);
      localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify([notification, ...filtered]));
      localStorage.setItem('bd_esports_notifications', JSON.stringify([notification, ...filtered]));
    } catch {
      localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify([notification]));
      localStorage.setItem('bd_esports_notifications', JSON.stringify([notification]));
    }
  } else {
    localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify([notification]));
    localStorage.setItem('bd_esports_notifications', JSON.stringify([notification]));
  }

  return await multiPost('/api/notifications', { notification }, getNotificationSyncEndpoints());
}

export async function deleteNotificationRemote(id: string): Promise<boolean> {
  // Update local storage and record in deleted set
  try {
    const rawDelNotifs = localStorage.getItem('bd_esports_deleted_notif_ids');
    const set = new Set(rawDelNotifs ? JSON.parse(rawDelNotifs) : []);
    set.add(id);
    localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(set)));
  } catch {}

  const saved = localStorage.getItem(NOTIFICATIONS_KEY);
  if (saved) {
    try {
      const parsed: AppNotification[] = JSON.parse(saved);
      const filtered = parsed.filter((n) => n.id !== id);
      localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(filtered));
      localStorage.setItem('bd_esports_notifications', JSON.stringify(filtered));
    } catch {}
  }
  return await multiDelete(`/api/notifications/${id}`);
}

export async function clearAllNotificationsRemote(): Promise<boolean> {
  // Clear local storage and mark all current notifications as deleted (without blocking future Admin notifications)
  try {
    localStorage.removeItem('bd_esports_notif_cleared_flag');
    const saved = localStorage.getItem(NOTIFICATIONS_KEY);
    const existing: AppNotification[] = saved ? JSON.parse(saved) : [];
    const rawDelNotifs = localStorage.getItem('bd_esports_deleted_notif_ids');
    const set = new Set(rawDelNotifs ? JSON.parse(rawDelNotifs) : []);
    existing.forEach((n) => {
      if (n && n.id) set.add(n.id);
    });
    localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(set)));
    localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify([]));
    localStorage.setItem('bd_esports_notifications', JSON.stringify([]));
  } catch {}

  if (!getAdminToken()) {
    return true;
  }
  const postSuccess = await multiPost('/api/notifications/clear', {});
  const delSuccess = await multiDelete('/api/notifications');
  return postSuccess || delSuccess;
}

export async function registerFcmTokenRemote(
  token: string,
  platform = 'android-webintoapp',
  appPackage: 'com.bdesportsms.bdesportsms' | 'com.bdesportsms.admin' = 'com.bdesportsms.bdesportsms',
  audience: 'user' | 'admin' = 'user',
  options?: { authToken?: string | null; shouldAbort?: () => boolean }
): Promise<boolean> {
  if (!token || typeof token !== 'string') return false;
  if (options?.shouldAbort?.()) return false;
  const isAdminAudience = audience === 'admin' || appPackage === 'com.bdesportsms.admin';
  const adminToken = isAdminAudience ? getAdminToken() : null;
  if (isAdminAudience && !adminToken) {
    // Strictly block Admin notification registration without an authenticated Admin session
    return false;
  }
  const hasExplicitUserAuth = Boolean(options && Object.prototype.hasOwnProperty.call(options, 'authToken'));
  const userToken = !isAdminAudience
    ? (hasExplicitUserAuth ? (options?.authToken || null) : getUserToken())
    : null;

  const endpoints = getNotificationSyncEndpoints();
  let anySuccess = false;
  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        if (options?.shouldAbort?.()) return;
        const url = base ? `${base}/api/fcm/token` : '/api/fcm/token';
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-App-Package': isAdminAudience ? 'com.bdesportsms.admin' : 'com.bdesportsms.bdesportsms',
        };
        const scopedAdminToken = isAdminAudience ? (getAdminTokenForBase(base) || adminToken) : null;
        if (isAdminAudience) {
          if (!scopedAdminToken) return;
          headers['Authorization'] = `Bearer ${scopedAdminToken}`;
        } else if (userToken && userToken.startsWith('usr_')) {
          if (hasExplicitUserAuth && getUserToken() !== userToken) return;
          headers['Authorization'] = `Bearer ${userToken}`;
        }
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            token: token.trim(),
            platform,
            appPackage: isAdminAudience ? 'com.bdesportsms.admin' : 'com.bdesportsms.bdesportsms',
            audience: isAdminAudience ? 'admin' : 'user',
          }),
        });
        if (res.ok && !options?.shouldAbort?.()) {
          anySuccess = true;
        }
      } catch {}
    })
  );
  return anySuccess && !options?.shouldAbort?.();
}

export async function unregisterFcmTokenRemote(
  token: string,
  options?: { audience?: 'user' | 'admin'; authToken?: string }
): Promise<boolean> {
  if (!token || typeof token !== 'string') return false;
  const isAdminAudience = options?.audience === 'admin';
  const adminToken = isAdminAudience ? getAdminToken() : null;
  if (isAdminAudience && !adminToken) {
    return false;
  }
  const hasExplicitAuthToken = Boolean(options && Object.prototype.hasOwnProperty.call(options, 'authToken'));
  const explicitUserToken =
    !isAdminAudience && options?.authToken && options.authToken.startsWith('usr_')
      ? options.authToken
      : null;
  if (!isAdminAudience && hasExplicitAuthToken && options?.authToken && !explicitUserToken) {
    return false;
  }
  const userToken = !isAdminAudience
    ? (hasExplicitAuthToken ? explicitUserToken : getUserToken())
    : null;

  const endpoints = getNotificationSyncEndpoints();
  let anySuccess = false;
  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const path = `/api/fcm/token?token=${encodeURIComponent(token.trim())}`;
        const url = base ? `${base}${path}` : path;
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        const scopedAdminToken = isAdminAudience ? (getAdminTokenForBase(base) || adminToken) : null;
        if (isAdminAudience) {
          if (!scopedAdminToken) return;
          headers['Authorization'] = `Bearer ${scopedAdminToken}`;
        } else if (userToken && userToken.startsWith('usr_')) {
          headers['Authorization'] = `Bearer ${userToken}`;
        }
        const res = await fetch(url, {
          method: 'DELETE',
          headers,
          body: JSON.stringify({ token: token.trim() }),
        });
        if (res.ok) {
          anySuccess = true;
        }
      } catch {}
    })
  );
  return anySuccess;
}

export async function fetchRemoteVouchers(): Promise<any[] | null> {
  const adminToken = getAdminToken();
  if (!adminToken) {
    return null;
  }

  const endpoints = getSyncEndpoints();
  const allVouchersMap = new Map<string, any>();

  // 1. Preserve all existing local vouchers first
  const localSaved = localStorage.getItem('admin_voucher_vault');
  if (localSaved) {
    try {
      const parsed = JSON.parse(localSaved);
      if (Array.isArray(parsed)) {
        parsed.forEach((v: any) => {
          if (v && (v.code || v.id)) {
            allVouchersMap.set(v.code || v.id, v);
          }
        });
      }
    } catch {}
  }

  // 2. Fetch remote vouchers and merge seamlessly
  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const res = await fetch(`${base}/api/vouchers?t=${Date.now()}`, {
          headers: {
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Pragma': 'no-cache',
            'Authorization': `Bearer ${adminToken}`,
          },
        });
        if (res.ok) {
          const list = await res.json();
          if (Array.isArray(list)) {
            list.forEach((v: any) => {
              if (v && (v.code || v.id)) {
                const existing = allVouchersMap.get(v.code || v.id);
                if (!existing || (v.isUsed && !existing.isUsed)) {
                  allVouchersMap.set(v.code || v.id, v);
                }
              }
            });
          }
        }
      } catch {}
    })
  );

  const mergedList = Array.from(allVouchersMap.values());
  localStorage.setItem('admin_voucher_vault', JSON.stringify(mergedList));
  try {
    window.dispatchEvent(new Event('vouchersUpdated'));
    window.dispatchEvent(new Event('appDataUpdated'));
  } catch {}
  return mergedList;
}

export async function syncVouchersToServer(vouchers: any[]): Promise<boolean> {
  localStorage.setItem('admin_voucher_vault', JSON.stringify(vouchers));
  try {
    window.dispatchEvent(new Event('vouchersUpdated'));
    window.dispatchEvent(new Event('appDataUpdated'));
  } catch {}
  return await multiPost('/api/vouchers', { vouchers });
}

export async function deleteVoucherRemote(id: string): Promise<boolean> {
  return await multiDelete(`/api/vouchers/${id}`);
}

export async function fetchTopupPackagesWithMeta(all: boolean = false): Promise<{ packages: any[]; archivedIds: string[] }> {
  try {
    const base = getBaseApiUrl();
    const token = all ? getAdminToken() : null;
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${base}/api/topup/packages${all ? '?all=true' : ''}`, { headers });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.packages)) {
        return {
          packages: data.packages,
          archivedIds: Array.isArray(data.archivedIds) ? data.archivedIds : [],
        };
      }
    }
  } catch (err) {
    console.warn('Failed to fetch topup packages:', err);
  }
  return { packages: [], archivedIds: [] };
}

export async function fetchTopupPackagesRemote(all: boolean = false): Promise<any[]> {
  const { packages } = await fetchTopupPackagesWithMeta(all);
  return packages;
}

export async function fetchTopupCategoriesRemote(all: boolean = false): Promise<any[]> {
  try {
    const base = getBaseApiUrl();
    const res = await fetch(`${base}/api/topup/categories${all ? '?all=true' : ''}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.categories)) {
        return data.categories;
      }
    }
  } catch (err) {
    console.warn('Failed to fetch topup categories:', err);
  }
  return [];
}

export async function saveTopupCategoryRemote(category: any): Promise<{ success: boolean; category?: any; categories?: any[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  try {
    const base = getBaseApiUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const res = await fetch(`${base}/api/topup/categories`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ category }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function updateTopupCategoryRemote(id: string, updates: any): Promise<{ success: boolean; category?: any; categories?: any[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  try {
    const base = getBaseApiUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const res = await fetch(`${base}/api/topup/categories/${id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(updates),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function deleteTopupCategoryRemote(id: string): Promise<{ success: boolean; categories?: any[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  try {
    const base = getBaseApiUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const res = await fetch(`${base}/api/topup/categories/${id}`, {
      method: 'DELETE',
      headers,
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function fetchTopupProductsRemote(categoryId?: string, all: boolean = false): Promise<any[]> {
  try {
    const base = getBaseApiUrl();
    const params = new URLSearchParams();
    if (categoryId) params.append('categoryId', categoryId);
    if (all) params.append('all', 'true');
    const res = await fetch(`${base}/api/topup/products?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.products)) {
        return data.products;
      }
    }
  } catch (err) {
    console.warn('Failed to fetch topup products:', err);
  }
  return [];
}

export async function saveTopupProductRemote(product: any): Promise<{ success: boolean; product?: any; products?: any[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  try {
    const base = getBaseApiUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const res = await fetch(`${base}/api/topup/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ product }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function updateTopupProductRemote(id: string, updates: any): Promise<{ success: boolean; product?: any; products?: any[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  try {
    const base = getBaseApiUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const res = await fetch(`${base}/api/topup/products/${id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(updates),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function deleteTopupProductRemote(id: string): Promise<{ success: boolean; products?: any[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  try {
    const base = getBaseApiUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const res = await fetch(`${base}/api/topup/products/${id}`, {
      method: 'DELETE',
      headers,
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function saveTopupPackageRemote(pkg: any): Promise<{ success: boolean; package?: any; packages?: any[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  try {
    const base = getBaseApiUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const res = await fetch(`${base}/api/topup/packages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ package: pkg }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function deleteTopupPackageRemote(id: string): Promise<{ success: boolean; packages?: any[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  try {
    const base = getBaseApiUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const res = await fetch(`${base}/api/topup/packages/${id}`, {
      method: 'DELETE',
      headers,
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function updateTopupPackageRemote(id: string, updates: any): Promise<{ success: boolean; package?: any; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  try {
    const base = getBaseApiUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const res = await fetch(`${base}/api/topup/packages/${id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(updates),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function placeTopupOrderRemote(payload: {
  packageId: string;
  playerUid?: string;
  accountType?: 'Facebook' | 'Gmail' | 'Twitter';
  accountNumber?: string;
  accountPassword?: string;
  backupCodes?: string;
  paymentMethod?: 'wallet' | 'bkash' | 'nagad' | 'rocket' | 'upay' | 'send_money' | string;
  senderNumber?: string;
  trxId?: string;
  idempotencyKey?: string;
  userId?: string;
  username?: string;
}): Promise<{
  success: boolean;
  orderId?: string;
  guestAccessToken?: string;
  guestAccessExpiresAt?: number;
  transaction?: Transaction;
  deliveredCode?: string;
  isAutoDelivered?: boolean;
  newBalance?: number;
  newDiamondBalance?: number;
  balance?: number;
  status?: string;
  message?: string;
  error?: string;
}> {
  const userToken = getUserToken();
  const token = userToken;
  const endpoints = getSyncEndpoints();
  let bestError = 'টপ-আপ অর্ডার সম্পন্ন করতে ব্যর্থ হয়েছে!';

  for (const base of endpoints) {
    try {
      const url = base ? `${base}/api/topup/order` : '/api/topup/order';
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      if (userToken) headers['X-User-Token'] = userToken;
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        if (data.orderId) trackTopupOrderId(data.orderId, data.guestAccessToken);
        if (data.transaction?.id) trackTopupOrderId(data.transaction.id, data.guestAccessToken);
        return data;
      }
      if (data && data.error) {
        bestError = data.error;
      }
    } catch (e: any) {
      console.warn('Topup order error on endpoint:', base, e);
    }
  }

  return { success: false, error: bestError };
}

export interface AutoBotTopupResult {
  success: boolean;
  status?: number;
  message?: string;
  error?: string;
  deliveredCode?: string;
  transaction?: Transaction;
  vouchers?: any[];
  idempotent?: boolean;
  alreadyFulfilled?: boolean;
}

export async function executeAutoBotTopup(payload: {
  orderId: string;
  playerUid: string;
  packageCategory?: string;
  apiProvider?: string;
}): Promise<AutoBotTopupResult> {
  const token = getAdminToken();
  if (!token) {
    return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  }
  const endpoints = getSyncEndpoints();
  let lastError = 'অটো-ডেলিভারি সার্ভারে সংযোগ ব্যর্থ হয়েছে!';
  let lastStatus: number | undefined;

  for (const base of endpoints) {
    try {
      const scopedToken = getAdminTokenForBase(base) || token;
      if (!scopedToken) continue;
      const url = base ? `${base}/api/bot/auto-topup` : '/api/bot/auto-topup';
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${scopedToken}`,
      };
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      let data: any = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (res.ok) {
        if (
          data &&
          typeof data === 'object' &&
          data.success === true &&
          typeof data.deliveredCode === 'string' &&
          data.deliveredCode.trim().length > 0
        ) {
          return {
            success: true,
            status: res.status,
            message:
              typeof data.message === 'string' && data.message.trim().length > 0
                ? data.message
                : '⚡ অটো-বট টপ-আপ সফলভাবে সম্পন্ন হয়েছে!',
            deliveredCode: data.deliveredCode,
            ...(data.transaction ? { transaction: data.transaction } : {}),
            ...(Array.isArray(data.vouchers) ? { vouchers: data.vouchers } : {}),
            ...(data.idempotent ? { idempotent: true } : {}),
            ...(data.alreadyFulfilled ? { alreadyFulfilled: true } : {}),
          };
        }
        return {
          success: false,
          status: res.status,
          error:
            (data && typeof data.error === 'string' && data.error.trim()) ||
            'সার্ভার থেকে অটো-ডেলিভারির সঠিক তথ্য পাওয়া যায়নি।',
        };
      }

      lastStatus = res.status;
      lastError =
        (data && typeof data.error === 'string' && data.error.trim()) ||
        `Server error (${res.status})`;

      // Do not fall back across peers when the backend explicitly rejected the request (4xx)
      if (res.status >= 400 && res.status < 500) {
        return {
          success: false,
          status: res.status,
          error: lastError,
        };
      }
    } catch (err: any) {
      lastError = err?.message || 'Network error while executing auto-delivery.';
    }
  }

  return {
    success: false,
    ...(lastStatus !== undefined ? { status: lastStatus } : {}),
    error: lastError,
  };
}

export async function fetchPushStatus(): Promise<{ count: number } | null> {
  try {
    const base = getBaseApiUrl();
    const res = await fetch(`${base}/api/push/status`);
    if (res.ok) return await res.json();
  } catch {}
  return null;
}

export async function fetchScheduledNotifications(): Promise<ScheduledNotification[] | null> {
  try {
    const base = getBaseApiUrl();
    const token = getAdminTokenForBase(base) || getAdminToken();
    if (!token) return null;
    const res = await fetch(`${base}/api/push/scheduled`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) return await res.json();
  } catch {}
  return null;
}

export async function saveScheduledNotification(notification: ScheduledNotification): Promise<boolean> {
  return await multiPost('/api/push/scheduled', { notification });
}

export async function deleteScheduledNotification(id: string): Promise<boolean> {
  return await multiDelete(`/api/push/scheduled/${id}`);
}

export async function deleteAllScheduledNotificationsRemote(): Promise<boolean> {
  return await multiDelete('/api/push/scheduled');
}

// Banners and Video Slider Sync
export async function fetchRemoteBanners(): Promise<BannerSlide[] | null> {
  const endpoints = getSyncEndpoints();
  const allBannersMap = new Map<string, BannerSlide>();

  await Promise.allSettled(
    endpoints.map(async (base) => {
      try {
        const res = await fetch(`${base}/api/banners?t=${Date.now()}`, {
          headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' },
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            data.forEach((b: BannerSlide) => {
              if (b && b.id) {
                allBannersMap.set(b.id, b);
              }
            });
          }
        }
      } catch {}
    })
  );

  if (allBannersMap.size > 0) {
    const list = Array.from(allBannersMap.values()).sort((a, b) => (a.order || 0) - (b.order || 0));
    localStorage.setItem(BANNERS_KEY, JSON.stringify(list));
    return list;
  }

  const saved = localStorage.getItem(BANNERS_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {}
  }
  return null;
}

export async function saveBannersRemote(banners: BannerSlide[]): Promise<boolean> {
  localStorage.setItem(BANNERS_KEY, JSON.stringify(banners));
  return await multiPost('/api/banners', { banners });
}

export async function updateBannerRemote(banner: BannerSlide): Promise<boolean> {
  return await multiPut(`/api/banners/${banner.id}`, banner);
}

export async function deleteBannerRemote(bannerId: string): Promise<boolean> {
  return await multiDelete(`/api/banners/${bannerId}`);
}

// ==========================================
// Authoritative Admin Users Management API
// ==========================================
export interface AdminUserRecord {
  id: string;
  name: string;
  role: 'User' | 'Admin';
  email: string;
  phone: string;
  supportPin: string;
  balance: number;
  diamondBalance?: number;
  status: boolean;
  isBanned?: boolean;
  banReason?: string;
  bannedAt?: number;
  bannedBy?: string;
  lastDeviceId?: string;
  reseller: boolean;
  autoVouchers?: boolean;
  password?: string;
  createdAt?: number;
  lastLogin?: number;
}

export async function fetchAdminUsersRemote(): Promise<AdminUserRecord[]> {
  const token = getAdminToken();
  if (!token) return [];
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/admin/users?t=${Date.now()}`, {
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Authorization: `Bearer ${token}`,
      },
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) return data;
    }
  } catch {}
  return [];
}

export async function updateAdminUserRemote(
  userId: string,
  user: Partial<AdminUserRecord>
): Promise<{ success: boolean; balance?: number; diamondBalance?: number; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(user),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success !== false) {
      return {
        success: true,
        balance: typeof data?.balance === 'number' ? data.balance : undefined,
        diamondBalance: typeof data?.diamondBalance === 'number' ? data.diamondBalance : undefined,
      };
    }
    return { success: false, error: data?.error || 'ইউজার আপডেট করতে সমস্যা হয়েছে।' };
  } catch {
    return { success: false, error: 'সার্ভারের সাথে সংযোগ বিচ্ছিন্ন হয়েছে।' };
  }
}

export async function banUserRemote(userId: string, reason?: string, banDevice?: boolean): Promise<{ success: boolean; message?: string; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/admin/users/${encodeURIComponent(userId)}/ban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ reason, banDevice }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

export async function unbanUserRemote(userId: string): Promise<{ success: boolean; message?: string; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/admin/users/${encodeURIComponent(userId)}/unban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

export async function createAdminUserRemote(user: Partial<AdminUserRecord>): Promise<AdminUserRecord | null> {
  const token = getAdminToken();
  if (!token) return null;
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(user),
    });
    if (res.ok) {
      const data = await res.json();
      return data.user || null;
    }
  } catch {}
  return null;
}

export async function deleteAdminUserRemote(userId: string): Promise<boolean> {
  const token = getAdminToken();
  if (!token) return false;
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function updateUserProfileRemote(profile: {
  username?: string;
  email?: string;
  phone?: string;
  freeFireUid?: string;
  freeFireIgn?: string;
}): Promise<boolean> {
  const token = getUserToken();
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/auth/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': token ? `Bearer ${token}` : '',
      },
      body: JSON.stringify(profile),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchMatchRulesSnapshot(matchId: string): Promise<TournamentRulesSnapshot | null> {
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/rules-snapshot`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.snapshot || null;
  } catch {
    return null;
  }
}

async function parseJsonSafe(res: Response): Promise<any> {
  const rawText = await res.text();
  if (!rawText) {
    return {
      success: res.ok,
      error: res.ok ? undefined : `সার্ভার রেসপন্স খালি (${res.status})`,
    };
  }
  try {
    const parsed = JSON.parse(rawText);
    if (!res.ok && parsed && typeof parsed === 'object' && !parsed.error) {
      return { ...parsed, success: false, error: `HTTP ${res.status} ত্রুটি` };
    }
    return parsed;
  } catch {
    if (res.status === 413) {
      return {
        success: false,
        error: 'ফাইলের সাইজ সার্ভার সীমা অতিক্রম করেছে (সর্বোচ্চ ৫০ মেগাবাইট ভিডিও / ১০ মেগাবাইট ছবি)। অনুগ্রহ করে ছোট ফাইল দিন।',
      };
    }
    return {
      success: false,
      error: `সার্ভার থেকে অবৈধ রেসপন্স এসেছে (HTTP ${res.status})। পুনরায় চেষ্টা করুন।`,
    };
  }
}

export async function updateMatchRulesSnapshot(
  matchId: string,
  snapshot: TournamentRulesSnapshot
): Promise<{ success: boolean; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/rules-snapshot`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ snapshot }),
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function submitMatchEvidence(
  matchId: string,
  files: Array<{ fileName: string; mimeType: string; base64Data: string }>,
  userIgn: string,
  userUid: string,
  playerClaim?: import('./types').PlayerClaim,
  submissionId?: string,
  isAdditionalEvidence?: boolean
): Promise<{ success: boolean; submission?: TournamentEvidenceSubmission; error?: string }> {
  const base = getBaseApiUrl();
  const token = getUserToken();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/evidence`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': token ? `Bearer ${token}` : '',
      },
      body: JSON.stringify({ files, userIgn, userUid, playerClaim, submissionId, isAdditionalEvidence }),
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function fetchMatchEvidence(
  matchId: string
): Promise<{ success: boolean; submissions?: TournamentEvidenceSubmission[]; error?: string }> {
  const base = getBaseApiUrl();
  const isAdminContext = isAdminAppContextClient();
  const userToken = getUserToken();
  const adminToken = getAdminToken();
  const token = isAdminContext ? adminToken : userToken;
  if (!token) {
    return { success: false, error: 'অননুমোদিত অ্যাক্সেস।' };
  }
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/evidence`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function reviewMatchEvidence(
  matchId: string,
  submissionId: string,
  review: {
    decision:
      | 'APPROVE'
      | 'CORRECT'
      | 'REQUEST_MORE_EVIDENCE'
      | 'REJECT'
      | 'DISQUALIFY_AFTER_MANUAL_REVIEW'
      | 'CLEARED'
      | 'NEEDS_MORE_EVIDENCE'
      | 'RESULT_CORRECTION_REQUIRED'
      | 'DISQUALIFIED_AFTER_REVIEW'
      | 'CONFIRMED_TOURNAMENT_RULE_VIOLATION';
    notes: string;
    overrideRank?: number;
    overrideKills?: number;
    overrideScore?: number;
  }
): Promise<{ success: boolean; submission?: TournamentEvidenceSubmission; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/evidence/${submissionId}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(review),
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function disputeMatchEvidence(
  matchId: string,
  submissionId: string,
  reason: string
): Promise<{ success: boolean; error?: string }> {
  const base = getBaseApiUrl();
  const token = getUserToken();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/evidence/${submissionId}/dispute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': token ? `Bearer ${token}` : '',
      },
      body: JSON.stringify({ reason }),
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function finalizeMatchResults(matchId: string): Promise<{ success: boolean; results?: any[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/finalize-results`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function distributeMatchPrizes(
  matchId: string
): Promise<{ success: boolean; awards?: PrizeAwardRecord[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/distribute-prizes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function fetchTournamentAuditLogs(
  matchId?: string
): Promise<{ success: boolean; logs?: TournamentAuditLog[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const url = matchId ? `${base}/api/admin/tournament-audit-logs?matchId=${matchId}` : `${base}/api/admin/tournament-audit-logs`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export interface RefundRosterItem {
  userId: string;
  username: string;
  ign: string;
  uid: string;
  slots: number[];
  paidAmount: number;
  alreadyRefunded: boolean;
  refundTrxId?: string;
  refundedAt?: number;
}

export async function cancelMatchAdmin(
  matchId: string,
  payload: { reason?: string; refundImmediately?: boolean }
): Promise<{
  success: boolean;
  match?: Match;
  refundRoster?: RefundRosterItem[];
  refundedItems?: any[];
  error?: string;
}> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function fetchMatchRefundStatus(
  matchId: string
): Promise<{ success: boolean; match?: Match; roster?: RefundRosterItem[]; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/refund-status`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function refundCancelledMatchPlayers(
  matchId: string,
  payload: { userIds?: string[]; refundAll?: boolean; reason?: string }
): Promise<{
  success: boolean;
  refundedItems?: any[];
  match?: Match;
  roster?: RefundRosterItem[];
  error?: string;
}> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/refund-players`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function disqualifyMatchPlayer(
  matchId: string,
  payload: {
    query?: string;
    userId?: string;
    username?: string;
    ign?: string;
    uid?: string;
    reason: string;
  }
): Promise<{ success: boolean; disqualifiedPlayer?: any; match?: Match; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/disqualify-player`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function removeMatchDisqualification(
  matchId: string,
  key: string
): Promise<{ success: boolean; match?: Match; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/matches/${matchId}/disqualify-player/${encodeURIComponent(key)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
export async function fetchAdminMfsSmsRemote(): Promise<{
  success: boolean;
  webhookPath?: string;
  webhookSecret?: string;
  depositMode?: 'instant' | 'admin_review';
  records?: MfsSmsRecord[];
  error?: string;
}> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/admin/mfs-sms`, {
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Authorization: `Bearer ${token}`,
      },
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

export async function rotateMfsWebhookSecretRemote(): Promise<{
  success: boolean;
  webhookSecret?: string;
  error?: string;
}> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/admin/mfs-sms/rotate-secret`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

export async function submitMfsSmsRemote(payload: {
  message: string;
  device?: string;
}): Promise<{
  success: boolean;
  duplicate?: boolean;
  record?: MfsSmsRecord;
  autoMatchedTransaction?: Transaction;
  mismatchDetected?: string;
  error?: string;
}> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/mfs/sms-webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

export async function fetchCmsRemote(): Promise<CmsContent | null> {
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/cms`, {
      headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
    });
    const data = await parseJsonSafe(res);
    if (res.ok && data?.success && data.cms) {
      return data.cms as CmsContent;
    }
  } catch {}
  return null;
}

export async function saveCmsRemote(
  cms: CmsContent
): Promise<{ success: boolean; cms?: CmsContent; error?: string }> {
  const token = getAdminToken();
  if (!token) return { success: false, error: '🔒 অ্যাডমিন সেশন আনলক করা নেই!' };
  const base = getBaseApiUrl();
  try {
    const res = await fetch(`${base}/api/cms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ cms }),
    });
    return await parseJsonSafe(res);
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}
