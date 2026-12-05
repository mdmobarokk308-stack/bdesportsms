import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  INITIAL_USER,
  GUEST_USER,
  INITIAL_MATCHES,
  INITIAL_TRANSACTIONS,
  DEFAULT_APP_NOTICE,
  INITIAL_NOTIFICATIONS,
  DEFAULT_BANNERS,
} from './data/mockData';
import {
  AppNotice,
  AppNotification,
  AppSettings,
  BannerSlide,
  CmsContent,
  Match,
  MatchCategoryKey,
  ScheduledNotification,
  TabType,
  TopupPackage,
  Transaction,
  User,
} from './types';
import {
  DEFAULT_SETTINGS,
  fetchSyncAllData,
  fetchRemoteSettings,
  saveRemoteSettings,
  fetchRemoteMatches,
  syncMatchesToServer,
  updateMatchRemote,
  deleteMatchRemote,
  cancelMatchAdmin,
  saveTransactionRemote,
  updateTransactionStatusRemote,
  fetchRemoteNotifications,
  broadcastNotificationRemote,
  deleteNotificationRemote,
  clearAllNotificationsRemote,
  fetchRemoteVouchers,
  fetchRemoteBanners,
  saveBannersRemote,
  fetchCurrentUserApi,
  logoutUserApi,
  getUserToken,
  setUserToken,
  clearUserToken,
  getIsLoggedIn,
  getAdminToken,
  logoutAdminRemote,
  purgeLegacyPinStorage,
  sanitizeSettingsForStorage,
  persistSettingsLocalCaches,
  joinMatchApi,
  leaveMatchApi,
  loginWithGoogleApi,
  trackTopupOrderId,
  buildTransactionEventsUrl,
  unregisterFcmTokenRemote,
} from './api';
import { checkRedirectAuthResult, syncUserToFirestore } from './lib/firebase';
import { getCleanApkDownloadUrl } from './utils/apkHelper';
import { normalizeVouchersVault } from './utils/voucherMatcher';
import { sortTransactionsDesc } from './utils/orderUtils';
import { UserApp } from './components/UserApp';
import { GoogleHandoffScreen } from './components/GoogleHandoffScreen';

const AdminLayout = React.lazy(() =>
  import('./components/AdminLayout').then((m) => ({ default: m.AdminLayout }))
);
import { FloatingAdminButton } from './components/FloatingAdminButton';
import { AppNoticeModal } from './components/AppNoticeModal';
import { PushNotificationToast } from './components/PushNotificationToast';
import {
  sendSystemDeviceNotification,
  autoEnableNotificationPermission,
  isTournamentLobbyPushEnabled,
  isTournamentOrLobbyNotification,
  hasNotificationBeenDelivered,
  markNotificationDelivered,
  isNativeAndroidWebView,
  isInsideIframe,
  advanceFcmAuthEpoch,
} from './utils/notificationUtils';

export const normalizeMatchSlots = (matchList: Match[]): Match[] => {
  return matchList.map((m) => {
    // If Lone Wolf Solo -> 2 slots; Lone Wolf Duo -> 4 slots
    if (m.category === 'lone_wolf') {
      if (m.entryType === 'Solo' && (m.totalSlots === 48 || m.totalSlots > 2)) {
        return { ...m, totalSlots: 2 };
      }
      if (m.entryType === 'Duo' && (m.totalSlots === 48 || m.totalSlots > 4)) {
        return { ...m, totalSlots: 4 };
      }
    }
    // If CS 2v2 -> 4 slots for Duo, 2 for Solo
    if (m.category === 'cs_2v2') {
      if (m.entryType === 'Duo' && (m.totalSlots === 48 || m.totalSlots > 4)) {
        return { ...m, totalSlots: 4 };
      }
      if (m.entryType === 'Solo' && (m.totalSlots === 48 || m.totalSlots > 2)) {
        return { ...m, totalSlots: 2 };
      }
    }
    // If Clash Squad -> 8 slots for Squad, 4 for Duo, 2 for Solo
    if (m.category === 'clash_squad') {
      if (m.entryType === 'Squad' && (m.totalSlots === 48 || m.totalSlots > 8)) {
        return { ...m, totalSlots: 8 };
      }
      if (m.entryType === 'Duo' && (m.totalSlots === 48 || m.totalSlots > 4)) {
        return { ...m, totalSlots: 4 };
      }
      if (m.entryType === 'Solo' && (m.totalSlots === 48 || m.totalSlots > 2)) {
        return { ...m, totalSlots: 2 };
      }
    }
    return m;
  });
};

const computeTournamentBalance = (txns: Transaction[], activeUserId?: string, activePhone?: string): number => {
  if (!Array.isArray(txns) || !activeUserId || activeUserId === 'guest') return 0;
  const userTxns = txns.filter((t) =>
    t.userId ? t.userId === activeUserId : !t.userPhone || (activePhone && t.userPhone === activePhone)
  );
  const approvedDeposits = userTxns
    .filter((t) => t.type === 'deposit' && t.status === 'approved' && t.walletModule !== 'diamond')
    .reduce((acc, t) => acc + (t.amount || 0), 0);
  const matchPrizes = userTxns
    .filter((t) => t.type === 'match_prize' && t.status === 'approved')
    .reduce((acc, t) => acc + (t.amount || 0), 0);
  const matchEntries = userTxns
    .filter((t) => t.type === 'match_entry')
    .reduce((acc, t) => acc + (t.amount || 0), 0);
  const withdrawals = userTxns
    .filter((t) => t.type === 'withdraw' && t.status !== 'rejected' && t.walletModule !== 'diamond')
    .reduce((acc, t) => acc + (t.amount || 0), 0);
  return Math.max(0, approvedDeposits + matchPrizes - matchEntries - withdrawals);
};

const computeDiamondBalance = (txns: Transaction[], activeUserId?: string, activePhone?: string): number => {
  if (!Array.isArray(txns) || !activeUserId || activeUserId === 'guest') return 0;
  const userTxns = txns.filter((t) =>
    t.userId ? t.userId === activeUserId : !t.userPhone || (activePhone && t.userPhone === activePhone)
  );
  const approvedDiamondDeposits = userTxns
    .filter((t) => t.type === 'deposit' && t.status === 'approved' && t.walletModule === 'diamond')
    .reduce((acc, t) => acc + (t.amount || 0), 0);
  const diamondTopups = userTxns
    .filter((t) => t.type === 'topup_purchase' && t.status !== 'rejected' && (!t.paymentMethod || t.paymentMethod === 'wallet'))
    .reduce((acc, t) => acc + (t.amount || 0), 0);
  const diamondWithdrawals = userTxns
    .filter((t) => t.type === 'withdraw' && t.status !== 'rejected' && t.walletModule === 'diamond')
    .reduce((acc, t) => acc + (t.amount || 0), 0);
  return Math.max(0, approvedDiamondDeposits - diamondTopups - diamondWithdrawals);
};

export const filterOutFakeTransactions = (list: Transaction[]): Transaction[] => {
  if (!Array.isArray(list)) return [];
  return list.filter((t: any) => {
    if (!t || !t.id) return false;
    const idStr = String(t.id);
    const trxStr = String(t.trxId || '').toUpperCase();
    const senderStr = String(t.senderNumber || '');
    const userStr = String(t.userName || '');
    if (
      idStr === 'w-999' ||
      idStr.startsWith('SEC-SPOOF-') ||
      idStr.startsWith('SEC-TEST-') ||
      trxStr.startsWith('SPOOF') ||
      trxStr.startsWith('SEC5') ||
      senderStr === '01800000000' ||
      userStr.startsWith('sec_test_user_')
    ) {
      return false;
    }
    return true;
  });
};

export const clearTransactionAndOrderCaches = (
  storage?: Pick<Storage, 'removeItem'> | null
): void => {
  if (!storage) return;
  const keys = [
    'ff_tournament_transactions',
    'bd_esports_my_local_orders',
    'bd_esports_my_order_ids',
    'bd_esports_guest_order_tokens',
  ];
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {}
  }
};

export const clearClientSessionCaches = (
  storage?: Pick<Storage, 'removeItem'> | null
): void => {
  clearTransactionAndOrderCaches(storage);
  if (!storage) return;
  for (const key of ['ff_tournament_user', 'ff_is_logged_in']) {
    try {
      storage.removeItem(key);
    } catch {}
  }
};

export const getTrackedGuestOrderIdsSet = (
  storage?: Pick<Storage, 'getItem'> | null
): Set<string> => {
  const set = new Set<string>();
  if (!storage) return set;
  try {
    const raw = storage.getItem('bd_esports_my_order_ids');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((id) => {
          if (id) set.add(String(id));
        });
      }
    }
  } catch {}
  return set;
};

export const isValidAdminTargetUserId = (userId?: string | null): boolean => {
  const uid = typeof userId === 'string' ? userId.trim() : '';
  if (!uid || uid === 'guest' || uid === 'admin' || uid === 'admin-system') return false;
  return true;
};

export const filterStrictlyOwnedUserTransactions = (
  list: Transaction[],
  activeUserId?: string | null
): Transaction[] => {
  const uid = typeof activeUserId === 'string' ? activeUserId.trim() : '';
  if (!isValidAdminTargetUserId(uid)) return [];
  return filterOutFakeTransactions(list).filter(
    (t) => Boolean(t && t.id && t.userId && String(t.userId).trim() === uid)
  );
};

export const writeScopedUserTransactionCache = ({
  transactions,
  activeUserId,
  isGuest,
  activeToken,
  onAdminView,
  storage,
}: {
  transactions: Transaction[];
  activeUserId?: string | null;
  isGuest: boolean;
  activeToken: string | null;
  onAdminView: boolean;
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null;
}): Transaction[] => {
  const hasValidToken = Boolean(activeToken && activeToken.startsWith('usr_'));
  const uid = typeof activeUserId === 'string' ? activeUserId.trim() : '';
  const hasValidUser = !isGuest && hasValidToken && isValidAdminTargetUserId(uid);

  if (onAdminView) {
    if (!hasValidUser) {
      try {
        storage?.removeItem('ff_tournament_transactions');
      } catch {}
    }
    return [];
  }

  if (!hasValidUser) {
    try {
      storage?.removeItem('ff_tournament_transactions');
    } catch {}
    return [];
  }

  const owned = filterStrictlyOwnedUserTransactions(transactions, uid);
  try {
    if (owned.length === 0) {
      storage?.removeItem('ff_tournament_transactions');
    } else {
      storage?.setItem('ff_tournament_transactions', JSON.stringify(owned));
    }
  } catch {}
  return owned;
};

export const resolveExplicitAdminTargetUserId = (
  targetUserId?: string | null
): { valid: true; userId: string; error?: string } | { valid: false; userId?: string; error: string } => {
  const uid = typeof targetUserId === 'string' ? targetUserId.trim() : '';
  if (!isValidAdminTargetUserId(uid)) {
    return {
      valid: false,
      error: '❌ অনুগ্রহ করে একটি বৈধ টার্গেট ইউজার আইডি নির্বাচন করুন! (Target User ID পাওয়া যায়নি)',
    };
  }
  return { valid: true, userId: uid };
};

export const shouldApplyAdminActionToLocalUser = ({
  targetUserId,
  activeUser,
  activeToken,
  serverTxnUserId,
}: {
  targetUserId?: string | null;
  activeUser?: Pick<User, 'id' | 'isGuest'> | null;
  activeToken?: string | null;
  serverTxnUserId?: string | null;
}): boolean => {
  if (!activeToken || !activeToken.startsWith('usr_')) return false;
  if (!activeUser || activeUser.isGuest || !isValidAdminTargetUserId(activeUser.id)) return false;
  const targetUid = typeof targetUserId === 'string' ? targetUserId.trim() : '';
  const activeUid = String(activeUser.id).trim();
  if (!isValidAdminTargetUserId(targetUid) || targetUid !== activeUid) return false;
  if (serverTxnUserId !== undefined) {
    const serverUid = typeof serverTxnUserId === 'string' ? serverTxnUserId.trim() : '';
    if (!isValidAdminTargetUserId(serverUid) || serverUid !== activeUid) return false;
  }
  return true;
};

export const filterOwnedLocalOrders = (
  list: Transaction[],
  {
    activeUserId,
    isGuest,
    trackedOrderIds,
  }: {
    activeUserId?: string | null;
    isGuest: boolean;
    trackedOrderIds?: Set<string>;
  }
): Transaction[] => {
  const cleaned = filterOutFakeTransactions(list);
  if (!isGuest && isValidAdminTargetUserId(activeUserId)) {
    const uid = String(activeUserId).trim();
    return cleaned.filter(
      (t) => Boolean(t && t.id && t.userId && String(t.userId).trim() === uid)
    );
  }
  return cleaned.filter((t) => {
    if (!t || !t.id) return false;
    if (t.type !== 'topup_purchase' && !t.orderId) return false;
    if (t.userId) {
      const uid = String(t.userId);
      if (uid !== 'guest' && !uid.startsWith('usr_direct_')) return false;
    }
    if (trackedOrderIds) {
      if (trackedOrderIds.size === 0) return false;
      const matchesTracked =
        trackedOrderIds.has(String(t.id)) ||
        (Boolean(t.orderId) && trackedOrderIds.has(String(t.orderId)));
      if (!matchesTracked) return false;
    }
    return true;
  });
};

export const shouldAcceptSseTransaction = (
  incoming: Transaction | null | undefined,
  {
    activeUserId,
    isGuest,
    onAdminView = false,
    trackedOrderIds,
  }: {
    activeUserId?: string | null;
    isGuest: boolean;
    onAdminView?: boolean;
    trackedOrderIds?: Set<string>;
  }
): boolean => {
  if (!incoming || !incoming.id) return false;
  if (onAdminView) return true;
  if (!isGuest && isValidAdminTargetUserId(activeUserId)) {
    return Boolean(
      incoming.userId && String(incoming.userId).trim() === String(activeUserId).trim()
    );
  }
  if (incoming.type !== 'topup_purchase' && !incoming.orderId) return false;
  if (incoming.userId) {
    const uid = String(incoming.userId);
    if (uid !== 'guest' && !uid.startsWith('usr_direct_')) return false;
  }
  if (!trackedOrderIds || trackedOrderIds.size === 0) return false;
  return (
    trackedOrderIds.has(String(incoming.id)) ||
    (Boolean(incoming.orderId) && trackedOrderIds.has(String(incoming.orderId)))
  );
};

export const resolveStartupOfflineAuthDecision = ({
  token,
  rawUser,
}: {
  token: string | null;
  rawUser: string | null;
}): { authState: 'authenticated' | 'login'; clearCorruptUserCache: boolean } => {
  if (!token || !token.startsWith('usr_')) {
    return { authState: 'login', clearCorruptUserCache: false };
  }
  if (rawUser) {
    try {
      const parsed = JSON.parse(rawUser);
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        parsed.id &&
        parsed.id !== 'guest'
      ) {
        return { authState: 'authenticated', clearCorruptUserCache: false };
      }
      return { authState: 'authenticated', clearCorruptUserCache: true };
    } catch {
      return { authState: 'authenticated', clearCorruptUserCache: true };
    }
  }
  return { authState: 'authenticated', clearCorruptUserCache: false };
};

export const applySyncedUserState = ({
  prevUser,
  remoteUser,
  remoteTransactions,
  tokenAtStart,
}: {
  prevUser: User;
  remoteUser?: any;
  remoteTransactions: Transaction[];
  tokenAtStart: string | null;
}): User => {
  const hasValidToken = Boolean(tokenAtStart && tokenAtStart.startsWith('usr_'));
  if (!hasValidToken) {
    if (prevUser.balance === 0 && (prevUser.diamondBalance ?? 0) === 0 && prevUser.isGuest) {
      return prevUser;
    }
    return { ...GUEST_USER, balance: 0, diamondBalance: 0, isGuest: true };
  }

  const prevHasRealId = Boolean(!prevUser.isGuest && prevUser.id && prevUser.id !== 'guest');
  const hasValidRemoteUser = Boolean(
    remoteUser &&
      typeof remoteUser === 'object' &&
      remoteUser.id &&
      String(remoteUser.id) !== 'guest'
  );

  if (hasValidRemoteUser) {
    const remoteUid = String(remoteUser.id);
    if (prevHasRealId && String(prevUser.id) !== remoteUid) {
      return prevUser;
    }
    const baseUser = prevHasRealId ? prevUser : { ...INITIAL_USER };
    const resolvedPhone = remoteUser.phone || baseUser.phone;
    const realBal =
      typeof remoteUser.balance === 'number'
        ? remoteUser.balance
        : computeTournamentBalance(remoteTransactions, remoteUid, resolvedPhone);
    const realDiamondBal =
      typeof remoteUser.diamondBalance === 'number'
        ? remoteUser.diamondBalance
        : computeDiamondBalance(remoteTransactions, remoteUid, resolvedPhone);

    return {
      ...baseUser,
      ...remoteUser,
      id: remoteUid,
      balance: realBal,
      diamondBalance: realDiamondBal,
      isGuest: false,
    };
  }

  if (!prevHasRealId) {
    return prevUser;
  }

  const realBal = computeTournamentBalance(remoteTransactions, prevUser.id, prevUser.phone);
  const realDiamondBal = computeDiamondBalance(remoteTransactions, prevUser.id, prevUser.phone);
  return {
    ...prevUser,
    balance: realBal,
    diamondBalance: realDiamondBal,
    isGuest: false,
  };
};

export interface InitialSessionResolution {
  user: User;
  transactions: Transaction[];
  shouldRemoveUserCache: boolean;
  shouldRemoveTxnCache: boolean;
}

export const resolveInitialSessionState = ({
  isLoggedIn,
  rawUser,
  rawTransactions,
}: {
  isLoggedIn: boolean;
  rawUser: string | null;
  rawTransactions: string | null;
}): InitialSessionResolution => {
  if (!isLoggedIn) {
    return {
      user: { ...GUEST_USER, balance: 0, diamondBalance: 0, isGuest: true },
      transactions: [],
      shouldRemoveUserCache: Boolean(rawUser),
      shouldRemoveTxnCache: Boolean(rawTransactions),
    };
  }

  let parsedUser: any = null;
  if (rawUser) {
    try {
      const candidate = JSON.parse(rawUser);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsedUser = candidate;
      }
    } catch {
      parsedUser = null;
    }
  }

  const isRealUser = Boolean(
    parsedUser &&
      parsedUser.id &&
      parsedUser.id !== 'guest' &&
      parsedUser.username &&
      parsedUser.username !== 'Guest User'
  );

  if (!isRealUser) {
    return {
      user: { ...INITIAL_USER, balance: 0, diamondBalance: 0 },
      transactions: [],
      shouldRemoveUserCache: Boolean(rawUser && !parsedUser),
      shouldRemoveTxnCache: Boolean(rawTransactions),
    };
  }

  const activeId = String(parsedUser.id);
  const activePhone = parsedUser.phone ? String(parsedUser.phone) : undefined;

  let ownedTxns: Transaction[] = [];
  let shouldRemoveTxnCache = false;

  if (rawTransactions) {
    try {
      const parsedTxns = JSON.parse(rawTransactions);
      if (!Array.isArray(parsedTxns)) {
        shouldRemoveTxnCache = true;
      } else {
        ownedTxns = filterStrictlyOwnedUserTransactions(parsedTxns, activeId);
        if (ownedTxns.length === 0 && parsedTxns.length > 0) {
          shouldRemoveTxnCache = true;
        }
      }
    } catch {
      ownedTxns = [];
      shouldRemoveTxnCache = true;
    }
  }

  const realTourBal = ownedTxns.length > 0 ? computeTournamentBalance(ownedTxns, activeId, activePhone) : 0;
  const realDiamondBal = ownedTxns.length > 0 ? computeDiamondBalance(ownedTxns, activeId, activePhone) : 0;

  return {
    user: {
      ...INITIAL_USER,
      ...parsedUser,
      id: activeId,
      balance: realTourBal,
      diamondBalance: realDiamondBal,
      isGuest: false,
    },
    transactions: ownedTxns,
    shouldRemoveUserCache: false,
    shouldRemoveTxnCache,
  };
};

