import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  GUEST_USER,
  DEFAULT_APP_NOTICE,
  DEFAULT_BANNERS,
} from './data/mockData';
import {
  AppNotice,
  AppNotification,
  AppSettings,
  BannerSlide,
  CmsContent,
  Match,
  TabType,
  Transaction,
} from './types';
import {
  DEFAULT_SETTINGS,
  fetchSyncAllData,
  saveRemoteSettings,
  syncMatchesToServer,
  updateMatchRemote,
  deleteMatchRemote,
  cancelMatchAdmin,
  saveTransactionRemote,
  updateTransactionStatusRemote,
  broadcastNotificationRemote,
  deleteNotificationRemote,
  getAdminToken,
  logoutAdminRemote,
  purgeLegacyPinStorage,
  sanitizeSettingsForStorage,
  persistSettingsLocalCaches,
  buildTransactionEventsUrl,
} from './api';
import { getCleanApkDownloadUrl } from './utils/apkHelper';
import { normalizeVouchersVault } from './utils/voucherMatcher';
import { sortTransactionsDesc } from './utils/orderUtils';
import { AdminLayout } from './components/AdminLayout';

const normalizeMatchSlots = (matchList: Match[]): Match[] => {
  return matchList.map((m) => {
    if (m.category === 'lone_wolf') {
      if (m.entryType === 'Solo' && (m.totalSlots === 48 || m.totalSlots > 2)) {
        return { ...m, totalSlots: 2 };
      }
      if (m.entryType === 'Duo' && (m.totalSlots === 48 || m.totalSlots > 4)) {
        return { ...m, totalSlots: 4 };
      }
    }
    if (m.category === 'cs_2v2') {
      if (m.entryType === 'Duo' && (m.totalSlots === 48 || m.totalSlots > 4)) {
        return { ...m, totalSlots: 4 };
      }
      if (m.entryType === 'Solo' && (m.totalSlots === 48 || m.totalSlots > 2)) {
        return { ...m, totalSlots: 2 };
      }
    }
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

const filterOutFakeTransactions = (list: Transaction[]): Transaction[] => {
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

const isValidExplicitTargetUserId = (id: unknown): id is string => {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return lower !== 'guest' && lower !== 'admin' && lower !== 'system' && lower !== 'null' && lower !== 'undefined';
};

const resolveExplicitTargetUserId = (
  targetUserId: unknown
): { valid: boolean; userId: string; error: string } => {
  if (!isValidExplicitTargetUserId(targetUserId)) {
    return {
      valid: false,
      userId: '',
      error: '❌ এই লেনদেনটির সাথে কোনো নির্দিষ্ট ইউজার অ্যাকাউন্ট (userId) যুক্ত নেই!',
    };
  }
  return { valid: true, userId: String(targetUserId).trim(), error: '' };
};

export default function AdminApp() {
  const [appSettings, setAppSettings] = useState<AppSettings>(() => {
    const DUMMY_LIST = ['01712345678', '01812345678', '019999888775', '01700000000', '01777777777'];
    const cleanNum = (val: string | undefined | null) => {
      if (val && !DUMMY_LIST.includes(val.trim())) return val.trim();
      return '';
    };

    purgeLegacyPinStorage();
    let saved: string | null = null;
    let localApk = '';
    let localAdminApk = '';
    let initialTopupImages: Record<string, string> = {};
    let initialTournamentImages: Record<string, string> = {};
    try {
      saved = localStorage.getItem('bd_esports_settings');
      localApk = getCleanApkDownloadUrl(
        localStorage.getItem('permanent_owner_apk_url') || localStorage.getItem('admin_apk_download_url') || undefined
      );
      localAdminApk = getCleanApkDownloadUrl(
        localStorage.getItem('permanent_owner_admin_apk_url') || localStorage.getItem('admin_panel_apk_url') || undefined
      );
      const savedTopup = localStorage.getItem('permanent_topup_images') || localStorage.getItem('bd_esports_topup_images');
      if (savedTopup) initialTopupImages = JSON.parse(savedTopup);
      const savedTour = localStorage.getItem('permanent_tournament_images') || localStorage.getItem('bd_esports_tournament_images');
      if (savedTour) initialTournamentImages = JSON.parse(savedTour);
    } catch {}

    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return sanitizeSettingsForStorage({
          ...DEFAULT_SETTINGS,
          ...parsed,
          apkDownloadUrl: getCleanApkDownloadUrl(parsed.apkDownloadUrl) || localApk || DEFAULT_SETTINGS.apkDownloadUrl,
          adminApkDownloadUrl:
            getCleanApkDownloadUrl(parsed.adminApkDownloadUrl) || localAdminApk || DEFAULT_SETTINGS.adminApkDownloadUrl || '',
          topupBkashNumber: cleanNum(parsed.topupBkashNumber) || '01612456053',
          topupNagadNumber: cleanNum(parsed.topupNagadNumber) || '01612456053',
          topupRocketNumber: cleanNum(parsed.topupRocketNumber) || '01612456053',
          topupUpayNumber: cleanNum(parsed.topupUpayNumber) || '01612456053',
          adminPin: '',
          moderatorPin: '',
          tournamentImages: { ...initialTournamentImages, ...(parsed.tournamentImages || {}) },
          topupImages: { ...initialTopupImages, ...(parsed.topupImages || {}) },
        });
      } catch {}
    }

    return sanitizeSettingsForStorage({
      ...DEFAULT_SETTINGS,
      apkDownloadUrl: localApk || DEFAULT_SETTINGS.apkDownloadUrl,
      adminApkDownloadUrl: localAdminApk || DEFAULT_SETTINGS.adminApkDownloadUrl || '',
      adminPin: '',
      moderatorPin: '',
      tournamentImages: initialTournamentImages,
      topupImages: initialTopupImages,
    });
  });

  const appSettingsRef = useRef<AppSettings>(appSettings);
  useEffect(() => {
    appSettingsRef.current = appSettings;
  }, [appSettings]);

  const [matches, setMatches] = useState<Match[]>(() => {
    try {
      const saved = localStorage.getItem('ff_tournament_matches');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return normalizeMatchSlots(parsed.filter((m: any) => m && m.id));
        }
      }
    } catch {}
    return [];
  });

  // Never pre-populate Admin financial ledger from User browser caches; always wait for Admin sync
  const [transactions, setTransactions] = useState<Transaction[]>([]);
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

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [adminRole, setAdminRole] = useState<'owner' | 'moderator'>(() => {
    try {
      return (localStorage.getItem('bd_admin_role') as 'owner' | 'moderator') || 'owner';
    } catch {
      return 'owner';
    }
  });

  const isSyncingRef = useRef(false);
  const isSavingSettingsRef = useRef(false);
  const lastSettingsSaveTimeRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  // Lock Admin session cleanly onto Admin Web App metadata and clear any stale User preview flags
  useEffect(() => {
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
    document.title = 'BD Admin Panel - Controller';
    try {
      sessionStorage.setItem('bd_active_panel', 'admin');
      sessionStorage.setItem('bd_is_admin_app', 'true');
    } catch {}

    const manifestLink = document.querySelector('link[rel="manifest"]');
    if (manifestLink) manifestLink.setAttribute('href', '/admin.webmanifest');
    const swLink = document.querySelector('link[rel="serviceworker"]');
    if (swLink) swLink.setAttribute('href', '/admin-sw.js');
    const iconLink = document.querySelector('link[rel="icon"]');
    if (iconLink) iconLink.setAttribute('href', '/admin-icon-192.png');
    const appleIconLink = document.querySelector('link[rel="apple-touch-icon"]');
    if (appleIconLink) appleIconLink.setAttribute('href', '/admin-icon-192.png');
  }, []);

  // Capture genuine beforeinstallprompt for Admin PWA installation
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

  const performSync = useCallback(async (force: boolean = false) => {
    if (isSyncingRef.current && !force) return;
    isSyncingRef.current = true;
    try {
      const adminTokenAtStart = getAdminToken();
      const fullData = await fetchSyncAllData();
      if (!fullData) return;

      if (fullData.settings && !isSavingSettingsRef.current && Date.now() - lastSettingsSaveTimeRef.current > 8000) {
        setAppSettings((prev) => {
          const merged = sanitizeSettingsForStorage({
            ...prev,
            ...fullData.settings,
            tournamentImages: {
              ...(prev?.tournamentImages || {}),
              ...(fullData.settings.tournamentImages || {}),
            },
            topupImages: {
              ...(prev?.topupImages || {}),
              ...(fullData.settings.topupImages || {}),
            },
          });
          if (JSON.stringify(prev) === JSON.stringify(merged)) return prev;
          try {
            persistSettingsLocalCaches(merged);
            localStorage.setItem('bd_esports_settings', JSON.stringify(merged));
          } catch {}
          return merged;
        });
      }

      if (fullData.notice) {
        setAppNotice((prev) => (JSON.stringify(prev) === JSON.stringify(fullData.notice) ? prev : fullData.notice));
      }

      if (Array.isArray(fullData.matches)) {
        const cleanMatches = normalizeMatchSlots(fullData.matches);
        setMatches((prev) => (JSON.stringify(prev) === JSON.stringify(cleanMatches) ? prev : cleanMatches));
      }

      if (adminTokenAtStart && getAdminToken() === adminTokenAtStart && Array.isArray(fullData.transactions)) {
        const cleaned = sortTransactionsDesc(filterOutFakeTransactions(fullData.transactions));
        setTransactions((prev) => (JSON.stringify(prev) === JSON.stringify(cleaned) ? prev : cleaned));
      } else if (!getAdminToken()) {
        setTransactions([]);
      }

      if (Array.isArray(fullData.notifications)) {
        setNotifications((prev) =>
          JSON.stringify(prev) === JSON.stringify(fullData.notifications) ? prev : fullData.notifications
        );
      }

      if (adminTokenAtStart && getAdminToken() === adminTokenAtStart && Array.isArray(fullData.vouchers)) {
        try {
          const localSaved = localStorage.getItem('admin_voucher_vault');
          const currentLocal = localSaved ? JSON.parse(localSaved) : [];
          const mergedMap = new Map<string, any>();
          if (Array.isArray(currentLocal)) {
            currentLocal.forEach((v: any) => {
              if (v && (v.code || v.id)) mergedMap.set(v.code || v.id, v);
            });
          }
          fullData.vouchers.forEach((v: any) => {
            if (v && (v.code || v.id)) {
              const existing = mergedMap.get(v.code || v.id);
              if (!existing || (v.isUsed && !existing.isUsed)) {
                mergedMap.set(v.code || v.id, v);
              }
            }
          });
          const normalizedList = normalizeVouchersVault(Array.from(mergedMap.values()));
          const serialized = JSON.stringify(normalizedList);
          if (localSaved !== serialized) {
            localStorage.setItem('admin_voucher_vault', serialized);
            window.dispatchEvent(new Event('vouchersUpdated'));
          }
        } catch {}
      }

      if (Array.isArray(fullData.banners) && fullData.banners.length > 0) {
        const sortedBanners = [...fullData.banners].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        setBanners((prev) => (JSON.stringify(prev) === JSON.stringify(sortedBanners) ? prev : sortedBanners));
      }

      if (fullData.cms && typeof fullData.cms === 'object') {
        const nextCms: CmsContent = {
          menus: Array.isArray(fullData.cms.menus) ? fullData.cms.menus : [],
          pages: Array.isArray(fullData.cms.pages) ? fullData.cms.pages : [],
          sliders: Array.isArray(fullData.cms.sliders) ? fullData.cms.sliders : [],
          popups: Array.isArray(fullData.cms.popups) ? fullData.cms.popups : [],
          updatedAt: fullData.cms.updatedAt,
        };
        setCmsContent((prev) => (JSON.stringify(prev) === JSON.stringify(nextCms) ? prev : nextCms));
      }
    } catch {} finally {
      isSyncingRef.current = false;
    }
  }, []);

  useEffect(() => {
    performSync(true);
    const interval = setInterval(() => performSync(false), 12000);
    const onFocusOrAuth = () => performSync(true);
    window.addEventListener('visibilitychange', onFocusOrAuth);
    window.addEventListener('focus', onFocusOrAuth);
    window.addEventListener('online', onFocusOrAuth);
    window.addEventListener('appDataUpdated', onFocusOrAuth);
    window.addEventListener('admin_auth_changed', onFocusOrAuth);
    return () => {
      clearInterval(interval);
      window.removeEventListener('visibilitychange', onFocusOrAuth);
      window.removeEventListener('focus', onFocusOrAuth);
      window.removeEventListener('online', onFocusOrAuth);
      window.removeEventListener('appDataUpdated', onFocusOrAuth);
      window.removeEventListener('admin_auth_changed', onFocusOrAuth);
    };
  }, [performSync]);

  // Real-time SSE updates scoped cleanly to Admin session
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    let currentUrl: string | null = null;

    const connectSse = () => {
      const token = getAdminToken();
      if (!token) {
        if (es) {
          try { es.close(); } catch {}
          es = null;
          currentUrl = null;
        }
        return;
      }
      const streamUrl = buildTransactionEventsUrl();
      if (es && currentUrl === streamUrl && es.readyState !== EventSource.CLOSED) return;
      if (es) {
        try { es.close(); } catch {}
      }
      currentUrl = streamUrl;
      const sse = new EventSource(streamUrl);
      es = sse;
      const handleTxn = (evt: MessageEvent) => {
        try {
          if (es !== sse || !getAdminToken()) return;
          const payload = JSON.parse(evt.data);
          if (payload?.transaction?.id) {
            const incoming = payload.transaction as Transaction;
            setTransactions((prev) => {
              const filtered = filterOutFakeTransactions([
                incoming,
                ...prev.filter((t) => t.id !== incoming.id),
              ]);
              return sortTransactionsDesc(filtered);
            });
            performSync(true).catch(() => {});
          }
        } catch {}
      };
      sse.addEventListener('transaction_created', handleTxn as EventListener);
      sse.addEventListener('transaction_updated', handleTxn as EventListener);
      sse.addEventListener('settings_updated', () => performSync(true).catch(() => {}));
    };

    connectSse();
    window.addEventListener('admin_auth_changed', connectSse);
    return () => {
      window.removeEventListener('admin_auth_changed', connectSse);
      if (es) {
        try { es.close(); } catch {}
      }
    };
  }, [performSync]);

  const handleLockAdmin = useCallback(() => {
    logoutAdminRemote().catch(() => {});
    purgeLegacyPinStorage();
    try {
      localStorage.removeItem('bd_admin_role');
      sessionStorage.setItem('bd_active_panel', 'admin');
      sessionStorage.setItem('bd_is_admin_app', 'true');
    } catch {}
    setTransactions([]);
    setAppSettings((prev) => ({ ...prev, adminPin: '', moderatorPin: '' }));
    setAdminRole('owner');
    showToast('🔒 অ্যাডমিন প্যানেল লক করা হয়েছে। অনুগ্রহ করে আবার পিন দিন।');
  }, [showToast]);

  const handleManualRefresh = async () => {
    await performSync(true);
    showToast('🔄 অ্যাডমিন ডাটা সফলভাবে রিফ্রেশ হয়েছে!');
  };

  const handleUpdateSettings = async (newSettings: Partial<AppSettings>): Promise<boolean> => {
    isSavingSettingsRef.current = true;
    lastSettingsSaveTimeRef.current = Date.now();
    const prevSettings = appSettingsRef.current;

    const updated: AppSettings = {
      ...prevSettings,
      ...newSettings,
      tournamentImages: newSettings.tournamentImages !== undefined ? newSettings.tournamentImages : prevSettings.tournamentImages || {},
      topupImages: newSettings.topupImages !== undefined ? newSettings.topupImages : prevSettings.topupImages || {},
    };
    const sanitized = sanitizeSettingsForStorage(updated);
    appSettingsRef.current = sanitized;
    setAppSettings(sanitized);

    try {
      const ok = await saveRemoteSettings(updated, appNotice);
      if (!ok) {
        appSettingsRef.current = prevSettings;
        setAppSettings(prevSettings);
        showToast('❌ সার্ভারে সেটিংস সেভ করা যায়নি! অ্যাডমিন পিন আনলক ও ইন্টারনেট চেক করে আবার চেষ্টা করুন।');
        return false;
      }
      try {
        persistSettingsLocalCaches(sanitized);
        localStorage.setItem('bd_esports_settings', JSON.stringify(sanitized));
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
    try {
      localStorage.setItem('ff_app_entry_notice', JSON.stringify(newNotice));
    } catch {}
    await saveRemoteSettings({}, newNotice);
  };

  const handleAddMatch = (newMatch: Match) => {
    const updated = normalizeMatchSlots([newMatch, ...matches]);
    setMatches(updated);
    syncMatchesToServer(updated);
  };

  const handleUpdateMatch = (updatedMatch: Match) => {
    const updated = normalizeMatchSlots(matches.map((m) => (m.id === updatedMatch.id ? updatedMatch : m)));
    setMatches(updated);
    updateMatchRemote(updatedMatch);
    syncMatchesToServer(updated);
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

    setMatches((prev) => prev.filter((m) => m.id !== matchId));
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
    const targetCheck = resolveExplicitTargetUserId(target.userId);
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
    setTransactions((prev) =>
      prev.map((t) =>
        t.id === txnId
          ? {
              ...t,
              ...(serverTxn || {}),
              status: 'approved' as const,
              updatedAt: serverTxn?.updatedAt || nowTs,
              ...(cleanDeliveredCode ? { deliveredCode: cleanDeliveredCode } : {}),
            }
          : t
      )
    );
    performSync(true).catch(() => {});

    if (target.type === 'deposit') {
      showToast(`✅ Deposit of ৳${target.amount} approved! ৳${target.amount} added to ${isDiamondTarget ? 'Diamond' : 'Tournament'} wallet.`);
    } else if (target.type === 'topup_purchase') {
      showToast(`✅ Top-Up Order "${target.packageName || 'Order'}" approved & completed!`);
    } else {
      showToast(`✅ Withdrawal of ৳${target.amount} approved & recorded as paid!`);
    }
    return true;
  };

  const handleRejectTransaction = async (txnId: string): Promise<boolean> => {
    const target = transactions.find((t) => t.id === txnId);
    if (!target) {
      showToast('❌ বাতিল করার জন্য লেনদেনটি খুঁজে পাওয়া যায়নি!');
      return false;
    }
    const targetCheck = resolveExplicitTargetUserId(target.userId);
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
    setTransactions((prev) =>
      prev.map((t) =>
        t.id === txnId
          ? {
              ...t,
              ...(serverTxn || {}),
              status: 'rejected' as const,
              updatedAt: serverTxn?.updatedAt || nowTs,
              isFraudRevoked: target.type === 'deposit',
            }
          : t
      )
    );
    performSync(true).catch(() => {});

    if (target.type === 'withdraw') {
      showToast(`❌ Withdrawal rejected & ৳${target.amount} refunded to user ${isDiamondTarget ? 'Diamond' : 'Tournament'} wallet.`);
    } else if (target.type === 'topup_purchase') {
      const isWalletOrder = !target.paymentMethod || String(target.paymentMethod).toLowerCase() === 'wallet';
      showToast(
        isWalletOrder
          ? `❌ Top-Up Order rejected & ৳${target.amount} refunded to user Diamond wallet.`
          : `❌ Direct Pay Top-Up Order rejected.`
      );
    } else if (target.type === 'deposit' && target.status === 'approved') {
      showToast(`⚠️ ভুয়া TrxID বাতিল ও ${isDiamondTarget ? 'ডায়মন্ড ' : ''}ব্যালেন্স থেকে ৳${target.amount} কেটে নেওয়া হয়েছে!`);
    } else {
      showToast('❌ Deposit rejected.');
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
    const targetCheck = resolveExplicitTargetUserId(targetUserId);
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
    setTransactions((prev) => sortTransactionsDesc([savedTxn, ...prev.filter((t) => t.id !== savedTxn.id)]));
    performSync(true).catch(() => {});
    showToast(`✅ ${effectiveUserName} (${isDiamond ? 'Diamond Wallet' : 'Tournament Wallet'}): ${type === 'add' ? '+' : '-'}৳${amount} BDT আপডেট হয়েছে!`);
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
    const targetCheck = resolveExplicitTargetUserId(targetUserId);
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
    setTransactions((prev) => sortTransactionsDesc([savedTxn, ...prev.filter((t) => t.id !== savedTxn.id)]));
    performSync(true).catch(() => {});
    showToast(`✅ Successfully paid ৳${amount} to ${receiver} via ${method}!`);
    return true;
  };

  const handleSendNotification = (notifData: {
    title: string;
    message: string;
    category?: 'match' | 'deposit' | 'system' | 'room' | 'offer';
    linkTab?: TabType;
  }) => {
    const newNotif: AppNotification = {
      id: `NOTIF-${Date.now()}`,
      title: notifData.title || 'BD ESPORTS MS 🎮',
      message: notifData.message || 'নতুন আপডেট মেসেজ এসেছে!',
      timestamp: 'just now',
      read: false,
      category: notifData.category || 'match',
      linkTab: notifData.linkTab,
    };
    setNotifications((prev) => [newNotif, ...prev]);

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
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    deleteNotificationRemote(id);
    showToast('🗑️ নোটিফিকেশন মুছে ফেলা হয়েছে!');
  };

  return (
    <div className="app-container fixed inset-0 w-full h-[100dvh] max-h-[100dvh] overflow-hidden font-sans bg-slate-950">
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
          try {
            localStorage.setItem('bd_esports_banners', JSON.stringify(newBanners));
          } catch {}
        }}
        cmsContent={cmsContent}
        onUpdateCms={(nextCms) => {
          setCmsContent(nextCms);
          try {
            localStorage.setItem('bd_esports_cms', JSON.stringify(nextCms));
          } catch {}
        }}
        user={GUEST_USER}
        onAdjustUserBalance={handleAdjustUserBalance}
        onLockAdmin={handleLockAdmin}
        adminRole={adminRole}
        onSetAdminRole={setAdminRole}
        onRefresh={handleManualRefresh}
        deferredPrompt={deferredPrompt}
      />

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