export interface LoginPayload {
  username: string;
  email?: string;
  avatar?: string;
  authProvider?: 'password' | 'google';
  userId?: string;
  freeFireUid?: string;
  freeFireIgn?: string;
  balance?: number;
  diamondBalance?: number;
}

export const applyAuthenticatedLoginUser = (
  prevUser: User,
  payload: LoginPayload
): { nextUser: User; switchedAccount: boolean } => {
  const normalizedUserId = payload.userId ? String(payload.userId) : undefined;
  const isPrevGuest = Boolean(prevUser.isGuest || !prevUser.id || prevUser.id === 'guest');
  const switchedAccount = isPrevGuest || Boolean(normalizedUserId && normalizedUserId !== prevUser.id);
  const baseUser: User = switchedAccount ? { ...INITIAL_USER } : { ...prevUser };

  const nextUser: User = {
    ...baseUser,
    ...(normalizedUserId ? { id: normalizedUserId } : {}),
    username: payload.username || baseUser.username,
    ...(payload.email !== undefined ? { email: payload.email } : {}),
    ...(payload.avatar !== undefined ? { avatar: payload.avatar } : {}),
    balance: typeof payload.balance === 'number' ? payload.balance : (switchedAccount ? 0 : baseUser.balance),
    diamondBalance:
      typeof payload.diamondBalance === 'number'
        ? payload.diamondBalance
        : (switchedAccount ? 0 : (baseUser.diamondBalance ?? 0)),
    authProvider: payload.authProvider || 'password',
    freeFireUid:
      payload.freeFireUid !== undefined
        ? payload.freeFireUid
        : (switchedAccount ? '' : baseUser.freeFireUid),
    freeFireIgn:
      payload.freeFireIgn !== undefined
        ? payload.freeFireIgn
        : (switchedAccount ? '' : baseUser.freeFireIgn),
    isGuest: false,
  };

  return { nextUser, switchedAccount };
};

export const isUserPreviewLocation = (loc?: { search?: string; hash?: string } | null): boolean => {
  if (!loc) return false;
  try {
    const search = loc.search || '';
    const params = new URLSearchParams(search);
    if ((params.get('view') || '').toLowerCase() === 'user') return true;
    const hash = (loc.hash || '').toLowerCase();
    if (hash.includes('view=user')) return true;
  } catch {}
  return false;
};

export const isAdminRouteLocation = (
  loc?: { pathname?: string; search?: string; hash?: string } | null
): boolean => {
  if (!loc) return false;
  try {
    if (isUserPreviewLocation(loc)) return false;
    const pathname = (loc.pathname || '').toLowerCase();
    const hash = (loc.hash || '').toLowerCase();
    const search = loc.search || '';
    const params = new URLSearchParams(search);
    return (
      pathname === '/admin' ||
      pathname.startsWith('/admin/') ||
      pathname.startsWith('/admin-') ||
      pathname.endsWith('/admin') ||
      hash.includes('admin') ||
      (params.get('admin') || '').toLowerCase() === 'true' ||
      (params.get('panel') || '').toLowerCase() === 'admin'
    );
  } catch {
    return false;
  }
};

export const isDedicatedAdminEntryLocation = (
  loc?: { pathname?: string } | null
): boolean => {
  if (!loc) return false;
  try {
    const pathname = (loc.pathname || '').toLowerCase();
    return pathname === '/admin' || pathname.startsWith('/admin/');
  } catch {
    return false;
  }
};

export const isGoogleHandoffLocation = (
  loc?: { pathname?: string; search?: string } | null
): boolean => {
  if (!loc) return false;
  try {
    if (isDedicatedAdminEntryLocation(loc)) return false;
    const pathname = (loc.pathname || '').toLowerCase();
    const params = new URLSearchParams(loc.search || '');
    return pathname.startsWith('/auth/google-handoff') || params.has('ticket');
  } catch {
    return false;
  }
};

export const resolveIsAdminMode = (opts: {
  inIframe: boolean;
  isAdminRoute: boolean;
  isUserPreview?: boolean;
}): boolean => {
  if (opts.inIframe) return true;
  if (opts.isUserPreview) return false;
  if (opts.isAdminRoute) return true;
  return false;
};

export default function App() {
  // State persistence via localStorage & dual-layer cookie - default to authenticated if valid session exists
  const [authState, setAuthState] = useState<'landing' | 'login' | 'signup' | 'authenticated'>(() => {
    return getIsLoggedIn() ? 'authenticated' : 'login';
  });

  const initialSessionRef = useRef<InitialSessionResolution | null>(null);
  if (!initialSessionRef.current) {
    let rawUser: string | null = null;
    let rawTxns: string | null = null;
    try {
      rawUser = localStorage.getItem('ff_tournament_user');
      rawTxns = localStorage.getItem('ff_tournament_transactions');
    } catch {}
    const resolved = resolveInitialSessionState({
      isLoggedIn: getIsLoggedIn(),
      rawUser,
      rawTransactions: rawTxns,
    });
    initialSessionRef.current = resolved;
    try {
      if (resolved.shouldRemoveUserCache) {
        localStorage.removeItem('ff_tournament_user');
      }
      if (resolved.shouldRemoveTxnCache) {
        localStorage.removeItem('ff_tournament_transactions');
      }
    } catch {}
  }

  const [user, setUser] = useState<User>(() => initialSessionRef.current!.user);
  const userRef = useRef<User>(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const [appSettings, setAppSettings] = useState<AppSettings>(() => {
    const DUMMY_LIST = ['01712345678', '01812345678', '019999888775', '01700000000', '01777777777'];
    const cleanNum = (val: string | undefined | null) => {
      if (val && !DUMMY_LIST.includes(val.trim())) return val.trim();
      return '';
    };

    purgeLegacyPinStorage();
    let saved: string | null = null;
    let localBkash: string | null = null;
    let localNagad: string | null = null;
    let localRocket: string | null = null;
    let localUpay: string | null = null;
    let localTopupBkash: string | null = null;
    let localTopupNagad: string | null = null;
    let localTopupRocket: string | null = null;
    let localTopupUpay: string | null = null;
    let localTelegram: string | null = null;
    let localApk: string = '';
    let localAdminApk: string = '';
    let localNoticeText: string | null = null;
    try {
      saved = localStorage.getItem('bd_esports_settings');
      const rawBkash = localStorage.getItem('tournament_bkash_number') || localStorage.getItem('permanent_owner_bkash') || localStorage.getItem('admin_bkash_number');
      if (rawBkash && DUMMY_LIST.includes(rawBkash.trim())) {
        localStorage.removeItem('permanent_owner_bkash');
        localStorage.removeItem('admin_bkash_number');
        localStorage.removeItem('tournament_bkash_number');
      } else {
        localBkash = rawBkash;
      }
      const rawNagad = localStorage.getItem('tournament_nagad_number') || localStorage.getItem('permanent_owner_nagad') || localStorage.getItem('admin_nagad_number');
      if (rawNagad && DUMMY_LIST.includes(rawNagad.trim())) {
        localStorage.removeItem('permanent_owner_nagad');
        localStorage.removeItem('admin_nagad_number');
        localStorage.removeItem('tournament_nagad_number');
      } else {
        localNagad = rawNagad;
      }
      const rawRocket = localStorage.getItem('tournament_rocket_number') || localStorage.getItem('permanent_owner_rocket') || localStorage.getItem('admin_rocket_number');
      if (rawRocket && DUMMY_LIST.includes(rawRocket.trim())) {
        localStorage.removeItem('permanent_owner_rocket');
        localStorage.removeItem('admin_rocket_number');
        localStorage.removeItem('tournament_rocket_number');
      } else {
        localRocket = rawRocket;
      }
      const rawUpay = localStorage.getItem('tournament_upay_number') || localStorage.getItem('permanent_owner_upay') || localStorage.getItem('admin_upay_number');
      if (rawUpay && DUMMY_LIST.includes(rawUpay.trim())) {
        localStorage.removeItem('permanent_owner_upay');
        localStorage.removeItem('admin_upay_number');
        localStorage.removeItem('tournament_upay_number');
      } else {
        localUpay = rawUpay;
      }
      localTopupBkash = cleanNum(localStorage.getItem('topup_bkash_number'));
      localTopupNagad = cleanNum(localStorage.getItem('topup_nagad_number'));
      localTopupRocket = cleanNum(localStorage.getItem('topup_rocket_number'));
      localTopupUpay = cleanNum(localStorage.getItem('topup_upay_number'));
      localTelegram = localStorage.getItem('permanent_owner_telegram') || localStorage.getItem('admin_telegram_link');
      localApk = getCleanApkDownloadUrl(
        localStorage.getItem('permanent_owner_apk_url') || localStorage.getItem('admin_apk_download_url') || undefined
      );
      localAdminApk = getCleanApkDownloadUrl(
        localStorage.getItem('permanent_owner_admin_apk_url') || localStorage.getItem('admin_panel_apk_url') || undefined
      );
      localNoticeText = localStorage.getItem('permanent_owner_notice') || localStorage.getItem('admin_notice_text');
    } catch {}

    let initialTopupImages: Record<string, string> = {};
    let initialTournamentImages: Record<string, string> = {};
    try {
      const savedTopup = localStorage.getItem('permanent_topup_images') || localStorage.getItem('bd_esports_topup_images');
      if (savedTopup) initialTopupImages = JSON.parse(savedTopup);
    } catch {}
    try {
      const savedTour = localStorage.getItem('permanent_tournament_images') || localStorage.getItem('bd_esports_tournament_images');
      if (savedTour) initialTournamentImages = JSON.parse(savedTour);
    } catch {}

    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        const resolvedBkash = cleanNum(parsed.tournamentBkashNumber) || cleanNum(parsed.bkashNumber) || cleanNum(localBkash) || '01612456053';
        const resolvedNagad = cleanNum(parsed.tournamentNagadNumber) || cleanNum(parsed.nagadNumber) || cleanNum(localNagad) || '01612456053';
        const resolvedRocket = cleanNum(parsed.tournamentRocketNumber) || cleanNum(parsed.rocketNumber) || cleanNum(localRocket) || '01612456053';
        const resolvedUpay = cleanNum(parsed.tournamentUpayNumber) || cleanNum(parsed.upayNumber) || cleanNum(localUpay) || '01612456053';
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          bkashNumber: resolvedBkash,
          nagadNumber: resolvedNagad,
          rocketNumber: resolvedRocket,
          upayNumber: resolvedUpay,
          tournamentBkashNumber: resolvedBkash,
          tournamentNagadNumber: resolvedNagad,
          tournamentRocketNumber: resolvedRocket,
          tournamentUpayNumber: resolvedUpay,
          topupBkashNumber: cleanNum(parsed.topupBkashNumber) || localTopupBkash || '01612456053',
          topupNagadNumber: cleanNum(parsed.topupNagadNumber) || localTopupNagad || '01612456053',
          topupRocketNumber: cleanNum(parsed.topupRocketNumber) || localTopupRocket || '01612456053',
          topupUpayNumber: cleanNum(parsed.topupUpayNumber) || localTopupUpay || '01612456053',
          telegramLink: parsed.telegramLink || localTelegram || DEFAULT_SETTINGS.telegramLink,
          apkDownloadUrl: getCleanApkDownloadUrl(parsed.apkDownloadUrl) || localApk || DEFAULT_SETTINGS.apkDownloadUrl,
          adminApkDownloadUrl: getCleanApkDownloadUrl(parsed.adminApkDownloadUrl) || localAdminApk || DEFAULT_SETTINGS.adminApkDownloadUrl || '',
          noticeText: parsed.noticeText || localNoticeText || DEFAULT_SETTINGS.noticeText,
          adminPin: '',
          moderatorPin: '',
          autoPushConfig: parsed.autoPushConfig || DEFAULT_SETTINGS.autoPushConfig,
          tournamentImages: { ...initialTournamentImages, ...(parsed.tournamentImages || {}) },
          topupImages: { ...initialTopupImages, ...(parsed.topupImages || {}) },
        };
      } catch (e) {}
    }
    const initBkash = cleanNum(localBkash) || '01612456053';
    const initNagad = cleanNum(localNagad) || '01612456053';
    const initRocket = cleanNum(localRocket) || '01612456053';
    const initUpay = cleanNum(localUpay) || '01612456053';
    return {
      ...DEFAULT_SETTINGS,
      bkashNumber: initBkash,
      nagadNumber: initNagad,
      rocketNumber: initRocket,
      upayNumber: initUpay,
      tournamentBkashNumber: initBkash,
      tournamentNagadNumber: initNagad,
      tournamentRocketNumber: initRocket,
      tournamentUpayNumber: initUpay,
      topupBkashNumber: localTopupBkash || '01612456053',
      topupNagadNumber: localTopupNagad || '01612456053',
      topupRocketNumber: localTopupRocket || '01612456053',
      topupUpayNumber: localTopupUpay || '01612456053',
      telegramLink: localTelegram || DEFAULT_SETTINGS.telegramLink,
      apkDownloadUrl: localApk || DEFAULT_SETTINGS.apkDownloadUrl,
      adminApkDownloadUrl: localAdminApk || DEFAULT_SETTINGS.adminApkDownloadUrl || '',
      noticeText: localNoticeText || DEFAULT_SETTINGS.noticeText,
      adminPin: '',
      moderatorPin: '',
      tournamentImages: initialTournamentImages,
      topupImages: initialTopupImages,
    };
  });
  const appSettingsRef = useRef<AppSettings>(appSettings);
  useEffect(() => {
    appSettingsRef.current = appSettings;
  }, [appSettings]);

  const [matches, setMatches] = useState<Match[]>(() => {
    try {
      const saved = localStorage.getItem('ff_tournament_matches');
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const filtered = parsed.filter((m: any) => m && m.id);
          return normalizeMatchSlots(filtered);
        }
      }
    } catch {}
    return [];
  });

  const [transactions, setTransactions] = useState<Transaction[]>(() => initialSessionRef.current!.transactions);

  const [appNotice, setAppNotice] = useState<AppNotice>(() => {
    try {
      const saved = localStorage.getItem('ff_app_entry_notice');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return DEFAULT_APP_NOTICE;
  });

  // Hero Banners state
  const [banners, setBanners] = useState<BannerSlide[]>(() => {
    try {
      const saved = localStorage.getItem('bd_esports_banners');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return DEFAULT_BANNERS;
  });

  // CMS Content state (menus, pages, sliders, popups)
  const [cmsContent, setCmsContent] = useState<CmsContent>(() => {
    try {
      const saved = localStorage.getItem('bd_esports_cms');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          return {
            menus: Array.isArray(parsed.menus) ? parsed.menus : [],
            pages: Array.isArray(parsed.pages) ? parsed.pages : [],
            sliders: Array.isArray(parsed.sliders) ? parsed.sliders : [],
            popups: Array.isArray(parsed.popups) ? parsed.popups : [],
            updatedAt: parsed.updatedAt,
          };
        }
      }
    } catch {}
    return { menus: [], pages: [], sliders: [], popups: [] };
  });

  // Push Notifications state
  const [notifications, setNotifications] = useState<AppNotification[]>(() => {
    try {
      localStorage.removeItem('bd_esports_notif_cleared_flag');
      const rawDel = localStorage.getItem('bd_esports_deleted_notif_ids');
      const delSet = new Set<string>(rawDel ? JSON.parse(rawDel) : []);

      // Detect browser / WebView page reload or pull-to-reload within an active session
      let isPageReload = false;
      try {
        const navEntries =
          typeof window !== 'undefined' && window.performance && typeof window.performance.getEntriesByType === 'function'
            ? (window.performance.getEntriesByType('navigation') as any[])
            : [];
        if (navEntries && navEntries.length > 0 && navEntries[0]?.type === 'reload') {
          isPageReload = true;
        } else if (typeof window !== 'undefined' && (window.performance as any)?.navigation?.type === 1) {
          isPageReload = true;
        } else if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('bd_esports_session_booted') === '1') {
          isPageReload = true;
        }
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('bd_esports_session_booted', '1');
        }
      } catch {}

      const savedA = localStorage.getItem('ff_app_notifications');
      const savedB = localStorage.getItem('bd_esports_notifications');
      const parsedA = savedA ? JSON.parse(savedA) : [];
      const parsedB = savedB ? JSON.parse(savedB) : [];
      const combined = [...(Array.isArray(parsedA) ? parsedA : []), ...(Array.isArray(parsedB) ? parsedB : [])];

      if (isPageReload) {
        combined.forEach((n: any) => {
          if (n && n.id) delSet.add(String(n.id));
        });
        if (combined[0]?.id) {
          localStorage.setItem('bd_esports_last_pushed_notif_id', String(combined[0].id));
        }
        localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(delSet)));
        localStorage.setItem('bd_esports_notif_cleared_at', String(Date.now()));
        localStorage.setItem('bd_esports_pending_refresh_clear', '1');
        localStorage.setItem('ff_app_notifications', JSON.stringify([]));
        localStorage.setItem('bd_esports_notifications', JSON.stringify([]));
        return [];
      }

      const clearedAt = Number(localStorage.getItem('bd_esports_notif_cleared_at') || '0') || 0;
      const seen = new Set<string>();
      const filtered: AppNotification[] = [];
      for (const n of combined) {
        if (!n || !n.id) continue;
        const idStr = String(n.id);
        if (seen.has(idStr) || delSet.has(idStr)) continue;
        const idMatch = idStr.match(/(\d{10,15})/);
        const nTime = idMatch ? Number(idMatch[1]) : (Date.parse(n.timestamp || '') || 0);
        if (clearedAt > 0 && nTime > 0 && nTime <= clearedAt) {
          delSet.add(idStr);
          continue;
        }
        seen.add(idStr);
        filtered.push(n);
      }
      localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(delSet)));
      return filtered;
    } catch {}
    return [];
  });
  const [activePushNotification, setActivePushNotification] = useState<AppNotification | null>(null);

  // Entry notice popup on app load
  const [showNoticeModal, setShowNoticeModal] = useState<boolean>(true);

  // System & Global state
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isPhoneFrame, setIsPhoneFrame] = useState(false);
  const [showQuickToolbar, setShowQuickToolbar] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const isPreviewEnv =
    typeof window !== 'undefined' &&
    (window.location.hostname.includes('ais-dev-') ||
      window.location.hostname.includes('ais-pre-') ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1');

  const isUserPreviewUrl = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    return isUserPreviewLocation(window.location);
  }, []);

  const checkIsAdminRoute = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    return isAdminRouteLocation(window.location);
  }, []);

  const isDedicatedAdminEntry =
    typeof window !== 'undefined' && isDedicatedAdminEntryLocation(window.location);

  const isAdminRoute =
    typeof window !== 'undefined' && isAdminRouteLocation(window.location);

  // Preview Switcher state: 'user' | 'admin'
  const [activePreviewPanel, setActivePreviewPanel] = useState<'user' | 'admin'>(() => {
    try {
      if (typeof window !== 'undefined') {
        if (isDedicatedAdminEntryLocation(window.location)) {
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem('bd_active_panel', 'admin');
            sessionStorage.setItem('bd_is_admin_app', 'true');
          }
          return 'admin';
        }
        if (isUserPreviewLocation(window.location)) {
          if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('bd_active_panel', 'user');
          return 'user';
        }
        if (isAdminRouteLocation(window.location)) {
          if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('bd_active_panel', 'admin');
          return 'admin';
        }
        if (typeof sessionStorage !== 'undefined') {
          if (sessionStorage.getItem('bd_active_panel') === 'user') {
            sessionStorage.removeItem('bd_active_panel');
          }
          if (!isInsideIframe()) {
            sessionStorage.removeItem('bd_is_admin_app');
          }
        }
      }
    } catch {}
    return isAdminRoute ? 'admin' : 'user';
  });

  // Check whether Admin mode (floating button & profile option) should be visible:
  // - TRUE inside AI Studio preview iframe where chatting with AI
  // - TRUE when opened via explicit Admin URL (/admin, ?panel=admin, ?admin=true without ?view=user)
  // - ALWAYS FALSE on User App (/ route, User APK, User PWA / Chrome installed app, or direct /admin?view=user)
  const computeIsAdminMode = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    try {
      return resolveIsAdminMode({
        inIframe: isInsideIframe(),
        isAdminRoute: checkIsAdminRoute(),
        isUserPreview: isUserPreviewUrl(),
      });
    } catch {
      return false;
    }
  }, [checkIsAdminRoute, isUserPreviewUrl]);

  const [isAdminMode, setIsAdminMode] = useState<boolean>(computeIsAdminMode);

  // Automatically tag session if started on actual Admin route (never on /admin?view=user User Preview)
  useEffect(() => {
    if (checkIsAdminRoute() || isDedicatedAdminEntry) {
      try {
        sessionStorage.setItem('bd_is_admin_app', 'true');
      } catch {}
    }
  }, [checkIsAdminRoute, isDedicatedAdminEntry]);

  const [adminRole, setAdminRole] = useState<'owner' | 'moderator'>(() => {
    try {
      return (localStorage.getItem('bd_admin_role') as 'owner' | 'moderator') || 'owner';
    } catch {
      return 'owner';
    }
  });

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  const handleOpenAdmin = useCallback(() => {
    try {
      sessionStorage.setItem('bd_is_admin_app', 'true');
      sessionStorage.setItem('bd_active_panel', 'admin');
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/admin')) {
        window.history.pushState({ panel: 'admin' }, 'BD Admin Panel', '/admin');
      } else if (typeof window !== 'undefined' && isUserPreviewLocation(window.location)) {
        window.history.pushState({ panel: 'admin' }, 'BD Admin Panel', '/admin');
      }
    } catch {}
    setIsAdminMode(true);
    setActivePreviewPanel('admin');
  }, []);

  // Lock Admin PIN session strictly inside the Admin Authentication screen (never switch back to User App)
  const handleLockAdmin = useCallback(() => {
    logoutAdminRemote();
    purgeLegacyPinStorage();
    try {
      localStorage.removeItem('bd_admin_role');
      sessionStorage.setItem('bd_active_panel', 'admin');
      sessionStorage.setItem('bd_is_admin_app', 'true');
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/admin')) {
        window.history.pushState({ panel: 'admin' }, 'BD Admin Panel', '/admin');
      }
    } catch {}
    setAppSettings((prev) => ({ ...prev, adminPin: '', moderatorPin: '' }));
    setIsAdminMode(true);
    setActivePreviewPanel('admin');
    setAdminRole('owner');
    showToast('🔒 অ্যাডমিন প্যানেল লক করা হয়েছে। অনুগ্রহ করে আবার পিন দিন।');
  }, [showToast]);

  // Sync browser popstate and URL changes with route/view
  useEffect(() => {
    const syncRouteWithPanel = () => {
      // Guard: If an image or file is being picked from mobile gallery, NEVER reset or close admin view!
      if (typeof window !== 'undefined' && (window as any).__isPickingImage) {
        return;
      }
      if (typeof window !== 'undefined' && isDedicatedAdminEntryLocation(window.location)) {
        try {
          sessionStorage.setItem('bd_active_panel', 'admin');
          sessionStorage.setItem('bd_is_admin_app', 'true');
        } catch {}
        setActivePreviewPanel('admin');
        setIsAdminMode(true);
        return;
      }
      if (isUserPreviewUrl()) {
        try {
          sessionStorage.setItem('bd_active_panel', 'user');
        } catch {}
        setActivePreviewPanel('user');
        setIsAdminMode(computeIsAdminMode());
        return;
      }
      const onAdminView = checkIsAdminRoute();
      if (onAdminView) {
        try {
          sessionStorage.setItem('bd_active_panel', 'admin');
        } catch {}
        setActivePreviewPanel('admin');
      } else {
        // Preserve admin panel if session is active
        if (sessionStorage.getItem('bd_active_panel') === 'admin') {
          return;
        }
        setActivePreviewPanel('user');
      }
      setIsAdminMode(computeIsAdminMode());
    };
    window.addEventListener('popstate', syncRouteWithPanel);
    window.addEventListener('hashchange', syncRouteWithPanel);
    return () => {
      window.removeEventListener('popstate', syncRouteWithPanel);
      window.removeEventListener('hashchange', syncRouteWithPanel);
    };
  }, [checkIsAdminRoute, computeIsAdminMode, isUserPreviewUrl]);

  // Auto-detect Admin Dashboard Route and update manifest/serviceworker/icons/title
  useEffect(() => {
    if (typeof window !== 'undefined') {
      if (isDedicatedAdminEntry || checkIsAdminRoute()) {
        try {
          sessionStorage.setItem('bd_active_panel', 'admin');
          sessionStorage.setItem('bd_is_admin_app', 'true');
        } catch {}
        setActivePreviewPanel('admin');
        const manifestLink = document.querySelector('link[rel="manifest"]');
        if (manifestLink) manifestLink.setAttribute('href', '/admin.webmanifest');
        const swLink = document.querySelector('link[rel="serviceworker"]');
        if (swLink) swLink.setAttribute('href', '/admin-sw.js');
        const iconLink = document.querySelector('link[rel="icon"]');
        if (iconLink) iconLink.setAttribute('href', '/admin-icon-192.png');
        const appleIconLink = document.querySelector('link[rel="apple-touch-icon"]');
        if (appleIconLink) appleIconLink.setAttribute('href', '/admin-icon-192.png');
        document.title = 'BD Admin Panel - Controller';
        setIsAdminMode(true);
        return;
      }
      if (isUserPreviewUrl()) {
        try {
          sessionStorage.setItem('bd_active_panel', 'user');
          if (!isInsideIframe()) sessionStorage.removeItem('bd_is_admin_app');
        } catch {}
        setActivePreviewPanel('user');
        setIsAdminMode(computeIsAdminMode());
        return;
      }
      try {
        if (!isInsideIframe()) sessionStorage.removeItem('bd_is_admin_app');
      } catch {}
      setIsAdminMode(computeIsAdminMode());
    }
  }, [checkIsAdminRoute, computeIsAdminMode, isDedicatedAdminEntry, isUserPreviewUrl]);

  // Session validation on startup (User App only — skipped in dedicated /admin Admin Web App)
  useEffect(() => {
    if (isDedicatedAdminEntry) return;
    fetchCurrentUserApi().then((res) => {
      if (res.success && res.user) {
        const switchedFromCached = Boolean(
          userRef.current.id &&
            userRef.current.id !== 'guest' &&
            userRef.current.id !== res.user.id
        );
        if (switchedFromCached) {
          setTransactions([]);
          clearTransactionAndOrderCaches(typeof localStorage !== 'undefined' ? localStorage : null);
        }
        // Authoritative server verified token/cookie - update profile & extend session
        setUser((prev) => {
          const switched = Boolean(prev.id && prev.id !== 'guest' && prev.id !== res.user!.id);
          const base = switched || prev.isGuest || prev.id === 'guest' ? { ...INITIAL_USER } : prev;
          const updated: User = {
            ...base,
            id: res.user!.id,
            username: res.user!.username,
            ...(res.user!.email ? { email: res.user!.email } : {}),
            ...(res.user!.phone ? { phone: res.user!.phone } : {}),
            freeFireUid: (res.user as any).freeFireUid || '',
            freeFireIgn: (res.user as any).freeFireIgn || '',
            balance: typeof res.user!.balance === 'number' ? res.user!.balance : (switched ? 0 : base.balance),
            diamondBalance: typeof (res.user as any).diamondBalance === 'number' ? (res.user as any).diamondBalance : (switched ? 0 : (base.diamondBalance ?? 0)),
            isGuest: false,
          };
          userRef.current = updated;
          localStorage.setItem('ff_tournament_user', JSON.stringify(updated));
          return updated;
        });
        if (res.token) {
          setUserToken(res.token);
        }
        setAuthState('authenticated');
      } else if (res.isBanned || res.isDeviceBanned) {
        // Explicit ban enforcement: wipe state, token, and show notification
        syncEpochRef.current += 1;
        advanceFcmAuthEpoch();
        clearUserToken();
        clearClientSessionCaches(typeof localStorage !== 'undefined' ? localStorage : null);
        setTransactions([]);
        userRef.current = GUEST_USER;
        setUser(GUEST_USER);
        setAuthState('login');
        showToast(`⛔ ${res.error || 'আপনার অ্যাকাউন্টটি ব্যান করা হয়েছে।'}`);
      } else if (res.error && (res.error.includes('Unauthorized') || res.error.includes('expired') || res.error.includes('Session') || res.error.includes('ইউজার পাওয়া যায়নি'))) {
        // Only if server explicitly rejects with Unauthorized do we logout
        syncEpochRef.current += 1;
        advanceFcmAuthEpoch();
        clearUserToken();
        clearClientSessionCaches(typeof localStorage !== 'undefined' ? localStorage : null);
        setTransactions([]);
        userRef.current = GUEST_USER;
        setUser(GUEST_USER);
        setAuthState('login');
        showToast('আপনার সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে আবার লগইন করুন।');
      } else {
        // Check if cached token is valid even when ff_tournament_user is missing or corrupted
        const token = getUserToken();
        const savedUser = localStorage.getItem('ff_tournament_user');
        const offlineDecision = resolveStartupOfflineAuthDecision({
          token,
          rawUser: savedUser,
        });
        if (offlineDecision.clearCorruptUserCache) {
          try {
            localStorage.removeItem('ff_tournament_user');
          } catch {}
        }
        if (offlineDecision.authState === 'authenticated') {
          console.warn('Network issue during startup check; preserving authenticated local state.');
        }
        setAuthState(offlineDecision.authState);
      }
    }).catch((e) => {
      console.warn('Silent catch during startup session check:', e);
      const token = getUserToken();
      let savedUser: string | null = null;
      try {
        savedUser = localStorage.getItem('ff_tournament_user');
      } catch {}
      const offlineDecision = resolveStartupOfflineAuthDecision({
        token,
        rawUser: savedUser,
      });
      if (offlineDecision.clearCorruptUserCache) {
        try {
          localStorage.removeItem('ff_tournament_user');
        } catch {}
      }
      setAuthState(offlineDecision.authState);
    });
  }, []);

  // Listen for admin mode changes across app events
  useEffect(() => {
    const handleAdminModeEvent = (e: any) => {
      const isNowAdmin = e?.detail?.isAdmin ?? true;
      setIsAdminMode(isNowAdmin);
      if (isNowAdmin) {
        localStorage.setItem('bd_is_admin_mode', 'true');
      } else {
        localStorage.removeItem('bd_is_admin_mode');
      }
    };
    window.addEventListener('bd_admin_mode_changed', handleAdminModeEvent);
    return () => window.removeEventListener('bd_admin_mode_changed', handleAdminModeEvent);
  }, []);

  // Register PWA install prompt handler
  useEffect(() => {
    const handler = () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        deferredPrompt.userChoice.then((choiceResult: any) => {
          if (choiceResult.outcome === 'accepted') {
            console.log('User accepted the A2HS prompt');
          }
          setDeferredPrompt(null);
        });
      } else {
        showToast("ব্রাউজার মেনু থেকে 'Install' বা 'Add to Home Screen' এ ক্লিক করুন।");
      }
    };
    window.addEventListener('trigger-install-prompt', handler);
    return () => window.removeEventListener('trigger-install-prompt', handler);
  }, [deferredPrompt, showToast]);

  const isSyncingRef = useRef(false);
  const syncEpochRef = useRef(0);
  const isSavingSettingsRef = useRef(false);
  const lastSettingsSaveTimeRef = useRef(0);
  const hasInitialNotifBaselineRef = useRef(false);
  const activePreviewPanelRef = useRef<'user' | 'admin'>(activePreviewPanel);
  useEffect(() => {
    activePreviewPanelRef.current = activePreviewPanel;
  }, [activePreviewPanel]);

  // Initial remote fetch & periodic real-time sync with high efficiency & zero UI freeze (runs even when minimized/locked so User App receives push alerts on Home & Lock Screen)
  const performSync = async (force: boolean = false) => {
    if (isSyncingRef.current && !force) return; // Prevent piled-up network tasks on low-end devices
    isSyncingRef.current = true;
    const epochAtStart = syncEpochRef.current;
    const tokenAtStart = getUserToken();
    try {
      const fullData = await fetchSyncAllData();
      if (!fullData || syncEpochRef.current !== epochAtStart || getUserToken() !== tokenAtStart) return;

      // 1. Settings & Notice (Skip overwriting settings if an admin settings/image save is currently in-flight or just completed)
      if (fullData.settings && !isSavingSettingsRef.current && Date.now() - lastSettingsSaveTimeRef.current > 8000) {
        setAppSettings((prev) => {
          let localTopupSaved: Record<string, string> = {};
          let localTourSaved: Record<string, string> = {};
          try {
            const rawTop = localStorage.getItem('permanent_topup_images') || localStorage.getItem('bd_esports_topup_images');
            if (rawTop) localTopupSaved = JSON.parse(rawTop);
          } catch {}
          try {
            const rawTour = localStorage.getItem('permanent_tournament_images') || localStorage.getItem('bd_esports_tournament_images');
            if (rawTour) localTourSaved = JSON.parse(rawTour);
          } catch {}

          const mergedTopup = {
            ...localTopupSaved,
            ...(prev?.topupImages || {}),
            ...(fullData.settings.topupImages || {}),
          };
          const mergedTour = {
            ...localTourSaved,
            ...(prev?.tournamentImages || {}),
            ...(fullData.settings.tournamentImages || {}),
          };

          const localAdminApk = getCleanApkDownloadUrl(
            localStorage.getItem('permanent_owner_admin_apk_url') || localStorage.getItem('admin_panel_apk_url') || undefined
          );
          const localUserApk = getCleanApkDownloadUrl(
            localStorage.getItem('permanent_owner_apk_url') || localStorage.getItem('admin_apk_download_url') || undefined
          );

          // Persistent non-destructive resolution: keep current/local if server payload is empty
          const effectiveUserApk =
            getCleanApkDownloadUrl(fullData.settings.apkDownloadUrl) ||
            getCleanApkDownloadUrl(prev?.apkDownloadUrl) ||
            localUserApk ||
            '';

          const effectiveAdminApk =
            getCleanApkDownloadUrl(fullData.settings.adminApkDownloadUrl) ||
            getCleanApkDownloadUrl(prev?.adminApkDownloadUrl) ||
            localAdminApk ||
            '';

          const merged: AppSettings = sanitizeSettingsForStorage({
            ...prev,
            ...fullData.settings,
            apkDownloadUrl: effectiveUserApk,
            adminApkDownloadUrl: effectiveAdminApk,
            tournamentImages: mergedTour,
            topupImages: mergedTopup,
          });
          if (JSON.stringify(prev) === JSON.stringify(merged)) return prev;
          try {
            localStorage.removeItem('bd_esports_topup_images');
            localStorage.removeItem('bd_esports_tournament_images');
            localStorage.setItem('bd_esports_settings', JSON.stringify(merged));
            if (effectiveAdminApk) {
              localStorage.setItem('admin_panel_apk_url', effectiveAdminApk);
              localStorage.setItem('permanent_owner_admin_apk_url', effectiveAdminApk);
            }
            if (effectiveUserApk) {
              localStorage.setItem('admin_apk_download_url', effectiveUserApk);
              localStorage.setItem('permanent_owner_apk_url', effectiveUserApk);
            }
            localStorage.setItem('permanent_topup_images', JSON.stringify(mergedTopup));
            localStorage.setItem('permanent_tournament_images', JSON.stringify(mergedTour));
          } catch {}
          return merged;
        });
      }
      if (fullData.notice) {
        setAppNotice((prev) => {
          if (JSON.stringify(prev) === JSON.stringify(fullData.notice)) return prev;
          return fullData.notice;
        });
      }

      // 2. Matches (Also check for newly revealed Lobby Code / Room ID on joined or active matches)
      if (fullData.matches && Array.isArray(fullData.matches)) {
        const cleanMatches = normalizeMatchSlots(fullData.matches);
        setMatches((prev) => {
          if (JSON.stringify(prev) === JSON.stringify(cleanMatches)) return prev;

          const onAdminView = !isUserPreviewUrl() && (checkIsAdminRoute() || activePreviewPanelRef.current === 'admin');
          const activeSyncUser = userRef.current;
          const isRealUserSync = Boolean(activeSyncUser && !activeSyncUser.isGuest && activeSyncUser.id && activeSyncUser.id !== 'guest');
          if (!onAdminView && isRealUserSync && prev.length > 0 && isTournamentLobbyPushEnabled()) {
            cleanMatches.forEach((newMatch) => {
              const isJoinedPlayer = (newMatch.joinedPlayers || []).some(
                (p) =>
                  (Boolean(p.userId) && p.userId === activeSyncUser.id) ||
                  (Boolean(activeSyncUser.username) && p.username === activeSyncUser.username)
              );
              if (!isJoinedPlayer) return;
              const oldMatch = prev.find((m) => m.id === newMatch.id);
              const newRoomId = (newMatch.roomId || '').trim();
              const oldRoomId = (oldMatch?.roomId || '').trim();
              if (newRoomId && newRoomId !== oldRoomId) {
                const revealKey = `bd_esports_room_revealed_${newMatch.id}_${newRoomId}`;
                if (!localStorage.getItem(revealKey)) {
                  localStorage.setItem(revealKey, 'true');
                  const lobbyNotif: AppNotification = {
                    id: `NOTIF-ROOM-${newMatch.id}-${newRoomId}`,
                    title: `🔑 রুম আইডি ও পাসওয়ার্ড দেওয়া হয়েছে! (${newMatch.title})`,
                    message: `"${newMatch.title}" ম্যাচের Room ID: ${newRoomId}${newMatch.roomPass ? ` | Pass: ${newMatch.roomPass}` : ''} দেওয়া হয়েছে! এখনই My Matches থেকে গেমে জয়েন করুন।`,
                    timestamp: 'Just now',
                    read: false,
                    category: 'room',
                    linkTab: 'my_matches',
                    matchId: newMatch.id,
                  };
                  setActivePushNotification(lobbyNotif);
                  sendSystemDeviceNotification(
                    lobbyNotif.title,
                    lobbyNotif.message,
                    lobbyNotif.id,
                    lobbyNotif.linkTab,
                    { category: 'room' }
                  );
                }
              }
            });
          }

          localStorage.setItem('ff_tournament_matches', JSON.stringify(cleanMatches));
          return cleanMatches;
        });
      }

      // 3. Transactions & Real Balance Calculation
      if (fullData.transactions && Array.isArray(fullData.transactions)) {
        if (syncEpochRef.current !== epochAtStart || getUserToken() !== tokenAtStart) return;
        const onAdminView = !isUserPreviewUrl() && (checkIsAdminRoute() || activePreviewPanelRef.current === 'admin');
        const hasValidToken = Boolean(tokenAtStart && tokenAtStart.startsWith('usr_'));
        const syncedRemoteUid =
          hasValidToken && fullData.user && isValidAdminTargetUserId(fullData.user.id)
            ? String(fullData.user.id).trim()
            : null;
        const currentUserId =
          hasValidToken && !userRef.current.isGuest && isValidAdminTargetUserId(userRef.current.id)
            ? String(userRef.current.id).trim()
            : null;
        if (syncedRemoteUid && currentUserId && syncedRemoteUid !== currentUserId) {
          return;
        }
        const activeUid = syncedRemoteUid || currentUserId || 'guest';
        const isGuestSync = !hasValidToken || !isValidAdminTargetUserId(activeUid);
        const trackedOrderIds = getTrackedGuestOrderIdsSet(
          typeof localStorage !== 'undefined' ? localStorage : null
        );

        let cleanedRemoteTxns = filterOutFakeTransactions(fullData.transactions);
        if (!onAdminView) {
          if (!isGuestSync) {
            cleanedRemoteTxns = filterStrictlyOwnedUserTransactions(cleanedRemoteTxns, activeUid);
          } else {
            cleanedRemoteTxns = filterOwnedLocalOrders(cleanedRemoteTxns, {
              activeUserId: 'guest',
              isGuest: true,
              trackedOrderIds,
            });
          }
        }

        const mergedMap = new Map<string, Transaction>();
        cleanedRemoteTxns.forEach((t) => {
          if (t && t.id) mergedMap.set(t.id, t);
        });

        if (!onAdminView) {
          let localOrders: Transaction[] = [];
          try {
            const rawLocalOrders = localStorage.getItem('bd_esports_my_local_orders');
            if (rawLocalOrders) {
              const parsed = JSON.parse(rawLocalOrders);
              if (Array.isArray(parsed)) {
                localOrders = filterOwnedLocalOrders(parsed, {
                  activeUserId: activeUid,
                  isGuest: isGuestSync,
                  trackedOrderIds,
                });
              }
            }
          } catch {}

          // Update local tracked orders cache with authoritative server copies, and keep any very recent pending local order not yet returned
          const updatedLocalOrders: Transaction[] = [];
          localOrders.forEach((loc) => {
            if (!loc || !loc.id) return;
            const serverMatch = cleanedRemoteTxns.find(
              (r) => r.id === loc.id || (loc.orderId && r.orderId === loc.orderId)
            );
            if (serverMatch) {
              updatedLocalOrders.push(serverMatch);
            } else {
              updatedLocalOrders.push(loc);
              if (!mergedMap.has(loc.id)) {
                mergedMap.set(loc.id, loc);
              }
            }
          });
          cleanedRemoteTxns.forEach((r) => {
            if (
              r.type === 'topup_purchase' &&
              (isGuestSync || (r.userId && String(r.userId).trim() === activeUid)) &&
              !updatedLocalOrders.some((u) => u.id === r.id || (r.orderId && u.orderId === r.orderId))
            ) {
              updatedLocalOrders.push(r);
            }
          });

          if (
            syncEpochRef.current !== epochAtStart ||
            getUserToken() !== tokenAtStart ||
            (!isGuestSync && isValidAdminTargetUserId(userRef.current.id) && String(userRef.current.id).trim() !== activeUid)
          ) {
            return;
          }

          try {
            if (updatedLocalOrders.length > 0) {
              localStorage.setItem('bd_esports_my_local_orders', JSON.stringify(updatedLocalOrders.slice(0, 50)));
            } else {
              localStorage.removeItem('bd_esports_my_local_orders');
            }
          } catch {}
        }

        if (syncEpochRef.current !== epochAtStart || getUserToken() !== tokenAtStart) return;

        const mergedTxns = Array.from(mergedMap.values());
        setTransactions((prev) => {
          if (syncEpochRef.current !== epochAtStart || getUserToken() !== tokenAtStart) return prev;
          if (!onAdminView) {
            writeScopedUserTransactionCache({
              transactions: mergedTxns,
              activeUserId: activeUid,
              isGuest: isGuestSync,
              activeToken: tokenAtStart,
              onAdminView: false,
              storage: typeof localStorage !== 'undefined' ? localStorage : null,
            });
          } else if (isGuestSync) {
            try {
              localStorage.removeItem('ff_tournament_transactions');
            } catch {}
          }
          if (JSON.stringify(prev) === JSON.stringify(mergedTxns)) return prev;
          return mergedTxns;
        });

        // Anti-Hacking: Calculate separated legitimate Tournament & Diamond balances from verified transactions scoped strictly by userId
        setUser((prev) => {
          if (syncEpochRef.current !== epochAtStart || getUserToken() !== tokenAtStart) return prev;
          const mergedUser = applySyncedUserState({
            prevUser: prev,
            remoteUser: fullData.user,
            remoteTransactions: fullData.transactions,
            tokenAtStart,
          });
          if (JSON.stringify(prev) !== JSON.stringify(mergedUser)) {
            userRef.current = mergedUser;
            try {
              if (!mergedUser.isGuest && isValidAdminTargetUserId(mergedUser.id) && hasValidToken) {
                localStorage.setItem('ff_tournament_user', JSON.stringify(mergedUser));
              }
            } catch {}
            return mergedUser;
          }
          return prev;
        });
      }

      // 4. Notifications (Deliver system device notification ONLY once on User Panel, never re-fire on app entry / notification click)
      try {
        localStorage.removeItem('bd_esports_notif_cleared_flag');
      } catch {}
      if (Array.isArray(fullData.notifications)) {
        if (fullData.notifications.length > 0) {
          const newLatest = fullData.notifications[0];
          let lastPushedId = localStorage.getItem('bd_esports_last_pushed_notif_id') || '';
          if (lastPushedId.startsWith('cleared_')) {
            lastPushedId = '';
            try {
              localStorage.removeItem('bd_esports_last_pushed_notif_id');
            } catch {}
          }

          const openedFromNotifRecently =
            (typeof window !== 'undefined' && window.location?.search?.includes('from_notif=1')) ||
            Boolean((window as any).__bdOpenedFromNotificationAt && Date.now() - (window as any).__bdOpenedFromNotificationAt < 15000);

          const idMatch = String(newLatest?.id || '').match(/(\d{10,15})/);
          const notifTimestamp = idMatch ? Number(idMatch[1]) : 0;
          const isFreshNotif = notifTimestamp > 0 && Date.now() - notifTimestamp <= 180000;
          const isStaleHistoricalNotif = notifTimestamp > 0 && Date.now() - notifTimestamp > 180000;
          const onAdminView = !isUserPreviewUrl() && (checkIsAdminRoute() || activePreviewPanelRef.current === 'admin');

          // On initial page load: baseline old historical notifications, but if a fresh broadcast was just sent (< 3 mins), pop it!
          if (!hasInitialNotifBaselineRef.current) {
            hasInitialNotifBaselineRef.current = true;
            if (openedFromNotifRecently || isStaleHistoricalNotif) {
              if (newLatest && newLatest.id) {
                markNotificationDelivered(String(newLatest.id), newLatest.title, newLatest.message);
              }
            } else if (
              !onAdminView &&
              newLatest &&
              newLatest.id &&
              !hasNotificationBeenDelivered(String(newLatest.id), newLatest.title, newLatest.message)
            ) {
              const isTourneyOrLobby = isTournamentOrLobbyNotification(
                newLatest.title,
                newLatest.message,
                newLatest.category
              );
              const allowPush = !isTourneyOrLobby || isTournamentLobbyPushEnabled();
              if (allowPush) {
                setActivePushNotification(newLatest);
                sendSystemDeviceNotification(
                  newLatest.title,
                  newLatest.message,
                  newLatest.id,
                  newLatest.linkTab,
                  { category: newLatest.category }
                );
              } else {
                markNotificationDelivered(String(newLatest.id), newLatest.title, newLatest.message);
              }
            }
          } else if (openedFromNotifRecently) {
            if (newLatest && newLatest.id) {
              markNotificationDelivered(String(newLatest.id), newLatest.title, newLatest.message);
            }
          } else {
            if (isStaleHistoricalNotif && newLatest?.id) {
              markNotificationDelivered(String(newLatest.id), newLatest.title, newLatest.message);
            } else if (
              !onAdminView &&
              newLatest &&
              newLatest.id &&
              newLatest.id !== lastPushedId &&
              !hasNotificationBeenDelivered(String(newLatest.id), newLatest.title, newLatest.message)
            ) {
              const isTourneyOrLobby = isTournamentOrLobbyNotification(
                newLatest.title,
                newLatest.message,
                newLatest.category
              );
              const allowPush = !isTourneyOrLobby || isTournamentLobbyPushEnabled();
              if (allowPush) {
                setActivePushNotification(newLatest);
                const isWebView = isNativeAndroidWebView();
                if (isWebView) {
                  // In native Android WebView, immediately trigger native bridge / notification
                  sendSystemDeviceNotification(
                    newLatest.title,
                    newLatest.message,
                    newLatest.id,
                    newLatest.linkTab,
                    { category: newLatest.category }
                  );
                } else {
                  // In standard browsers, give ServiceWorker Web Push 1.2s head start
                  setTimeout(() => {
                    if (!hasNotificationBeenDelivered(String(newLatest.id), newLatest.title, newLatest.message)) {
                      sendSystemDeviceNotification(
                        newLatest.title,
                        newLatest.message,
                        newLatest.id,
                        newLatest.linkTab,
                        { category: newLatest.category }
                      );
                    }
                  }, 1200);
                }
              } else {
                markNotificationDelivered(String(newLatest.id), newLatest.title, newLatest.message);
              }
            }
          }
          setNotifications((prev) => {
            if (JSON.stringify(prev) === JSON.stringify(fullData.notifications)) return prev;
            return fullData.notifications;
          });
        } else {
          hasInitialNotifBaselineRef.current = true;
          setNotifications((prev) => (prev.length === 0 ? prev : []));
        }
      }

      // 5. Vouchers (Admin Protected - Merge seamlessly if admin session active)
      if (getAdminToken() && fullData.vouchers && Array.isArray(fullData.vouchers)) {
        const localSaved = localStorage.getItem('admin_voucher_vault');
        let currentLocal: any[] = [];
        if (localSaved) {
          try {
            currentLocal = JSON.parse(localSaved);
          } catch {}
        }
        const mergedMap = new Map<string, any>();
        currentLocal.forEach((v) => {
          if (v && (v.code || v.id)) mergedMap.set(v.code || v.id, v);
        });
        fullData.vouchers.forEach((v: any) => {
          if (v && (v.code || v.id)) {
            const existing = mergedMap.get(v.code || v.id);
            if (!existing || (v.isUsed && !existing.isUsed)) {
              mergedMap.set(v.code || v.id, v);
            }
          }
        });
        const mergedList = Array.from(mergedMap.values());
        const normalizedList = normalizeVouchersVault(mergedList);
        const serializedMerged = JSON.stringify(normalizedList);
        if (localSaved !== serializedMerged) {
          localStorage.setItem('admin_voucher_vault', serializedMerged);
          try {
            window.dispatchEvent(new Event('vouchersUpdated'));
          } catch {}
        }
      }

      // 6. Banners
      if (fullData.banners && Array.isArray(fullData.banners) && fullData.banners.length > 0) {
        const sortedBanners = [...fullData.banners].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        setBanners((prev) => {
          if (JSON.stringify(prev) === JSON.stringify(sortedBanners)) return prev;
          localStorage.setItem('bd_esports_banners', JSON.stringify(sortedBanners));
          return sortedBanners;
        });
      }

      // 7. CMS Content
      if (fullData.cms && typeof fullData.cms === 'object') {
        const nextCms: CmsContent = {
          menus: Array.isArray(fullData.cms.menus) ? fullData.cms.menus : [],
          pages: Array.isArray(fullData.cms.pages) ? fullData.cms.pages : [],
          sliders: Array.isArray(fullData.cms.sliders) ? fullData.cms.sliders : [],
          popups: Array.isArray(fullData.cms.popups) ? fullData.cms.popups : [],
          updatedAt: fullData.cms.updatedAt,
        };
        setCmsContent((prev) => {
          if (JSON.stringify(prev) === JSON.stringify(nextCms)) return prev;
          try {
            localStorage.setItem('bd_esports_cms', JSON.stringify(nextCms));
          } catch {}
          return nextCms;
        });
      }
    } catch (err) {
    } finally {
      isSyncingRef.current = false;
    }
  };

  const handleManualRefresh = async () => {
    try {
      const rawDel = localStorage.getItem('bd_esports_deleted_notif_ids');
      const delSet = new Set<string>(rawDel ? JSON.parse(rawDel) : []);
      const currentIds: string[] = [];

      notifications.forEach((n) => {
        if (n && n.id) {
          delSet.add(String(n.id));
          currentIds.push(String(n.id));
        }
      });

      const savedA = localStorage.getItem('ff_app_notifications');
      const savedB = localStorage.getItem('bd_esports_notifications');
      for (const rawSaved of [savedA, savedB]) {
        if (rawSaved) {
          try {
            const parsedSaved = JSON.parse(rawSaved);
            if (Array.isArray(parsedSaved)) {
              parsedSaved.forEach((n: any) => {
                if (n && n.id) {
                  delSet.add(String(n.id));
                  currentIds.push(String(n.id));
                }
              });
            }
          } catch {}
        }
      }

      localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(delSet)));
      localStorage.setItem('bd_esports_notif_cleared_at', String(Date.now()));
      localStorage.setItem('bd_esports_pending_refresh_clear', '1');
      if (currentIds.length > 0) {
        localStorage.setItem('bd_esports_last_pushed_notif_id', currentIds[0]);
      }
      localStorage.setItem('ff_app_notifications', JSON.stringify([]));
      localStorage.setItem('bd_esports_notifications', JSON.stringify([]));
    } catch {}
    setNotifications([]);
    setActivePushNotification(null);

    await performSync(true);
    showToast('🔄 ডাটা সফলভাবে রিফ্রেশ হয়েছে! (ম্যাচ আপডেট সম্পন্ন)');
  };

  useEffect(() => {
    // Keep global html/body clean so Admin Panel is strictly isolated and never affected by user theme
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
  }, []);

  useEffect(() => {
    performSync(true);
    // Background sync interval (12s) so minimized/lock-screen User App devices promptly receive Admin notifications
    const interval = setInterval(() => performSync(false), 12000);

    const handleFocusSync = () => {
      performSync(true);
    };

    // Support mobile pull-to-refresh gesture at top of User App so pulling down refreshes data & clears notification corner
    let touchStartY = 0;
    let touchMaxDeltaY = 0;
    const onTouchStart = (e: TouchEvent) => {
      if (window.scrollY <= 5 && e.touches.length === 1) {
        touchStartY = e.touches[0].clientY;
        touchMaxDeltaY = 0;
      } else {
        touchStartY = 0;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (touchStartY > 0 && window.scrollY <= 5 && e.touches.length === 1) {
        const delta = e.touches[0].clientY - touchStartY;
        if (delta > touchMaxDeltaY) touchMaxDeltaY = delta;
      }
    };
    const onTouchEnd = () => {
      if (touchStartY > 0 && touchMaxDeltaY > 110 && window.scrollY <= 5) {
        const onAdminView = !isUserPreviewUrl() && (checkIsAdminRoute() || activePreviewPanelRef.current === 'admin');
        if (!onAdminView) {
          handleManualRefresh();
        }
      }
      touchStartY = 0;
      touchMaxDeltaY = 0;
    };

    window.addEventListener('visibilitychange', handleFocusSync);
    window.addEventListener('focus', handleFocusSync);
    window.addEventListener('pageshow', handleFocusSync);
    window.addEventListener('online', handleFocusSync);
    window.addEventListener('appDataUpdated', handleFocusSync);
    window.addEventListener('storage', handleFocusSync);
    window.addEventListener('bd_notification_permission_granted', handleFocusSync);
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });

    // Silently register Notification permission on first gesture if system settings are ON
    autoEnableNotificationPermission();

    return () => {
      clearInterval(interval);
      window.removeEventListener('visibilitychange', handleFocusSync);
      window.removeEventListener('focus', handleFocusSync);
      window.removeEventListener('pageshow', handleFocusSync);
      window.removeEventListener('online', handleFocusSync);
      window.removeEventListener('appDataUpdated', handleFocusSync);
      window.removeEventListener('storage', handleFocusSync);
      window.removeEventListener('bd_notification_permission_granted', handleFocusSync);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, []);

  // Real-time Server-Sent Events (SSE) subscription for immediate transaction & order status updates (Pending -> Approved/Rejected)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;

    let es: EventSource | null = null;
    let currentStreamUrl: string | null = null;
    let hasConnectedOnce = false;

    const upsertIncomingTransaction = (
      incoming: Transaction,
      expectedEpoch?: number,
      expectedToken?: string | null
    ) => {
      if (!incoming || !incoming.id) return;
      if (expectedEpoch !== undefined && syncEpochRef.current !== expectedEpoch) return;
      const activeToken = getUserToken();
      if (expectedToken !== undefined && activeToken !== expectedToken) return;

      const activeUser = userRef.current;
      const hasValidToken = Boolean(activeToken && activeToken.startsWith('usr_'));
      const isGuestSession = Boolean(
        !hasValidToken || activeUser.isGuest || !isValidAdminTargetUserId(activeUser.id)
      );
      const onAdminView = !isUserPreviewUrl() && (checkIsAdminRoute() || activePreviewPanelRef.current === 'admin');
      const trackedOrderIds = getTrackedGuestOrderIdsSet(
        typeof localStorage !== 'undefined' ? localStorage : null
      );

      if (
        !shouldAcceptSseTransaction(incoming, {
          activeUserId: isGuestSession ? 'guest' : activeUser.id,
          isGuest: isGuestSession,
          onAdminView,
          trackedOrderIds,
        })
      ) {
        return;
      }

      const incomingMatches = (t: Transaction) =>
        t.id === incoming.id || (Boolean(incoming.orderId) && t.orderId === incoming.orderId);

      setTransactions((prev) => {
        if (expectedEpoch !== undefined && syncEpochRef.current !== expectedEpoch) return prev;
        if (expectedToken !== undefined && getUserToken() !== expectedToken) return prev;
        const idx = prev.findIndex(incomingMatches);
        let nextList: Transaction[];
        if (idx >= 0) {
          const mergedItem: Transaction = { ...prev[idx], ...incoming };
          if (JSON.stringify(prev[idx]) === JSON.stringify(mergedItem)) {
            return prev;
          }
          nextList = prev.map((t, i) => (i === idx ? mergedItem : t));
        } else {
          nextList = [incoming, ...prev];
        }
        let sorted = sortTransactionsDesc(filterOutFakeTransactions(nextList));
        if (!onAdminView && !isGuestSession) {
          sorted = filterStrictlyOwnedUserTransactions(sorted, activeUser.id);
        }
        writeScopedUserTransactionCache({
          transactions: sorted,
          activeUserId: activeUser.id,
          isGuest: isGuestSession,
          activeToken,
          onAdminView,
          storage: typeof localStorage !== 'undefined' ? localStorage : null,
        });
        return sorted;
      });

      const isOwnedByCurrentUser =
        !isGuestSession &&
        Boolean(incoming.userId && String(incoming.userId).trim() === String(activeUser.id).trim());
      const isOwnedByCurrentGuest =
        !onAdminView &&
        isGuestSession &&
        shouldAcceptSseTransaction(incoming, {
          activeUserId: 'guest',
          isGuest: true,
          onAdminView: false,
          trackedOrderIds,
        });

      if (
        (incoming.type === 'topup_purchase' || Boolean(incoming.orderId)) &&
        (isOwnedByCurrentUser || isOwnedByCurrentGuest)
      ) {
        try {
          const rawLocal = localStorage.getItem('bd_esports_my_local_orders');
          const prevLocal: Transaction[] = rawLocal ? JSON.parse(rawLocal) : [];
          const ownedPrevLocal = Array.isArray(prevLocal)
            ? filterOwnedLocalOrders(prevLocal, {
                activeUserId: isGuestSession ? 'guest' : activeUser.id,
                isGuest: isGuestSession,
                trackedOrderIds,
              })
            : [];
          const idx = ownedPrevLocal.findIndex(incomingMatches);
          const updatedLocal =
            idx >= 0
              ? ownedPrevLocal.map((t, i) => (i === idx ? { ...t, ...incoming } : t))
              : [incoming, ...ownedPrevLocal];
          localStorage.setItem(
            'bd_esports_my_local_orders',
            JSON.stringify(sortTransactionsDesc(updatedLocal).slice(0, 50))
          );
        } catch {}
      }
    };

    const connectSse = () => {
      const streamUrl = buildTransactionEventsUrl();
      if (es && currentStreamUrl === streamUrl && es.readyState !== EventSource.CLOSED) {
        return;
      }

      if (es) {
        try {
          es.close();
        } catch {}
        es = null;
      }

      currentStreamUrl = streamUrl;
      hasConnectedOnce = false;
      const epochAtConnect = syncEpochRef.current;
      const tokenAtConnect = getUserToken();
      const sseInstance = new EventSource(streamUrl);
      es = sseInstance;

      sseInstance.addEventListener('open', () => {
        if (es !== sseInstance) return;
        if (syncEpochRef.current !== epochAtConnect || getUserToken() !== tokenAtConnect) return;
        if (hasConnectedOnce) {
          performSync(true).catch(() => {});
        }
        hasConnectedOnce = true;
      });

      const handleTxnEvent = (evt: MessageEvent) => {
        try {
          if (es !== sseInstance) return;
          if (syncEpochRef.current !== epochAtConnect || getUserToken() !== tokenAtConnect) return;
          const payload = JSON.parse(evt.data);
          if (payload && payload.transaction) {
            upsertIncomingTransaction(payload.transaction as Transaction, epochAtConnect, tokenAtConnect);
            const hasBal = typeof payload.balance === 'number';
            const hasDia = typeof payload.diamondBalance === 'number';
            if (hasBal || hasDia) {
              setUser((prev) => {
                if (syncEpochRef.current !== epochAtConnect || getUserToken() !== tokenAtConnect) return prev;
                const currentTok = getUserToken();
                if (!currentTok || !currentTok.startsWith('usr_')) return prev;
                if (prev.isGuest || !isValidAdminTargetUserId(prev.id)) return prev;
                if (!payload.userId || String(payload.userId).trim() !== String(prev.id).trim()) return prev;
                const nextBal = hasBal ? payload.balance : prev.balance;
                const nextDia = hasDia ? payload.diamondBalance : (prev.diamondBalance ?? 0);
                if (prev.balance === nextBal && (prev.diamondBalance ?? 0) === nextDia) return prev;
                const nextUser = { ...prev, balance: nextBal, diamondBalance: nextDia };
                userRef.current = nextUser;
                try {
                  localStorage.setItem('ff_tournament_user', JSON.stringify(nextUser));
                } catch {}
                return nextUser;
              });
            }
            performSync(true).catch(() => {});
          }
        } catch {}
      };

      const handleSettingsEvent = (evt: MessageEvent) => {
        try {
          if (es !== sseInstance) return;
          if (isSavingSettingsRef.current) return;
          const payload = JSON.parse(evt.data);
          if (payload && payload.settings && typeof payload.settings === 'object') {
            const incoming = sanitizeSettingsForStorage({
              ...appSettingsRef.current,
              ...payload.settings,
            });
            appSettingsRef.current = incoming;
            setAppSettings(incoming);
            persistSettingsLocalCaches(incoming);
            try {
              localStorage.setItem('bd_esports_settings', JSON.stringify(incoming));
            } catch {}
          }
          if (payload && payload.notice) {
            setAppNotice(payload.notice);
          }
        } catch {}
      };

      sseInstance.addEventListener('transaction_created', handleTxnEvent as EventListener);
      sseInstance.addEventListener('transaction_updated', handleTxnEvent as EventListener);
      sseInstance.addEventListener('settings_updated', handleSettingsEvent as EventListener);
    };

    connectSse();

    const handleReconnectSignal = () => {
      connectSse();
    };

    window.addEventListener('user_auth_changed', handleReconnectSignal);
    window.addEventListener('admin_auth_changed', handleReconnectSignal);
    window.addEventListener('topup_orders_tracked', handleReconnectSignal);

    return () => {
      window.removeEventListener('user_auth_changed', handleReconnectSignal);
      window.removeEventListener('admin_auth_changed', handleReconnectSignal);
      window.removeEventListener('topup_orders_tracked', handleReconnectSignal);
      if (es) {
        try {
          es.close();
        } catch {}
      }
      currentStreamUrl = null;
    };
  }, [activePreviewPanel]);

  // Capture PWA install event & clear after installation
  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      (window as any).deferredInstallPrompt = e;
    };
    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      (window as any).deferredInstallPrompt = null;
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  // Auto-Repeat and Scheduled Push notifications are executed authoritatively on the backend (server.ts)
  // so client tabs never generate duplicate or unsolicited local notifications.

  // Sync to local storage (guarded with try/catch so QuotaExceededError never crashes React)
  useEffect(() => {
    try {
      if (user.isGuest || !user.id || user.id === 'guest') {
        localStorage.removeItem('ff_tournament_user');
      } else {
        localStorage.setItem('ff_tournament_user', JSON.stringify(user));
      }
    } catch {}
  }, [user]);

  useEffect(() => {
    purgeLegacyPinStorage();
    try { localStorage.setItem('bd_esports_settings', JSON.stringify(sanitizeSettingsForStorage(appSettings))); } catch {}
  }, [appSettings]);

  useEffect(() => {
    try { localStorage.setItem('ff_tournament_matches', JSON.stringify(matches)); } catch {}
  }, [matches]);

  useEffect(() => {
    const onAdminView = !isUserPreviewUrl() && (checkIsAdminRoute() || activePreviewPanel === 'admin');
    writeScopedUserTransactionCache({
      transactions,
      activeUserId: user.id,
      isGuest: Boolean(user.isGuest),
      activeToken: getUserToken(),
      onAdminView,
      storage: typeof localStorage !== 'undefined' ? localStorage : null,
    });
  }, [transactions, user.id, user.isGuest, activePreviewPanel, checkIsAdminRoute, isUserPreviewUrl]);

  useEffect(() => {
    try { localStorage.setItem('ff_app_entry_notice', JSON.stringify(appNotice)); } catch {}
  }, [appNotice]);

  useEffect(() => {
    try { localStorage.setItem('ff_app_notifications', JSON.stringify(notifications)); } catch {}
  }, [notifications]);

  // Update Settings Handler (Syncs to server so all phones see new payment numbers and custom images)
  const handleUpdateSettings = async (newSettings: Partial<AppSettings>): Promise<boolean> => {
    isSavingSettingsRef.current = true;
    lastSettingsSaveTimeRef.current = Date.now();

    const prevSettings = appSettingsRef.current;

    // Preserve existing valid APK URLs from memory or localStorage if not explicitly changing
    const localUserApk = getCleanApkDownloadUrl(
      localStorage.getItem('permanent_owner_apk_url') || localStorage.getItem('admin_apk_download_url') || undefined
    );
    const localAdminApk = getCleanApkDownloadUrl(
      localStorage.getItem('permanent_owner_admin_apk_url') || localStorage.getItem('admin_panel_apk_url') || undefined
    );

    const resolvedUserApk =
      newSettings.apkDownloadUrl !== undefined
        ? getCleanApkDownloadUrl(newSettings.apkDownloadUrl)
        : (getCleanApkDownloadUrl(prevSettings.apkDownloadUrl) || localUserApk || '');

    const resolvedAdminApk =
      newSettings.adminApkDownloadUrl !== undefined
        ? getCleanApkDownloadUrl(newSettings.adminApkDownloadUrl)
        : (getCleanApkDownloadUrl(prevSettings.adminApkDownloadUrl) || localAdminApk || '');

    const nextTournamentImages =
      newSettings.tournamentImages !== undefined
        ? newSettings.tournamentImages
        : (prevSettings.tournamentImages || {});

    const nextTopupImages =
      newSettings.topupImages !== undefined
        ? newSettings.topupImages
        : (prevSettings.topupImages || {});

    const updated: AppSettings = {
      ...prevSettings,
      ...newSettings,
      apkDownloadUrl: resolvedUserApk,
      adminApkDownloadUrl: resolvedAdminApk,
      tournamentImages: nextTournamentImages,
      topupImages: nextTopupImages,
    };
    const sanitizedUpdated = sanitizeSettingsForStorage(updated);

    appSettingsRef.current = sanitizedUpdated;
    setAppSettings(sanitizedUpdated);

    try {
      const ok = await saveRemoteSettings(updated, appNotice);
      if (!ok) {
        // Revert optimistic UI state if server rejected or failed persistence
        appSettingsRef.current = prevSettings;
        setAppSettings(prevSettings);
        showToast('❌ সার্ভারে সেটিংস সেভ করা যায়নি! অ্যাডমিন পিন আনলক ও ইন্টারনেট চেক করে আবার চেষ্টা করুন।');
        return false;
      }

      try {
        persistSettingsLocalCaches(sanitizedUpdated);
        localStorage.removeItem('bd_esports_topup_images');
        localStorage.removeItem('bd_esports_tournament_images');
        localStorage.setItem('bd_esports_settings', JSON.stringify(sanitizedUpdated));
        localStorage.setItem('permanent_topup_images', JSON.stringify(updated.topupImages || {}));
        localStorage.setItem('permanent_tournament_images', JSON.stringify(updated.tournamentImages || {}));
      } catch {}

      return true;
    } catch {
      appSettingsRef.current = prevSettings;
      setAppSettings(prevSettings);
      showToast('❌ সার্ভার সংযোগ ত্রুটির কারণে সেটিংস সেভ হয়নি!');
      return false;
    } finally {
      lastSettingsSaveTimeRef.current = Date.now();
      isSavingSettingsRef.current = false;
    }
  };

  const handleUpdateNotice = async (newNotice: AppNotice) => {
    setAppNotice(newNotice);
    localStorage.setItem('ff_app_entry_notice', JSON.stringify(newNotice));
    await saveRemoteSettings({}, newNotice);
  };

  // Auth Handlers (Permanent Session Management)
  const handleLogin = (
    username: string,
    email?: string,
    avatar?: string,
    authProvider?: 'password' | 'google',
    userId?: string,
    freeFireUid?: string,
    freeFireIgn?: string,
    balance?: number,
    diamondBalance?: number
  ) => {
    const { nextUser, switchedAccount } = applyAuthenticatedLoginUser(userRef.current, {
      username,
      email,
      avatar,
      authProvider,
      userId,
      freeFireUid,
      freeFireIgn,
      balance,
      diamondBalance,
    });
    syncEpochRef.current += 1;
    if (switchedAccount) {
      advanceFcmAuthEpoch();
      setTransactions([]);
      clearTransactionAndOrderCaches(typeof localStorage !== 'undefined' ? localStorage : null);
    }
    userRef.current = nextUser;
    setUser(nextUser);
    try {
      localStorage.setItem('ff_tournament_user', JSON.stringify(nextUser));
    } catch {}
    const currentToken = getUserToken();
    if (currentToken && currentToken.startsWith('usr_')) {
      setUserToken(currentToken);
    }
    setAuthState('authenticated');
    performSync(true).catch(() => {});
    showToast(`Welcome back, ${username}!`);
  };

  // Auto-complete Google Login if user returned via OAuth redirect (User App only)
  useEffect(() => {
    if (isDedicatedAdminEntry) return;
    let active = true;
    checkRedirectAuthResult().then(async (userCred) => {
      if (!active || !userCred || !userCred.user) return;
      const fbUser = userCred.user;
      if (!fbUser.email) return;
      try {
        await syncUserToFirestore(fbUser);
        const idToken = await fbUser.getIdToken();
        const res = await loginWithGoogleApi({
          googleId: fbUser.uid,
          email: fbUser.email,
          name: fbUser.displayName || fbUser.email.split('@')[0],
          avatar: fbUser.photoURL || '',
          idToken,
        });
        if (active && res.success && res.user) {
          handleLogin(
            res.user.username || fbUser.displayName || fbUser.email.split('@')[0],
            fbUser.email,
            fbUser.photoURL || undefined,
            'google',
            res.user.id,
            (res.user as any).freeFireUid || '',
            (res.user as any).freeFireIgn || '',
            typeof res.user.balance === 'number' ? res.user.balance : undefined,
            typeof (res.user as any).diamondBalance === 'number' ? (res.user as any).diamondBalance : undefined
          );
        }
      } catch (err) {
        console.warn('Google redirect sign-in auto-handler:', err);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSignUp = (userData: { username: string; email: string; phone: string; avatar?: string; authProvider?: 'password' | 'google'; id?: string }) => {
    syncEpochRef.current += 1;
    advanceFcmAuthEpoch();
    setTransactions([]);
    clearTransactionAndOrderCaches(typeof localStorage !== 'undefined' ? localStorage : null);
    const updated: User = {
      ...INITIAL_USER,
      ...(userData.id ? { id: userData.id } : {}),
      username: userData.username,
      email: userData.email,
      phone: userData.phone,
      freeFireUid: '', // Fresh account starts with unassigned UID
      freeFireIgn: '', // Fresh account starts with unassigned IGN
      balance: 0, // Directive 2.C: Bonus = 0
      diamondBalance: 0,
      matchesJoined: 0,
      totalWon: 0,
      ...(userData.avatar ? { avatar: userData.avatar } : {}),
      authProvider: userData.authProvider || 'password',
      isGuest: false,
    };
    userRef.current = updated;
    setUser(updated);
    try {
      localStorage.setItem('ff_tournament_user', JSON.stringify(updated));
    } catch {}
    const currentToken = getUserToken();
    if (currentToken && currentToken.startsWith('usr_')) {
      setUserToken(currentToken);
    }
    setAuthState('authenticated');
    performSync(true).catch(() => {});
    showToast(`স্বাগতম, ${userData.username}! একাউন্ট সফলভাবে তৈরি হয়েছে।`);
  };

  const handleLogout = async () => {
    const tokenToRevoke = getUserToken();
    let fcmTokenToUnregister: string | null = null;
    try {
      if (typeof localStorage !== 'undefined') {
        fcmTokenToUnregister = localStorage.getItem('bd_esports_fcm_token');
        localStorage.removeItem('bd_esports_fcm_token');
      }
    } catch {}

    syncEpochRef.current += 1;
    advanceFcmAuthEpoch();
    setTransactions([]);
    const guestState: User = { ...GUEST_USER, balance: 0, diamondBalance: 0, isGuest: true };
    userRef.current = guestState;
    setUser(guestState);
    setAuthState('login');
    clearClientSessionCaches(typeof localStorage !== 'undefined' ? localStorage : null);
    clearUserToken();
    showToast('সফলভাবে লগআউট করা হয়েছে।');

    try {
      if (fcmTokenToUnregister) {
        await unregisterFcmTokenRemote(fcmTokenToUnregister, {
          audience: 'user',
          authToken: tokenToRevoke || undefined,
        }).catch(() => {});
      }
      await logoutUserApi({
        token: tokenToRevoke,
        clearLocalStorage: false,
      }).catch(() => {});
    } catch {}
  };

  const recordUserNotification = (notif: AppNotification, fireDeviceAlert = true) => {
    setNotifications((prev) => {
      const filtered = prev.filter((n) => n && n.id !== notif.id);
      const updated = [notif, ...filtered];
      try {
        localStorage.setItem('ff_app_notifications', JSON.stringify(updated));
        localStorage.setItem('bd_esports_notifications', JSON.stringify(updated));
      } catch {}
      return updated;
    });
    setActivePushNotification(notif);
    if (fireDeviceAlert && (isUserPreviewUrl() || (activePreviewPanelRef.current === 'user' && !checkIsAdminRoute()))) {
      try {
        localStorage.setItem('bd_esports_last_pushed_notif_id', String(notif.id));
      } catch {}
      sendSystemDeviceNotification(
        notif.title,
        notif.message,
        String(notif.id),
        notif.linkTab || 'play',
        { category: notif.category }
      );
    }
  };

  // Match Join Handler (Authoritative Server API - Solo & Duo support)
  const handleConfirmJoinMatch = async (
    matchId: string,
    slot: number,
    ign: string,
    uid: string,
    entryMode: 'Solo' | 'Duo' = 'Solo',
    ign2?: string,
    uid2?: string
  ) => {
    const targetMatch = matches.find((m) => m.id === matchId);
    if (!targetMatch) {
      showToast('ম্যাচটি পাওয়া যায়নি!');
      return;
    }

    const isDuo = entryMode === 'Duo';
    const totalFee = isDuo ? (targetMatch.entryFee || 0) * 2 : (targetMatch.entryFee || 0);

    try {
      const res = await joinMatchApi(matchId, slot, ign, uid, entryMode, ign2, uid2);
      if (!res.success) {
        showToast(res.error || 'ম্যাচে জয়েন করতে ব্যর্থ হয়েছে!');
        return;
      }

      // If server returned the updated match, update state with authoritative server data
      if (res.match) {
        setMatches((prev) => prev.map((m) => (m.id === matchId ? res.match! : m)));
      } else {
        const refreshed = await fetchRemoteMatches();
        if (refreshed) setMatches(refreshed);
      }

      setUser((prev) => {
        const authoritativeBalance =
          typeof res.balance === 'number'
            ? res.balance
            : Math.max(0, prev.balance - totalFee);
        const updated = {
          ...prev,
          balance: authoritativeBalance,
          matchesJoined: prev.matchesJoined + (isDuo ? 2 : 1),
          freeFireIgn: ign,
          freeFireUid: uid,
        };
        localStorage.setItem('ff_tournament_user', JSON.stringify(updated));
        return updated;
      });

      const joinNotif: AppNotification = res.notification || {
        id: `NOTIF-JOIN-${matchId}-${user.id}-${slot}`,
        userId: user.id,
        matchId,
        title: isDuo ? `🎮 Duo ম্যাচে জয়েন সফল হয়েছে!` : `🎮 ম্যাচে জয়েন সফল হয়েছে! (Slot #${slot})`,
        message: isDuo
          ? `আপনি "${targetMatch.title}" ম্যাচে Duo হিসেবে জয়েন করেছেন (Player 1: ${ign}, Player 2: ${ign2 || 'Partner'}, ফি: ৳${totalFee})। সময়: ${targetMatch.scheduleTime || 'শীঘ্রই'}।`
          : `আপনি "${targetMatch.title}" ম্যাচে সফলভাবে জয়েন করেছেন (IGN: ${ign}, স্লট #${slot}${totalFee > 0 ? `, ফি: ৳${totalFee}` : ', ফ্রি ম্যাচ'})। সময়: ${targetMatch.scheduleTime || 'শীঘ্রই'}।`,
        timestamp: 'just now',
        read: false,
        category: 'match',
        linkTab: 'my_matches',
      };
      recordUserNotification(joinNotif, true);

      await performSync(true);

      showToast(res.message || (isDuo ? 'Duo রেজিস্ট্রেশন সফল হয়েছে!' : `Successfully joined Match Slot #${slot}! Check "My Matches" for Room ID.`));
    } catch (err) {
      showToast('সার্ভার ত্রুটি, অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
    }
  };

  // User Cancel/Leave Match Handler (Secure server-authoritative flow)
  const handleUserLeaveMatch = async (matchId: string) => {
    const targetMatch = matches.find((m) => m.id === matchId);
    if (!targetMatch) return;

    try {
      const res = await leaveMatchApi(matchId);
      if (!res.success) {
        showToast(res.error || 'ম্যাচ রেজিস্ট্রেশন বাতিল করতে ব্যর্থ হয়েছে!');
        return;
      }

      // If server returned the updated match, update state with authoritative server data
      if (res.match) {
        setMatches((prev) => prev.map((m) => (m.id === matchId ? res.match! : m)));
      } else {
        const refreshed = await fetchRemoteMatches();
        if (refreshed) setMatches(refreshed);
      }

      setUser((prev) => ({
        ...prev,
        matchesJoined: Math.max(0, prev.matchesJoined - 1),
      }));

      const leaveNotif: AppNotification = res.notification || {
        id: `NOTIF-LEAVE-${matchId}-${user.id}-${Date.now()}`,
        userId: user.id,
        matchId,
        title: `⚠️ ম্যাচ রেজিস্ট্রেশন বাতিল করা হয়েছে`,
        message: `আপনি "${targetMatch.title}" ম্যাচ থেকে লিভ নিয়েছেন।${targetMatch.entryFee > 0 ? ` এন্ট্রি ফি ৳${targetMatch.entryFee} রিফান্ড রিকোয়েস্ট হিসেবে ওয়ালেটে পেন্ডিং রয়েছে।` : ''}`,
        timestamp: 'just now',
        read: false,
        category: 'match',
        linkTab: 'my_matches',
      };
      recordUserNotification(leaveNotif, true);

      // Force refresh data to sync transactions list containing the refund txn
      await performSync(true);

      showToast(targetMatch.entryFee > 0 
        ? `ম্যাচ রেজিস্ট্রেশন বাতিল হয়েছে। ফি রিফান্ড পেন্ডিং হিসেবে জমা হয়েছে (এডমিন রিভিউ করবেন)।`
        : `ম্যাচ রেজিস্ট্রেশন বাতিল হয়েছে।`);
    } catch (err) {
      showToast('সার্ভার ত্রুটি, অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
    }
  };

  // Real Deposit Handler (Supports SMS Webhook Auto-Verification in 'instant' mode & Safe Admin Review, separated by Tournament vs Diamond module)
  const handleDeposit = async (
    amount: number,
    method: 'bKash' | 'Nagad' | 'Rocket' | 'Upay',
    sender: string,
    trxId: string,
    walletModule: 'tournament' | 'diamond' = 'tournament'
  ): Promise<{ success: boolean; error?: string; autoApproved?: boolean; status?: string }> => {
    const cleanTrx = trxId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const canonicalTrx = cleanTrx.replace(/[^A-Z0-9]/g, '');
    const isDiamond = walletModule === 'diamond';

    // Anti-Hacking: Canonical Duplicate TrxID Check on client
    if (
      canonicalTrx &&
      (transactions || []).some(
        (t) => t.trxId && String(t.trxId).trim().toUpperCase().replace(/[^A-Z0-9]/g, '') === canonicalTrx
      )
    ) {
      const dupErr = '⚠️ এই TrxID ইতিপূর্বে ব্যবহার করা হয়েছে! একই TrxID দ্বিতীয়বার ব্যবহার করা যাবে না।';
      showToast(dupErr);
      return { success: false, error: dupErr };
    }

    const newTxnId = `TXN-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
    const isInstantMode = appSettings?.depositMode === 'instant';

    const nowTs = Date.now();
    const newTxn: Transaction = {
      id: newTxnId,
      type: 'deposit',
      walletModule,
      method,
      amount,
      senderNumber: sender,
      trxId: cleanTrx,
      canonicalTrxId: canonicalTrx,
      userId: user.id,
      userPhone: user.phone || sender,
      userName: user.username,
      status: 'pending',
      date: new Date(nowTs).toLocaleString(),
      createdAt: nowTs,
      updatedAt: nowTs,
      description: isDiamond
        ? isInstantMode
          ? `Diamond Shop Deposit via ${method} (TrxID: ${cleanTrx}) - Auto SMS Verification`
          : `Diamond Shop Deposit via ${method} (TrxID: ${cleanTrx}) - Pending Admin Review`
        : isInstantMode
        ? `Deposit Request via ${method} (TrxID: ${cleanTrx}) - Auto SMS Verification`
        : `Deposit Request via ${method} (TrxID: ${cleanTrx}) - Pending Admin Review`,
    };

    try {
      const res = await saveTransactionRemote(newTxn);
      if (!res.success) {
        const errMsg = res.error || 'ডিপোজিট রিকোয়েস্ট পাঠাতে ব্যর্থ হয়েছে!';
        showToast(errMsg);
        return { success: false, error: errMsg };
      }

      const savedTxn = res.transaction || newTxn;
      const isAutoApproved = Boolean(res.autoApproved || savedTxn.status === 'approved');

      if (typeof res.balance === 'number' || typeof res.diamondBalance === 'number') {
        setUser((prev) => {
          const nextUser = {
            ...prev,
            balance: typeof res.balance === 'number' ? res.balance : prev.balance,
            diamondBalance: typeof res.diamondBalance === 'number' ? res.diamondBalance : (prev.diamondBalance ?? 0),
          };
          try {
            localStorage.setItem('ff_tournament_user', JSON.stringify(nextUser));
          } catch {}
          return nextUser;
        });
      }

      const walletLabel = isDiamond ? 'ডায়মন্ড ওয়ালেটে' : 'ওয়ালেটে';
      if (isAutoApproved) {
        showToast(`⚡ অটো ভেরিফায়েড! আপনার ${walletLabel} ৳${amount} টাকা যোগ হয়েছে!`);
      } else if (savedTxn.smsVerificationStatus === 'awaiting_sms') {
        showToast(`⏳ ৳${amount} টাকা জমা হয়েছে! পেমেন্ট SMS ম্যাচ হওয়া মাত্রই অটোমেটিক যোগ হবে।`);
      } else {
        showToast(`⏳ ৳${amount} টাকা ডিপোজিট রিকোয়েস্ট জমা হয়েছে! এডমিন TrxID যাচাই করে ব্যালেন্স যোগ করবেন।`);
      }

      setTransactions((prev) => sortTransactionsDesc([savedTxn, ...prev.filter((t) => t.id !== savedTxn.id)]));

      const autoNotif: AppNotification = res.notification || {
        id: `NOTIF-TXN-${newTxnId}`,
        userId: user.id,
        title: isAutoApproved
          ? `⚡ অটো ভেরিফায়েড! ${walletLabel} ৳${amount} যোগ হয়েছে`
          : `⏳ ৳${amount} ${isDiamond ? 'ডায়মন্ড ' : ''}অ্যাড মানি রিকোয়েস্ট জমা হয়েছে`,
        message: isAutoApproved
          ? `আপনার ${method} (${sender}) পেমেন্ট (TrxID: ${cleanTrx}) স্বয়ংক্রিয়ভাবে যাচাই হয়ে ৳${amount} ${walletLabel} যোগ হয়েছে!`
          : `আপনার ${method} (${sender}) থেকে পাঠানো ৳${amount} টাকা ${isDiamond ? 'ডায়মন্ড ' : ''}অ্যাড মানি রিকোয়েস্ট সাবমিট হয়েছে (TrxID: ${cleanTrx})।`,
        timestamp: 'just now',
        read: false,
        category: 'deposit',
        linkTab: isDiamond ? 'diamond_wallet' : 'wallet',
      };
      recordUserNotification(autoNotif, true);
      performSync(true).catch(() => {});
      return { success: true, autoApproved: isAutoApproved, status: savedTxn.status };
    } catch {
      const netErr = 'সার্ভার ত্রুটি, অনুগ্রহ করে পুনরায় চেষ্টা করুন।';
      showToast(netErr);
      return { success: false, error: netErr };
    }
  };

  // Real Withdraw Handler (server-confirmed balance hold & sends request to Admin for payout)
  const handleWithdraw = async (
    amount: number,
    method: 'bKash' | 'Nagad' | 'Rocket',
    receiver: string
  ): Promise<{ success: boolean; error?: string }> => {
    if (amount < 100 || amount > 200) {
      const limErr = '⚠️ ১ দিনে সর্বনিম্ন ১০০ এবং সর্বোচ্চ ২০০ টাকা উইথড্র দেওয়া যাবে!';
      showToast(limErr);
      return { success: false, error: limErr };
    }
    if (amount > user.balance) {
      const balErr = `⚠️ অপর্যাপ্ত ব্যালেন্স! আপনার বর্তমান ব্যালেন্স ৳${user.balance}`;
      showToast(balErr);
      return { success: false, error: balErr };
    }

    const payoutTxnId = `TXN-W${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
    const nowTs = Date.now();
    const newTxn: Transaction = {
      id: payoutTxnId,
      type: 'withdraw',
      method,
      amount,
      senderNumber: receiver,
      userId: user.id,
      userPhone: user.phone || receiver,
      userName: user.username,
      status: 'pending', // Withdraws require Admin payout & approval
      date: new Date(nowTs).toLocaleString(),
      createdAt: nowTs,
      updatedAt: nowTs,
      description: `Cashout Request to ${method} (${receiver}) - Pending Payout`,
    };

    try {
      const res = await saveTransactionRemote(newTxn);
      if (!res.success) {
        const errMsg = res.error || 'উইথড্র রিকোয়েস্ট পাঠাতে ব্যর্থ হয়েছে!';
        showToast(errMsg);
        return { success: false, error: errMsg };
      }

      const savedTxn = res.transaction || newTxn;
      setUser((prev) => ({
        ...prev,
        balance: typeof res.balance === 'number' ? res.balance : Math.max(0, prev.balance - amount),
      }));
      setTransactions((prev) => sortTransactionsDesc([savedTxn, ...prev.filter((t) => t.id !== savedTxn.id)]));

      const autoNotif: AppNotification = res.notification || {
        id: `NOTIF-TXN-${payoutTxnId}`,
        userId: user.id,
        title: `⏳ ৳${amount} টাকা উইথড্র রিকোয়েস্ট পেন্ডিং`,
        message: `আপনার ${method} (${receiver}) নম্বরে ৳${amount} টাকা ক্যাশআউট রিকোয়েস্ট জমা হয়েছে। এডমিন অতি শীঘ্রই টাকা সেন্ড করবেন।`,
        timestamp: 'just now',
        read: false,
        category: 'deposit',
        linkTab: 'wallet',
      };
      recordUserNotification(autoNotif, true);

      performSync(true).catch(() => {});
      window.dispatchEvent(new Event('appDataUpdated'));

      showToast(`⚡ ৳${amount} টাকা উইথড্র রিকোয়েস্ট জমা হয়েছে! এডমিন আপনার ${method} নম্বরে টাকা পাঠাবেন।`);
      return { success: true };
    } catch {
      const netErr = 'সার্ভার ত্রুটি, অনুগ্রহ করে পুনরায় চেষ্টা করুন।';
      showToast(netErr);
      return { success: false, error: netErr };
    }
  };

  // Shop Top-up Order Handler (Strictly Server-Authoritative via /api/topup/order)
  const handleSuccessShopOrder = async (
    item: TopupPackage,
    uid: string,
    deliveredCode?: string,
    _costInfo?: string,
    _paymentMethod: string = 'MS Wallet',
    passedOrderId?: string,
    createdTxn?: Transaction
  ) => {
    if (!passedOrderId || !createdTxn || !createdTxn.id) {
      showToast('❌ অর্ডার ভেরিফিকেশন ব্যর্থ হয়েছে! শুধুমাত্র সার্ভার ভেরিফাইড অর্ডার গ্রহণযোগ্য।');
      return;
    }

    const activeUser = userRef.current;
    const activeToken = getUserToken();
    const hasValidToken = Boolean(activeToken && activeToken.startsWith('usr_'));
    const isGuestSession = Boolean(
      !hasValidToken || activeUser.isGuest || !isValidAdminTargetUserId(activeUser.id)
    );
    const onAdminView = !isUserPreviewUrl() && (checkIsAdminRoute() || activePreviewPanelRef.current === 'admin');
    const txnOwner = typeof createdTxn.userId === 'string' ? createdTxn.userId.trim() : '';

    if (!isGuestSession) {
      if (!txnOwner || txnOwner !== String(activeUser.id).trim()) {
        showToast('❌ অর্ডার ওনারশিপ যাচাই ব্যর্থ হয়েছে!');
        return;
      }
    } else if (txnOwner && txnOwner !== 'guest' && !txnOwner.startsWith('usr_direct_')) {
      showToast('❌ অর্ডার ওনারশিপ যাচাই ব্যর্থ হয়েছে!');
      return;
    }

    trackTopupOrderId(passedOrderId);
    if (createdTxn.id) trackTopupOrderId(createdTxn.id);

    const trackedOrderIds = getTrackedGuestOrderIdsSet(
      typeof localStorage !== 'undefined' ? localStorage : null
    );
    trackedOrderIds.add(passedOrderId);
    if (createdTxn.id) trackedOrderIds.add(createdTxn.id);

    const resolvedTxn: Transaction = createdTxn;

    try {
      const rawLocal = localStorage.getItem('bd_esports_my_local_orders');
      const prevLocal: Transaction[] = rawLocal ? JSON.parse(rawLocal) : [];
      const ownedLocal = Array.isArray(prevLocal)
        ? filterOwnedLocalOrders(prevLocal, {
            activeUserId: isGuestSession ? 'guest' : activeUser.id,
            isGuest: isGuestSession,
            trackedOrderIds,
          })
        : [];
      const deduped = [
        resolvedTxn,
        ...ownedLocal.filter((t) => t.id !== resolvedTxn.id && t.orderId !== passedOrderId),
      ].slice(0, 50);
      localStorage.setItem('bd_esports_my_local_orders', JSON.stringify(deduped));
    } catch {}

    setTransactions((prev) => {
      const next = [resolvedTxn, ...prev.filter((t) => t.id !== resolvedTxn.id && t.orderId !== passedOrderId)];
      try {
        if (isGuestSession) {
          localStorage.removeItem('ff_tournament_transactions');
        } else {
          writeScopedUserTransactionCache({
            transactions: next,
            activeUserId: activeUser.id,
            isGuest: false,
            activeToken,
            onAdminView,
            storage: typeof localStorage !== 'undefined' ? localStorage : null,
          });
        }
      } catch {}
      return next;
    });

    const shopNotif: AppNotification = {
      id: `NOTIF-ORDER-${passedOrderId}`,
      userId: isGuestSession ? undefined : activeUser.id,
      title: deliveredCode
        ? `⚡ ${item.name} টপ-আপ সফল হয়েছে!`
        : `⏳ ${item.name} অর্ডার জমা হয়েছে! (ID: ${passedOrderId})`,
      message: deliveredCode
        ? `আপনার Player ID: ${uid}-এ ${item.name} ভল্ট থেকে অটো-ডেলিভার্ড হয়েছে! আপনার অর্ডার হিস্টোরি থেকে কোডটি সংগ্রহ করুন।`
        : `আপনার ${item.name} অর্ডারটি পেন্ডিং রয়েছে। এডমিন অতি শীঘ্রই প্রসেস করবেন।`,
      timestamp: 'just now',
      read: false,
      category: 'shop',
      linkTab: 'shop',
    };
    recordUserNotification(shopNotif, true);

    await performSync(true);
    if (deliveredCode) {
      showToast(`⚡ ${item.name} ভল্ট থেকে অটো-ডেলিভার্ড হয়েছে! (PIN: ${deliveredCode})`);
    } else {
      showToast(`⏳ ${item.name} অর্ডার জমা হয়েছে! (Order ID: ${passedOrderId}) এডমিন দ্রুত ডায়মন্ড সেন্ড করবেন।`);
    }
  };

  // Admin Match Operations
  const handleAddMatch = (newMatch: Match) => {
    const updated = normalizeMatchSlots([newMatch, ...matches]);
    setMatches(updated);
    localStorage.setItem('ff_tournament_matches', JSON.stringify(updated));
    syncMatchesToServer(updated);
  };

  const handleUpdateMatch = (updatedMatch: Match) => {
    const existingMatch = matches.find((m) => m.id === updatedMatch.id);
    const newRoomId = (updatedMatch.roomId || '').trim();
    const oldRoomId = (existingMatch?.roomId || '').trim();

    const updated = normalizeMatchSlots(matches.map((m) => (m.id === updatedMatch.id ? updatedMatch : m)));
    setMatches(updated);
    localStorage.setItem('ff_tournament_matches', JSON.stringify(updated));
    updateMatchRemote(updatedMatch);
    syncMatchesToServer(updated);

    if (newRoomId && newRoomId !== oldRoomId) {
      const roomNotif: AppNotification = {
        id: `NOTIF-ROOM-${updatedMatch.id}-${newRoomId}`,
        title: `🔑 রুম আইডি ও পাসওয়ার্ড দেওয়া হয়েছে! (${updatedMatch.title})`,
        message: `"${updatedMatch.title}" ম্যাচের Room ID: ${newRoomId}${updatedMatch.roomPass ? ` | Pass: ${updatedMatch.roomPass}` : ''} দেওয়া হয়েছে! এখনই My Matches থেকে গেমে জয়েন করুন।`,
        timestamp: 'just now',
        read: false,
        category: 'room',
        linkTab: 'my_matches',
        matchId: updatedMatch.id,
      };
      recordUserNotification(roomNotif, false);
    }
  };

  const handleDeleteMatch = async (matchId: string) => {
    const targetMatch = matches.find((m) => m.id === matchId);
    const hasJoinedPlayers = Boolean(targetMatch && (targetMatch.joinedPlayers || []).length > 0);
    const entryFee = Number(targetMatch?.entryFee || 0);

    if (targetMatch && hasJoinedPlayers && entryFee > 0 && targetMatch.status !== 'cancelled' && targetMatch.matchLifecycleStatus !== 'CANCELLED') {
      const cancelRes = await cancelMatchAdmin(matchId, {
        reason: 'এডমিন কর্তৃক ম্যাচ ডিলিট ও রিফান্ড করা হয়েছে',
        refundImmediately: true,
      });
      if (!cancelRes.success) {
        showToast(`❌ ম্যাচ ডিলিট ব্যর্থ: রিফান্ড সম্পন্ন হয়নি (${cancelRes.error || 'সার্ভার ত্রুটি'})।`);
        return;
      }
    }

    const deletedOk = await deleteMatchRemote(matchId);
    if (!deletedOk) {
      showToast('❌ সার্ভার থেকে ম্যাচ ডিলিট করা যায়নি! পুনরায় চেষ্টা করুন।');
      return;
    }

    const updated = matches.filter((m) => m.id !== matchId);
    setMatches(updated);
    localStorage.setItem('ff_tournament_matches', JSON.stringify(updated));
    await performSync(true);
    showToast('🗑️ ম্যাচটি রিফান্ডসহ সফলভাবে ডিলিট করা হয়েছে!');
  };

  const handleMoveMatchUp = (index: number) => {
    if (index <= 0) return;
    const copy = [...matches];
    const temp = copy[index];
    copy[index] = copy[index - 1];
    copy[index - 1] = temp;
    setMatches(copy);
    syncMatchesToServer(copy);
  };

  const handleMoveMatchDown = (index: number) => {
    if (index >= matches.length - 1) return;
    const copy = [...matches];
    const temp = copy[index];
    copy[index] = copy[index + 1];
    copy[index + 1] = temp;
    setMatches(copy);
    syncMatchesToServer(copy);
  };

  const handleApproveTransaction = async (txnId: string, deliveredCode?: string): Promise<boolean> => {
    const target = transactions.find((t) => t.id === txnId);
    if (!target) {
      showToast('❌ অনুমোদনের জন্য লেনদেনটি খুঁজে পাওয়া যায়নি!');
      return false;
    }

    const targetCheck = resolveExplicitAdminTargetUserId(target.userId);
    if (!targetCheck.valid) {
      showToast(targetCheck.error);
      return false;
    }

    const isDiamondTarget = target.walletModule === 'diamond';
    const cleanDeliveredCode = typeof deliveredCode === 'string' && deliveredCode.trim().length > 0 ? deliveredCode.trim() : undefined;
    const res = await updateTransactionStatusRemote(txnId, 'approved', cleanDeliveredCode);
    if (!res.success) {
      showToast(res.error || '❌ সার্ভারে অনুমোদন ব্যর্থ হয়েছে! অ্যাডমিন পিন আনলক ও ইন্টারনেট চেক করুন।');
      return false;
    }

    const nowTs = Date.now();
    const serverTxn = res.transaction;
    const canApplyToCurrentUser = shouldApplyAdminActionToLocalUser({
      targetUserId: targetCheck.userId,
      activeUser: userRef.current,
      activeToken: getUserToken(),
      serverTxnUserId: serverTxn?.userId,
    });

    // Apply authoritative server balances ONLY when explicitly verified to belong to active logged-in user
    if (canApplyToCurrentUser && (typeof res.balance === 'number' || typeof res.diamondBalance === 'number')) {
      setUser((prev) => {
        if (prev.isGuest || String(prev.id).trim() !== targetCheck.userId) return prev;
        const nextUser = {
          ...prev,
          balance: typeof res.balance === 'number' ? res.balance : prev.balance,
          diamondBalance: typeof res.diamondBalance === 'number' ? res.diamondBalance : (prev.diamondBalance ?? 0),
        };
        userRef.current = nextUser;
        try {
          localStorage.setItem('ff_tournament_user', JSON.stringify(nextUser));
        } catch {}
        return nextUser;
      });
    }

    const onAdminView = !isUserPreviewUrl() && (checkIsAdminRoute() || activePreviewPanelRef.current === 'admin');
    setTransactions((prev) => {
      const next = prev.map((t) =>
        t.id === txnId
          ? {
              ...t,
              ...(serverTxn || {}),
              status: 'approved' as const,
              updatedAt: serverTxn?.updatedAt || nowTs,
              ...(cleanDeliveredCode ? { deliveredCode: cleanDeliveredCode } : {}),
            }
          : t
      );
      try {
        writeScopedUserTransactionCache({
          transactions: next,
          activeUserId: userRef.current.id,
          isGuest: Boolean(userRef.current.isGuest),
          activeToken: getUserToken(),
          onAdminView,
          storage: typeof localStorage !== 'undefined' ? localStorage : null,
        });
        if (canApplyToCurrentUser) {
          const rawLocal = localStorage.getItem('bd_esports_my_local_orders');
          if (rawLocal) {
            const parsedLocal: Transaction[] = JSON.parse(rawLocal);
            if (Array.isArray(parsedLocal)) {
              const ownedLocal = filterStrictlyOwnedUserTransactions(parsedLocal, targetCheck.userId);
              const updatedLocal = ownedLocal.map((t) =>
                t.id === txnId || (target.orderId && t.orderId === target.orderId)
                  ? {
                      ...t,
                      ...(serverTxn || {}),
                      status: 'approved' as const,
                      updatedAt: serverTxn?.updatedAt || nowTs,
                      ...(cleanDeliveredCode ? { deliveredCode: cleanDeliveredCode } : {}),
                    }
                  : t
              );
              localStorage.setItem('bd_esports_my_local_orders', JSON.stringify(updatedLocal));
            }
          }
        }
      } catch {}
      return next;
    });

    performSync(true).catch(() => {});
    window.dispatchEvent(new Event('appDataUpdated'));

    const notifId = `NOTIF-TXN-${txnId}-approved`;
    if (target.type === 'deposit') {
      showToast(`✅ Deposit of ৳${target.amount} approved! ৳${target.amount} added to ${isDiamondTarget ? 'Diamond' : 'Tournament'} wallet.`);
      const autoNotif: AppNotification = {
        id: notifId,
        userId: targetCheck.userId,
        title: `💰 ${isDiamondTarget ? 'ডায়মন্ড ' : ''}অ্যাড মানি সফল হয়েছে! (+৳${target.amount} ${target.method || 'bKash'})`,
        message: isDiamondTarget
          ? `আপনার ৳${target.amount} টাকা ডিপোজিট ভেরিফাই করা হয়েছে এবং ডায়মন্ড ওয়ালেটে যোগ হয়েছে। এখনই শপ থেকে টপ-আপ অর্ডার করুন!`
          : `আপনার ৳${target.amount} টাকা ডিপোজিট ভেরিফাই করা হয়েছে এবং ওয়ালেটে যোগ হয়েছে। এখনই টুর্নামেন্টে জয়েন করুন!`,
        timestamp: 'just now',
        read: false,
        category: 'deposit',
        linkTab: isDiamondTarget ? 'diamond_wallet' : 'wallet',
      };
      recordUserNotification(autoNotif, false);
    } else if (target.type === 'topup_purchase') {
      showToast(`✅ Top-Up Order "${target.packageName || 'Order'}" approved & completed!`);
      const autoNotif: AppNotification = {
        id: notifId,
        userId: targetCheck.userId,
        title: `💎 ডায়মন্ড টপ-আপ সম্পন্ন হয়েছে! (${target.packageName || 'Top-Up'})`,
        message: `আপনার ${target.packageName || 'ডায়মন্ড'} অর্ডারটি (ID: ${target.targetUid || target.orderId || 'N/A'}) সফলভাবে ডেলিভারি করা হয়েছে! শপ অর্ডার হিস্টোরি চেক করুন।`,
        timestamp: 'just now',
        read: false,
        category: 'shop',
        linkTab: 'shop',
      };
      recordUserNotification(autoNotif, false);
    } else {
      showToast(`✅ Withdrawal of ৳${target.amount} approved & recorded as paid!`);
      const autoNotif: AppNotification = {
        id: notifId,
        userId: targetCheck.userId,
        title: `🎉 উইথড্র পরিশোধ করা হয়েছে! (৳${target.amount} ${target.method || 'bKash'})`,
        message: `আপনার ৳${target.amount} টাকা উইথড্র সফলভাবে পরিশোধ করা হয়েছে। ${target.method || 'bKash'} (${target.senderNumber || ''}) চেক করুন!`,
        timestamp: 'just now',
        read: false,
        category: 'deposit',
        linkTab: isDiamondTarget ? 'diamond_wallet' : 'wallet',
      };
      recordUserNotification(autoNotif, false);
    }
    return true;
  };

  const handleRejectTransaction = async (txnId: string): Promise<boolean> => {
    const target = transactions.find((t) => t.id === txnId);
    if (!target) {
      showToast('❌ বাতিল করার জন্য লেনদেনটি খুঁজে পাওয়া যায়নি!');
      return false;
    }

    const targetCheck = resolveExplicitAdminTargetUserId(target.userId);
    if (!targetCheck.valid) {
      showToast(targetCheck.error);
      return false;
    }

    const isDiamondTarget = target.walletModule === 'diamond';
    const res = await updateTransactionStatusRemote(txnId, 'rejected');
    if (!res.success) {
      showToast(res.error || '❌ সার্ভারে বাতিল/রিজেক্ট ব্যর্থ হয়েছে! অ্যাডমিন পিন আনলক ও ইন্টারনেট চেক করুন।');
      return false;
    }

    const nowTs = Date.now();
    const serverTxn = res.transaction;
    const canApplyToCurrentUser = shouldApplyAdminActionToLocalUser({
      targetUserId: targetCheck.userId,
      activeUser: userRef.current,
      activeToken: getUserToken(),
      serverTxnUserId: serverTxn?.userId,
    });

    if (canApplyToCurrentUser && (typeof res.balance === 'number' || typeof res.diamondBalance === 'number')) {
      setUser((prev) => {
        if (prev.isGuest || String(prev.id).trim() !== targetCheck.userId) return prev;
        const nextUser = {
          ...prev,
          balance: typeof res.balance === 'number' ? res.balance : prev.balance,
          diamondBalance: typeof res.diamondBalance === 'number' ? res.diamondBalance : (prev.diamondBalance ?? 0),
        };
        userRef.current = nextUser;
        try {
          localStorage.setItem('ff_tournament_user', JSON.stringify(nextUser));
        } catch {}
        return nextUser;
      });
    }

    const onAdminView = !isUserPreviewUrl() && (checkIsAdminRoute() || activePreviewPanelRef.current === 'admin');
    setTransactions((prev) => {
      const next = prev.map((t) =>
        t.id === txnId
          ? {
              ...t,
              ...(serverTxn || {}),
              status: 'rejected' as const,
              updatedAt: serverTxn?.updatedAt || nowTs,
              isFraudRevoked: target.type === 'deposit',
            }
          : t
      );
      try {
        writeScopedUserTransactionCache({
          transactions: next,
          activeUserId: userRef.current.id,
          isGuest: Boolean(userRef.current.isGuest),
          activeToken: getUserToken(),
          onAdminView,
          storage: typeof localStorage !== 'undefined' ? localStorage : null,
        });
        if (canApplyToCurrentUser) {
          const rawLocal = localStorage.getItem('bd_esports_my_local_orders');
          if (rawLocal) {
            const parsedLocal: Transaction[] = JSON.parse(rawLocal);
            if (Array.isArray(parsedLocal)) {
              const ownedLocal = filterStrictlyOwnedUserTransactions(parsedLocal, targetCheck.userId);
              const updatedLocal = ownedLocal.map((t) =>
                t.id === txnId || (target.orderId && t.orderId === target.orderId)
                  ? { ...t, ...(serverTxn || {}), status: 'rejected' as const, updatedAt: serverTxn?.updatedAt || nowTs }
                  : t
              );
              localStorage.setItem('bd_esports_my_local_orders', JSON.stringify(updatedLocal));
            }
          }
        }
      } catch {}
      return next;
    });

    performSync(true).catch(() => {});
    window.dispatchEvent(new Event('appDataUpdated'));

    const notifId = `NOTIF-TXN-${txnId}-rejected`;
    if (target.type === 'withdraw') {
      showToast(`❌ Withdrawal rejected & ৳${target.amount} refunded to user ${isDiamondTarget ? 'Diamond' : 'Tournament'} wallet.`);
      recordUserNotification({
        id: notifId,
        userId: targetCheck.userId,
        title: `↩️ উইথড্র বাতিল ও ব্যালেন্স রিফান্ড (৳${target.amount})`,
        message: isDiamondTarget
          ? `আপনার ৳${target.amount} টাকা রিকোয়েস্ট বাতিল করা হয়েছে এবং ডায়মন্ড ওয়ালেটে রিফান্ড করা হয়েছে।`
          : `আপনার ৳${target.amount} টাকা উইথড্র রিকোয়েস্ট বাতিল করা হয়েছে এবং টাকা আপনার ওয়ালেটে রিফান্ড করা হয়েছে।`,
        timestamp: 'just now',
        read: false,
        category: 'deposit',
        linkTab: isDiamondTarget ? 'diamond_wallet' : 'wallet',
      }, false);
    } else if (target.type === 'topup_purchase') {
      const isWalletOrder = !target.paymentMethod || String(target.paymentMethod).toLowerCase() === 'wallet';
      showToast(
        isWalletOrder
          ? `❌ Top-Up Order rejected & ৳${target.amount} refunded to user Diamond wallet.`
          : `❌ Direct Pay Top-Up Order rejected.`
      );
      recordUserNotification({
        id: notifId,
        userId: targetCheck.userId,
        title: isWalletOrder
          ? `↩️ টপ-আপ অর্ডার বাতিল ও রিফান্ড (${target.packageName || 'Top-Up'})`
          : `❌ টপ-আপ অর্ডার বাতিল (${target.packageName || 'Top-Up'})`,
        message: isWalletOrder
          ? `আপনার ${target.packageName || 'ডায়মন্ড'} অর্ডারটি বাতিল করা হয়েছে এবং ৳${target.amount} আপনার ডায়মন্ড ওয়ালেটে রিফান্ড হয়েছে।`
          : `আপনার ${target.packageName || 'ডায়মন্ড'} সরাসরি পেমেন্ট অর্ডারটি পেমেন্ট যাচাই না হওয়ায় বাতিল করা হয়েছে।`,
        timestamp: 'just now',
        read: false,
        category: 'shop',
        linkTab: 'shop',
      }, false);
    } else if (target.type === 'deposit' && target.status === 'approved') {
      showToast(`⚠️ ভুয়া TrxID বাতিল ও ${isDiamondTarget ? 'ডায়মন্ড ' : ''}ব্যালেন্স থেকে ৳${target.amount} কেটে নেওয়া হয়েছে!`);
      recordUserNotification({
        id: notifId,
        userId: targetCheck.userId,
        title: `❌ ${isDiamondTarget ? 'ডায়মন্ড ' : ''}অ্যাড মানি রিকোয়েস্ট বাতিল হয়েছে (৳${target.amount})`,
        message: `আপনার ৳${target.amount} টাকা (${target.method || 'bKash'}) ${isDiamondTarget ? 'ডায়মন্ড ' : ''}ডিপোজিট রিকোয়েস্ট বাতিল করা হয়েছে।`,
        timestamp: 'just now',
        read: false,
        category: 'deposit',
        linkTab: isDiamondTarget ? 'diamond_wallet' : 'wallet',
      }, false);
    } else {
      showToast(`❌ Deposit rejected.`);
      recordUserNotification({
        id: notifId,
        userId: targetCheck.userId,
        title: `❌ ${isDiamondTarget ? 'ডায়মন্ড ' : ''}অ্যাড মানি রিকোয়েস্ট বাতিল হয়েছে (৳${target.amount})`,
        message: `আপনার ৳${target.amount} টাকা (${target.method || 'bKash'}) ${isDiamondTarget ? 'ডায়মন্ড ' : ''}ডিপোজিট রিকোয়েস্ট বাতিল করা হয়েছে।`,
        timestamp: 'just now',
        read: false,
        category: 'deposit',
        linkTab: isDiamondTarget ? 'diamond_wallet' : 'wallet',
      }, false);
    }
    return true;
  };

  const handleAdjustUserBalance = async (
    amount: number,
    type: 'add' | 'deduct',
    reason: string,
    targetUserId?: string,
    targetUserName?: string,
    walletModule: 'tournament' | 'diamond' = 'tournament'
  ): Promise<boolean> => {
    const targetCheck = resolveExplicitAdminTargetUserId(targetUserId);
    if (!targetCheck.valid) {
      showToast('❌ অনুগ্রহ করে একটি বৈধ টার্গেট ইউজার অ্যাকাউন্ট সিলেক্ট করুন!');
      return false;
    }
    const effectiveUserId = targetCheck.userId;
    const effectiveUserName = (targetUserName && targetUserName.trim()) || effectiveUserId;

    const isDiamond = walletModule === 'diamond';
    const nowTs = Date.now();
    const txnId = `TXN-${nowTs}-${Math.floor(100 + Math.random() * 900)}`;
    const newTxn: Transaction = {
      id: txnId,
      type: type === 'add' ? 'deposit' : 'withdraw',
      walletModule,
      amount,
      userId: effectiveUserId,
      userName: effectiveUserName,
      status: 'approved',
      date: new Date(nowTs).toLocaleString(),
      createdAt: nowTs,
      updatedAt: nowTs,
      description: `${isDiamond ? 'Admin Diamond Balance Adjustment' : 'Admin Balance Adjustment'} (${type === 'add' ? 'Added' : 'Deducted'}): ${reason || 'Manual Adjustment'}`,
    };
    const res = await saveTransactionRemote(newTxn, { useAdminAuth: true });
    if (!res.success) {
      showToast(res.error || '❌ সার্ভারে ব্যালেন্স অ্যাডজাস্ট ব্যর্থ হয়েছে! অ্যাডমিন পিন যাচাই করুন।');
      return false;
    }

    const savedTxn = res.transaction || newTxn;
    const canApplyToCurrentUser = shouldApplyAdminActionToLocalUser({
      targetUserId: effectiveUserId,
      activeUser: userRef.current,
      activeToken: getUserToken(),
      serverTxnUserId: savedTxn.userId,
    });

    if (canApplyToCurrentUser && (typeof res.balance === 'number' || typeof res.diamondBalance === 'number')) {
      setUser((prev) => {
        if (prev.isGuest || String(prev.id).trim() !== effectiveUserId) return prev;
        const nextBal = typeof res.balance === 'number' ? res.balance : prev.balance;
        const nextDia = typeof res.diamondBalance === 'number' ? res.diamondBalance : (prev.diamondBalance ?? 0);
        const nextUser = { ...prev, balance: nextBal, diamondBalance: nextDia };
        userRef.current = nextUser;
        try {
          localStorage.setItem('ff_tournament_user', JSON.stringify(nextUser));
        } catch {}
        return nextUser;
      });
    }
    setTransactions((prev) => sortTransactionsDesc([savedTxn, ...prev.filter((t) => t.id !== savedTxn.id)]));
    performSync(true).catch(() => {});
    showToast(`✅ ${effectiveUserName} (${isDiamond ? 'Diamond Wallet' : 'Tournament Wallet'}): ${type === 'add' ? '+' : '-'}৳${amount} BDT আপডেট হয়েছে!`);

    const autoNotif: AppNotification = {
      id: `NOTIF-TXN-${txnId}`,
      userId: effectiveUserId,
      title: type === 'add'
        ? `💰 ${isDiamond ? 'ডায়মন্ড ওয়ালেটে' : 'ওয়ালেটে'} ৳${amount} টাকা যোগ হয়েছে!`
        : `⚠️ ${isDiamond ? 'ডায়মন্ড ওয়ালেট' : 'ওয়ালেট'} থেকে ৳${amount} টাকা অ্যাডজাস্ট করা হয়েছে`,
      message: `অ্যাডমিন আপনার ${isDiamond ? 'ডায়মন্ড ওয়ালেট' : 'ওয়ালেট'} ব্যালেন্স পরিবর্তন করেছেন। কারণ: ${reason || 'সরাসরি অ্যাডমিন আপডেট'}`,
      timestamp: 'just now',
      read: false,
      category: 'deposit',
      linkTab: isDiamond ? 'diamond_wallet' : 'wallet',
    };
    recordUserNotification(autoNotif, false);
    return true;
  };

  const handleAdminDirectPayout = async (
    amount: number,
    method: 'bKash' | 'Nagad' | 'Rocket',
    receiver: string,
    note: string,
    targetUserId?: string,
    targetUserName?: string
  ): Promise<boolean> => {
    const targetCheck = resolveExplicitAdminTargetUserId(targetUserId);
    if (!targetCheck.valid) {
      showToast('❌ সরাসরি পেআউটের জন্য অনুগ্রহ করে একটি বৈধ টার্গেট ইউজার নির্বাচন করুন!');
      return false;
    }
    const effectiveUserId = targetCheck.userId;
    const effectiveUserName = (targetUserName && targetUserName.trim()) || effectiveUserId;

    const nowTs = Date.now();
    const txnId = `TXN-${nowTs}-${Math.floor(100 + Math.random() * 900)}`;
    const newTxn: Transaction = {
      id: txnId,
      type: 'withdraw',
      method,
      amount,
      senderNumber: receiver,
      userId: effectiveUserId,
      userName: effectiveUserName,
      status: 'approved',
      date: new Date(nowTs).toLocaleString(),
      createdAt: nowTs,
      updatedAt: nowTs,
      description: `Admin Direct Payout (${method}) to ${receiver}: ${note || 'Instant Payout'}`,
    };
    const res = await saveTransactionRemote(newTxn, { useAdminAuth: true });
    if (!res.success) {
      showToast(res.error || '❌ সার্ভারে পেআউট রেকর্ড ব্যর্থ হয়েছে! অ্যাডমিন পিন যাচাই করুন।');
      return false;
    }

    const savedTxn = res.transaction || newTxn;
    const canApplyToCurrentUser = shouldApplyAdminActionToLocalUser({
      targetUserId: effectiveUserId,
      activeUser: userRef.current,
      activeToken: getUserToken(),
      serverTxnUserId: savedTxn.userId,
    });
    if (canApplyToCurrentUser && (typeof res.balance === 'number' || typeof res.diamondBalance === 'number')) {
      setUser((prev) => {
        if (prev.isGuest || String(prev.id).trim() !== effectiveUserId) return prev;
        const nextUser = {
          ...prev,
          balance: typeof res.balance === 'number' ? res.balance : prev.balance,
          diamondBalance: typeof res.diamondBalance === 'number' ? res.diamondBalance : (prev.diamondBalance ?? 0),
        };
        userRef.current = nextUser;
        try {
          localStorage.setItem('ff_tournament_user', JSON.stringify(nextUser));
        } catch {}
        return nextUser;
      });
    }

    setTransactions((prev) => sortTransactionsDesc([savedTxn, ...prev.filter((t) => t.id !== savedTxn.id)]));
    performSync(true).catch(() => {});
    showToast(`✅ Successfully paid ৳${amount} to ${receiver} via ${method}!`);

    const autoNotif: AppNotification = {
      id: `NOTIF-TXN-${txnId}`,
      userId: effectiveUserId,
      title: `🎁 প্রাইজমানি / ক্যাশ পেমেন্ট! (৳${amount} ${method})`,
      message: `অ্যাডমিন আপনার ${receiver} নম্বরে (${method}) ৳${amount} টাকা পাঠিয়েছেন। (${note || 'টুর্নামেন্ট প্রাইজমানি'})`,
      timestamp: 'just now',
      read: false,
      category: 'deposit',
      linkTab: 'wallet',
    };
    recordUserNotification(autoNotif, false);
    return true;
  };

  // Push Notification Handlers
  const handleSendNotification = (notifData: {
    title: string;
    message: string;
    category?: 'match' | 'deposit' | 'system' | 'room' | 'offer';
    linkTab?: TabType;
  }) => {
    try {
      localStorage.removeItem('bd_esports_notif_cleared_flag');
    } catch {}
    const newNotif: AppNotification = {
      id: `NOTIF-${Date.now()}`,
      title: notifData.title || 'BD ESPORTS MS 🎮',
      message: notifData.message || 'নতুন আপডেট মেসেজ এসেছে!',
      timestamp: 'just now',
      read: false,
      category: notifData.category || 'match',
      linkTab: notifData.linkTab,
    };
    setNotifications((prev) => {
      const updated = [newNotif, ...prev];
      try {
        localStorage.setItem('ff_app_notifications', JSON.stringify(updated));
        localStorage.setItem('bd_esports_notifications', JSON.stringify(updated));
      } catch {}
      return updated;
    });

    // Broadcast to production backend so all User App installations/subscribers receive the notification on Home Screen & Lock Screen
    broadcastNotificationRemote(newNotif)
      .then((ok) => {
        if (ok) {
          showToast('🚀 ইউজার অ্যাপে নোটিফিকেশন ইনস্ট্যান্টলি পাঠানো হয়েছে!');
        } else {
          showToast('⚠️ অ্যাডমিন সেশন মেয়াদ শেষ! পুনরায় পিন দিয়ে আনলক করে পাঠান।');
        }
      })
      .catch(() => {
        showToast('⚠️ সার্ভার সংযোগ ত্রুটি! পুনরায় চেষ্টা করুন।');
      });
  };

  const handleDeleteNotification = (id: string) => {
    try {
      const rawDel = localStorage.getItem('bd_esports_deleted_notif_ids');
      const set = new Set(rawDel ? JSON.parse(rawDel) : []);
      set.add(id);
      localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(set)));
    } catch {}

    setNotifications((prev) => {
      const updated = prev.filter((n) => n.id !== id);
      try {
        localStorage.setItem('ff_app_notifications', JSON.stringify(updated));
        localStorage.setItem('bd_esports_notifications', JSON.stringify(updated));
      } catch {}
      return updated;
    });
    deleteNotificationRemote(id);
    showToast('🗑️ নোটিফিকেশন মুছে ফেলা হয়েছে!');
  };

  const handleMarkAllNotificationsRead = () => {
    try {
      const rawRead = localStorage.getItem('bd_esports_read_notif_ids');
      const readSet = new Set<string>(rawRead ? JSON.parse(rawRead) : []);
      notifications.forEach((n) => {
        if (n && n.id) readSet.add(n.id);
      });
      localStorage.setItem('bd_esports_read_notif_ids', JSON.stringify(Array.from(readSet)));
    } catch {}
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    showToast('All notifications marked as read.');
  };

  useEffect(() => {
    if (activePreviewPanel === 'user') {
      performSync(true);
    }
  }, [activePreviewPanel]);

  const handleClearAllNotifications = () => {
    try {
      const rawDel = localStorage.getItem('bd_esports_deleted_notif_ids');
      const set = new Set<string>(rawDel ? JSON.parse(rawDel) : []);
      notifications.forEach((n) => {
        if (n && n.id) set.add(String(n.id));
      });
      localStorage.setItem('bd_esports_deleted_notif_ids', JSON.stringify(Array.from(set)));
      localStorage.setItem('bd_esports_notif_cleared_at', String(Date.now()));
      localStorage.setItem('bd_esports_pending_refresh_clear', '1');
      localStorage.setItem('ff_app_notifications', JSON.stringify([]));
      localStorage.setItem('bd_esports_notifications', JSON.stringify([]));
      localStorage.removeItem('bd_esports_notif_cleared_flag');
      if (notifications[0]?.id) {
        localStorage.setItem('bd_esports_last_pushed_notif_id', String(notifications[0].id));
      } else {
        localStorage.removeItem('bd_esports_last_pushed_notif_id');
      }
    } catch {}
    setNotifications([]);
    clearAllNotificationsRemote();
    showToast('🗑️ সব নোটিফিকেশন সম্পূর্ণভাবে মুছে ফেলা হয়েছে!');
  };

  const handleNotificationClick = (notif: AppNotification) => {
    try {
      if (notif && notif.id) {
        const rawRead = localStorage.getItem('bd_esports_read_notif_ids');
        const readSet = new Set<string>(rawRead ? JSON.parse(rawRead) : []);
        readSet.add(notif.id);
        localStorage.setItem('bd_esports_read_notif_ids', JSON.stringify(Array.from(readSet)));
      }
    } catch {}
    // Mark as read (data state)
    setNotifications((prev) =>
      prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n))
    );
    setActivePushNotification(null);
  };

  // Reset Demo Data
  const handleResetData = () => {
    const savedBkash = localStorage.getItem('permanent_owner_bkash') || localStorage.getItem('admin_bkash_number');
    const savedNagad = localStorage.getItem('permanent_owner_nagad') || localStorage.getItem('admin_nagad_number');
    const savedRocket = localStorage.getItem('permanent_owner_rocket') || localStorage.getItem('admin_rocket_number');
    const savedVault = localStorage.getItem('admin_voucher_vault');
    const savedSettings = localStorage.getItem('bd_esports_settings');

    localStorage.clear();

    if (savedBkash) {
      localStorage.setItem('admin_bkash_number', savedBkash);
      localStorage.setItem('permanent_owner_bkash', savedBkash);
    }
    if (savedNagad) {
      localStorage.setItem('admin_nagad_number', savedNagad);
      localStorage.setItem('permanent_owner_nagad', savedNagad);
    }
    if (savedRocket) {
      localStorage.setItem('admin_rocket_number', savedRocket);
      localStorage.setItem('permanent_owner_rocket', savedRocket);
    }
    if (savedVault) localStorage.setItem('admin_voucher_vault', savedVault);
    if (savedSettings) {
      try {
        localStorage.setItem('bd_esports_settings', JSON.stringify(sanitizeSettingsForStorage(JSON.parse(savedSettings))));
      } catch {}
    }

    setUser(INITIAL_USER);
    setMatches(INITIAL_MATCHES);
    setTransactions(INITIAL_TRANSACTIONS);
    showToast('Reset demo user data (Payment numbers preserved).');
  };

  // Quick test add money
  const handleQuickAddMoney = () => {
    setUser((prev) => ({ ...prev, balance: prev.balance + 100 }));
    const newTxn: Transaction = {
      id: `TXN-${Math.floor(1000 + Math.random() * 9000)}`,
      type: 'deposit',
      amount: 100,
      status: 'approved',
      date: new Date().toLocaleString(),
      description: 'Quick Demo Test Add Money (৳100)',
    };
    setTransactions((prev) => [newTxn, ...prev]);
    showToast('৳100 Demo Money added to wallet!');
  };

  // Google external-browser handoff route check (/admin and /admin/* always take priority)
  const isGoogleHandoffRoute =
    typeof window !== 'undefined' &&
    !isDedicatedAdminEntry &&
    isGoogleHandoffLocation(window.location);

  if (isGoogleHandoffRoute) {
    return <GoogleHandoffScreen />;
  }

  const renderAdminOnly = isDedicatedAdminEntry || activePreviewPanel === 'admin';

  return (
    <div className={`app-container fixed inset-0 w-full h-[100dvh] max-h-[100dvh] overflow-hidden font-sans ${renderAdminOnly ? 'bg-slate-950' : 'bg-slate-100'} ${isPhoneFrame ? 'p-4 sm:p-8 flex items-center justify-center' : ''}`}>
      {renderAdminOnly ? (
        <React.Suspense
          fallback={
            <div className="fixed inset-0 z-[9999] bg-[#060913] flex flex-col items-center justify-center px-6 text-center">
              <div className="relative w-24 h-24 mb-5 rounded-2xl overflow-hidden bg-slate-950 border-2 border-amber-400 shadow-[0_0_30px_rgba(245,158,11,0.55)] flex items-center justify-center animate-pulse">
                <img
                  src="/admin-icon-192.png"
                  alt="BD ADMIN PANEL"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="text-amber-400 font-bengali font-bold text-sm">
                অ্যাডমিন কন্ট্রোল প্যানেল প্রস্তুত হচ্ছে...
              </div>
            </div>
          }
        >
          <AdminLayout
            matches={matches}
            onAddMatch={handleAddMatch}
            onUpdateMatch={handleUpdateMatch}
            onDeleteMatch={handleDeleteMatch}
            onMoveMatchUp={handleMoveMatchUp}
            onMoveMatchDown={handleMoveMatchDown}
            transactions={transactions}
            onApproveTransaction={handleApproveTransaction}
            onRejectTransaction={handleRejectTransaction}
            onAdminDirectPayout={handleAdminDirectPayout}
            onToast={showToast}
            notice={appNotice}
            onUpdateNotice={handleUpdateNotice}
            settings={appSettings}
            onUpdateSettings={handleUpdateSettings}
            notifications={notifications}
            onSendNotification={handleSendNotification}
            onDeleteNotification={handleDeleteNotification}
            banners={banners}
            onUpdateBanners={(newBanners) => {
              setBanners(newBanners);
              localStorage.setItem('bd_esports_banners', JSON.stringify(newBanners));
            }}
            cmsContent={cmsContent}
            onUpdateCms={(nextCms) => {
              setCmsContent(nextCms);
              try {
                localStorage.setItem('bd_esports_cms', JSON.stringify(nextCms));
              } catch {}
            }}
            user={isDedicatedAdminEntry ? GUEST_USER : user}
            onAdjustUserBalance={handleAdjustUserBalance}
            onLockAdmin={handleLockAdmin}
            adminRole={adminRole}
            onSetAdminRole={setAdminRole}
            onRefresh={handleManualRefresh}
            deferredPrompt={deferredPrompt}
          />
        </React.Suspense>
      ) : (
        <>
          <UserApp
            authState={authState}
            setAuthState={setAuthState}
            user={user}
            setUser={setUser}
            matches={matches}
            transactions={transactions}
            appSettings={appSettings}
            banners={banners}
            cmsContent={cmsContent}
            notifications={notifications}
            onLogin={handleLogin}
            onSignUp={handleSignUp}
            onLogout={handleLogout}
            handleManualRefresh={handleManualRefresh}
            handleConfirmJoinMatch={handleConfirmJoinMatch}
            handleDeposit={handleDeposit}
            handleWithdraw={handleWithdraw}
            handleSuccessShopOrder={handleSuccessShopOrder}
            handleUserLeaveMatch={handleUserLeaveMatch}
            handleNotificationClick={handleNotificationClick}
            handleMarkAllNotificationsRead={handleMarkAllNotificationsRead}
            handleClearAllNotifications={handleClearAllNotifications}
            handleDeleteNotification={handleDeleteNotification}
            showToast={showToast}
            deferredPrompt={deferredPrompt}
            isAdminMode={isAdminMode}
            onOpenAdmin={handleOpenAdmin}
          />
          {isAdminMode && (
            <FloatingAdminButton
              onClick={handleOpenAdmin}
            />
          )}
        </>
      )}

      {/* Shared Global Toasts */}
      {activePushNotification && (
        <PushNotificationToast
          notification={activePushNotification}
          onClose={() => setActivePushNotification(null)}
        />
      )}

      {toastMessage && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[9999] pointer-events-none">
          <div className="bg-slate-800/95 backdrop-blur text-white px-6 py-3 rounded-2xl shadow-2xl border border-slate-700/50 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4 duration-300">
            <div className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span className="text-sm font-bold tracking-wide">{toastMessage}</span>
          </div>
        </div>
      )}
    </div>
  );
}
