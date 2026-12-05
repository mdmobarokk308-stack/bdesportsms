import React, { useState, useEffect } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Shield,
  Lock,
  PlusCircle,
  Key,
  DollarSign,
  Banknote,
  TrendingUp,
  Users,
  CheckCircle,
  XCircle,
  Trophy,
  Gamepad2,
  Trash2,
  Edit,
  Save,
  Phone,
  HelpCircle,
  Sparkles,
  ArrowRight,
  Clock,
  Search,
  Check,
  AlertCircle,
  Settings,
  Bell,
  X,
  Send,
  Radio,
  MessageSquare,
  Copy,
  ExternalLink,
  Zap,
  CheckCheck,
  Gem,
  PackagePlus,
  Layers,
  Archive,
  RefreshCw,
  Ticket,
  Image as ImageIcon,
  Video,
  Menu as MenuIcon,
  FileText,
  FolderTree,
  Package,
  Box,
  Eye,
  EyeOff,
  Play,
  ArrowUp,
  ArrowDown,
  ToggleLeft,
  ToggleRight,
  Volume2,
  BellRing,
  Info,
  Upload,
  SlidersHorizontal,
  Share2,
  Globe,
  Mail,
  Maximize2,
  RotateCcw,
  Flame,
  Download,
  ArrowLeft,
  BookOpen,
  Ban
} from 'lucide-react';
import {
  RULE_CATEGORY_KEYS,
  RuleCategoryKey,
  getEffectiveRulesForMatch,
  getMatchCategoryRuleKey,
  getRulesForCategory,
  isUnconfiguredRulePlaceholder,
  sanitizeCustomRulesInput,
  buildUpdatedCategoryRulesMap,
} from '../data/tournamentRulesData';
import { AppNotice, AppNotification, AppSettings, BannerSlide, CmsContent, Match, MatchCategoryKey, MatchDurationSettings, MfsSmsRecord, ScheduledNotification, TabType, TopupFulfillmentType, Transaction, User, VoucherVaultItem } from '../types';
import { AdminTournamentReview } from './AdminTournamentReview';
import { DEFAULT_APP_NOTICE, DEFAULT_BANNERS } from '../data/mockData';
import { 
  syncVouchersToServer, 
  deleteVoucherRemote, 
  executeAutoBotTopup, 
  saveBannersRemote, 
  deleteBannerRemote, 
  saveRemoteSettings, 
  syncMatchesToServer, 
  fetchPushStatus, 
  fetchScheduledNotifications, 
  saveScheduledNotification, 
  deleteScheduledNotification,
  deleteAllScheduledNotificationsRemote,
  verifyAdminPinRemote,
  setAdminToken,
  getAdminToken,
  fetchRemoteSettings,
  getBaseApiUrl,
  fetchTopupCategoriesRemote,
  saveTopupCategoryRemote,
  updateTopupCategoryRemote,
  deleteTopupCategoryRemote,
  fetchTopupProductsRemote,
  saveTopupProductRemote,
  updateTopupProductRemote,
  deleteTopupProductRemote,
  fetchTopupPackagesRemote,
  saveTopupPackageRemote,
  updateTopupPackageRemote,
  deleteTopupPackageRemote,
  fetchAdminUsersRemote,
  updateAdminUserRemote,
  createAdminUserRemote,
  deleteAdminUserRemote,
  banUserRemote,
  unbanUserRemote,
  cancelMatchAdmin,
  fetchMatchRefundStatus,
  refundCancelledMatchPlayers,
  RefundRosterItem,
  fetchAdminMfsSmsRemote,
  rotateMfsWebhookSecretRemote,
  submitMfsSmsRemote,
  fetchCmsRemote,
  saveCmsRemote,
  fetchRemoteVouchers,
} from '../api';
import { parseVoucherCode, normalizeVouchersVault, parseVoucherInputText, isVoucherMatchingOption } from '../utils/voucherMatcher';
import { triggerApkDownload, getCleanApkDownloadUrl } from '../utils/apkHelper';
import { DEFAULT_MATCH_DURATION_SETTINGS, getMatchLifecycleInfo, formatCountdownMs } from '../utils/matchUtils';
import { sortTransactionsDesc } from '../utils/orderUtils';
import {
  TOURNAMENT_CATEGORY_ITEMS,
  TOPUP_CATEGORY_ITEMS,
  PRESET_GALLERY_IMAGES,
  getTournamentImage,
  getTopupImage,
} from '../data/categoryImages';
import { compressImageFile, IMAGE_QUALITY_PRESETS } from '../utils/imageCompressor';
import {
  requestDeviceNotificationPermission,
  promptEnableStatusBarNotifications,
  isInsideIframe,
  registerWebPushSubscription,
  sendSystemDeviceNotification,
} from '../utils/notificationUtils';
import { InstallModal } from './InstallModal';

const ADMIN_AUTHORITATIVE_CATEGORY_FULFILLMENT: Record<string, TopupFulfillmentType> = {
  idcode_bd: 'DIRECT_UID_TOPUP',
  indonesia_uid: 'DIRECT_UID_TOPUP',
  levelup_bd: 'DIRECT_UID_TOPUP',
  weekly_lite_bd: 'DIRECT_UID_TOPUP',
  weekly_bd: 'DIRECT_UID_TOPUP',
  monthly_bd: 'DIRECT_UID_TOPUP',
  weekly_monthly_offer: 'DIRECT_UID_TOPUP',
  ff_ingame_airdrop: 'INGAME_ACCOUNT',
  unipin_voucher: 'VOUCHER_CODE',
};

const UNIPIN_VOUCHER_VARIATIONS = [
  '20 UC UniPin Voucher',
  '36 UC UniPin Voucher',
  '80 UC UniPin Voucher',
  '160 UC UniPin Voucher',
  '240 UC UniPin Voucher',
  '320 UC UniPin Voucher',
  '405 UC UniPin Voucher',
  '800 UC UniPin Voucher',
  '1625 UC UniPin Voucher',
];

interface AdminPanelModalProps {
  initialPanel?: 'T' | 'D';
  onClose: () => void;
  matches: Match[];
  onAddMatch: (newMatch: Match) => void;
  onUpdateMatch: (updatedMatch: Match) => void;
  onDeleteMatch: (matchId: string) => void;
  onMoveMatchUp: (index: number) => void;
  onMoveMatchDown: (index: number) => void;
  transactions: Transaction[];
  onApproveTransaction: (txnId: string, deliveredCode?: string) => Promise<boolean> | boolean | void;
  onRejectTransaction: (txnId: string) => Promise<boolean> | boolean | void;
  onAdminDirectPayout?: (
    amount: number,
    method: 'bKash' | 'Nagad' | 'Rocket',
    receiver: string,
    note: string,
    targetUserId?: string,
    targetUserName?: string
  ) => Promise<boolean> | boolean | void;
  onToast: (msg: string) => void;
  notice?: AppNotice;
  onUpdateNotice?: (notice: AppNotice) => void;
  settings?: AppSettings;
  onUpdateSettings?: (settings: Partial<AppSettings>) => Promise<boolean> | boolean | void;
  notifications?: AppNotification[];
  onSendNotification?: (notif: { title: string; message: string; category?: 'match' | 'deposit' | 'system' | 'room' | 'offer'; linkTab?: TabType }) => void;
  onDeleteNotification?: (id: string) => void;
  banners?: BannerSlide[];
  onUpdateBanners?: (banners: BannerSlide[]) => void;
  cmsContent?: CmsContent;
  onUpdateCms?: (cms: CmsContent) => void;
  user?: User;
  onAdjustUserBalance?: (
    amount: number,
    type: 'add' | 'deduct',
    reason: string,
    targetUserId?: string,
    targetUserName?: string,
    walletModule?: 'tournament' | 'diamond'
  ) => Promise<boolean> | boolean | void;
  onLockAdmin?: () => void;
  adminRole?: 'owner' | 'moderator';
  onSetAdminRole?: (role: 'owner' | 'moderator') => void;
  onRefresh?: () => Promise<void> | void;
  deferredPrompt?: any;
}

export const PANEL_D_ADMIN_TABS = new Set([
  'dashboard',
  'statements',
  'topup_orders',
  'diamond_deposits',
  'voucher_orders',
  'categories',
  'products',
  'packages',
  'auto_vouchers',
  'menus',
  'pages',
  'sliders',
  'popups',
  'voucher_vault',
]);

export const ALLOWED_ADMIN_TABS = new Set([
  'matches', 'rooms', 'rules', 'tournament_review', 'deposits', 'diamond_deposits',
  'topup_orders', 'voucher_vault', 'banners', 'category_images', 'push_notifications',
  'notices', 'settings', 'pin', 'security', 'stats', 'dashboard', 'statements',
  'voucher_orders', 'users', 'categories', 'products', 'packages', 'auto_vouchers',
  'menus', 'pages', 'sliders', 'popups',
]);

export const resolveAdminTabTarget = (
  rawTab?: string | null,
  fallbackPanelMode: 'T' | 'D' = 'T'
): { activeTab: string | null; panelMode: 'T' | 'D' } => {
  if (!rawTab) return { activeTab: null, panelMode: fallbackPanelMode };
  const cleaned = rawTab.trim();
  if (!ALLOWED_ADMIN_TABS.has(cleaned)) {
    return { activeTab: null, panelMode: fallbackPanelMode };
  }
  const nextPanelMode: 'T' | 'D' = PANEL_D_ADMIN_TABS.has(cleaned) ? 'D' : fallbackPanelMode;
  return { activeTab: cleaned, panelMode: nextPanelMode };
};

export const AdminPanel: React.FC<AdminPanelModalProps> = ({
  initialPanel = 'T',
  onClose,
  matches,
  onAddMatch,
  onUpdateMatch,
  onDeleteMatch,
  onMoveMatchUp,
  onMoveMatchDown,
  transactions,
  onApproveTransaction,
  onRejectTransaction,
  onToast,
  notice = DEFAULT_APP_NOTICE,
  onUpdateNotice,
  settings,
  onUpdateSettings,
  notifications = [],
  onSendNotification,
  onDeleteNotification,
  onAdminDirectPayout,
  banners,
  onUpdateBanners,
  cmsContent,
  onUpdateCms,
  user,
  onAdjustUserBalance,
  onLockAdmin,
  adminRole: externalAdminRole,
  onSetAdminRole,
  onRefresh,
  deferredPrompt,
}) => {
  // Admin PIN & Role Protection State (Never embed default PIN literals or persist plaintext PINs in browser state/storage)
  const [adminPin, setAdminPin] = useState('');
  const [moderatorPin, setModeratorPin] = useState('');
  const [adminRole, setAdminRole] = useState<'owner' | 'moderator'>(
    () => (localStorage.getItem('bd_admin_role') as 'owner' | 'moderator') || externalAdminRole || 'owner'
  );

  useEffect(() => {
    if (externalAdminRole) {
      setAdminRole(externalAdminRole);
    }
  }, [externalAdminRole]);

  const handleRoleChange = (role: 'owner' | 'moderator') => {
    setAdminRole(role);
    localStorage.setItem('bd_admin_role', role);
    if (onSetAdminRole) {
      onSetAdminRole(role);
    }
  };
  const [enteredPin, setEnteredPin] = useState('');
  const [newModPinInput, setNewModPinInput] = useState('');

  // 1-Click Payout State
  const [payoutTargetUserId, setPayoutTargetUserId] = useState<string>('');
  const [payoutAmount, setPayoutAmount] = useState('100');
  const [payoutMethod, setPayoutMethod] = useState<'bKash' | 'Nagad' | 'Rocket'>('bKash');
  const [payoutPhone, setPayoutPhone] = useState('');
  const [payoutNote, setPayoutNote] = useState('');
  const [isPayoutSubmitting, setIsPayoutSubmitting] = useState(false);

  const isValidAdminTargetUser = (candidate?: { id?: string | null; name?: string | null; isGuest?: boolean } | null): boolean => {
    if (!candidate) return false;
    if (candidate.isGuest) return false;
    const uid = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    if (!uid) return false;
    const lowerId = uid.toLowerCase();
    if (lowerId === 'guest' || lowerId === 'admin' || lowerId === 'admin-system') return false;
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    if (!name || name.toLowerCase() === 'guest user') return false;
    return true;
  };

  const handlePayoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPayoutSubmitting) return;

    const selectedTargetId = payoutTargetUserId.trim();
    const chosenTarget = usersList.find((u) => isValidAdminTargetUser(u) && String(u.id).trim() === selectedTargetId);
    if (!chosenTarget || !isValidAdminTargetUser(chosenTarget)) {
      onToast('❌ সরাসরি পেআউটের জন্য অনুগ্রহ করে একটি বৈধ টার্গেট ইউজার নির্বাচন করুন!');
      return;
    }

    const amt = Number(payoutAmount);
    if (!amt || amt <= 0) {
      onToast('❌ Please enter a valid payout amount.');
      return;
    }
    if (!payoutPhone.trim() || payoutPhone.length < 11) {
      onToast('❌ Please enter a valid 11-digit receiver phone number.');
      return;
    }
    if (onAdminDirectPayout) {
      setIsPayoutSubmitting(true);
      try {
        const ok = await onAdminDirectPayout(
          amt,
          payoutMethod,
          payoutPhone.trim(),
          payoutNote.trim(),
          String(chosenTarget.id).trim(),
          String(chosenTarget.name).trim()
        );
        if (ok !== false) {
          setPayoutTargetUserId('');
          setPayoutPhone('');
          setPayoutNote('');
          fetchAdminUsersRemote().then((remoteUsers) => {
            if (Array.isArray(remoteUsers) && remoteUsers.length > 0) {
              setUsersList(remoteUsers);
            }
          });
        }
      } finally {
        setIsPayoutSubmitting(false);
      }
    }
  };
  const [isUnlocked, setIsUnlocked] = useState<boolean>(() => !!getAdminToken());
  const [pinError, setPinError] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [showAdminInstallModal, setShowAdminInstallModal] = useState(false);
  const [isStandaloneAdmin, setIsStandaloneAdmin] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any)?.standalone === true)
  );

  // Cancelled Match & Entry Fee Refund Modal State
  const [cancelModalMatch, setCancelModalMatch] = useState<Match | null>(null);
  const [cancelReason, setCancelReason] = useState('পর্যাপ্ত প্লেয়ার না থাকায় / টেকনিক্যাল কারণে ম্যাচ বাতিল করা হয়েছে');
  const [cancelLoading, setCancelLoading] = useState(false);
  const [refundRoster, setRefundRoster] = useState<RefundRosterItem[]>([]);
  const [refundModalLoading, setRefundModalLoading] = useState(false);

  const openCancelRefundModal = async (m: Match) => {
    setCancelModalMatch(m);
    setCancelReason(m.cancelReason || 'পর্যাপ্ত প্লেয়ার না থাকায় / টেকনিক্যাল কারণে ম্যাচ বাতিল করা হয়েছে');
    setRefundRoster([]);
    setRefundModalLoading(true);
    try {
      const res = await fetchMatchRefundStatus(m.id);
      if (res.success) {
        if (res.match) setCancelModalMatch(res.match);
        setRefundRoster(res.roster || []);
      }
    } finally {
      setRefundModalLoading(false);
    }
  };

  const handleConfirmCancelMatch = async (refundImmediately: boolean) => {
    if (!cancelModalMatch) return;
    setCancelLoading(true);
    try {
      const res = await cancelMatchAdmin(cancelModalMatch.id, {
        reason: cancelReason.trim() || 'এডমিন কর্তৃক ম্যাচ বাতিল করা হয়েছে',
        refundImmediately,
      });
      if (res.success) {
        if (res.match) {
          setCancelModalMatch(res.match);
        }
        if (res.refundRoster) setRefundRoster(res.refundRoster);
        const refundedCount = (res.refundedItems || []).length;
        onToast(
          refundImmediately && refundedCount > 0
            ? `❌ ম্যাচ বাতিল হয়েছে এবং ${refundedCount} জন প্লেয়ারকে এন্ট্রি ফি রিফান্ড দেওয়া হয়েছে!`
            : `❌ ম্যাচ "${cancelModalMatch.title}" বাতিল করা হয়েছে।`
        );
        if (onRefresh) await onRefresh();
      } else {
        onToast(`❌ ${res.error || 'ম্যাচ বাতিল করতে ব্যর্থ হয়েছে।'}`);
      }
    } catch (err: any) {
      onToast(`❌ ${err?.message || 'সার্ভার ত্রুটি হয়েছে।'}`);
    } finally {
      setCancelLoading(false);
    }
  };

  const handleRefundPlayersAction = async (opts: { userIds?: string[]; refundAll?: boolean }) => {
    if (!cancelModalMatch) return;
    setCancelLoading(true);
    try {
      const res = await refundCancelledMatchPlayers(cancelModalMatch.id, {
        ...opts,
        reason: cancelReason.trim() || cancelModalMatch.cancelReason,
      });
      if (res.success) {
        if (res.match) {
          setCancelModalMatch(res.match);
        }
        if (res.roster) setRefundRoster(res.roster);
        const items = res.refundedItems || [];
        const totalAmt = items.reduce((acc: number, r: any) => acc + (Number(r.amount) || 0), 0);
        if (items.length > 0) {
          onToast(`💰 ${items.length} জন প্লেয়ারকে মোট ৳${totalAmt} রিফান্ড সম্পন্ন হয়েছে!`);
        } else {
          onToast('ℹ️ কোনো নতুন পেন্ডিং রিফান্ড পাওয়া যায়নি (ইতিমধ্যে রিফান্ড দেওয়া হয়েছে বা ফ্রি ম্যাচ)।');
        }
        if (onRefresh) await onRefresh();
      } else {
        onToast(`❌ ${res.error || 'রিফান্ড সম্পন্ন করা যায়নি।'}`);
      }
    } catch (err: any) {
      onToast(`❌ ${err?.message || 'সার্ভার ত্রুটি হয়েছে।'}`);
    } finally {
      setCancelLoading(false);
    }
  };

  useEffect(() => {
    const handleExpired = () => {
      setIsUnlocked(false);
      setEnteredPin('');
      setPinError('🔒 সেশন মেয়াদ শেষ হয়েছে! পুনরায় অ্যাডমিন পিন দিন।');
    };
    const handleAdminAuthChanged = (evt: any) => {
      if (evt?.detail?.authenticated === false) {
        setIsUnlocked(false);
        setEnteredPin('');
        setPinError('');
        setUsersList([]);
        setMfsWebhookSecret('');
        setMfsSmsRecords([]);
      }
    };
    const handleInstalled = () => setIsStandaloneAdmin(true);
    window.addEventListener('bd_admin_session_expired', handleExpired);
    window.addEventListener('admin_auth_changed', handleAdminAuthChanged as EventListener);
    window.addEventListener('appinstalled', handleInstalled);
    const token = getAdminToken();
    if (token) {
      const base = getBaseApiUrl();
      fetch(`${base}/api/vouchers?t=${Date.now()}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then((res) => {
          if (res.status === 401) {
            handleExpired();
          }
        })
        .catch(() => {});
    }
    return () => {
      window.removeEventListener('bd_admin_session_expired', handleExpired);
      window.removeEventListener('admin_auth_changed', handleAdminAuthChanged as EventListener);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  // Notice Management State
  const [noticeEnabled, setNoticeEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('ff_app_entry_notice');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed.enabled === 'boolean') return parsed.enabled;
      } catch {}
    }
    return notice?.enabled ?? true;
  });
  const [noticeTitle, setNoticeTitle] = useState<string>(() => {
    const saved = localStorage.getItem('ff_app_entry_notice');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.title) return parsed.title;
      } catch {}
    }
    return notice?.title || DEFAULT_APP_NOTICE.title;
  });
  const [noticeLines, setNoticeLines] = useState<string[]>(() => {
    const saved = localStorage.getItem('ff_app_entry_notice');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.content)) return parsed.content;
      } catch {}
    }
    return notice?.content || DEFAULT_APP_NOTICE.content;
  });
  const [newLineText, setNewLineText] = useState<string>('');

  // Sync notice when updated from remote
  React.useEffect(() => {
    if (notice) {
      if (typeof notice.enabled === 'boolean') setNoticeEnabled(notice.enabled);
      if (notice.title) setNoticeTitle(notice.title);
      if (Array.isArray(notice.content)) setNoticeLines(notice.content);
    }
  }, [notice]);

  // Push Notification System Master Active State (stays ACTIVE permanently unless explicitly paused by Admin)
  const [pushSystemActive, setPushSystemActive] = useState<boolean>(() => {
    try {
      return localStorage.getItem('admin_push_system_active') !== 'false';
    } catch {
      return true;
    }
  });

  // Auto Periodic Repeat Push State
  const [autoPushActive, setAutoPushActive] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('admin_auto_push_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.enabled === 'boolean') return parsed.enabled;
      }
    } catch {}
    return settings?.autoPushConfig?.enabled ?? false;
  });
  const [autoPushInterval, setAutoPushInterval] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('admin_auto_push_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.intervalMinutes) return Number(parsed.intervalMinutes);
      }
    } catch {}
    return settings?.autoPushConfig?.intervalMinutes ?? 60;
  });
  const [pushTitle, setPushTitle] = useState<string>(() => {
    try {
      const raw = localStorage.getItem('admin_auto_push_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.title) return parsed.title;
      }
    } catch {}
    return settings?.autoPushConfig?.title || 'সকালের ম্যাচ অ্যাড করা আছে';
  });
  const [pushMessage, setPushMessage] = useState<string>(() => {
    try {
      const raw = localStorage.getItem('admin_auto_push_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.message) return parsed.message;
      }
    } catch {}
    return settings?.autoPushConfig?.message || 'জয়েন করে নিন';
  });
  const [pushCategory, setPushCategory] = useState<'match' | 'deposit' | 'system' | 'room' | 'offer'>(() => {
    try {
      const raw = localStorage.getItem('admin_auto_push_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.category) return parsed.category;
      }
    } catch {}
    return settings?.autoPushConfig?.category || 'match';
  });
  const [pushLinkTab, setPushLinkTab] = useState<TabType>(() => {
    try {
      const raw = localStorage.getItem('admin_auto_push_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.linkTab) return parsed.linkTab;
      }
    } catch {}
    return settings?.autoPushConfig?.linkTab || 'play';
  });

  // Scheduled Notifications State
  const [scheduledNotifications, setScheduledNotifications] = useState<ScheduledNotification[]>(() => {
    try {
      const raw = localStorage.getItem('admin_scheduled_notifications');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [pushSendMode, setPushSendMode] = useState<'instant' | 'schedule' | 'repeat'>('instant');
  const [scheduledDateTime, setScheduledDateTime] = useState<string>('');

  // Sync scheduled notifications on custom event
  useEffect(() => {
    const syncScheduled = async () => {
      try {
        const remote = await fetchScheduledNotifications();
        if (remote) {
          setScheduledNotifications(remote);
          localStorage.setItem('admin_scheduled_notifications', JSON.stringify(remote));
        } else {
          const raw = localStorage.getItem('admin_scheduled_notifications');
          if (raw) setScheduledNotifications(JSON.parse(raw));
        }
      } catch {}
    };
    syncScheduled();
    window.addEventListener('scheduledNotificationsUpdated', syncScheduled);
    return () => window.removeEventListener('scheduledNotificationsUpdated', syncScheduled);
  }, []);

  // Anti-Brute-Force & Security Lockout State
  const [failedAttempts, setFailedAttempts] = useState<number>(() => {
    return Number(localStorage.getItem('admin_failed_attempts') || '0');
  });
  const [lockoutRemainingSec, setLockoutRemainingSec] = useState<number>(() => {
    const lockUntil = Number(localStorage.getItem('admin_lockout_until') || '0');
    const now = Date.now();
    return lockUntil > now ? Math.ceil((lockUntil - now) / 1000) : 0;
  });

  // Lockout Countdown Timer
  React.useEffect(() => {
    const timer = setInterval(() => {
      const lockUntil = Number(localStorage.getItem('admin_lockout_until') || '0');
      const now = Date.now();
      if (lockUntil > now) {
        setLockoutRemainingSec(Math.ceil((lockUntil - now) / 1000));
      } else {
        setLockoutRemainingSec(0);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const now = Date.now();
    const lockUntil = Number(localStorage.getItem('admin_lockout_until') || '0');
    if (lockUntil > now) {
      const rem = Math.ceil((lockUntil - now) / 1000);
      setPinError(`⛔ সিস্টেম সাময়িকভাবে লকড! ${rem} সেকেন্ড অপেক্ষা করুন।`);
      return;
    }

    const inputPin = enteredPin.trim();
    if (!inputPin) return;

    try {
      const result = await verifyAdminPinRemote(inputPin);
      
      if (result.success && result.token) {
        setAdminToken(result.token);

        // Trust server-authoritative role returned by /api/admin/verify-pin
        const verifiedRole: 'owner' | 'moderator' = result.role === 'moderator' ? 'moderator' : 'owner';

        if (verifiedRole === 'owner') {
          handleRoleChange('owner');
          fetchRemoteSettings().catch(() => {});
          onToast('👑 স্বাগতম! অনার অ্যাডমিন প্যানেল (Full Control) আনলক হয়েছে।');
        } else {
          handleRoleChange('moderator');
          setActiveTab('matches');
          onToast('🛡️ স্বাগতম! সাব-অ্যাডমিন প্যানেল আনলক হয়েছে।');
        }

        setIsUnlocked(true);
        setPinError('');
        setFailedAttempts(0);
        localStorage.removeItem('admin_failed_attempts');
        localStorage.removeItem('admin_lockout_until');
        localStorage.setItem('bd_is_admin_mode', 'true');
        sessionStorage.setItem('bd_is_admin_mode', 'true');
        window.dispatchEvent(new CustomEvent('bd_admin_mode_changed', { detail: { isAdmin: true } }));
        window.dispatchEvent(new CustomEvent('admin_auth_changed', { detail: { authenticated: true } }));
        requestDeviceNotificationPermission().catch(() => {});
      } else {
        const newFails = failedAttempts + 1;
        setFailedAttempts(newFails);
        localStorage.setItem('admin_failed_attempts', String(newFails));

        if (newFails >= 5) {
          const lockoutTime = Date.now() + 15 * 60 * 1000;
          localStorage.setItem('admin_lockout_until', String(lockoutTime));
          setLockoutRemainingSec(15 * 60);
          setPinError('🚨 সতর্কবার্তা! ৫ বার ভুল পিন দেওয়ায় প্যানেল ১৫ মিনিটের জন্য লক করা হয়েছে!');
        } else {
          setPinError(result.message || `❌ ভুল পিন কোড! (অবশিষ্ট চেষ্টা: ${5 - newFails})`);
        }
        setEnteredPin('');
      }
    } catch (err) {
      setPinError('⚠️ সার্ভার সংযোগ ত্রুটি! পুনরায় চেষ্টা করুন।');
    }
  };

  const handleChangePin = (e: React.FormEvent) => {
    e.preventDefault();
    if (newPinInput.trim().length < 4) {
      onToast('⚠️ পিন কোড অন্তত ৪ সংখ্যার বা অক্ষরের হতে হবে!');
      return;
    }
    const updatedOwner = newPinInput.trim();
    setAdminPin(updatedOwner);
    if (onUpdateSettings && settings) {
      onUpdateSettings({ ...settings, adminPin: updatedOwner });
    }
    setNewPinInput('');
    onToast(`✅ অনার অ্যাডমিন পিন সফলভাবে পরিবর্তন করা হয়েছে!`);
  };

  const handleChangeModPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (newModPinInput.trim().length < 4) {
      onToast('⚠️ সাব-অ্যাডমিন পিন অন্তত ৪ সংখ্যার বা অক্ষরের হতে হবে!');
      return;
    }
    const updatedMod = newModPinInput.trim();
    setModeratorPin(updatedMod);
    if (onUpdateSettings && settings) {
      onUpdateSettings({ ...settings, moderatorPin: updatedMod });
    }
    setNewModPinInput('');
    onToast(`✅ সাব-অ্যাডমিন (মডারেটর) পিন সফলভাবে পরিবর্তন করা হয়েছে!`);
  };

  const initialAdminUrlTarget = (() => {
    try {
      if (typeof window !== 'undefined') {
        const urlAdminTab = new URLSearchParams(window.location.search).get('adminTab');
        return resolveAdminTabTarget(urlAdminTab, initialPanel || 'T');
      }
    } catch {}
    return { activeTab: null, panelMode: initialPanel || 'T' };
  })();

  const [panelMode, setPanelMode] = useState<'T' | 'D'>(initialAdminUrlTarget.panelMode);
  const [activeTab, setActiveTab] = useState<'matches' | 'rooms' | 'rules' | 'tournament_review' | 'deposits' | 'diamond_deposits' | 'topup_orders' | 'voucher_vault' | 'banners' | 'category_images' | 'push_notifications' | 'notices' | 'settings' | 'pin' | 'security' | 'stats' | 'dashboard' | 'statements' | 'voucher_orders' | 'users' | 'categories' | 'products' | 'packages' | 'auto_vouchers' | 'menus' | 'pages' | 'sliders' | 'popups'>(
    (initialAdminUrlTarget.activeTab as any) || (initialPanel === 'D' ? 'dashboard' : 'matches')
  );
  const [pushSubCount, setPushSubCount] = useState<number>(0);

  useEffect(() => {
    const applyAdminTab = (rawTab?: string | null) => {
      const resolved = resolveAdminTabTarget(rawTab);
      if (resolved.activeTab) {
        if (PANEL_D_ADMIN_TABS.has(resolved.activeTab)) {
          setPanelMode('D');
        }
        setActiveTab(resolved.activeTab as any);
      }
    };
    try {
      const params = new URLSearchParams(window.location.search);
      const urlAdminTab = params.get('adminTab');
      if (urlAdminTab) applyAdminTab(urlAdminTab);
    } catch {}
    const onAdminNav = (e: any) => applyAdminTab(e?.detail?.tab);
    const onSwMessage = (e: MessageEvent) => {
      if (e?.data?.type === 'ADMIN_NAVIGATE_TAB' && e?.data?.tab) {
        applyAdminTab(String(e.data.tab));
      }
    };
    window.addEventListener('admin_navigate_tab', onAdminNav as EventListener);
    if ('serviceWorker' in navigator && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    return () => {
      window.removeEventListener('admin_navigate_tab', onAdminNav as EventListener);
      if ('serviceWorker' in navigator && navigator.serviceWorker) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'push_notifications') {
      fetchPushStatus().then((data) => {
        if (data && typeof data.count === 'number') {
          setPushSubCount(data.count);
        }
      });
    } else if (activeTab === 'categories') {
      fetchTopupCategoriesRemote(true).then((cats) => {
        if (Array.isArray(cats) && cats.length > 0) {
          setCategoriesList(cats);
        }
      });
    } else if (activeTab === 'products') {
      // Fetch categories too for the dropdowns
      fetchTopupCategoriesRemote(true).then((cats) => {
        if (Array.isArray(cats) && cats.length > 0) {
          setCategoriesList(cats);
        }
      });
      fetchTopupProductsRemote(undefined, true).then((prods) => {
        if (Array.isArray(prods) && prods.length > 0) {
          setProductsList(prods as any);
        }
      });
    } else if (activeTab === 'packages' || activeTab === 'dashboard' || activeTab === 'statements') {
      if (activeTab === 'packages') {
        fetchTopupCategoriesRemote(true).then((cats) => {
          if (Array.isArray(cats) && cats.length > 0) {
            setCategoriesList(cats);
          }
        });
        fetchTopupProductsRemote(undefined, true).then((prods) => {
          if (Array.isArray(prods) && prods.length > 0) {
            setProductsList(prods as any);
          }
        });
      }
      fetchTopupPackagesRemote(true).then((pkgs) => {
        if (Array.isArray(pkgs)) {
          setVariationsList(
            pkgs
              .filter((pkg: any) => pkg && !pkg.isArchived)
              .map((pkg: any) => ({
                id: pkg.id,
                categoryId: pkg.categoryId,
                categoryTitle: pkg.categoryTitle,
                productId: pkg.productId,
                productTitle: pkg.productTitle,
                title: pkg.name,
                buyRate: pkg.buyRate || 0,
                price: pkg.price || 0,
                stock: pkg.isOutOfStock ? 'OUT' : '-',
                type: pkg.type || 'Topup',
                fulfillmentType: pkg.fulfillmentType,
                isActive: pkg.isActive !== false,
                isConfigured: pkg.isConfigured !== false && Number(pkg.price || 0) > 0,
                voucherDenomination: pkg.voucherDenomination,
              }))
          );
        }
      });
      if (activeTab === 'dashboard' || activeTab === 'statements') {
        fetchAdminUsersRemote().then((remoteUsers) => {
          if (Array.isArray(remoteUsers) && remoteUsers.length > 0) {
            setUsersList(remoteUsers);
          }
        });
      }
    } else if (activeTab === 'users' || activeTab === 'deposits' || activeTab === 'diamond_deposits') {
      fetchAdminUsersRemote().then((remoteUsers) => {
        if (Array.isArray(remoteUsers) && remoteUsers.length > 0) {
          setUsersList(remoteUsers);
        }
      });
    } else if (activeTab === 'menus' || activeTab === 'pages' || activeTab === 'sliders' || activeTab === 'popups') {
      fetchCmsRemote().then((remoteCms) => {
        if (!remoteCms) return;
        if (Array.isArray(remoteCms.menus) && remoteCms.menus.length > 0) {
          setMenusList(remoteCms.menus as MenuItem[]);
        }
        if (Array.isArray(remoteCms.pages) && remoteCms.pages.length > 0) {
          setPagesList(remoteCms.pages as PageItem[]);
        }
        if (Array.isArray(remoteCms.sliders) && remoteCms.sliders.length > 0) {
          setSlidersList(remoteCms.sliders as SliderItem[]);
        }
        if (Array.isArray(remoteCms.popups) && remoteCms.popups.length > 0) {
          setPopupsList(remoteCms.popups as PopupItem[]);
        }
      });
    }
  }, [activeTab]);

  const prevInitialPanelRef = React.useRef(initialPanel);
  useEffect(() => {
    if (prevInitialPanelRef.current === initialPanel) return;
    prevInitialPanelRef.current = initialPanel;
    if (initialPanel) {
      setPanelMode(initialPanel);
      if (initialPanel === 'D') {
        setActiveTab('dashboard');
      } else {
        setActiveTab('matches');
      }
    }
  }, [initialPanel]);

  useEffect(() => {
    fetchAdminUsersRemote().then((remoteUsers) => {
      if (Array.isArray(remoteUsers) && remoteUsers.length > 0) {
        setUsersList(remoteUsers);
      }
    });
  }, [isUnlocked]);
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  // Users Management State
  interface UserRecord {
    id: string;
    name: string;
    role: 'User' | 'Admin';
    email: string;
    phone: string;
    supportPin: string;
    balance: number;
    diamondBalance?: number;
    status: boolean;
    reseller: boolean;
    autoVouchers?: boolean;
    password?: string;
    createdAt?: number;
    lastLogin?: number;
    isBanned?: boolean;
    banReason?: string;
    bannedAt?: number;
    bannedBy?: string;
    lastDeviceId?: string;
  }

  const [usersList, setUsersList] = useState<UserRecord[]>(() => {
    if (user && !user.isGuest && user.email) {
      return [{
        id: user.id || 'usr_g_d8c882d6014f8da0',
        name: user.username || 'Admin',
        role: (user.email === 'mdmobarokk308@gmail.com' || adminRole === 'owner') ? 'Admin' : 'User',
        email: user.email,
        phone: user.phone || '',
        supportPin: user.phone && user.phone.length >= 6 ? user.phone.slice(-6) : '308308',
        balance: user.balance || 0,
        diamondBalance: user.diamondBalance ?? 0,
        status: true,
        reseller: false,
        autoVouchers: true,
      }];
    }
    return [];
  });

  const [userRoleFilter, setUserRoleFilter] = useState<'All' | 'User' | 'Admin'>('All');
  const [revealedEmails, setRevealedEmails] = useState<Record<string, boolean>>({});

  const maskUserEmail = (email: string): string => {
    if (!email || !email.includes('@')) return email || '-';
    const [local, domain] = email.split('@');
    if (local.length <= 4) {
      return `${local[0]}**${local.slice(-1)}@${domain}`;
    }
    const match = local.match(/\d+/);
    if (match && match.index !== undefined) {
      const startIdx = match.index;
      const cutBefore = Math.max(1, startIdx - 1);
      const cutAfter = Math.min(local.length - 1, startIdx + 1);
      const prefix = local.slice(0, cutBefore);
      const suffix = local.slice(cutAfter + 1);
      return `${prefix}**${suffix}@${domain}`;
    }
    const mid = Math.floor(local.length / 2);
    return `${local.slice(0, mid - 1)}**${local.slice(mid + 1)}@${domain}`;
  };

  const [editingUser, setEditingUser] = useState<UserRecord | null>(null);
  const [showNewUserModal, setShowNewUserModal] = useState(false);
  const [banTargetUser, setBanTargetUser] = useState<UserRecord | null>(null);
  const [banReasonInput, setBanReasonInput] = useState('');
  const [banDeviceOption, setBanDeviceOption] = useState(false);
  const [banSubmitting, setBanSubmitting] = useState(false);
  const [txnFilter, setTxnFilter] = useState<'all' | 'pending' | 'real' | 'suspicious' | 'completed'>('pending');
  const [diamondTxnFilter, setDiamondTxnFilter] = useState<'all' | 'pending' | 'real' | 'suspicious' | 'completed'>('pending');
  const [copiedTrxId, setCopiedTrxId] = useState<string | null>(null);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);

  const [mfsWebhookSecret, setMfsWebhookSecret] = useState<string>('');
  const [mfsSmsRecords, setMfsSmsRecords] = useState<MfsSmsRecord[]>([]);
  const [mfsSmsLoading, setMfsSmsLoading] = useState(false);
  const [showMfsWebhookSecret, setShowMfsWebhookSecret] = useState(false);
  const [manualSmsText, setManualSmsText] = useState('');
  const [mfsSmsSubmitting, setMfsSmsSubmitting] = useState(false);
  const [updatingDepositMode, setUpdatingDepositMode] = useState(false);

  const loadMfsSmsData = async () => {
    setMfsSmsLoading(true);
    try {
      const res = await fetchAdminMfsSmsRemote();
      if (res && res.success) {
        if (res.webhookSecret) setMfsWebhookSecret(res.webhookSecret);
        if (Array.isArray(res.records)) setMfsSmsRecords(res.records);
      }
    } finally {
      setMfsSmsLoading(false);
    }
  };

  useEffect(() => {
    if (isUnlocked && adminRole === 'owner') {
      loadMfsSmsData();
    }
  }, [isUnlocked, adminRole]);

  const assessTransactionRisk = (t: Transaction, allTxns: Transaction[]) => {
    const flags: string[] = [];
    const cleanTrx = String(t.trxId || '').trim().toUpperCase();
    const canonicalTrx = cleanTrx.replace(/[^A-Z0-9]/g, '');
    const phone = String(t.senderNumber || '').trim();
    const amt = Number(t.amount) || 0;

    const FAKE_PATTERNS = [
      '123456', '12345678', '000000', '111111', '222222', '333333', '444444',
      '555555', '666666', '777777', '888888', '999999', 'TEST', 'FAKE', 'ASDF',
      'QWER', 'DEMO', 'DUMMY', 'SAMPLE', 'PAYMENT', 'TRXID', 'FREE', '012345',
      '987654', '654321', 'ABCDEF', 'XXXX',
    ];

    if (!cleanTrx || cleanTrx === 'N/A') {
      if (t.type === 'deposit') flags.push('কোনো TrxID দেওয়া হয়নি');
    } else {
      if (canonicalTrx.length < 6) {
        flags.push('TrxID অস্বাভাবিক ছোট (<৬ অক্ষর)');
      }
      if (FAKE_PATTERNS.some((p) => canonicalTrx.includes(p))) {
        flags.push('পরিচিত ভুয়া কী-ওয়ার্ড বা প্যাটার্ন সনাক্ত');
      }
      if (/^([A-Z0-9])\1+$/.test(canonicalTrx)) {
        flags.push('একই অক্ষরের পুনরাবৃত্তি');
      }
      if (/^([A-Z0-9]{2})\1{2,}$/.test(canonicalTrx)) {
        flags.push('পুনরাবৃত্ত অক্ষর সিকোয়েন্স (e.g. 121212)');
      }
      const dupCount = allTxns.filter(
        (x) =>
          x.id !== t.id &&
          x.trxId &&
          String(x.trxId).trim().toUpperCase().replace(/[^A-Z0-9]/g, '') === canonicalTrx
      ).length;
      if (dupCount > 0) {
        flags.push(`ডুপ্লিকেট TrxID (${dupCount} বার ব্যবহৃত)`);
      }
    }

    if (phone) {
      if (!/^01[3-9]\d{8}$/.test(phone) || /^01[3-9](\d)\1{7}$/.test(phone)) {
        flags.push('অবৈধ বা ভুয়া মোবাইল নম্বর');
      }
    } else {
      flags.push('মোবাইল নম্বর অনুপস্থিত');
    }

    if (t.smsVerificationStatus === 'mismatch' && t.smsMismatchReason) {
      flags.push(`SMS অমিল: ${t.smsMismatchReason}`);
    }

    if (amt <= 0) {
      flags.push('অবৈধ টাকার পরিমাণ');
    }

    const isSuspicious = flags.length > 0;
    return {
      isReal: !isSuspicious,
      isSuspicious,
      flags,
      formatNote: t.method === 'bKash' ? 'bKash ১০-অক্ষর' : t.method === 'Nagad' ? 'Nagad ফরম্যাট' : 'Rocket ফরম্যাট',
    };
  };

  // Order Management & Detailed Edit Modal State
  const [orderStatusFilter, setOrderStatusFilter] = useState<'All' | 'Completed' | 'Processing' | 'Hold' | 'Pending' | 'Cancelled' | 'Auto-processing'>('All');
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [editingOrder, setEditingOrder] = useState<Transaction | null>(null);
  const [editOrderStatus, setEditOrderStatus] = useState<string>('Pending');
  const [editOrderDeliveryMsg, setEditOrderDeliveryMsg] = useState<string>('');
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [voucherOrderStatusFilter, setVoucherOrderStatusFilter] = useState<'All' | 'Completed' | 'Hold' | 'Pending' | 'Cancelled'>('All');

  // Categories State (Video 00:02 - 00:07)
  interface CategoryItem {
    id: string;
    title: string;
    slot: number;
    status: boolean;
    fulfillmentType?: TopupFulfillmentType;
  }

  interface ProductItem {
    id: string;
    categoryId: string;
    title: string;
    variationsCount: number;
    type: 'Topup' | 'In Game' | 'Voucher' | 'Subscription' | 'TOPUP' | 'IN GAME' | 'VOUCHER' | 'SUBSCRIPTION';
    status: boolean;
    slot: number;
    image?: string;
  }

  interface VariationItem {
    id: string;
    categoryId: string;
    categoryTitle?: string;
    productId?: string;
    productTitle?: string;
    title: string;
    buyRate: number;
    price: number;
    stock: string | number;
    type: 'Topup' | 'In Game' | 'Voucher' | 'Subscription' | 'TOPUP' | 'IN GAME' | 'VOUCHER' | 'SUBSCRIPTION';
    fulfillmentType?: TopupFulfillmentType;
    isActive?: boolean;
    isConfigured?: boolean;
    voucherDenomination?: string;
  }

  const [categoriesList, setCategoriesList] = useState<CategoryItem[]>([
    { id: 'cat1', title: 'FREE FIRE', slot: 2, status: true },
    { id: 'cat2', title: 'SPECIAL OFFER', slot: 1, status: true },
    { id: 'cat3', title: 'SUBSCRIPTION', slot: 3, status: true },
  ]);
  const [categorySearchQuery, setCategorySearchQuery] = useState('');
  const [editingCategory, setEditingCategory] = useState<CategoryItem | null>(null);
  const [showNewCategoryModal, setShowNewCategoryModal] = useState(false);

  // Products State (Video 00:08 - 00:18)
  const [productsList, setProductsList] = useState<ProductItem[]>([]);
  const [productTypeFilter, setProductTypeFilter] = useState<'All' | 'Topup' | 'In Game' | 'Voucher' | 'Subscription'>('All');
  const [productSearchQuery, setProductSearchQuery] = useState('');
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [showNewProductModal, setShowNewProductModal] = useState(false);

  // Variations / Packages State (loaded from authoritative server API)
  const [variationsList, setVariationsList] = useState<VariationItem[]>([]);
  const [variationTypeFilter, setVariationTypeFilter] = useState<'All' | 'Topup' | 'In Game' | 'Voucher' | 'Subscription'>('All');
  const [variationSearchQuery, setVariationSearchQuery] = useState('');
  const [editingVariation, setEditingVariation] = useState<VariationItem | null>(null);
  const [showNewVariationModal, setShowNewVariationModal] = useState(false);

  // Auto Vouchers State (Video 00:23 - 01:22)
  const [autoVouchersSubView, setAutoVouchersSubView] = useState<'table' | 'create' | 'list'>('table');
  const [selectedAutoVoucherVariation, setSelectedAutoVoucherVariation] = useState<string>('80 UC UniPin Voucher');
  const [autoVoucherCodesInput, setAutoVoucherCodesInput] = useState<string>('');
  const [autoVoucherFilterStatus, setAutoVoucherFilterStatus] = useState<'All' | 'Available' | 'Sold'>('All');

  // Frontend Menus State (Video 00:02 - 00:22)
  interface MenuItem {
    id: string;
    name: string;
    link: string;
    type: 'User' | 'Both' | 'Guest';
    deviceType: 'both' | 'mobile' | 'desktop';
    status: boolean;
  }

  interface PageItem {
    id: string;
    title: string;
    slug: string;
    content: string;
    status: boolean;
  }

  const [menusList, setMenusList] = useState<MenuItem[]>([
    { id: 'm1', name: 'Account', link: '/account', type: 'User', deviceType: 'both', status: true },
    { id: 'm2', name: 'Codes', link: '/codes', type: 'User', deviceType: 'both', status: true },
    { id: 'm3', name: 'Orders', link: '/orders', type: 'User', deviceType: 'both', status: true },
    { id: 'm4', name: 'Add Money', link: '/add-funds', type: 'User', deviceType: 'both', status: true },
    { id: 'm5', name: 'Topup', link: '/topup', type: 'Guest', deviceType: 'both', status: true },
    { id: 'm6', name: 'Tutorial', link: '/page/tutorials', type: 'Both', deviceType: 'both', status: true },
    { id: 'm7', name: 'Home', link: '/', type: 'Both', deviceType: 'both', status: true },
  ]);
  const [menuSearchQuery, setMenuSearchQuery] = useState('');
  const [showNewMenuModal, setShowNewMenuModal] = useState(false);
  const [editingMenu, setEditingMenu] = useState<MenuItem | null>(null);

  // Frontend Pages State (Video 00:23 - 00:51)
  const [pagesList, setPagesList] = useState<PageItem[]>([
    { id: 'pg1', title: 'Tutorial', slug: 'tutorials', content: 'কিভাবে আমাদের ওয়েবসাইটে একাউন্ট খুলবেন?\nভিডিও দেখতে ক্লিক করুন: See Video\n\nকিভাবে ডিপোজিট করবেন?\nভিডিও দেখতে ক্লিক করুন: See Video\n\nকিভাবে ওয়ালেট ব্যবহার করে অর্ডার করবেন?\nভিডিও দেখতে ক্লিক করুন: See Video\n\nকিভাবে বিকাশ ওয়ালেট ব্যবহার করতে পারেন?\nভিডিও দেখতে ক্লিক করুন: See Video\n\nকিভাবে ফেইসবুক পেজ যুক্ত করতে পারেন?\nভিডিও দেখতে ক্লিক করুন: See Video', status: true },
    { id: 'pg2', title: 'Contact Us', slug: 'contact-us', content: 'আমাদের সাথে সরাসরি যোগাযোগের ঠিকানা ও মাধ্যম।\nইমেইল: support@bdesportsms.app\nহোয়াটসঅ্যাপ কাস্টমার কেয়ার: +8801612456053', status: true },
    { id: 'pg3', title: 'Terms And Conditions', slug: 'terms-and-conditions', content: 'ওয়েবসাইট ব্যবহারের সাধারণ নিয়মাবলী ও শর্তাবলী। সকল গ্রাহক ওয়েবসাইট ব্যবহারের সাথে সাথে শর্তাবলী মেনে চলতে বাধ্য থাকিবেন।', status: true },
    { id: 'pg4', title: 'Return And Refund Policy', slug: 'return-and-refund-policy', content: 'পণ্য ফেরত ও রিফান্ড নীতি। ভুল ইনপুট দিলে অর্ডার বাতিল বা পেন্ডিং হতে পারে। নির্দিষ্ট সময়ের মধ্যে কাস্টমার সাপোর্ট টিমে ইনফর্ম করুন।', status: true },
  ]);
  const [pageSearchQuery, setPageSearchQuery] = useState('');
  const [showNewPageModal, setShowNewPageModal] = useState(false);
  const [editingPage, setEditingPage] = useState<PageItem | null>(null);

  // Frontend Sliders & Popups State (Video 2 & 3)
  interface SliderItem {
    id: string;
    url: string;
    image: string;
    status?: boolean;
  }

  interface PopupItem {
    id: string;
    url: string;
    buttonName: string;
    type: string;
    status: boolean;
    content?: string;
    image?: string;
  }

  const [slidersList, setSlidersList] = useState<SliderItem[]>(() => {
    if (cmsContent?.sliders && cmsContent.sliders.length > 0) {
      return cmsContent.sliders as SliderItem[];
    }
    const saved = localStorage.getItem('bd_sliders_list');
    if (saved) {
      try { return JSON.parse(saved); } catch {}
    }
    return [
      { id: 'sld1', url: localStorage.getItem('admin_telegram_link') || 'https://t.me/bdesportsms', image: 'https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&w=800&q=80', status: true },
      { id: 'sld2', url: 'https://whatsapp.com/', image: 'https://images.unsplash.com/photo-1511512578047-dfb367046420?auto=format&fit=crop&w=800&q=80', status: true },
      { id: 'sld3', url: localStorage.getItem('admin_telegram_link') || 'https://t.me/bdesportsms', image: 'https://images.unsplash.com/photo-1538481199705-c710c4e965fc?auto=format&fit=crop&w=800&q=80', status: true },
    ];
  });
  const [sliderSearchQuery, setSliderSearchQuery] = useState('');
  const [showNewSliderModal, setShowNewSliderModal] = useState(false);
  const [editingSlider, setEditingSlider] = useState<SliderItem | null>(null);

  const [popupsList, setPopupsList] = useState<PopupItem[]>(() => {
    if (cmsContent?.popups && cmsContent.popups.length > 0) {
      return cmsContent.popups as PopupItem[];
    }
    const saved = localStorage.getItem('bd_popups_list');
    if (saved) {
      try { return JSON.parse(saved); } catch {}
    }
    return [
      {
        id: 'pop1',
        url: localStorage.getItem('admin_telegram_link') || 'https://t.me/bdesportsms',
        buttonName: 'টেলিগ্রাম জয়েন করুন',
        type: 'Daily',
        status: true,
        content: 'নতুন ইউজাররা এবং টুর্নামেন্ট প্লেয়াররা আমাদের টেলিগ্রাম চ্যানেলে জয়েন করুন ॥',
        image: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=800&q=80',
      },
    ];
  });
  const [popupSearchQuery, setPopupSearchQuery] = useState('');
  const [showNewPopupModal, setShowNewPopupModal] = useState(false);
  const [editingPopup, setEditingPopup] = useState<PopupItem | null>(null);

  useEffect(() => {
    if (!cmsContent) return;
    if (Array.isArray(cmsContent.menus) && cmsContent.menus.length > 0) {
      setMenusList(cmsContent.menus as MenuItem[]);
    }
    if (Array.isArray(cmsContent.pages) && cmsContent.pages.length > 0) {
      setPagesList(cmsContent.pages as PageItem[]);
    }
    if (Array.isArray(cmsContent.sliders) && cmsContent.sliders.length > 0) {
      setSlidersList(cmsContent.sliders as SliderItem[]);
    }
    if (Array.isArray(cmsContent.popups) && cmsContent.popups.length > 0) {
      setPopupsList(cmsContent.popups as PopupItem[]);
    }
  }, [cmsContent]);

  const persistCmsUpdate = async (next: {
    menus?: MenuItem[];
    pages?: PageItem[];
    sliders?: SliderItem[];
    popups?: PopupItem[];
  }): Promise<boolean> => {
    const nextMenus = next.menus ?? menusList;
    const nextPages = next.pages ?? pagesList;
    const nextSliders = next.sliders ?? slidersList;
    const nextPopups = next.popups ?? popupsList;

    if (next.menus !== undefined) setMenusList(nextMenus);
    if (next.pages !== undefined) setPagesList(nextPages);
    if (next.sliders !== undefined) setSlidersList(nextSliders);
    if (next.popups !== undefined) setPopupsList(nextPopups);

    const payload: CmsContent = {
      menus: nextMenus,
      pages: nextPages,
      sliders: nextSliders,
      popups: nextPopups,
      updatedAt: Date.now(),
    };
    try {
      localStorage.setItem('bd_sliders_list', JSON.stringify(nextSliders));
      localStorage.setItem('bd_popups_list', JSON.stringify(nextPopups));
      localStorage.setItem('bd_esports_cms', JSON.stringify(payload));
    } catch {}
    if (onUpdateCms) {
      onUpdateCms(payload);
    }
    const res = await saveCmsRemote(payload);
    if (!res?.success) {
      onToast(`⚠️ সার্ভার CMS সেভ ব্যর্থ: ${res?.error || 'পুনরায় চেষ্টা করুন'}`);
      return false;
    }
    window.dispatchEvent(new Event('appDataUpdated'));
    return true;
  };

  // System Settings Sub-Tabs
  const [settingsTab, setSettingsTab] = useState<'general' | 'mail' | 'social' | 'seo' | 'notice'>('general');

  // System Settings Form Data with server hydration & safe localStorage persistence
  const [generalSettings, setGeneralSettings] = useState(() => {
    if (settings?.generalSettings) {
      return {
        siteName: settings.generalSettings.siteName || 'BD ESPORTS MS',
        siteTitle: settings.generalSettings.siteTitle || 'BD ESPORTS MS - Free Fire Esports Tournament Platform',
        homePageTitle: settings.generalSettings.homePageTitle || 'BD ESPORTS MS - Main Portal',
        paginatePerPage: settings.generalSettings.paginatePerPage || '20',
        currencyCode: settings.generalSettings.currencyCode || 'BDT',
        currencySymbol: settings.generalSettings.currencySymbol || '৳',
        logoUrl: settings.generalSettings.logoUrl || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=300&q=80',
        enablePWA: settings.generalSettings.enablePWA !== false,
      };
    }
    const saved = localStorage.getItem('bd_general_settings');
    if (saved) {
      try { return JSON.parse(saved); } catch {}
    }
    return {
      siteName: 'BD ESPORTS MS',
      siteTitle: 'BD ESPORTS MS - Free Fire Esports Tournament Platform',
      homePageTitle: 'BD ESPORTS MS - Main Portal',
      paginatePerPage: '20',
      currencyCode: 'BDT',
      currencySymbol: '৳',
      logoUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=300&q=80',
      enablePWA: true,
    };
  });

  const [mailSettings, setMailSettings] = useState(() => {
    const baseMail = {
      smtpFromAddress: settings?.mailSettings?.smtpFromAddress || 'support@bdesportsms.app',
      smtpPort: settings?.mailSettings?.smtpPort || '465',
      smtpHostname: settings?.mailSettings?.smtpHostname || 'mail.bdesportsms.app',
      smtpPassword: '',
      smtpUsername: settings?.mailSettings?.smtpUsername || 'support@bdesportsms.app',
    };
    if (settings?.mailSettings) {
      return baseMail;
    }
    const saved = localStorage.getItem('bd_mail_settings');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return {
          smtpFromAddress: parsed?.smtpFromAddress || baseMail.smtpFromAddress,
          smtpPort: parsed?.smtpPort || baseMail.smtpPort,
          smtpHostname: parsed?.smtpHostname || baseMail.smtpHostname,
          smtpPassword: '',
          smtpUsername: parsed?.smtpUsername || baseMail.smtpUsername,
        };
      } catch {}
    }
    return baseMail;
  });

  const [socialSettings, setSocialSettings] = useState(() => {
    const saved = localStorage.getItem('bd_social_settings');
    if (saved) {
      try { return JSON.parse(saved); } catch {}
    }
    const currentMsg = localStorage.getItem('admin_messenger_link') || localStorage.getItem('permanent_owner_messenger') || 'https://m.me/ch/AbX8q8IRZr3eMBvX/';
    const currentTg = localStorage.getItem('admin_telegram_link') || localStorage.getItem('permanent_owner_telegram') || 'https://t.me/bdesportsms';
    return {
      facebookPageUrl: 'NULL',
      messengerLink: currentMsg,
      youtubeChannelUrl: 'NULL',
      emailAddress: settings?.emailAddress || settings?.socialSettings?.emailAddress || 'mdmobarokk308@gmail.com',
      whatsappSupport: settings?.socialSettings?.whatsappSupport || '+8801612456053',
      telegramSupport: currentTg,
      addMoneyVideoLink: 'NULL',
      telegramLink: currentTg,
      whatsappLink: 'https://wa.me/8801612456053',
      messengerLinkAction: currentMsg,
    };
  });

  useEffect(() => {
    if (settings?.emailAddress) {
      setSocialSettings((prev) => ({ ...prev, emailAddress: settings.emailAddress! }));
    }
  }, [settings?.emailAddress]);

  const [seoSettings, setSeoSettings] = useState(() => {
    if (settings?.seoSettings) {
      return {
        description: settings.seoSettings.description || 'BD ESPORTS MS - Bangladesh\'s Best Free Fire Esports Tournament Platform & Instant Automated Match System.',
        keywords: Array.isArray(settings.seoSettings.keywords) ? settings.seoSettings.keywords : [],
        facebookOgImage: settings.seoSettings.facebookOgImage || '',
        twitterOgImage: settings.seoSettings.twitterOgImage || '',
      };
    }
    const saved = localStorage.getItem('bd_seo_settings');
    if (saved) {
      try { return JSON.parse(saved); } catch {}
    }
    return {
      description: 'BD ESPORTS MS - Bangladesh\'s Best Free Fire Esports Tournament Platform & Instant Automated Match System.',
      keywords: [
        'free fire tournament bd',
        'free fire esports bd',
        'bd esports ms',
        'free fire custom match',
        'free fire duo tournament',
        'free fire solo tournament',
        'esports tournament app bd'
      ],
      facebookOgImage: '',
      twitterOgImage: '',
    };
  });

  useEffect(() => {
    if (settings?.generalSettings) {
      setGeneralSettings((prev: any) => ({ ...prev, ...settings.generalSettings }));
    }
    if (settings?.seoSettings) {
      setSeoSettings((prev: any) => ({
        ...prev,
        ...settings.seoSettings,
        keywords: Array.isArray(settings.seoSettings?.keywords) ? settings.seoSettings.keywords : prev.keywords,
      }));
    }
    if (settings?.mailSettings) {
      setMailSettings((prev) => ({
        ...prev,
        smtpFromAddress: settings.mailSettings?.smtpFromAddress ?? prev.smtpFromAddress,
        smtpPort: settings.mailSettings?.smtpPort ?? prev.smtpPort,
        smtpHostname: settings.mailSettings?.smtpHostname ?? prev.smtpHostname,
        smtpUsername: settings.mailSettings?.smtpUsername ?? prev.smtpUsername,
        smtpPassword: '',
      }));
    }
  }, [settings?.generalSettings, settings?.seoSettings, settings?.mailSettings]);

  const [noticeSettings, setNoticeSettings] = useState(() => {
    const saved = localStorage.getItem('bd_notice_settings');
    if (saved) {
      try { return JSON.parse(saved); } catch {}
    }
    const defaultNoticeText = localStorage.getItem('permanent_owner_notice') || localStorage.getItem('admin_notice_text') || 'Free Fire প্লেয়ারদের আমাদের টুর্নামেন্ট অ্যাপে স্বাগতম ও শুভকামনা! প্রতিদিন টুর্নামেন্ট খেলুন ও ক্যাশ প্রাইজ জিতুন।';
    return {
      enable: true,
      title: 'Notice',
      description: defaultNoticeText,
    };
  });

  // Category & Page Images Management State
  const [categoryImageSubTab, setCategoryImageSubTab] = useState<'tournament' | 'topup' | 'presets'>('tournament');
  const [imageUploadQuality, setImageUploadQuality] = useState<'standard' | 'hd' | 'ultra'>('hd');
  const [tournamentImages, setTournamentImages] = useState<Record<string, string>>(() => {
    if (settings?.tournamentImages && Object.keys(settings.tournamentImages).length > 0) {
      return settings.tournamentImages;
    }
    const saved = localStorage.getItem('bd_esports_settings');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.tournamentImages) return parsed.tournamentImages;
      } catch {}
    }
    return {};
  });

  const [topupImages, setTopupImages] = useState<Record<string, string>>(() => {
    if (settings?.topupImages && Object.keys(settings.topupImages).length > 0) {
      return settings.topupImages;
    }
    const saved = localStorage.getItem('bd_esports_settings');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.topupImages) return parsed.topupImages;
      } catch {}
    }
    return {};
  });

  const tournamentImagesRef = React.useRef<Record<string, string>>(tournamentImages);
  const topupImagesRef = React.useRef<Record<string, string>>(topupImages);

  // Keep local states synced if settings prop updates without wiping out newly uploaded local images
  useEffect(() => {
    if (settings?.tournamentImages && Object.keys(settings.tournamentImages).length > 0) {
      setTournamentImages((prev) => {
        const merged = { ...prev, ...settings.tournamentImages };
        tournamentImagesRef.current = merged;
        return merged;
      });
    }
    if (settings?.topupImages && Object.keys(settings.topupImages).length > 0) {
      setTopupImages((prev) => {
        const merged = { ...prev, ...settings.topupImages };
        topupImagesRef.current = merged;
        return merged;
      });
    }
  }, [settings]);

  const handleUpdateTournamentImage = (categoryId: string, url: string) => {
    const cleanUrl = url ? url.trim() : '';
    if (!cleanUrl) {
      handleResetTournamentImage(categoryId);
      return;
    }
    const updated = { ...tournamentImagesRef.current, [categoryId]: cleanUrl };
    tournamentImagesRef.current = updated;
    setTournamentImages(updated);
    try {
      localStorage.removeItem('bd_esports_tournament_images');
      localStorage.setItem('permanent_tournament_images', JSON.stringify(updated));
    } catch {}
    if (onUpdateSettings) {
      onUpdateSettings({ tournamentImages: updated });
    }
    onToast(`✅ ${categoryId} এর টুর্নামেন্ট ছবি স্থায়ীভাবে সেভ করা হয়েছে!`);
  };

  const handleResetTournamentImage = (categoryId: string) => {
    const updated = { ...tournamentImagesRef.current };
    delete updated[categoryId];
    tournamentImagesRef.current = updated;
    setTournamentImages(updated);
    try {
      localStorage.removeItem('bd_esports_tournament_images');
      localStorage.setItem('permanent_tournament_images', JSON.stringify(updated));
    } catch {}
    if (onUpdateSettings) {
      onUpdateSettings({ tournamentImages: updated });
    }
    onToast(`🔄 ডিফল্ট ছবিতে রিসেট করা হয়েছে!`);
  };

  const TOPUP_ALIAS_GROUPS: Record<string, { canonical: string; aliases: string[] }> = {
    indonesia_uid: { canonical: 'indonesia_uid', aliases: ['indonesia_uid', 'indonesia'] },
    indonesia: { canonical: 'indonesia_uid', aliases: ['indonesia_uid', 'indonesia'] },
    monthly_bd: { canonical: 'monthly_bd', aliases: ['monthly_bd', 'monthly'] },
    monthly: { canonical: 'monthly_bd', aliases: ['monthly_bd', 'monthly'] },
    monthly_offer: { canonical: 'monthly_offer', aliases: ['monthly_offer'] },
    weekly_monthly_combo: { canonical: 'weekly_monthly_combo', aliases: ['weekly_monthly_combo', 'weekly_monthly_offer', 'weekly_monthly'] },
    weekly_monthly_offer: { canonical: 'weekly_monthly_combo', aliases: ['weekly_monthly_combo', 'weekly_monthly_offer', 'weekly_monthly'] },
    weekly_monthly: { canonical: 'weekly_monthly_combo', aliases: ['weekly_monthly_combo', 'weekly_monthly_offer', 'weekly_monthly'] },
    weekly_bd: { canonical: 'weekly_bd', aliases: ['weekly_bd', 'weekly'] },
    weekly: { canonical: 'weekly_bd', aliases: ['weekly_bd', 'weekly'] },
    weekly_offer: { canonical: 'weekly_offer', aliases: ['weekly_offer'] },
    weekly_lite_bd: { canonical: 'weekly_lite_bd', aliases: ['weekly_lite_bd', 'weekly_lite'] },
    weekly_lite: { canonical: 'weekly_lite_bd', aliases: ['weekly_lite_bd', 'weekly_lite'] },
    idcode_bd: { canonical: 'idcode_bd', aliases: ['idcode_bd', 'idcode'] },
    idcode: { canonical: 'idcode_bd', aliases: ['idcode_bd', 'idcode'] },
    ff_ingame_airdrop: { canonical: 'ff_ingame_airdrop', aliases: ['ff_ingame_airdrop', 'airdrop', 'special_airdrop'] },
    airdrop: { canonical: 'ff_ingame_airdrop', aliases: ['ff_ingame_airdrop', 'airdrop', 'special_airdrop'] },
    levelup_pass_bd: { canonical: 'levelup_pass_bd', aliases: ['levelup_pass_bd', 'levelup_bd', 'levelup_pass', 'levelup'] },
    levelup_bd: { canonical: 'levelup_pass_bd', aliases: ['levelup_pass_bd', 'levelup_bd', 'levelup_pass', 'levelup'] },
    levelup: { canonical: 'levelup_pass_bd', aliases: ['levelup_pass_bd', 'levelup_bd', 'levelup_pass', 'levelup'] },
  };

  const handleUpdateTopupImage = (key: string, url: string) => {
    const cleanUrl = url ? url.trim() : '';
    if (!cleanUrl) {
      handleResetTopupImage(key);
      return;
    }
    const group = TOPUP_ALIAS_GROUPS[key];
    const canonicalKey = group ? group.canonical : key;
    const aliasesToClear = group ? group.aliases : [key];

    const updated = { ...topupImagesRef.current };
    for (const k of aliasesToClear) {
      delete updated[k];
    }
    updated[canonicalKey] = cleanUrl;
    updated[key] = cleanUrl;

    topupImagesRef.current = updated;
    setTopupImages(updated);
    try {
      localStorage.removeItem('bd_esports_topup_images');
      localStorage.setItem('permanent_topup_images', JSON.stringify(updated));
    } catch {}
    if (onUpdateSettings) {
      onUpdateSettings({ topupImages: updated });
    }
    onToast(`✅ টপ-আপ কার্ডের ছবি স্থায়ীভাবে সেভ করা হয়েছে!`);
  };

  const handleResetTopupImage = (key: string) => {
    const group = TOPUP_ALIAS_GROUPS[key];
    const keysToDelete = group ? group.aliases : [key];
    const updated = { ...topupImagesRef.current };
    for (const k of keysToDelete) {
      delete updated[k];
    }
    delete updated[key];
    topupImagesRef.current = updated;
    setTopupImages(updated);
    try {
      localStorage.removeItem('bd_esports_topup_images');
      localStorage.setItem('permanent_topup_images', JSON.stringify(updated));
    } catch {}
    if (onUpdateSettings) {
      onUpdateSettings({ topupImages: updated });
    }
    onToast(`🔄 ডিফল্ট ছবিতে রিসেট করা হয়েছে!`);
  };

  const handleCategoryImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    targetType: 'tournament' | 'topup',
    targetId: string
  ) => {
    const file = e.target.files?.[0];
    if (!file) {
      if (typeof window !== 'undefined') (window as any).__isPickingImage = false;
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      onToast('⚠️ ফাইলের সাইজ সর্বোচ্চ 15MB হতে হবে!');
      if (typeof window !== 'undefined') (window as any).__isPickingImage = false;
      return;
    }

    const qualityLabel = imageUploadQuality === 'ultra' ? 'Ultra HD (1920p)' : imageUploadQuality === 'hd' ? 'HD (1280p)' : 'Standard (640p)';
    onToast(`⏳ ${qualityLabel} কোয়ালিটিতে ছবি প্রসেস ও আপলোড করা হচ্ছে...`);
    try {
      const preset = IMAGE_QUALITY_PRESETS[imageUploadQuality] || IMAGE_QUALITY_PRESETS.hd;
      const compressedBase64 = await compressImageFile(file, preset.width, preset.height, preset.quality);
      if (compressedBase64) {
        if (targetType === 'tournament') {
          handleUpdateTournamentImage(targetId, compressedBase64);
        } else {
          handleUpdateTopupImage(targetId, compressedBase64);
        }
        onToast(`✅ ছবি সফলভাবে ${qualityLabel} রেজুলেশনে সেট হয়েছে! উপরে 'SAVE ALL' চাপুন।`);
      } else {
        onToast('❌ ছবি আপলোড ব্যর্থ হয়েছে! পুনরায় চেষ্টা করুন।');
      }
    } catch {
      onToast('❌ ছবি প্রসেস করতে ত্রুটি হয়েছে!');
    } finally {
      if (typeof window !== 'undefined') {
        setTimeout(() => {
          (window as any).__isPickingImage = false;
        }, 1200);
      }
    }
    e.target.value = '';
  };

  // Banner & Video Slider State
  const [localBanners, setLocalBanners] = useState<BannerSlide[]>(() => {
    if (banners && Array.isArray(banners) && banners.length > 0) return banners;
    const saved = localStorage.getItem('bd_esports_banners');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch {}
    }
    return DEFAULT_BANNERS;
  });

  // Banner Form State
  const [editingBannerId, setEditingBannerId] = useState<string | null>(null);

  useEffect(() => {
    if (banners && Array.isArray(banners) && banners.length > 0 && !editingBannerId) {
      setLocalBanners((prev) => {
        if (JSON.stringify(prev) === JSON.stringify(banners)) return prev;
        return banners;
      });
    }
  }, [banners, editingBannerId]);
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [bannerTag, setBannerTag] = useState('');
  const [bannerType, setBannerType] = useState<'custom' | 'image' | 'video'>('custom');
  const [bannerMediaUrl, setBannerMediaUrl] = useState('');
  const [bannerVideoEmbedUrl, setBannerVideoEmbedUrl] = useState('');
  const [bannerBgGradient, setBannerBgGradient] = useState('from-[#1e0a00] via-[#2a1205] to-[#0d0400]');
  const [bannerActionType, setBannerActionType] = useState<'telegram' | 'shop' | 'category' | 'wallet' | 'external_link' | 'none'>('telegram');
  const [bannerActionCategory, setBannerActionCategory] = useState<MatchCategoryKey>('clash_squad');
  const [bannerActionUrl, setBannerActionUrl] = useState('');
  const [bannerActionText, setBannerActionText] = useState('Join Now');
  const [bannerActive, setBannerActive] = useState(true);

  const saveBannersToStateAndServer = (updated: BannerSlide[]) => {
    setLocalBanners(updated);
    localStorage.setItem('bd_esports_banners', JSON.stringify(updated));
    saveBannersRemote(updated);
    if (onUpdateBanners) {
      onUpdateBanners(updated);
    }
  };

  const handleStartEditBanner = (b: BannerSlide) => {
    setEditingBannerId(b.id);
    setBannerTitle(b.title || '');
    setBannerSubtitle(b.subtitle || '');
    setBannerTag(b.tag || '');
    setBannerType(b.type || 'custom');
    setBannerMediaUrl(b.mediaUrl || '');
    setBannerVideoEmbedUrl(b.videoEmbedUrl || '');
    setBannerBgGradient(b.bgGradient || 'from-[#1e0a00] via-[#2a1205] to-[#0d0400]');
    setBannerActionType(b.actionType || 'telegram');
    setBannerActionCategory(b.actionCategory || 'clash_squad');
    setBannerActionUrl(b.actionUrl || '');
    setBannerActionText(b.actionText || 'Join Now');
    setBannerActive(b.active !== false);
  };

  const handleCancelEditBanner = () => {
    setEditingBannerId(null);
    setBannerTitle('');
    setBannerSubtitle('');
    setBannerTag('');
    setBannerType('custom');
    setBannerMediaUrl('');
    setBannerVideoEmbedUrl('');
    setBannerBgGradient('from-[#1e0a00] via-[#2a1205] to-[#0d0400]');
    setBannerActionType('telegram');
    setBannerActionCategory('clash_squad');
    setBannerActionUrl('');
    setBannerActionText('Join Now');
    setBannerActive(true);
  };

  const handleSaveBanner = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bannerTitle.trim()) {
      onToast('⚠️ অনুগ্রহ করে ব্যানারের শিরোনাম (Title) লিখুন!');
      return;
    }

    // Auto-format YouTube embed URL if video type
    let embedUrl = bannerVideoEmbedUrl.trim();
    if (bannerType === 'video' && bannerMediaUrl.trim()) {
      const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
      const match = bannerMediaUrl.match(regExp);
      if (match && match[2].length === 11) {
        embedUrl = `https://www.youtube.com/embed/${match[2]}`;
      }
    }

    if (editingBannerId) {
      // Update existing banner
      const updated = localBanners.map((b) => {
        if (b.id === editingBannerId) {
          return {
            ...b,
            title: bannerTitle.trim(),
            subtitle: bannerSubtitle.trim(),
            tag: bannerTag.trim() || 'BD ESPORTS',
            type: bannerType,
            mediaUrl: bannerMediaUrl.trim(),
            videoEmbedUrl: embedUrl,
            bgGradient: bannerBgGradient,
            actionType: bannerActionType,
            actionCategory: bannerActionCategory,
            actionUrl: bannerActionUrl.trim(),
            actionText: bannerActionText.trim(),
            active: bannerActive,
          };
        }
        return b;
      });
      saveBannersToStateAndServer(updated);
      onToast('✅ স্লাইডার ব্যানার সফলভাবে আপডেট করা হয়েছে!');
    } else {
      // Create new banner
      const newBanner: BannerSlide = {
        id: `banner-${Date.now()}`,
        title: bannerTitle.trim(),
        subtitle: bannerSubtitle.trim(),
        tag: bannerTag.trim() || 'NEW EVENT',
        type: bannerType,
        mediaUrl: bannerMediaUrl.trim(),
        videoEmbedUrl: embedUrl,
        bgGradient: bannerBgGradient,
        actionType: bannerActionType,
        actionCategory: bannerActionCategory,
        actionUrl: bannerActionUrl.trim(),
        actionText: bannerActionText.trim(),
        active: bannerActive,
        order: localBanners.length,
      };
      const updated = [...localBanners, newBanner];
      saveBannersToStateAndServer(updated);
      onToast('🎉 নতুন স্লাইডার ব্যানার সফলভাবে যোগ করা হয়েছে!');
    }

    handleCancelEditBanner();
  };

  const handleDeleteBanner = (id: string) => {
    if (localBanners.length <= 1) {
      onToast('⚠️ অন্তত ১টি ব্যানার থাকা আবশ্যক!');
      return;
    }
    const updated = localBanners.filter((b) => b.id !== id);
    saveBannersToStateAndServer(updated);
    deleteBannerRemote(id);
    onToast('🗑️ ব্যানার মুছে ফেলা হয়েছে।');
  };

  const handleToggleBannerActive = (id: string) => {
    const updated = localBanners.map((b) => (b.id === id ? { ...b, active: !b.active } : b));
    saveBannersToStateAndServer(updated);
    onToast('🔄 ব্যানারের স্ট্যাটাস পরিবর্তন করা হয়েছে!');
  };

  const handleMoveBanner = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= localBanners.length) return;

    const copy = [...localBanners];
    const temp = copy[index];
    copy[index] = copy[targetIdx];
    copy[targetIdx] = temp;
    copy.forEach((item, idx) => {
      item.order = idx;
    });
    saveBannersToStateAndServer(copy);
    onToast('↕️ স্লাইডারের ক্রম পরিবর্তন করা হয়েছে!');
  };

  const [handleResetDefaultBannersConfirm, setPendingConfirmAction] = useState<{
    message: string;
    onConfirm: () => void;
  } | null>(null);

  const handleResetDefaultBanners = () => {
    setPendingConfirmAction({
      message: 'আপনি কি ডিফল্ট ব্যানারগুলো ফিরিয়ে আনতে চান?',
      onConfirm: () => {
        saveBannersToStateAndServer(DEFAULT_BANNERS);
        onToast('🔄 ডিফল্ট ব্যানারগুলো সফলভাবে রিস্টোর করা হয়েছে!');
      },
    });
  };

  // Voucher Vault State (Persistent in localStorage) - Preserve all vouchers entered by Admin
  const [voucherVault, setVoucherVault] = useState<VoucherVaultItem[]>(() => {
    const saved = localStorage.getItem('admin_voucher_vault');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const normalized = normalizeVouchersVault(parsed);
          if (JSON.stringify(normalized) !== saved) {
            localStorage.setItem('admin_voucher_vault', JSON.stringify(normalized));
            syncVouchersToServer(normalized);
          }
          return normalized;
        }
      } catch {
        // fallback
      }
    }
    return [];
  });

  useEffect(() => {
    const handleVouchersUpdated = () => {
      const saved = localStorage.getItem('admin_voucher_vault');
      if (!saved) return;
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const normalized = normalizeVouchersVault(parsed);
          setVoucherVault((prev) => (JSON.stringify(prev) === JSON.stringify(normalized) ? prev : normalized));
        }
      } catch {}
    };
    window.addEventListener('vouchersUpdated', handleVouchersUpdated);
    return () => window.removeEventListener('vouchersUpdated', handleVouchersUpdated);
  }, []);

  // State for adding new vouchers in vault
  const [newVoucherCategory, setNewVoucherCategory] = useState('Garena MY Shell (50 Shells - 115💎)');
  const [newVoucherCodesInput, setNewVoucherCodesInput] = useState('');
  const [newVoucherPinInput, setNewVoucherPinInput] = useState('');
  const [newVoucherNote, setNewVoucherNote] = useState('');
  const [deliveringOrderIds, setDeliveringOrderIds] = useState<Record<string, boolean>>({});
  const isOrderDelivering = (order: Transaction): boolean => {
    const primaryKey = order.orderId || order.id;
    return Boolean(deliveringOrderIds[primaryKey] || (order.id && deliveringOrderIds[order.id]));
  };
  const [voucherFilter, setVoucherFilter] = useState<'all' | 'available' | 'used'>('all');

  // Direct User Balance Adjustment State (Tournament + Diamond independent; explicit selection required)
  const [adjustTargetUserId, setAdjustTargetUserId] = useState<string>('');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustType, setAdjustType] = useState<'add' | 'deduct'>('add');
  const [adjustReason, setAdjustReason] = useState('');
  const [diamondAdjustTargetUserId, setDiamondAdjustTargetUserId] = useState<string>('');
  const [diamondAdjustAmount, setDiamondAdjustAmount] = useState('');
  const [diamondAdjustType, setDiamondAdjustType] = useState<'add' | 'deduct'>('add');
  const [diamondAdjustReason, setDiamondAdjustReason] = useState('');

  const saveVouchersToStorage = (vouchers: VoucherVaultItem[]) => {
    const normalized = normalizeVouchersVault(vouchers);
    setVoucherVault(normalized);
    localStorage.setItem('admin_voucher_vault', JSON.stringify(normalized));
    syncVouchersToServer(normalized);
    try {
      window.dispatchEvent(new Event('vouchersUpdated'));
      window.dispatchEvent(new Event('appDataUpdated'));
    } catch {}
  };

  const handleAddVouchers = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVoucherCodesInput.trim()) {
      onToast('⚠️ অনুগ্রহ করে অন্তত একটি ভাউচার কোড দিন!');
      return;
    }

    // Smart voucher parser: pairs code and pin so 1 voucher + 1 PIN = 1 stock
    const newItems = parseVoucherInputText(
      newVoucherCodesInput,
      newVoucherCategory,
      newVoucherNote,
      newVoucherPinInput
    );

    if (newItems.length === 0) {
      onToast('⚠️ কোনো সঠিক ভাউচার কোড পাওয়া যায়নি!');
      return;
    }

    const updatedVault = [...newItems, ...voucherVault];
    saveVouchersToStorage(updatedVault);
    setNewVoucherCodesInput('');
    setNewVoucherPinInput('');
    setNewVoucherNote('');
    onToast(`✅ সফলভাবে ${newItems.length}টি ভাউচার ভল্টে জমা রাখা হয়েছে!`);
  };

  const handleDeleteVoucher = (voucherId: string) => {
    const updated = voucherVault.filter((v) => v.id !== voucherId);
    saveVouchersToStorage(updated);
    deleteVoucherRemote(voucherId);
    onToast('🗑️ ভাউচার মুছে ফেলা হয়েছে।');
  };

  const resolveAdminOrderFulfillment = (order: Transaction): TopupFulfillmentType => {
    if (
      order.fulfillmentType === 'DIRECT_UID_TOPUP' ||
      order.fulfillmentType === 'INGAME_ACCOUNT' ||
      order.fulfillmentType === 'VOUCHER_CODE'
    ) {
      return order.fulfillmentType;
    }
    if (order.categoryId && ADMIN_AUTHORITATIVE_CATEGORY_FULFILLMENT[order.categoryId]) {
      return ADMIN_AUTHORITATIVE_CATEGORY_FULFILLMENT[order.categoryId];
    }
    if (order.categoryId) {
      const catMatch = categoriesList.find((c) => c.id === order.categoryId);
      if (catMatch?.fulfillmentType) return catMatch.fulfillmentType;
    }
    const pkgMatch = variationsList.find(
      (v) =>
        (order.packageId && v.id === order.packageId) ||
        (order.packageName && v.title.toLowerCase() === order.packageName.toLowerCase())
    );
    if (pkgMatch?.fulfillmentType) return pkgMatch.fulfillmentType;
    const text = `${order.packageName || ''} ${order.description || ''}`;
    if (/airdrop|in-?game/i.test(text)) return 'INGAME_ACCOUNT';
    if (/unipin|voucher/i.test(text)) return 'VOUCHER_CODE';
    return 'DIRECT_UID_TOPUP';
  };

  // Instant Auto-Deliver STRICTLY for VOUCHER_CODE (UniPin Voucher) orders only — server-authoritative
  const handleInstantAutoDeliver = async (order: Transaction) => {
    const fType = resolveAdminOrderFulfillment(order);
    if (fType !== 'VOUCHER_CODE') {
      onToast('⚠️ এটি Direct UID / In-Game অর্ডার — এখানে ভাউচার ভল্ট ব্যবহার করা যাবে না। ম্যানুয়ালি ডেলিভারি দিয়ে Approve & Deliver করুন।');
      return;
    }

    const normStatus = String(order.status || 'pending').trim().toLowerCase();
    if (normStatus === 'rejected' || normStatus === 'cancelled') {
      onToast('❌ বাতিল হওয়া অর্ডারে অটো-ডেলিভারি করা যাবে না।');
      return;
    }
    if (
      normStatus === 'approved' ||
      normStatus === 'completed' ||
      (typeof order.deliveredCode === 'string' && order.deliveredCode.trim().length > 0)
    ) {
      onToast('ℹ️ এই অর্ডারটি ইতিমধ্যেই সম্পন্ন / ডেলিভারি হয়ে গেছে!');
      return;
    }

    const orderIdentifier = order.orderId || order.id;
    if (isOrderDelivering(order) || processingTxnIds[order.id]) {
      return;
    }

    const targetRef = (order.targetUid || order.userId || 'VOUCHER').trim();
    setDeliveringOrderIds((prev) => ({ ...prev, [orderIdentifier]: true }));

    try {
      const botRes = await executeAutoBotTopup({
        orderId: orderIdentifier,
        playerUid: targetRef,
        packageCategory: order.packageName || order.description,
        apiProvider: 'BD_ESPORTS_AUTO_BOT_v2',
      });

      if (!botRes.success || !botRes.deliveredCode) {
        onToast(`❌ ${botRes.error || 'অটো-ডেলিভারি ব্যর্থ হয়েছে! কোনো ভাউচার কাটা হয়নি।'}`);
        return;
      }

      if (Array.isArray(botRes.vouchers)) {
        const normalized = normalizeVouchersVault(botRes.vouchers);
        setVoucherVault(normalized);
        try {
          localStorage.setItem('admin_voucher_vault', JSON.stringify(normalized));
          window.dispatchEvent(new Event('vouchersUpdated'));
        } catch {}
      } else {
        try {
          const remoteVouchers = await fetchRemoteVouchers();
          if (Array.isArray(remoteVouchers)) {
            setVoucherVault(normalizeVouchersVault(remoteVouchers));
          }
        } catch {}
      }

      try {
        window.dispatchEvent(new Event('appDataUpdated'));
      } catch {}

      try {
        await navigator.clipboard.writeText(botRes.deliveredCode);
      } catch {
        // ignore clipboard permission issues
      }

      onToast(
        botRes.alreadyFulfilled
          ? 'ℹ️ এই অর্ডারটি ইতিমধ্যেই ডেলিভারি করা হয়েছিল!'
          : '⚡ ইউনিপিন ভাউচার অটো-ডেলিভারি সম্পন্ন!'
      );
    } finally {
      setDeliveringOrderIds((prev) => {
        const next = { ...prev };
        delete next[orderIdentifier];
        return next;
      });
    }
  };

  const handleCopyUid = (uid: string) => {
    if (!uid) return;
    try {
      navigator.clipboard.writeText(uid);
      setCopiedUid(uid);
      onToast(`📋 UID (${uid}) কপি করা হয়েছে!`);
      setTimeout(() => setCopiedUid(null), 2500);
    } catch {
      onToast(`📋 UID: ${uid}`);
    }
  };
  const [showPinChangeOnLock, setShowPinChangeOnLock] = useState(false);
  const [oldPinInput, setOldPinInput] = useState('');
  const [lockNewPinInput, setLockNewPinInput] = useState('');
  const [lockConfirmPinInput, setLockConfirmPinInput] = useState('');
  const [pinChangeMessage, setPinChangeMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const [isAdjustingBalance, setIsAdjustingBalance] = useState(false);

  const handleAdjustBalanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAdjustingBalance) return;
    const selectedTargetId = adjustTargetUserId.trim();
    const chosenUser = usersList.find((u) => isValidAdminTargetUser(u) && String(u.id).trim() === selectedTargetId);
    if (!chosenUser || !isValidAdminTargetUser(chosenUser)) {
      onToast('❌ অনুগ্রহ করে একটি বৈধ টার্গেট ইউজার সিলেক্ট করুন!');
      return;
    }
    const num = Number(adjustAmount);
    if (!num || num <= 0) {
      onToast('❌ অনুগ্রহ করে সঠিক টাকার পরিমাণ (Amount) লিখুন!');
      return;
    }
    if (onAdjustUserBalance) {
      setIsAdjustingBalance(true);
      try {
        const ok = await onAdjustUserBalance(
          num,
          adjustType,
          adjustReason.trim(),
          String(chosenUser.id).trim(),
          String(chosenUser.name).trim(),
          'tournament'
        );
        if (ok !== false) {
          setAdjustAmount('');
          setAdjustReason('');
          fetchAdminUsersRemote().then((remoteUsers) => {
            if (Array.isArray(remoteUsers) && remoteUsers.length > 0) {
              setUsersList(remoteUsers);
            }
          });
        }
      } finally {
        setIsAdjustingBalance(false);
      }
    }
  };

  const handleAdjustDiamondBalanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAdjustingBalance) return;
    const selectedTargetId = diamondAdjustTargetUserId.trim();
    const chosenUser = usersList.find((u) => isValidAdminTargetUser(u) && String(u.id).trim() === selectedTargetId);
    if (!chosenUser || !isValidAdminTargetUser(chosenUser)) {
      onToast('❌ অনুগ্রহ করে একটি বৈধ টার্গেট ইউজার সিলেক্ট করুন!');
      return;
    }
    const num = Number(diamondAdjustAmount);
    if (!num || num <= 0) {
      onToast('❌ অনুগ্রহ করে সঠিক টাকার পরিমাণ (Amount) লিখুন!');
      return;
    }
    if (onAdjustUserBalance) {
      setIsAdjustingBalance(true);
      try {
        const ok = await onAdjustUserBalance(
          num,
          diamondAdjustType,
          diamondAdjustReason.trim(),
          String(chosenUser.id).trim(),
          String(chosenUser.name).trim(),
          'diamond'
        );
        if (ok !== false) {
          setDiamondAdjustAmount('');
          setDiamondAdjustReason('');
          fetchAdminUsersRemote().then((remoteUsers) => {
            if (Array.isArray(remoteUsers) && remoteUsers.length > 0) {
              setUsersList(remoteUsers);
            }
          });
        }
      } finally {
        setIsAdjustingBalance(false);
      }
    }
  };

  const handleDirectPinReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const currentInput = oldPinInput.trim();
    if (!currentInput) {
      setPinChangeMessage({ text: '❌ বর্তমান পিন দিন!', isError: true });
      return;
    }
    if (lockNewPinInput.trim().length < 4) {
      setPinChangeMessage({ text: '⚠️ নতুন পিন অন্তত ৪ ডিজিটের হতে হবে!', isError: true });
      return;
    }
    if (lockNewPinInput.trim() !== lockConfirmPinInput.trim()) {
      setPinChangeMessage({ text: '❌ নতুন পিন এবং কনফার্ম পিন মিলছে না!', isError: true });
      return;
    }
    try {
      const verifyRes = await verifyAdminPinRemote(currentInput);
      if (!verifyRes.success || verifyRes.role !== 'owner' || !verifyRes.token) {
        setPinChangeMessage({ text: '❌ বর্তমান অনার পিন ভুল হয়েছে!', isError: true });
        return;
      }
      setAdminToken(verifyRes.token);
      const updated = lockNewPinInput.trim();
      setAdminPin(updated);
      if (onUpdateSettings && settings) {
        onUpdateSettings({ ...settings, adminPin: updated });
      }
      setOldPinInput('');
      setLockNewPinInput('');
      setLockConfirmPinInput('');
      setPinChangeMessage({ text: '✅ পিন সফলভাবে পরিবর্তন হয়েছে! এবার নতুন পিন দিয়ে লগইন করুন।', isError: false });
      setTimeout(() => {
        setShowPinChangeOnLock(false);
        setPinChangeMessage(null);
      }, 1500);
    } catch {
      setPinChangeMessage({ text: '⚠️ সার্ভার সংযোগ ত্রুটি! পুনরায় চেষ্টা করুন।', isError: true });
    }
  };

  // Room ID/Pass Editor state
  const [selectedMatchForRoom, setSelectedMatchForRoom] = useState<string>(matches[0]?.id || '');
  const [roomIdInput, setRoomIdInput] = useState<string>('');
  const [roomPassInput, setRoomPassInput] = useState<string>('');

  // Payment settings state (stored in localStorage & synced with server)
  const DUMMY_PAYMENT_NUMBERS = ['01712345678', '01812345678', '019999888775', '01700000000', '01777777777'];
  const getValidPaymentNum = (primary?: string | null, secondary?: string | null, fallback = '01612456053') => {
    const p = primary?.trim();
    if (p && !DUMMY_PAYMENT_NUMBERS.includes(p)) return p;
    const s = secondary?.trim();
    if (s && !DUMMY_PAYMENT_NUMBERS.includes(s)) return s;
    return fallback;
  };

  const [bkashNumber, setBkashNumber] = useState(() => {
    const localVal = localStorage.getItem('tournament_bkash_number') || localStorage.getItem('permanent_owner_bkash') || localStorage.getItem('admin_bkash_number');
    return getValidPaymentNum(settings?.tournamentBkashNumber || settings?.bkashNumber, localVal, '01612456053');
  });
  const [nagadNumber, setNagadNumber] = useState(() => {
    const localVal = localStorage.getItem('tournament_nagad_number') || localStorage.getItem('permanent_owner_nagad') || localStorage.getItem('admin_nagad_number');
    return getValidPaymentNum(settings?.tournamentNagadNumber || settings?.nagadNumber, localVal, '01612456053');
  });
  const [rocketNumber, setRocketNumber] = useState(() => {
    const localVal = localStorage.getItem('tournament_rocket_number') || localStorage.getItem('permanent_owner_rocket') || localStorage.getItem('admin_rocket_number');
    return getValidPaymentNum(settings?.tournamentRocketNumber || settings?.rocketNumber, localVal, '01612456053');
  });
  const [upayNumber, setUpayNumber] = useState(() => {
    const localVal = localStorage.getItem('tournament_upay_number') || localStorage.getItem('permanent_owner_upay') || localStorage.getItem('admin_upay_number');
    return getValidPaymentNum(settings?.tournamentUpayNumber || settings?.upayNumber, localVal, '01612456053');
  });

  const [tournamentBkashNumber, setTournamentBkashNumber] = useState(() => {
    const localVal = localStorage.getItem('tournament_bkash_number') || localStorage.getItem('permanent_owner_bkash') || localStorage.getItem('admin_bkash_number');
    return getValidPaymentNum(settings?.tournamentBkashNumber || settings?.bkashNumber, localVal, '01612456053');
  });
  const [tournamentNagadNumber, setTournamentNagadNumber] = useState(() => {
    const localVal = localStorage.getItem('tournament_nagad_number') || localStorage.getItem('permanent_owner_nagad') || localStorage.getItem('admin_nagad_number');
    return getValidPaymentNum(settings?.tournamentNagadNumber || settings?.nagadNumber, localVal, '01612456053');
  });
  const [tournamentRocketNumber, setTournamentRocketNumber] = useState(() => {
    const localVal = localStorage.getItem('tournament_rocket_number') || localStorage.getItem('permanent_owner_rocket') || localStorage.getItem('admin_rocket_number');
    return getValidPaymentNum(settings?.tournamentRocketNumber || settings?.rocketNumber, localVal, '01612456053');
  });
  const [tournamentUpayNumber, setTournamentUpayNumber] = useState(() => {
    const localVal = localStorage.getItem('tournament_upay_number') || localStorage.getItem('permanent_owner_upay') || localStorage.getItem('admin_upay_number');
    return getValidPaymentNum(settings?.tournamentUpayNumber || settings?.upayNumber, localVal, '01612456053');
  });

  const [topupBkashNumber, setTopupBkashNumber] = useState(() => {
    const localVal = localStorage.getItem('topup_bkash_number');
    return getValidPaymentNum(settings?.topupBkashNumber, localVal, '01612456053');
  });
  const [topupNagadNumber, setTopupNagadNumber] = useState(() => {
    const localVal = localStorage.getItem('topup_nagad_number');
    return getValidPaymentNum(settings?.topupNagadNumber, localVal, '01612456053');
  });
  const [topupRocketNumber, setTopupRocketNumber] = useState(() => {
    const localVal = localStorage.getItem('topup_rocket_number');
    return getValidPaymentNum(settings?.topupRocketNumber, localVal, '01612456053');
  });
  const [topupUpayNumber, setTopupUpayNumber] = useState(() => {
    const localVal = localStorage.getItem('topup_upay_number');
    return getValidPaymentNum(settings?.topupUpayNumber, localVal, '01612456053');
  });
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [processingTxnIds, setProcessingTxnIds] = useState<Record<string, boolean>>({});
  const [telegramLink, setTelegramLink] = useState(() => {
    const val = settings?.telegramLink || localStorage.getItem('permanent_owner_telegram') || localStorage.getItem('admin_telegram_link');
    return val && val.trim() ? val.trim() : 'https://t.me/bdesportsms';
  });
  const [tournamentTelegramLink, setTournamentTelegramLink] = useState(() => {
    const val = settings?.tournamentTelegramLink || settings?.telegramLink || localStorage.getItem('tournament_telegram_link') || localStorage.getItem('permanent_owner_telegram') || localStorage.getItem('admin_telegram_link');
    return val && val.trim() ? val.trim() : 'https://t.me/bdesportsms';
  });
  const [tournamentMessengerLink, setTournamentMessengerLink] = useState(() => {
    const val = settings?.tournamentMessengerLink || localStorage.getItem('tournament_messenger_link');
    return val && val.trim() ? val.trim() : 'https://m.me/bdesportsms';
  });
  const [tournamentWhatsappLink, setTournamentWhatsappLink] = useState(() => {
    const val = settings?.tournamentWhatsappLink || localStorage.getItem('tournament_whatsapp_link');
    return val && val.trim() ? val.trim() : '';
  });
  const [topupWhatsappLink, setTopupWhatsappLink] = useState(() => {
    const val = settings?.topupWhatsappLink || localStorage.getItem('topup_whatsapp_link') || localStorage.getItem('admin_whatsapp_link') || localStorage.getItem('permanent_owner_whatsapp');
    return val && val.trim() ? val.trim() : 'https://wa.me/8801612456053';
  });
  const [topupMessengerLink, setTopupMessengerLink] = useState(() => {
    const val = settings?.topupMessengerLink || settings?.messengerLink || localStorage.getItem('topup_messenger_link') || localStorage.getItem('admin_messenger_link') || localStorage.getItem('permanent_owner_messenger');
    return val && val.trim() ? val.trim() : 'https://m.me/';
  });
  const [topupTelegramLink, setTopupTelegramLink] = useState(() => {
    const val = settings?.topupTelegramLink || localStorage.getItem('topup_telegram_link') || localStorage.getItem('tournament_telegram_link') || localStorage.getItem('admin_telegram_link');
    return val && val.trim() ? val.trim() : 'https://t.me/bdesportsms';
  });
  const [apkDownloadUrl, setApkDownloadUrl] = useState(() => {
    const val = getCleanApkDownloadUrl(settings?.apkDownloadUrl) ||
      getCleanApkDownloadUrl(localStorage.getItem('permanent_owner_apk_url') || localStorage.getItem('admin_apk_download_url') || undefined);
    return val;
  });
  const [adminApkDownloadUrl, setAdminApkDownloadUrl] = useState(() => {
    const val = getCleanApkDownloadUrl(settings?.adminApkDownloadUrl) ||
      getCleanApkDownloadUrl(localStorage.getItem('permanent_owner_admin_apk_url') || localStorage.getItem('admin_panel_apk_url') || undefined);
    return val;
  });
  const [noticeText, setNoticeText] = useState(() => {
    const val = settings?.noticeText || localStorage.getItem('permanent_owner_notice') || localStorage.getItem('admin_notice_text');
    return val && val.trim() ? val.trim() : 'Free Fire আজকের মেগা টুর্নামেন্টে জয়েন করুন ও জিতুন আকর্ষণীয় প্রাইজমানি!';
  });
  const [matchDurations, setMatchDurations] = useState<MatchDurationSettings>(() => ({
    ...DEFAULT_MATCH_DURATION_SETTINGS,
    ...(settings?.matchDurations || {}),
    brMapOverrides: {
      ...DEFAULT_MATCH_DURATION_SETTINGS.brMapOverrides,
      ...(settings?.matchDurations?.brMapOverrides || {}),
    },
    csFormatOverrides: {
      ...DEFAULT_MATCH_DURATION_SETTINGS.csFormatOverrides,
      ...(settings?.matchDurations?.csFormatOverrides || {}),
    },
    loneWolfFormatOverrides: {
      ...DEFAULT_MATCH_DURATION_SETTINGS.loneWolfFormatOverrides,
      ...(settings?.matchDurations?.loneWolfFormatOverrides || {}),
    },
  }));

  // Only update input fields from background sync if not currently active on settings or push_notifications tab,
  // and NEVER overwrite valid numbers/links with dummy values or empty strings
  React.useEffect(() => {
    if (settings && activeTab !== 'settings' && activeTab !== 'push_notifications') {
      const tourBkash = settings.tournamentBkashNumber?.trim() || settings.bkashNumber?.trim();
      if (tourBkash && !DUMMY_PAYMENT_NUMBERS.includes(tourBkash)) {
        setTournamentBkashNumber(tourBkash);
        setBkashNumber(tourBkash);
      }
      const tourNagad = settings.tournamentNagadNumber?.trim() || settings.nagadNumber?.trim();
      if (tourNagad && !DUMMY_PAYMENT_NUMBERS.includes(tourNagad)) {
        setTournamentNagadNumber(tourNagad);
        setNagadNumber(tourNagad);
      }
      const tourRocket = settings.tournamentRocketNumber?.trim() || settings.rocketNumber?.trim();
      if (tourRocket && !DUMMY_PAYMENT_NUMBERS.includes(tourRocket)) {
        setTournamentRocketNumber(tourRocket);
        setRocketNumber(tourRocket);
      }
      const tourUpay = settings.tournamentUpayNumber?.trim() || settings.upayNumber?.trim();
      if (tourUpay && !DUMMY_PAYMENT_NUMBERS.includes(tourUpay)) {
        setTournamentUpayNumber(tourUpay);
        setUpayNumber(tourUpay);
      }

      if (settings.topupBkashNumber && !DUMMY_PAYMENT_NUMBERS.includes(settings.topupBkashNumber.trim())) {
        setTopupBkashNumber(settings.topupBkashNumber.trim());
      }
      if (settings.topupNagadNumber && !DUMMY_PAYMENT_NUMBERS.includes(settings.topupNagadNumber.trim())) {
        setTopupNagadNumber(settings.topupNagadNumber.trim());
      }
      if (settings.topupRocketNumber && !DUMMY_PAYMENT_NUMBERS.includes(settings.topupRocketNumber.trim())) {
        setTopupRocketNumber(settings.topupRocketNumber.trim());
      }
      if (settings.topupUpayNumber && !DUMMY_PAYMENT_NUMBERS.includes(settings.topupUpayNumber.trim())) {
        setTopupUpayNumber(settings.topupUpayNumber.trim());
      }
      if (settings.telegramLink && settings.telegramLink.trim()) {
        setTelegramLink(settings.telegramLink.trim());
      }
      if (settings.tournamentTelegramLink && settings.tournamentTelegramLink.trim()) {
        setTournamentTelegramLink(settings.tournamentTelegramLink.trim());
      }
      if (settings.tournamentMessengerLink && settings.tournamentMessengerLink.trim()) {
        setTournamentMessengerLink(settings.tournamentMessengerLink.trim());
      }
      if (settings.tournamentWhatsappLink && settings.tournamentWhatsappLink.trim()) {
        setTournamentWhatsappLink(settings.tournamentWhatsappLink.trim());
      }
      if (settings.topupWhatsappLink && settings.topupWhatsappLink.trim()) {
        setTopupWhatsappLink(settings.topupWhatsappLink.trim());
      }
      if (settings.topupMessengerLink && settings.topupMessengerLink.trim()) {
        setTopupMessengerLink(settings.topupMessengerLink.trim());
      }
      if (settings.topupTelegramLink && settings.topupTelegramLink.trim()) {
        setTopupTelegramLink(settings.topupTelegramLink.trim());
      }
      const incomingUserApk = getCleanApkDownloadUrl(settings.apkDownloadUrl);
      if (incomingUserApk) {
        setApkDownloadUrl(incomingUserApk);
      }
      const incomingAdminApk = getCleanApkDownloadUrl(settings.adminApkDownloadUrl);
      if (incomingAdminApk) {
        setAdminApkDownloadUrl(incomingAdminApk);
      }
      if (settings.noticeText && settings.noticeText.trim()) {
        setNoticeText(settings.noticeText);
      }
      if (settings.autoPushConfig) {
        if (typeof settings.autoPushConfig.enabled === 'boolean') setAutoPushActive(settings.autoPushConfig.enabled);
        if (settings.autoPushConfig.intervalMinutes) setAutoPushInterval(settings.autoPushConfig.intervalMinutes);
        if (settings.autoPushConfig.title) setPushTitle(settings.autoPushConfig.title);
        if (settings.autoPushConfig.message) setPushMessage(settings.autoPushConfig.message);
        if (settings.autoPushConfig.category) setPushCategory(settings.autoPushConfig.category);
        if (settings.autoPushConfig.linkTab) setPushLinkTab(settings.autoPushConfig.linkTab);
      }
      if (settings.matchDurations) {
        setMatchDurations({
          ...DEFAULT_MATCH_DURATION_SETTINGS,
          ...settings.matchDurations,
          brMapOverrides: { ...(settings.matchDurations.brMapOverrides || {}) },
          csFormatOverrides: { ...(settings.matchDurations.csFormatOverrides || {}) },
          loneWolfFormatOverrides: { ...(settings.matchDurations.loneWolfFormatOverrides || {}) },
        });
      }
    }
  }, [settings, activeTab]);



  // New Match Form State
  const [globalMatchPublishMode, setGlobalMatchPublishMode] = useState<'manual' | 'auto'>(
    settings?.matchPublishMode || 'manual'
  );
  const [newMatchPublishOption, setNewMatchPublishOption] = useState<'manual' | 'auto'>(
    settings?.matchPublishMode || 'manual'
  );
  const [newMatchTitle, setNewMatchTitle] = useState('Solo Rush | Bermuda');
  const [newCategory, setNewCategory] = useState<MatchCategoryKey>('lone_wolf');
  const [newEntryType, setNewEntryType] = useState<'Solo' | 'Duo' | 'Squad'>('Solo');
  const [newScheduleTime, setNewScheduleTime] = useState('Today at 09:00 PM');
  const [newWinPrize, setNewWinPrize] = useState(50);
  const [newPosition2Prize, setNewPosition2Prize] = useState('');
  const [newPosition3Prize, setNewPosition3Prize] = useState('');
  const [newPosition4Prize, setNewPosition4Prize] = useState('');
  const [newPosition5Prize, setNewPosition5Prize] = useState('');
  const [newPrizeNote, setNewPrizeNote] = useState('');
  const [newTotalPrizePool, setNewTotalPrizePool] = useState('');
  const [newExtraPositions, setNewExtraPositions] = useState<{ position: number; label: string; prize: number }[]>([]);
  const [newEntryFee, setNewEntryFee] = useState(20);
  const [newPerKill, setNewPerKill] = useState(0);
  const [newMap, setNewMap] = useState<'Bermuda' | 'Purgatory' | 'Kalahari' | 'Alpine' | 'Nexterra'>('Bermuda');
  const [newTotalSlots, setNewTotalSlots] = useState(2);
  const [newDurationOverrideMinutes, setNewDurationOverrideMinutes] = useState('');

  // Smart slot handler when category or entry type changes for new match
  const handleNewCategoryChange = (cat: MatchCategoryKey) => {
    setNewCategory(cat);
    if (cat === 'lone_wolf' || cat === 'lone_wolf_1v1' || cat === 'lw_head_host') {
      if (newEntryType === 'Solo') {
        setNewTotalSlots(2);
      } else if (newEntryType === 'Duo') {
        setNewTotalSlots(4);
      } else {
        setNewEntryType('Solo');
        setNewTotalSlots(2);
      }
    } else if (cat === 'cs_2v2') {
      setNewEntryType('Duo');
      setNewTotalSlots(4);
    } else if (cat === 'clash_squad') {
      setNewEntryType('Squad');
      setNewTotalSlots(8);
    } else {
      setNewTotalSlots(48);
    }
  };

  const handleNewEntryTypeChange = (type: 'Solo' | 'Duo' | 'Squad') => {
    setNewEntryType(type);
    if (type === 'Solo') {
      // Solo default is 2 spots (1v1) for Lone Wolf/CS or customizable
      if (newCategory === 'lone_wolf' || newCategory === 'cs_2v2') {
        setNewTotalSlots(2);
      } else if (newCategory === 'clash_squad') {
        setNewTotalSlots(2);
      } else {
        // Full map solo can be 48 or 2
        if (newTotalSlots === 4 || newTotalSlots === 8) setNewTotalSlots(2);
      }
    } else if (type === 'Duo') {
      // Duo default is 4 spots (2v2)
      setNewTotalSlots(4);
    } else if (type === 'Squad') {
      // Squad default is 8 spots (4v4 CS) or 48 for BR
      if (newCategory === 'clash_squad') {
        setNewTotalSlots(8);
      } else {
        setNewTotalSlots(48);
      }
    }
  };

  // Edit Match State
  const [editingMatch, setEditingMatch] = useState<Match | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<MatchCategoryKey>('br_match');
  const [editEntryType, setEditEntryType] = useState<'Solo' | 'Duo' | 'Squad'>('Solo');
  const [editScheduleTime, setEditScheduleTime] = useState('');
  const [editWinPrize, setEditWinPrize] = useState(500);
  const [editPosition2Prize, setEditPosition2Prize] = useState('');
  const [editPosition3Prize, setEditPosition3Prize] = useState('');
  const [editPosition4Prize, setEditPosition4Prize] = useState('');
  const [editPosition5Prize, setEditPosition5Prize] = useState('');
  const [editPrizeNote, setEditPrizeNote] = useState('');
  const [editTotalPrizePool, setEditTotalPrizePool] = useState('');
  const [editExtraPositions, setEditExtraPositions] = useState<{ position: number; label: string; prize: number }[]>([]);
  const [editEntryFee, setEditEntryFee] = useState(20);
  const [editPerKill, setEditPerKill] = useState(10);
  const [editMap, setEditMap] = useState<'Bermuda' | 'Purgatory' | 'Kalahari' | 'Alpine' | 'Nexterra'>('Bermuda');
  const [editTotalSlots, setEditTotalSlots] = useState(48);
  const [editDurationOverrideMinutes, setEditDurationOverrideMinutes] = useState('');
  const [newCustomRules, setNewCustomRules] = useState('');
  const [editCustomRules, setEditCustomRules] = useState('');

  const getInitialMatchRulesEditorText = (match?: Match | null): string => {
    if (!match) return '';
    const effective = getEffectiveRulesForMatch(match, settings);
    return effective.isPlaceholder ? '' : effective.rules;
  };

  const getInitialCategoryRulesEditorText = (categoryKey: RuleCategoryKey): string => {
    const catRules = getRulesForCategory(categoryKey, settings);
    return catRules.isPlaceholder ? '' : catRules.rules;
  };

  // Match Rules Studio States
  const [rulesSelectedMatchId, setRulesSelectedMatchId] = useState<string>(() => (matches[0]?.id || ''));
  const [rulesEditorText, setRulesEditorText] = useState<string>(() => getInitialMatchRulesEditorText(matches[0]));
  const [rulesTabMode, setRulesTabMode] = useState<'match' | 'category'>('match');
  const [rulesSelectedCategory, setRulesSelectedCategory] = useState<RuleCategoryKey>('Solo FullMap');
  const [categoryEditorText, setCategoryEditorText] = useState<string>(() =>
    getInitialCategoryRulesEditorText('Solo FullMap')
  );

  const rulesSelectedMatch = matches.find((m) => m.id === rulesSelectedMatchId) || matches[0] || null;

  const handleLoadSavedCategoryTemplate = (
    categoryKey: RuleCategoryKey,
    setter: (value: string) => void
  ) => {
    const catRules = getRulesForCategory(categoryKey, settings);
    if (catRules.isPlaceholder) {
      onToast(
        `⚠️ "${categoryKey}" ক্যাটাগরির রুলস এখনো কনফিগার করা হয়নি। আগে "ক্যাটাগরি ডিফল্ট রুলস" ট্যাব থেকে সেট করুন অথবা নিচে নিজস্ব রুলস লিখুন।`
      );
      return;
    }
    setter(catRules.rules);
    onToast(`📋 "${categoryKey}" ক্যাটাগরির সংরক্ষিত রুলস লোড করা হয়েছে!`);
  };

  // Save rules for selected match
  const handleSaveMatchRules = () => {
    if (!rulesSelectedMatch) {
      onToast('❌ কোনো ম্যাচ সিলেক্ট করা হয়নি!');
      return;
    }
    const rawTrimmed = rulesEditorText.trim();
    if (rawTrimmed && isUnconfiguredRulePlaceholder(rawTrimmed)) {
      onToast('⚠️ আনকনফিগার্ড প্লেসহোল্ডার টেক্সট অফিশিয়াল ম্যাচ রুলস হিসেবে সেভ করা যাবে না! আসল রুলস লিখুন অথবা খালি রেখে ক্লিয়ার করুন।');
      return;
    }

    const cleanText = sanitizeCustomRulesInput(rawTrimmed) || '';
    const updatedMatch: Match = {
      ...rulesSelectedMatch,
      customRules: cleanText || undefined,
    };
    onUpdateMatch(updatedMatch);

    const nextRulesByMatch = { ...(settings?.customRulesByMatch || {}) };
    if (cleanText) {
      nextRulesByMatch[rulesSelectedMatch.id] = cleanText;
    } else {
      delete nextRulesByMatch[rulesSelectedMatch.id];
    }
    if (onUpdateSettings) {
      onUpdateSettings({ customRulesByMatch: nextRulesByMatch });
    }
    saveRemoteSettings({ ...(settings || {}), customRulesByMatch: nextRulesByMatch });
    onToast(
      cleanText
        ? `🎉 "${rulesSelectedMatch.title}" ম্যাচের কাস্টম রুলস সফলভাবে সেভ হয়েছে!`
        : `🧹 "${rulesSelectedMatch.title}" ম্যাচের কাস্টম রুলস মুছে ফেলা হয়েছে।`
    );
  };

  // Reset match rules back to configured category rules (or clear if unconfigured)
  const handleResetMatchRulesToDefault = () => {
    if (!rulesSelectedMatch) return;
    const catKey = getMatchCategoryRuleKey(rulesSelectedMatch);
    const catRules = getRulesForCategory(catKey, settings);
    if (catRules.isPlaceholder) {
      setRulesEditorText('');
      onToast(
        `🔄 "${catKey}" ক্যাটাগরির কোনো সংরক্ষিত রুলস এখনো নেই — এডিটর খালি করা হয়েছে। ম্যাচের নিজস্ব রুলস বাদ দিতে Save Rules চাপুন।`
      );
      return;
    }
    setRulesEditorText(catRules.rules);
    onToast(`🔄 "${catKey}" এর সংরক্ষিত ক্যাটাগরি রুলস লোড করা হয়েছে! সেভ করতে Save Rules বাটনে চাপ দিন।`);
  };

  // Save category default rules (empty input removes only this category override)
  const handleSaveCategoryDefaultRules = () => {
    const result = buildUpdatedCategoryRulesMap(
      settings?.customRulesByCategory,
      rulesSelectedCategory,
      categoryEditorText
    );
    if (result.action === 'rejected_placeholder') {
      onToast('⚠️ আনকনফিগার্ড প্লেসহোল্ডার টেক্সট অফিশিয়াল ক্যাটাগরি রুলস হিসেবে সেভ করা যাবে না! আসল রুলস লিখুন অথবা খালি রেখে সেভ করুন।');
      return;
    }
    if (onUpdateSettings) {
      onUpdateSettings({ customRulesByCategory: result.nextRulesByCategory });
    }
    saveRemoteSettings({ ...(settings || {}), customRulesByCategory: result.nextRulesByCategory });
    if (result.action === 'removed') {
      setCategoryEditorText('');
      onToast(`🧹 "${rulesSelectedCategory}" ক্যাটাগরির কাস্টম রুলস মুছে ফেলা হয়েছে।`);
    } else {
      onToast(`🎉 "${rulesSelectedCategory}" ক্যাটাগরির কাস্টম রুলস সফলভাবে সেভ হয়েছে!`);
    }
  };

  const handleEditCategoryChange = (cat: MatchCategoryKey) => {
    setEditCategory(cat);
    if (cat === 'lone_wolf') {
      if (editEntryType === 'Solo') setEditTotalSlots(2);
      else if (editEntryType === 'Duo') setEditTotalSlots(4);
      else setEditTotalSlots(2);
    } else if (cat === 'cs_2v2') {
      setEditEntryType('Duo');
      setEditTotalSlots(4);
    } else if (cat === 'clash_squad') {
      setEditEntryType('Squad');
      setEditTotalSlots(8);
    }
  };

  const handleEditEntryTypeChange = (type: 'Solo' | 'Duo' | 'Squad') => {
    setEditEntryType(type);
    if (type === 'Solo') {
      setEditTotalSlots(2);
    } else if (type === 'Duo') {
      setEditTotalSlots(4);
    } else if (type === 'Squad') {
      if (editCategory === 'clash_squad') setEditTotalSlots(8);
      else setEditTotalSlots(48);
    }
  };

  const startEditing = (m: Match) => {
    setEditingMatch(m);
    setEditTitle(m.title);
    setEditCategory(m.category);
    setEditEntryType(m.entryType);
    setEditScheduleTime(m.scheduleTime);
    setEditWinPrize(m.winPrize);
    setEditEntryFee(m.entryFee);
    setEditPerKill(m.perKill);
    setEditMap(m.map);
    setEditTotalSlots(m.totalSlots);

    // Extract custom positions
    const pos2 = m.customPositions?.find((p) => p.position === 2)?.prize;
    const pos3 = m.customPositions?.find((p) => p.position === 3)?.prize;
    const pos4 = m.customPositions?.find((p) => p.position === 4)?.prize;
    const pos5 = m.customPositions?.find((p) => p.position === 5)?.prize;
    const extras = m.customPositions?.filter((p) => p.position > 5) || [];

    setEditPosition2Prize(pos2 !== undefined && pos2 > 0 ? String(pos2) : '');
    setEditPosition3Prize(pos3 !== undefined && pos3 > 0 ? String(pos3) : '');
    setEditPosition4Prize(pos4 !== undefined && pos4 > 0 ? String(pos4) : '');
    setEditPosition5Prize(pos5 !== undefined && pos5 > 0 ? String(pos5) : '');
    setEditPrizeNote(m.prizeNote || '');
    setEditTotalPrizePool(m.totalPrizePool ? String(m.totalPrizePool) : '');
    setEditExtraPositions(extras);
    setEditCustomRules(sanitizeCustomRulesInput(m.customRules || settings?.customRulesByMatch?.[m.id]) || '');
    setEditDurationOverrideMinutes(
      m.durationOverrideMinutes && m.durationOverrideMinutes > 0
        ? String(m.durationOverrideMinutes)
        : ''
    );
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMatch) return;

    // Build customPositions list
    const customPositions: { position: number; label: string; prize: number }[] = [
      { position: 1, label: 'Winner', prize: Number(editWinPrize) || 0 },
    ];
    if (Number(editPosition2Prize) > 0) {
      customPositions.push({ position: 2, label: '2nd Position', prize: Number(editPosition2Prize) });
    }
    if (Number(editPosition3Prize) > 0) {
      customPositions.push({ position: 3, label: '3rd Position', prize: Number(editPosition3Prize) });
    }
    if (Number(editPosition4Prize) > 0) {
      customPositions.push({ position: 4, label: '4th Position', prize: Number(editPosition4Prize) });
    }
    if (Number(editPosition5Prize) > 0) {
      customPositions.push({ position: 5, label: '5th Position', prize: Number(editPosition5Prize) });
    }
    editExtraPositions.forEach((extra) => {
      if (Number(extra.prize) > 0) {
        customPositions.push({
          position: extra.position,
          label: extra.label || `${extra.position}th Position`,
          prize: Number(extra.prize),
        });
      }
    });

    const parsedTotalPool = editTotalPrizePool ? Number(editTotalPrizePool) : undefined;

    const catLabelMap: Record<MatchCategoryKey, string> = {
      br_match: 'BR DUO MATCH',
      br_solo: 'BR SOLO MATCH',
      br_pro_league: 'BR PRO LEAGUE',
      br_survival: 'SOLO SURVIVAL',
      lone_wolf: 'LONE WOLF',
      lw_head_host: 'LONE WOLF HEADSHOT',
      clash_squad: 'CLASH SQUAD',
      cs_2v2: 'CS 1v1_2v2',
      lone_wolf_1v1: 'LONE WOLF 1vs1',
      lost_to_win: 'LOST TO WIN',
      extreme_tour: 'EXTREME TOUR',
      free_match: 'FREE MATCH',
    };

    const updated: Match = {
      ...editingMatch,
      title: editTitle,
      category: editCategory,
      categoryLabel: catLabelMap[editCategory] || 'SPECIAL MATCH',
      entryType: editEntryType,
      scheduleTime: editScheduleTime,
      winPrize: Number(editWinPrize),
      entryFee: Number(editEntryFee),
      perKill: Number(editPerKill),
      map: editMap,
      totalSlots: Number(editTotalSlots),
      customPositions: customPositions.length > 1 ? customPositions : undefined,
      prizeNote: editPrizeNote.trim() || undefined,
      totalPrizePool: parsedTotalPool,
      customRules: sanitizeCustomRulesInput(editCustomRules) || undefined,
      durationOverrideMinutes:
        editDurationOverrideMinutes && Number(editDurationOverrideMinutes) >= 1
          ? Math.min(240, Math.round(Number(editDurationOverrideMinutes)))
          : undefined,
    };
    onUpdateMatch(updated);
    setEditingMatch(null);
    setEditCustomRules('');
    setEditDurationOverrideMinutes('');
    onToast(`✅ Match "${editTitle}" updated successfully!`);
  };

  const handleSaveRoomDetails = (matchId: string) => {
    const target = matches.find((m) => m.id === matchId);
    if (!target) return;

    const updated: Match = {
      ...target,
      roomId: roomIdInput.trim(),
      roomPass: roomPassInput.trim(),
      status: target.status === 'upcoming' && roomIdInput ? 'ongoing' : target.status,
    };
    onUpdateMatch(updated);
    onToast(`✅ Match Room ID & Pass updated for: ${target.title}`);
  };

  const handleCreateMatch = (e: React.FormEvent) => {
    e.preventDefault();
    const id = `m-${Date.now().toString().slice(-6)}`;
    const catLabelMap: Record<MatchCategoryKey, string> = {
      br_match: 'BR DUO MATCH',
      br_solo: 'BR SOLO MATCH',
      br_pro_league: 'BR PRO LEAGUE',
      br_survival: 'SOLO SURVIVAL',
      lone_wolf: 'LONE WOLF',
      lw_head_host: 'LONE WOLF HEADSHOT',
      clash_squad: 'CLASH SQUAD',
      cs_2v2: 'CS 1v1_2v2',
      lone_wolf_1v1: 'LONE WOLF 1vs1',
      lost_to_win: 'LOST TO WIN',
      extreme_tour: 'EXTREME TOUR',
      free_match: 'FREE MATCH',
    };

    // Build custom positions list
    const customPositions: { position: number; label: string; prize: number }[] = [
      { position: 1, label: 'Winner', prize: Number(newWinPrize) || 0 },
    ];
    if (Number(newPosition2Prize) > 0) {
      customPositions.push({ position: 2, label: '2nd Position', prize: Number(newPosition2Prize) });
    }
    if (Number(newPosition3Prize) > 0) {
      customPositions.push({ position: 3, label: '3rd Position', prize: Number(newPosition3Prize) });
    }
    if (Number(newPosition4Prize) > 0) {
      customPositions.push({ position: 4, label: '4th Position', prize: Number(newPosition4Prize) });
    }
    if (Number(newPosition5Prize) > 0) {
      customPositions.push({ position: 5, label: '5th Position', prize: Number(newPosition5Prize) });
    }
    newExtraPositions.forEach((extra) => {
      if (Number(extra.prize) > 0) {
        customPositions.push({
          position: extra.position,
          label: extra.label || `${extra.position}th Position`,
          prize: Number(extra.prize),
        });
      }
    });

    const parsedTotalPool = newTotalPrizePool ? Number(newTotalPrizePool) : undefined;
    const createdNow = Date.now();
    const publishMode = newMatchPublishOption;
    const publishAt = publishMode === 'auto' ? createdNow + 12 * 60 * 60 * 1000 : createdNow;

    const newMatch: Match = {
      id,
      title: newMatchTitle,
      category: newCategory,
      categoryLabel: catLabelMap[newCategory] || 'SPECIAL MATCH',
      entryType: newEntryType,
      scheduleTime: newScheduleTime,
      winPrize: Number(newWinPrize),
      entryFee: Number(newEntryFee),
      perKill: Number(newPerKill),
      map: newMap,
      version: 'MOBILE',
      totalSlots: Number(newTotalSlots),
      joinedPlayers: [],
      status: 'upcoming',
      roomId: '',
      roomPass: '',
      customPositions: customPositions.length > 1 ? customPositions : undefined,
      prizeNote: newPrizeNote.trim() || undefined,
      totalPrizePool: parsedTotalPool,
      createdAt: createdNow,
      publishMode,
      publishAt,
      customRules: sanitizeCustomRulesInput(newCustomRules) || undefined,
      durationOverrideMinutes:
        newDurationOverrideMinutes && Number(newDurationOverrideMinutes) >= 1
          ? Math.min(240, Math.round(Number(newDurationOverrideMinutes)))
          : undefined,
    };

    onAddMatch(newMatch);
    onToast(`🎉 New match "${newMatchTitle}" created successfully!`);
    setNewMatchTitle('');
    setNewScheduleTime('');
    setNewPosition2Prize('');
    setNewPosition3Prize('');
    setNewPosition4Prize('');
    setNewPosition5Prize('');
    setNewPrizeNote('');
    setNewTotalPrizePool('');
    setNewCustomRules('');
    setNewDurationOverrideMinutes('');
    setNewExtraPositions([]);
    setActiveTab('matches');
  };

  const handlePaymentFieldBlur = async (patch: Partial<AppSettings>, onVerifiedLocalSync?: () => void) => {
    if (!onUpdateSettings) return;
    const entries = Object.entries(patch).filter(([, v]) => typeof v === 'string' && v.trim().length > 0) as Array<[keyof AppSettings, string]>;
    if (entries.length === 0) return;

    const hasChanged = entries.some(([key, val]) => {
      const currentSaved = typeof settings?.[key] === 'string' ? String(settings?.[key]).trim() : '';
      return currentSaved !== val.trim();
    });
    if (!hasChanged) return;

    const ok = await onUpdateSettings(patch);
    if (ok !== false && onVerifiedLocalSync) {
      onVerifiedLocalSync();
    }
  };

  const handleSaveSettings = async () => {
    if (isSavingSettings) return;
    const rawTourBkash = (tournamentBkashNumber || bkashNumber).trim();
    const rawTourNagad = (tournamentNagadNumber || nagadNumber).trim();
    const rawTourRocket = (tournamentRocketNumber || rocketNumber).trim();
    const rawTourUpay = (tournamentUpayNumber || upayNumber).trim();
    const rawTopupBkash = topupBkashNumber.trim();
    const rawTopupNagad = topupNagadNumber.trim();
    const rawTopupRocket = topupRocketNumber.trim();
    const rawTopupUpay = topupUpayNumber.trim();

    const cleanBkash = rawTourBkash;
    const cleanNagad = rawTourNagad;
    const cleanRocket = rawTourRocket;
    const cleanUpay = rawTourUpay;
    const cleanTopupBkash = rawTopupBkash;
    const cleanTopupNagad = rawTopupNagad;
    const cleanTopupRocket = rawTopupRocket;
    const cleanTopupUpay = rawTopupUpay;

    const cleanTelegram = telegramLink.trim();
    const cleanApk = apkDownloadUrl.trim();
    const cleanAdminApk = adminApkDownloadUrl.trim();
    const cleanNotice = noticeText.trim();
    const cleanPin = adminPin.trim();

    const updated: Partial<AppSettings> = {
      bkashNumber: cleanBkash,
      nagadNumber: cleanNagad,
      rocketNumber: cleanRocket,
      upayNumber: cleanUpay,
      tournamentBkashNumber: cleanBkash,
      tournamentNagadNumber: cleanNagad,
      tournamentRocketNumber: cleanRocket,
      tournamentUpayNumber: cleanUpay,
      topupBkashNumber: cleanTopupBkash,
      topupNagadNumber: cleanTopupNagad,
      topupRocketNumber: cleanTopupRocket,
      topupUpayNumber: cleanTopupUpay,
      telegramLink: cleanTelegram,
      apkDownloadUrl: cleanApk,
      adminApkDownloadUrl: cleanAdminApk,
      noticeText: cleanNotice,
      tournamentImages: tournamentImagesRef.current,
      topupImages: topupImagesRef.current,
      matchDurations,
      depositMode: settings?.depositMode === 'instant' ? 'instant' : 'admin_review',
      ...(cleanPin ? { adminPin: cleanPin } : {}),
    };

    setIsSavingSettings(true);
    try {
      const ok = onUpdateSettings ? await onUpdateSettings(updated) : false;
      if (ok === false) {
        return;
      }

      if (cleanBkash) {
        localStorage.setItem('tournament_bkash_number', cleanBkash);
        localStorage.setItem('admin_bkash_number', cleanBkash);
        localStorage.setItem('permanent_owner_bkash', cleanBkash);
      }
      if (cleanNagad) {
        localStorage.setItem('tournament_nagad_number', cleanNagad);
        localStorage.setItem('admin_nagad_number', cleanNagad);
        localStorage.setItem('permanent_owner_nagad', cleanNagad);
      }
      if (cleanRocket) {
        localStorage.setItem('tournament_rocket_number', cleanRocket);
        localStorage.setItem('admin_rocket_number', cleanRocket);
        localStorage.setItem('permanent_owner_rocket', cleanRocket);
      }
      if (cleanUpay) {
        localStorage.setItem('tournament_upay_number', cleanUpay);
        localStorage.setItem('admin_upay_number', cleanUpay);
        localStorage.setItem('permanent_owner_upay', cleanUpay);
      }
      if (cleanTopupBkash) localStorage.setItem('topup_bkash_number', cleanTopupBkash);
      if (cleanTopupNagad) localStorage.setItem('topup_nagad_number', cleanTopupNagad);
      if (cleanTopupRocket) localStorage.setItem('topup_rocket_number', cleanTopupRocket);
      if (cleanTopupUpay) localStorage.setItem('topup_upay_number', cleanTopupUpay);

      // Save all sub-tab configuration trees (NEVER persist smtpPassword to localStorage)
      localStorage.setItem('bd_general_settings', JSON.stringify(generalSettings));
      localStorage.setItem(
        'bd_mail_settings',
        JSON.stringify({
          smtpFromAddress: mailSettings.smtpFromAddress,
          smtpPort: mailSettings.smtpPort,
          smtpHostname: mailSettings.smtpHostname,
          smtpUsername: mailSettings.smtpUsername,
        })
      );
      localStorage.setItem('bd_social_settings', JSON.stringify(socialSettings));
      localStorage.setItem('bd_seo_settings', JSON.stringify(seoSettings));
      localStorage.setItem('bd_notice_settings', JSON.stringify(noticeSettings));
      localStorage.setItem('bd_sliders_list', JSON.stringify(slidersList));
      localStorage.setItem('bd_popups_list', JSON.stringify(popupsList));

      localStorage.setItem('admin_telegram_link', cleanTelegram);
      localStorage.setItem('permanent_owner_telegram', cleanTelegram);
      localStorage.setItem('admin_apk_download_url', cleanApk);
      localStorage.setItem('permanent_owner_apk_url', cleanApk);
      localStorage.setItem('admin_panel_apk_url', cleanAdminApk);
      localStorage.setItem('permanent_owner_admin_apk_url', cleanAdminApk);
      localStorage.setItem('admin_notice_text', cleanNotice);
      localStorage.setItem('permanent_owner_notice', cleanNotice);

      onToast('🔒 সকল সিস্টেম সেটিং, বিকাশ, নগদ, রকেট, উপায় ও সাপোর্ট লিঙ্ক স্থায়ীভাবে সেভ করা হয়েছে!');
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Stats calculation
  const totalMatchesCount = matches.length;
  const totalJoinedSlots = matches.reduce((acc, m) => acc + (m.joinedPlayers || []).length, 0);
  const totalRevenue = matches.reduce((acc, m) => acc + ((m.joinedPlayers || []).length * m.entryFee), 0);
  const realTransactions = transactions.filter((t) => {
    if (!t || !t.id) return false;
    const idStr = String(t.id);
    const trxStr = String(t.trxId || '').toUpperCase();
    const senderStr = String(t.senderNumber || '');
    const userStr = String((t as any).userName || '');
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
  const tournamentRealTxns = realTransactions.filter(
    (t) => (t.type === 'deposit' || t.type === 'withdraw') && t.walletModule !== 'diamond'
  );
  const tournamentPendingTxns = tournamentRealTxns.filter((t) => t.status === 'pending');
  const diamondRealTxns = realTransactions.filter(
    (t) => (t.type === 'deposit' || t.type === 'withdraw') && t.walletModule === 'diamond'
  );
  const diamondPendingTxns = diamondRealTxns.filter((t) => t.status === 'pending');
  const totalPendingTxns = realTransactions.filter((t) => t.status === 'pending');

  // Prevent Android WebView overscroll glow/refresh while allowing natural document scrolling
  useEffect(() => {
    const prevBodyOverscroll = document.body.style.overscrollBehaviorY;
    const prevHtmlOverscroll = document.documentElement.style.overscrollBehaviorY;
    document.body.style.overscrollBehaviorY = 'none';
    document.documentElement.style.overscrollBehaviorY = 'none';
    return () => {
      document.body.style.overscrollBehaviorY = prevBodyOverscroll;
      document.documentElement.style.overscrollBehaviorY = prevHtmlOverscroll;
    };
  }, []);

  const adminScrollRef = React.useRef<HTMLDivElement | null>(null);
  const [isAdminRefreshing, setIsAdminRefreshing] = useState(false);

  const triggerAdminRefresh = async () => {
    if (isAdminRefreshing) return;
    setIsAdminRefreshing(true);
    try {
      if (onRefresh) {
        await onRefresh();
      } else {
        window.dispatchEvent(new Event('appDataUpdated'));
        onToast('🔄 ডাটা সফলভাবে রিফ্রেশ হয়েছে!');
      }
      fetchRemoteSettings().catch(() => {});
      fetchScheduledNotifications()
        .then((remote) => {
          if (remote) {
            setScheduledNotifications(remote);
            localStorage.setItem('admin_scheduled_notifications', JSON.stringify(remote));
          }
        })
        .catch(() => {});
    } finally {
      setTimeout(() => {
        setIsAdminRefreshing(false);
      }, 350);
    }
  };

  if (!isUnlocked) {
    return (
      <div
        id="admin-panel-container"
        className="w-full h-[100dvh] max-h-[100dvh] overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y bg-black/95 p-3 sm:p-4 flex flex-col items-center justify-start py-4 sm:py-8"
      >
        <div className="w-full max-w-sm my-auto bg-slate-900 border-2 border-amber-500/50 rounded-3xl p-4 sm:p-6 text-white shadow-[0_0_50px_rgba(245,158,11,0.2)] text-center space-y-4 relative">
          {/* Dedicated Admin App Header Branding */}
          <div className="flex items-center justify-between border-b border-slate-800 pb-3 -mt-1">
            <div className="flex items-center gap-2">
              <img src="/admin-icon-192.png" alt="BD Admin" className="w-6 h-6 rounded-lg border border-amber-500/40" />
              <span className="text-[11px] font-orbitron font-black text-amber-400 tracking-wider">
                BD ADMIN PORTAL
              </span>
            </div>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
              ADMIN ONLY
            </span>
          </div>

          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-amber-500 to-orange-600 mx-auto flex items-center justify-center shadow-lg border border-amber-400">
            <Key className="w-8 h-8 text-white" />
          </div>

          <div>
            <h3 className="text-lg font-black font-orbitron text-amber-400">
              {showPinChangeOnLock ? 'RESET ADMIN PIN' : 'ADMIN PIN REQUIRED'}
            </h3>
            <p className="text-xs text-slate-400 mt-1 font-bengali">
              {showPinChangeOnLock
                ? 'বর্তমান পিন দিয়ে নতুন সিক্রেট পিন সেট করুন।'
                : 'অনার পিন (Full Control) অথবা সাব-অ্যাডমিন পিন (Match & Room Only) দিন।'}
            </p>
          </div>

          {showPinChangeOnLock ? (
            <form onSubmit={handleDirectPinReset} className="space-y-3 text-left">
              <div>
                <label className="text-[11px] text-slate-300 font-bold font-rajdhani block mb-1">
                  বর্তমান পিন (Current PIN):
                </label>
                <input
                  type="text"
                  style={{ WebkitTextSecurity: 'disc' } as any}
                  autoComplete="off"
                  inputMode="numeric"
                  maxLength={10}
                  value={oldPinInput}
                  onChange={(e) => setOldPinInput(e.target.value)}
                  placeholder="বর্তমান পিন দিন"
                  className="w-full text-center text-lg font-mono py-2 bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-xl outline-none text-amber-300"
                />
              </div>

              <div>
                <label className="text-[11px] text-slate-300 font-bold font-rajdhani block mb-1">
                  আপনার নতুন গোপন পিন (New PIN):
                </label>
                <input
                  type="text"
                  style={{ WebkitTextSecurity: 'disc' } as any}
                  autoComplete="new-password"
                  inputMode="numeric"
                  maxLength={10}
                  value={lockNewPinInput}
                  onChange={(e) => setLockNewPinInput(e.target.value)}
                  placeholder="নতুন ৪-৮ ডিজিটের পিন লিখুন"
                  className="w-full text-center text-lg font-mono py-2 bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-xl outline-none text-emerald-400"
                />
              </div>

              <div>
                <label className="text-[11px] text-slate-300 font-bold font-rajdhani block mb-1">
                  নতুন পিন আবার লিখুন (Confirm New PIN):
                </label>
                <input
                  type="text"
                  style={{ WebkitTextSecurity: 'disc' } as any}
                  autoComplete="new-password"
                  inputMode="numeric"
                  maxLength={10}
                  value={lockConfirmPinInput}
                  onChange={(e) => setLockConfirmPinInput(e.target.value)}
                  placeholder="নতুন পিন নিশ্চিত করুন"
                  className="w-full text-center text-lg font-mono py-2 bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-xl outline-none text-emerald-400"
                />
              </div>

              {pinChangeMessage && (
                <p
                  className={`text-xs font-bold text-center mt-2 ${
                    pinChangeMessage.isError ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {pinChangeMessage.text}
                </p>
              )}

              <button
                type="submit"
                className="w-full py-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 font-black font-orbitron text-slate-950 rounded-xl shadow-lg transition active:scale-95 cursor-pointer text-xs"
              >
                SAVE NEW PIN (নতুন পিন সেট করুন)
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowPinChangeOnLock(false);
                  setPinChangeMessage(null);
                }}
                className="w-full text-center text-xs text-slate-400 hover:text-white pt-1 cursor-pointer"
              >
                ← লগইনে ফিরে যান (Back)
              </button>
            </form>
          ) : (
            <form onSubmit={handleUnlock} className="space-y-4">
              {lockoutRemainingSec > 0 ? (
                <div className="bg-red-500/10 border-2 border-red-500/40 rounded-2xl p-4 text-center space-y-2">
                  <ShieldAlert className="w-8 h-8 text-red-500 mx-auto animate-bounce" />
                  <h4 className="text-xs font-black font-orbitron text-red-400">
                    SECURITY LOCKOUT ACTIVE
                  </h4>
                  <p className="text-xs text-red-200/90 font-bengali">
                    পরপর ৫ বার ভুল পিন দেওয়ায় অ্যান্টি-হ্যাক লক সক্রিয় হয়েছে।
                  </p>
                  <div className="py-2 px-3 bg-red-950/80 rounded-xl border border-red-500/30 text-amber-300 font-mono font-black text-sm">
                    অপেক্ষা করুন: {Math.floor(lockoutRemainingSec / 60)}m {lockoutRemainingSec % 60}s
                  </div>
                </div>
              ) : (
                <div>
                  <input
                    type="text"
                    style={{ WebkitTextSecurity: 'disc' } as any}
                    autoComplete="off"
                    inputMode="numeric"
                    maxLength={10}
                    value={enteredPin}
                    onChange={(e) => setEnteredPin(e.target.value)}
                    placeholder="গোপন পিন লিখুন"
                    autoFocus
                    className="w-full text-center text-2xl tracking-[0.5em] font-mono py-3 bg-slate-950 border-2 border-slate-700 focus:border-amber-500 rounded-2xl outline-none text-amber-300 placeholder:text-slate-600 placeholder:tracking-normal placeholder:text-sm"
                  />
                  {pinError && (
                    <p className="text-xs text-red-400 font-bold mt-2 animate-shake">{pinError}</p>
                  )}
                  {failedAttempts > 0 && failedAttempts < 5 && (
                    <p className="text-[11px] text-amber-400 font-bold mt-1">
                      ⚠️ ভুল প্রচেষ্টা: {failedAttempts}/5 (৫ বারে ১৫ মিনিট লক হবে)
                    </p>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={lockoutRemainingSec > 0}
                className={`w-full py-3.5 font-black font-orbitron text-slate-950 rounded-xl shadow-lg transition active:scale-95 cursor-pointer ${
                  lockoutRemainingSec > 0
                    ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                    : 'bg-gradient-to-r from-amber-500 via-orange-500 to-red-500 hover:from-amber-400 hover:to-red-400'
                }`}
              >
                {lockoutRemainingSec > 0 ? 'SYSTEM TEMPORARILY LOCKED' : 'UNLOCK PANEL (লগইন)'}
              </button>

              <div className="flex items-center justify-center text-xs pt-1 px-1">
                <button
                  type="button"
                  onClick={() => setShowPinChangeOnLock(true)}
                  className="text-amber-400/90 hover:text-amber-300 font-bold underline cursor-pointer"
                >
                  🔑 পিন পরিবর্তন করতে চান?
                </button>
              </div>

              {/* Dedicated Admin Web App (PWA) Installation & Verified APK */}
              {!isStandaloneAdmin && (
                <div className="mt-4 p-3.5 bg-slate-900/90 border border-amber-500/40 rounded-2xl flex flex-col items-center gap-2.5 shadow-xl shadow-slate-950/80">
                  <p className="text-xs text-amber-300 font-bold font-bengali text-center flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <span>আলাদা অ্যাডমিন অ্যাপ (PWA) ইনস্টল করুন:</span>
                  </p>

                  {deferredPrompt ? (
                    <button
                      type="button"
                      id="admin-install-prompt-btn"
                      onClick={async () => {
                        try {
                          deferredPrompt.prompt();
                          const choice = await deferredPrompt.userChoice;
                          if (choice?.outcome === 'accepted') {
                            setIsStandaloneAdmin(true);
                          }
                        } catch {
                          setShowAdminInstallModal(true);
                        }
                      }}
                      className="w-full py-3 bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black rounded-xl text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/50 transition active:scale-95 cursor-pointer"
                    >
                      <Download className="w-4 h-4 text-slate-950 stroke-[2.5]" />
                      <span className="tracking-wide font-bengali font-black">Install Admin App (১-ক্লিকে ইনস্টল)</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    id="admin-install-btn"
                    onClick={() => setShowAdminInstallModal(true)}
                    className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold rounded-xl text-xs flex items-center justify-center gap-2 border border-amber-500/30 transition active:scale-95 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <span>{deferredPrompt ? 'ক্রোম / iOS ইনস্টল নির্দেশিকা দেখুন' : 'Install Admin App / হোম স্ক্রিনে ইনস্টল করুন'}</span>
                  </button>

                  {(() => {
                    const cleanAdminUrl = getCleanApkDownloadUrl(
                      adminApkDownloadUrl ||
                        localStorage.getItem('permanent_owner_admin_apk_url') ||
                        localStorage.getItem('admin_panel_apk_url') ||
                        undefined
                    );
                    if (!cleanAdminUrl) return null;
                    return (
                      <button
                        type="button"
                        id="admin-direct-apk-btn"
                        onClick={() => triggerApkDownload(cleanAdminUrl)}
                        className="w-full py-2.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 font-bold rounded-xl text-xs flex items-center justify-center gap-2 border border-amber-500/40 transition active:scale-95 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-amber-400" />
                        <span className="font-bengali">ভেরিফাইড অ্যাডমিন APK ডাউনলোড</span>
                      </button>
                    );
                  })()}

                  <button
                    type="button"
                    id="admin-copy-url-btn"
                    onClick={() => {
                      const adminUrl =
                        typeof window !== 'undefined' && window.location.origin
                          ? `${window.location.origin}/admin`
                          : 'https://bd-esports-ms-free-fire-tournament.ai.studio/admin';
                      if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(adminUrl);
                      }
                      onToast('✅ অ্যাডমিন URL কপি হয়েছে! Chrome-এ ওপেন করে Install App দিন।');
                    }}
                    className="w-full py-2 bg-slate-950 hover:bg-slate-900 text-cyan-300 font-medium rounded-xl text-[11px] flex items-center justify-center gap-1.5 border border-cyan-500/30 transition active:scale-95 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-cyan-400" />
                    <span>অ্যাডমিন অ্যাপ লিংক (/admin) কপি করুন</span>
                  </button>
                </div>
              )}

              {/* Sub-Admin vs Owner Role Info Box */}
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3 text-[11px] text-slate-300 font-bengali text-left space-y-1 mt-2">
                <p className="font-bold text-amber-300">🔑 পিন সহায়িকা (Role Access):</p>
                <p>• <strong className="text-amber-400">অনার পিন:</strong> সম্পূর্ণ অ্যাডমিন ফুল এক্সেস (ডিপোজিট, উইথড্র, সেটিংস ও অল রুলস)।</p>
                <p>• <strong className="text-cyan-400">সাব-অ্যাডমিন পিন:</strong> ম্যাচ ম্যানেজ, রুম আইডি/পাস, ম্যাচ রুলস, ফলাফল ও প্রাইজ, ইউজার ও পুশ নোটিফিকেশন।</p>
              </div>
            </form>
          )}
        </div>
        {showAdminInstallModal && (
          <InstallModal
            onClose={() => setShowAdminInstallModal(false)}
            deferredPrompt={deferredPrompt || (typeof window !== 'undefined' ? (window as any).deferredInstallPrompt : undefined)}
            adminApkDownloadUrl={adminApkDownloadUrl}
            isAdminMode={true}
          />
        )}
      </div>
    );
  }

  return (
    <div className="w-full h-[100dvh] max-h-[100dvh] overflow-hidden overscroll-y-contain bg-black/95 p-1.5 sm:p-4 flex flex-col items-center justify-start">
      <div
        ref={adminScrollRef}
        id="admin-panel-container"
        className="w-full max-w-2xl h-full max-h-full overflow-y-auto overflow-x-hidden overscroll-y-contain bg-slate-900 text-white rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col flex-1 border border-amber-500/30"
      >
        {/* Header */}
        <div
          className={`p-3 sm:p-4 flex items-center justify-between text-white shadow-lg flex-shrink-0 z-10 ${
            adminRole === 'moderator'
              ? 'bg-gradient-to-r from-indigo-700 via-purple-700 to-blue-700'
              : panelMode === 'D'
              ? 'bg-gradient-to-r from-cyan-700 via-blue-700 to-indigo-800'
              : 'bg-gradient-to-r from-amber-600 via-orange-600 to-red-600'
          }`}
        >
          <div className="flex items-center space-x-2 sm:space-x-3 overflow-hidden">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-slate-950/80 text-amber-400 flex items-center justify-center font-bold shadow-inner border border-white/10 shrink-0">
              {adminRole === 'moderator' ? (
                <ShieldCheck className="w-5 h-5 sm:w-6 sm:h-6 text-cyan-300" />
              ) : panelMode === 'D' ? (
                <Gem className="w-5 h-5 sm:w-6 sm:h-6 text-cyan-300" />
              ) : (
                <ShieldAlert className="w-5 h-5 sm:w-6 sm:h-6 text-amber-400" />
              )}
            </div>
            <div className="overflow-hidden">
              <div className="flex items-center gap-2">
                <h3 className="font-orbitron font-extrabold text-[12px] sm:text-base tracking-wide truncate">
                  {adminRole === 'moderator'
                    ? 'SUB-ADMIN MODERATOR PANEL'
                    : panelMode === 'T'
                    ? 'OWNER ADMIN PANEL (T)'
                    : 'OWNER ADMIN PANEL (D)'}
                </h3>
              </div>
              <p className="text-[10px] sm:text-xs text-amber-100/80 font-bengali leading-tight mt-0.5 line-clamp-1">
                {adminRole === 'moderator'
                  ? 'ম্যাচ, রুম আইডি, রুলস, ফলাফল ও প্রাইজ, ইউজার এবং পুশ নোটিফিকেশন'
                  : panelMode === 'T'
                  ? 'ম্যাচ তৈরি, রুম আইডি, ডিপোজিট ও অ্যানালিটিক্স'
                  : 'ডায়মন্ড শপ ড্যাশবোর্ড ও অর্ডার ম্যানেজমেন্ট'}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-end gap-1.5 sm:gap-2 shrink-0 ml-2">
            <div className="flex items-center gap-1.5 sm:gap-2.5">
              <span
                className={`text-[8px] sm:text-[10px] font-mono px-1.5 py-0.5 rounded font-black border tracking-wider uppercase whitespace-nowrap ${
                  adminRole === 'moderator'
                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
                    : panelMode === 'T'
                    ? 'bg-amber-950/90 text-amber-300 border-amber-400/50'
                    : 'bg-cyan-950/90 text-cyan-300 border-cyan-400/50'
                }`}
              >
                {adminRole === 'moderator'
                  ? 'SUB-ADMIN'
                  : panelMode === 'T'
                  ? 'TOURNAMENT'
                  : 'SHOP'}
              </span>
              <button
                type="button"
                onClick={triggerAdminRefresh}
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-black/40 hover:bg-black/60 flex items-center justify-center text-amber-300 cursor-pointer transition-all active:scale-90 border border-white/20 shadow-lg shrink-0"
                title="Refresh Admin Data"
              >
                <RefreshCw className={`w-4 h-4 sm:w-5 sm:h-5 ${isAdminRefreshing ? 'animate-spin text-cyan-300' : ''}`} />
              </button>
              {!isStandaloneAdmin && (
                <button
                  type="button"
                  onClick={async () => {
                    if (deferredPrompt) {
                      try {
                        deferredPrompt.prompt();
                        const choice = await deferredPrompt.userChoice;
                        if (choice?.outcome === 'accepted') {
                          setIsStandaloneAdmin(true);
                          return;
                        }
                      } catch {}
                    }
                    setShowAdminInstallModal(true);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs font-rajdhani font-bold border border-amber-500/40 shadow-md cursor-pointer transition active:scale-95"
                  title="Install Admin App (PWA)"
                >
                  <Download className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden xs:inline font-bengali">Install App</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (onLockAdmin) {
                    onLockAdmin();
                  } else {
                    onClose();
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-950/70 hover:bg-red-900/90 text-red-200 hover:text-white text-xs font-bengali font-bold border border-red-500/40 shadow-lg cursor-pointer transition active:scale-95 shrink-0"
                title="লক ও লগআউট (Lock Admin)"
              >
                <Lock className="w-4 h-4 text-red-400" />
                <span className="hidden sm:inline">লক</span>
              </button>
            </div>

            {/* Panel (T) and Panel (D) Switcher Buttons as in video screenshot */}
            {adminRole === 'owner' && (
              <div className="flex items-center gap-1 bg-black/40 p-1 rounded-xl border border-amber-500/30">
                <button
                  type="button"
                  onClick={() => {
                    setPanelMode('T');
                    setActiveTab('matches');
                    setCategoryImageSubTab('tournament');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-rajdhani font-black flex items-center gap-1 transition cursor-pointer active:scale-95 ${
                    panelMode === 'T'
                      ? 'bg-amber-400 text-slate-950 shadow-md ring-1 ring-amber-300'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <span>👑</span>
                  <span>Panel (T)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPanelMode('D');
                    setActiveTab('topup_orders');
                    setCategoryImageSubTab('topup');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-rajdhani font-black flex items-center gap-1 transition cursor-pointer active:scale-95 ${
                    panelMode === 'D'
                      ? 'bg-cyan-400 text-slate-950 shadow-md ring-1 ring-cyan-300'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <span>👑</span>
                  <span>Panel (D)</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Navigation Tabs - Filtered for Sub-Admin Moderator and Panel (T) / Panel (D) */}
        <div
          className="sticky top-0 flex-shrink-0 bg-slate-950 border-b border-amber-500/30 p-2.5 gap-2 overflow-x-auto overscroll-x-contain touch-pan-x touch-pan-y flex items-center shadow-inner z-20"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {adminRole === 'moderator' ? (
            <>
              <button
                onClick={() => setActiveTab('matches')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'matches'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <Gamepad2 className="w-4 h-4" />
                <span>Manage Matches ({matches.length})</span>
              </button>

              <button
                onClick={() => setActiveTab('rooms')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'rooms'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <Key className="w-4 h-4" />
                <span>Room ID/Pass</span>
              </button>

              <button
                onClick={() => {
                  if (!rulesSelectedMatchId && matches.length > 0) {
                    setRulesSelectedMatchId(matches[0].id);
                    setRulesEditorText(getInitialMatchRulesEditorText(matches[0]));
                  }
                  setActiveTab('rules');
                }}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'rules'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <BookOpen className="w-4 h-4" />
                <span>Match Rules (ম্যাচ রুলস)</span>
              </button>

              <button
                onClick={() => setActiveTab('tournament_review')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'tournament_review'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>AI Results & Referee (ফলাফল ও প্রাইজ)</span>
              </button>

              <button
                onClick={() => setActiveTab('users')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'users'
                    ? 'bg-gradient-to-r from-amber-500 to-yellow-600 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-amber-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-500/40'
                }`}
              >
                <Users className="w-4 h-4 text-amber-400" />
                <span>Users & Bans (ইউজার ও ব্যান)</span>
              </button>

              <button
                onClick={() => setActiveTab('push_notifications')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'push_notifications'
                    ? 'bg-gradient-to-r from-amber-400 to-yellow-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-amber-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-400/40'
                }`}
              >
                <Radio className="w-4 h-4 text-amber-400" />
                <span>Mobile Push (ফোনে পুশ নোটিফিকেশন)</span>
              </button>
            </>
          ) : panelMode === 'D' ? (
            /* Panel (D) - Diamond Shop Tabs matching Video */
            <>
              <button
                onClick={() => setActiveTab('dashboard')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'dashboard'
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-slate-950 shadow-md font-black ring-1 ring-emerald-300'
                    : 'text-emerald-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-emerald-500/40'
                }`}
              >
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                <span>Dashboard</span>
              </button>

              <button
                onClick={() => setActiveTab('statements')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'statements'
                    ? 'bg-gradient-to-r from-blue-500 to-indigo-600 text-white shadow-md font-black ring-1 ring-blue-300'
                    : 'text-blue-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-blue-500/40'
                }`}
              >
                <Sparkles className="w-4 h-4 text-blue-400" />
                <span>Statements</span>
              </button>

              <button
                onClick={() => setActiveTab('topup_orders')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'topup_orders'
                    ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-md font-black ring-1 ring-cyan-300'
                    : 'text-cyan-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-cyan-500/40'
                }`}
              >
                <Gem className="w-4 h-4 text-cyan-400" />
                <span>Orders</span>
                {transactions.filter((t) => t.type === 'topup_purchase').length > 0 && (
                  <span className="w-5 h-5 rounded-full bg-cyan-500 text-slate-950 text-[10px] flex items-center justify-center font-black">
                    {transactions.filter((t) => t.type === 'topup_purchase').length}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('diamond_deposits')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'diamond_deposits'
                    ? 'bg-gradient-to-r from-emerald-500 to-cyan-600 text-slate-950 shadow-md font-black ring-1 ring-emerald-300'
                    : 'text-emerald-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-emerald-500/40'
                }`}
              >
                <DollarSign className="w-4 h-4 text-emerald-400" />
                <span>Diamond Deposits</span>
                {diamondPendingTxns.length > 0 && (
                  <span className="w-5 h-5 rounded-full bg-red-500 text-white text-[10px] flex items-center justify-center font-bold">
                    {diamondPendingTxns.length}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('voucher_orders')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'voucher_orders'
                    ? 'bg-gradient-to-r from-purple-500 to-indigo-600 text-white shadow-md font-black ring-1 ring-purple-300'
                    : 'text-purple-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-purple-500/40'
                }`}
              >
                <Ticket className="w-4 h-4 text-purple-400" />
                <span>Voucher Orders</span>
              </button>

              <button
                onClick={() => setActiveTab('categories')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'categories'
                    ? 'bg-gradient-to-r from-amber-500 to-orange-600 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-amber-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-500/40'
                }`}
              >
                <FolderTree className="w-4 h-4 text-amber-400" />
                <span>Categories</span>
              </button>

              <button
                onClick={() => setActiveTab('products')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'products'
                    ? 'bg-gradient-to-r from-amber-500 to-orange-600 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-amber-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-500/40'
                }`}
              >
                <Package className="w-4 h-4 text-amber-400" />
                <span>Products</span>
              </button>

              <button
                onClick={() => setActiveTab('packages')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'packages'
                    ? 'bg-gradient-to-r from-amber-500 to-orange-600 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-amber-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-500/40'
                }`}
              >
                <Box className="w-4 h-4 text-amber-400" />
                <span>Packages / Variations</span>
              </button>

              <button
                onClick={() => setActiveTab('auto_vouchers')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'auto_vouchers'
                    ? 'bg-gradient-to-r from-purple-500 to-pink-600 text-white shadow-md font-black ring-1 ring-purple-300'
                    : 'text-purple-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-purple-500/40'
                }`}
              >
                <Ticket className="w-4 h-4 text-purple-400" />
                <span>Auto Vouchers</span>
              </button>

              <button
                onClick={() => setActiveTab('menus')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'menus'
                    ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-slate-950 shadow-md font-black ring-1 ring-orange-300'
                    : 'text-orange-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-orange-500/40'
                }`}
              >
                <MenuIcon className="w-4 h-4 text-orange-400" />
                <span>Menus</span>
              </button>

              <button
                onClick={() => setActiveTab('pages')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'pages'
                    ? 'bg-gradient-to-r from-teal-500 to-emerald-600 text-white shadow-md font-black ring-1 ring-teal-300'
                    : 'text-teal-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-teal-500/40'
                }`}
              >
                <FileText className="w-4 h-4 text-teal-400" />
                <span>Pages</span>
              </button>

              <button
                onClick={() => setActiveTab('sliders')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'sliders'
                    ? 'bg-gradient-to-r from-indigo-500 to-purple-600 text-white shadow-md font-black ring-1 ring-indigo-300'
                    : 'text-indigo-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-indigo-500/40'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4 text-indigo-400" />
                <span>Sliders</span>
              </button>

              <button
                onClick={() => setActiveTab('popups')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'popups'
                    ? 'bg-gradient-to-r from-rose-500 to-pink-600 text-white shadow-md font-black ring-1 ring-rose-300'
                    : 'text-rose-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-rose-500/40'
                }`}
              >
                <Maximize2 className="w-4 h-4 text-rose-400" />
                <span>Popups</span>
              </button>

              <button
                onClick={() => setActiveTab('voucher_vault')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'voucher_vault'
                    ? 'bg-gradient-to-r from-amber-500 to-yellow-600 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-amber-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-500/40'
                }`}
              >
                <Layers className="w-4 h-4 text-amber-400" />
                <span>Voucher Stock</span>
                <span className="w-5 h-5 rounded-full bg-amber-500 text-slate-950 text-[10px] flex items-center justify-center font-black">
                  {voucherVault.filter((v) => !v.isUsed).length}
                </span>
              </button>

              <button
                onClick={() => {
                  setActiveTab('category_images');
                  setCategoryImageSubTab('topup');
                }}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'category_images'
                    ? 'bg-gradient-to-r from-cyan-500 via-teal-500 to-emerald-500 text-white shadow-md font-black ring-1 ring-cyan-300'
                    : 'text-cyan-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-cyan-500/40'
                }`}
              >
                <ImageIcon className="w-4 h-4 text-cyan-400" />
                <span>ডায়মন্ড কার্ড ছবি</span>
              </button>

              <button
                onClick={() => setActiveTab('settings')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'settings'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <Settings className="w-4 h-4" />
                <span>bKash/Payment</span>
              </button>
            </>
          ) : (
            /* Panel (T) - Tournament & Matches Tabs matching video */
            <>
              <button
                onClick={() => setActiveTab('matches')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'matches'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <Gamepad2 className="w-4 h-4" />
                <span>Manage Matches ({matches.length})</span>
              </button>

              <button
                onClick={() => setActiveTab('rooms')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'rooms'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <Key className="w-4 h-4" />
                <span>Room ID/Pass</span>
              </button>

              <button
                onClick={() => {
                  if (!rulesSelectedMatchId && matches.length > 0) {
                    setRulesSelectedMatchId(matches[0].id);
                    setRulesEditorText(getInitialMatchRulesEditorText(matches[0]));
                  }
                  setActiveTab('rules');
                }}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'rules'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <BookOpen className="w-4 h-4" />
                <span>Match Rules (ম্যাচ রুলস)</span>
              </button>

              <button
                onClick={() => setActiveTab('tournament_review')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'tournament_review'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>AI Results & Referee (ফলাফল ও প্রাইজ)</span>
              </button>

              <button
                onClick={() => setActiveTab('deposits')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'deposits'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <DollarSign className="w-4 h-4" />
                <span>Deposits/Withdraws</span>
                {tournamentPendingTxns.length > 0 && (
                  <span className="w-5 h-5 rounded-full bg-red-500 text-white text-[10px] flex items-center justify-center font-bold">
                    {tournamentPendingTxns.length}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('users')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'users'
                    ? 'bg-gradient-to-r from-amber-500 to-yellow-600 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-amber-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-500/40'
                }`}
              >
                <Users className="w-4 h-4 text-amber-400" />
                <span>Users & Bans (ইউজার ও ব্যান)</span>
              </button>

              <button
                onClick={() => setActiveTab('stats')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'stats'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <TrendingUp className="w-4 h-4" />
                <span>Analytics (টুর্নামেন্ট হিসাব)</span>
              </button>

              <button
                onClick={() => setActiveTab('banners')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'banners'
                    ? 'bg-gradient-to-r from-purple-500 to-indigo-600 text-white shadow-md font-black ring-1 ring-purple-300'
                    : 'text-purple-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-purple-500/40'
                }`}
              >
                <Sparkles className="w-4 h-4 text-purple-400" />
                <span>ব্যানার ও ভিডিও ({localBanners.length})</span>
              </button>

              <button
                onClick={() => {
                  setActiveTab('category_images');
                  setCategoryImageSubTab('tournament');
                }}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'category_images'
                    ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-amber-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-500/40'
                }`}
              >
                <ImageIcon className="w-4 h-4 text-amber-400" />
                <span>টুর্নামেন্ট ক্যাটাগরি ছবি</span>
              </button>

              <button
                onClick={() => setActiveTab('settings')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'settings'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-slate-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-slate-700/60'
                }`}
              >
                <Settings className="w-4 h-4" />
                <span>bKash/Payment</span>
              </button>

              <button
                onClick={() => setActiveTab('push_notifications')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'push_notifications'
                    ? 'bg-gradient-to-r from-amber-400 to-yellow-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                    : 'text-amber-300 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-400/40'
                }`}
              >
                <Radio className="w-4 h-4 text-amber-400" />
                <span>Mobile Push (ফোনে পুশ নোটিফিকেশন)</span>
              </button>

              <button
                onClick={() => setActiveTab('notices')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'notices'
                    ? 'bg-gradient-to-r from-rose-500 to-pink-500 text-white shadow-md font-black ring-1 ring-rose-300'
                    : 'text-rose-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-rose-500/40'
                }`}
              >
                <Bell className="w-4 h-4 text-rose-400" />
                <span>Welcome Popup (অ্যাপে ঢোকার নোটিশ)</span>
              </button>

              <button
                onClick={() => setActiveTab('security')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'security'
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-slate-950 shadow-md font-black ring-1 ring-emerald-300'
                    : 'text-emerald-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-emerald-500/40'
                }`}
              >
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Firewall</span>
              </button>

              <button
                onClick={() => setActiveTab('pin')}
                className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-95 ${
                  activeTab === 'pin'
                    ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-md font-extrabold ring-1 ring-amber-300'
                    : 'text-amber-400 bg-slate-900/80 hover:text-white hover:bg-slate-800 border border-amber-500/40'
                }`}
              >
                <Key className="w-4 h-4 text-amber-400" />
                <span>PIN Settings</span>
              </button>
            </>
          )}
        </div>

        {/* Content Body */}
        <div
          className="p-3 sm:p-4 flex-1 shrink-0 space-y-4 pb-16 sm:pb-8"
        >
          {/* TAB 1: MATCHES LIST & ADD FORM */}
          {activeTab === 'matches' && (
            <div className="space-y-4">
              {/* MATCH DATA HARD PROTECTION & BOT STATUS BAR */}
              <div className="bg-gradient-to-r from-emerald-950/80 via-slate-900 to-teal-950/80 border border-emerald-500/40 rounded-2xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-lg">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-6 h-6 text-emerald-400 animate-pulse" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-orbitron font-extrabold text-xs text-emerald-300">
                        🤖 MATCH PERSISTENCE BOT & DATA LOCK: ACTIVE
                      </span>
                      <span className="bg-emerald-500/20 text-emerald-300 text-[10px] font-mono px-2 py-0.5 rounded-full border border-emerald-500/40 font-bold">
                        100% PROTECTED
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 font-bengali mt-0.5">
                      আপনার তৈরি করা সমস্ত ম্যাচ স্থায়ীভাবে ডিস্ক ও ক্লাউডে সংরক্ষণ করা হচ্ছে। আপনার অনুমতি ছাড়া কোনো ম্যাচ ডিলিট বা রিমুভ হবে না।
                    </p>
                  </div>
                </div>

                {adminRole === 'owner' && (
                  <button
                    type="button"
                    onClick={() => {
                      syncMatchesToServer(matches);
                      saveRemoteSettings(settings, notice);
                      onToast('💾 সমস্ত ম্যাচ ও সেটিংস সফলভাবে ক্লাউড ও ডিস্কে লক করা হয়েছে!');
                    }}
                    className="w-full sm:w-auto px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold font-rajdhani text-xs flex items-center justify-center gap-1.5 transition cursor-pointer active:scale-95 shrink-0 shadow-md"
                  >
                    <Save className="w-4 h-4" />
                    <span>ক্লাউডে পার্মানেন্ট সেভ করুন</span>
                  </button>
                )}
              </div>

              {/* Add New Match Form */}
              <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-orbitron font-bold text-sm text-amber-400 flex items-center gap-2">
                    <PlusCircle className="w-4 h-4" />
                    CREATE NEW TOURNAMENT MATCH
                  </h4>
                  <span className="text-[11px] text-slate-400 font-bengali">নতুন ম্যাচ তৈরি করুন</span>
                </div>

                <form onSubmit={handleCreateMatch} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Match Title</label>
                    <input
                      type="text"
                      required
                      value={newMatchTitle}
                      onChange={(e) => setNewMatchTitle(e.target.value)}
                      placeholder="e.g. Solo Rush 9:00 PM"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                    />
                  </div>

                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Category</label>
                    <select
                      value={newCategory}
                      onChange={(e) => handleNewCategoryChange(e.target.value as MatchCategoryKey)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                    >
                      <option value="br_match">BR DUO MATCH (Full Map)</option>
                      <option value="br_solo">BR SOLO MATCH (Full Map)</option>
                      <option value="br_pro_league">BR PRO LEAGUE (BPL)</option>
                      <option value="br_survival">SOLO SURVIVAL (BSS)</option>
                      <option value="lone_wolf">LONE WOLF (LW 2v2)</option>
                      <option value="lw_head_host">LONE WOLF HEADSHOT (Headshot)</option>
                      <option value="clash_squad">CLASH SQUAD (CS 4v4)</option>
                      <option value="cs_2v2">CS 1v1_2v2</option>
                      <option value="lone_wolf_1v1">LONE WOLF 1vs1</option>
                      <option value="lost_to_win">LOST TO WIN (LTW)</option>
                      <option value="extreme_tour">EXTREME TOUR</option>
                      <option value="free_match">FREE MATCH (0 Entry)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Entry Type</label>
                    <div className="flex gap-2">
                      {(['Solo', 'Duo', 'Squad'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => handleNewEntryTypeChange(t)}
                          className={`flex-1 py-1.5 rounded-lg font-bold ${
                            newEntryType === t ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Map</label>
                    <select
                      value={newMap}
                      onChange={(e) => setNewMap(e.target.value as any)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                    >
                      <option value="Bermuda">Bermuda</option>
                      <option value="Purgatory">Purgatory</option>
                      <option value="Kalahari">Kalahari</option>
                      <option value="Alpine">Alpine</option>
                      <option value="Nexterra">Nexterra</option>
                    </select>
                  </div>

                  {/* Total Spots / Slots Selector with Quick Presets */}
                  <div className="sm:col-span-2 bg-slate-900/90 border border-amber-500/30 rounded-xl p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-amber-400 font-bold text-xs flex items-center gap-1.5 font-orbitron">
                        <span>👥 TOTAL SPOTS / SLOTS (মোট প্লেয়ার স্পট):</span>
                        <span className="text-white font-mono font-black text-sm bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/40">
                          {newTotalSlots} SPOTS
                        </span>
                      </label>
                      <span className="text-[11px] text-slate-400 font-bengali">Solo=২ জন, Duo=৪ জন</span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setNewTotalSlots(2)}
                        className={`py-1.5 px-2 rounded-lg font-bold text-[11px] font-rajdhani transition cursor-pointer border ${
                          newTotalSlots === 2
                            ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow-xs'
                            : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                        }`}
                      >
                        ⚡ 2 Spots (Solo 1v1)
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewTotalSlots(4)}
                        className={`py-1.5 px-2 rounded-lg font-bold text-[11px] font-rajdhani transition cursor-pointer border ${
                          newTotalSlots === 4
                            ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow-xs'
                            : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                        }`}
                      >
                        🔥 4 Spots (Duo 2v2)
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewTotalSlots(8)}
                        className={`py-1.5 px-2 rounded-lg font-bold text-[11px] font-rajdhani transition cursor-pointer border ${
                          newTotalSlots === 8
                            ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow-xs'
                            : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                        }`}
                      >
                        ⚔️ 8 Spots (CS 4v4)
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewTotalSlots(48)}
                        className={`py-1.5 px-2 rounded-lg font-bold text-[11px] font-rajdhani transition cursor-pointer border ${
                          newTotalSlots === 48
                            ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow-xs'
                            : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                        }`}
                      >
                        🗺️ 48 Spots (BR Full Map)
                      </button>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-[11px] text-slate-400">বা কাস্টম সংখ্যা:</span>
                      <input
                        type="number"
                        min="2"
                        max="100"
                        value={newTotalSlots}
                        onChange={(e) => setNewTotalSlots(Math.max(2, Number(e.target.value)))}
                        className="w-24 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white font-mono text-center font-bold text-xs outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani flex items-center justify-between">
                      <span>Schedule Time (ম্যাচ শুরুর সময় ও তারিখ)</span>
                      <span className="text-[10px] text-amber-400 font-normal">লাইভ কাউন্টডাউন টাইমার সাপোর্টসহ</span>
                    </label>
                    <div className="space-y-2">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          value={newScheduleTime}
                          onChange={(e) => setNewScheduleTime(e.target.value)}
                          placeholder="e.g. 2026-09-10 09:00 PM বা Today at 09:00 PM"
                          className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400 text-sm font-mono"
                        />
                        <input
                          type="datetime-local"
                          className="bg-slate-800 border border-slate-700 text-white rounded-xl px-2 py-1 text-xs cursor-pointer focus:border-amber-400"
                          title="Pick exact date and time"
                          onChange={(e) => {
                            if (e.target.value) {
                              const d = new Date(e.target.value);
                              if (!isNaN(d.getTime())) {
                                const year = d.getFullYear();
                                const month = String(d.getMonth() + 1).padStart(2, '0');
                                const day = String(d.getDate()).padStart(2, '0');
                                let hours = d.getHours();
                                const mins = String(d.getMinutes()).padStart(2, '0');
                                const ampm = hours >= 12 ? 'PM' : 'AM';
                                hours = hours % 12;
                                hours = hours ? hours : 12;
                                const hStr = String(hours).padStart(2, '0');
                                setNewScheduleTime(`${year}-${month}-${day} ${hStr}:${mins} ${ampm}`);
                              }
                            }
                          }}
                        />
                      </div>
                      {/* Preset time buttons */}
                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => {
                            const now = new Date();
                            const year = now.getFullYear();
                            const month = String(now.getMonth() + 1).padStart(2, '0');
                            const day = String(now.getDate()).padStart(2, '0');
                            setNewScheduleTime(`${year}-${month}-${day} 09:00 PM`);
                          }}
                          className="bg-slate-800 hover:bg-slate-700 text-amber-300 px-2 py-1 rounded-lg border border-slate-700"
                        >
                          আজ রাত ৯:০০
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const tmrw = new Date();
                            tmrw.setDate(tmrw.getDate() + 1);
                            const year = tmrw.getFullYear();
                            const month = String(tmrw.getMonth() + 1).padStart(2, '0');
                            const day = String(tmrw.getDate()).padStart(2, '0');
                            setNewScheduleTime(`${year}-${month}-${day} 09:00 PM`);
                          }}
                          className="bg-slate-800 hover:bg-slate-700 text-amber-300 px-2 py-1 rounded-lg border border-slate-700"
                        >
                          আগামীকাল রাত ৯:০০
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const in30 = new Date(Date.now() + 30 * 60 * 1000);
                            const year = in30.getFullYear();
                            const month = String(in30.getMonth() + 1).padStart(2, '0');
                            const day = String(in30.getDate()).padStart(2, '0');
                            let hours = in30.getHours();
                            const mins = String(in30.getMinutes()).padStart(2, '0');
                            const ampm = hours >= 12 ? 'PM' : 'AM';
                            hours = hours % 12 || 12;
                            const hStr = String(hours).padStart(2, '0');
                            setNewScheduleTime(`${year}-${month}-${day} ${hStr}:${mins} ${ampm}`);
                          }}
                          className="bg-slate-800 hover:bg-slate-700 text-emerald-300 px-2 py-1 rounded-lg border border-slate-700"
                        >
                          ৩০ মিনিট পর
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const in1h = new Date(Date.now() + 60 * 60 * 1000);
                            const year = in1h.getFullYear();
                            const month = String(in1h.getMonth() + 1).padStart(2, '0');
                            const day = String(in1h.getDate()).padStart(2, '0');
                            let hours = in1h.getHours();
                            const mins = String(in1h.getMinutes()).padStart(2, '0');
                            const ampm = hours >= 12 ? 'PM' : 'AM';
                            hours = hours % 12 || 12;
                            const hStr = String(hours).padStart(2, '0');
                            setNewScheduleTime(`${year}-${month}-${day} ${hStr}:${mins} ${ampm}`);
                          }}
                          className="bg-slate-800 hover:bg-slate-700 text-emerald-300 px-2 py-1 rounded-lg border border-slate-700"
                        >
                          ১ ঘন্টা পর
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Entry Fee (৳ Taka)</label>
                    <input
                      type="number"
                      required
                      value={newEntryFee}
                      onChange={(e) => setNewEntryFee(Number(e.target.value))}
                      placeholder="20"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                    />
                  </div>

                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Per Kill Prize (৳)</label>
                    <input
                      type="number"
                      required
                      value={newPerKill}
                      onChange={(e) => setNewPerKill(Number(e.target.value))}
                      placeholder="10"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                    />
                  </div>

                  <div>
                    <label className="text-slate-300 font-bold block mb-1">1st Win Prize (৳)</label>
                    <input
                      type="number"
                      required
                      value={newWinPrize}
                      onChange={(e) => setNewWinPrize(Number(e.target.value))}
                      placeholder="50"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                    />
                  </div>

                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">
                      Match Duration Override (Min, Optional)
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="240"
                      value={newDurationOverrideMinutes}
                      onChange={(e) => setNewDurationOverrideMinutes(e.target.value)}
                      placeholder="খালি রাখলে মোড ডিফল্ট প্রযোজ্য হবে"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                    />
                  </div>

                  {/* Multi Position Prizes Box (1st, 2nd, 3rd, 4th, 5th, etc.) */}
                  <div className="sm:col-span-2 bg-slate-900/90 border border-amber-500/40 rounded-2xl p-3.5 space-y-3 shadow-inner">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                      <div>
                        <h5 className="font-orbitron font-black text-amber-400 text-xs flex items-center gap-1.5">
                          <span>🏆 MULTI-POSITION PRIZE POOL (পজিশন ভিত্তিক প্রাইজমানি):</span>
                        </h5>
                        <p className="text-[11px] text-slate-400 font-bengali">
                          1st Winner, 2nd, 3rd, 4th, 5th পজিশনের প্রাইজ টাকা একসাথে সেট করুন
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setNewWinPrize(50);
                            setNewPosition2Prize('40');
                            setNewPosition3Prize('30');
                            setNewPosition4Prize('20');
                            setNewPosition5Prize('10');
                            setNewPerKill(5);
                            setNewTotalPrizePool('405');
                            setNewPrizeNote('Solo Time | Mobile | Regular রুমে ঢুকার পর কেউ আনরে-রেজিস্ট্রেশন/বাহিরের প্লেয়ার ইনভাইট করবেন না 🔥');
                          }}
                          className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-400/40 rounded-lg text-[11px] font-bold cursor-pointer transition"
                        >
                          ✨ 5 Positions Preset (50, 40, 30, 20, 10)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNewPosition2Prize('');
                            setNewPosition3Prize('');
                            setNewPosition4Prize('');
                            setNewPosition5Prize('');
                            setNewExtraPositions([]);
                            setNewTotalPrizePool('');
                          }}
                          className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[11px] cursor-pointer"
                        >
                          Reset
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <div>
                        <label className="text-amber-400 font-bold block mb-1 text-[11px] flex items-center gap-1">
                          <span>🥇 Winner (1st) (৳)</span>
                        </label>
                        <input
                          type="number"
                          required
                          value={newWinPrize}
                          onChange={(e) => setNewWinPrize(Number(e.target.value))}
                          placeholder="50"
                          className="w-full bg-slate-950 border border-amber-500/50 rounded-xl px-3 py-2 text-amber-300 font-bold font-mono text-xs outline-none focus:border-amber-400"
                        />
                      </div>
                      <div>
                        <label className="text-slate-300 font-bold block mb-1 text-[11px] flex items-center gap-1">
                          <span>🥈 2nd Position (৳)</span>
                        </label>
                        <input
                          type="number"
                          value={newPosition2Prize}
                          onChange={(e) => setNewPosition2Prize(e.target.value)}
                          placeholder="e.g. 40"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold font-mono text-xs outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-slate-300 font-bold block mb-1 text-[11px] flex items-center gap-1">
                          <span>🥉 3rd Position (৳)</span>
                        </label>
                        <input
                          type="number"
                          value={newPosition3Prize}
                          onChange={(e) => setNewPosition3Prize(e.target.value)}
                          placeholder="e.g. 30"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold font-mono text-xs outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-slate-300 font-bold block mb-1 text-[11px] flex items-center gap-1">
                          <span>🏅 4th Position (৳)</span>
                        </label>
                        <input
                          type="number"
                          value={newPosition4Prize}
                          onChange={(e) => setNewPosition4Prize(e.target.value)}
                          placeholder="e.g. 20"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold font-mono text-xs outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-slate-300 font-bold block mb-1 text-[11px] flex items-center gap-1">
                          <span>🏅 5th Position (৳)</span>
                        </label>
                        <input
                          type="number"
                          value={newPosition5Prize}
                          onChange={(e) => setNewPosition5Prize(e.target.value)}
                          placeholder="e.g. 10"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold font-mono text-xs outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    {/* Extra Custom Positions */}
                    {newExtraPositions.map((extra, idx) => (
                      <div key={idx} className="flex items-center gap-2 bg-slate-950/70 p-2 rounded-xl border border-slate-800">
                        <span className="text-slate-400 text-xs font-bold w-24">🎖️ Pos #{extra.position}</span>
                        <input
                          type="text"
                          value={extra.label}
                          onChange={(e) => {
                            const next = [...newExtraPositions];
                            next[idx].label = e.target.value;
                            setNewExtraPositions(next);
                          }}
                          placeholder="Label (e.g. 6th Position)"
                          className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-white text-xs"
                        />
                        <input
                          type="number"
                          value={extra.prize || ''}
                          onChange={(e) => {
                            const next = [...newExtraPositions];
                            next[idx].prize = Number(e.target.value);
                            setNewExtraPositions(next);
                          }}
                          placeholder="Prize ৳"
                          className="w-24 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-white text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => setNewExtraPositions(newExtraPositions.filter((_, i) => i !== idx))}
                          className="text-rose-400 hover:text-rose-300 text-xs px-2 cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                    ))}

                    <div className="flex justify-between items-center pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const nextPos = 6 + newExtraPositions.length;
                          setNewExtraPositions([...newExtraPositions, { position: nextPos, label: `${nextPos}th Position`, prize: 0 }]);
                        }}
                        className="text-xs text-amber-400 hover:text-amber-300 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        + আরও পজিশন যোগ করুন (Add 6th, 7th...)
                      </button>
                    </div>

                    {/* Custom Subtitle / Rule Note & Total Prize Pool */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                      <div>
                        <label className="text-slate-300 font-bold block mb-1 text-[11px]">
                          Popup Rules / Notice Note (প্রাইজপুলের নোটিশ বা নিয়ম)
                        </label>
                        <input
                          type="text"
                          value={newPrizeNote}
                          onChange={(e) => setNewPrizeNote(e.target.value)}
                          placeholder="Solo Time | Mobile | Regular রুমে ঢুকার পর কেউ..."
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-slate-300 font-bold block mb-1 text-[11px]">
                          Total Prize Pool (টোটাল প্রাইজমানি ৳ - খালি রাখলে অটো যোগ হবে)
                        </label>
                        <input
                          type="number"
                          value={newTotalPrizePool}
                          onChange={(e) => setNewTotalPrizePool(e.target.value)}
                          placeholder="e.g. 405"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono text-xs outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    {/* Match Specific Custom Rules */}
                    <div className="pt-2 border-t border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-amber-400 font-bold text-[11px] font-rajdhani flex items-center gap-1">
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Match Specific Custom Rules (ম্যাচের জন্য কাস্টম রুলস - অপশনাল):</span>
                        </label>
                        <span className="text-[10px] text-slate-400">
                          খালি রাখলে ক্যাটাগরির সংরক্ষিত রুলস প্রযোজ্য হবে (সেট না থাকলে Unconfigured দেখাবে)
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleLoadSavedCategoryTemplate('Solo FullMap', setNewCustomRules)}
                          className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-300 rounded border border-slate-700 cursor-pointer"
                        >
                          + Solo FullMap (Saved)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLoadSavedCategoryTemplate('Duo FullMap', setNewCustomRules)}
                          className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-300 rounded border border-slate-700 cursor-pointer"
                        >
                          + Duo FullMap (Saved)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLoadSavedCategoryTemplate('BR Survival', setNewCustomRules)}
                          className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-300 rounded border border-slate-700 cursor-pointer"
                        >
                          + BR Survival (Saved)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLoadSavedCategoryTemplate('CS 4v4', setNewCustomRules)}
                          className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-300 rounded border border-slate-700 cursor-pointer"
                        >
                          + CS 4v4 (Saved)
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewCustomRules('')}
                          className="px-2 py-0.5 bg-rose-950/60 hover:bg-rose-900 text-[10px] text-rose-300 rounded border border-rose-800 cursor-pointer"
                        >
                          ক্লিয়ার
                        </button>
                      </div>

                      <textarea
                        rows={3}
                        value={newCustomRules}
                        onChange={(e) => setNewCustomRules(e.target.value)}
                        placeholder="কাস্টম কোনো রুলস দিতে চাইলে এখানে লিখুন..."
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-amber-400 font-bengali leading-relaxed"
                      />
                    </div>
                  </div>

                  {/* Match Publishing Option: Manual vs Auto (12 Hours Delay) */}
                  <div className="sm:col-span-2 bg-slate-900 border border-amber-500/30 rounded-xl p-3 space-y-2">
                    <label className="text-amber-400 font-bold text-xs font-orbitron flex items-center justify-between">
                      <span>⚡ MATCH PUBLISH TIMING (পাবলিশিং টাইম কন্ট্রোল):</span>
                      <span className="text-[10px] text-amber-300 font-mono font-bold">
                        {newMatchPublishOption === 'manual' ? '⚡ MANUAL (INSTANT JOIN)' : '⏰ AUTOMATIC (12H DELAY)'}
                      </span>
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setNewMatchPublishOption('manual')}
                        className={`py-2 px-3 rounded-xl border text-left cursor-pointer transition ${
                          newMatchPublishOption === 'manual'
                            ? 'bg-emerald-950/80 border-emerald-500 text-emerald-300'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <span className="font-bold font-orbitron text-xs block">⚡ Manual Mode (ম্যানুয়াল)</span>
                        <span className="text-[10px] opacity-80 block">সাথে সাথে এড হবে ও ইউজাররা সাথে সাথে জয়েন করতে পারবে</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewMatchPublishOption('auto')}
                        className={`py-2 px-3 rounded-xl border text-left cursor-pointer transition ${
                          newMatchPublishOption === 'auto'
                            ? 'bg-amber-950/80 border-amber-500 text-amber-300'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <span className="font-bold font-orbitron text-xs block">⏰ Automatic 12 Hours Delay</span>
                        <span className="text-[10px] opacity-80 block">এডমিন প্যানেলে জমা থাকবে, ১২ ঘণ্টা পর ইউজারদের জয়েনিং অপশন খুলবে</span>
                      </button>
                    </div>
                  </div>

                  <div className="sm:col-span-2 pt-2">
                    <button
                      type="submit"
                      className="w-full py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition"
                    >
                      <PlusCircle className="w-4 h-4" />
                      <span>PUBLISH MATCH TO APP (অ্যাপে ম্যাচ চালু করুন)</span>
                    </button>
                  </div>
                </form>
              </div>

              {/* Edit Match Form (if editing) */}
              {editingMatch && (
                <div className="bg-slate-950 border border-amber-500/50 rounded-2xl p-4 space-y-3 mb-4 animate-in fade-in duration-200">
                  <div className="flex items-center justify-between">
                    <h4 className="font-orbitron font-bold text-sm text-amber-400 flex items-center gap-2">
                      <Edit className="w-4 h-4" />
                      EDIT MATCH: {editingMatch.title}
                    </h4>
                    <button
                      onClick={() => setEditingMatch(null)}
                      className="text-xs text-slate-400 hover:text-white cursor-pointer"
                    >
                      ✕ Cancel
                    </button>
                  </div>

                  <form onSubmit={handleSaveEdit} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="text-slate-300 font-bold block mb-1">Match Title</label>
                      <input
                        type="text"
                        required
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                      />
                    </div>

                    <div>
                      <label className="text-slate-300 font-bold block mb-1">Category</label>
                      <select
                        value={editCategory}
                        onChange={(e) => handleEditCategoryChange(e.target.value as MatchCategoryKey)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                      >
                        <option value="br_match">BR DUO MATCH (Full Map)</option>
                        <option value="br_solo">BR SOLO MATCH (Full Map)</option>
                        <option value="br_pro_league">BR PRO LEAGUE (BPL)</option>
                        <option value="br_survival">SOLO SURVIVAL (BSS)</option>
                        <option value="lone_wolf">LONE WOLF (LW 2v2)</option>
                        <option value="lw_head_host">LONE WOLF HEADSHOT (Headshot)</option>
                        <option value="clash_squad">CLASH SQUAD (CS 4v4)</option>
                        <option value="cs_2v2">CS 1v1_2v2</option>
                        <option value="lone_wolf_1v1">LONE WOLF 1vs1</option>
                        <option value="lost_to_win">LOST TO WIN (LTW)</option>
                        <option value="extreme_tour">EXTREME TOUR</option>
                        <option value="free_match">FREE MATCH (0 Entry)</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-slate-300 font-bold block mb-1">Entry Type</label>
                      <div className="flex gap-2">
                        {(['Solo', 'Duo', 'Squad'] as const).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => handleEditEntryTypeChange(t)}
                            className={`flex-1 py-1.5 rounded-lg font-bold ${
                              editEntryType === t ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="text-slate-300 font-bold block mb-1">Map</label>
                      <select
                        value={editMap}
                        onChange={(e) => setEditMap(e.target.value as any)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                      >
                        <option value="Bermuda">Bermuda</option>
                        <option value="Purgatory">Purgatory</option>
                        <option value="Kalahari">Kalahari</option>
                        <option value="Alpine">Alpine</option>
                        <option value="Nexterra">Nexterra</option>
                      </select>
                    </div>

                    {/* Total Spots / Slots Selector in Edit */}
                    <div className="sm:col-span-2 bg-slate-900/90 border border-amber-500/30 rounded-xl p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-amber-400 font-bold text-xs flex items-center gap-1.5 font-orbitron">
                          <span>👥 TOTAL SPOTS / SLOTS (মোট প্লেয়ার স্পট):</span>
                          <span className="text-white font-mono font-black text-sm bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/40">
                            {editTotalSlots} SPOTS
                          </span>
                        </label>
                        <span className="text-[11px] text-slate-400 font-bengali">Solo=২ জন, Duo=৪ জন</span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditTotalSlots(2)}
                          className={`py-1.5 px-2 rounded-lg font-bold text-[11px] font-rajdhani transition cursor-pointer border ${
                            editTotalSlots === 2
                              ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow-xs'
                              : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                          }`}
                        >
                          ⚡ 2 Spots (Solo 1v1)
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditTotalSlots(4)}
                          className={`py-1.5 px-2 rounded-lg font-bold text-[11px] font-rajdhani transition cursor-pointer border ${
                            editTotalSlots === 4
                              ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow-xs'
                              : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                          }`}
                        >
                          🔥 4 Spots (Duo 2v2)
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditTotalSlots(8)}
                          className={`py-1.5 px-2 rounded-lg font-bold text-[11px] font-rajdhani transition cursor-pointer border ${
                            editTotalSlots === 8
                              ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow-xs'
                              : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                          }`}
                        >
                          ⚔️ 8 Spots (CS 4v4)
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditTotalSlots(48)}
                          className={`py-1.5 px-2 rounded-lg font-bold text-[11px] font-rajdhani transition cursor-pointer border ${
                            editTotalSlots === 48
                              ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow-xs'
                              : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                          }`}
                        >
                          🗺️ 48 Spots (BR Full Map)
                        </button>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <span className="text-[11px] text-slate-400">বা কাস্টম সংখ্যা:</span>
                        <input
                          type="number"
                          min="2"
                          max="100"
                          value={editTotalSlots}
                          onChange={(e) => setEditTotalSlots(Math.max(2, Number(e.target.value)))}
                          className="w-24 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white font-mono text-center font-bold text-xs outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-slate-300 font-bold block mb-1">Schedule Time</label>
                      <input
                        type="text"
                        required
                        value={editScheduleTime}
                        onChange={(e) => setEditScheduleTime(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                      />
                    </div>

                    <div>
                      <label className="text-slate-300 font-bold block mb-1">Entry Fee (৳)</label>
                      <input
                        type="number"
                        required
                        value={editEntryFee}
                        onChange={(e) => setEditEntryFee(Number(e.target.value))}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                      />
                    </div>

                    <div>
                      <label className="text-slate-300 font-bold block mb-1">Per Kill Prize (৳)</label>
                      <input
                        type="number"
                        required
                        value={editPerKill}
                        onChange={(e) => setEditPerKill(Number(e.target.value))}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                      />
                    </div>

                    <div>
                      <label className="text-slate-300 font-bold block mb-1">1st Win Prize (৳)</label>
                      <input
                        type="number"
                        required
                        value={editWinPrize}
                        onChange={(e) => setEditWinPrize(Number(e.target.value))}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                      />
                    </div>

                    <div>
                      <label className="text-slate-300 font-bold block mb-1 font-rajdhani">
                        Match Duration Override (Min, Optional)
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="240"
                        value={editDurationOverrideMinutes}
                        onChange={(e) => setEditDurationOverrideMinutes(e.target.value)}
                        placeholder="খালি রাখলে মোড ডিফল্ট"
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                      />
                    </div>

                    {/* Multi Position Prizes Box in Edit */}
                    <div className="sm:col-span-2 bg-slate-900/90 border border-amber-500/40 rounded-2xl p-3.5 space-y-3 shadow-inner">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                        <div>
                          <h5 className="font-orbitron font-black text-amber-400 text-xs flex items-center gap-1.5">
                            <span>🏆 MULTI-POSITION PRIZE POOL (পজিশন ভিত্তিক প্রাইজমানি):</span>
                          </h5>
                          <p className="text-[11px] text-slate-400 font-bengali">
                            1st Winner, 2nd, 3rd, 4th, 5th পজিশনের প্রাইজ টাকা একসাথে এডিট করুন
                          </p>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditWinPrize(50);
                              setEditPosition2Prize('40');
                              setEditPosition3Prize('30');
                              setEditPosition4Prize('20');
                              setEditPosition5Prize('10');
                              setEditPerKill(5);
                              setEditTotalPrizePool('405');
                              setEditPrizeNote('Solo Time | Mobile | Regular রুমে ঢুকার পর কেউ আনরে-রেজিস্ট্রেশন/বাহিরের প্লেয়ার ইনভাইট করবেন না 🔥');
                            }}
                            className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-400/40 rounded-lg text-[11px] font-bold cursor-pointer transition"
                          >
                            ✨ 5 Positions Preset (50, 40, 30, 20, 10)
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditPosition2Prize('');
                              setEditPosition3Prize('');
                              setEditPosition4Prize('');
                              setEditPosition5Prize('');
                              setEditExtraPositions([]);
                              setEditTotalPrizePool('');
                            }}
                            className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[11px] cursor-pointer"
                          >
                            Reset
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        <div>
                          <label className="text-amber-400 font-bold block mb-1 text-[11px] flex items-center gap-1">
                            <span>🥇 Winner (1st) (৳)</span>
                          </label>
                          <input
                            type="number"
                            required
                            value={editWinPrize}
                            onChange={(e) => setEditWinPrize(Number(e.target.value))}
                            className="w-full bg-slate-950 border border-amber-500/50 rounded-xl px-3 py-2 text-amber-300 font-bold font-mono text-xs outline-none focus:border-amber-400"
                          />
                        </div>
                        <div>
                          <label className="text-slate-300 font-bold block mb-1 text-[11px] flex items-center gap-1">
                            <span>🥈 2nd Position (৳)</span>
                          </label>
                          <input
                            type="number"
                            value={editPosition2Prize}
                            onChange={(e) => setEditPosition2Prize(e.target.value)}
                            placeholder="e.g. 40"
                            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold font-mono text-xs outline-none focus:border-amber-400"
                          />
                        </div>

                        <div>
                          <label className="text-slate-300 font-bold block mb-1 text-[11px] flex items-center gap-1">
                            <span>🥉 3rd Position (৳)</span>
                          </label>
                          <input
                            type="number"
                            value={editPosition3Prize}
                            onChange={(e) => setEditPosition3Prize(e.target.value)}
                            placeholder="e.g. 30"
                            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold font-mono text-xs outline-none focus:border-amber-400"
                          />
                        </div>

                        <div>
                          <label className="text-slate-300 font-bold block mb-1 text-[11px] flex items-center gap-1">
                            <span>🏅 4th Position (৳)</span>
                          </label>
                          <input
                            type="number"
                            value={editPosition4Prize}
                            onChange={(e) => setEditPosition4Prize(e.target.value)}
                            placeholder="e.g. 20"
                            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold font-mono text-xs outline-none focus:border-amber-400"
                          />
                        </div>

                        <div>
                          <label className="text-slate-300 font-bold block mb-1 text-[11px] flex items-center gap-1">
                            <span>🏅 5th Position (৳)</span>
                          </label>
                          <input
                            type="number"
                            value={editPosition5Prize}
                            onChange={(e) => setEditPosition5Prize(e.target.value)}
                            placeholder="e.g. 10"
                            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold font-mono text-xs outline-none focus:border-amber-400"
                          />
                        </div>
                      </div>

                      {/* Extra Custom Positions */}
                      {editExtraPositions.map((extra, idx) => (
                        <div key={idx} className="flex items-center gap-2 bg-slate-950/70 p-2 rounded-xl border border-slate-800">
                          <span className="text-slate-400 text-xs font-bold w-24">🎖️ Pos #{extra.position}</span>
                          <input
                            type="text"
                            value={extra.label}
                            onChange={(e) => {
                              const next = [...editExtraPositions];
                              next[idx].label = e.target.value;
                              setEditExtraPositions(next);
                            }}
                            placeholder="Label (e.g. 6th Position)"
                            className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-white text-xs"
                          />
                          <input
                            type="number"
                            value={extra.prize || ''}
                            onChange={(e) => {
                              const next = [...editExtraPositions];
                              next[idx].prize = Number(e.target.value);
                              setEditExtraPositions(next);
                            }}
                            placeholder="Prize ৳"
                            className="w-24 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-white text-xs font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => setEditExtraPositions(editExtraPositions.filter((_, i) => i !== idx))}
                            className="text-rose-400 hover:text-rose-300 text-xs px-2 cursor-pointer"
                          >
                            ✕
                          </button>
                        </div>
                      ))}

                      <div className="flex justify-between items-center pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const nextPos = 6 + editExtraPositions.length;
                            setEditExtraPositions([...editExtraPositions, { position: nextPos, label: `${nextPos}th Position`, prize: 0 }]);
                          }}
                          className="text-xs text-amber-400 hover:text-amber-300 font-bold flex items-center gap-1 cursor-pointer"
                        >
                          + আরও পজিশন যোগ করুন (Add 6th, 7th...)
                        </button>
                      </div>

                      {/* Custom Subtitle / Rule Note & Total Prize Pool */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                        <div>
                          <label className="text-slate-300 font-bold block mb-1 text-[11px]">
                            Popup Rules / Notice Note (প্রাইজপুলের নোটিশ বা নিয়ম)
                          </label>
                          <input
                            type="text"
                            value={editPrizeNote}
                            onChange={(e) => setEditPrizeNote(e.target.value)}
                            placeholder="Solo Time | Mobile | Regular রুমে ঢুকার পর কেউ..."
                            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-amber-400"
                          />
                        </div>

                        <div>
                          <label className="text-slate-300 font-bold block mb-1 text-[11px]">
                            Total Prize Pool (টোটাল প্রাইজমানি ৳ - খালি রাখলে অটো যোগ হবে)
                          </label>
                          <input
                            type="number"
                            value={editTotalPrizePool}
                            onChange={(e) => setEditTotalPrizePool(e.target.value)}
                            placeholder="e.g. 405"
                            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono text-xs outline-none focus:border-amber-400"
                          />
                        </div>
                      </div>

                      {/* Match Specific Custom Rules */}
                      <div className="pt-2 border-t border-slate-800 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-amber-400 font-bold text-[11px] font-rajdhani flex items-center gap-1">
                            <BookOpen className="w-3.5 h-3.5" />
                            <span>Match Specific Custom Rules (ম্যাচের জন্য কাস্টম রুলস):</span>
                          </label>
                          <span className="text-[10px] text-slate-400">
                            খালি রাখলে ক্যাটাগরির সংরক্ষিত রুলস প্রযোজ্য হবে (সেট না থাকলে Unconfigured দেখাবে)
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleLoadSavedCategoryTemplate('Solo FullMap', setEditCustomRules)}
                            className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-300 rounded border border-slate-700 cursor-pointer"
                          >
                            + Solo FullMap (Saved)
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLoadSavedCategoryTemplate('Duo FullMap', setEditCustomRules)}
                            className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-300 rounded border border-slate-700 cursor-pointer"
                          >
                            + Duo FullMap (Saved)
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLoadSavedCategoryTemplate('BR Survival', setEditCustomRules)}
                            className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-300 rounded border border-slate-700 cursor-pointer"
                          >
                            + BR Survival (Saved)
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLoadSavedCategoryTemplate('CS 4v4', setEditCustomRules)}
                            className="px-2 py-0.5 bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-300 rounded border border-slate-700 cursor-pointer"
                          >
                            + CS 4v4 (Saved)
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditCustomRules('')}
                            className="px-2 py-0.5 bg-rose-950/60 hover:bg-rose-900 text-[10px] text-rose-300 rounded border border-rose-800 cursor-pointer"
                          >
                            ক্লিয়ার
                          </button>
                        </div>

                        <textarea
                          rows={4}
                          value={editCustomRules}
                          onChange={(e) => setEditCustomRules(e.target.value)}
                          placeholder="এই ম্যাচের জন্য কাস্টম কোনো নিয়মাবলী দিতে চাইলে এখানে লিখুন..."
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-amber-400 font-bengali leading-relaxed"
                        />
                      </div>
                    </div>

                    <div className="sm:col-span-2 pt-2 flex gap-2">
                      <button
                        type="submit"
                        className="flex-1 py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold font-orbitron text-xs rounded-xl shadow-lg cursor-pointer transition"
                      >
                        SAVE CHANGES (পরিবর্তন সেভ করুন)
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingMatch(null)}
                        className="px-4 py-3 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Active Matches List */}
              <div className="space-y-2.5">
                <h4 className="font-orbitron font-bold text-xs text-slate-400 uppercase tracking-wider">
                  Live & Upcoming Matches ({matches.length})
                </h4>

                {matches.map((m, index) => (
                  <div
                    key={m.id}
                    className="bg-slate-950/60 border border-slate-800 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 flex-1">
                      <div className="flex items-center gap-2">
                        {/* Reorder Up/Down */}
                        <div className="flex flex-col gap-0.5">
                          <button
                            onClick={() => onMoveMatchUp(index)}
                            disabled={index === 0}
                            className="p-0.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 rounded text-[10px] text-white cursor-pointer"
                            title="Move Up"
                          >
                            ▲
                          </button>
                          <button
                            onClick={() => onMoveMatchDown(index)}
                            disabled={index === matches.length - 1}
                            className="p-0.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 rounded text-[10px] text-white cursor-pointer"
                            title="Move Down"
                          >
                            ▼
                          </button>
                        </div>

                        <span className="font-bold text-sm text-white font-orbitron">{m.title}</span>
                        <span className="text-[10px] bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded font-mono font-bold">
                          {m.entryType} • {m.map}
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                          m.status === 'cancelled'
                            ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                            : m.status === 'ongoing'
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : m.status === 'completed'
                            ? 'bg-indigo-500/20 text-indigo-300'
                            : 'bg-sky-500/20 text-sky-400'
                        }`}>
                          {m.status === 'cancelled' ? '❌ CANCELLED' : m.status.toUpperCase()}
                        </span>

                        {m.publishMode === 'auto' && m.publishAt && Date.now() < m.publishAt ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            ⏰ AUTO (Opens in {Math.max(1, Math.ceil((m.publishAt - Date.now()) / (1000 * 60 * 60)))}h)
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            ⚡ MANUAL
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 font-rajdhani pl-5">
                        <span>🕒 {m.scheduleTime}</span>
                        <span>💰 Entry: ৳{m.entryFee}</span>
                        <span>🏆 Win: ৳{m.winPrize}</span>
                        <span>👥 Joined: {(m.joinedPlayers || []).length}/{m.totalSlots}</span>
                        {(() => {
                          const lc = getMatchLifecycleInfo(m, settings);
                          return (
                            <span
                              className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                                lc.phase === 'RESULT_SUBMISSION'
                                  ? 'bg-emerald-950/70 text-emerald-300 border-emerald-500/40'
                                  : lc.phase === 'STARTED'
                                  ? 'bg-rose-950/70 text-rose-300 border-rose-500/40'
                                  : 'bg-slate-900 text-amber-300 border-slate-700'
                              }`}
                            >
                              ⏱️ {lc.phase} • {lc.resolvedDuration.durationMinutes}m
                              {lc.phase === 'STARTED' && lc.remainingGameplayMs > 0
                                ? ` (${formatCountdownMs(lc.remainingGameplayMs)} left)`
                                : ''}
                            </span>
                          );
                        })()}
                      </div>

                      {m.roomId && (
                        <div className="text-[11px] bg-slate-900 text-emerald-400 px-2 py-1 rounded inline-block font-mono ml-5">
                          🔑 Room ID: <strong className="text-white">{m.roomId}</strong> | Pass: <strong className="text-white">{m.roomPass}</strong>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {m.publishMode === 'auto' && m.publishAt && Date.now() < m.publishAt && (
                        <button
                          type="button"
                          onClick={() => {
                            const updated = { ...m, publishAt: Date.now() - 1000, publishMode: 'manual' as const };
                            onUpdateMatch(updated);
                            onToast(`⚡ Match "${m.title}" published immediately for all users!`);
                          }}
                          className="px-2.5 py-1.5 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 cursor-pointer"
                          title="Unlock & Publish Immediately"
                        >
                          <span>Publish Now</span>
                        </button>
                      )}

                      <button
                        onClick={() => {
                          setRulesSelectedMatchId(m.id);
                          setRulesEditorText(getInitialMatchRulesEditorText(m));
                          setActiveTab('rules');
                        }}
                        className={`px-2.5 py-1.5 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 cursor-pointer transition ${
                          sanitizeCustomRulesInput(m.customRules || settings?.customRulesByMatch?.[m.id])
                            ? 'bg-emerald-600/90 hover:bg-emerald-500 text-white shadow-sm ring-1 ring-emerald-400/50'
                            : 'bg-indigo-600/80 hover:bg-indigo-500 text-white'
                        }`}
                        title="ম্যাচ রুলস কাস্টমাইজ করুন"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>রুলস {sanitizeCustomRulesInput(m.customRules || settings?.customRulesByMatch?.[m.id]) ? '✓' : ''}</span>
                      </button>

                      <button
                        onClick={() => startEditing(m)}
                        className="px-2.5 py-1.5 bg-amber-600/80 hover:bg-amber-500 text-slate-950 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 cursor-pointer"
                        title="Edit Match"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>

                      <button
                        onClick={() => {
                          setSelectedMatchForRoom(m.id);
                          setRoomIdInput(m.roomId || '');
                          setRoomPassInput(m.roomPass || '');
                          setActiveTab('rooms');
                        }}
                        className="px-3 py-1.5 bg-blue-600/80 hover:bg-blue-500 text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Key className="w-3.5 h-3.5" />
                        <span>Room</span>
                      </button>

                      {m.status !== 'cancelled' && m.status !== 'completed' && !m.prizeDistributed && (
                        <button
                          type="button"
                          onClick={() => openCancelRefundModal(m)}
                          className="px-2.5 py-1.5 bg-rose-700/90 hover:bg-rose-600 text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 cursor-pointer"
                          title="ম্যাচ বাতিল ও জয়েন করা প্লেয়ারদের রিফান্ড"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>বাতিল</span>
                        </button>
                      )}

                      {m.status === 'cancelled' && (
                        <button
                          type="button"
                          onClick={() => openCancelRefundModal(m)}
                          className="px-2.5 py-1.5 bg-emerald-700/90 hover:bg-emerald-600 text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 cursor-pointer"
                          title="বাতিল ম্যাচের প্লেয়ারদের রিফান্ড দিন"
                        >
                          <DollarSign className="w-3.5 h-3.5" />
                          <span>রিফান্ড ({(m.joinedPlayers || []).length})</span>
                        </button>
                      )}

                      {adminRole === 'owner' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteMatch(m.id);
                          }}
                          className="px-3 py-1.5 bg-red-600/90 hover:bg-red-500 text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 cursor-pointer"
                          title="Delete Match & Refund"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 2: ROOM ID & PASS DISPATCHER */}
          {activeTab === 'rooms' && (
            <div className="space-y-4 font-bengali">
              <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center space-x-2 text-amber-400 font-orbitron font-bold text-sm">
                  <Key className="w-4 h-4" />
                  <span>DISPATCH ROOM ID & PASSWORD TO PLAYERS</span>
                </div>
                <p className="text-xs text-slate-300">
                  ফ্রি ফায়ার গেমে কাস্টম রুম খুলে রুম আইডি ও পাসওয়ার্ড এখানে লিখুন। প্লেয়াররা তাদের অ্যাপের <strong>My Matches</strong> ট্যাবে সরাসরি দেখতে পাবে।
                </p>

                <div className="space-y-3 pt-2">
                  <div>
                    <label className="text-xs text-slate-300 font-bold block mb-1 font-rajdhani">
                      Select Match:
                    </label>
                    <select
                      value={selectedMatchForRoom}
                      onChange={(e) => {
                        setSelectedMatchForRoom(e.target.value);
                        const m = matches.find((item) => item.id === e.target.value);
                        if (m) {
                          setRoomIdInput(m.roomId || '');
                          setRoomPassInput(m.roomPass || '');
                        }
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-white font-rajdhani font-bold outline-none"
                    >
                      {matches.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.title} ({m.scheduleTime}) - Joined: {(m.joinedPlayers || []).length}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-slate-300 font-bold block mb-1 font-rajdhani">
                        Custom Room ID (রুম আইডি):
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. 5839201"
                        value={roomIdInput}
                        onChange={(e) => setRoomIdInput(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-emerald-400 font-mono font-bold text-sm outline-none focus:border-emerald-400"
                      />
                    </div>

                    <div>
                      <label className="text-xs text-slate-300 font-bold block mb-1 font-rajdhani">
                        Room Password (পাসওয়ার্ড):
                      </label>
                      <input
                        type="text"
                        placeholder="রুম পাসওয়ার্ড লিখুন"
                        value={roomPassInput}
                        onChange={(e) => setRoomPassInput(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-amber-400 font-mono font-bold text-sm outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>

                  <button
                    onClick={() => handleSaveRoomDetails(selectedMatchForRoom)}
                    className="w-full py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-bold font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition"
                  >
                    <Save className="w-4 h-4" />
                    <span>UPDATE & BROADCAST ROOM ID (প্লেয়ারদের আইডি পাস দিন)</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB: MATCH RULES ENGINE & CUSTOMIZER */}
          {activeTab === 'rules' && (
            <div className="space-y-4 font-bengali">
              {/* Studio Header Card */}
              <div className="bg-gradient-to-r from-slate-900 via-indigo-950/60 to-slate-900 border border-indigo-500/30 rounded-2xl p-4 shadow-xl">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0">
                      <BookOpen className="w-5 h-5 text-amber-400" />
                    </div>
                    <div>
                      <h3 className="font-orbitron font-extrabold text-sm sm:text-base text-white flex items-center gap-2">
                        <span>TOURNAMENT MATCH RULES CUSTOMIZER</span>
                        <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-mono px-2 py-0.5 rounded-full font-bold">
                          PRO ENGINE
                        </span>
                      </h3>
                      <p className="text-xs text-slate-300">
                        যেকোনো ম্যাচ সিলেক্ট করে ইচ্ছামতো কাস্টম রুলস লিখে সেভ করুন — প্লেয়াররা অ্যাপে এই রুলস দেখতে পাবে।
                      </p>
                    </div>
                  </div>

                  {/* Mode Switcher Tabs */}
                  <div className="flex items-center gap-1.5 bg-slate-950/90 p-1 rounded-xl border border-slate-800 shrink-0">
                    <button
                      type="button"
                      onClick={() => setRulesTabMode('match')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-rajdhani font-bold transition cursor-pointer flex items-center gap-1 ${
                        rulesTabMode === 'match'
                          ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>ম্যাচ-ভিত্তিক কাস্টম রুলস</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRulesTabMode('category')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-rajdhani font-bold transition cursor-pointer flex items-center gap-1 ${
                        rulesTabMode === 'category'
                          ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>ক্যাটাগরি ডিফল্ট রুলস</span>
                    </button>
                  </div>
                </div>
              </div>

              {rulesTabMode === 'match' ? (
                /* Match Specific Rules Customizer */
                <div className="space-y-4">
                  {/* Match Selector Card */}
                  <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
                      <label className="text-xs font-bold text-amber-400 font-rajdhani uppercase tracking-wider flex items-center gap-1.5">
                        <Gamepad2 className="w-4 h-4 text-amber-400" />
                        <span>১. যে ম্যাচের রুলস সেট করবেন সেটি সিলেক্ট করুন ({matches.length} টি ম্যাচ উপলব্ধ):</span>
                      </label>
                      {rulesSelectedMatch && (() => {
                        const eff = getEffectiveRulesForMatch(rulesSelectedMatch, settings);
                        return (
                          <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border flex items-center gap-1 font-rajdhani ${
                            eff.isPlaceholder
                              ? 'bg-slate-800 text-amber-300 border-amber-500/40'
                              : eff.isMatchCustom
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                          }`}>
                            {eff.isPlaceholder
                              ? '⚠️ এই ম্যাচ/ক্যাটাগরির রুলস এখনো সেট করা হয়নি'
                              : eff.isMatchCustom
                              ? '✅ এই ম্যাচের নিজস্ব কাস্টম রুলস সক্রিয়'
                              : `📋 "${eff.categoryKey}" এর সংরক্ষিত ক্যাটাগরি রুলস চলছে`}
                          </span>
                        );
                      })()}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <select
                          value={rulesSelectedMatch?.id || ''}
                          onChange={(e) => {
                            const targetId = e.target.value;
                            setRulesSelectedMatchId(targetId);
                            const found = matches.find((m) => m.id === targetId);
                            setRulesEditorText(getInitialMatchRulesEditorText(found));
                          }}
                          className="w-full bg-slate-900 border border-slate-700 focus:border-amber-400 rounded-xl px-3 py-2.5 text-white font-rajdhani font-bold text-sm outline-none cursor-pointer"
                        >
                          {matches.length === 0 && <option value="">কোনো ম্যাচ তৈরি করা নেই</option>}
                          {matches.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.title} — [{m.entryType} | {m.map} | {m.scheduleTime}] — ৳{m.entryFee}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Quick Match Info Card */}
                      {rulesSelectedMatch && (
                        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-2.5 text-xs font-rajdhani space-y-1">
                          <div className="flex justify-between text-slate-300">
                            <span>ম্যাপ: <strong className="text-white">{rulesSelectedMatch.map}</strong></span>
                            <span>টাইপ: <strong className="text-amber-400">{rulesSelectedMatch.entryType}</strong></span>
                          </div>
                          <div className="flex justify-between text-slate-300">
                            <span>ক্যাটাগরি রুলস: <strong className="text-sky-400">{getMatchCategoryRuleKey(rulesSelectedMatch)}</strong></span>
                            <span>স্লট: <strong className="text-white">{(rulesSelectedMatch.joinedPlayers || []).length}/{rulesSelectedMatch.totalSlots}</strong></span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Template Quick Loader Bar (Saved Category Rules Only — Never Placeholders) */}
                  <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-300 flex items-center gap-1.5 font-rajdhani">
                        <Zap className="w-3.5 h-3.5 text-amber-400" />
                        <span>২. সংরক্ষিত ক্যাটাগরি রুলস লোড করুন (শুধুমাত্র অ্যাডমিন-সেট রুলস):</span>
                      </span>
                      <span className="text-[11px] text-slate-400">কনফিগার করা রুলস থাকলে এডিটরে আসবে</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (rulesSelectedMatch) {
                            const eff = getEffectiveRulesForMatch(rulesSelectedMatch, settings);
                            if (eff.isPlaceholder) {
                              setRulesEditorText('');
                              onToast('⚠️ এই ম্যাচ বা ক্যাটাগরির কোনো সংরক্ষিত রুলস এখনো নেই।');
                            } else {
                              setRulesEditorText(eff.rules);
                              onToast('📋 এই ম্যাচের সংরক্ষিত রুলস লোড করা হয়েছে!');
                            }
                          }
                        }}
                        className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 cursor-pointer transition"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>ম্যাচের বর্তমান রুলস</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadSavedCategoryTemplate('Solo FullMap', setRulesEditorText)}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-rajdhani font-bold cursor-pointer transition"
                      >
                        Solo FullMap
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadSavedCategoryTemplate('Duo FullMap', setRulesEditorText)}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-rajdhani font-bold cursor-pointer transition"
                      >
                        Duo & Squad FullMap
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadSavedCategoryTemplate('BR Survival', setRulesEditorText)}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-rajdhani font-bold cursor-pointer transition"
                      >
                        BR Survival (Headshot Mode)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadSavedCategoryTemplate('LoneWolf 2v2', setRulesEditorText)}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-rajdhani font-bold cursor-pointer transition"
                      >
                        LoneWolf 2v2
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadSavedCategoryTemplate('CS 4v4', setRulesEditorText)}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-rajdhani font-bold cursor-pointer transition"
                      >
                        CS 4v4
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadSavedCategoryTemplate('Bonus Match', setRulesEditorText)}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-rajdhani font-bold cursor-pointer transition"
                      >
                        Bonus Match
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRulesEditorText('');
                          onToast('🧹 এডিটর খালি করা হয়েছে!');
                        }}
                        className="px-3 py-1.5 bg-rose-950/60 hover:bg-rose-900 text-rose-300 border border-rose-800 rounded-xl text-xs font-rajdhani font-bold cursor-pointer transition"
                      >
                        ক্লিয়ার করুন
                      </button>
                    </div>
                  </div>

                  {/* Quick Formatting Tags Toolbar */}
                  <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-slate-400 font-bold font-rajdhani text-[11px] mr-1">৩. কুইক আইকন ট্যাগ বসান:</span>
                    {[
                      { tag: '⚠️ ', label: '⚠️ সতর্কতা' },
                      { tag: '🚫 ', label: '🚫 নিষেধাজ্ঞা' },
                      { tag: '✅ ', label: '✅ অনুমোদিত' },
                      { tag: '⛔ ', label: '⛔ নিয়ম' },
                      { tag: '🔴 ', label: '🔴 পয়েন্ট' },
                      { tag: '✔️ ', label: '✔️ শর্ত' },
                      { tag: '💰 ', label: '💰 প্রাইজ' },
                      { tag: '🔥 ', label: '🔥 স্পেশাল' },
                      { tag: '🕒 ', label: '🕒 সময়' },
                      { tag: '📱 ', label: '📱 ডিভাইস' },
                    ].map((item, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setRulesEditorText((prev) => prev ? `${prev}\n${item.tag}` : item.tag);
                        }}
                        className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700 rounded-lg text-xs font-rajdhani font-semibold cursor-pointer active:scale-95 transition"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  {/* Rules Editor + Live Preview Container */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Editor Pane */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-3 flex flex-col">
                      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                        <label className="text-xs font-bold text-white font-rajdhani uppercase tracking-wide flex items-center gap-1.5">
                          <FileText className="w-4 h-4 text-amber-400" />
                          <span>৪. কাস্টম রুলস লিখুন ও এডিট করুন:</span>
                        </label>
                        <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
                          <span>লাইন: {rulesEditorText.split('\n').filter((l) => l.trim().length > 0).length}</span>
                          <span>অক্ষর: {rulesEditorText.length}</span>
                        </div>
                      </div>

                      <textarea
                        rows={16}
                        value={rulesEditorText}
                        onChange={(e) => setRulesEditorText(e.target.value)}
                        placeholder="এখানে আপনার ম্যাচের কাস্টম নিয়মাবলী লিখুন... (যেমন: ⚠️ ৫৫ লেভেল লাগবে, 🚫 স্নাইপার চলবে না, ✅ সব গাড়ি এলউ ইত্যাদি)"
                        className="w-full bg-slate-900/90 border border-slate-700 focus:border-amber-400 rounded-xl p-3.5 text-slate-100 font-bengali text-xs sm:text-sm leading-relaxed outline-none resize-y min-h-[350px]"
                      />

                      <div className="flex flex-wrap items-center gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => handleSaveMatchRules()}
                          className="flex-1 py-3 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-500 hover:from-emerald-500 hover:to-teal-500 text-white font-bold font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition active:scale-98"
                        >
                          <Save className="w-4 h-4" />
                          <span>💾 এই ম্যাচের জন্য রুলস সেভ করুন (SAVE RULES)</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleResetMatchRulesToDefault()}
                          className="px-4 py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white font-bold font-rajdhani text-xs rounded-xl cursor-pointer transition"
                          title="কাস্টম রুলস মুছে ডিফল্ট রুলসে ফিরে যান"
                        >
                          <RotateCcw className="w-3.5 h-3.5 inline mr-1" />
                          <span>ডিফল্ট রুলসে রিসেট</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(rulesEditorText);
                            onToast('📋 রুলস ক্লিপবোর্ডে কপি করা হয়েছে!');
                          }}
                          className="px-3 py-3 bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-700 rounded-xl text-xs cursor-pointer"
                          title="টেক্সট কপি করুন"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Live User-Facing Mobile Preview Pane */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 flex flex-col space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                        <label className="text-xs font-bold text-amber-400 font-rajdhani uppercase tracking-wide flex items-center gap-1.5">
                          <Eye className="w-4 h-4 text-emerald-400" />
                          <span>লাইভ প্রিভিউ (প্লেয়াররা অ্যাপে যেভাবে দেখবে):</span>
                        </label>
                        <span className="text-[10px] bg-slate-900 text-slate-400 px-2 py-0.5 rounded font-mono">
                          APP PREVIEW
                        </span>
                      </div>

                      {/* Simulated Card Frame */}
                      <div className="bg-white rounded-2xl p-4 text-slate-900 flex-1 overflow-y-auto max-h-[460px] space-y-3 shadow-inner">
                        <div className="border-b border-slate-200 pb-2 flex items-center justify-between">
                          <div>
                            <h4 className="font-extrabold text-sm text-slate-950 font-['Rajdhani',sans-serif]">
                              {rulesSelectedMatch?.title || 'Selected Match'}
                            </h4>
                            <p className="text-[11px] text-slate-500 font-bengali">
                              ম্যাচ রুলস ও নিয়মাবলী ({rulesSelectedMatch?.entryType || 'Solo'})
                            </p>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold font-rajdhani">
                            {sanitizeCustomRulesInput(rulesEditorText) ? 'Custom Rules' : 'Unconfigured'}
                          </span>
                        </div>

                        {rulesEditorText.trim().length === 0 ? (
                          <div className="text-center py-10 text-slate-400 font-bengali text-xs">
                            কোনো কাস্টম রুলস লেখা হয়নি। নিচে রুলস লিখুন অথবা আগে থেকে সেভ করা ক্যাটাগরি রুলস লোড করুন।
                          </div>
                        ) : isUnconfiguredRulePlaceholder(rulesEditorText) ? (
                          <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 font-bengali text-xs">
                            ⚠️ প্লেসহোল্ডার টেক্সট অফিশিয়াল রুলস হিসেবে দেখানো বা সেভ করা যাবে না। অনুগ্রহ করে আসল রুলস লিখুন অথবা খালি রাখুন।
                          </div>
                        ) : (
                          rulesEditorText
                            .split('\n')
                            .map((l) => l.trim())
                            .filter((l) => l.length > 0)
                            .map((line, idx) => {
                              const isWarn = line.startsWith('⚠️') || line.startsWith('🔴');
                              const isForbid = line.startsWith('🚫') || line.startsWith('⛔') || line.startsWith('❌');
                              const isOk = line.startsWith('✅') || line.startsWith('✔️');

                              if (isForbid) {
                                return (
                                  <div key={idx} className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-950 text-xs font-bengali flex items-start gap-2">
                                    <span className="shrink-0 text-sm">🚫</span>
                                    <span className="flex-1 leading-relaxed">{line.replace(/^[🚫⛔❌]\s*/, '')}</span>
                                  </div>
                                );
                              }
                              if (isWarn) {
                                return (
                                  <div key={idx} className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-950 text-xs font-bengali flex items-start gap-2">
                                    <span className="shrink-0 text-sm">⚠️</span>
                                    <span className="flex-1 leading-relaxed">{line.replace(/^[⚠️🔴]\s*/, '')}</span>
                                  </div>
                                );
                              }
                              if (isOk) {
                                return (
                                  <div key={idx} className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-950 text-xs font-bengali flex items-start gap-2">
                                    <span className="shrink-0 text-sm">✅</span>
                                    <span className="flex-1 leading-relaxed">{line.replace(/^[✅✔️]\s*/, '')}</span>
                                  </div>
                                );
                              }
                              return (
                                <p key={idx} className="text-xs text-slate-800 font-bengali leading-relaxed">
                                  {line}
                                </p>
                              );
                            })
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* Global Category Defaults Customizer */
                <div className="space-y-4">
                  <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                      <label className="text-xs font-bold text-amber-400 font-rajdhani uppercase tracking-wider flex items-center gap-1.5">
                        <Layers className="w-4 h-4 text-amber-400" />
                        <span>ক্যাটাগরি ভিত্তিক গ্লোবাল ডিফল্ট রুলস নির্বাচন করুন:</span>
                      </label>
                      <span className="text-[11px] text-slate-400">
                        যেকোনো ক্যাটাগরির বেসলাইন রুলস পরিবর্তন করলে সেই ক্যাটাগরির সমস্ত ম্যাচে কার্যকর হবে
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {RULE_CATEGORY_KEYS.map((catKey) => (
                        <button
                          key={catKey}
                          type="button"
                          onClick={() => {
                            setRulesSelectedCategory(catKey);
                            setCategoryEditorText(getInitialCategoryRulesEditorText(catKey));
                          }}
                          className={`px-3.5 py-2 rounded-xl text-xs font-rajdhani font-bold transition cursor-pointer ${
                            rulesSelectedCategory === catKey
                              ? 'bg-amber-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                              : 'bg-slate-900 text-slate-300 border border-slate-700 hover:bg-slate-800'
                          }`}
                        >
                          {catKey}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                      <span className="text-xs font-bold text-white font-rajdhani uppercase">
                        "{rulesSelectedCategory}" ক্যাটাগরির রুলস এডিটর:
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCategoryEditorText('');
                          onToast(`🧹 "${rulesSelectedCategory}" এডিটর খালি করা হয়েছে। এই ক্যাটাগরির কাস্টম রুলস মুছতে নিচে সেভ বাটনে চাপুন।`);
                        }}
                        className="text-xs text-rose-400 hover:text-rose-300 font-bold font-rajdhani flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>কাস্টম রুলস খালি করুন</span>
                      </button>
                    </div>

                    {getRulesForCategory(rulesSelectedCategory, settings).isPlaceholder && (
                      <div className="p-3 bg-amber-950/40 border border-amber-500/40 rounded-xl text-xs text-amber-200 font-bengali">
                        ⚠️ "{rulesSelectedCategory}" ক্যাটাগরির অফিসিয়াল রুলস এখনো সেট করা হয়নি। রুলস না লিখলে প্লেয়ারদের কাছে "রুলস এখনো কনফিগার করা হয়নি" বার্তা দেখাবে (কোনো প্লেসহোল্ডার সেভ হবে না)।
                      </div>
                    )}

                    <textarea
                      rows={14}
                      value={categoryEditorText}
                      onChange={(e) => setCategoryEditorText(e.target.value)}
                      placeholder={`"${rulesSelectedCategory}" ক্যাটাগরির অফিসিয়াল টুর্নামেন্ট রুলস লিখুন... (খালি রেখে সেভ করলে কাস্টম রুলস মুছে যাবে)`}
                      className="w-full bg-slate-900 border border-slate-700 focus:border-amber-400 rounded-xl p-3.5 text-slate-100 font-bengali text-xs sm:text-sm leading-relaxed outline-none resize-y min-h-[300px]"
                    />

                    <button
                      type="button"
                      onClick={() => handleSaveCategoryDefaultRules()}
                      className="w-full py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-bold font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition"
                    >
                      <Save className="w-4 h-4" />
                      <span>💾 "{rulesSelectedCategory}" ক্যাটাগরি ডিফল্ট রুলস সেভ করুন</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB: TOURNAMENT RESULTS, EVIDENCE REVIEW & SAFE PRIZE DISTRIBUTION */}
          {activeTab === 'tournament_review' && (
            <AdminTournamentReview
              matches={matches}
              settings={settings}
              onRefreshMatches={onRefresh}
            />
          )}

          {/* TAB 3: DEPOSITS & WITHDRAWALS */}
          {activeTab === 'deposits' && (
            <div className="space-y-4 font-bengali">
              {/* Payment Flow Explanation Guide */}
              <div className="bg-sky-950/40 border border-sky-500/40 rounded-2xl p-3.5 space-y-2 text-xs">
                <div className="flex items-center gap-2 text-sky-400 font-bold font-rajdhani">
                  <Banknote className="w-4 h-4" />
                  <span>📢 উইথড্র পেমেন্ট কিভাবে কাজ করে? (গুরুত্বপূর্ণ নির্দেশনা)</span>
                </div>
                <p className="text-slate-300 text-[11px] leading-relaxed">
                  ইউজাররা যখন অ্যাপে উইথড্র রিকোয়েস্ট দেয়, তখন তাদের পছন্দের বিকাশ/নগদ নাম্বারটি নিচে দেখা যায়। 
                  <strong>প্রকৃত টাকা (Real Cash) ট্রান্সফার করার জন্য:</strong> অ্যাডমিনকে তার নিজস্ব বিকাশ/নগদ অ্যাপ থেকে ইউজারের নম্বরে <span className="text-amber-400 font-bold">Send Money</span> করতে হবে এবং তারপর এখানে <strong>"SEND & APPROVE"</strong> চাপতে হবে।
                </p>
              </div>

              {/* 1-Click Admin Direct Payout / Send Money Box */}
              <div className="bg-slate-950 border border-emerald-500/50 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="font-orbitron font-bold text-xs text-emerald-400 flex items-center gap-1.5">
                    <Banknote className="w-4 h-4" />
                    1-CLICK INSTANT PAYOUT / SEND MONEY (সরাসরি উইথড্র/প্রাইজ পেমেন্ট রেকর্ড)
                  </h5>
                  {(() => {
                    const selectedPayoutUsr = usersList.find(
                      (u) => isValidAdminTargetUser(u) && String(u.id).trim() === payoutTargetUserId.trim()
                    );
                    if (!selectedPayoutUsr) return null;
                    return (
                      <span className="text-[11px] font-mono text-emerald-300 bg-emerald-950/60 border border-emerald-500/40 px-2.5 py-0.5 rounded-full font-bold">
                        Target: {selectedPayoutUsr.name} (৳{selectedPayoutUsr.balance})
                      </span>
                    );
                  })()}
                </div>
                <form onSubmit={handlePayoutSubmit} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Target User (ইউজার)</label>
                    <select
                      required
                      value={payoutTargetUserId}
                      onChange={(e) => setPayoutTargetUserId(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-emerald-400 font-bold"
                    >
                      <option value="">-- ইউজার সিলেক্ট করুন --</option>
                      {usersList.filter((u) => isValidAdminTargetUser(u)).map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} (৳{u.balance}){u.phone ? ` - ${u.phone}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Method</label>
                    <select
                      value={payoutMethod}
                      onChange={(e) => setPayoutMethod(e.target.value as any)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-emerald-400"
                    >
                      <option value="bKash">bKash</option>
                      <option value="Nagad">Nagad</option>
                      <option value="Rocket">Rocket</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Receiver Phone</label>
                    <input
                      type="tel"
                      required
                      placeholder="017XXXXXXXX"
                      value={payoutPhone}
                      onChange={(e) => setPayoutPhone(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Amount (৳)</label>
                    <input
                      type="number"
                      required
                      value={payoutAmount}
                      onChange={(e) => setPayoutAmount(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={isPayoutSubmitting}
                      className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 disabled:cursor-not-allowed text-slate-950 font-bold font-orbitron rounded-xl text-xs cursor-pointer transition shadow-lg"
                    >
                      {isPayoutSubmitting ? 'PROCESSING...' : 'SEND PAYOUT (1-Click)'}
                    </button>
                  </div>
                </form>
              </div>

              {/* Direct User Wallet Balance Adjustment Box */}
              <div className="bg-slate-950 border border-amber-500/50 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="font-orbitron font-bold text-xs text-amber-400 flex items-center gap-1.5">
                    <DollarSign className="w-4 h-4" />
                    MANUAL TOURNAMENT WALLET BALANCE MANAGER (টুর্নামেন্ট ব্যালেন্স অ্যাড / মাইনাস)
                  </h5>
                  {(() => {
                    const selectedUsr = usersList.find(
                      (u) => isValidAdminTargetUser(u) && String(u.id).trim() === adjustTargetUserId.trim()
                    );
                    if (!selectedUsr) return null;
                    return (
                      <span className="text-[11px] font-mono text-amber-300 bg-amber-950/60 border border-amber-500/40 px-2.5 py-0.5 rounded-full font-bold">
                        {selectedUsr.name}: ৳{selectedUsr.balance} BDT
                      </span>
                    );
                  })()}
                </div>
                <form onSubmit={handleAdjustBalanceSubmit} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Select User (ইউজার)</label>
                    <select
                      required
                      value={adjustTargetUserId}
                      onChange={(e) => setAdjustTargetUserId(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400 font-bold"
                    >
                      <option value="">-- ইউজার সিলেক্ট করুন --</option>
                      {usersList.filter((u) => isValidAdminTargetUser(u)).map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} (৳{u.balance}){u.phone ? ` - ${u.phone}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Action Type</label>
                    <select
                      value={adjustType}
                      onChange={(e) => setAdjustType(e.target.value as any)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400 font-bold"
                    >
                      <option value="add">➕ Add Balance (টাকা যোগ করুন)</option>
                      <option value="deduct">➖ Deduct Balance (টাকা কাটুন)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Amount (৳)</label>
                    <input
                      type="number"
                      required
                      placeholder="e.g. 100"
                      value={adjustAmount}
                      onChange={(e) => setAdjustAmount(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Reason / Note</label>
                    <input
                      type="text"
                      placeholder="e.g. Manual Deposit / Prize"
                      value={adjustReason}
                      onChange={(e) => setAdjustReason(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={isAdjustingBalance}
                      className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 disabled:cursor-not-allowed text-slate-950 font-bold font-orbitron rounded-xl text-xs cursor-pointer transition shadow-lg"
                    >
                      {isAdjustingBalance
                        ? 'APPLYING...'
                        : `APPLY BALANCE (${adjustType === 'add' ? '+৳' : '-৳'}${adjustAmount || 0})`}
                    </button>
                  </div>
                </form>
              </div>

              {/* HARDENED TRANSACTION SECURITY & ANTI-FRAUD SETTINGS BAR */}
              <div className="bg-gradient-to-r from-slate-900 via-emerald-950/40 to-slate-900 border-2 border-emerald-500/50 rounded-2xl p-4 shadow-xl space-y-3 font-bengali">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-500/30 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
                      <ShieldCheck className="w-5 h-5 stroke-[2.5]" />
                    </div>
                    <div>
                      <h4 className="font-orbitron font-bold text-sm text-emerald-300 flex items-center gap-1.5">
                        <span>HARDENED TRANSACTION SECURITY SYSTEM</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 font-mono">
                          ACTIVE 🔒
                        </span>
                      </h4>
                      <p className="text-xs text-slate-300">
                        ভুয়া ট্রানজেকশন অটো-শনাক্তকরণ, ডুপ্লিকেট TrxID ব্লক ও ১-সেকেন্ড ইনস্ট্যান্ট টুর্নামেন্ট ব্যালেন্স ক্রেডিট।
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs px-2.5 py-1 rounded-xl bg-slate-950/80 border border-slate-700 text-slate-300 font-mono flex items-center gap-1">
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                      <span>1-Sec Real Credit</span>
                    </span>
                  </div>
                </div>

                {/* Filter Tabs & Real-time Metrics */}
                <div className="flex flex-wrap items-center gap-2 pt-1 font-rajdhani font-bold text-xs">
                  <button
                    type="button"
                    onClick={() => setTxnFilter('all')}
                    className={`px-3 py-1.5 rounded-xl border transition cursor-pointer ${
                      txnFilter === 'all'
                        ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-md'
                        : 'bg-slate-900/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    ALL TRANSACTIONS ({tournamentRealTxns.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => setTxnFilter('pending')}
                    className={`px-3 py-1.5 rounded-xl border transition cursor-pointer flex items-center gap-1.5 ${
                      txnFilter === 'pending'
                        ? 'bg-yellow-500 text-slate-950 border-yellow-400 shadow-md'
                        : 'bg-slate-900/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    <span>⏳ PENDING ({tournamentPendingTxns.length})</span>
                    {tournamentPendingTxns.length > 0 && (
                      <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setTxnFilter('real')}
                    className={`px-3 py-1.5 rounded-xl border transition cursor-pointer flex items-center gap-1 ${
                      txnFilter === 'real'
                        ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-md'
                        : 'bg-slate-900/80 text-emerald-400 border-emerald-500/30 hover:bg-emerald-950/40'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>VERIFIED REAL ({tournamentPendingTxns.filter((t) => assessTransactionRisk(t, tournamentRealTxns).isReal).length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTxnFilter('suspicious')}
                    className={`px-3 py-1.5 rounded-xl border transition cursor-pointer flex items-center gap-1 ${
                      txnFilter === 'suspicious'
                        ? 'bg-rose-600 text-white border-rose-400 shadow-md'
                        : 'bg-slate-900/80 text-rose-400 border-rose-500/30 hover:bg-rose-950/40'
                    }`}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>🚨 SUSPICIOUS / FAKE ({tournamentPendingTxns.filter((t) => assessTransactionRisk(t, tournamentRealTxns).isSuspicious).length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTxnFilter('completed')}
                    className={`px-3 py-1.5 rounded-xl border transition cursor-pointer ${
                      txnFilter === 'completed'
                        ? 'bg-sky-500 text-slate-950 border-sky-400 shadow-md'
                        : 'bg-slate-900/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    COMPLETED ({tournamentRealTxns.filter((t) => t.status !== 'pending').length})
                  </button>
                </div>
              </div>

              {/* 1. Pending & Filtered Requests Section */}
              {txnFilter !== 'completed' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-orbitron font-bold text-sm text-amber-400 flex items-center gap-2">
                      <DollarSign className="w-4 h-4" />
                      <span>
                        {txnFilter === 'real'
                          ? 'VERIFIED REAL TRANSACTIONS (নিখুঁত ও আসল)'
                          : txnFilter === 'suspicious'
                          ? '🚨 SUSPICIOUS & FAKE WARNINGS (ভুয়া ট্রানজেকশন তালিকা)'
                          : txnFilter === 'all'
                          ? 'PENDING QUEUE (ACTION REQUIRED)'
                          : 'PENDING TRANSACTIONS'}
                      </span>
                    </h4>
                    <span className={`text-xs px-2.5 py-0.5 rounded-full font-mono font-bold ${
                      tournamentPendingTxns.length > 0
                        ? 'bg-red-500/20 text-red-400 border border-red-500/40 animate-pulse'
                        : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                    }`}>
                      {tournamentPendingTxns.length} Pending
                    </span>
                  </div>

                  {(() => {
                    let displayedPending = sortTransactionsDesc(tournamentPendingTxns);
                    if (txnFilter === 'real') {
                      displayedPending = displayedPending.filter((t) => assessTransactionRisk(t, tournamentRealTxns).isReal);
                    } else if (txnFilter === 'suspicious') {
                      displayedPending = displayedPending.filter((t) => assessTransactionRisk(t, tournamentRealTxns).isSuspicious);
                    }

                    if (displayedPending.length === 0) {
                      return (
                        <div className="bg-emerald-950/30 border border-emerald-500/30 rounded-2xl p-4 text-center space-y-1 font-bengali">
                          <div className="w-8 h-8 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
                            <CheckCircle className="w-5 h-5" />
                          </div>
                          <h5 className="font-orbitron font-bold text-xs text-emerald-300">NO MATCHING REQUESTS</h5>
                          <p className="text-[11px] text-emerald-200/80">
                            {txnFilter === 'suspicious'
                              ? 'কোনো ভুয়া বা সন্দেহজনক ট্রানজেকশন পেন্ডিং নেই!'
                              : 'সবগুলো উইথড্র ও ডিপোজিট রিকোয়েস্ট পরিশোধিত ও সম্পন্ন (Approved) হয়েছে!'}
                          </p>
                        </div>
                      );
                    }

                    return displayedPending.map((t) => {
                      const risk = assessTransactionRisk(t, tournamentRealTxns);
                      const isSuspicious = risk.isSuspicious;

                      return (
                        <div
                          key={t.id}
                          className={`rounded-2xl p-4 transition-all duration-200 border-2 shadow-xl ${
                            isSuspicious
                              ? 'bg-rose-950/25 border-rose-500/80 shadow-rose-950/20 ring-1 ring-rose-500/30'
                              : 'bg-emerald-950/20 border-emerald-500/70 shadow-emerald-950/10'
                          }`}
                        >
                          {/* Risk Status Header Badge */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5 mb-3">
                            <div className="flex items-center gap-2">
                              {isSuspicious ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/50 text-[11px] font-bold font-rajdhani animate-pulse">
                                  <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                                  <span>🚨 SUSPICIOUS / FAKE TRXID (ভুয়া সতর্কতা!)</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 text-[11px] font-bold font-rajdhani">
                                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                                  <span>🟢 VERIFIED REAL TRXID (আসল ট্রানজেকশন)</span>
                                </span>
                              )}

                              <span className={`font-mono text-xs font-black uppercase px-2 py-0.5 rounded ${
                                t.type === 'deposit' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'
                              }`}>
                                {t.type} • {t.method || 'bKash'}
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              <span className="text-white font-orbitron font-extrabold text-lg text-emerald-300">
                                ৳{t.amount}
                              </span>
                              <span className="text-[10px] font-mono text-slate-400">
                                (রিয়েল টাকা)
                              </span>
                            </div>
                          </div>

                          {/* Suspicious Reasons Warning Banner */}
                          {isSuspicious && (
                            <div className="mb-3 p-2.5 bg-rose-900/30 border border-rose-500/60 rounded-xl text-xs text-rose-200 font-bengali space-y-1">
                              <div className="flex items-center gap-1.5 font-bold text-rose-300">
                                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                                <span>সতর্কবার্তা: সিস্টেমে সন্দেহজনক ভুয়া প্যাটার্ন বা অমিল সনাক্ত হয়েছে!</span>
                              </div>
                              <p className="text-[11px] text-rose-200/90 pl-5">
                                • চিহ্নিত কারণ: <strong>{risk.flags.join(' • ')}</strong>
                              </p>
                              <p className="text-[10px] text-amber-200/80 pl-5">
                                ⚠️ পরামর্শ: বিকাশ/নগদ অ্যাপ স্টেটমেন্টে টাকা না পেয়ে কখনোই অ্যাপ্রুভ করবেন না। ভুয়া হলে নিচের Reject বাটনে ক্লিক করুন।
                              </p>
                            </div>
                          )}

                          {!isSuspicious && t.smsVerificationStatus === 'matched' && (
                            <div className="mb-3 p-2 bg-emerald-900/30 border border-emerald-500/50 rounded-xl text-[11px] text-emerald-200 font-bengali flex items-center gap-1.5">
                              <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                              <span>📩 পেমেন্ট SMS ইনবক্সের সাথে TrxID, প্রেরক নম্বর ও টাকার পরিমাণ হুবহু মিলেছে!</span>
                            </div>
                          )}

                          {/* Details Row: TrxID, Phone, User, Date */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-rajdhani mb-3.5">
                            {/* TrxID with Quick Copy */}
                            <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between">
                              <div>
                                <span className="text-[10px] text-slate-400 uppercase font-mono block">Transaction ID (TrxID)</span>
                                <strong className="text-cyan-300 font-mono text-sm tracking-wider">
                                  {t.trxId || 'N/A'}
                                </strong>
                              </div>
                              {t.trxId && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard.writeText(String(t.trxId));
                                    setCopiedTrxId(t.id);
                                    setTimeout(() => setCopiedTrxId(null), 2000);
                                    onToast('📋 TrxID কপি হয়েছে! বিকাশ/নগদ স্টেটমেন্ট চেক করুন।');
                                  }}
                                  className="px-2.5 py-1 bg-white/10 hover:bg-white/20 rounded-lg text-xs font-mono font-bold flex items-center gap-1 text-white cursor-pointer transition"
                                >
                                  {copiedTrxId === t.id ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                                      <span className="text-emerald-400">Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5" />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>

                            {/* Phone with Quick Copy, Call & WhatsApp */}
                            <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between">
                              <div>
                                <span className="text-[10px] text-slate-400 uppercase font-mono block">
                                  {t.type === 'deposit' ? 'Sender Phone' : 'Receiver Phone'}
                                </span>
                                <strong className="text-emerald-400 font-mono text-sm">
                                  {t.senderNumber || 'User Phone'}
                                </strong>
                              </div>
                              {t.senderNumber && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard.writeText(String(t.senderNumber));
                                      setCopiedPhone(t.id);
                                      setTimeout(() => setCopiedPhone(null), 2000);
                                      onToast('📋 Phone Number কপি হয়েছে!');
                                    }}
                                    className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-white cursor-pointer transition"
                                    title="Copy Phone"
                                  >
                                    {copiedPhone === t.id ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <a
                                    href={`tel:${t.senderNumber}`}
                                    className="p-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 rounded-lg transition"
                                    title="Call User"
                                  >
                                    <Phone className="w-3.5 h-3.5" />
                                  </a>
                                  <a
                                    href={`https://wa.me/88${String(t.senderNumber).replace(/[^\d]/g, '')}?text=${encodeURIComponent(`BD Esports: আপনার ৳${t.amount} টাকা ${t.type === 'deposit' ? 'ডিপোজিট' : 'উইথড্র'} লেনদেন (TrxID: ${t.trxId || 'N/A'}) যাচাই সংক্রান্ত`)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="p-1.5 bg-green-500/20 hover:bg-green-500/30 text-green-400 rounded-lg transition"
                                    title="WhatsApp User"
                                  >
                                    <MessageSquare className="w-3.5 h-3.5" />
                                  </a>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* User & Time Metadata */}
                          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-3 px-1">
                            <span>
                              User: <strong className="text-slate-200">{(t as any).userName || 'User'}</strong> ({t.userId || 'N/A'})
                            </span>
                            <span>{t.date || 'Today'}</span>
                          </div>

                          {/* 1-Sec Instant Action Buttons */}
                          <div className="flex flex-col sm:flex-row items-center justify-end gap-2 pt-2 border-t border-slate-800">
                            <button
                              type="button"
                              disabled={!!processingTxnIds[t.id]}
                              onClick={async () => {
                                if (processingTxnIds[t.id]) return;
                                setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                try {
                                  await onApproveTransaction(t.id);
                                } finally {
                                  setProcessingTxnIds((prev) => {
                                    const next = { ...prev };
                                    delete next[t.id];
                                    return next;
                                  });
                                }
                              }}
                              className="w-full sm:w-auto px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 disabled:cursor-not-allowed text-slate-950 rounded-xl text-xs font-rajdhani font-black flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-emerald-500/20 transition active:scale-95"
                            >
                              <Zap className="w-4 h-4 fill-slate-950" />
                              <span>
                                {processingTxnIds[t.id]
                                  ? '⏳ PROCESSING...'
                                  : `⚡ 1-SEC APPROVE & ADD MONEY (+৳${t.amount})`}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={!!processingTxnIds[t.id]}
                              onClick={async () => {
                                if (processingTxnIds[t.id]) return;
                                setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                try {
                                  await onRejectTransaction(t.id);
                                } finally {
                                  setProcessingTxnIds((prev) => {
                                    const next = { ...prev };
                                    delete next[t.id];
                                    return next;
                                  });
                                }
                              }}
                              className="w-full sm:w-auto px-3.5 py-2.5 bg-rose-600/90 hover:bg-rose-500 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-rajdhani font-bold flex items-center justify-center gap-1 cursor-pointer transition active:scale-95 shadow-md shadow-rose-600/20"
                            >
                              <XCircle className="w-4 h-4" />
                              <span>{processingTxnIds[t.id] ? '⏳ PROCESSING...' : '❌ 1-SEC REJECT & BLOCK FAKE'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              )}

              {/* 2. Completed / Approved History Section */}
              {(txnFilter === 'all' || txnFilter === 'completed') && (
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between border-t border-slate-800 pt-3">
                    <h4 className="font-orbitron font-bold text-xs text-slate-400 flex items-center gap-2">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
                      COMPLETED & APPROVED HISTORY ({tournamentRealTxns.filter((t) => t.status !== 'pending').length})
                    </h4>
                    <span className="text-[10px] text-slate-400 font-mono">
                      Past Records
                    </span>
                  </div>

                  {tournamentRealTxns.filter((t) => t.status !== 'pending').length === 0 ? (
                    <div className="text-center py-4 text-slate-500 text-xs font-rajdhani">
                      No completed records yet.
                    </div>
                  ) : (
                    sortTransactionsDesc(tournamentRealTxns.filter((t) => t.status !== 'pending')).map((t) => (
                        <div
                          key={t.id}
                          className="bg-slate-950/60 border border-slate-800/80 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 opacity-85 hover:opacity-100 transition"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className={`font-mono text-[10px] font-black uppercase px-2 py-0.5 rounded ${
                                t.type === 'deposit' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'
                              }`}>
                                {t.type} • {t.method || 'bKash'}
                              </span>
                              <span className="text-white font-orbitron font-bold text-sm">৳{t.amount}</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                                t.status === 'approved'
                                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                  : 'bg-red-500/20 text-red-400 border border-red-500/30'
                              }`}>
                                {t.status === 'approved' ? '✅ APPROVED / PAID' : '❌ REJECTED'}
                              </span>
                            </div>

                            <div className="text-xs text-slate-400 font-rajdhani">
                              <span>TrxID: <strong className="text-cyan-300 font-mono">{t.trxId || 'N/A'}</strong></span> • 
                              <span> Phone: <strong className="text-slate-200">{t.senderNumber || 'User Phone'}</strong></span>
                            </div>
                            <p className="text-[10px] text-slate-500">{t.description} • {t.date}</p>
                          </div>

                          {t.type === 'deposit' && t.status === 'approved' && (
                            <div className="flex items-center">
                              <button
                                type="button"
                                disabled={!!processingTxnIds[t.id]}
                                onClick={async () => {
                                  if (processingTxnIds[t.id]) return;
                                  setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                  try {
                                    await onRejectTransaction(t.id);
                                  } finally {
                                    setProcessingTxnIds((prev) => {
                                      const next = { ...prev };
                                      delete next[t.id];
                                      return next;
                                    });
                                  }
                                }}
                                className="px-2.5 py-1.5 bg-rose-950/80 hover:bg-rose-900 disabled:opacity-60 disabled:cursor-not-allowed border border-rose-500/50 text-rose-300 rounded-xl text-[11px] font-bold font-rajdhani flex items-center gap-1.5 transition cursor-pointer"
                                title="ভুয়া TrxID হলে ব্যালেন্স কেটে বাতিল করুন"
                              >
                                <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                                <span>{processingTxnIds[t.id] ? 'PROCESSING...' : 'FRAUD REVOKE (ভুয়া TrxID বাতিল)'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB: DIAMOND DEPOSITS & WALLET MANAGER (PANEL D ONLY) */}
          {activeTab === 'diamond_deposits' && (
            <div className="space-y-4 font-bengali">
              <div className="bg-gradient-to-r from-cyan-950/80 via-slate-900 to-slate-950 border-2 border-cyan-500/50 rounded-2xl p-4 shadow-xl flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                    <Gem className="w-5 h-5 text-cyan-400" />
                    <span>DIAMOND SHOP DEPOSITS & WALLET MANAGER</span>
                  </h2>
                  <p className="text-xs text-slate-300">
                    শুধুমাত্র ডায়মন্ড শপ ওয়ালেটের অ্যাড মানি রিকোয়েস্ট ও ম্যানুয়াল ডায়মন্ড ব্যালেন্স কন্ট্রোল (টুর্নামেন্ট ওয়ালেট সম্পূর্ণ আলাদা)।
                  </p>
                </div>
                <span className="text-xs bg-cyan-500/20 text-cyan-300 px-3 py-1 rounded-full font-mono font-bold border border-cyan-500/30">
                  Panel (D) Only
                </span>
              </div>

              {/* Manual Diamond Wallet Balance Manager */}
              <div className="bg-slate-950 border border-cyan-500/50 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="font-orbitron font-bold text-xs text-cyan-400 flex items-center gap-1.5">
                    <DollarSign className="w-4 h-4" />
                    MANUAL DIAMOND WALLET BALANCE MANAGER (ডায়মন্ড ওয়ালেট ব্যালেন্স অ্যাড / মাইনাস)
                  </h5>
                  {(() => {
                    const selectedUsr = usersList.find(
                      (u) => isValidAdminTargetUser(u) && String(u.id).trim() === diamondAdjustTargetUserId.trim()
                    );
                    if (!selectedUsr) return null;
                    return (
                      <span className="text-[11px] font-mono text-cyan-300 bg-cyan-950/60 border border-cyan-500/40 px-2.5 py-0.5 rounded-full font-bold">
                        {selectedUsr.name}: ৳{selectedUsr.diamondBalance ?? 0} BDT
                      </span>
                    );
                  })()}
                </div>
                <form onSubmit={handleAdjustDiamondBalanceSubmit} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Select User (ইউজার)</label>
                    <select
                      required
                      value={diamondAdjustTargetUserId}
                      onChange={(e) => setDiamondAdjustTargetUserId(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400 font-bold"
                    >
                      <option value="">-- ইউজার সিলেক্ট করুন --</option>
                      {usersList.filter((u) => isValidAdminTargetUser(u)).map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} (Diamond ৳{u.diamondBalance ?? 0}){u.phone ? ` - ${u.phone}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Action Type</label>
                    <select
                      value={diamondAdjustType}
                      onChange={(e) => setDiamondAdjustType(e.target.value as any)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-400 font-bold"
                    >
                      <option value="add">➕ Add Diamond Balance</option>
                      <option value="deduct">➖ Deduct Diamond Balance</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Amount (৳)</label>
                    <input
                      type="number"
                      required
                      placeholder="e.g. 100"
                      value={diamondAdjustAmount}
                      onChange={(e) => setDiamondAdjustAmount(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-cyan-400 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 font-rajdhani">Reason / Note</label>
                    <input
                      type="text"
                      placeholder="e.g. Diamond Shop Deposit"
                      value={diamondAdjustReason}
                      onChange={(e) => setDiamondAdjustReason(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={isAdjustingBalance}
                      className="w-full py-2.5 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 disabled:cursor-not-allowed text-slate-950 font-bold font-orbitron rounded-xl text-xs cursor-pointer transition shadow-lg"
                    >
                      {isAdjustingBalance
                        ? 'APPLYING...'
                        : `APPLY DIAMOND (${diamondAdjustType === 'add' ? '+৳' : '-৳'}${diamondAdjustAmount || 0})`}
                    </button>
                  </div>
                </form>
              </div>

              {/* Filter Tabs */}
              <div className="flex flex-wrap items-center gap-2 font-rajdhani font-bold text-xs">
                <button
                  type="button"
                  onClick={() => setDiamondTxnFilter('all')}
                  className={`px-3 py-1.5 rounded-xl border transition cursor-pointer ${
                    diamondTxnFilter === 'all'
                      ? 'bg-cyan-500 text-slate-950 border-cyan-400 shadow-md'
                      : 'bg-slate-900/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  ALL ({diamondRealTxns.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDiamondTxnFilter('pending')}
                  className={`px-3 py-1.5 rounded-xl border transition cursor-pointer flex items-center gap-1.5 ${
                    diamondTxnFilter === 'pending'
                      ? 'bg-yellow-500 text-slate-950 border-yellow-400 shadow-md'
                      : 'bg-slate-900/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  <span>⏳ PENDING ({diamondPendingTxns.length})</span>
                  {diamondPendingTxns.length > 0 && <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />}
                </button>
                <button
                  type="button"
                  onClick={() => setDiamondTxnFilter('real')}
                  className={`px-3 py-1.5 rounded-xl border transition cursor-pointer flex items-center gap-1 ${
                    diamondTxnFilter === 'real'
                      ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-md'
                      : 'bg-slate-900/80 text-emerald-400 border-emerald-500/30 hover:bg-emerald-950/40'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>VERIFIED REAL ({diamondPendingTxns.filter((t) => assessTransactionRisk(t, diamondRealTxns).isReal).length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDiamondTxnFilter('suspicious')}
                  className={`px-3 py-1.5 rounded-xl border transition cursor-pointer flex items-center gap-1 ${
                    diamondTxnFilter === 'suspicious'
                      ? 'bg-rose-600 text-white border-rose-400 shadow-md'
                      : 'bg-slate-900/80 text-rose-400 border-rose-500/30 hover:bg-rose-950/40'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>🚨 SUSPICIOUS ({diamondPendingTxns.filter((t) => assessTransactionRisk(t, diamondRealTxns).isSuspicious).length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDiamondTxnFilter('completed')}
                  className={`px-3 py-1.5 rounded-xl border transition cursor-pointer ${
                    diamondTxnFilter === 'completed'
                      ? 'bg-sky-500 text-slate-950 border-sky-400 shadow-md'
                      : 'bg-slate-900/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  COMPLETED ({diamondRealTxns.filter((t) => t.status !== 'pending').length})
                </button>
              </div>

              {diamondTxnFilter !== 'completed' && (
                <div className="space-y-3">
                  {(() => {
                    let displayedPending = sortTransactionsDesc(diamondPendingTxns);
                    if (diamondTxnFilter === 'real') {
                      displayedPending = displayedPending.filter((t) => assessTransactionRisk(t, diamondRealTxns).isReal);
                    } else if (diamondTxnFilter === 'suspicious') {
                      displayedPending = displayedPending.filter((t) => assessTransactionRisk(t, diamondRealTxns).isSuspicious);
                    }
                    if (displayedPending.length === 0) {
                      return (
                        <div className="bg-emerald-950/30 border border-emerald-500/30 rounded-2xl p-4 text-center space-y-1">
                          <CheckCircle className="w-6 h-6 text-emerald-400 mx-auto" />
                          <p className="text-xs text-emerald-200/80">কোনো ডায়মন্ড ওয়ালেট ডিপোজিট পেন্ডিং নেই!</p>
                        </div>
                      );
                    }
                    return displayedPending.map((t) => {
                      const risk = assessTransactionRisk(t, diamondRealTxns);
                      const isSuspicious = risk.isSuspicious;
                      return (
                        <div
                          key={t.id}
                          className={`rounded-2xl p-4 border-2 shadow-xl ${
                            isSuspicious ? 'bg-rose-950/25 border-rose-500/80' : 'bg-cyan-950/20 border-cyan-500/60'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2 mb-3">
                            <div className="flex items-center gap-2">
                              <span className={`font-mono text-xs font-black uppercase px-2 py-0.5 rounded ${
                                isSuspicious ? 'bg-rose-500/20 text-rose-300' : 'bg-cyan-500/20 text-cyan-300'
                              }`}>
                                DIAMOND {t.type} • {t.method || 'bKash'}
                              </span>
                              {isSuspicious && (
                                <span className="text-[11px] font-bold text-rose-300">🚨 {risk.flags.join(' • ')}</span>
                              )}
                            </div>
                            <span className="font-orbitron font-extrabold text-lg text-cyan-300">৳{t.amount}</span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono mb-3">
                            <div className="p-2 rounded-xl bg-slate-900 border border-slate-800">
                              <span className="text-[10px] text-slate-400 block">TrxID</span>
                              <strong className="text-cyan-300">{t.trxId || 'N/A'}</strong>
                            </div>
                            <div className="p-2 rounded-xl bg-slate-900 border border-slate-800">
                              <span className="text-[10px] text-slate-400 block">Sender Phone • User</span>
                              <strong className="text-emerald-400">{t.senderNumber || 'N/A'}</strong>
                              <span className="text-slate-400 ml-2">({(t as any).userName || 'User'})</span>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                            <span className="text-[11px] text-slate-400">{t.date}</span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={!!processingTxnIds[t.id]}
                                onClick={async () => {
                                  if (processingTxnIds[t.id]) return;
                                  setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                  try {
                                    await onApproveTransaction(t.id);
                                  } finally {
                                    setProcessingTxnIds((prev) => {
                                      const next = { ...prev };
                                      delete next[t.id];
                                      return next;
                                    });
                                  }
                                }}
                                className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 rounded-xl text-xs font-rajdhani font-black cursor-pointer"
                              >
                                {processingTxnIds[t.id] ? '⏳ PROCESSING...' : `⚡ APPROVE (+৳${t.amount} Diamond)`}
                              </button>
                              <button
                                type="button"
                                disabled={!!processingTxnIds[t.id]}
                                onClick={async () => {
                                  if (processingTxnIds[t.id]) return;
                                  setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                  try {
                                    await onRejectTransaction(t.id);
                                  } finally {
                                    setProcessingTxnIds((prev) => {
                                      const next = { ...prev };
                                      delete next[t.id];
                                      return next;
                                    });
                                  }
                                }}
                                className="px-3.5 py-2 bg-rose-600/90 hover:bg-rose-500 disabled:opacity-60 text-white rounded-xl text-xs font-rajdhani font-bold cursor-pointer"
                              >
                                ❌ REJECT
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              )}

              {(diamondTxnFilter === 'all' || diamondTxnFilter === 'completed') && (
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <h4 className="font-orbitron font-bold text-xs text-slate-400">
                    COMPLETED DIAMOND WALLET HISTORY ({diamondRealTxns.filter((t) => t.status !== 'pending').length})
                  </h4>
                  {diamondRealTxns.filter((t) => t.status !== 'pending').length === 0 ? (
                    <p className="text-center py-4 text-slate-500 text-xs font-rajdhani">No completed Diamond deposit records yet.</p>
                  ) : (
                    sortTransactionsDesc(diamondRealTxns.filter((t) => t.status !== 'pending')).map((t) => (
                      <div
                        key={t.id}
                        className="bg-slate-950/60 border border-slate-800 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] font-black uppercase px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                              DIAMOND {t.type} • {t.method || 'Admin'}
                            </span>
                            <span className="text-white font-orbitron font-bold text-sm">৳{t.amount}</span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                              t.status === 'approved' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'
                            }`}>
                              {t.status === 'approved' ? '✅ APPROVED' : '❌ REJECTED'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 font-rajdhani">
                            TrxID: <strong className="text-cyan-300 font-mono">{t.trxId || 'N/A'}</strong> • User: <strong className="text-slate-200">{(t as any).userName || t.userId || 'User'}</strong> • {t.date}
                          </div>
                        </div>
                        {t.type === 'deposit' && t.status === 'approved' && (
                          <button
                            type="button"
                            disabled={!!processingTxnIds[t.id]}
                            onClick={async () => {
                              if (processingTxnIds[t.id]) return;
                              setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                              try {
                                await onRejectTransaction(t.id);
                              } finally {
                                setProcessingTxnIds((prev) => {
                                  const next = { ...prev };
                                  delete next[t.id];
                                  return next;
                                });
                              }
                            }}
                            className="px-2.5 py-1.5 bg-rose-950/80 hover:bg-rose-900 border border-rose-500/50 text-rose-300 rounded-xl text-[11px] font-bold cursor-pointer"
                          >
                            FRAUD REVOKE
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB: DASHBOARD (ADMIN OVERVIEW WITH 12 STAT CARDS & VOUCHER STOCK STATUS) */}
          {activeTab === 'dashboard' && (
            <div className="space-y-5 font-bengali">
              {/* Header Banner */}
              <div className="bg-gradient-to-r from-emerald-950/80 via-slate-900 to-slate-950 border-2 border-emerald-500/50 rounded-2xl p-4 shadow-xl flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-emerald-400" />
                    <span>DASHBOARD OVERVIEW</span>
                  </h2>
                  <p className="text-xs text-slate-300">
                    Real-time metric summaries, daily profit, user growth, and stock inventory.
                  </p>
                </div>
                <span className="text-xs bg-emerald-500/20 text-emerald-300 px-3 py-1 rounded-full font-mono font-bold border border-emerald-500/30">
                  Live System
                </span>
              </div>

              {/* 12 Metric Overview Cards with Green Borders (Live Computed) */}
              {(() => {
                const now = new Date();
                const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
                const startOfYesterday = startOfToday - 86400000;
                const startOfLast7Days = startOfToday - 6 * 86400000;
                const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
                const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();

                const getTxnTime = (t: Transaction): number => {
                  if (typeof t.createdAt === 'number' && t.createdAt > 0) return t.createdAt;
                  if (t.date) {
                    const parsed = new Date(t.date).getTime();
                    if (!Number.isNaN(parsed)) return parsed;
                  }
                  return 0;
                };

                const getTopupProfit = (t: Transaction): number => {
                  const sell = Number(t.amount || 0);
                  if (sell <= 0) return 0;
                  const costStr = String(t.voucherCostInfo || '');
                  const costMatch = costStr.match(/(?:buy|cost|rate|কেনা|খরচ)[:\s৳]*(\d+(?:\.\d+)?)/i);
                  if (costMatch) {
                    return Math.max(0, sell - Number(costMatch[1]));
                  }
                  const pkgName = String(t.packageName || '').toLowerCase();
                  const matchedVar = variationsList.find(
                    (v) =>
                      (t.packageId && v.id === t.packageId) ||
                      (pkgName && (pkgName.includes(v.title.toLowerCase()) || v.title.toLowerCase().includes(pkgName)))
                  );
                  if (matchedVar && Number(matchedVar.buyRate) > 0) {
                    return Math.max(0, sell - Number(matchedVar.buyRate));
                  }
                  return 0;
                };

                const usersToday = usersList.filter((u) => {
                  const cTime = u.createdAt || u.lastLogin || 0;
                  return cTime >= startOfToday;
                }).length;

                const realOrders = transactions.filter((t) => t.type === 'topup_purchase');
                const completedTopupOrders = realOrders.filter(
                  (t) => t.status === 'approved' || (t.status as string) === 'completed'
                );
                const ordersToday = realOrders.filter((t) => getTxnTime(t) >= startOfToday).length;

                const combinedDiamondWallet = usersList.reduce((a, b) => a + (b.diamondBalance ?? 0), 0);

                const sumProfit = (fromTs: number, toTs?: number) =>
                  completedTopupOrders
                    .filter((t) => {
                      const ts = getTxnTime(t);
                      return ts >= fromTs && (toTs === undefined || ts < toTs);
                    })
                    .reduce((acc, t) => acc + getTopupProfit(t), 0);

                const todayProfit = sumProfit(startOfToday);
                const yesterdayProfit = sumProfit(startOfYesterday, startOfToday);
                const last7DaysProfit = sumProfit(startOfLast7Days);
                const thisMonthProfit = sumProfit(startOfThisMonth);
                const lastMonthProfit = sumProfit(startOfLastMonth, startOfThisMonth);
                const totalProfit = completedTopupOrders.reduce((acc, t) => acc + getTopupProfit(t), 0);

                const overviewCards = [
                  { title: 'Today Users', value: String(usersToday), sub: `${usersToday} Active Today` },
                  { title: 'Total Users', value: String(usersList.length), sub: `${usersList.length} Registered User${usersList.length !== 1 ? 's' : ''}` },
                  { title: 'Today Orders', value: String(ordersToday), sub: `${ordersToday} Order${ordersToday !== 1 ? 's' : ''} Today` },
                  { title: 'Pending Orders', value: String(realOrders.filter((t) => t.status === 'pending').length), sub: 'Top-up Queue' },
                  { title: 'Total Orders', value: String(realOrders.length), sub: `${completedTopupOrders.length} Completed` },
                  { title: 'Diamond Wallet', value: `BDT ${combinedDiamondWallet.toFixed(2)}`, sub: 'Combined Diamond Balance' },
                  { title: 'Today Profit', value: `BDT ${todayProfit.toFixed(2)}`, sub: `${completedTopupOrders.filter((t) => getTxnTime(t) >= startOfToday).length} Delivered` },
                  { title: 'Yesterday Profit', value: `BDT ${yesterdayProfit.toFixed(2)}`, sub: 'Previous Day' },
                  { title: 'Last 7 Days', value: `BDT ${last7DaysProfit.toFixed(2)}`, sub: '7-Day Net Profit' },
                  { title: 'This Month', value: `BDT ${thisMonthProfit.toFixed(2)}`, sub: 'Current Month' },
                  { title: 'Last Month', value: `BDT ${lastMonthProfit.toFixed(2)}`, sub: 'Previous Month' },
                  { title: 'Total Profit', value: `BDT ${totalProfit.toFixed(2)}`, sub: 'All-Time Topup Profit' },
                ];

                return (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                    {overviewCards.map((card, idx) => (
                      <div
                        key={idx}
                        className="bg-slate-950/80 border border-emerald-500/40 hover:border-emerald-400 rounded-xl p-3.5 space-y-1.5 shadow-md transition"
                      >
                        <p className="text-xs text-slate-400 font-rajdhani font-bold">{card.title}</p>
                        <p className="text-lg font-bold text-white font-mono">{card.value}</p>
                        {card.sub ? (
                          <p className="text-[10px] text-emerald-400 font-mono font-semibold">{card.sub}</p>
                        ) : (
                          <p className="text-[10px] text-slate-500 font-mono">-</p>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* Vouchers Stock Status Table with color indicators */}
              {(() => {
                const stockConfig = [
                  { id: '300', name: '25 Diamond', amount: 'BDT 25.00', defaultSell: 25.0, buyPrice: 22.0, match: '25' },
                  { id: '256', name: '50 Diamond', amount: 'BDT 42.00', defaultSell: 42.0, buyPrice: 38.0, match: '50' },
                  { id: '309', name: '115 Diamond', amount: 'BDT 82.00', defaultSell: 82.0, buyPrice: 75.0, match: '115' },
                  { id: '258', name: '240 Diamond', amount: 'BDT 165.00', defaultSell: 165.0, buyPrice: 155.0, match: '240' },
                  { id: '261', name: '610 Diamond', amount: 'BDT 410.00', defaultSell: 410.0, buyPrice: 385.0, match: '610' },
                  { id: '264', name: '1240 Diamond', amount: 'BDT 810.00', defaultSell: 810.0, buyPrice: 762.0, match: '1240' },
                  { id: '310', name: '2530 Diamond', amount: 'BDT 1,590.00', defaultSell: 1590.0, buyPrice: 1500.0, match: '2530' },
                  { id: '269', name: 'Weekly', amount: 'BDT 165.00', defaultSell: 165.0, buyPrice: 155.0, match: 'weekly' },
                  { id: '270', name: 'Monthly', amount: 'BDT 790.00', defaultSell: 790.0, buyPrice: 750.0, match: 'monthly' },
                ];

                let totalSellingVal = 0;
                let totalProductVal = 0;

                const evaluated = stockConfig.map((item) => {
                  const stock = voucherVault.filter(
                    (v) => !v.isUsed && v.packageCategory.toLowerCase().includes(item.match.toLowerCase())
                  ).length;
                  const matchedVar = variationsList.find(
                    (v) => v.title.toLowerCase().includes(item.match.toLowerCase()) || v.id === item.id
                  );
                  const effectiveBuy = matchedVar && Number(matchedVar.buyRate) > 0 ? Number(matchedVar.buyRate) : item.buyPrice;
                  const effectiveSell = matchedVar && Number(matchedVar.price) > 0 ? Number(matchedVar.price) : item.defaultSell;
                  const balance = stock * effectiveBuy;
                  totalProductVal += balance;
                  totalSellingVal += stock * effectiveSell;

                  let barColor = 'bg-blue-500';
                  if (stock === 0) barColor = 'bg-red-500';
                  else if (stock <= 5) barColor = 'bg-yellow-400';

                  return {
                    ...item,
                    buyPrice: effectiveBuy,
                    amount: `BDT ${effectiveSell.toFixed(2)}`,
                    stock,
                    balance: `BDT ${balance.toFixed(2)}`,
                    barColor,
                  };
                });

                const expectedProfit = Math.max(0, totalSellingVal - totalProductVal);

                return (
                  <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-4 shadow-xl">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                      <div className="flex items-center gap-2">
                        <Layers className="w-5 h-5 text-emerald-400" />
                        <h3 className="text-white font-bold text-sm font-rajdhani">Vouchers Stock Status</h3>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block"></span> Stock (0)
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 inline-block"></span> Stock (1-5)
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block"></span> Stock (&gt;5)
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="bg-slate-900 border border-slate-800 p-3 rounded-xl">
                        <p className="text-xs text-slate-400">Total Product Value</p>
                        <p className="text-base font-bold font-mono text-emerald-400">BDT {totalProductVal.toFixed(2)}</p>
                      </div>
                      <div className="bg-slate-900 border border-slate-800 p-3 rounded-xl">
                        <p className="text-xs text-slate-400">Total Selling Value</p>
                        <p className="text-base font-bold font-mono text-blue-400">BDT {totalSellingVal.toFixed(2)}</p>
                      </div>
                      <div className="bg-slate-900 border border-slate-800 p-3 rounded-xl">
                        <p className="text-xs text-slate-400">Expected Profit</p>
                        <p className="text-base font-bold font-mono text-amber-400">BDT {expectedProfit.toFixed(2)}</p>
                      </div>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-slate-800">
                      <table className="w-full text-left text-xs font-mono text-slate-300">
                        <thead className="bg-slate-900/90 text-slate-400 border-b border-slate-800 uppercase font-rajdhani text-[11px]">
                          <tr>
                            <th className="p-2.5 w-12 text-center">ID</th>
                            <th className="p-2.5">Name</th>
                            <th className="p-2.5 text-center">Stock</th>
                            <th className="p-2.5">Amount</th>
                            <th className="p-2.5">Buy Price</th>
                            <th className="p-2.5">Stock Balance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60 bg-slate-950">
                          {evaluated.map((row) => (
                            <tr key={row.id} className="hover:bg-slate-900/50 transition">
                              <td className="p-2.5 text-center relative font-bold text-white">
                                <span className={`absolute left-0 top-0 bottom-0 w-1.5 ${row.barColor}`} />
                                {row.id}
                              </td>
                              <td className="p-2.5 font-bold text-white">{row.name}</td>
                              <td className="p-2.5 text-center">
                                <span
                                  className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                                    row.stock === 0
                                      ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                                      : row.stock <= 5
                                      ? 'bg-yellow-400/20 text-yellow-300 border border-yellow-400/30'
                                      : 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                                  }`}
                                >
                                  {row.stock}
                                </span>
                              </td>
                              <td className="p-2.5">{row.amount}</td>
                              <td className="p-2.5">BDT {row.buyPrice.toFixed(2)}</td>
                              <td className="p-2.5 font-bold text-emerald-400">{row.balance}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* TAB: STATEMENTS (FINANCIAL & VISITOR STATEMENTS) */}
          {activeTab === 'statements' && (
            <div className="space-y-4 font-bengali">
              <div className="bg-gradient-to-r from-blue-950/80 via-slate-900 to-slate-950 border-2 border-blue-500/50 rounded-2xl p-4 shadow-xl flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-blue-400" />
                    <span>FINANCIAL STATEMENTS</span>
                  </h2>
                  <p className="text-xs text-slate-300">
                    Comprehensive overview of Diamond balances, daily orders, users, vouchers, billing, and profit.
                  </p>
                </div>
                <span className="text-xs bg-blue-500/20 text-blue-300 px-3 py-1 rounded-full font-mono font-bold border border-blue-500/30">
                  Full Audit
                </span>
              </div>

              {(() => {
                const now = new Date();
                const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
                const startOfYesterday = startOfToday - 86400000;
                const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
                const startOfThisYear = new Date(now.getFullYear(), 0, 1).getTime();

                const getTxnTime = (t: Transaction): number => {
                  if (typeof t.createdAt === 'number' && t.createdAt > 0) return t.createdAt;
                  if (t.date) {
                    const parsed = new Date(t.date).getTime();
                    if (!Number.isNaN(parsed)) return parsed;
                  }
                  return 0;
                };

                const getTopupProfit = (t: Transaction): number => {
                  const sell = Number(t.amount || 0);
                  if (sell <= 0) return 0;
                  const costStr = String(t.voucherCostInfo || '');
                  const costMatch = costStr.match(/(?:buy|cost|rate|কেনা|খরচ)[:\s৳]*(\d+(?:\.\d+)?)/i);
                  if (costMatch) {
                    return Math.max(0, sell - Number(costMatch[1]));
                  }
                  const pkgName = String(t.packageName || '').toLowerCase();
                  const matchedVar = variationsList.find(
                    (v) =>
                      (t.packageId && v.id === t.packageId) ||
                      (pkgName && (pkgName.includes(v.title.toLowerCase()) || v.title.toLowerCase().includes(pkgName)))
                  );
                  if (matchedVar && Number(matchedVar.buyRate) > 0) {
                    return Math.max(0, sell - Number(matchedVar.buyRate));
                  }
                  return 0;
                };

                const availableDiamondBal = usersList.reduce((acc, u) => acc + (u.diamondBalance ?? 0), 0);
                const approvedDiamondDeposits = transactions.filter(
                  (t) => t.type === 'deposit' && t.status === 'approved' && t.walletModule === 'diamond'
                );
                const totalDiamondDeposited = approvedDiamondDeposits.reduce((acc, t) => acc + (t.amount || 0), 0);
                const todayDiamondDeposited = approvedDiamondDeposits
                  .filter((t) => getTxnTime(t) >= startOfToday)
                  .reduce((acc, t) => acc + (t.amount || 0), 0);

                const realOrders = transactions.filter((t) => t.type === 'topup_purchase');
                const todayOrders = realOrders.filter((t) => getTxnTime(t) >= startOfToday);
                const completedOrders = todayOrders.filter((t) => t.status === 'approved' || (t.status as string) === 'completed').length;
                const cancelledOrders = todayOrders.filter((t) => t.status === 'rejected' || (t.status as string) === 'cancelled').length;
                const pendingOrders = todayOrders.filter((t) => t.status === 'pending').length;

                const completedTopupOrders = realOrders.filter(
                  (t) => t.status === 'approved' || (t.status as string) === 'completed'
                );
                const sumBilling = (fromTs: number, toTs?: number) =>
                  completedTopupOrders
                    .filter((t) => {
                      const ts = getTxnTime(t);
                      return ts >= fromTs && (toTs === undefined || ts < toTs);
                    })
                    .reduce((acc, t) => acc + Number(t.amount || 0), 0);
                const sumProfit = (fromTs: number, toTs?: number) =>
                  completedTopupOrders
                    .filter((t) => {
                      const ts = getTxnTime(t);
                      return ts >= fromTs && (toTs === undefined || ts < toTs);
                    })
                    .reduce((acc, t) => acc + getTopupProfit(t), 0);

                const usersToday = usersList.filter((u) => {
                  const cTime = u.createdAt || u.lastLogin || 0;
                  return cTime >= startOfToday;
                }).length;

                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {/* Balance Info */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-2">
                      <h4 className="text-xs font-bold text-blue-400 uppercase tracking-wider font-rajdhani">Diamond Balance Info</h4>
                      <div className="space-y-1.5 text-xs font-mono">
                        <div className="flex justify-between border-b border-slate-800 pb-1">
                          <span className="text-slate-400">Available Diamond Balance:</span>
                          <span className="text-emerald-400 font-bold">BDT {availableDiamondBal.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between border-b border-slate-800 pb-1">
                          <span className="text-slate-400">Total Diamond Deposited:</span>
                          <span className="text-white font-bold">BDT {totalDiamondDeposited.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Today's Diamond Deposited:</span>
                          <span className="text-amber-300 font-bold">BDT {todayDiamondDeposited.toFixed(2)}</span>
                        </div>
                      </div>
                    </div>

                    {/* Today's Orders */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-2">
                      <h4 className="text-xs font-bold text-cyan-400 uppercase tracking-wider font-rajdhani">Today's Orders</h4>
                      <div className="space-y-1.5 text-xs font-mono">
                        <div className="flex justify-between border-b border-slate-800 pb-1">
                          <span className="text-slate-400">Total Orders:</span>
                          <span className="text-white font-bold">{todayOrders.length}</span>
                        </div>
                        <div className="flex justify-between border-b border-slate-800 pb-1">
                          <span className="text-slate-400">Completed Orders:</span>
                          <span className="text-emerald-400 font-bold">{completedOrders}</span>
                        </div>
                        <div className="flex justify-between border-b border-slate-800 pb-1">
                          <span className="text-slate-400">Cancelled Orders:</span>
                          <span className="text-rose-400 font-bold">{cancelledOrders}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Pending / Processing:</span>
                          <span className="text-amber-300 font-bold">{pendingOrders}</span>
                        </div>
                      </div>
                    </div>

                    {/* User's Info */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-2">
                      <h4 className="text-xs font-bold text-amber-400 uppercase tracking-wider font-rajdhani">User's Info</h4>
                      <div className="space-y-1.5 text-xs font-mono">
                        <div className="flex justify-between border-b border-slate-800 pb-1">
                          <span className="text-slate-400">Total Users:</span>
                          <span className="text-white font-bold">{usersList.length}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">New Users (Today):</span>
                          <span className="text-emerald-400 font-bold">{usersToday}</span>
                        </div>
                      </div>
                    </div>

                    {/* Visitor's Info (Honest uncollected state — never fabricated) */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-2">
                      <h4 className="text-xs font-bold text-purple-400 uppercase tracking-wider font-rajdhani">Visitor's Info</h4>
                      <div className="space-y-1.5 text-xs font-mono">
                        <div className="flex justify-between border-b border-slate-800 pb-1">
                          <span className="text-slate-400">Today's Visitors:</span>
                          <span className="text-slate-500">Not collected</span>
                        </div>
                        <div className="flex justify-between border-b border-slate-800 pb-1">
                          <span className="text-slate-400">Yesterday's Visitors:</span>
                          <span className="text-slate-500">Not collected</span>
                        </div>
                        <div className="flex justify-between border-b border-slate-800 pb-1">
                          <span className="text-slate-400">This Week's Visitors:</span>
                          <span className="text-slate-500">Not collected</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Total Visitors:</span>
                          <span className="text-slate-500">Not collected</span>
                        </div>
                      </div>
                      <p className="text-[10px] text-slate-500 font-sans pt-1">
                        Server visitor analytics are not enabled.
                      </p>
                    </div>

                    {/* Billing Info */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-2">
                      <h4 className="text-xs font-bold text-emerald-400 uppercase tracking-wider font-rajdhani">Billing Info</h4>
                      <div className="space-y-1 text-xs font-mono">
                        <div className="flex justify-between"><span className="text-slate-400">Today:</span><span>BDT {sumBilling(startOfToday).toFixed(2)}</span></div>
                        <div className="flex justify-between"><span className="text-slate-400">Yesterday:</span><span>BDT {sumBilling(startOfYesterday, startOfToday).toFixed(2)}</span></div>
                        <div className="flex justify-between"><span className="text-slate-400">This Month:</span><span>BDT {sumBilling(startOfThisMonth).toFixed(2)}</span></div>
                        <div className="flex justify-between font-bold"><span className="text-slate-400">This Year:</span><span className="text-emerald-400">BDT {sumBilling(startOfThisYear).toFixed(2)}</span></div>
                      </div>
                    </div>

                    {/* Profit Info */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-2">
                      <h4 className="text-xs font-bold text-yellow-400 uppercase tracking-wider font-rajdhani">Profit Info</h4>
                      <div className="space-y-1 text-xs font-mono">
                        <div className="flex justify-between"><span className="text-slate-400">Today:</span><span>BDT {sumProfit(startOfToday).toFixed(2)}</span></div>
                        <div className="flex justify-between"><span className="text-slate-400">Yesterday:</span><span>BDT {sumProfit(startOfYesterday, startOfToday).toFixed(2)}</span></div>
                        <div className="flex justify-between"><span className="text-slate-400">This Month:</span><span>BDT {sumProfit(startOfThisMonth).toFixed(2)}</span></div>
                        <div className="flex justify-between font-bold"><span className="text-slate-400">This Year:</span><span className="text-amber-400">BDT {sumProfit(startOfThisYear).toFixed(2)}</span></div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* TAB: DIAMOND DELIVERY & TOP-UP ORDERS */}
          {activeTab === 'topup_orders' && (
            <div className="space-y-4 font-bengali">
              {/* Top Highlight Banner: How Diamond Top-up Works */}
              <div className="bg-gradient-to-r from-cyan-950/80 via-blue-950/70 to-slate-950 border-2 border-cyan-500/50 rounded-2xl p-4 space-y-2.5 shadow-xl shadow-cyan-950/40">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-cyan-300 font-orbitron font-bold text-sm">
                    <Gem className="w-5 h-5 text-cyan-400 animate-pulse" />
                    <span>DIAMOND DELIVERY & UID TOP-UP CENTER</span>
                  </div>
                  <span className="text-[10px] bg-cyan-500/20 text-cyan-300 px-2.5 py-0.5 rounded-full font-mono font-bold border border-cyan-400/30">
                    Live Hub
                  </span>
                </div>
                <p className="text-slate-200 text-xs leading-relaxed">
                  ইউজাররা যখন অ্যাপ থেকে ডায়মন্ড অর্ডার করে, তখন তাদের <strong className="text-amber-300 font-mono">Player UID</strong> এবং প্যাকেজ নিচে লাইভ দেখতে পাবেন। 
                  ইউজারের UID কপি করে সরাসরি <strong>UniPin BD</strong> বা <strong>Garena Topup</strong> সাইটে পেস্ট করে মাত্র <strong>২ সেকেন্ডে</strong> ডায়মন্ড পাঠিয়ে দিন!
                </p>

                {/* 1-Click Official Top-up Portals */}
                <div className="pt-2 border-t border-cyan-500/30">
                  <span className="text-[11px] font-bold text-cyan-300 uppercase tracking-wider block mb-1.5 font-rajdhani">
                    🚀 Direct 1-Click Official Top-Up Portals (অফিশিয়াল ডায়মন্ড টপ-আপ পোর্টাল):
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <a
                      href="https://www.unipin.com/bd/garena/free-fire"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2.5 bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 text-white rounded-xl font-bold flex items-center justify-center gap-1.5 shadow-md transition active:scale-95 text-center"
                    >
                      <span>UniPin BD</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>

                    <a
                      href="https://shop.garena.my"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2.5 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white rounded-xl font-bold flex items-center justify-center gap-1.5 shadow-md transition active:scale-95 text-center"
                    >
                      <span>Garena Shop</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>

                    <a
                      href="https://www.codashop.com/en-bd/free-fire"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2.5 bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white rounded-xl font-bold flex items-center justify-center gap-1.5 shadow-md transition active:scale-95 text-center"
                    >
                      <span>CodaShop BD</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>

                    <a
                      href="https://www.seagm.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2.5 bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-600 hover:to-indigo-600 text-white rounded-xl font-bold flex items-center justify-center gap-1.5 shadow-md transition active:scale-95 text-center"
                    >
                      <span>SEAGM Portal</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              </div>

              {/* Step-by-Step Business & Delivery Guide for Admin */}
              <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-amber-400 font-bold font-orbitron text-xs uppercase">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>কিভাবে ইউজারের অ্যাকাউন্টে ডায়মন্ড পাঠাবেন ও লাভ করবেন? (পূর্ণাঙ্গ গাইড)</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="bg-slate-900/90 border border-slate-800 p-3 rounded-xl space-y-1.5">
                    <div className="w-6 h-6 rounded-full bg-cyan-500/20 text-cyan-400 flex items-center justify-center font-bold font-mono text-xs">
                      ১
                    </div>
                    <h6 className="font-bold text-slate-100 font-rajdhani text-sm">পাইকারি ভাউচার কিনুন</h6>
                    <p className="text-slate-400 text-[11px] leading-relaxed">
                      UniPin BD বা রিসেলার থেকে পাইকারি মূল্যে UniPin Voucher কোড কিনে রাখুন (যেমন: ১টি ১১৫ ডায়মন্ড ভাউচার ৳৭২-৳৭৪ টাকা)।
                    </p>
                  </div>

                  <div className="bg-slate-900/90 border border-slate-800 p-3 rounded-xl space-y-1.5">
                    <div className="w-6 h-6 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold font-mono text-xs">
                      ২
                    </div>
                    <h6 className="font-bold text-slate-100 font-rajdhani text-sm">ইউজারের UID কপি করুন</h6>
                    <p className="text-slate-400 text-[11px] leading-relaxed">
                      ইউজার অ্যাপে ৳৮০-৳৮৫ টাকা দিয়ে অর্ডার করলে নিচে তার UID দেখা যাবে। <span className="text-cyan-300 font-bold">"Copy UID"</span> বাটনে চাপ দিন।
                    </p>
                  </div>

                  <div className="bg-slate-900/90 border border-slate-800 p-3 rounded-xl space-y-1.5">
                    <div className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold font-mono text-xs">
                      ৩
                    </div>
                    <h6 className="font-bold text-slate-100 font-rajdhani text-sm">১ সেকেন্ডে ডায়মন্ড রিডিম</h6>
                    <p className="text-slate-400 text-[11px] leading-relaxed">
                      UniPin BD তে গিয়ে ইউজারের UID পেস্ট করে আপনার পাইকারি কোড বসিয়ে দিন। ইউজারের গেমে ডায়মন্ড যোগ হয়ে যাবে এবং আপনার লাভ থাকবে ৳৬-৳১০ টাকা!
                    </p>
                  </div>
                </div>
              </div>

              {/* Live Topup Orders List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-orbitron font-bold text-sm text-cyan-300 flex items-center gap-2">
                    <Gem className="w-4 h-4" />
                    USER TOP-UP ORDERS ({transactions.filter((t) => t.type === 'topup_purchase').length})
                  </h4>
                  <span className="text-xs text-slate-400 font-rajdhani">
                    Latest Diamond Purchases
                  </span>
                </div>

                {transactions.filter((t) => t.type === 'topup_purchase').length === 0 ? (
                  <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-6 text-center space-y-2">
                    <div className="w-12 h-12 rounded-full bg-cyan-500/10 text-cyan-400 flex items-center justify-center mx-auto">
                      <Gem className="w-6 h-6" />
                    </div>
                    <h5 className="font-orbitron font-bold text-sm text-slate-200">NO TOP-UP ORDERS YET</h5>
                    <p className="text-xs text-slate-400 max-w-sm mx-auto">
                      প্লেয়াররা শপ থেকে ডায়মন্ড অর্ডার করলেই তাদের Free Fire UID ও প্যাকেজের বিস্তারিত সরাসরি এখানে চলে আসবে।
                    </p>
                  </div>
                ) : (
                  sortTransactionsDesc(transactions.filter((t) => t.type === 'topup_purchase')).map((t) => {
                      const orderFulfillment = resolveAdminOrderFulfillment(t);
                      const extractedUid =
                        orderFulfillment === 'VOUCHER_CODE'
                          ? ''
                          : (
                              t.targetUid ||
                              (t.description.match(/UID:\s*([0-9a-zA-Z]+)/i)
                                ? t.description.match(/UID:\s*([0-9a-zA-Z]+)/i)![1]
                                : t.description.match(/for\s+([0-9a-zA-Z]+)/i)
                                ? t.description.match(/for\s+([0-9a-zA-Z]+)/i)![1]
                                : 'N/A')
                            );
                      const packageName = t.packageName || t.description.replace('Diamond Top-up:', '').trim();
                      const isCopied = Boolean(extractedUid) && copiedUid === extractedUid;

                      return (
                        <div
                          key={t.id}
                          className="bg-slate-950/80 border-2 border-cyan-500/40 hover:border-cyan-400 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg transition"
                        >
                          <div className="space-y-1.5 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="bg-cyan-500/20 text-cyan-300 font-mono text-xs font-black uppercase px-2.5 py-0.5 rounded-md border border-cyan-400/30">
                                {t.orderId || t.id}
                              </span>
                              <span className="text-white font-bold text-sm font-rajdhani">
                                {packageName}
                              </span>
                              <span className="text-amber-400 font-orbitron font-black text-sm">
                                ৳{t.amount} BDT
                              </span>
                              {/* Authoritative Fulfillment Mode Badge */}
                              <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded border ${
                                orderFulfillment === 'VOUCHER_CODE'
                                  ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                                  : orderFulfillment === 'INGAME_ACCOUNT'
                                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                  : 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                              }`}>
                                {orderFulfillment === 'VOUCHER_CODE'
                                  ? 'VOUCHER CODE'
                                  : orderFulfillment === 'INGAME_ACCOUNT'
                                  ? 'IN-GAME'
                                  : 'DIRECT UID'}
                              </span>
                              {/* Payment Method Badge */}
                              <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded border ${
                                t.paymentMethod === 'bkash' ? 'bg-pink-500/20 text-pink-300 border-pink-500/30' :
                                t.paymentMethod === 'nagad' ? 'bg-orange-500/20 text-orange-300 border-orange-500/30' :
                                t.paymentMethod === 'rocket' ? 'bg-purple-500/20 text-purple-300 border-purple-500/30' :
                                t.paymentMethod === 'upay' ? 'bg-amber-500/20 text-amber-300 border-amber-500/30' :
                                'bg-slate-800 text-slate-300 border-slate-700'
                              }`}>
                                {t.paymentMethod ? `${t.paymentMethod.toUpperCase()} SEND MONEY` : 'WALLET PAY'}
                              </span>
                              {/* Order Status Badge */}
                              {(() => {
                                const normSt = String(t.status || 'pending').trim().toLowerCase();
                                const isDone = normSt === 'approved' || normSt === 'completed';
                                const isRej = normSt === 'rejected' || normSt === 'cancelled';
                                return (
                                  <span className={`text-[10px] font-black px-2 py-0.5 rounded ${
                                    isDone
                                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                      : isRej
                                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                      : 'bg-amber-500/20 text-yellow-300 border border-amber-500/30 animate-pulse'
                                  }`}>
                                    {isDone ? 'PAID / DELIVERED' : isRej ? 'REJECTED' : '⏳ PENDING VERIFICATION'}
                                  </span>
                                );
                              })()}
                            </div>

                            {/* Sender Phone and TrxID if available */}
                            {(t.senderNumber || t.trxId) && (
                              <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                                {t.senderNumber && (
                                  <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 px-2 py-0.5 rounded-lg">
                                    <span className="text-slate-400">Sender:</span>
                                    <span className="font-mono text-cyan-300 font-bold">{t.senderNumber}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigator.clipboard.writeText(t.senderNumber!);
                                        onToast(`📋 Sender Number (${t.senderNumber}) কপি করা হয়েছে!`);
                                      }}
                                      className="p-1 hover:bg-slate-800 text-slate-300 rounded cursor-pointer"
                                      title="Copy Sender Number"
                                    >
                                      <Copy className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                                {t.trxId && (
                                  <div className="flex items-center gap-1.5 bg-amber-950/40 border border-amber-500/40 px-2 py-0.5 rounded-lg">
                                    <span className="text-amber-400 font-bold">TrxID:</span>
                                    <span className="font-mono text-yellow-300 font-black">{t.trxId}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigator.clipboard.writeText(t.trxId!);
                                        onToast(`📋 TrxID (${t.trxId}) কপি করা হয়েছে!`);
                                      }}
                                      className="p-1 hover:bg-amber-900/60 text-yellow-200 rounded cursor-pointer"
                                      title="Copy TrxID"
                                    >
                                      <Copy className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Prominent Target UID (for UID/InGame) or Voucher Delivery indicator */}
                            {orderFulfillment === 'VOUCHER_CODE' ? (
                              <div className="flex items-center gap-2 pt-1">
                                <span className="text-xs text-slate-400">Delivery Target:</span>
                                <span className="text-xs font-mono font-bold text-purple-300 bg-purple-950/40 border border-purple-500/40 px-2.5 py-1 rounded-xl">
                                  UniPin Voucher Code (My Orders)
                                </span>
                              </div>
                            ) : (
                              <div className="flex items-center gap-2 pt-1">
                                <span className="text-xs text-slate-400">
                                  {orderFulfillment === 'INGAME_ACCOUNT' ? 'Account ID:' : 'Player UID:'}
                                </span>
                                <div className="flex items-center gap-1.5 bg-slate-900 border border-cyan-500/40 px-2.5 py-1 rounded-xl">
                                  <strong className="font-mono text-sm text-cyan-300 tracking-wider">
                                    {extractedUid}
                                  </strong>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyUid(extractedUid)}
                                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold font-rajdhani flex items-center gap-1 transition cursor-pointer ${
                                      isCopied
                                        ? 'bg-emerald-500 text-slate-950 font-black'
                                        : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                                    }`}
                                  >
                                    {isCopied ? (
                                      <>
                                        <CheckCheck className="w-3 h-3" />
                                        <span>COPIED!</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        <span>COPY UID</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* Auto Delivered Voucher Code Badge ONLY for VOUCHER_CODE orders */}
                            {orderFulfillment === 'VOUCHER_CODE' && (() => {
                              const rawCode = t.deliveredCode || voucherVault.find((v) => v.usedForOrderId === (t.orderId || t.id))?.code;
                              if (!rawCode) return null;
                              const parsed = parseVoucherCode(rawCode);

                              return (
                                <div className="space-y-1.5 pt-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[11px] text-amber-400 font-bold">⚡ ভল্ট ডেলিভার্ড ভাউচার:</span>
                                    {parsed.serial && (
                                      <div className="flex items-center gap-1 bg-slate-900 border border-amber-500/40 px-2 py-0.5 rounded-lg">
                                        <span className="text-[10px] text-slate-400">Serial:</span>
                                        <span className="font-mono text-xs font-bold text-amber-300">{parsed.serial}</span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            navigator.clipboard.writeText(parsed.serial!);
                                            onToast(`📋 Serial (${parsed.serial}) কপি করা হয়েছে!`);
                                          }}
                                          className="p-1 bg-amber-500/30 hover:bg-amber-500 text-amber-200 hover:text-slate-950 rounded text-[10px]"
                                          title="Copy Serial"
                                        >
                                          <Copy className="w-3 h-3" />
                                        </button>
                                      </div>
                                    )}

                                    {parsed.pin && (
                                      <div className="flex items-center gap-1 bg-amber-950/50 border border-amber-500/50 px-2 py-0.5 rounded-lg">
                                        <span className="text-[10px] text-amber-300 font-bold">PIN:</span>
                                        <span className="font-mono text-xs font-black text-yellow-300">{parsed.pin}</span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            navigator.clipboard.writeText(parsed.pin!);
                                            onToast(`📋 PIN (${parsed.pin}) কপি করা হয়েছে!`);
                                          }}
                                          className="p-1 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded text-[10px] font-bold"
                                          title="Copy PIN"
                                        >
                                          <Copy className="w-3 h-3" />
                                        </button>
                                      </div>
                                    )}

                                    {t.voucherCostInfo && (
                                      <span className="text-[10px] bg-emerald-500/20 text-emerald-300 font-bold px-1.5 py-0.5 rounded">
                                        {t.voucherCostInfo}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })()}

                            <p className="text-[11px] text-slate-400">
                              Order Date: {t.date}
                            </p>
                          </div>

                          {/* Quick Actions */}
                          <div className="flex flex-wrap items-center gap-2">
                            {/* 2-Second Instant Auto-Deliver Button strictly for pending VOUCHER_CODE orders */}
                            {(() => {
                              const normSt = String(t.status || 'pending').trim().toLowerCase();
                              const isFulfilledOrTerminal =
                                normSt === 'approved' ||
                                normSt === 'completed' ||
                                normSt === 'rejected' ||
                                normSt === 'cancelled' ||
                                (typeof t.deliveredCode === 'string' && t.deliveredCode.trim().length > 0);
                              return orderFulfillment === 'VOUCHER_CODE' && !isFulfilledOrTerminal;
                            })() && (
                              <button
                                type="button"
                                disabled={isOrderDelivering(t) || !!processingTxnIds[t.id]}
                                onClick={() => handleInstantAutoDeliver(t)}
                                className={`px-3.5 py-2 rounded-xl text-xs font-rajdhani font-black flex items-center gap-1.5 shadow-lg transition active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                                  isOrderDelivering(t)
                                    ? 'bg-amber-500 text-slate-950 animate-pulse'
                                    : 'bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 hover:from-amber-400 hover:to-yellow-300 text-slate-950 shadow-amber-500/30'
                                }`}
                              >
                                {isOrderDelivering(t) ? (
                                  <>
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                    <span>2s AUTO-DELIVERING...</span>
                                  </>
                                ) : (
                                  <>
                                    <Zap className="w-3.5 h-3.5 text-slate-950 fill-current" />
                                    <span>⚡ ২ সেকেন্ডে অটো ডেলিভার</span>
                                  </>
                                )}
                              </button>
                            )}

                            {/* 1-Click Open Garena Topup Center with Auto-Copy for UID orders */}
                            {orderFulfillment === 'DIRECT_UID_TOPUP' && (
                              <button
                                type="button"
                                onClick={() => {
                                  handleCopyUid(extractedUid);
                                  window.open('https://shop.garena.my', '_blank');
                                  onToast(`🚀 UID (${extractedUid}) কপি করা হয়েছে! Garena Shop ওপেন হচ্ছে...`);
                                }}
                                className="px-3 py-2 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white rounded-xl text-xs font-rajdhani font-black flex items-center gap-1 shadow-md transition active:scale-95 cursor-pointer"
                              >
                                <span>🌐 Garena Shop (১-ক্লিক)</span>
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isOrderDelivering(t) || !!processingTxnIds[t.id]}
                              onClick={() => {
                                if (isOrderDelivering(t) || processingTxnIds[t.id]) return;
                                setEditingOrder(t);
                                const norm = String(t.status || 'pending').toLowerCase();
                                setEditOrderStatus(
                                  norm === 'approved' || norm === 'completed'
                                    ? 'Completed'
                                    : norm === 'rejected' || norm === 'cancelled'
                                    ? 'Cancelled'
                                    : 'Pending'
                                );
                                setEditOrderDeliveryMsg(t.deliveredCode || '');
                              }}
                              className="px-3 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 shadow-md transition active:scale-95 cursor-pointer"
                            >
                              <Edit className="w-3.5 h-3.5" />
                              <span>Edit / Details</span>
                            </button>

                            {String(t.status || 'pending').trim().toLowerCase() === 'pending' ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isOrderDelivering(t) || !!processingTxnIds[t.id]}
                                  onClick={async () => {
                                    if (isOrderDelivering(t) || processingTxnIds[t.id]) return;
                                    setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                    try {
                                      await onApproveTransaction(t.id);
                                    } finally {
                                      setProcessingTxnIds((prev) => {
                                        const next = { ...prev };
                                        delete next[t.id];
                                        return next;
                                      });
                                    }
                                  }}
                                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 shadow-md transition active:scale-95 cursor-pointer"
                                >
                                  <CheckCircle className="w-3.5 h-3.5" />
                                  <span>{processingTxnIds[t.id] ? 'Processing...' : 'Approve & Deliver'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isOrderDelivering(t) || !!processingTxnIds[t.id]}
                                  onClick={async () => {
                                    if (isOrderDelivering(t) || processingTxnIds[t.id]) return;
                                    setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                    try {
                                      await onRejectTransaction(t.id);
                                    } finally {
                                      setProcessingTxnIds((prev) => {
                                        const next = { ...prev };
                                        delete next[t.id];
                                        return next;
                                      });
                                    }
                                  }}
                                  className="px-3 py-2 bg-rose-600/80 hover:bg-rose-600 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 shadow-md transition active:scale-95 cursor-pointer"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  <span>{processingTxnIds[t.id] ? 'Processing...' : 'Reject'}</span>
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={isOrderDelivering(t) || !!processingTxnIds[t.id]}
                                onClick={async () => {
                                  if (isOrderDelivering(t) || processingTxnIds[t.id]) return;
                                  setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                  try {
                                    await onApproveTransaction(t.id);
                                  } finally {
                                    setProcessingTxnIds((prev) => {
                                      const next = { ...prev };
                                      delete next[t.id];
                                      return next;
                                    });
                                  }
                                }}
                                className="px-3 py-2 bg-emerald-700/60 hover:bg-emerald-600 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 shadow-md transition active:scale-95 cursor-pointer"
                              >
                                <CheckCircle className="w-3.5 h-3.5" />
                                <span>{processingTxnIds[t.id] ? 'Processing...' : t.status === 'approved' ? 'Delivered ✓' : 'Update Status'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                )}
              </div>
            </div>
          )}

          {/* TAB: VOUCHER ORDERS */}
          {activeTab === 'voucher_orders' && (() => {
            const voucherOrders = sortTransactionsDesc(transactions).filter((t) => {
              if (t.type !== 'topup_purchase') return false;
              const isVoucherOrder = resolveAdminOrderFulfillment(t) === 'VOUCHER_CODE';
              if (!isVoucherOrder) return false;
              const norm = String(t.status || 'pending').toLowerCase();
              if (voucherOrderStatusFilter === 'Completed') return norm === 'approved' || norm === 'completed';
              if (voucherOrderStatusFilter === 'Pending') return norm === 'pending';
              if (voucherOrderStatusFilter === 'Hold') return norm === 'hold';
              if (voucherOrderStatusFilter === 'Cancelled') return norm === 'rejected' || norm === 'cancelled';
              return true;
            });

            return (
              <div className="space-y-4 font-bengali">
                <div className="bg-gradient-to-r from-purple-950/80 via-indigo-950/70 to-slate-950 border-2 border-purple-500/50 rounded-2xl p-4 shadow-xl flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                      <Ticket className="w-5 h-5 text-purple-400" />
                      <span>VOUCHER ORDERS (UniPin & Gift Cards)</span>
                    </h2>
                    <p className="text-xs text-slate-300">
                      Track and manage gift card / UniPin / Membership voucher orders ({voucherOrders.length}).
                    </p>
                  </div>
                </div>

                {/* Status Filter Tabs */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-800">
                  {['All', 'Completed', 'Hold', 'Pending', 'Cancelled'].map((st) => (
                    <button
                      key={st}
                      onClick={() => setVoucherOrderStatusFilter(st as any)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                        voucherOrderStatusFilter === st
                          ? 'bg-purple-600 text-white shadow-md'
                          : 'bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                {voucherOrders.length === 0 ? (
                  <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-6 text-center text-xs text-slate-400 font-mono space-y-2">
                    <Ticket className="w-8 h-8 text-purple-400/50 mx-auto" />
                    <p>No voucher orders found matching status "{voucherOrderStatusFilter}".</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {voucherOrders.map((t) => {
                      const normStatus = String(t.status || 'pending').toLowerCase();
                      const isCompleted = normStatus === 'approved' || normStatus === 'completed';
                      const isCancelled = normStatus === 'rejected' || normStatus === 'cancelled';
                      return (
                        <div
                          key={t.id}
                          className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-2.5 shadow-md"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-xs font-bold text-white font-rajdhani">
                                {t.packageName || 'Voucher Order'} • <span className="text-amber-300 font-mono">৳{Number(t.amount || 0).toFixed(2)}</span>
                              </p>
                              <p className="text-[11px] text-slate-400 font-mono">
                                Order: {t.orderId || t.id} • UID/Target: {t.targetUid || 'N/A'} • User: {t.userName || t.userId || 'User'}
                              </p>
                            </div>
                            <span
                              className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                                isCompleted
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                  : isCancelled
                                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              }`}
                            >
                              {isCompleted ? 'Completed' : isCancelled ? 'Cancelled' : t.status || 'Pending'}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 font-mono">
                            <span>Payment: {t.method || 'Diamond Wallet'}</span>
                            <span>Date: {t.date}</span>
                          </div>

                          {t.deliveredCode && (
                            <div className="bg-slate-900 border border-emerald-500/30 rounded-xl p-2.5 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-[10px] text-emerald-400 font-bold uppercase">Delivered Voucher / PIN</p>
                                <p className="text-xs font-mono text-white break-all">{t.deliveredCode}</p>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(t.deliveredCode || '');
                                    onToast('📋 ভাউচার কোড কপি করা হয়েছে!');
                                  } catch {
                                    onToast('⚠️ কপি করতে ব্যর্থ');
                                  }
                                }}
                                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-lg text-[11px] font-bold cursor-pointer shrink-0"
                              >
                                Copy
                              </button>
                            </div>
                          )}

                          {!isCompleted && !isCancelled && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                disabled={isOrderDelivering(t) || !!processingTxnIds[t.id]}
                                onClick={async () => {
                                  if (isOrderDelivering(t) || processingTxnIds[t.id]) return;
                                  setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                  try {
                                    await onApproveTransaction(t.id);
                                  } finally {
                                    setProcessingTxnIds((prev) => {
                                      const next = { ...prev };
                                      delete next[t.id];
                                      return next;
                                    });
                                  }
                                }}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={isOrderDelivering(t) || !!processingTxnIds[t.id]}
                                onClick={async () => {
                                  if (isOrderDelivering(t) || processingTxnIds[t.id]) return;
                                  setProcessingTxnIds((prev) => ({ ...prev, [t.id]: true }));
                                  try {
                                    await onRejectTransaction(t.id);
                                  } finally {
                                    setProcessingTxnIds((prev) => {
                                      const next = { ...prev };
                                      delete next[t.id];
                                      return next;
                                    });
                                  }
                                }}
                                className="px-3 py-1.5 bg-rose-600/80 hover:bg-rose-600 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold cursor-pointer"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {/* TAB: USERS LIST & MANAGEMENT */}
          {activeTab === 'users' && (
            <div className="space-y-4 font-sans text-xs">
              {/* Header / Breadcrumb & New User Button */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h2 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                    <Users className="w-5 h-5 text-amber-400" />
                    <span>Users</span>
                  </h2>
                  <p className="text-xs text-slate-400 font-mono">Users &gt; List</p>
                </div>
                {adminRole === 'owner' && (
                  <button
                    type="button"
                    onClick={() => setShowNewUserModal(true)}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-lg transition active:scale-95 cursor-pointer"
                  >
                    <PlusCircle className="w-4 h-4" />
                    <span>New user</span>
                  </button>
                )}
              </div>

              {/* Filters & Search Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950 p-3 rounded-2xl border border-slate-800">
                {/* Role Tabs */}
                <div className="flex items-center gap-1.5">
                  {(['All', 'User', 'Admin'] as const).map((r) => (
                    <button
                      key={r}
                      onClick={() => setUserRoleFilter(r)}
                      className={`px-3.5 py-1.5 rounded-xl font-bold transition cursor-pointer ${
                        userRoleFilter === r
                          ? 'bg-amber-500 text-slate-950 shadow-md'
                          : 'bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>

                {/* Search Input */}
                <div className="relative flex-1 max-w-xs">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search user name, email, phone..."
                    value={userSearchQuery}
                    onChange={(e) => setUserSearchQuery(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-3 py-1.5 text-xs text-white focus:border-amber-400 outline-none font-mono"
                  />
                </div>
              </div>

              {/* Users Data Table */}
              {(() => {
                const filteredUsers = usersList.filter((u) => {
                  const matchesRole = userRoleFilter === 'All' || u.role.toLowerCase() === userRoleFilter.toLowerCase();
                  const matchesSearch =
                    u.name.toLowerCase().includes(userSearchQuery.toLowerCase()) ||
                    u.email.toLowerCase().includes(userSearchQuery.toLowerCase()) ||
                    u.phone.includes(userSearchQuery) ||
                    u.supportPin.includes(userSearchQuery);
                  return matchesRole && matchesSearch;
                });

                return (
                  <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left font-mono text-xs">
                        <thead className="bg-slate-900/90 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                          <tr>
                            <th className="p-3">Name</th>
                            <th className="p-3">Role</th>
                            <th className="p-3">Email</th>
                            <th className="p-3">Phone</th>
                            <th className="p-3">Support pin</th>
                            <th className="p-3">Tournament</th>
                            <th className="p-3">Diamond</th>
                            <th className="p-3 text-center">Status / Ban</th>
                            <th className="p-3 text-center">Reseller</th>
                            <th className="p-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                          {filteredUsers.length === 0 ? (
                            <tr>
                              <td colSpan={10} className="p-6 text-center text-slate-500 font-mono">
                                No users found matching filter.
                              </td>
                            </tr>
                          ) : (
                            filteredUsers.map((u) => (
                              <tr key={u.id} className="hover:bg-slate-900/50 transition">
                                <td className="p-3 font-bold text-white flex items-center gap-2">
                                  <span>{u.name}</span>
                                  <span
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                      u.role === 'Admin'
                                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                                        : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                    }`}
                                  >
                                    {u.role.toUpperCase()}
                                  </span>
                                </td>
                                <td className="p-3 font-semibold text-slate-300">{u.role}</td>
                                <td className="p-3 text-slate-300 font-mono" title={u.email || '-'}>
                                  {u.email ? (
                                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                                      <span>{revealedEmails[u.id] ? u.email : maskUserEmail(u.email)}</span>
                                      <button
                                        type="button"
                                        onClick={() => setRevealedEmails((prev) => ({ ...prev, [u.id]: !prev[u.id] }))}
                                        className="text-slate-400 hover:text-amber-400 p-0.5 rounded cursor-pointer transition active:scale-95"
                                        title={revealedEmails[u.id] ? 'হাইড করুন' : 'সম্পূর্ণ ইমেইল দেখুন'}
                                      >
                                        {revealedEmails[u.id] ? (
                                          <EyeOff className="w-3.5 h-3.5 text-amber-400" />
                                        ) : (
                                          <Eye className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-slate-500">-</span>
                                  )}
                                </td>
                                <td className="p-3 font-bold text-white">{u.phone}</td>
                                <td className="p-3 text-amber-300 font-bold">{u.supportPin}</td>
                                <td className="p-3 font-bold text-emerald-400">৳{u.balance.toFixed(2)}</td>
                                <td className="p-3 font-bold text-cyan-400">৳{(u.diamondBalance ?? 0).toFixed(2)}</td>
                                <td className="p-3 text-center">
                                  {u.isBanned ? (
                                    <div className="flex flex-col items-center">
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/40 flex items-center gap-1">
                                        <Ban className="w-3 h-3 text-rose-400" />
                                        <span>BANNED</span>
                                      </span>
                                      {u.banReason && (
                                        <span className="text-[9px] text-rose-300/80 font-mono mt-0.5 max-w-[120px] truncate" title={u.banReason}>
                                          {u.banReason}
                                        </span>
                                      )}
                                    </div>
                                  ) : u.status ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                                      ACTIVE
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/40">
                                      DISABLED
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 text-center">
                                  {adminRole === 'owner' ? (
                                    <button
                                      onClick={async () => {
                                        const nextReseller = !u.reseller;
                                        setUsersList(
                                          usersList.map((usr) => (usr.id === u.id ? { ...usr, reseller: nextReseller } : usr))
                                        );
                                        await updateAdminUserRemote(u.id, { reseller: nextReseller });
                                      }}
                                      className={`w-10 h-5 inline-flex items-center rounded-full p-0.5 transition cursor-pointer ${
                                        u.reseller ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                                      }`}
                                    >
                                      <span className="w-4 h-4 rounded-full bg-slate-950 shadow" />
                                    </button>
                                  ) : (
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${u.reseller ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-400'}`}>
                                      {u.reseller ? 'YES' : 'NO'}
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 text-right">
                                  <div className="inline-flex items-center gap-2">
                                    {u.isBanned ? (
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          const res = await unbanUserRemote(u.id);
                                          if (res.success) {
                                            setUsersList(
                                              usersList.map((usr) =>
                                                usr.id === u.id
                                                  ? { ...usr, isBanned: false, status: true, banReason: undefined }
                                                  : usr
                                              )
                                            );
                                            onToast(`✅ ${u.name} সফলভাবে আনব্যান করা হয়েছে!`);
                                          } else {
                                            onToast(`❌ আনব্যান ব্যর্থ: ${res.error || 'অজানা ত্রুটি'}`);
                                          }
                                        }}
                                        className="px-2.5 py-1 bg-emerald-500/20 hover:bg-emerald-500 text-emerald-300 hover:text-slate-950 border border-emerald-500/40 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                      >
                                        <CheckCircle className="w-3 h-3" />
                                        <span>Unban</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setBanTargetUser(u);
                                          setBanReasonInput('Suspicious activity / Policy violation');
                                          setBanDeviceOption(false);
                                        }}
                                        className="px-2 py-1 bg-rose-500/20 hover:bg-rose-500 text-rose-300 hover:text-white border border-rose-500/40 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                      >
                                        <Ban className="w-3 h-3" />
                                        <span>Ban</span>
                                      </button>
                                    )}

                                    {adminRole === 'owner' && (
                                      <>
                                        <button
                                          onClick={() => setEditingUser(u)}
                                          className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-500/30 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                        >
                                          <Edit className="w-3 h-3" />
                                          <span>Edit</span>
                                        </button>
                                        <button
                                          onClick={() => {
                                            setPendingConfirmAction({
                                              message: `Delete user ${u.name}?`,
                                              onConfirm: async () => {
                                                setUsersList(usersList.filter((usr) => usr.id !== u.id));
                                                await deleteAdminUserRemote(u.id);
                                                onToast(`🗑️ User ${u.name} deleted.`);
                                              },
                                            });
                                          }}
                                          className="px-2 py-1 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg text-xs transition cursor-pointer"
                                        >
                                          Delete
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* Ban Confirmation Modal */}
                    {banTargetUser && (
                      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
                        <div className="bg-slate-900 border-2 border-rose-500/50 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl animate-in zoom-in-95">
                          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                            <div className="flex items-center gap-2 text-rose-400 font-bold text-sm">
                              <Ban className="w-5 h-5 text-rose-500" />
                              <span>ইউজার ব্যান নিশ্চিতকরণ (Ban User)</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setBanTargetUser(null)}
                              className="text-slate-400 hover:text-white"
                            >
                              <X className="w-5 h-5" />
                            </button>
                          </div>

                          <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-1 text-xs font-mono">
                            <p className="text-white font-bold">{banTargetUser.name}</p>
                            <p className="text-slate-400">UID: <span className="text-amber-300">{banTargetUser.id}</span></p>
                            <p className="text-slate-400">Email: <span className="text-slate-300">{banTargetUser.email || 'N/A'}</span></p>
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-xs font-bold text-slate-300">ব্যানের কারণ (Ban Reason):</label>
                            <input
                              type="text"
                              value={banReasonInput}
                              onChange={(e) => setBanReasonInput(e.target.value)}
                              placeholder="ব্যানের কারণ লিখুন..."
                              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-rose-400 outline-none"
                            />
                          </div>

                          <div className="flex items-start gap-2 bg-slate-950 p-3 rounded-xl border border-slate-800 text-xs">
                            <input
                              type="checkbox"
                              id="ban-device-chk"
                              checked={banDeviceOption}
                              onChange={(e) => setBanDeviceOption(e.target.checked)}
                              className="mt-0.5 rounded border-slate-700 text-rose-500 focus:ring-rose-500"
                            />
                            <label htmlFor="ban-device-chk" className="text-slate-300 cursor-pointer">
                              <span className="font-bold text-white block">ডিভাইস ব্যান সক্রিয় করুন (Device Ban)</span>
                              <span className="text-[11px] text-slate-400 leading-tight block">
                                এই ডিভাইসের ইন্সটলেশন প্রোফাইল থেকে অন্য অ্যাকাউন্টও ব্লক থাকবে। (কোনো হার্ডওয়্যার সিরিয়াল বা আইএমইআই সংগ্রহ করা হয় না)।
                              </span>
                            </label>
                          </div>

                          <div className="flex items-center justify-end gap-2 pt-2">
                            <button
                              type="button"
                              onClick={() => setBanTargetUser(null)}
                              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs transition cursor-pointer"
                            >
                              বাতিল
                            </button>
                            <button
                              type="button"
                              disabled={banSubmitting}
                              onClick={async () => {
                                setBanSubmitting(true);
                                try {
                                  const res = await banUserRemote(
                                    banTargetUser.id,
                                    banReasonInput.trim() || 'Policy violation',
                                    banDeviceOption
                                  );
                                  if (res.success) {
                                    setUsersList(
                                      usersList.map((usr) =>
                                        usr.id === banTargetUser.id
                                          ? {
                                              ...usr,
                                              isBanned: true,
                                              status: false,
                                              banReason: banReasonInput.trim() || 'Policy violation',
                                              bannedAt: Date.now(),
                                            }
                                          : usr
                                      )
                                    );
                                    onToast(`🚫 ${banTargetUser.name} কে সফলভাবে ব্যান করা হয়েছে!`);
                                    setBanTargetUser(null);
                                  } else {
                                    onToast(`❌ ব্যান ব্যর্থ: ${res.error || 'অজানা ত্রুটি'}`);
                                  }
                                } finally {
                                  setBanSubmitting(false);
                                }
                              }}
                              className="px-4 py-2 bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold rounded-xl text-xs shadow-lg transition active:scale-95 cursor-pointer disabled:opacity-50"
                            >
                              {banSubmitting ? 'প্রসেসিং...' : 'হ্যাঁ, ব্যান করুন'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Table Footer Summary */}
                    <div className="p-3 bg-slate-900/80 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 font-mono">
                      <span>
                        Showing 1 to {filteredUsers.length} of {filteredUsers.length} results
                      </span>
                      <div className="flex items-center gap-2">
                        <span>Per page</span>
                        <select className="bg-slate-950 border border-slate-800 text-white rounded px-2 py-1 text-xs outline-none">
                          <option>10</option>
                          <option>25</option>
                          <option>50</option>
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* TAB: CATEGORIES MANAGEMENT (Video 00:02 - 00:07) */}
          {activeTab === 'categories' && (
            <div className="space-y-4 font-sans text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h2 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                    <FolderTree className="w-5 h-5 text-amber-400" />
                    <span>Categories</span>
                  </h2>
                  <p className="text-xs text-slate-400 font-mono">Categories &gt; List</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewCategoryModal(true)}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-lg transition active:scale-95 cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>New category</span>
                </button>
              </div>

              {/* Search Bar */}
              <div className="flex justify-end bg-slate-950 p-3 rounded-2xl border border-slate-800">
                <div className="relative w-full max-w-xs">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search category title..."
                    value={categorySearchQuery}
                    onChange={(e) => setCategorySearchQuery(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-3 py-1.5 text-xs text-white focus:border-amber-400 outline-none font-mono"
                  />
                </div>
              </div>

              {/* Categories Table */}
              <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="bg-slate-900/90 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                      <tr>
                        <th className="p-3">Title</th>
                        <th className="p-3">Slot</th>
                        <th className="p-3 text-center">Status</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                      {categoriesList
                        .filter((c) => c.title.toLowerCase().includes(categorySearchQuery.toLowerCase()))
                        .map((cat) => (
                          <tr key={cat.id} className="hover:bg-slate-900/50 transition">
                            <td className="p-3 font-bold text-white uppercase">{cat.title}</td>
                            <td className="p-3 font-bold text-slate-300">{cat.slot}</td>
                            <td className="p-3 text-center">
                              <button
                                onClick={async () => {
                                  const nextStatus = !cat.status;
                                  setCategoriesList(
                                    categoriesList.map((c) => (c.id === cat.id ? { ...c, status: nextStatus } : c))
                                  );
                                  await updateTopupCategoryRemote(cat.id, { status: nextStatus });
                                }}
                                className={`w-10 h-5 inline-flex items-center rounded-full p-0.5 transition cursor-pointer ${
                                  cat.status ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                                }`}
                              >
                                <span className="w-4 h-4 rounded-full bg-slate-950 shadow" />
                              </button>
                            </td>
                            <td className="p-3 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  onClick={() => setEditingCategory(cat)}
                                  className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-500/30 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                >
                                  <Edit className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  onClick={() => {
                                    setPendingConfirmAction({
                                      message: `Delete category ${cat.title}?`,
                                      onConfirm: async () => {
                                        setCategoriesList(categoriesList.filter((c) => c.id !== cat.id));
                                        const res = await deleteTopupCategoryRemote(cat.id);
                                        if (res && res.success && res.categories) {
                                          setCategoriesList(res.categories);
                                        }
                                        onToast(`🗑️ Category ${cat.title} deleted.`);
                                      },
                                    });
                                  }}
                                  className="px-2 py-1 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg text-xs transition cursor-pointer"
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                <div className="p-3 bg-slate-900/80 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 font-mono">
                  <span>Showing 1 to {categoriesList.length} of {categoriesList.length} results</span>
                  <div className="flex items-center gap-2">
                    <span>Per page</span>
                    <select className="bg-slate-950 border border-slate-800 text-white rounded px-2 py-1 text-xs outline-none">
                      <option>10</option>
                      <option>25</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: PRODUCTS MANAGEMENT (Video 00:08 - 00:18) */}
          {activeTab === 'products' && (
            <div className="space-y-4 font-sans text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h2 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                    <Package className="w-5 h-5 text-amber-400" />
                    <span>Products</span>
                  </h2>
                  <p className="text-xs text-slate-400 font-mono">Products &gt; List</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewProductModal(true)}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-lg transition active:scale-95 cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>New product</span>
                </button>
              </div>

              {/* Type Filter & Search */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950 p-3 rounded-2xl border border-slate-800">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {(['All', 'Topup', 'In Game', 'Voucher', 'Subscription'] as const).map((tp) => (
                    <button
                      key={tp}
                      onClick={() => setProductTypeFilter(tp)}
                      className={`px-3.5 py-1.5 rounded-xl font-bold transition cursor-pointer whitespace-nowrap ${
                        productTypeFilter === tp
                          ? 'bg-amber-500 text-slate-950 shadow-md'
                          : 'bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {tp}
                    </button>
                  ))}
                </div>

                <div className="relative flex-1 max-w-xs">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search product title..."
                    value={productSearchQuery}
                    onChange={(e) => setProductSearchQuery(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-3 py-1.5 text-xs text-white focus:border-amber-400 outline-none font-mono"
                  />
                </div>
              </div>

              {/* Products Table */}
              <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="bg-slate-900/90 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                      <tr>
                        <th className="p-3">Title</th>
                        <th className="p-3 text-center">Total Variations</th>
                        <th className="p-3">Type</th>
                        <th className="p-3 text-center">Status</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                      {productsList
                        .filter((p) => {
                          const matchesType = productTypeFilter === 'All' || p.type.toLowerCase().replace(' ', '') === productTypeFilter.toLowerCase().replace(' ', '');
                          const matchesSearch = p.title.toLowerCase().includes(productSearchQuery.toLowerCase());
                          return matchesType && matchesSearch;
                        })
                        .map((prod) => {
                          const category = categoriesList.find(c => c.id === prod.categoryId);
                          return (
                            <tr key={prod.id} className="hover:bg-slate-900/50 transition">
                              <td className="p-3">
                                <div className="font-bold text-white">{prod.title}</div>
                                <div className="text-[10px] text-slate-500 font-mono">{category?.title || prod.categoryId}</div>
                              </td>
                              <td className="p-3 text-center font-bold text-amber-400">{prod.variationsCount}</td>
                              <td className="p-3">
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                                  {prod.type}
                                </span>
                              </td>
                              <td className="p-3 text-center">
                                <button
                                  onClick={async () => {
                                    const nextStatus = !prod.status;
                                    setProductsList(
                                      productsList.map((p) => (p.id === prod.id ? { ...p, status: nextStatus } : p))
                                    );
                                    await updateTopupProductRemote(prod.id, { status: nextStatus });
                                  }}
                                  className={`w-10 h-5 inline-flex items-center rounded-full p-0.5 transition cursor-pointer ${
                                    prod.status ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                                  }`}
                                >
                                  <span className="w-4 h-4 rounded-full bg-slate-950 shadow" />
                                </button>
                              </td>
                              <td className="p-3 text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    onClick={() => setEditingProduct(prod)}
                                    className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-500/30 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                  >
                                    <Edit className="w-3 h-3" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    onClick={() => {
                                      setPendingConfirmAction({
                                        message: `Delete product ${prod.title}?`,
                                        onConfirm: async () => {
                                          setProductsList(productsList.filter((p) => p.id !== prod.id));
                                          const res = await deleteTopupProductRemote(prod.id);
                                          if (res && res.success && res.products) {
                                            setProductsList(res.products as any);
                                          }
                                          onToast(`🗑️ Product ${prod.title} deleted.`);
                                        },
                                      });
                                    }}
                                    className="px-2 py-1 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg text-xs transition cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>

                <div className="p-3 bg-slate-900/80 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 font-mono">
                  <span>Showing 1 to {productsList.length} of {productsList.length} results</span>
                  <div className="flex items-center gap-2">
                    <span>Per page</span>
                    <select className="bg-slate-950 border border-slate-800 text-white rounded px-2 py-1 text-xs outline-none">
                      <option>10</option>
                      <option>25</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: PACKAGES / VARIATIONS MANAGEMENT (Video 00:18 - 00:22) */}
          {activeTab === 'packages' && (
            <div className="space-y-4 font-sans text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h2 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                    <Box className="w-5 h-5 text-amber-400" />
                    <span>Variations</span>
                  </h2>
                  <p className="text-xs text-slate-400 font-mono">Variations &gt; List</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewVariationModal(true)}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-lg transition active:scale-95 cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>New variation</span>
                </button>
              </div>

              {/* Filter Tabs & Search */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950 p-3 rounded-2xl border border-slate-800">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {(['All', 'Topup', 'In Game', 'Voucher', 'Subscription'] as const).map((tp) => (
                    <button
                      key={tp}
                      onClick={() => setVariationTypeFilter(tp)}
                      className={`px-3.5 py-1.5 rounded-xl font-bold transition cursor-pointer whitespace-nowrap ${
                        variationTypeFilter === tp
                          ? 'bg-amber-500 text-slate-950 shadow-md'
                          : 'bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {tp}
                    </button>
                  ))}
                </div>

                <div className="relative flex-1 max-w-xs">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search variation title..."
                    value={variationSearchQuery}
                    onChange={(e) => setVariationSearchQuery(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-3 py-1.5 text-xs text-white focus:border-amber-400 outline-none font-mono"
                  />
                </div>
              </div>

              {/* Variations Table */}
              <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="bg-slate-900/90 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                      <tr>
                        <th className="p-3">Title</th>
                        <th className="p-3">Buy Rate</th>
                        <th className="p-3">Price</th>
                        <th className="p-3 text-center">Stock</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                      {variationsList
                        .filter((v) => {
                          const matchesType = variationTypeFilter === 'All' || v.type.toLowerCase().replace(' ', '') === variationTypeFilter.toLowerCase().replace(' ', '');
                          const matchesSearch = v.title.toLowerCase().includes(variationSearchQuery.toLowerCase());
                          return matchesType && matchesSearch;
                        })
                        .map((varItem) => (
                          <tr key={varItem.id} className="hover:bg-slate-900/50 transition">
                            <td className="p-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-white">{varItem.title}</span>
                                {(varItem.isConfigured === false || varItem.price <= 0) && (
                                  <span className="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.5 rounded font-bold uppercase">
                                    UNCONFIGURED
                                  </span>
                                )}
                                {varItem.isActive === false && (
                                  <span className="text-[9px] bg-slate-800 text-slate-400 border border-slate-700 px-1.5 py-0.5 rounded font-bold uppercase">
                                    INACTIVE
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500 font-mono">
                                {varItem.productTitle || varItem.productId || varItem.categoryTitle || varItem.categoryId}
                              </div>
                            </td>
                            <td className="p-3 font-semibold text-slate-400">{varItem.buyRate.toFixed(2)}</td>
                            <td className="p-3 font-bold text-emerald-400">{varItem.price.toFixed(2)}</td>
                            <td className="p-3 text-center font-bold text-slate-300">{varItem.stock}</td>
                            <td className="p-3 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  onClick={() => setEditingVariation(varItem)}
                                  className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-500/30 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                                >
                                  <Edit className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  onClick={() => {
                                    setPendingConfirmAction({
                                      message: `Delete variation ${varItem.title}?`,
                                      onConfirm: async () => {
                                        const res = await deleteTopupPackageRemote(varItem.id);
                                        if (res && res.success) {
                                          if (Array.isArray(res.packages)) {
                                            setVariationsList(
                                              res.packages
                                                .filter((pkg: any) => pkg && !pkg.isArchived)
                                                .map((pkg: any) => ({
                                                  id: pkg.id,
                                                  categoryId: pkg.categoryId,
                                                  categoryTitle: pkg.categoryTitle,
                                                  productId: pkg.productId,
                                                  productTitle: pkg.productTitle,
                                                  title: pkg.name,
                                                  buyRate: pkg.buyRate || 0,
                                                  price: pkg.price || 0,
                                                  stock: pkg.isOutOfStock ? 'OUT' : '-',
                                                  type: pkg.type || 'Topup',
                                                  fulfillmentType: pkg.fulfillmentType,
                                                  isActive: pkg.isActive !== false,
                                                  isConfigured: pkg.isConfigured !== false && Number(pkg.price || 0) > 0,
                                                  voucherDenomination: pkg.voucherDenomination,
                                                }))
                                            );
                                          } else {
                                            setVariationsList((prev) => prev.filter((v) => v.id !== varItem.id));
                                          }
                                          window.dispatchEvent(new Event('appDataUpdated'));
                                          onToast(`🗑️ Variation ${varItem.title} deleted.`);
                                        } else {
                                          onToast(`❌ Delete failed: ${res?.error || 'Server error'}`);
                                        }
                                      },
                                    });
                                  }}
                                  className="px-2 py-1 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg text-xs transition cursor-pointer"
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                <div className="p-3 bg-slate-900/80 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 font-mono">
                  <span>Showing 1 to {variationsList.length} of {variationsList.length} results</span>
                  <div className="flex items-center gap-2">
                    <span>Per page</span>
                    <select className="bg-slate-950 border border-slate-800 text-white rounded px-2 py-1 text-xs outline-none">
                      <option>10</option>
                      <option>25</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: AUTO VOUCHERS SYSTEM (Video 00:23 - 01:22) */}
          {activeTab === 'auto_vouchers' && (
            <div className="space-y-4 font-sans text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h2 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                    <Ticket className="w-5 h-5 text-purple-400" />
                    <span>Auto Vouchers</span>
                  </h2>
                  <p className="text-xs text-slate-400 font-mono">
                    {autoVouchersSubView === 'table'
                      ? 'Auto Vouchers > Vouchers'
                      : autoVouchersSubView === 'create'
                      ? 'Auto Vouchers > Create'
                      : 'Auto Vouchers > List'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setAutoVouchersSubView('table')}
                    className={`px-3 py-1.5 rounded-xl font-bold transition cursor-pointer ${
                      autoVouchersSubView === 'table' ? 'bg-purple-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    Vouchers
                  </button>
                  <button
                    onClick={() => setAutoVouchersSubView('create')}
                    className={`px-3 py-1.5 rounded-xl font-bold transition cursor-pointer ${
                      autoVouchersSubView === 'create' ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    + Add Codes
                  </button>
                  <button
                    onClick={() => setAutoVouchersSubView('list')}
                    className={`px-3 py-1.5 rounded-xl font-bold transition cursor-pointer ${
                      autoVouchersSubView === 'list' ? 'bg-purple-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    View Loaded List
                  </button>
                </div>
              </div>

              {/* SubView 1: Main Vouchers Table (00:23) */}
              {autoVouchersSubView === 'table' && (
                <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left font-mono text-xs">
                      <thead className="bg-slate-900/90 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                        <tr>
                          <th className="p-3">Product</th>
                          <th className="p-3">Variation</th>
                          <th className="p-3 text-center">Quantity</th>
                          <th className="p-3 text-center">Sold</th>
                          <th className="p-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                        {UNIPIN_VOUCHER_VARIATIONS.map((vName) => {
                          const matchingVouchers = voucherVault.filter((v) =>
                            isVoucherMatchingOption(v.packageCategory || '', vName, undefined, vName)
                          );
                          const quantity = matchingVouchers.filter((v) => !v.isUsed).length;
                          const sold = matchingVouchers.filter((v) => v.isUsed).length;

                          return (
                            <tr key={vName} className="hover:bg-slate-900/50 transition">
                              <td className="p-3 font-bold text-white">UniPin Voucher</td>
                              <td className="p-3 font-bold text-amber-300">{vName}</td>
                              <td className="p-3 text-center font-bold text-emerald-400">{quantity}</td>
                              <td className="p-3 text-center font-bold text-rose-400">{sold}</td>
                              <td className="p-3 text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    onClick={() => {
                                      setSelectedAutoVoucherVariation(vName);
                                      setAutoVouchersSubView('create');
                                    }}
                                    className="px-3 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg text-xs transition cursor-pointer flex items-center gap-1"
                                  >
                                    <PlusCircle className="w-3.5 h-3.5" />
                                    <span>Add</span>
                                  </button>
                                  <button
                                    onClick={() => {
                                      setSelectedAutoVoucherVariation(vName);
                                      setAutoVouchersSubView('list');
                                    }}
                                    className="px-3 py-1 bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-500/30 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>View</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* SubView 2: Create Auto Voucher Form (00:35 - 01:10) */}
              {autoVouchersSubView === 'create' && (
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
                  <h3 className="text-sm font-bold text-white font-rajdhani border-b border-slate-800 pb-2">
                    Create Auto Voucher
                  </h3>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Variation *</label>
                      <select
                        value={selectedAutoVoucherVariation}
                        onChange={(e) => setSelectedAutoVoucherVariation(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer"
                      >
                        {UNIPIN_VOUCHER_VARIATIONS.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Code *</label>
                      <textarea
                        rows={3}
                        placeholder="Enter codes. Enter codes and press Enter."
                        value={autoVoucherCodesInput}
                        onChange={(e) => setAutoVoucherCodesInput(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                      <p className="text-[10px] text-slate-400 font-mono">
                        💡 Smart Code Validator will reject invalid or mismatched vouchers automatically!
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <button
                      onClick={() => {
                        if (!autoVoucherCodesInput.trim()) {
                          onToast('❌ Please enter at least one voucher code!');
                          return;
                        }

                        // Smart validation and Code/PIN unification
                        const newVaultItems = parseVoucherInputText(
                          autoVoucherCodesInput,
                          selectedAutoVoucherVariation,
                          'Auto Voucher Tab'
                        );

                        if (newVaultItems.length === 0) {
                          onToast('❌ No valid voucher found in input.');
                          return;
                        }

                        saveVouchersToStorage([...newVaultItems, ...voucherVault]);

                        onToast(`✅ Successfully created ${newVaultItems.length} voucher(s) for ${selectedAutoVoucherVariation}!`);
                        setAutoVoucherCodesInput('');
                        setAutoVouchersSubView('list');
                      }}
                      className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-lg transition cursor-pointer"
                    >
                      Create
                    </button>
                    <button
                      onClick={() => {
                        if (!autoVoucherCodesInput.trim()) return;
                        const newVaultItems = parseVoucherInputText(
                          autoVoucherCodesInput,
                          selectedAutoVoucherVariation,
                          'Auto Voucher Tab'
                        );

                        if (newVaultItems.length === 0) return;

                        saveVouchersToStorage([...newVaultItems, ...voucherVault]);

                        onToast(`✅ Added ${newVaultItems.length} voucher(s)! You can add another.`);
                        setAutoVoucherCodesInput('');
                      }}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs transition cursor-pointer"
                    >
                      Create &amp; create another
                    </button>
                    <button
                      onClick={() => setAutoVouchersSubView('table')}
                      className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-slate-400 rounded-xl text-xs transition cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* SubView 3: Auto Vouchers List View (01:15) */}
              {autoVouchersSubView === 'list' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between bg-slate-950 p-3 rounded-2xl border border-slate-800">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-slate-300">Active Filters:</span>
                      <span className="px-2 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded font-mono flex items-center gap-1">
                        Variation: {selectedAutoVoucherVariation}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {(['All', 'Available', 'Sold'] as const).map((st) => (
                        <button
                          key={st}
                          onClick={() => setAutoVoucherFilterStatus(st)}
                          className={`px-3 py-1 rounded-xl font-bold transition cursor-pointer ${
                            autoVoucherFilterStatus === st
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-slate-900 text-slate-400 hover:text-white'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
                    {voucherVault
                      .filter((v) => {
                        const matchesVar = isVoucherMatchingOption(v.packageCategory || '', selectedAutoVoucherVariation);
                        if (!matchesVar) return false;
                        if (autoVoucherFilterStatus === 'Available') return !v.isUsed;
                        if (autoVoucherFilterStatus === 'Sold') return v.isUsed;
                        return true;
                      }).length === 0 ? (
                      <div className="p-8 text-center text-slate-500 font-mono space-y-2">
                        <Ticket className="w-8 h-8 text-slate-600 mx-auto" />
                        <p>No auto vouchers found for {selectedAutoVoucherVariation}.</p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left font-mono text-xs">
                          <thead className="bg-slate-900/90 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                            <tr>
                              <th className="p-3">Code / PIN</th>
                              <th className="p-3">Variation</th>
                              <th className="p-3">Status</th>
                              <th className="p-3">Added Date</th>
                              <th className="p-3 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                            {voucherVault
                              .filter((v) => {
                                const matchesVar = isVoucherMatchingOption(v.packageCategory || '', selectedAutoVoucherVariation);
                                if (!matchesVar) return false;
                                if (autoVoucherFilterStatus === 'Available') return !v.isUsed;
                                if (autoVoucherFilterStatus === 'Sold') return v.isUsed;
                                return true;
                              })
                              .map((v) => (
                                <tr key={v.id} className="hover:bg-slate-900/50 transition">
                                  <td className="p-3">
                                    <div className="font-bold text-amber-300 tracking-wider">{v.code}</div>
                                    {v.pin && (
                                      <div className="text-[11px] text-emerald-400 flex items-center gap-1 mt-0.5">
                                        <span className="text-slate-400">PIN:</span>
                                        <span>{v.pin}</span>
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-3 font-bold text-slate-300">{selectedAutoVoucherVariation}</td>
                                  <td className="p-3">
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                        !v.isUsed
                                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                          : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                      }`}
                                    >
                                      {!v.isUsed ? 'Available' : 'Sold'}
                                    </span>
                                  </td>
                                  <td className="p-3 text-slate-400">{v.addedDate}</td>
                                  <td className="p-3 text-right">
                                    <button
                                      onClick={() => {
                                        handleDeleteVoucher(v.id);
                                        onToast('🗑️ Voucher removed from stock.');
                                      }}
                                      className="px-2 py-1 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg text-xs transition cursor-pointer"
                                    >
                                      Delete
                                    </button>
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB: FRONTEND MENUS (00:02 - 00:22) */}
          {activeTab === 'menus' && (
            <div className="space-y-4 font-sans text-xs">
              {/* Header */}
              <div className="flex items-center justify-between bg-slate-900/90 p-4 rounded-2xl border border-slate-800">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">Menus &gt; List</div>
                  <h2 className="text-xl font-bold text-white font-rajdhani flex items-center gap-2">
                    <MenuIcon className="w-5 h-5 text-amber-400" />
                    <span>Menus</span>
                  </h2>
                </div>
                <button
                  onClick={() => setShowNewMenuModal(true)}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl flex items-center gap-2 shadow-lg transition cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>New Menu</span>
                </button>
              </div>

              {/* Search */}
              <div className="flex items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={menuSearchQuery}
                    onChange={(e) => setMenuSearchQuery(e.target.value)}
                    placeholder="Search menu by name or link..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-white outline-none focus:border-amber-400 font-mono text-xs"
                  />
                </div>
              </div>

              {/* Menus Table */}
              <div className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="bg-slate-900 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                      <tr>
                        <th className="p-3">Home</th>
                        <th className="p-3">Link</th>
                        <th className="p-3">Type</th>
                        <th className="p-3">Device type</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                      {menusList
                        .filter(
                          (m) =>
                            m.name.toLowerCase().includes(menuSearchQuery.toLowerCase()) ||
                            m.link.toLowerCase().includes(menuSearchQuery.toLowerCase())
                        )
                        .map((m) => (
                          <tr key={m.id} className="hover:bg-slate-900/50 transition">
                            <td className="p-3 font-bold text-white">{m.name}</td>
                            <td className="p-3 text-amber-400 font-mono">{m.link}</td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                m.type === 'User' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' :
                                m.type === 'Both' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' :
                                'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                              }`}>
                                {m.type}
                              </span>
                            </td>
                            <td className="p-3">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
                                {m.deviceType}
                              </span>
                            </td>
                            <td className="p-3">
                              <button
                                onClick={async () => {
                                  const nextMenus = menusList.map((item) => (item.id === m.id ? { ...item, status: !item.status } : item));
                                  const ok = await persistCmsUpdate({ menus: nextMenus });
                                  if (ok) onToast(`✅ Menu "${m.name}" status updated.`);
                                }}
                                className={`w-10 h-5 flex items-center rounded-full p-1 transition cursor-pointer ${
                                  m.status ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                                }`}
                              >
                                <div className="w-3.5 h-3.5 bg-slate-950 rounded-full shadow-md" />
                              </button>
                            </td>
                            <td className="p-3 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  onClick={() => setEditingMenu(m)}
                                  className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer"
                                >
                                  <Edit className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  onClick={async () => {
                                    const nextMenus = menusList.filter((item) => item.id !== m.id);
                                    const ok = await persistCmsUpdate({ menus: nextMenus });
                                    if (ok) onToast(`🗑️ Menu "${m.name}" deleted.`);
                                  }}
                                  className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <div className="p-3 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-slate-400 font-mono text-[11px]">
                  <span>Showing 1 to {menusList.length} of {menusList.length} results</span>
                  <div className="flex items-center gap-1">
                    <span>Per page</span>
                    <select className="bg-slate-950 border border-slate-800 rounded px-2 py-0.5 text-white">
                      <option>10</option>
                      <option>25</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: FRONTEND PAGES (00:23 - 00:51) */}
          {activeTab === 'pages' && (
            <div className="space-y-4 font-sans text-xs">
              {/* Header */}
              <div className="flex items-center justify-between bg-slate-900/90 p-4 rounded-2xl border border-slate-800">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">Pages &gt; List</div>
                  <h2 className="text-xl font-bold text-white font-rajdhani flex items-center gap-2">
                    <FileText className="w-5 h-5 text-amber-400" />
                    <span>Pages</span>
                  </h2>
                </div>
                <button
                  onClick={() => setShowNewPageModal(true)}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl flex items-center gap-2 shadow-lg transition cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>New page</span>
                </button>
              </div>

              {/* Search */}
              <div className="flex items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={pageSearchQuery}
                    onChange={(e) => setPageSearchQuery(e.target.value)}
                    placeholder="Search pages by title or slug..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-white outline-none focus:border-amber-400 font-mono text-xs"
                  />
                </div>
              </div>

              {/* Pages Table */}
              <div className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="bg-slate-900 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                      <tr>
                        <th className="p-3">Title</th>
                        <th className="p-3">Slug</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                      {pagesList
                        .filter(
                          (p) =>
                            p.title.toLowerCase().includes(pageSearchQuery.toLowerCase()) ||
                            p.slug.toLowerCase().includes(pageSearchQuery.toLowerCase())
                        )
                        .map((p) => (
                          <tr key={p.id} className="hover:bg-slate-900/50 transition">
                            <td className="p-3 font-bold text-white">{p.title}</td>
                            <td className="p-3 text-amber-400 font-mono">{p.slug}</td>
                            <td className="p-3">
                              <button
                                onClick={async () => {
                                  const nextPages = pagesList.map((item) => (item.id === p.id ? { ...item, status: !item.status } : item));
                                  const ok = await persistCmsUpdate({ pages: nextPages });
                                  if (ok) onToast(`✅ Page "${p.title}" status updated.`);
                                }}
                                className={`w-10 h-5 flex items-center rounded-full p-1 transition cursor-pointer ${
                                  p.status ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                                }`}
                              >
                                <div className="w-3.5 h-3.5 bg-slate-950 rounded-full shadow-md" />
                              </button>
                            </td>
                            <td className="p-3 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  onClick={() => setEditingPage(p)}
                                  className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer"
                                >
                                  <Edit className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  onClick={async () => {
                                    const nextPages = pagesList.filter((item) => item.id !== p.id);
                                    const ok = await persistCmsUpdate({ pages: nextPages });
                                    if (ok) onToast(`🗑️ Page "${p.title}" deleted.`);
                                  }}
                                  className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <div className="p-3 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-slate-400 font-mono text-[11px]">
                  <span>Showing 1 to {pagesList.length} of {pagesList.length} results</span>
                  <div className="flex items-center gap-1">
                    <span>Per page</span>
                    <select className="bg-slate-950 border border-slate-800 rounded px-2 py-0.5 text-white">
                      <option>10</option>
                      <option>25</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: FRONTEND SLIDERS (Video 2: 00:00 - 00:20) */}
          {activeTab === 'sliders' && (
            <div className="space-y-4 font-sans text-xs">
              {/* Header */}
              <div className="flex items-center justify-between bg-slate-900/90 p-4 rounded-2xl border border-slate-800">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">Sliders &gt; List</div>
                  <h2 className="text-xl font-bold text-white font-rajdhani flex items-center gap-2">
                    <SlidersHorizontal className="w-5 h-5 text-amber-400" />
                    <span>Sliders</span>
                  </h2>
                </div>
                <button
                  onClick={() => setShowNewSliderModal(true)}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl flex items-center gap-2 shadow-lg transition cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>New slider</span>
                </button>
              </div>

              {/* Search */}
              <div className="flex items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={sliderSearchQuery}
                    onChange={(e) => setSliderSearchQuery(e.target.value)}
                    placeholder="Search URL..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-white outline-none focus:border-amber-400 font-mono text-xs"
                  />
                </div>
              </div>

              {/* Sliders Table */}
              <div className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="bg-slate-900 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                      <tr>
                        <th className="p-3">URL</th>
                        <th className="p-3">Image</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                      {slidersList
                        .filter((s) => s.url.toLowerCase().includes(sliderSearchQuery.toLowerCase()))
                        .map((s) => (
                          <tr key={s.id} className="hover:bg-slate-900/50 transition">
                            <td className="p-3 text-amber-400 font-mono">{s.url}</td>
                            <td className="p-3">
                              <img src={s.image} alt="slider" className="h-12 w-28 object-cover rounded-lg border border-slate-800" />
                            </td>
                            <td className="p-3 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  onClick={() => setEditingSlider(s)}
                                  className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer"
                                >
                                  <Edit className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  onClick={async () => {
                                    const nextSliders = slidersList.filter((item) => item.id !== s.id);
                                    const ok = await persistCmsUpdate({ sliders: nextSliders });
                                    if (ok) onToast(`🗑️ Slider deleted.`);
                                  }}
                                  className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <div className="p-3 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-slate-400 font-mono text-[11px]">
                  <span>Showing 1 to {slidersList.length} of {slidersList.length} results</span>
                  <div className="flex items-center gap-1">
                    <span>Per page</span>
                    <select className="bg-slate-950 border border-slate-800 rounded px-2 py-0.5 text-white">
                      <option>10</option>
                      <option>25</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: FRONTEND POPUPS (Video 3: 00:00 - 00:50) */}
          {activeTab === 'popups' && (
            <div className="space-y-4 font-sans text-xs">
              {/* Header */}
              <div className="flex items-center justify-between bg-slate-900/90 p-4 rounded-2xl border border-slate-800">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">Popups &gt; List</div>
                  <h2 className="text-xl font-bold text-white font-rajdhani flex items-center gap-2">
                    <Maximize2 className="w-5 h-5 text-amber-400" />
                    <span>Popups</span>
                  </h2>
                </div>
                <button
                  onClick={() => setShowNewPopupModal(true)}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl flex items-center gap-2 shadow-lg transition cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>New popup</span>
                </button>
              </div>

              {/* Search */}
              <div className="flex items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={popupSearchQuery}
                    onChange={(e) => setPopupSearchQuery(e.target.value)}
                    placeholder="Search popup..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-white outline-none focus:border-amber-400 font-mono text-xs"
                  />
                </div>
              </div>

              {/* Popups Table */}
              <div className="bg-slate-900/90 rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="bg-slate-900 text-slate-400 uppercase text-[11px] font-rajdhani border-b border-slate-800">
                      <tr>
                        <th className="p-3">URL</th>
                        <th className="p-3">Button Name</th>
                        <th className="p-3">Type</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 bg-slate-950 text-slate-200">
                      {popupsList
                        .filter((p) => p.url.toLowerCase().includes(popupSearchQuery.toLowerCase()) || p.buttonName.toLowerCase().includes(popupSearchQuery.toLowerCase()))
                        .map((p) => (
                          <tr key={p.id} className="hover:bg-slate-900/50 transition">
                            <td className="p-3 text-amber-400 font-mono">{p.url}</td>
                            <td className="p-3 font-bold text-white">{p.buttonName}</td>
                            <td className="p-3">
                              <span className="px-2.5 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-lg text-[10px] font-bold">
                                {p.type}
                              </span>
                            </td>
                            <td className="p-3">
                              <button
                                onClick={async () => {
                                  const nextPopups = popupsList.map((item) => (item.id === p.id ? { ...item, status: !item.status } : item));
                                  const ok = await persistCmsUpdate({ popups: nextPopups });
                                  if (ok) onToast(`✅ Popup status updated.`);
                                }}
                                className={`w-10 h-5 flex items-center rounded-full p-1 transition cursor-pointer ${
                                  p.status ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                                }`}
                              >
                                <div className="w-3.5 h-3.5 bg-slate-950 rounded-full shadow-md" />
                              </button>
                            </td>
                            <td className="p-3 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  onClick={() => setEditingPopup(p)}
                                  className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer"
                                >
                                  <Edit className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  onClick={async () => {
                                    const nextPopups = popupsList.filter((item) => item.id !== p.id);
                                    const ok = await persistCmsUpdate({ popups: nextPopups });
                                    if (ok) onToast(`🗑️ Popup deleted.`);
                                  }}
                                  className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <div className="p-3 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-slate-400 font-mono text-[11px]">
                  <span>Showing 1 to {popupsList.length} of {popupsList.length} results</span>
                  <div className="flex items-center gap-1">
                    <span>Per page</span>
                    <select className="bg-slate-950 border border-slate-800 rounded px-2 py-0.5 text-white">
                      <option>10</option>
                      <option>25</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: VOUCHER VAULT (ভাউচার জমা রাখা ও স্টক ম্যানেজমেন্ট) */}
          {activeTab === 'voucher_vault' && (
            <div className="space-y-4 font-bengali">
              {/* Vault Intro & Stats */}
              <div className="bg-gradient-to-r from-amber-950/80 via-yellow-950/60 to-slate-950 border-2 border-amber-500/50 rounded-2xl p-4 space-y-3 shadow-xl shadow-amber-950/40">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-amber-400 font-orbitron font-bold text-sm">
                    <Ticket className="w-5 h-5 text-amber-400 animate-pulse" />
                    <span>VOUCHER VAULT & 2-SECOND AUTO-DELIVERY STOCK</span>
                  </div>
                  <span className="text-[10px] bg-amber-500/20 text-amber-300 px-2.5 py-0.5 rounded-full font-mono font-bold border border-amber-400/30">
                    Auto-Bot Engine
                  </span>
                </div>

                <p className="text-slate-200 text-xs leading-relaxed">
                  এখানে আপনি পাইকারি কেনা <strong>UniPin Voucher কোডগুলো স্টক করে জমা রাখতে পারবেন</strong>। 
                  ইউজার ডায়মন্ড টপ-আপ অর্ডার করলে <span className="text-amber-300 font-bold">"⚡ ২ সেকেন্ডে অটো ডেলিভার"</span> বাটনে চাপ দিলেই ভল্ট থেকে একটি কোড নিয়ে স্বয়ংক্রিয়ভাবে ইউজারের ডায়মন্ড ডেলিভারি সম্পন্ন হয়ে যাবে!
                </p>

                {/* Stock Counters */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-amber-500/30">
                  <div className="bg-slate-900/90 border border-slate-800 p-2.5 rounded-xl text-center">
                    <span className="text-[10px] text-slate-400 block font-rajdhani uppercase">মোট ভাউচার</span>
                    <span className="text-lg font-mono font-black text-amber-400">{voucherVault.length}</span>
                  </div>
                  <div className="bg-slate-900/90 border border-slate-800 p-2.5 rounded-xl text-center">
                    <span className="text-[10px] text-slate-400 block font-rajdhani uppercase">রেডি স্টক (অব্যবহৃত)</span>
                    <span className="text-lg font-mono font-black text-emerald-400">
                      {voucherVault.filter((v) => !v.isUsed).length}
                    </span>
                  </div>
                  <div className="bg-slate-900/90 border border-slate-800 p-2.5 rounded-xl text-center">
                    <span className="text-[10px] text-slate-400 block font-rajdhani uppercase">ডেলিভারি সম্পন্ন</span>
                    <span className="text-lg font-mono font-black text-cyan-400">
                      {voucherVault.filter((v) => v.isUsed).length}
                    </span>
                  </div>
                  <div className="bg-slate-900/90 border border-slate-800 p-2.5 rounded-xl text-center">
                    <span className="text-[10px] text-slate-400 block font-rajdhani uppercase">অটো-ডেলিভার স্পিড</span>
                    <span className="text-lg font-mono font-black text-yellow-300">⚡ 100% Auto</span>
                  </div>
                </div>
              </div>

              {/* Lowest Cost Optimizer Cheat Sheet Guide */}
              <div className="bg-slate-950/90 border border-cyan-500/40 rounded-2xl p-4 space-y-2.5 shadow-md">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-cyan-300 font-bold font-orbitron text-xs uppercase">
                    <Zap className="w-4 h-4 text-cyan-400 fill-cyan-400" />
                    <span>কস্ট অপ্টিমাইজার গাইড (Lowest Shell & UC Cheat Sheet)</span>
                  </div>
                  <span className="text-[10px] bg-cyan-500/20 text-cyan-300 px-2 py-0.5 rounded-md font-bold">
                    সর্বনিম্ন খরচে ডেলিভারি
                  </span>
                </div>
                <p className="text-[11px] text-slate-300">
                  সিস্টেম প্রতি অর্ডারে নিচের তালিকা অনুযায়ী স্বয়ংক্রিয়ভাবে <strong>সবচেয়ে কম শেল বা কম UC</strong> খরচ করে অর্ডার কনফার্ম করে:
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
                  <div className="bg-slate-900/80 border border-slate-800 p-2 rounded-xl">
                    <span className="text-amber-300 font-bold block">115 💎 Diamonds:</span>
                    <span className="text-emerald-400">50 Shells / 80 UC</span>
                  </div>
                  <div className="bg-slate-900/80 border border-slate-800 p-2 rounded-xl">
                    <span className="text-amber-300 font-bold block">240 💎 / Weekly:</span>
                    <span className="text-emerald-400">100 Shells / 160 UC</span>
                  </div>
                  <div className="bg-slate-900/80 border border-slate-800 p-2 rounded-xl">
                    <span className="text-amber-300 font-bold block">610 💎 Diamonds:</span>
                    <span className="text-emerald-400">250 Shells / 405 UC</span>
                  </div>
                  <div className="bg-slate-900/80 border border-slate-800 p-2 rounded-xl">
                    <span className="text-amber-300 font-bold block">1240 💎 / Monthly:</span>
                    <span className="text-emerald-400">500 Shells / 800 UC</span>
                  </div>
                </div>
              </div>

              {/* Add New Vouchers Form */}
              <form onSubmit={handleAddVouchers} className="bg-slate-950/90 border border-amber-500/40 rounded-2xl p-4 space-y-3 shadow-lg">
                <div className="flex items-center gap-2 text-amber-400 font-bold font-orbitron text-xs uppercase">
                  <PackagePlus className="w-4 h-4 text-amber-400" />
                  <span>নতুন ভাউচার কোড ভল্টে জমা রাখুন (Add Stock Vouchers)</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-300 block mb-1 font-rajdhani">
                      প্যাকেজ ক্যাটাগরি (Select Package Type):
                    </label>
                    <select
                      value={newVoucherCategory}
                      onChange={(e) => setNewVoucherCategory(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-amber-500 font-rajdhani"
                    >
                      <option value="UniPin Voucher (20 UC - 25💎)">UniPin Voucher (20 UC)</option>
                      <option value="UniPin Voucher (36 UC - 50💎)">UniPin Voucher (36 UC)</option>
                      <option value="UniPin Voucher (80 UC - 115💎)">UniPin Voucher (80 UC)</option>
                      <option value="UniPin Voucher (160 UC - 240💎)">UniPin Voucher (160 UC)</option>
                      <option value="UniPin Voucher (240 UC - 355💎)">UniPin Voucher (240 UC)</option>
                      <option value="UniPin Voucher (320 UC - 480💎)">UniPin Voucher (320 UC)</option>
                      <option value="UniPin Voucher (405 UC - 610💎)">UniPin Voucher (405 UC)</option>
                      <option value="UniPin Voucher (800 UC - 1240💎)">UniPin Voucher (800 UC)</option>
                      <option value="UniPin Voucher (1625 UC - 2530💎)">UniPin Voucher (1625 UC)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-300 block mb-1 font-rajdhani">
                      নোট / উৎস (Optional Note):
                    </label>
                    <input
                      type="text"
                      value={newVoucherNote}
                      onChange={(e) => setNewVoucherNote(e.target.value)}
                      placeholder="UniPin BD / Wholesale Telegram Seller"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-amber-500 font-rajdhani"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-slate-300 font-rajdhani">
                        ভাউচার কোড (Voucher Code / Serial):
                      </label>
                      <span className="text-[10px] text-amber-400 font-mono">
                        যেমন: BDMB-T-S-02253802
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      value={newVoucherCodesInput}
                      onChange={(e) => setNewVoucherCodesInput(e.target.value)}
                      placeholder="ভাউচার কোড দিন (বা কোড ও পিন একসাথে পেস্ট করুন)&#10;BDMB-T-S-02253802"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl p-3 text-xs text-amber-300 font-mono outline-none focus:border-amber-500 leading-relaxed placeholder:text-slate-600"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-slate-300 font-rajdhani">
                        পিন কোড (PIN / Secret - ঐচ্ছিক):
                      </label>
                      <span className="text-[10px] text-emerald-400 font-mono">
                        যেমন: 2361-6777-1977-3176
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      value={newVoucherPinInput}
                      onChange={(e) => setNewVoucherPinInput(e.target.value)}
                      placeholder="পিন কোড দিন (যদি থাকে)&#10;2361-6777-1977-3176"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl p-3 text-xs text-emerald-300 font-mono outline-none focus:border-emerald-500 leading-relaxed placeholder:text-slate-600"
                    />
                  </div>
                </div>

                <p className="text-[11px] text-slate-400">
                  💡 <span className="text-amber-300 font-bold">স্মার্ট পেয়ারিং:</span> ভাউচার কোড এবং পিন আলাদা ঘরে দিলেও বা বামের ঘরে একসাথে পেস্ট করলেও (২ লাইনে বা &apos;|&apos; দিয়ে) সিস্টেম স্বয়ংক্রিয়ভাবে একটি ভাউচার হিসেবে স্টক করবে (২টি আলাদা স্টক হবে না)।
                </p>

                <button
                  type="submit"
                  className="w-full py-3 bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-orbitron font-black text-xs rounded-xl shadow-lg transition active:scale-95 cursor-pointer uppercase tracking-wider flex items-center justify-center gap-2"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>ভল্টে ভাউচার কোড জমা রাখুন (Save Vouchers to Vault)</span>
                </button>
              </form>

              {/* Vouchers Stock List Table with Filters */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h4 className="font-orbitron font-bold text-sm text-amber-400 flex items-center gap-2">
                    <Layers className="w-4 h-4" />
                    VAULT INVENTORY LIST ({voucherVault.length})
                  </h4>

                  {/* Filter Pills */}
                  <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 p-1 rounded-xl text-xs font-rajdhani">
                    <button
                      type="button"
                      onClick={() => setVoucherFilter('all')}
                      className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                        voucherFilter === 'all'
                          ? 'bg-amber-500 text-slate-950 font-black'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      সকল ({voucherVault.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoucherFilter('available')}
                      className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                        voucherFilter === 'available'
                          ? 'bg-emerald-500 text-slate-950 font-black'
                          : 'text-emerald-400 hover:text-emerald-300'
                      }`}
                    >
                      রেডি স্টক ({voucherVault.filter((v) => !v.isUsed).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoucherFilter('used')}
                      className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                        voucherFilter === 'used'
                          ? 'bg-cyan-500 text-slate-950 font-black'
                          : 'text-cyan-400 hover:text-cyan-300'
                      }`}
                    >
                      ডেলিভার্ড ({voucherVault.filter((v) => v.isUsed).length})
                    </button>
                  </div>
                </div>

                {voucherVault.length === 0 ? (
                  <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-6 text-center space-y-2">
                    <Archive className="w-10 h-10 text-slate-600 mx-auto" />
                    <h5 className="font-orbitron font-bold text-sm text-slate-200">VAULT IS CURRENTLY EMPTY</h5>
                    <p className="text-xs text-slate-400 max-w-sm mx-auto">
                      উপরে আপনার কেনা ভাউচার কোডগুলো পেস্ট করে সেভ করুন। এরপর ডায়মন্ড অর্ডারে স্বয়ংক্রিয়ভাবে অটো-ডেলিভারি হয়ে যাবে।
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {voucherVault
                      .filter((v) => {
                        if (voucherFilter === 'available') return !v.isUsed;
                        if (voucherFilter === 'used') return v.isUsed;
                        return true;
                      })
                      .map((item) => (
                      <div
                        key={item.id}
                        className={`p-3.5 rounded-2xl border flex flex-col gap-2.5 transition ${
                          item.isUsed
                            ? 'bg-slate-950/50 border-slate-800 opacity-70'
                            : 'bg-slate-950/90 border-amber-500/40 hover:border-amber-400 shadow-md'
                        }`}
                      >
                        {/* Header Badges */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="bg-amber-500/20 text-amber-300 font-rajdhani text-xs font-bold px-2.5 py-0.5 rounded-md border border-amber-400/30">
                              {item.packageCategory}
                            </span>

                            {item.isUsed ? (
                              <span className="text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded font-bold">
                                ⚡ DELIVERED (ব্যবহৃত) • UID: {item.usedForUid || 'N/A'} {item.usedForOrderId ? `(Order: ${item.usedForOrderId})` : ''}
                              </span>
                            ) : (
                              <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded font-bold flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                                READY STOCK (মজুদ আছে)
                              </span>
                            )}
                          </div>

                          {item.note && (
                            <span className="text-[10px] text-slate-500">{item.note}</span>
                          )}
                        </div>

                        {/* Single Unified Code & PIN Box with ONE Copy Button */}
                        <div className="flex items-center justify-between gap-2.5 bg-slate-900/90 p-2.5 rounded-xl border border-slate-800/80">
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-slate-400 text-xs font-rajdhani shrink-0">Voucher Code:</span>
                              <span className="font-mono text-xs font-bold text-amber-300 tracking-wider bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-800 select-all truncate">
                                {item.code}
                              </span>
                            </div>

                            {item.pin && (
                              <div className="flex items-center gap-2 min-w-0 pt-1.5 border-t border-slate-800/60">
                                <span className="text-emerald-400 text-xs font-rajdhani shrink-0">PIN:</span>
                                <span className="font-mono text-xs font-bold text-emerald-300 tracking-wider bg-slate-950 px-2.5 py-1 rounded-lg border border-emerald-950 select-all truncate">
                                  {item.pin}
                                </span>
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              const combinedPayload = item.pin ? `${item.code}\n${item.pin}` : item.code;
                              try {
                                navigator.clipboard.writeText(combinedPayload);
                                onToast(
                                  item.pin
                                    ? '📋 ভাউচার কোড ও PIN একসাথে কপি করা হয়েছে!'
                                    : `📋 Voucher Code (${item.code}) কপি করা হয়েছে!`
                                );
                              } catch {
                                onToast(`📋 ${combinedPayload}`);
                              }
                            }}
                            className="p-2 px-3 bg-slate-800 hover:bg-slate-700 text-amber-300 hover:text-amber-200 rounded-xl text-xs flex items-center gap-1.5 border border-amber-500/30 transition cursor-pointer shrink-0 shadow-xs"
                            title={item.pin ? 'Copy Voucher Code & PIN' : 'Copy Voucher Code'}
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span className="text-[11px] font-rajdhani font-bold">Copy</span>
                          </button>
                        </div>

                        {/* Footer info & Delete Action */}
                        <div className="flex items-center justify-between pt-0.5">
                          <p className="text-[10px] text-slate-500">
                            Added: {item.addedDate} {item.usedDate ? `• Used on: ${item.usedDate}` : ''}
                          </p>

                          <button
                            type="button"
                            onClick={() => handleDeleteVoucher(item.id)}
                            className="p-1.5 px-2.5 bg-red-950/60 hover:bg-red-900/80 text-red-400 rounded-lg text-xs flex items-center gap-1 border border-red-800/40 transition cursor-pointer"
                            title="Delete Voucher"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="text-[10px] font-rajdhani">Delete</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: ADMIN SETTINGS (SYSTEM SETTINGS - Video 1 & Video 2) */}
          {activeTab === 'settings' && (
            <div className="space-y-4 font-sans text-xs">
              {/* System Settings > Configuration (Only in Tournament Section as requested) */}
              {panelMode === 'T' && (
                <>
                  {/* Header */}
                  <div className="flex items-center justify-between bg-slate-900/90 p-4 rounded-2xl border border-slate-800">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">System Settings &gt; Configuration</div>
                  <h2 className="text-xl font-bold text-white font-rajdhani flex items-center gap-2">
                    <Settings className="w-5 h-5 text-amber-400" />
                    <span>Settings</span>
                  </h2>
                </div>
              </div>

              {/* Sub Tabs Navigation (Video 1) */}
              <div className="flex items-center gap-2 border-b border-slate-800 pb-2 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setSettingsTab('general')}
                  className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer ${
                    settingsTab === 'general'
                      ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                      : 'text-slate-400 hover:text-white bg-slate-900 border border-slate-800'
                  }`}
                >
                  <Globe className="w-4 h-4" />
                  <span>General</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSettingsTab('mail')}
                  className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer ${
                    settingsTab === 'mail'
                      ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                      : 'text-slate-400 hover:text-white bg-slate-900 border border-slate-800'
                  }`}
                >
                  <Mail className="w-4 h-4" />
                  <span>Mail</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSettingsTab('social')}
                  className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer ${
                    settingsTab === 'social'
                      ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                      : 'text-slate-400 hover:text-white bg-slate-900 border border-slate-800'
                  }`}
                >
                  <Share2 className="w-4 h-4" />
                  <span>Social Links</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSettingsTab('seo')}
                  className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer ${
                    settingsTab === 'seo'
                      ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                      : 'text-slate-400 hover:text-white bg-slate-900 border border-slate-800'
                  }`}
                >
                  <Search className="w-4 h-4" />
                  <span>SEO</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSettingsTab('notice')}
                  className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer ${
                    settingsTab === 'notice'
                      ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                      : 'text-slate-400 hover:text-white bg-slate-900 border border-slate-800'
                  }`}
                >
                  <Bell className="w-4 h-4" />
                  <span>Notice</span>
                </button>
              </div>

              {/* GENERAL TAB */}
              {settingsTab === 'general' && (
                <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Site Name *</label>
                      <input
                        type="text"
                        value={generalSettings.siteName}
                        onChange={(e) => setGeneralSettings({ ...generalSettings, siteName: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Site Title *</label>
                      <input
                        type="text"
                        value={generalSettings.siteTitle}
                        onChange={(e) => setGeneralSettings({ ...generalSettings, siteTitle: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Home Page Title *</label>
                      <input
                        type="text"
                        value={generalSettings.homePageTitle}
                        onChange={(e) => setGeneralSettings({ ...generalSettings, homePageTitle: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Paginate Per Page *</label>
                      <input
                        type="number"
                        value={generalSettings.paginatePerPage}
                        onChange={(e) => setGeneralSettings({ ...generalSettings, paginatePerPage: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Currency Code *</label>
                      <input
                        type="text"
                        value={generalSettings.currencyCode}
                        onChange={(e) => setGeneralSettings({ ...generalSettings, currencyCode: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Currency Symbol *</label>
                      <input
                        type="text"
                        value={generalSettings.currencySymbol}
                        onChange={(e) => setGeneralSettings({ ...generalSettings, currencySymbol: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-slate-800 pt-3 font-bengali">
                    <div className="flex items-center justify-between">
                      <label className="text-slate-200 font-bold block text-sm flex items-center gap-1.5 font-orbitron">
                        <ImageIcon className="w-4 h-4 text-amber-400" />
                        <span>APP & SYSTEM LOGO</span>
                      </label>
                      <span className="text-[11px] text-amber-300/90 font-mono bg-amber-950/60 px-2 py-0.5 rounded border border-amber-500/30">
                        HD Display
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                      <div className="relative group w-20 h-20 rounded-2xl bg-slate-950 border-2 border-amber-500/40 p-1 flex items-center justify-center shrink-0 shadow-lg overflow-hidden">
                        <img
                          src={generalSettings.logoUrl || '/bdesports_logo.png'}
                          alt="Logo"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = '/bdesports_logo.png';
                          }}
                          className="w-full h-full object-contain"
                        />
                      </div>

                      <div className="flex-1 w-full space-y-2">
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={generalSettings.logoUrl}
                            onChange={(e) => setGeneralSettings({ ...generalSettings, logoUrl: e.target.value })}
                            placeholder="/bdesports_logo.png অথবা যেকোনো ছবির লিঙ্ক"
                            className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono text-xs outline-none focus:border-amber-400"
                          />
                          <label className="px-3 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1 cursor-pointer shrink-0 shadow transition active:scale-95">
                            <Upload className="w-3.5 h-3.5" />
                            <span>গ্যালারি থেকে ফটো</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                onToast('⏳ লোগো প্রসেস করা হচ্ছে...');
                                try {
                                  const compressed = await compressImageFile(file, 512, 512, 0.95);
                                  if (compressed) {
                                    setGeneralSettings({ ...generalSettings, logoUrl: compressed });
                                    onToast('✅ গ্যালারি থেকে নতুন লোগো সেট হয়েছে! নিচে "Save changes" চাপুন।');
                                  } else {
                                    onToast('❌ ফটো প্রসেস ব্যর্থ হয়েছে!');
                                  }
                                } catch {
                                  onToast('❌ ফটো আপলোড ব্যর্থ হয়েছে!');
                                }
                              }}
                            />
                          </label>
                        </div>

                        {/* Quick 1-Click Logo Presets */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-400 font-bold">প্রিসেট লোগো:</span>
                          <button
                            type="button"
                            onClick={() => {
                              setGeneralSettings({ ...generalSettings, logoUrl: '/bdesports_logo.png' });
                              onToast('🎮 BD Esports মূল লোগো সেট করা হয়েছে!');
                            }}
                            className="text-[10px] px-2 py-1 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-lg border border-amber-500/30 transition cursor-pointer"
                          >
                            🎮 /bdesports_logo.png
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setGeneralSettings({ ...generalSettings, logoUrl: '/bdesports_icon_clean.png' });
                              onToast('🛡️ ক্লিন লোগো সেট করা হয়েছে!');
                            }}
                            className="text-[10px] px-2 py-1 bg-slate-800 hover:bg-slate-700 text-cyan-300 rounded-lg border border-cyan-500/30 transition cursor-pointer"
                          >
                            🛡️ /bdesports_icon_clean.png
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setGeneralSettings({ ...generalSettings, logoUrl: '/golden_logo.png' });
                              onToast('🏆 গোল্ডেন ব্যাজ লোগো সেট করা হয়েছে!');
                            }}
                            className="text-[10px] px-2 py-1 bg-slate-800 hover:bg-slate-700 text-yellow-300 rounded-lg border border-yellow-500/30 transition cursor-pointer"
                          >
                            🏆 /golden_logo.png
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setGeneralSettings({ ...generalSettings, logoUrl: '/logo.png' });
                              onToast('📱 ডিফল্ট লোগো সেট করা হয়েছে!');
                            }}
                            className="text-[10px] px-2 py-1 bg-slate-800 hover:bg-slate-700 text-emerald-300 rounded-lg border border-emerald-500/30 transition cursor-pointer"
                          >
                            📱 /logo.png
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setGeneralSettings({ ...generalSettings, enablePWA: !generalSettings.enablePWA })}
                      className={`w-10 h-5 flex items-center rounded-full p-1 transition cursor-pointer ${
                        generalSettings.enablePWA ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                      }`}
                    >
                      <div className="w-3.5 h-3.5 bg-slate-950 rounded-full shadow-md" />
                    </button>
                    <span className="text-slate-300 font-bold">Enable PWA</span>
                  </div>

                  <div className="pt-3 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={async () => {
                        localStorage.setItem('bd_general_settings', JSON.stringify(generalSettings));
                        if (onUpdateSettings) {
                          const ok = await onUpdateSettings({ generalSettings });
                          if (ok === false) return;
                        }
                        onToast('✅ General settings saved permanently!');
                      }}
                      className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl shadow-lg transition cursor-pointer"
                    >
                      Save changes
                    </button>
                  </div>
                </div>
              )}

              {/* MAIL TAB */}
              {settingsTab === 'mail' && (
                <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
                  <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3 text-[11px] text-emerald-200 font-sans">
                    ℹ️ Configure SMTP credentials below (or via server SMTP_* / RESEND_API_KEY env vars) to enable password reset OTP email delivery.
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">SMTP From Address</label>
                      <input
                        type="text"
                        value={mailSettings.smtpFromAddress}
                        onChange={(e) => setMailSettings({ ...mailSettings, smtpFromAddress: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">SMTP Port</label>
                      <input
                        type="text"
                        value={mailSettings.smtpPort}
                        onChange={(e) => setMailSettings({ ...mailSettings, smtpPort: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">SMTP Hostname</label>
                      <input
                        type="text"
                        value={mailSettings.smtpHostname}
                        onChange={(e) => setMailSettings({ ...mailSettings, smtpHostname: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">
                        SMTP Password{' '}
                        {settings?.mailSettings?.hasSmtpPassword && (
                          <span className="text-[10px] font-normal text-emerald-400">(Saved on server — enter new password to change)</span>
                        )}
                      </label>
                      <input
                        type="text"
                        style={{ WebkitTextSecurity: 'disc' } as any}
                        autoComplete="off"
                        placeholder={settings?.mailSettings?.hasSmtpPassword ? '•••••••• (saved on server)' : 'Enter SMTP password'}
                        value={mailSettings.smtpPassword}
                        onChange={(e) => setMailSettings({ ...mailSettings, smtpPassword: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">SMTP Username</label>
                      <input
                        type="text"
                        value={mailSettings.smtpUsername}
                        onChange={(e) => setMailSettings({ ...mailSettings, smtpUsername: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={async () => {
                        localStorage.setItem(
                          'bd_mail_settings',
                          JSON.stringify({
                            smtpFromAddress: mailSettings.smtpFromAddress,
                            smtpPort: mailSettings.smtpPort,
                            smtpHostname: mailSettings.smtpHostname,
                            smtpUsername: mailSettings.smtpUsername,
                          })
                        );
                        if (onUpdateSettings) {
                          const ok = await onUpdateSettings({ mailSettings });
                          if (ok === false) return;
                        }
                        setMailSettings((prev) => ({ ...prev, smtpPassword: '' }));
                        onToast('✅ Mail settings saved on server!');
                      }}
                      className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl shadow-lg transition cursor-pointer"
                    >
                      Save changes
                    </button>
                  </div>
                </div>
              )}

              {/* SOCIAL LINKS TAB */}
              {settingsTab === 'social' && (
                <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-5 shadow-xl">
                  {/* Social Media */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-amber-400 font-rajdhani border-b border-slate-800 pb-2">Social Media</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-slate-300 font-bold">Facebook Page URL</label>
                        <input
                          type="text"
                          value={socialSettings.facebookPageUrl}
                          onChange={(e) => setSocialSettings({ ...socialSettings, facebookPageUrl: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-slate-300 font-bold">Messenger Link</label>
                        <input
                          type="text"
                          value={socialSettings.messengerLink}
                          onChange={(e) => setSocialSettings({ ...socialSettings, messengerLink: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-slate-300 font-bold">YouTube Channel URL</label>
                        <input
                          type="text"
                          value={socialSettings.youtubeChannelUrl}
                          onChange={(e) => setSocialSettings({ ...socialSettings, youtubeChannelUrl: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-slate-300 font-bold">Email Address</label>
                        <input
                          type="text"
                          value={socialSettings.emailAddress}
                          onChange={(e) => setSocialSettings({ ...socialSettings, emailAddress: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Support Contacts */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-amber-400 font-rajdhani border-b border-slate-800 pb-2">Support Contacts</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-slate-300 font-bold">WhatsApp Support</label>
                        <input
                          type="text"
                          value={socialSettings.whatsappSupport}
                          onChange={(e) => setSocialSettings({ ...socialSettings, whatsappSupport: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-slate-300 font-bold">Telegram Support</label>
                        <input
                          type="text"
                          value={socialSettings.telegramSupport}
                          onChange={(e) => setSocialSettings({ ...socialSettings, telegramSupport: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Tutorial Videos */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-amber-400 font-rajdhani border-b border-slate-800 pb-2">Tutorial Videos</h3>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Add Money Video Link (How to Add Funds)</label>
                      <input
                        type="text"
                        value={socialSettings.addMoneyVideoLink}
                        onChange={(e) => setSocialSettings({ ...socialSettings, addMoneyVideoLink: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>

                  {/* Floating Action Buttons */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-amber-400 font-rajdhani border-b border-slate-800 pb-2">Floating Action Buttons</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-slate-300 font-bold">Telegram Link</label>
                        <input
                          type="text"
                          value={socialSettings.telegramLink}
                          onChange={(e) => setSocialSettings({ ...socialSettings, telegramLink: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-slate-300 font-bold">WhatsApp Link</label>
                        <input
                          type="text"
                          value={socialSettings.whatsappLink}
                          onChange={(e) => setSocialSettings({ ...socialSettings, whatsappLink: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-slate-300 font-bold">Messenger Link</label>
                        <input
                          type="text"
                          value={socialSettings.messengerLinkAction}
                          onChange={(e) => setSocialSettings({ ...socialSettings, messengerLinkAction: e.target.value })}
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        localStorage.setItem('bd_social_settings', JSON.stringify(socialSettings));
                        const mLink = (socialSettings.messengerLink && socialSettings.messengerLink !== 'null' && socialSettings.messengerLink !== 'NULL') ? socialSettings.messengerLink : (socialSettings.messengerLinkAction && socialSettings.messengerLinkAction !== 'NULL' ? socialSettings.messengerLinkAction : 'https://m.me/');
                        const tLink = (socialSettings.telegramSupport && socialSettings.telegramSupport !== 'null') ? socialSettings.telegramSupport : (socialSettings.telegramLink || 'https://t.me/');
                        localStorage.setItem('admin_messenger_link', mLink.trim());
                        localStorage.setItem('permanent_owner_messenger', mLink.trim());
                        localStorage.setItem('admin_telegram_link', tLink.trim());
                        localStorage.setItem('permanent_owner_telegram', tLink.trim());
                        window.dispatchEvent(new Event('messengerLinkUpdated'));
                        window.dispatchEvent(new Event('telegramLinkUpdated'));
                        if (onUpdateSettings) {
                          onUpdateSettings({
                            messengerLink: mLink.trim(),
                            telegramLink: tLink.trim(),
                            emailAddress: (socialSettings.emailAddress || '').trim(),
                            socialSettings: socialSettings,
                          });
                        }
                        onToast('✅ Social links & Email address saved permanently!');
                      }}
                      className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl shadow-lg transition cursor-pointer"
                    >
                      Save changes
                    </button>
                  </div>
                </div>
              )}

              {/* SEO TAB */}
              {settingsTab === 'seo' && (
                <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Description *</label>
                    <textarea
                      value={seoSettings.description}
                      onChange={(e) => setSeoSettings({ ...seoSettings, description: e.target.value })}
                      rows={3}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-white font-mono text-xs outline-none focus:border-amber-400 resize-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Keywords</label>
                    <div
                      className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-wrap gap-1.5 max-h-48 overflow-y-auto overscroll-y-contain touch-pan-y"
                      style={{ WebkitOverflowScrolling: 'touch' }}
                    >
                      {seoSettings.keywords.map((kw, idx) => (
                        <span key={idx} className="bg-amber-500/15 border border-amber-500/30 text-amber-300 px-2 py-0.5 rounded text-[11px] font-mono flex items-center gap-1">
                          <span>{kw}</span>
                          <button
                            type="button"
                            onClick={() => setSeoSettings({ ...seoSettings, keywords: seoSettings.keywords.filter((_, i) => i !== idx) })}
                            className="text-slate-400 hover:text-white"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-slate-800 pt-3">
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Facebook OG Image</label>
                      <input
                        type="text"
                        value={seoSettings.facebookOgImage}
                        onChange={(e) => setSeoSettings({ ...seoSettings, facebookOgImage: e.target.value })}
                        placeholder="Drag & Drop or Browse files"
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-300 font-bold">Twitter OG Image</label>
                      <input
                        type="text"
                        value={seoSettings.twitterOgImage}
                        onChange={(e) => setSeoSettings({ ...seoSettings, twitterOgImage: e.target.value })}
                        placeholder="Drag & Drop or Browse files"
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={async () => {
                        localStorage.setItem('bd_seo_settings', JSON.stringify(seoSettings));
                        if (onUpdateSettings) {
                          const ok = await onUpdateSettings({ seoSettings });
                          if (ok === false) return;
                        }
                        onToast('✅ SEO settings saved permanently!');
                      }}
                      className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl shadow-lg transition cursor-pointer"
                    >
                      Save changes
                    </button>
                  </div>
                </div>
              )}

              {/* NOTICE TAB */}
              {settingsTab === 'notice' && (
                <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setNoticeSettings({ ...noticeSettings, enable: !noticeSettings.enable })}
                      className={`w-10 h-5 flex items-center rounded-full p-1 transition cursor-pointer ${
                        noticeSettings.enable ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                      }`}
                    >
                      <div className="w-3.5 h-3.5 bg-slate-950 rounded-full shadow-md" />
                    </button>
                    <span className="text-slate-300 font-bold">Enable Notice Bar</span>
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Title *</label>
                    <input
                      type="text"
                      value={noticeSettings.title}
                      onChange={(e) => setNoticeSettings({ ...noticeSettings, title: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Description *</label>
                    <textarea
                      value={noticeSettings.description}
                      onChange={(e) => setNoticeSettings({ ...noticeSettings, description: e.target.value })}
                      rows={4}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-white font-sans text-xs outline-none focus:border-amber-400 resize-none leading-relaxed"
                    />
                  </div>

                  <div className="pt-3 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        localStorage.setItem('bd_notice_settings', JSON.stringify(noticeSettings));
                        localStorage.setItem('admin_notice_text', noticeSettings.description);
                        localStorage.setItem('permanent_owner_notice', noticeSettings.description);
                        if (onUpdateSettings) {
                          onUpdateSettings({ noticeText: noticeSettings.description });
                        }
                        onToast('✅ Notice settings saved permanently!');
                      }}
                      className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl shadow-lg transition cursor-pointer"
                    >
                      Save changes
                    </button>
                  </div>
                </div>
              )}
                </>
              )}

              {/* Payment Numbers Section — Strictly Isolated Between Tournament (T) and Diamond Top-Up (D) */}
              <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-3 text-xs font-bengali">
                {panelMode === 'T' ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center space-x-2 text-amber-400 font-orbitron font-bold text-sm">
                        <Gamepad2 className="w-4 h-4 text-amber-400" />
                        <span>🎮 TOURNAMENT PAYMENT CONFIGURATION (টুর্নামেন্ট পেমেন্ট নম্বর)</span>
                      </div>
                      <span className="px-2.5 py-1 bg-amber-950/80 border border-amber-500/40 text-amber-400 text-[10px] font-bold rounded-lg flex items-center gap-1 font-rajdhani shrink-0">
                        <Check className="w-3 h-3 text-amber-400" />
                        TOURNAMENT ONLY
                      </span>
                    </div>
                    <p className="text-slate-300">
                      শুধুমাত্র টুর্নামেন্ট ডিপোজিট ও টুর্নামেন্ট ওয়ালেটের জন্য বিকাশ, নগদ ও রকেট পার্সোনাল নম্বর সেভ করুন। (ডায়মন্ড শপের নম্বরের সাথে মিলবে না।)
                    </p>

                    <div className="space-y-3 pt-2">
                      <div>
                        <label className="text-slate-200 font-bold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>টুর্নামেন্ট bKash Personal Number (বিকাশ নম্বর):</span>
                          <span className="text-[10px] text-pink-400 font-mono">Tournament Wallet Only</span>
                        </label>
                        <input
                          type="text"
                          value={tournamentBkashNumber}
                          onChange={(e) => {
                            const v = e.target.value;
                            setTournamentBkashNumber(v);
                            setBkashNumber(v);
                          }}
                          onBlur={() => {
                            const val = tournamentBkashNumber.trim();
                            if (!val) return;
                            void handlePaymentFieldBlur({ tournamentBkashNumber: val, bkashNumber: val }, () => {
                              localStorage.setItem('tournament_bkash_number', val);
                              localStorage.setItem('admin_bkash_number', val);
                              localStorage.setItem('permanent_owner_bkash', val);
                            });
                          }}
                          placeholder="017XXXXXXXX"
                          className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-pink-500"
                        />
                      </div>

                      <div>
                        <label className="text-slate-200 font-bold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>টুর্নামেন্ট Nagad Personal Number (নগদ নম্বর):</span>
                          <span className="text-[10px] text-orange-400 font-mono">Tournament Wallet Only</span>
                        </label>
                        <input
                          type="text"
                          value={tournamentNagadNumber}
                          onChange={(e) => {
                            const v = e.target.value;
                            setTournamentNagadNumber(v);
                            setNagadNumber(v);
                          }}
                          onBlur={() => {
                            const val = tournamentNagadNumber.trim();
                            if (!val) return;
                            void handlePaymentFieldBlur({ tournamentNagadNumber: val, nagadNumber: val }, () => {
                              localStorage.setItem('tournament_nagad_number', val);
                              localStorage.setItem('admin_nagad_number', val);
                              localStorage.setItem('permanent_owner_nagad', val);
                            });
                          }}
                          placeholder="018XXXXXXXX"
                          className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-orange-500"
                        />
                      </div>

                      <div>
                        <label className="text-slate-200 font-bold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>টুর্নামেন্ট Rocket Personal Number (রকেট নম্বর):</span>
                          <span className="text-[10px] text-purple-400 font-mono">Tournament Wallet Only</span>
                        </label>
                        <input
                          type="text"
                          value={tournamentRocketNumber}
                          onChange={(e) => {
                            const v = e.target.value;
                            setTournamentRocketNumber(v);
                            setRocketNumber(v);
                          }}
                          onBlur={() => {
                            const val = tournamentRocketNumber.trim();
                            if (!val) return;
                            void handlePaymentFieldBlur({ tournamentRocketNumber: val, rocketNumber: val }, () => {
                              localStorage.setItem('tournament_rocket_number', val);
                              localStorage.setItem('admin_rocket_number', val);
                              localStorage.setItem('permanent_owner_rocket', val);
                            });
                          }}
                          placeholder="019XXXXXXXX"
                          className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-purple-500"
                        />
                      </div>

                      <div>
                        <label className="text-slate-200 font-bold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>টুর্নামেন্ট Upay Personal Number (উপায় নম্বর):</span>
                          <span className="text-[10px] text-amber-400 font-mono">Tournament Wallet Only</span>
                        </label>
                        <input
                          type="text"
                          value={tournamentUpayNumber}
                          onChange={(e) => {
                            const v = e.target.value;
                            setTournamentUpayNumber(v);
                            setUpayNumber(v);
                          }}
                          onBlur={() => {
                            const val = tournamentUpayNumber.trim();
                            if (!val) return;
                            void handlePaymentFieldBlur({ tournamentUpayNumber: val, upayNumber: val }, () => {
                              localStorage.setItem('tournament_upay_number', val);
                              localStorage.setItem('admin_upay_number', val);
                              localStorage.setItem('permanent_owner_upay', val);
                            });
                          }}
                          placeholder="016XXXXXXXX"
                          className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-500"
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center space-x-2 text-cyan-400 font-orbitron font-bold text-sm">
                        <Gem className="w-4 h-4 text-cyan-400" />
                        <span>💎 DIAMOND TOPUP PAYMENT CONFIGURATION (ডায়মন্ড টপআপ পেমেন্ট নম্বর)</span>
                      </div>
                      <span className="px-2.5 py-1 bg-cyan-950/80 border border-cyan-500/40 text-cyan-400 text-[10px] font-bold rounded-lg flex items-center gap-1 font-rajdhani shrink-0">
                        <Check className="w-3 h-3 text-cyan-400" />
                        DIAMOND TOPUP ONLY
                      </span>
                    </div>
                    <p className="text-slate-300">
                      শুধুমাত্র ডায়মন্ড টপআপ ও ডায়মন্ড শপ ওয়ালেট অ্যাড মানির জন্য বিকাশ, নগদ, রকেট ও উপায় পার্সোনাল নম্বর সেভ করুন। (টুর্নামেন্টের নম্বরের সাথে মিলবে না।)
                    </p>

                    <div className="space-y-3 pt-2">
                      <div>
                        <label className="text-slate-200 font-bold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>ডায়মন্ড টপআপ bKash Personal Number (বিকাশ নম্বর):</span>
                          <span className="text-[10px] text-pink-400 font-mono">Diamond Topup Only</span>
                        </label>
                        <input
                          type="text"
                          value={topupBkashNumber}
                          onChange={(e) => {
                            const v = e.target.value;
                            setTopupBkashNumber(v);
                          }}
                          onBlur={() => {
                            const val = topupBkashNumber.trim();
                            if (!val) return;
                            void handlePaymentFieldBlur({ topupBkashNumber: val }, () => {
                              localStorage.setItem('topup_bkash_number', val);
                            });
                          }}
                          placeholder="017XXXXXXXX"
                          className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-pink-500"
                        />
                      </div>

                      <div>
                        <label className="text-slate-200 font-bold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>ডায়মন্ড টপআপ Nagad Personal Number (নগদ নম্বর):</span>
                          <span className="text-[10px] text-orange-400 font-mono">Diamond Topup Only</span>
                        </label>
                        <input
                          type="text"
                          value={topupNagadNumber}
                          onChange={(e) => {
                            const v = e.target.value;
                            setTopupNagadNumber(v);
                          }}
                          onBlur={() => {
                            const val = topupNagadNumber.trim();
                            if (!val) return;
                            void handlePaymentFieldBlur({ topupNagadNumber: val }, () => {
                              localStorage.setItem('topup_nagad_number', val);
                            });
                          }}
                          placeholder="018XXXXXXXX"
                          className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-orange-500"
                        />
                      </div>

                      <div>
                        <label className="text-slate-200 font-bold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>ডায়মন্ড টপআপ Rocket Personal Number (রকেট নম্বর):</span>
                          <span className="text-[10px] text-purple-400 font-mono">Diamond Topup Only</span>
                        </label>
                        <input
                          type="text"
                          value={topupRocketNumber}
                          onChange={(e) => {
                            const v = e.target.value;
                            setTopupRocketNumber(v);
                          }}
                          onBlur={() => {
                            const val = topupRocketNumber.trim();
                            if (!val) return;
                            void handlePaymentFieldBlur({ topupRocketNumber: val }, () => {
                              localStorage.setItem('topup_rocket_number', val);
                            });
                          }}
                          placeholder="019XXXXXXXX"
                          className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-purple-500"
                        />
                      </div>

                      <div>
                        <label className="text-slate-200 font-bold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>ডায়মন্ড টপআপ Upay Personal Number (উপায় নম্বর):</span>
                          <span className="text-[10px] text-amber-400 font-mono">Diamond Topup Only</span>
                        </label>
                        <input
                          type="text"
                          value={topupUpayNumber}
                          onChange={(e) => {
                            const v = e.target.value;
                            setTopupUpayNumber(v);
                          }}
                          onBlur={() => {
                            const val = topupUpayNumber.trim();
                            if (!val) return;
                            void handlePaymentFieldBlur({ topupUpayNumber: val }, () => {
                              localStorage.setItem('topup_upay_number', val);
                            });
                          }}
                          placeholder="016XXXXXXXX"
                          className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-500"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

                  {/* SECTION 1: TOURNAMENT SUPPORT DESK (3 LINKS: TELEGRAM, MESSENGER, WHATSAPP) - TOURNAMENT ONLY */}
                  {panelMode === 'T' && (
                    <div className="bg-slate-950/70 border border-sky-500/30 rounded-2xl p-3.5 space-y-3">
                      <div className="flex items-center justify-between border-b border-sky-500/20 pb-2">
                        <div className="flex items-center gap-2">
                          <span className="p-1.5 rounded-lg bg-sky-500/20 text-sky-400">
                            <MessageSquare className="w-4 h-4" />
                          </span>
                          <div>
                            <h4 className="text-sm font-bold text-sky-300 font-rajdhani">
                              🎮 টুর্নামেন্ট সাপোর্ট ডেস্ক লিঙ্কস (Tournament Support Desk)
                            </h4>
                            <p className="text-[10px] text-slate-400">
                              টুর্নামেন্ট পেজের নিচে ভেসে থাকা সাপোর্ট ডেস্কের জন্য ৩টি লিঙ্ক
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] font-bold text-sky-400 bg-sky-950/80 px-2 py-0.5 rounded border border-sky-500/40">
                          3 CHANNELS
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {/* Tournament Telegram */}
                        <div>
                          <label className="text-xs text-sky-200 font-semibold block mb-1 font-rajdhani flex items-center justify-between">
                            <span>1. টুর্নামেন্ট টেলিগ্রাম লিঙ্ক (Telegram):</span>
                            <span className="text-[10px] text-sky-400 font-mono">বাটনের বামে</span>
                          </label>
                          <input
                            type="text"
                            value={tournamentTelegramLink}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTournamentTelegramLink(val);
                              setTelegramLink(val);
                              localStorage.setItem('tournament_telegram_link', val.trim());
                              localStorage.setItem('admin_telegram_link', val.trim());
                              localStorage.setItem('permanent_owner_telegram', val.trim());
                            }}
                            onBlur={() => {
                              const val = tournamentTelegramLink.trim();
                              localStorage.setItem('tournament_telegram_link', val);
                              localStorage.setItem('admin_telegram_link', val);
                              localStorage.setItem('permanent_owner_telegram', val);
                              if (onUpdateSettings) {
                                onUpdateSettings({ tournamentTelegramLink: val, telegramLink: val });
                              }
                            }}
                            placeholder="https://t.me/bdesportsms"
                            className="w-full bg-slate-900 border border-sky-500/30 rounded-xl px-3 py-2 text-sky-300 font-mono text-xs outline-none focus:border-sky-400"
                          />
                        </div>

                        {/* Tournament Messenger (Middle) */}
                        <div>
                          <label className="text-xs text-blue-200 font-semibold block mb-1 font-rajdhani flex items-center justify-between">
                            <span>2. টুর্নামেন্ট ফেসবুক মেসেঞ্জার লিঙ্ক (Messenger):</span>
                            <span className="text-[10px] text-blue-400 font-mono font-bold">বাটনের মাঝখানে</span>
                          </label>
                          <input
                            type="text"
                            value={tournamentMessengerLink}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTournamentMessengerLink(val);
                              localStorage.setItem('tournament_messenger_link', val.trim());
                            }}
                            onBlur={() => {
                              const val = tournamentMessengerLink.trim();
                              localStorage.setItem('tournament_messenger_link', val);
                              if (onUpdateSettings) {
                                onUpdateSettings({ tournamentMessengerLink: val });
                              }
                            }}
                            placeholder="https://m.me/bdesportsms"
                            className="w-full bg-slate-900 border border-blue-500/30 rounded-xl px-3 py-2 text-blue-300 font-mono text-xs outline-none focus:border-blue-400"
                          />
                        </div>

                        {/* Tournament WhatsApp */}
                        <div>
                          <label className="text-xs text-emerald-200 font-semibold block mb-1 font-rajdhani flex items-center justify-between">
                            <span>3. টুর্নামেন্ট হোয়াটসঅ্যাপ লিঙ্ক / নম্বর (WhatsApp):</span>
                            <span className="text-[10px] text-emerald-400 font-mono">বাটনের ডানে</span>
                          </label>
                          <input
                            type="text"
                            value={tournamentWhatsappLink}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTournamentWhatsappLink(val);
                              localStorage.setItem('tournament_whatsapp_link', val.trim());
                            }}
                            onBlur={() => {
                              const val = tournamentWhatsappLink.trim();
                              localStorage.setItem('tournament_whatsapp_link', val);
                              if (onUpdateSettings) {
                                onUpdateSettings({ tournamentWhatsappLink: val });
                              }
                            }}
                            placeholder="https://wa.me/8801612456053 অথবা 01612456053"
                            className="w-full bg-slate-900 border border-emerald-500/30 rounded-xl px-3 py-2 text-emerald-300 font-mono text-xs outline-none focus:border-emerald-400"
                          />
                        </div>
                      </div>

                      <span className="text-[10px] text-slate-400 block pt-1">
                        💡 এই ৩টি লিঙ্ক শুধুমাত্র টুর্নামেন্ট পেজের ভাসমান হেল্প ডেস্কে কাজ করবে। ডায়মন্ড টপআপ স্ক্রিনে এটি সম্পূর্ণ লুকানো থাকবে।
                      </span>
                    </div>
                  )}

                  {/* SECTION 2: DIAMOND TOPUP SUPPORT LINKS (ISOLATED FOR SHOP SCREEN) - DIAMOND ONLY */}
                  {panelMode === 'D' && (
                    <div className="bg-slate-950/70 border border-amber-500/30 rounded-2xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between border-b border-amber-500/20 pb-2">
                      <div className="flex items-center gap-2">
                        <span className="p-1.5 rounded-lg bg-amber-500/20 text-amber-400">
                          <Gem className="w-4 h-4" />
                        </span>
                        <div>
                          <h4 className="text-sm font-bold text-amber-300 font-rajdhani">
                            💎 ডায়মন্ড টপআপ সাপোর্ট লিঙ্কস (Diamond Topup Support Links)
                          </h4>
                          <p className="text-[10px] text-slate-400">
                            ডায়মন্ড টপআপ পেজের উপরের অ্যাকশন বার বাটনের জন্য আলাদা লিঙ্ক
                          </p>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold text-amber-400 bg-amber-950/80 px-2 py-0.5 rounded border border-amber-500/40">
                        TOPUP EXCLUSIVE
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {/* Topup WhatsApp */}
                      <div>
                        <label className="text-xs text-emerald-200 font-semibold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>ডায়মন্ড টপআপ হোয়াটসঅ্যাপ লিঙ্ক (Topup WhatsApp):</span>
                          <span className="text-[10px] text-emerald-400 font-mono">টপআপ পেজ বাটন</span>
                        </label>
                        <input
                          type="text"
                          value={topupWhatsappLink}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTopupWhatsappLink(val);
                            localStorage.setItem('topup_whatsapp_link', val.trim());
                            localStorage.setItem('admin_whatsapp_link', val.trim());
                            localStorage.setItem('permanent_owner_whatsapp', val.trim());
                          }}
                          onBlur={() => {
                            const val = topupWhatsappLink.trim();
                            localStorage.setItem('topup_whatsapp_link', val);
                            localStorage.setItem('admin_whatsapp_link', val);
                            localStorage.setItem('permanent_owner_whatsapp', val);
                            window.dispatchEvent(new Event('topupSupportUpdated'));
                            if (onUpdateSettings) {
                              onUpdateSettings({ topupWhatsappLink: val });
                            }
                          }}
                          placeholder="https://wa.me/8801612456053"
                          className="w-full bg-slate-900 border border-emerald-500/30 rounded-xl px-3 py-2 text-emerald-300 font-mono text-xs outline-none focus:border-emerald-400"
                        />
                      </div>

                      {/* Topup Messenger */}
                      <div>
                        <label className="text-xs text-blue-200 font-semibold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>ডায়মন্ড টপআপ ফেসবুক মেসেঞ্জার লিঙ্ক (Topup Messenger):</span>
                          <span className="text-[10px] text-blue-400 font-mono">টপআপ পেজ বাটন</span>
                        </label>
                        <input
                          type="text"
                          value={topupMessengerLink}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTopupMessengerLink(val);
                            setSocialSettings((prev) => ({ ...prev, messengerLink: val, messengerLinkAction: val }));
                            localStorage.setItem('topup_messenger_link', val.trim());
                            localStorage.setItem('admin_messenger_link', val.trim());
                            localStorage.setItem('permanent_owner_messenger', val.trim());
                          }}
                          onBlur={() => {
                            const val = topupMessengerLink.trim();
                            localStorage.setItem('topup_messenger_link', val);
                            localStorage.setItem('admin_messenger_link', val);
                            localStorage.setItem('permanent_owner_messenger', val);
                            window.dispatchEvent(new Event('messengerLinkUpdated'));
                            window.dispatchEvent(new Event('topupSupportUpdated'));
                            if (onUpdateSettings) {
                              onUpdateSettings({ topupMessengerLink: val, messengerLink: val });
                            }
                          }}
                          placeholder="https://m.me/yourpage অথবা https://m.me/j/yourmessengergroup"
                          className="w-full bg-slate-900 border border-blue-500/30 rounded-xl px-3 py-2 text-blue-300 font-mono text-xs outline-none focus:border-blue-400"
                        />
                      </div>

                      {/* Topup Telegram */}
                      <div>
                        <label className="text-xs text-sky-200 font-semibold block mb-1 font-rajdhani flex items-center justify-between">
                          <span>ডায়মন্ড টপআপ টেলিগ্রাম লিঙ্ক (Topup Telegram):</span>
                          <span className="text-[10px] text-sky-400 font-mono">টপআপ পেজ বাটন</span>
                        </label>
                        <input
                          type="text"
                          value={topupTelegramLink}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTopupTelegramLink(val);
                            localStorage.setItem('topup_telegram_link', val.trim());
                          }}
                          onBlur={() => {
                            const val = topupTelegramLink.trim();
                            localStorage.setItem('topup_telegram_link', val);
                            window.dispatchEvent(new Event('topupSupportUpdated'));
                            if (onUpdateSettings) {
                              onUpdateSettings({ topupTelegramLink: val });
                            }
                          }}
                          placeholder="https://t.me/bdesportsms"
                          className="w-full bg-slate-900 border border-sky-500/30 rounded-xl px-3 py-2 text-sky-300 font-mono text-xs outline-none focus:border-sky-400"
                        />
                      </div>
                    </div>

                    <span className="text-[10px] text-slate-400 block pt-1">
                      💡 ডায়মন্ড টপআপ পেজের উপরের &apos;WHATSAPP&apos;, &apos;MESSENGER&apos; ও &apos;TELEGRAM&apos; বাটনে এই লিঙ্কগুলো কাজ করবে। এটি টুর্নামেন্ট সাপোর্টের সাথে কখনোই মিশবে না।
                    </span>
                  </div>
                  )}

                  {/* TWO DISTINCT 1-CLICK APK DOWNLOAD LINKS: USER APP & ADMIN PANEL (Only in Tournament Section) */}
                  {panelMode === 'T' && (
                    <div className="space-y-4 pt-2 border-t border-slate-800">
                      {/* 1. USER APP APK DOWNLOAD LINK */}
                      <div className="bg-slate-950/60 border border-emerald-500/30 rounded-2xl p-3.5 space-y-2.5">
                        <label className="text-slate-200 font-bold block font-rajdhani flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-emerald-400 text-xs sm:text-sm">
                            <Download className="w-4 h-4 text-emerald-400" />
                            👤 ইউজার অ্যাপ ১-ক্লিক ডাইরেক্ট APK ডাউনলোড লিঙ্ক (User App Link):
                          </span>
                          <span className="text-[10px] text-emerald-300 font-mono bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-500/40">
                            ইউজারদের জন্য (Users)
                          </span>
                        </label>
                        <div className="space-y-2">
                          <div className="relative w-full">
                            <input
                              type="text"
                              value={apkDownloadUrl}
                              onChange={(e) => {
                                let val = e.target.value;
                                val = val.replace(/^(https?:\/\/)+/i, 'https://');
                                setApkDownloadUrl(val);
                              }}
                              onBlur={() => {
                                let val = apkDownloadUrl.trim().replace(/^(https?:\/\/)+/i, 'https://').replace(/\/filefile+$/, '/file');
                                if (val && val !== 'https://' && val !== 'http://') {
                                  val = getCleanApkDownloadUrl(val);
                                  if (val) {
                                    setApkDownloadUrl(val);
                                    localStorage.setItem('admin_apk_download_url', val);
                                    localStorage.setItem('permanent_owner_apk_url', val);
                                    if (onUpdateSettings) {
                                      onUpdateSettings({ apkDownloadUrl: val });
                                    }
                                  }
                                }
                              }}
                              placeholder="ইউজারদের APK ডাউনলোড লিঙ্ক (Google Drive / MediaFire) এখানে দিন"
                              className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-3 pr-8 py-2.5 text-emerald-300 font-mono text-xs outline-none focus:border-emerald-400"
                            />
                            {apkDownloadUrl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setApkDownloadUrl('');
                                  localStorage.removeItem('admin_apk_download_url');
                                  localStorage.removeItem('permanent_owner_apk_url');
                                  if (onUpdateSettings) {
                                    onUpdateSettings({ apkDownloadUrl: '' });
                                  }
                                  onToast('🗑️ ইউজার APK লিঙ্ক ক্লিয়ার করা হয়েছে!');
                                }}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-400 p-1 text-xs font-bold"
                                title="Clear Link"
                              >
                                ✕
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const text = await navigator.clipboard.readText();
                                  if (text && text.trim()) {
                                    let clean = getCleanApkDownloadUrl(text.trim().replace(/\/filefile+$/, '/file'));
                                    setApkDownloadUrl(clean);
                                    if (clean) {
                                      localStorage.setItem('admin_apk_download_url', clean);
                                      localStorage.setItem('permanent_owner_apk_url', clean);
                                      if (onUpdateSettings) {
                                        onUpdateSettings({ apkDownloadUrl: clean });
                                      }
                                      onToast('📋 ইউজার APK লিঙ্ক পেস্ট ও সেভ হয়েছে!');
                                    } else {
                                      onToast('⚠️ সঠিক APK ডাউনলোড লিঙ্ক পেস্ট করুন!');
                                    }
                                  } else {
                                    onToast('⚠️ ক্লিপবোর্ডে কোনো লিঙ্ক পাওয়া যায়নি!');
                                  }
                                } catch {
                                  onToast('⚠️ বক্সে লং-প্রেস করে Paste করুন!');
                                }
                              }}
                              className="flex-1 py-2 px-3 bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 rounded-xl text-xs font-bold font-rajdhani flex items-center justify-center gap-1.5 cursor-pointer transition"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>পেস্ট করুন</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                let val = apkDownloadUrl.trim().replace(/^(https?:\/\/)+/i, 'https://').replace(/\/filefile+$/, '/file');
                                if (!val || val === 'https://' || val === 'http://') {
                                  val = '';
                                } else {
                                  val = getCleanApkDownloadUrl(val);
                                }
                                setApkDownloadUrl(val);
                                if (val) {
                                  localStorage.setItem('admin_apk_download_url', val);
                                  localStorage.setItem('permanent_owner_apk_url', val);
                                } else {
                                  localStorage.removeItem('admin_apk_download_url');
                                  localStorage.removeItem('permanent_owner_apk_url');
                                }
                                if (onUpdateSettings) {
                                  onUpdateSettings({ apkDownloadUrl: val });
                                }
                                onToast(val ? '✅ ইউজার APK লিঙ্ক সেভ করা হয়েছে!' : 'ℹ️ ইউজার APK লিঙ্ক রিসেট করা হয়েছে।');
                              }}
                              className="flex-1 py-2 px-3.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold font-orbitron flex items-center justify-center gap-1.5 cursor-pointer shadow-md transition"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>সেভ করুন</span>
                            </button>
                          </div>
                        </div>

                        {apkDownloadUrl && apkDownloadUrl.trim() && (
                          <div className="flex justify-between items-center text-[11px] pt-0.5">
                            <span className="text-slate-400 font-bengali">
                              💡 ইউজার অ্যাপের ব্যানার, ফ্লোটিং ইন্সটল ও ১-ক্লিক ডাউনলোডে এই লিঙ্ক কাজ করবে।
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const val = apkDownloadUrl.trim();
                                let directVal = val;
                                if (val.includes('drive.google.com/file/d/')) {
                                  const match = val.match(/\/d\/([a-zA-Z0-9_-]+)/);
                                  if (match && match[1]) {
                                    directVal = `https://drive.google.com/uc?export=download&id=${match[1]}`;
                                  }
                                }
                                window.open(directVal, '_blank');
                                onToast('📥 ইউজার অ্যাপ টেস্ট ডাউনলোড শুরু হয়েছে!');
                              }}
                              className="text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>ইউজার টেস্ট ডাউনলোড</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {/* 2. ADMIN PANEL APK DOWNLOAD LINK */}
                      <div className="bg-slate-950/60 border border-amber-500/40 rounded-2xl p-3.5 space-y-2.5">
                        <label className="text-slate-200 font-bold block font-rajdhani flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-amber-400 text-xs sm:text-sm">
                            <Download className="w-4 h-4 text-amber-400" />
                            👑 অ্যাডমিন প্যানেল ১-ক্লিক ডাইরেক্ট APK ডাউনলোড লিঙ্ক (Admin Panel Link):
                          </span>
                          <span className="text-[10px] text-amber-300 font-mono bg-amber-950/80 px-2 py-0.5 rounded border border-amber-500/40">
                            অ্যাডমিনদের জন্য (Admin App)
                          </span>
                        </label>
                        <div className="space-y-2">
                          <div className="relative w-full">
                            <input
                              type="text"
                              value={adminApkDownloadUrl}
                              onChange={(e) => {
                                let val = e.target.value;
                                val = val.replace(/^(https?:\/\/)+/i, 'https://');
                                setAdminApkDownloadUrl(val);
                              }}
                              onBlur={() => {
                                let val = adminApkDownloadUrl.trim().replace(/^(https?:\/\/)+/i, 'https://').replace(/\/filefile+$/, '/file');
                                if (val && val !== 'https://' && val !== 'http://') {
                                  val = getCleanApkDownloadUrl(val);
                                  if (val) {
                                    setAdminApkDownloadUrl(val);
                                    localStorage.setItem('admin_panel_apk_url', val);
                                    localStorage.setItem('permanent_owner_admin_apk_url', val);
                                    if (onUpdateSettings) {
                                      onUpdateSettings({ adminApkDownloadUrl: val });
                                    }
                                  }
                                }
                              }}
                              placeholder="অ্যাডমিন প্যানেল APK ডাউনলোড লিঙ্ক (WebIntoApp / Drive) এখানে দিন"
                              className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-3 pr-8 py-2.5 text-amber-300 font-mono text-xs outline-none focus:border-amber-400"
                            />
                            {adminApkDownloadUrl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdminApkDownloadUrl('');
                                  localStorage.removeItem('admin_panel_apk_url');
                                  localStorage.removeItem('permanent_owner_admin_apk_url');
                                  if (onUpdateSettings) {
                                    onUpdateSettings({ adminApkDownloadUrl: '' });
                                  }
                                  onToast('🗑️ অ্যাডমিন APK লিঙ্ক ক্লিয়ার করা হয়েছে!');
                                }}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-400 p-1 text-xs font-bold"
                                title="Clear Link"
                              >
                                ✕
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const text = await navigator.clipboard.readText();
                                  if (text && text.trim()) {
                                    let clean = getCleanApkDownloadUrl(text.trim().replace(/\/filefile+$/, '/file'));
                                    setAdminApkDownloadUrl(clean);
                                    if (clean) {
                                      localStorage.setItem('admin_panel_apk_url', clean);
                                      localStorage.setItem('permanent_owner_admin_apk_url', clean);
                                      if (onUpdateSettings) {
                                        onUpdateSettings({ adminApkDownloadUrl: clean });
                                      }
                                      onToast('📋 অ্যাডমিন APK লিঙ্ক পেস্ট ও সেভ হয়েছে!');
                                    } else {
                                      onToast('⚠️ সঠিক APK ডাউনলোড লিঙ্ক পেস্ট করুন!');
                                    }
                                  } else {
                                    onToast('⚠️ ক্লিপবোর্ডে কোনো লিঙ্ক পাওয়া যায়নি!');
                                  }
                                } catch {
                                  onToast('⚠️ বক্সে লং-প্রেস করে Paste করুন!');
                                }
                              }}
                              className="flex-1 py-2 px-3 bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 rounded-xl text-xs font-bold font-rajdhani flex items-center justify-center gap-1.5 cursor-pointer transition"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>পেস্ট করুন</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                let val = adminApkDownloadUrl.trim().replace(/^(https?:\/\/)+/i, 'https://').replace(/\/filefile+$/, '/file');
                                if (!val || val === 'https://' || val === 'http://') {
                                  val = '';
                                } else {
                                  val = getCleanApkDownloadUrl(val);
                                }
                                setAdminApkDownloadUrl(val);
                                if (val) {
                                  localStorage.setItem('admin_panel_apk_url', val);
                                  localStorage.setItem('permanent_owner_admin_apk_url', val);
                                } else {
                                  localStorage.removeItem('admin_panel_apk_url');
                                  localStorage.removeItem('permanent_owner_admin_apk_url');
                                }
                                if (onUpdateSettings) {
                                  onUpdateSettings({ adminApkDownloadUrl: val });
                                }
                                onToast(val ? '✅ অ্যাডমিন APK লিঙ্ক সেভ করা হয়েছে!' : 'ℹ️ অ্যাডমিন APK লিঙ্ক রিসেট করা হয়েছে।');
                              }}
                              className="flex-1 py-2 px-3.5 bg-amber-600 hover:bg-amber-500 text-slate-950 font-black rounded-xl text-xs font-orbitron flex items-center justify-center gap-1.5 cursor-pointer shadow-md transition"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>সেভ করুন</span>
                            </button>
                          </div>
                        </div>

                        {adminApkDownloadUrl && adminApkDownloadUrl.trim() && (
                          <div className="flex justify-between items-center text-[11px] pt-0.5">
                            <span className="text-slate-400 font-bengali">
                              💡 অ্যাডমিন স্ক্রিনের &apos;১-ক্লিকে সরাসরি অ্যাডমিন APK ডাউনলোড&apos; বাটনে এই ফাইলটি নামবে।
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                triggerApkDownload(adminApkDownloadUrl);
                                onToast('📥 অ্যাডমিন অ্যাপ টেস্ট ডাউনলোড শুরু হয়েছে!');
                              }}
                              className="text-amber-400 hover:text-amber-300 font-bold flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>অ্যাডমিন টেস্ট ডাউনলোড</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Deposit Approval Mode Settings */}
                  <div className="bg-slate-900 border border-amber-500/30 rounded-xl p-3.5 space-y-3">
                    <label className="text-amber-300 font-bold block font-rajdhani flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4 text-amber-400" />
                        DEPOSIT APPROVAL MODE (ডিপোজিট এপ্রুভাল মোড):
                      </span>
                      <span className="text-[10px] text-emerald-400 font-mono font-bold">
                        {(settings?.depositMode || 'admin_review') === 'admin_review' ? '🛡️ ADMIN REVIEW (SAFE)' : '⚡ AUTO SMS VERIFY'}
                      </span>
                    </label>
                    <p className="text-[11px] text-slate-300 font-bengali leading-relaxed">
                      <strong>এডমিন রিভিউ মোড (Admin Review):</strong> ইউজার ডিপোজিট রিকোয়েস্ট পাঠালে তা পেন্ডিং থাকবে। আপনি ট্রানজেকশন আইডি (TrxID) মিলিয়ে অনুমোদন দিলেই ওয়ালেটে টাকা যোগ হবে।<br/>
                      <strong>অটো SMS ভেরিফিকেশন (Instant Auto):</strong> আপনার ফোনের আসা বিকাশ/নগদ/রকেট পেমেন্ট SMS ওয়েবহুকের মাধ্যমে সার্ভারে আসলে ইউজারের TrxID + প্রেরক নম্বর + টাকার পরিমাণ মিলিয়ে ১ সেকেন্ডে অটো-অ্যাপ্রুভ হবে (ভুল নম্বর বা ডুপ্লিকেট TrxID ব্লক হবে)।
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
                      <button
                        type="button"
                        disabled={updatingDepositMode}
                        onClick={async () => {
                          if (!onUpdateSettings || updatingDepositMode) return;
                          setUpdatingDepositMode(true);
                          try {
                            const ok = await onUpdateSettings({ depositMode: 'admin_review' });
                            if (ok !== false) {
                              onToast('✅ Deposit Mode set to Admin Review (Safe)');
                            }
                          } finally {
                            setUpdatingDepositMode(false);
                          }
                        }}
                        className={`py-2.5 px-3 rounded-xl border text-left font-bold cursor-pointer transition disabled:opacity-60 ${
                          (settings?.depositMode || 'admin_review') === 'admin_review'
                            ? 'bg-emerald-950/80 border-emerald-500 text-emerald-300 shadow-sm'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <span className="font-orbitron text-xs block">🛡️ Admin Review Mode (Safe)</span>
                        <span className="text-[10px] opacity-80 block font-normal font-bengali">এডমিন TrxID যাচাই করে টাকা যোগ করবেন</span>
                      </button>

                      <button
                        type="button"
                        disabled={updatingDepositMode}
                        onClick={async () => {
                          if (!onUpdateSettings || updatingDepositMode) return;
                          setUpdatingDepositMode(true);
                          try {
                            const ok = await onUpdateSettings({ depositMode: 'instant' });
                            if (ok !== false) {
                              onToast('⚡ Deposit Mode set to Auto SMS Verification');
                            }
                          } finally {
                            setUpdatingDepositMode(false);
                          }
                        }}
                        className={`py-2.5 px-3 rounded-xl border text-left font-bold cursor-pointer transition disabled:opacity-60 ${
                          settings?.depositMode === 'instant'
                            ? 'bg-amber-950/80 border-amber-500 text-amber-300 shadow-sm'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <span className="font-orbitron text-xs block">⚡ Instant Auto SMS Verify</span>
                        <span className="text-[10px] opacity-80 block font-normal font-bengali">SMS মিলে গেলে ১ সেকেন্ডে অটো ব্যালেন্স যোগ হবে</span>
                      </button>
                    </div>

                    {/* Real MFS SMS Webhook Setup & Inbox Panel */}
                    <div className="mt-3 p-3 rounded-xl bg-slate-950/90 border border-cyan-500/30 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-cyan-300 font-rajdhani flex items-center gap-1.5">
                          <Zap className="w-3.5 h-3.5 text-cyan-400" />
                          REAL SMS AUTO-VERIFICATION WEBHOOK (bKash / Nagad / Rocket)
                        </span>
                        <button
                          type="button"
                          onClick={loadMfsSmsData}
                          disabled={mfsSmsLoading}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] text-cyan-300 font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className={`w-3 h-3 ${mfsSmsLoading ? 'animate-spin' : ''}`} />
                          <span>Refresh SMS Log</span>
                        </button>
                      </div>

                      <div className="space-y-1.5 text-[11px]">
                        <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900 border border-slate-800">
                          <div className="min-w-0">
                            <span className="text-[10px] text-slate-400 block font-mono">Webhook POST URL:</span>
                            <code className="text-cyan-300 font-mono text-[11px] break-all">
                              {`${getBaseApiUrl() || (typeof window !== 'undefined' ? window.location.origin : '')}/api/mfs/sms-webhook`}
                            </code>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const url = `${getBaseApiUrl() || (typeof window !== 'undefined' ? window.location.origin : '')}/api/mfs/sms-webhook`;
                              navigator.clipboard.writeText(url);
                              onToast('📋 Webhook URL কপি হয়েছে!');
                            }}
                            className="px-2.5 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 text-[10px] font-bold shrink-0 cursor-pointer"
                          >
                            Copy URL
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-900 border border-slate-800">
                          <div className="min-w-0">
                            <span className="text-[10px] text-slate-400 block font-mono">Header: X-Webhook-Secret</span>
                            <code className="text-amber-300 font-mono text-[11px] break-all">
                              {mfsWebhookSecret
                                ? showMfsWebhookSecret
                                  ? mfsWebhookSecret
                                  : `${mfsWebhookSecret.slice(0, 10)}••••••••••••`
                                : 'Loading...'}
                            </code>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setShowMfsWebhookSecret((v) => !v)}
                              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold cursor-pointer"
                            >
                              {showMfsWebhookSecret ? 'Hide' : 'Show'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (!mfsWebhookSecret) return;
                                navigator.clipboard.writeText(mfsWebhookSecret);
                                onToast('🔑 Webhook Secret কপি হয়েছে!');
                              }}
                              className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[10px] font-bold cursor-pointer"
                            >
                              Copy
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await rotateMfsWebhookSecretRemote();
                                if (res.success && res.webhookSecret) {
                                  setMfsWebhookSecret(res.webhookSecret);
                                  onToast('🔄 নতুন Webhook Secret তৈরি হয়েছে!');
                                }
                              }}
                              className="px-2 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-[10px] font-bold cursor-pointer"
                            >
                              Rotate
                            </button>
                          </div>
                        </div>
                      </div>

                      <p className="text-[10px] text-slate-400 font-bengali leading-relaxed">
                        📱 আপনার বিকাশ/নগদ/রকেট সিম থাকা ফোনে যেকোনো <strong>SMS Forwarder</strong> অ্যাপে উপরের Webhook URL এবং <code className="text-amber-300">X-Webhook-Secret</code> হেডার দিয়ে JSON <code className="text-cyan-300">{`{"message":"%message%","from":"%from%"}`}</code> পাঠালেই অটো-ভেরিফিকেশন কাজ করবে। নিচে চাইলে আসল পেমেন্ট SMS পেস্ট করেও তাৎক্ষণিক ইনবক্সে যোগ করতে পারবেন:
                      </p>

                      {/* Paste Real SMS Quick Verifier */}
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={manualSmsText}
                          onChange={(e) => setManualSmsText(e.target.value)}
                          placeholder="যেমন: You have received Tk 100.00 from 01712345679... TrxID BKS9A8B7C6"
                          className="flex-1 px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white font-mono placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                        />
                        <button
                          type="button"
                          disabled={mfsSmsSubmitting || !manualSmsText.trim()}
                          onClick={async () => {
                            if (!manualSmsText.trim() || mfsSmsSubmitting) return;
                            setMfsSmsSubmitting(true);
                            try {
                              const res = await submitMfsSmsRemote({
                                message: manualSmsText.trim(),
                                device: 'Admin Manual SMS Input',
                              });
                              if (!res.success) {
                                onToast(`❌ ${res.error || 'SMS পার্স করা যায়নি'}`);
                              } else if (res.autoMatchedTransaction) {
                                onToast(`⚡ ম্যাচ সফল! TrxID ${res.record?.trxId} পেন্ডিং ডিপোজিট অটো-অ্যাপ্রুভ হয়েছে!`);
                                setManualSmsText('');
                                await loadMfsSmsData();
                              } else if (res.mismatchDetected) {
                                onToast(`⚠️ অমিল পাওয়া গেছে: ${res.mismatchDetected}`);
                                setManualSmsText('');
                                await loadMfsSmsData();
                              } else {
                                onToast(`✅ SMS সংরক্ষিত হয়েছে (TrxID: ${res.record?.trxId}, ৳${res.record?.amount})`);
                                setManualSmsText('');
                                await loadMfsSmsData();
                              }
                            } finally {
                              setMfsSmsSubmitting(false);
                            }
                          }}
                          className="px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold font-bengali shrink-0 cursor-pointer"
                        >
                          {mfsSmsSubmitting ? 'যাচাই হচ্ছে...' : '📩 SMS যোগ ও ম্যাচ করুন'}
                        </button>
                      </div>

                      {/* Recent SMS Inbox Log */}
                      {mfsSmsRecords.length > 0 && (
                        <div className="space-y-1.5 max-h-40 overflow-y-auto pt-1">
                          {mfsSmsRecords.slice(0, 8).map((rec) => (
                            <div
                              key={rec.id}
                              className="p-2 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2 text-[11px] font-mono"
                            >
                              <div className="min-w-0">
                                <span className="text-cyan-300 font-bold">{rec.method}</span>{' '}
                                <span className="text-emerald-300 font-bold">৳{rec.amount}</span>{' '}
                                <span className="text-slate-300">TrxID: {rec.trxId}</span>
                                {rec.senderNumber && (
                                  <span className="text-slate-400 block text-[10px]">From: {rec.senderNumber}</span>
                                )}
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                  rec.status === 'matched'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-amber-500/20 text-amber-300'
                                }`}
                              >
                                {rec.status === 'matched' ? '✅ MATCHED' : '⏳ READY'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Change Admin PIN Section */}
                  <div className="bg-slate-900 border border-amber-500/30 rounded-xl p-3.5 space-y-2.5">
                    <label className="text-amber-300 font-bold block font-rajdhani flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <Key className="w-4 h-4 text-amber-400" />
                        Change Owner Secret PIN (অ্যাডমিন পিন পরিবর্তন):
                      </span>
                      <span className="text-[10px] text-amber-400/80 font-mono">Current: •••• (Server Protected)</span>
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newPinInput}
                        onChange={(e) => setNewPinInput(e.target.value)}
                        placeholder="নতুন ৪-৮ ডিজিটের পিন লিখুন"
                        className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-amber-300 font-mono outline-none focus:border-amber-400 text-xs"
                      />
                      <button
                        onClick={handleChangePin}
                        type="button"
                        className="px-4 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-bold rounded-xl text-xs font-orbitron shadow cursor-pointer transition"
                      >
                        SET PIN
                      </button>
                    </div>
                    <span className="text-[10px] text-slate-400 block">
                      পিন পরিবর্তন করলে পরবর্তী সময়ে এই নতুন পিন ছাড়া অ্যাডমিন প্যানেলে আর কেউ ঢুকতে পারবে না।
                    </span>
                  </div>

                  {/* Mode-wise Match Completion Timer Settings (Tournament Panel Only) */}
                  {panelMode === 'T' && (
                    <div className="bg-slate-900 border border-cyan-500/30 rounded-xl p-4 space-y-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                        <div>
                          <h4 className="text-cyan-300 font-bold font-orbitron flex items-center gap-1.5 text-xs">
                            <Clock className="w-4 h-4 text-cyan-400" />
                            <span>MATCH COMPLETION TIMER (মোড অনুযায়ী ম্যাচ সময়কাল)</span>
                          </h4>
                          <p className="text-[11px] text-slate-400 font-bengali mt-0.5">
                            ম্যাচ শুরু হওয়ার পর এই নির্ধারিত আনুমানিক সময়কাল শেষে স্বয়ংক্রিয়ভাবে Result Submission চালু হবে। চলমান ম্যাচের লকড সময়কাল অপরিবর্তিত থাকে।
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (onUpdateSettings) {
                              onUpdateSettings({ matchDurations });
                            }
                            onToast('⏱️ ম্যাচ সময়কাল সেটিংস সফলভাবে সেভ করা হয়েছে!');
                          }}
                          className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-black font-rajdhani rounded-lg cursor-pointer transition"
                        >
                          Save Timers
                        </button>
                      </div>

                      {/* Default Mode Durations */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div>
                          <label className="text-slate-300 font-bold block mb-1 text-[11px]">
                            BR Default (Min)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={240}
                            value={matchDurations.brDefaultMinutes}
                            onChange={(e) =>
                              setMatchDurations({
                                ...matchDurations,
                                brDefaultMinutes: Math.max(1, Math.min(240, Number(e.target.value) || 1)),
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-slate-300 font-bold block mb-1 text-[11px]">
                            Clash Squad Default (Min)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={240}
                            value={matchDurations.csDefaultMinutes}
                            onChange={(e) =>
                              setMatchDurations({
                                ...matchDurations,
                                csDefaultMinutes: Math.max(1, Math.min(240, Number(e.target.value) || 1)),
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-slate-300 font-bold block mb-1 text-[11px]">
                            Lone Wolf Default (Min)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={240}
                            value={matchDurations.loneWolfDefaultMinutes}
                            onChange={(e) =>
                              setMatchDurations({
                                ...matchDurations,
                                loneWolfDefaultMinutes: Math.max(1, Math.min(240, Number(e.target.value) || 1)),
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-amber-300 font-bold block mb-1 text-[11px]">
                            Evidence Deadline (Min)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={240}
                            value={matchDurations.evidenceDeadlineMinutes}
                            onChange={(e) =>
                              setMatchDurations({
                                ...matchDurations,
                                evidenceDeadlineMinutes: Math.max(1, Math.min(240, Number(e.target.value) || 1)),
                              })
                            }
                            className="w-full bg-slate-950 border border-amber-500/40 rounded-lg px-2.5 py-1.5 text-amber-300 font-mono"
                          />
                        </div>
                      </div>

                      {/* BR Map Overrides */}
                      <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                        <span className="text-[11px] font-bold text-slate-300 block font-rajdhani">
                          🗺️ BR Map Overrides (খালি রাখলে BR Default ব্যবহার হবে):
                        </span>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                          {(['Bermuda', 'Purgatory', 'Kalahari', 'Alpine', 'Nexterra'] as const).map((mapKey) => (
                            <div key={mapKey}>
                              <label className="text-[10px] text-slate-400 block mb-0.5">{mapKey}</label>
                              <input
                                type="number"
                                min={1}
                                max={240}
                                placeholder={`${matchDurations.brDefaultMinutes}m`}
                                value={matchDurations.brMapOverrides?.[mapKey] ?? ''}
                                onChange={(e) => {
                                  const nextOverrides = { ...(matchDurations.brMapOverrides || {}) };
                                  const val = e.target.value.trim();
                                  if (!val) {
                                    delete nextOverrides[mapKey];
                                  } else {
                                    nextOverrides[mapKey] = Math.max(1, Math.min(240, Number(val)));
                                  }
                                  setMatchDurations({ ...matchDurations, brMapOverrides: nextOverrides });
                                }}
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-white font-mono text-xs"
                              />
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* CS & Lone Wolf Format Overrides */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                          <span className="text-[11px] font-bold text-slate-300 block font-rajdhani">
                            ⚔️ Clash Squad Format Overrides:
                          </span>
                          <div className="grid grid-cols-3 gap-2">
                            {(['1v1', '2v2', '4v4'] as const).map((fmt) => (
                              <div key={fmt}>
                                <label className="text-[10px] text-slate-400 block mb-0.5">{fmt}</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={240}
                                  placeholder={`${matchDurations.csDefaultMinutes}m`}
                                  value={matchDurations.csFormatOverrides?.[fmt] ?? ''}
                                  onChange={(e) => {
                                    const nextOverrides = { ...(matchDurations.csFormatOverrides || {}) };
                                    const val = e.target.value.trim();
                                    if (!val) {
                                      delete nextOverrides[fmt];
                                    } else {
                                      nextOverrides[fmt] = Math.max(1, Math.min(240, Number(val)));
                                    }
                                    setMatchDurations({ ...matchDurations, csFormatOverrides: nextOverrides });
                                  }}
                                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-white font-mono text-xs"
                                />
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                          <span className="text-[11px] font-bold text-slate-300 block font-rajdhani">
                            🐺 Lone Wolf Format Overrides:
                          </span>
                          <div className="grid grid-cols-2 gap-2">
                            {(['1v1', '2v2'] as const).map((fmt) => (
                              <div key={fmt}>
                                <label className="text-[10px] text-slate-400 block mb-0.5">{fmt}</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={240}
                                  placeholder={`${matchDurations.loneWolfDefaultMinutes}m`}
                                  value={matchDurations.loneWolfFormatOverrides?.[fmt] ?? ''}
                                  onChange={(e) => {
                                    const nextOverrides = { ...(matchDurations.loneWolfFormatOverrides || {}) };
                                    const val = e.target.value.trim();
                                    if (!val) {
                                      delete nextOverrides[fmt];
                                    } else {
                                      nextOverrides[fmt] = Math.max(1, Math.min(240, Number(val)));
                                    }
                                    setMatchDurations({ ...matchDurations, loneWolfFormatOverrides: nextOverrides });
                                  }}
                                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-white font-mono text-xs"
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isSavingSettings}
                    onClick={handleSaveSettings}
                    className="w-full py-3.5 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-black font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition border border-emerald-400/50 active:scale-[0.99]"
                  >
                    <Save className="w-4 h-4" />
                    <span>
                      {isSavingSettings
                        ? '⏳ SAVING TO SERVER...'
                        : '🔒 SAVE & LOCK ALL NUMBERS & LINKS (স্থায়ীভাবে সেভ করুন)'}
                    </span>
                  </button>
              </div>
          )}

          {/* TAB: PUSH NOTIFICATIONS BROADCAST */}
          {activeTab === 'push_notifications' && (
            <div className="space-y-4">
              <div className="bg-slate-950/90 border-2 border-amber-500/40 rounded-3xl p-4 sm:p-5 shadow-2xl space-y-4">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-400 to-yellow-500 flex items-center justify-center text-slate-950 shadow-md">
                      <Radio className="w-6 h-6 stroke-[2.5]" />
                    </div>
                    <div>
                      <h4 className="text-base font-black font-orbitron text-amber-400 flex flex-wrap items-center gap-2">
                        PUSH NOTIFICATION SYSTEM
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const nextState = !pushSystemActive;
                            setPushSystemActive(nextState);
                            try {
                              localStorage.setItem('admin_push_system_active', nextState ? 'true' : 'false');
                            } catch {}
                            if (!nextState && autoPushActive) {
                              setAutoPushActive(false);
                              const updatedConfig = {
                                enabled: false,
                                intervalMinutes: autoPushInterval,
                                title: pushTitle,
                                message: pushMessage,
                                category: pushCategory,
                                linkTab: pushLinkTab,
                                lastUpdated: new Date().toISOString(),
                              };
                              try {
                                localStorage.setItem('admin_auto_push_config', JSON.stringify(updatedConfig));
                              } catch {}
                              if (onUpdateSettings) {
                                onUpdateSettings({ autoPushConfig: updatedConfig });
                              }
                            }
                            onToast(nextState ? '✅ পুশ নোটিফিকেশন সিস্টেম চালু (ACTIVE) করা হয়েছে!' : '⏸️ পুশ নোটিফিকেশন সিস্টেম সাময়িকভাবে বন্ধ (INACTIVE) করা হয়েছে।');
                          }}
                          className={`px-3 py-1 rounded-full border text-xs font-bold font-rajdhani flex items-center gap-1.5 cursor-pointer transition select-none active:scale-95 shadow-xs ${
                            pushSystemActive
                              ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 hover:bg-emerald-500/35 ring-1 ring-emerald-400/40'
                              : 'bg-rose-500/20 border-rose-500/50 text-rose-300 hover:bg-rose-500/30 ring-1 ring-rose-400/30'
                          }`}
                          title="ক্লিক করে চালু বা বন্ধ করুন"
                        >
                          {pushSystemActive ? (
                            <>
                              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-sm shadow-emerald-400" />
                              <span>ACTIVE (চালু)</span>
                            </>
                          ) : (
                            <>
                              <span className="w-2.5 h-2.5 rounded-full bg-rose-400" />
                              <span>INACTIVE (বন্ধ)</span>
                            </>
                          )}
                        </button>
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-[10px] font-bold font-rajdhani flex items-center gap-1">
                          <Users className="w-3 h-3" />
                          {pushSubCount} ACTIVE SUBSCRIBERS
                        </span>
                      </h4>
                      <p className="text-xs text-slate-300 font-bengali">
                        ইউজারদের ফোনের নোটিফিকেশন বারে ডায়মন্ড ও টুর্নামেন্টের নোটিফিকেশন পাঠান ও টাইম শিডিউল করুন
                      </p>

                      <div className="flex flex-wrap gap-2 mt-3">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              onToast('🔄 টেস্ট নোটিফিকেশন পাঠানো হচ্ছে...');

                              let sentOverWebPush = false;
                              if ('serviceWorker' in navigator) {
                                try {
                                  let reg = await navigator.serviceWorker.getRegistration();
                                  if (!reg) {
                                    reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
                                  }
                                  let sub = await reg.pushManager.getSubscription();
                                  if (!sub) {
                                    await registerWebPushSubscription();
                                    sub = await reg.pushManager.getSubscription();
                                  }
                                  
                                  if (sub) {
                                    const testRes = await fetch(`${getBaseApiUrl()}/api/push/test`, {
                                      method: 'POST',
                                      headers: { 
                                        'Content-Type': 'application/json',
                                        'Authorization': `Bearer ${getAdminToken() || ''}`
                                      },
                                      body: JSON.stringify({ subscription: sub })
                                    });
                                    if (testRes.ok) {
                                      sentOverWebPush = true;
                                    }
                                  }
                                } catch (pushErr) {
                                  console.warn('Web push test error, falling back to direct notification:', pushErr);
                                }
                              }

                              // Fallback direct device notification ONLY if Web Push test endpoint did not already deliver
                              if (!sentOverWebPush) {
                                await sendSystemDeviceNotification(
                                  'BD ESPORTS MS - TEST 🚀',
                                  'আপনার ফোনে পুশ নোটিফিকেশন সফলভাবে কাজ করছে!',
                                  `test-${Date.now()}`,
                                  'play',
                                  { allowInAdmin: true }
                                );
                              }

                              onToast('🚀 টেস্ট নোটিফিকেশন আপনার ফোনে পাঠানো হয়েছে! স্ট্যাটাস বার চেক করুন।');
                            } catch (e) {
                              console.error(e);
                              onToast('❌ একটি ত্রুটি হয়েছে। আবার চেষ্টা করুন।');
                            }
                          }}
                          className="py-1.5 px-3 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 text-[10px] font-bold rounded-lg border border-amber-500/30 transition flex items-center gap-1.5 cursor-pointer"
                        >
                          <Zap className="w-3 h-3 animate-pulse" />
                          TEST MY DEVICE (আমার ফোনে চেক করুন)
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 1. TOP CATEGORY SELECTION BUTTONS (ডায়মন্ড টপআপ ও টুর্নামেন্ট আলাদা নোটিফিকেশন) */}
                <div>
                  <label className="text-xs font-bold text-amber-300 block mb-2 font-rajdhani uppercase tracking-wider flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-amber-400" />
                    <span>১. নোটিফিকেশনের ধরণ ও গন্তব্য স্ক্রিন সিলেক্ট করুন:</span>
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPushCategory('offer');
                        setPushLinkTab('shop');
                        setPushTitle('💎 ইনস্ট্যান্ট ডায়মন্ড টপআপ ও অফার!');
                        setPushMessage('২ সেকেন্ডে অটো ডেলিভারি! এখনই ডায়মন্ড টপআপ করুন ও অফার বুঝে নিন।');
                        onToast('💎 ডায়মন্ড টপআপ নোটিফিকেশন মোড সিলেক্ট করা হয়েছে!');
                      }}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                        pushLinkTab === 'shop'
                          ? 'bg-gradient-to-br from-amber-500/20 to-yellow-500/10 border-amber-400 text-amber-300 shadow-md ring-2 ring-amber-400/40'
                          : 'bg-slate-900 hover:bg-slate-850 border-slate-800 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-lg">💎</span>
                        <span className="text-[9px] bg-amber-400/20 border border-amber-400/50 text-amber-300 px-1.5 py-0.5 rounded-md font-mono">
                          SHOP TAB
                        </span>
                      </div>
                      <span className="font-bold text-xs font-bengali text-amber-300">
                        ডায়মন্ড টপআপ & অফার
                      </span>
                      <span className="text-[10px] text-slate-400 font-bengali mt-0.5">
                        সরাসরি টপআপ অপশনে যাবে
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPushCategory('match');
                        setPushLinkTab('play');
                        setPushTitle('🎮 নতুন টুর্নামেন্ট ম্যাচ অ্যাড করা হয়েছে!');
                        setPushMessage('ফ্রি ফায়ার টুর্নামেন্ট লাইভ! এখনই স্লট বুক করে গেমে অংশ নিন।');
                        onToast('🎮 টুর্নামেন্ট নোটিফিকেশন মোড সিলেক্ট করা হয়েছে!');
                      }}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                        pushLinkTab === 'play'
                          ? 'bg-gradient-to-br from-emerald-500/20 to-teal-500/10 border-emerald-400 text-emerald-300 shadow-md ring-2 ring-emerald-400/40'
                          : 'bg-slate-900 hover:bg-slate-850 border-slate-800 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-lg">🎮</span>
                        <span className="text-[9px] bg-emerald-400/20 border border-emerald-400/50 text-emerald-300 px-1.5 py-0.5 rounded-md font-mono">
                          PLAY TAB
                        </span>
                      </div>
                      <span className="font-bold text-xs font-bengali text-emerald-300">
                        টুর্নামেন্ট ম্যাচ এলার্ট
                      </span>
                      <span className="text-[10px] text-slate-400 font-bengali mt-0.5">
                        সরাসরি ম্যাচ লিস্টে যাবে
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPushCategory('room');
                        setPushLinkTab('my_matches');
                        setPushTitle('🔑 রুম আইডি ও পাসওয়ার্ড দেওয়া হয়েছে!');
                        setPushMessage('My Matches অপশনে ক্লিক করে দ্রুত রুম আইডি ও পাসওয়ার্ড নিয়ে গেমে ঢুকুন!');
                        onToast('🔑 রুম কোড নোটিফিকেশন মোড সিলেক্ট করা হয়েছে!');
                      }}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                        pushLinkTab === 'my_matches'
                          ? 'bg-gradient-to-br from-blue-500/20 to-indigo-500/10 border-blue-400 text-blue-300 shadow-md ring-2 ring-blue-400/40'
                          : 'bg-slate-900 hover:bg-slate-850 border-slate-800 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-lg">🔑</span>
                        <span className="text-[9px] bg-blue-400/20 border border-blue-400/50 text-blue-300 px-1.5 py-0.5 rounded-md font-mono">
                          MY MATCHES
                        </span>
                      </div>
                      <span className="font-bold text-xs font-bengali text-blue-300">
                        রুম কোড ও পাসওয়ার্ড
                      </span>
                      <span className="text-[10px] text-slate-400 font-bengali mt-0.5">
                        সরাসরি আমার ম্যাচে যাবে
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPushCategory('system');
                        setPushLinkTab('profile');
                        setPushTitle('📢 বিডি স্পোর্টস নোটিশ & আপডেট!');
                        setPushMessage('সকল ইউজারদের জন্য নতুন আপডেট এসেছে! বিস্তারিত দেখতে চেক করুন।');
                        onToast('📢 সিস্টেম নোটিশ মোড সিলেক্ট করা হয়েছে!');
                      }}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                        pushLinkTab === 'profile'
                          ? 'bg-gradient-to-br from-purple-500/20 to-pink-500/10 border-purple-400 text-purple-300 shadow-md ring-2 ring-purple-400/40'
                          : 'bg-slate-900 hover:bg-slate-850 border-slate-800 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-lg">📢</span>
                        <span className="text-[9px] bg-purple-400/20 border border-purple-400/50 text-purple-300 px-1.5 py-0.5 rounded-md font-mono">
                          NOTICE
                        </span>
                      </div>
                      <span className="font-bold text-xs font-bengali text-purple-300">
                        সাধারণ সিস্টেম নোটিশ
                      </span>
                      <span className="text-[10px] text-slate-400 font-bengali mt-0.5">
                        সাধারণ আপডেট নোটিশ
                      </span>
                    </button>
                  </div>
                </div>

                {/* 2. SEND MODE & TIME SCHEDULER (টাইম সেট করে রাখার অপশন) */}
                <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <label className="text-xs font-bold text-amber-300 block font-rajdhani uppercase tracking-wider flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-amber-400" />
                    <span>২. নোটিফিকেশন পাঠানোর সময় ও শিডিউল (Timing Strategy):</span>
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setPushSendMode('instant')}
                      className={`p-2.5 rounded-xl border font-bold text-xs font-rajdhani flex items-center justify-center gap-2 cursor-pointer transition ${
                        pushSendMode === 'instant'
                          ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-md'
                          : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                      }`}
                    >
                      <Send className="w-4 h-4" />
                      <span>⚡ INSTANT (এখনই পাঠান)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPushSendMode('schedule')}
                      className={`p-2.5 rounded-xl border font-bold text-xs font-rajdhani flex items-center justify-center gap-2 cursor-pointer transition ${
                        pushSendMode === 'schedule'
                          ? 'bg-cyan-500 text-slate-950 border-cyan-300 shadow-md'
                          : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                      }`}
                    >
                      <Clock className="w-4 h-4" />
                      <span>⏰ SCHEDULE (টাইম সেট করুন)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPushSendMode('repeat')}
                      className={`p-2.5 rounded-xl border font-bold text-xs font-rajdhani flex items-center justify-center gap-2 cursor-pointer transition ${
                        pushSendMode === 'repeat'
                          ? 'bg-emerald-500 text-slate-950 border-emerald-300 shadow-md'
                          : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                      }`}
                    >
                      <BellRing className="w-4 h-4" />
                      <span>🔁 REPEAT (অটো পুনরাবৃত্তি)</span>
                    </button>
                  </div>

                  {/* SCHEDULE TIME INPUT UI */}
                  {pushSendMode === 'schedule' && (
                    <div className="bg-slate-950/90 border border-cyan-500/40 rounded-xl p-3 space-y-2 animate-in fade-in">
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                        <label className="text-xs text-cyan-300 font-bold font-rajdhani">
                          📅 নির্দিষ্ট তারিখ ও সময় সেট করুন (Select Date & Time):
                        </label>
                        <input
                          type="datetime-local"
                          value={scheduledDateTime}
                          onChange={(e) => setScheduledDateTime(e.target.value)}
                          className="bg-slate-900 border border-cyan-500/60 text-white rounded-lg px-3 py-1.5 text-xs font-mono outline-none focus:border-cyan-300"
                        />
                      </div>

                      {/* Quick Time Shortcut Buttons */}
                      <div className="flex items-center gap-1.5 flex-wrap pt-1 text-xs">
                        <span className="text-[11px] text-slate-400 font-rajdhani">দ্রুত টাইম শর্টকাট:</span>
                        {[
                          { label: 'আজ বিকাল ৫:০০', hour: 17, min: 0 },
                          { label: 'আজ রাত ৮:০০', hour: 20, min: 0 },
                          { label: 'আজ রাত ১০:০০', hour: 22, min: 0 },
                          { label: 'আগামীকাল সকাল ১০:০০', hour: 10, min: 0, tomorrow: true },
                        ].map((btn, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              const d = new Date();
                              if (btn.tomorrow) d.setDate(d.getDate() + 1);
                              d.setHours(btn.hour, btn.min, 0, 0);
                              // Format YYYY-MM-DDTHH:mm
                              const iso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
                              setScheduledDateTime(iso);
                              onToast(`⏱️ সময় সেট করা হয়েছে: ${btn.label}`);
                            }}
                            className="px-2.5 py-1 bg-slate-800 hover:bg-cyan-950/80 hover:text-cyan-300 border border-slate-700 hover:border-cyan-500/60 rounded-lg text-[11px] font-bengali cursor-pointer transition"
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* REPEAT INTERVAL INPUT UI */}
                  {pushSendMode === 'repeat' && (
                    <div className="bg-slate-950/90 border border-emerald-500/40 rounded-xl p-3 space-y-2 animate-in fade-in">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-emerald-300 font-bold font-rajdhani">
                          🔁 অটো পুনরাবৃত্তির সময়সীমা (Repeat Interval):
                        </span>
                        <span className="text-xs font-bold text-emerald-400 font-mono">
                          {autoPushInterval >= 60 ? `${autoPushInterval / 60} ঘন্টা পর পর` : `${autoPushInterval} মিনিট পর পর`}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {[
                          { label: '১ ঘন্টা (ডিফল্ট)', value: 60 },
                          { label: '৩০ মিনিট', value: 30 },
                          { label: '২ ঘন্টা', value: 120 },
                          { label: '৩ ঘন্টা', value: 180 },
                          { label: '৬ ঘন্টা', value: 360 },
                          { label: '১২ ঘন্টা', value: 720 },
                          { label: '২৪ ঘন্টা', value: 1440 },
                        ].map((item) => (
                          <button
                            key={item.value}
                            type="button"
                            onClick={() => {
                              setAutoPushInterval(item.value);
                              onToast(`⏱️ ইন্টারভাল সেট করা হয়েছে: ${item.label}`);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-rajdhani font-bold transition cursor-pointer ${
                              autoPushInterval === item.value
                                ? 'bg-emerald-500 text-slate-950 border border-emerald-300 shadow-xs'
                                : 'bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-700'
                            }`}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. QUICK TEMPLATES (এক ক্লিকে নোটিফিকেশন রেডি করুন) */}
                <div>
                  <span className="text-xs font-bold text-slate-400 block mb-2 font-rajdhani uppercase tracking-wider">
                    ⚡ Quick Templates (এক ক্লিকে নোটিফিকেশন রেডি করুন):
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPushTitle('💎 ডায়মন্ড প্যাকেজে বিশাল মেগা অফার!');
                        setPushMessage('২ সেকেন্ডে ইনস্ট্যান্ট ভাউচার রিডিম! এখনই শপে গিয়ে অফারটি নিন।');
                        setPushCategory('offer');
                        setPushLinkTab('shop');
                        onToast('📋 ডায়মন্ড টপআপ টেমপ্লেট রেডি!');
                      }}
                      className="p-2.5 bg-slate-900 hover:bg-slate-850 border border-slate-700 hover:border-amber-400 rounded-xl text-left transition cursor-pointer"
                    >
                      <span className="font-bold text-xs text-amber-300 font-bengali block">
                        💎 ডায়মন্ড টপআপ ডিসকাউন্ট অফার
                      </span>
                      <span className="text-[11px] text-slate-400 font-bengali">
                        "২ সেকেন্ডে ইনস্ট্যান্ট ভাউচার রিডিম..."
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPushTitle('🎮 সকালের স্পেশাল টুর্নামেন্ট এড করা আছে');
                        setPushMessage('ফ্রি ফায়ার সলো ও স্কোয়াড টুর্নামেন্টে জয়েন করে ক্যাশ প্রাইজ জিতুন!');
                        setPushCategory('match');
                        setPushLinkTab('play');
                        onToast('📋 টুর্নামেন্ট টেমপ্লেট রেডি!');
                      }}
                      className="p-2.5 bg-slate-900 hover:bg-slate-850 border border-slate-700 hover:border-emerald-400 rounded-xl text-left transition cursor-pointer"
                    >
                      <span className="font-bold text-xs text-emerald-300 font-bengali block">
                        🎮 সকালের টুর্নামেন্ট জয়েনিং
                      </span>
                      <span className="text-[11px] text-slate-400 font-bengali">
                        "সকালের স্পেশাল টুর্নামেন্ট এড করা আছে..."
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPushTitle('🔑 রুম আইডি ও পাসওয়ার্ড দেওয়া হয়েছে');
                        setPushMessage('My Matches অপশনে গিয়ে রুম আইডি ও পাস নিয়ে দ্রুত গেমে জয়েন করুন!');
                        setPushCategory('room');
                        setPushLinkTab('my_matches');
                        onToast('📋 রুম কোড টেমপ্লেট রেডি!');
                      }}
                      className="p-2.5 bg-slate-900 hover:bg-slate-850 border border-slate-700 hover:border-blue-400 rounded-xl text-left transition cursor-pointer"
                    >
                      <span className="font-bold text-xs text-blue-300 font-bengali block">
                        🔑 রুম আইডি ও পাসওয়ার্ড এলার্ট
                      </span>
                      <span className="text-[11px] text-slate-400 font-bengali">
                        "রুম আইডি ও পাসওয়ার্ড দেওয়া হয়েছে..."
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPushTitle('🎁 ১০০% ফ্রি গিভঅ্যাওয়ে ম্যাচ লাইভ!');
                        setPushMessage('কোনো ফি ছাড়াই জয়েন করুন এবং ফ্রি ডায়মন্ড বুঝে নিন!');
                        setPushCategory('offer');
                        setPushLinkTab('play');
                        onToast('📋 ফ্রি গিভঅ্যাওয়ে টেমপ্লেট রেডি!');
                      }}
                      className="p-2.5 bg-slate-900 hover:bg-slate-850 border border-slate-700 hover:border-purple-400 rounded-xl text-left transition cursor-pointer"
                    >
                      <span className="font-bold text-xs text-purple-300 font-bengali block">
                        🎁 ফ্রি টুর্নামেন্ট গিভঅ্যাওয়ে
                      </span>
                      <span className="text-[11px] text-slate-400 font-bengali">
                        "১০০% ফ্রি গিভঅ্যাওয়ে ম্যাচ লাইভ!..."
                      </span>
                    </button>
                  </div>
                </div>

                {/* 4. CUSTOM FORM COMPOSE */}
                <div className="space-y-3 bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
                  <div>
                    <label className="text-xs text-slate-200 font-bold block mb-1 font-rajdhani">
                      Notification Title (নোটিফিকেশন টাইটেল):
                    </label>
                    <input
                      type="text"
                      value={pushTitle}
                      onChange={(e) => setPushTitle(e.target.value)}
                      placeholder="যেমন: 💎 ইনস্ট্যান্ট ডায়মন্ড টপআপ ও অফার!"
                      className="w-full bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-xl px-3.5 py-2.5 text-sm text-white font-bengali font-bold outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-xs text-slate-200 font-bold block mb-1 font-rajdhani">
                      Notification Body / Message (বিস্তারিত মেসেজ):
                    </label>
                    <textarea
                      rows={2}
                      value={pushMessage}
                      onChange={(e) => setPushMessage(e.target.value)}
                      placeholder="যেমন: এখনই টপআপ করে অটো অফার বুঝে নিন!"
                      className="w-full bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-xl px-3.5 py-2 text-xs text-white font-bengali font-medium outline-none resize-none"
                    />
                  </div>

                  {/* Category & Link Selection */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    <div>
                      <label className="text-[11px] text-slate-400 font-bold block mb-1 font-rajdhani">
                        Category (ক্যাটাগরি):
                      </label>
                      <select
                        value={pushCategory}
                        onChange={(e) => setPushCategory(e.target.value as any)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                      >
                        <option value="offer">💎 Diamond Offer</option>
                        <option value="match">🎮 Tournament Match</option>
                        <option value="room">🔑 Room Code</option>
                        <option value="deposit">💰 Deposit / Wallet</option>
                        <option value="system">📢 System Notice</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-400 font-bold block mb-1 font-rajdhani">
                        Target Screen (ক্লিক করলে অ্যাপের কোথায় যাবে):
                      </label>
                      <select
                        value={pushLinkTab}
                        onChange={(e) => setPushLinkTab(e.target.value as any)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                      >
                        <option value="shop">💎 Shop / Topup (ডায়মন্ড টপআপ)</option>
                        <option value="play">🎮 Play / Tournaments (ম্যাচ লিস্ট)</option>
                        <option value="my_matches">🔑 My Matches (আমার ম্যাচ / রুম কোড)</option>
                        <option value="results">🏆 Results (ফলাফল)</option>
                        <option value="profile">👤 Profile / Notice (প্রোফাইল)</option>
                      </select>
                    </div>
                  </div>

                  {/* Quick Emojis */}
                  <div className="flex items-center gap-1.5 flex-wrap pt-1 text-xs">
                    <span className="text-[11px] text-slate-400">Quick Emojis:</span>
                    {['💎', '🎮', '🔥', '🔑', '💰', '🏆', '🎁', '⚡', '📢', '✅', '👉', '⚠️'].map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => setPushTitle((prev) => prev + ' ' + emoji)}
                        className="px-2 py-1 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs cursor-pointer"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 5. LIVE PHONE NOTIFICATION BAR PREVIEW */}
                <div className="mt-2 pt-3 border-t border-slate-800">
                  <span className="text-xs font-bold text-slate-400 block mb-2 font-rajdhani uppercase tracking-wider flex items-center justify-between">
                    <span>📱 Mobile Notification Bar Live Preview:</span>
                    <span className="text-[10px] text-amber-400 font-mono">Status Bar Tray</span>
                  </span>

                  <div className="bg-gradient-to-b from-slate-900 to-slate-950 p-4 rounded-3xl border border-slate-800 max-w-sm mx-auto shadow-2xl">
                    <div className="text-center text-[10px] text-slate-400 font-mono mb-2 opacity-80">
                      Android / iOS Status Bar • Just now
                    </div>

                    {/* Notification Card UI matching screenshot */}
                    <div className="bg-white/95 text-slate-900 rounded-3xl p-3.5 shadow-xl border border-slate-200/90">
                      <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5 font-['Rajdhani',sans-serif]">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-amber-400 to-yellow-500 flex items-center justify-center text-slate-950 shadow-xs border border-amber-300">
                            <Gamepad2 className="w-3.5 h-3.5 stroke-[2.5]" />
                          </div>
                          <span className="font-bold text-slate-700 text-xs flex items-center gap-1">
                            BD ESPORTS MS
                            <span className="text-slate-400">•</span>
                            <span className="text-[11px] text-slate-400 font-normal">Just now</span>
                            <Bell className="w-3 h-3 text-amber-500 fill-amber-500 ml-0.5 inline" />
                          </span>
                        </div>
                      </div>

                      <div className="pl-8 pr-1">
                        <h4 className="text-sm font-black text-slate-950 font-bengali leading-snug tracking-tight">
                          {pushTitle || '💎 ইনস্ট্যান্ট ডায়মন্ড টপআপ ও অফার!'}
                        </h4>
                        <p className="text-xs font-semibold text-slate-700 font-bengali mt-0.5 leading-relaxed">
                          {pushMessage || '২ সেকেন্ডে অটো ডেলিভারি! এখনই ডায়মন্ড টপআপ করুন।'}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 6. PRIMARY ACTION BUTTONS */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                  {/* Button 1: Send/Schedule according to selected mode */}
                  {pushSendMode === 'schedule' ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!pushTitle.trim()) {
                          onToast('⚠️ দয়া করে নোটিফিকেশন টাইটেল লিখুন!');
                          return;
                        }
                        if (!scheduledDateTime) {
                          onToast('⚠️ দয়া করে নির্দিষ্ট সময় ও তারিখ সিলেক্ট করুন!');
                          return;
                        }
                        const timestamp = new Date(scheduledDateTime).getTime();
                        if (isNaN(timestamp) || timestamp <= Date.now()) {
                          onToast('⚠️ ভবিষ্যতের কোনো সময় বা তারিখ সিলেক্ট করুন!');
                          return;
                        }

                        const timeString = new Date(timestamp).toLocaleString('bn-BD', {
                          day: 'numeric',
                          month: 'short',
                          hour: 'numeric',
                          minute: 'numeric',
                          hour12: true,
                        });

                        const newScheduledItem: ScheduledNotification = {
                          id: `sched_${Date.now()}`,
                          title: pushTitle.trim(),
                          message: pushMessage.trim(),
                          category: pushCategory,
                          linkTab: pushLinkTab,
                          scheduledTime: timestamp,
                          scheduledTimeString: timeString,
                          status: 'pending',
                          createdAt: Date.now(),
                        };

                        const nextList = [newScheduledItem, ...scheduledNotifications];
                        setScheduledNotifications(nextList);
                        localStorage.setItem('admin_scheduled_notifications', JSON.stringify(nextList));
                        saveScheduledNotification(newScheduledItem).catch(console.error);
                        window.dispatchEvent(new Event('scheduledNotificationsUpdated'));

                        onToast(`⏰ নোটিফিকেশন সফলভাবে শিডিউল করা হয়েছে: ${timeString}`);
                      }}
                      className="py-3 px-4 bg-gradient-to-r from-cyan-500 via-blue-600 to-cyan-500 hover:from-cyan-400 hover:to-blue-500 text-white font-black font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition active:scale-95 border border-cyan-300/40"
                    >
                      <Clock className="w-4 h-4" />
                      <span>SCHEDULE PUSH (শিডিউল টাইমে সেভ করুন)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!pushTitle.trim()) {
                          onToast('⚠️ দয়া করে নোটিফিকেশন টাইটেল লিখুন!');
                          return;
                        }
                        if (onSendNotification) {
                          await onSendNotification({
                            title: pushTitle.trim(),
                            message: pushMessage.trim(),
                            category: pushCategory,
                            linkTab: pushLinkTab,
                          });
                        } else {
                          onToast('🚀 শুধুমাত্র ইউজার অ্যাপ সাবস্ক্রাইবারদের ফোনে নোটিফিকেশন পাঠানো হয়েছে!');
                        }
                      }}
                      className="py-3 px-4 bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:from-amber-300 hover:to-yellow-300 text-slate-950 font-black font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
                    >
                      <Send className="w-4 h-4 stroke-[2.5]" />
                      <span>BROADCAST INSTANTLY (এখনই পাঠান)</span>
                    </button>
                  )}

                  {/* Button 2: Save & Activate Auto Repeat */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!pushTitle.trim()) {
                        onToast('⚠️ দয়া করে নোটিফিকেশন টাইটেল লিখুন!');
                        return;
                      }
                      const config = {
                        enabled: true,
                        title: pushTitle.trim(),
                        message: pushMessage.trim(),
                        intervalMinutes: autoPushInterval,
                        category: pushCategory,
                        linkTab: pushLinkTab,
                        lastUpdated: new Date().toISOString(),
                      };
                      setAutoPushActive(true);
                      localStorage.setItem('admin_auto_push_config', JSON.stringify(config));
                      if (onUpdateSettings) {
                        onUpdateSettings({ autoPushConfig: config });
                      }
                      onToast(`🔒 অটো-রিপিট চালু সম্পন্ন! প্রতি ${autoPushInterval >= 60 ? (autoPushInterval / 60) + ' ঘন্টা' : autoPushInterval + ' মিনিট'} পর পর সবার ফোনে নোটিফিকেশন যাবে।`);
                    }}
                    className="py-3 px-4 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition active:scale-95 border border-emerald-400/40"
                  >
                    <Save className="w-4 h-4" />
                    <span>SAVE AUTO-REPEAT (স্বয়ংক্রিয় রিপিট চালু করুন)</span>
                  </button>
                </div>

                {/* 7. SCHEDULED NOTIFICATIONS QUEUE MANAGER */}
                {scheduledNotifications.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-slate-800 space-y-2">
                    <span className="text-xs font-bold text-cyan-400 block font-rajdhani uppercase tracking-wider flex items-center justify-between">
                      <span>⏰ Pending Scheduled Push List ({scheduledNotifications.filter((i) => i.status === 'pending').length}):</span>
                      <button
                        type="button"
                        onClick={() => {
                          setScheduledNotifications([]);
                          localStorage.removeItem('admin_scheduled_notifications');
                          deleteAllScheduledNotificationsRemote().catch(console.error);
                          window.dispatchEvent(new Event('scheduledNotificationsUpdated'));
                          onToast('🗑️ সকল শিডিউল নোটিফিকেশন মুছে ফেলা হয়েছে');
                        }}
                        className="text-[10px] text-rose-400 hover:underline"
                      >
                        Clear All
                      </button>
                    </span>

                    <div
                      className="space-y-2 max-h-48 overflow-y-auto overscroll-y-contain touch-pan-y pr-1"
                      style={{ WebkitOverflowScrolling: 'touch' }}
                    >
                      {scheduledNotifications.map((item) => (
                        <div
                          key={item.id}
                          className={`border rounded-xl p-2.5 flex items-center justify-between gap-3 text-xs ${
                            item.status === 'pending'
                              ? 'bg-slate-900 border-cyan-500/40 text-slate-200'
                              : 'bg-slate-950/60 border-slate-800 text-slate-500 opacity-60'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-bold font-bengali text-amber-300 truncate">
                                {item.title}
                              </span>
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-cyan-950 text-cyan-300 border border-cyan-500/40 font-mono">
                                ⏱️ {item.scheduledTimeString}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-400 font-bengali truncate mt-0.5">
                              {item.message}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              const updated = scheduledNotifications.filter((i) => i.id !== item.id);
                              setScheduledNotifications(updated);
                              localStorage.setItem('admin_scheduled_notifications', JSON.stringify(updated));
                              deleteScheduledNotification(item.id).catch(console.error);
                              window.dispatchEvent(new Event('scheduledNotificationsUpdated'));
                              onToast('🗑️ শিডিউল আইটেমটি বাতিল করা হয়েছে');
                            }}
                            className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition cursor-pointer"
                            title="Cancel schedule"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Sent Notifications List History */}
                {notifications.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-slate-800">
                    <span className="text-xs font-bold text-slate-400 block mb-2 font-rajdhani uppercase tracking-wider">
                      📜 Broadcast History ({notifications.length}):
                    </span>
                    <div
                      className="space-y-2 max-h-48 overflow-y-auto overscroll-y-contain touch-pan-y"
                      style={{ WebkitOverflowScrolling: 'touch' }}
                    >
                      {notifications.map((item) => (
                        <div
                          key={item.id}
                          className="bg-slate-900 border border-slate-800 rounded-xl p-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-amber-300 font-bengali truncate">
                                {item.title}
                              </span>
                              <span className="text-[10px] text-slate-500 font-rajdhani">
                                ({item.timestamp})
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-400 font-bengali truncate mt-0.5">
                              {item.message}
                            </p>
                          </div>

                          {onDeleteNotification && (
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteNotification(item.id);
                                onToast('🗑️ নোটিফিকেশন ডিলিট করা হয়েছে');
                              }}
                              className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition cursor-pointer"
                              title="Delete notification"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: APP ENTRY POPUP NOTICE MANAGER */}
          {activeTab === 'notices' && (
            <div className="space-y-4">
              <div className="bg-slate-950/90 border-2 border-rose-500/40 rounded-3xl p-5 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-rose-500 to-pink-600 flex items-center justify-center text-white shadow-md">
                      <Bell className="w-6 h-6" />
                    </div>
                    <div>
                      <h4 className="text-base font-black font-orbitron text-rose-400">
                        APP ENTRY NOTICE POPUP (অ্যাপে ঢোকার নোটিশ)
                      </h4>
                      <p className="text-xs text-slate-400 font-bengali">
                        ইউজার অ্যাপে ঢুকলেই স্ক্রিনে ভেসে উঠা নোটিশ বক্স এখান থেকে তৈরি ও নিয়ন্ত্রণ করুন।
                      </p>
                    </div>
                  </div>
                </div>

                {/* Enable/Disable Toggle */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
                  <div>
                    <span className="text-sm font-bold text-slate-200 block font-rajdhani">
                      Enable Entry Notice Popup (নোটিশ পপআপ চালু রাখুন)
                    </span>
                    <span className="text-xs text-slate-400">
                      চালু থাকলে ইউজার অ্যাপে ঢুকলেই নোটিশটি পপআপ আকারে দেখতে পাবে।
                    </span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noticeEnabled}
                      onChange={(e) => setNoticeEnabled(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-600"></div>
                  </label>
                </div>

                {/* Header Title */}
                <div>
                  <label className="text-xs font-bold text-slate-200 block mb-1 font-rajdhani">
                    Popup Header Title (নোটিশের প্রধান শিরোনাম):
                  </label>
                  <input
                    type="text"
                    value={noticeTitle}
                    onChange={(e) => setNoticeTitle(e.target.value)}
                    placeholder="WELCOME TO BD ESPORTS MS 💖"
                    className="w-full bg-slate-900 border border-slate-700 focus:border-rose-400 rounded-xl px-4 py-2.5 text-rose-300 font-bold font-['Rajdhani',sans-serif] outline-none"
                  />
                </div>

                {/* Notice Points / Lines */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-200 block font-rajdhani">
                      Notice Bullet Lines (নোটিশের পয়েন্টসমূহ):
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setNoticeTitle(DEFAULT_APP_NOTICE.title);
                        setNoticeLines([...DEFAULT_APP_NOTICE.content]);
                        onToast('🔄 ডিফল্ট নোটিশ লোড করা হয়েছে!');
                      }}
                      className="text-[11px] text-cyan-400 hover:underline font-bengali cursor-pointer"
                    >
                      ডিফল্ট নোটিশে রিসেট করুন
                    </button>
                  </div>

                  {/* List of lines */}
                  <div className="space-y-2">
                    {noticeLines.map((line, idx) => (
                      <div key={idx} className="flex items-start gap-2 bg-slate-900/90 border border-slate-800 rounded-xl p-2">
                        <span className="w-6 h-6 rounded-lg bg-slate-800 text-rose-300 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5 font-mono">
                          {idx + 1}
                        </span>
                        <input
                          type="text"
                          value={line}
                          onChange={(e) => {
                            const newLines = [...noticeLines];
                            newLines[idx] = e.target.value;
                            setNoticeLines(newLines);
                          }}
                          className="flex-1 bg-transparent text-xs text-slate-100 font-medium outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const newLines = noticeLines.filter((_, i) => i !== idx);
                            setNoticeLines(newLines);
                          }}
                          className="p-1 text-slate-500 hover:text-red-400 transition cursor-pointer"
                          title="Delete line"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Add New Line */}
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={newLineText}
                      onChange={(e) => setNewLineText(e.target.value)}
                      placeholder="নতুন কোনো নোটিশ পয়েন্ট যোগ করতে এখানে লিখুন..."
                      className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-rose-400"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newLineText.trim()) {
                          e.preventDefault();
                          setNoticeLines([...noticeLines, newLineText.trim()]);
                          setNewLineText('');
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (newLineText.trim()) {
                          setNoticeLines([...noticeLines, newLineText.trim()]);
                          setNewLineText('');
                        }
                      }}
                      className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl flex items-center gap-1 cursor-pointer transition font-rajdhani"
                    >
                      <PlusCircle className="w-4 h-4" />
                      <span>Add Line</span>
                    </button>
                  </div>

                  {/* Quick Emojis to Copy/Insert */}
                  <div className="flex items-center gap-1.5 flex-wrap pt-1 text-xs">
                    <span className="text-[11px] text-slate-400">Quick Emojis:</span>
                    {['➡️', '⬅️', '⚠️', '🔴', '🟣', '👉', '💖', '🏆', '💎', '👑', '🔥'].map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => setNewLineText((prev) => prev + emoji)}
                        className="px-2 py-1 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs cursor-pointer"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Real-time Preview in Admin */}
                <div className="mt-4 pt-4 border-t border-slate-800">
                  <span className="text-xs font-bold text-slate-400 block mb-2 font-rajdhani uppercase tracking-wider">
                    📱 Live User Preview (ইউজাররা যেভাবে দেখতে পাবে):
                  </span>
                  
                  <div className="bg-white text-slate-900 rounded-3xl p-5 border-2 border-slate-300 max-w-sm mx-auto shadow-xl overflow-hidden">
                    {/* Header matching AppNoticeModal */}
                    <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-orange-500 text-white flex items-center justify-center font-bold text-sm shadow-xs shrink-0">
                          <Info className="w-4 h-4 stroke-[2.5]" />
                        </div>
                        <h2 className="text-xl font-black text-slate-900 font-['Rajdhani',sans-serif] tracking-tight">
                          Notice
                        </h2>
                      </div>
                      <div className="w-7 h-7 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center text-xs">
                        <X className="w-4 h-4" />
                      </div>
                    </div>

                    {/* Title */}
                    <div className="text-center pb-2">
                      <h3 className="text-base font-black text-slate-900 font-['Rajdhani',sans-serif] uppercase tracking-wide">
                        {noticeTitle || 'WELCOME TO BD ESPORTS MS 💖'}
                      </h3>
                    </div>

                    {/* Lines */}
                    <div className="space-y-2 text-xs text-slate-800 font-semibold font-bengali">
                      {noticeLines.map((line, i) => (
                        <div key={i} className="p-1.5 rounded-lg bg-slate-50 leading-relaxed">
                          {line}
                        </div>
                      ))}
                    </div>

                    {/* Button */}
                    <div className="mt-4 pt-3 border-t border-slate-100 flex justify-center">
                      <div className="w-full py-2.5 bg-gradient-to-r from-orange-500 to-amber-500 text-white font-black font-['Rajdhani',sans-serif] text-xs rounded-xl shadow-md text-center flex items-center justify-center gap-1.5">
                        <Check className="w-4 h-4 stroke-[3]" />
                        <span>ঠিক আছে, বুঝতে পেরেছি (OK)</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Save Button */}
                <button
                  type="button"
                  onClick={async () => {
                    const updated: AppNotice = {
                      enabled: noticeEnabled,
                      title: noticeTitle.trim() || DEFAULT_APP_NOTICE.title,
                      content: noticeLines.filter((l) => l.trim().length > 0),
                    };
                    if (onUpdateNotice) {
                      onUpdateNotice(updated);
                    }
                    localStorage.setItem('ff_app_entry_notice', JSON.stringify(updated));
                    localStorage.setItem('permanent_owner_notice_data', JSON.stringify(updated));
                    await saveRemoteSettings({}, updated);
                    onToast('✅ অ্যাপের নোটিশ সফলভাবে সেভ ও সকল ডিভাইসে আপডেট করা হয়েছে!');
                  }}
                  className="w-full py-3.5 bg-gradient-to-r from-rose-600 via-pink-600 to-rose-700 hover:from-rose-500 hover:to-pink-500 text-white font-black font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
                >
                  <Save className="w-4 h-4" />
                  <span>SAVE & UPDATE NOTICE (নোটিশ সেভ ও পাবলিশ করুন)</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB: BANNER & VIDEO SLIDER MANAGEMENT */}
          {activeTab === 'banners' && (
            <div className="space-y-4">
              <div className="bg-slate-950/90 border-2 border-purple-500/40 rounded-3xl p-5 shadow-2xl space-y-4">
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-600 flex items-center justify-center text-white shadow-md">
                      <Sparkles className="w-6 h-6 text-purple-200" />
                    </div>
                    <div>
                      <h4 className="text-base font-black font-orbitron text-purple-400">
                        HERO BANNER & VIDEO SLIDER CONTROL
                      </h4>
                      <p className="text-xs text-slate-300 font-bengali">
                        হোমস্ক্রিন স্লাইডারে ছবি, ভিডিও ও লিঙ্ক স্থায়ীভাবে (Permanently) যুক্ত করুন
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResetDefaultBanners}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1 cursor-pointer transition border border-slate-700"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>রিসেট ডিফল্ট</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        handleCancelEditBanner();
                        const formElem = document.getElementById('banner-editor-form');
                        if (formElem) formElem.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="px-3 py-1.5 bg-gradient-to-r from-purple-500 to-indigo-600 text-white rounded-xl text-xs font-rajdhani font-black flex items-center gap-1 cursor-pointer transition shadow-md active:scale-95"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>নতুন ব্যানার</span>
                    </button>
                  </div>
                </div>

                {/* Banner List */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h5 className="text-xs font-bold font-orbitron text-slate-300 flex items-center gap-2">
                      <Layers className="w-4 h-4 text-purple-400" />
                      <span>CURRENT BANNER SLIDES ({localBanners.length})</span>
                    </h5>
                    <span className="text-[11px] text-slate-400 font-bengali">ইউজাররা এই ক্রমে স্লাইড দেখতে পাবে</span>
                  </div>

                  <div className="space-y-2.5">
                    {localBanners.map((slide, idx) => (
                      <div
                        key={slide.id}
                        className={`p-3 rounded-2xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          editingBannerId === slide.id
                            ? 'bg-purple-950/40 border-purple-500 ring-1 ring-purple-400'
                            : slide.active !== false
                            ? 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                            : 'bg-slate-950/60 border-slate-800/60 opacity-60'
                        }`}
                      >
                        {/* Left: Order, Thumbnail, Details */}
                        <div className="flex items-center gap-3 min-w-0">
                          {/* Order Buttons */}
                          <div className="flex flex-col gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveBanner(idx, 'up')}
                              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                              title="Move Up"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <span className="text-center font-mono text-[10px] text-slate-400 font-bold">
                              #{idx + 1}
                            </span>
                            <button
                              type="button"
                              disabled={idx === localBanners.length - 1}
                              onClick={() => handleMoveBanner(idx, 'down')}
                              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                              title="Move Down"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </div>

                          {/* Mini Thumbnail */}
                          <div className="w-16 h-12 rounded-xl overflow-hidden bg-slate-950 border border-slate-700 shrink-0 flex items-center justify-center relative">
                            {slide.type === 'image' && slide.mediaUrl ? (
                              <img
                                src={slide.mediaUrl}
                                alt={slide.title}
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                            ) : slide.type === 'video' ? (
                              <div className="w-full h-full bg-gradient-to-tr from-rose-950 to-slate-900 flex items-center justify-center">
                                <Play className="w-5 h-5 text-rose-400 fill-rose-400" />
                              </div>
                            ) : (
                              <div className="w-full h-full bg-gradient-to-tr from-amber-600 to-orange-700 flex items-center justify-center p-1 text-[8px] font-black text-black text-center font-orbitron">
                                {slide.tag || 'CARD'}
                              </div>
                            )}
                            <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-[8px] font-bold text-white uppercase">
                              {slide.type || 'card'}
                            </span>
                          </div>

                          {/* Info */}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <h6 className="text-xs font-bold text-white truncate font-orbitron">
                                {slide.title}
                              </h6>
                              {slide.tag && (
                                <span className="px-1.5 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded text-[9px] font-mono shrink-0">
                                  {slide.tag}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-300 truncate font-bengali">
                              {slide.subtitle || 'কোনো বিবরণ নেই'}
                            </p>
                            <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400">
                              <span>ক্লিক একশন: <strong className="text-cyan-400">{slide.actionType || 'telegram'}</strong></span>
                              {slide.actionText && <span>• বাটন: <strong className="text-amber-300">{slide.actionText}</strong></span>}
                            </div>
                          </div>
                        </div>

                        {/* Right: Controls */}
                        <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleBannerActive(slide.id)}
                            className={`px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 transition cursor-pointer ${
                              slide.active !== false
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : 'bg-slate-800 text-slate-400 border border-slate-700'
                            }`}
                            title="Toggle Active Status"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{slide.active !== false ? 'Active' : 'Inactive'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              handleStartEditBanner(slide);
                              const formElem = document.getElementById('banner-editor-form');
                              if (formElem) formElem.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 cursor-pointer transition"
                            title="Edit Banner"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteBanner(slide.id)}
                            className="p-1.5 rounded-xl bg-slate-800 hover:bg-red-900/40 text-red-400 border border-slate-700 hover:border-red-500/40 cursor-pointer transition"
                            title="Delete Banner"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Banner Add / Edit Form */}
                <div id="banner-editor-form" className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <h5 className="font-bold text-amber-400 font-orbitron text-xs flex items-center gap-1.5">
                      {editingBannerId ? <Edit className="w-4 h-4 text-amber-400" /> : <PlusCircle className="w-4 h-4 text-purple-400" />}
                      <span>{editingBannerId ? 'EDIT BANNER SLIDE' : 'ADD NEW BANNER SLIDE'}</span>
                    </h5>
                    {editingBannerId && (
                      <button
                        type="button"
                        onClick={handleCancelEditBanner}
                        className="text-xs text-slate-400 hover:text-white underline cursor-pointer"
                      >
                        Cancel Edit
                      </button>
                    )}
                  </div>

                  <form onSubmit={handleSaveBanner} className="space-y-3.5 text-xs">
                    {/* Slide Type Selection */}
                    <div>
                      <label className="text-slate-300 font-bold block mb-1.5 font-rajdhani">
                        স্লাইডার ব্যানারের ধরন (Banner Type):
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { id: 'custom', label: '🎨 Custom Styled Card', desc: 'লোগো + টেক্সট কার্ড' },
                          { id: 'image', label: '🖼️ Image Banner', desc: 'ছবি বা পোস্টার লিঙ্ক' },
                          { id: 'video', label: '🎥 Video Player', desc: 'YouTube ভিডিও লিঙ্ক' },
                        ].map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setBannerType(t.id as any)}
                            className={`p-2.5 rounded-xl border text-left cursor-pointer transition ${
                              bannerType === t.id
                                ? 'bg-purple-600/30 border-purple-500 text-white shadow-md ring-1 ring-purple-400'
                                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <span className="font-bold block text-xs">{t.label}</span>
                            <span className="text-[10px] text-slate-400 block mt-0.5 font-bengali">{t.desc}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Title & Tag */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-slate-300 font-bold block mb-1">
                          ব্যানার শিরোনাম (Title) *
                        </label>
                        <input
                          type="text"
                          required
                          value={bannerTitle}
                          onChange={(e) => setBannerTitle(e.target.value)}
                          placeholder="যেমন: BD ESPORTS MS বা MEGA TOURNAMENT"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label className="text-slate-300 font-bold block mb-1">
                          ট্যাগ / ব্যাজ (Tag/Badge)
                        </label>
                        <input
                          type="text"
                          value={bannerTag}
                          onChange={(e) => setBannerTag(e.target.value)}
                          placeholder="যেমন: DAILY GIVEAWAY বা SPECIAL EVENT"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    {/* Bengali Subtitle */}
                    <div>
                      <label className="text-slate-300 font-bold block mb-1">
                        বাংলা বিবরণ / সাবটাইটেল (Subtitle)
                      </label>
                      <input
                        type="text"
                        value={bannerSubtitle}
                        onChange={(e) => setBannerSubtitle(e.target.value)}
                        placeholder="যেমন: প্রতিদিন ফ্রি গিভঅ্যাওয়ে ও রুম কোড পেতে টেলিগ্রাম চ্যানেলে জয়েন করুন"
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400 font-bengali"
                      />
                    </div>

                    {/* Image URL input (if image type or video poster) */}
                    {bannerType === 'image' && (
                      <div className="space-y-2">
                        <label className="text-slate-300 font-bold block mb-1">
                          ছবি / পোস্টার লিঙ্ক (Image URL) *
                        </label>
                        <input
                          type="url"
                          value={bannerMediaUrl}
                          onChange={(e) => setBannerMediaUrl(e.target.value)}
                          placeholder="https://images.unsplash.com/photo-... বা যেকোনো ইমেজ লিঙ্ক"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400 font-mono text-xs"
                        />
                        {/* Sample Quick Preset Buttons */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] text-slate-400">স্যাম্পল ফ্রি ফায়ার ছবি:</span>
                          {[
                            { name: '🔥 FF Tournament', url: 'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=800&auto=format&fit=crop&q=80' },
                            { name: '💎 Diamonds', url: 'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=800&auto=format&fit=crop&q=80' },
                            { name: '🏆 Esports Trophy', url: 'https://images.unsplash.com/photo-1511512578047-dfb367046420?w=800&auto=format&fit=crop&q=80' },
                          ].map((p) => (
                            <button
                              key={p.name}
                              type="button"
                              onClick={() => setBannerMediaUrl(p.url)}
                              className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] text-amber-300 border border-slate-700 cursor-pointer"
                            >
                              {p.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Video URL input (if video type) */}
                    {bannerType === 'video' && (
                      <div className="space-y-2">
                        <label className="text-slate-300 font-bold block mb-1">
                          ইউটিউব বা ভিডিও লিঙ্ক (YouTube / Video URL) *
                        </label>
                        <input
                          type="text"
                          value={bannerMediaUrl}
                          onChange={(e) => setBannerMediaUrl(e.target.value)}
                          placeholder="যেমন: https://www.youtube.com/watch?v=dQw4w9WgXcQ"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400 font-mono text-xs"
                        />
                        <p className="text-[10px] text-cyan-300 font-bengali">
                          💡 ইউজার ব্যানারের প্লে বাটনে ক্লিক করলে ইন-অ্যাপ পপআপে ভিডিও সরাসরি প্লে হবে!
                        </p>
                      </div>
                    )}

                    {/* Action On Click Selector */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="text-slate-300 font-bold block mb-1">
                          ক্লিক করলে কোথায় যাবে (Action On Click)
                        </label>
                        <select
                          value={bannerActionType}
                          onChange={(e) => setBannerActionType(e.target.value as any)}
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                        >
                          <option value="telegram">✈️ Telegram Channel (অটোমেটিক টেলিগ্রাম ওপেন হবে)</option>
                          <option value="shop">💎 Diamond Shop (টপ-আপ পেজে যাবে)</option>
                          <option value="category">🏆 Tournament Category (নির্দিষ্ট টুর্নামেন্টে যাবে)</option>
                          <option value="wallet">💰 Wallet / Add Money (ওয়ালেট পেজ)</option>
                          <option value="external_link">🔗 Custom Website / Link (যেকোনো লিঙ্ক)</option>
                          <option value="none">🚫 No Action (শুধু শো করবে)</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-slate-300 font-bold block mb-1">
                          বাটনের টেক্সট (Action Button Text)
                        </label>
                        <input
                          type="text"
                          value={bannerActionText}
                          onChange={(e) => setBannerActionText(e.target.value)}
                          placeholder="যেমন: Join Telegram বা Top Up Now"
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    {/* Target Category (if category selected) */}
                    {bannerActionType === 'category' && (
                      <div>
                        <label className="text-slate-300 font-bold block mb-1">
                          নির্দিষ্ট টুর্নামেন্ট ক্যাটাগরি (Target Category)
                        </label>
                        <select
                          value={bannerActionCategory}
                          onChange={(e) => setBannerActionCategory(e.target.value as MatchCategoryKey)}
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400"
                        >
                          <option value="clash_squad">Clash Squad (4v4)</option>
                          <option value="cs_2v2">CS 2 VS 2</option>
                          <option value="lone_wolf">LONE WOLF (1v1 / 2v2)</option>
                          <option value="lw_head_host">LONE WOLF HEADSHOT</option>
                          <option value="br_match">BR MATCH (Full Map)</option>
                          <option value="br_survival">BR SURVIVAL</option>
                          <option value="free_match">Free Match</option>
                        </select>
                      </div>
                    )}

                    {/* Custom External URL input (if external link selected) */}
                    {bannerActionType === 'external_link' && (
                      <div>
                        <label className="text-slate-300 font-bold block mb-1">
                          কাস্টম ওয়েবসাইটের লিঙ্ক (External URL)
                        </label>
                        <input
                          type="url"
                          value={bannerActionUrl}
                          onChange={(e) => setBannerActionUrl(e.target.value)}
                          placeholder="https://facebook.com/... বা https://youtube.com/..."
                          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-amber-400 font-mono text-xs"
                        />
                      </div>
                    )}

                    {/* Gradient Theme selector (if custom card or overlay) */}
                    {bannerType === 'custom' && (
                      <div>
                        <label className="text-slate-300 font-bold block mb-1">
                          ব্যাকগ্রাউন্ড কালার থিম (Background Theme)
                        </label>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {[
                            { name: '🔥 Gold Flame', val: 'from-[#1e0a00] via-[#2a1205] to-[#0d0400]' },
                            { name: '💜 Royal Purple', val: 'from-purple-950 via-indigo-950 to-black' },
                            { name: '💙 Cyber Blue', val: 'from-blue-950 via-slate-900 to-black' },
                            { name: '💚 Emerald Green', val: 'from-emerald-950 via-teal-950 to-black' },
                          ].map((g) => (
                            <button
                              key={g.name}
                              type="button"
                              onClick={() => setBannerBgGradient(g.val)}
                              className={`p-2 rounded-xl border text-center cursor-pointer transition ${
                                bannerBgGradient === g.val
                                  ? 'border-amber-400 bg-slate-800 text-white font-bold ring-1 ring-amber-300'
                                  : 'border-slate-800 bg-slate-950 text-slate-400'
                              }`}
                            >
                              <div className={`w-full h-4 rounded-md bg-gradient-to-r ${g.val} mb-1 border border-white/20`} />
                              <span className="text-[10px]">{g.name}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Live Card Preview in Admin */}
                    <div className="pt-2">
                      <span className="text-[11px] font-bold text-slate-400 block mb-1.5 font-rajdhani uppercase tracking-wider">
                        📱 Live Banner Preview (হোম স্ক্রিনে যেমন দেখাবে):
                      </span>
                      <div className={`relative w-full rounded-2xl overflow-hidden shadow-lg border border-amber-500/30 bg-gradient-to-r ${bannerBgGradient} text-white min-h-[120px] flex flex-col justify-between p-3`}>
                        {bannerType === 'image' && bannerMediaUrl && (
                          <img
                            src={bannerMediaUrl}
                            alt="preview"
                            className="absolute inset-0 w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent pointer-events-none" />

                        <div className="relative z-10 flex items-center justify-between">
                          <div className="flex items-center space-x-1.5 bg-amber-500 text-black px-2 py-0.5 rounded-sm font-orbitron font-black text-[10px]">
                            <span>{bannerTag || 'BD ESPORTS'}</span>
                          </div>
                          <div className="flex items-center space-x-1 bg-black/40 px-2 py-0.5 rounded-full border border-white/10 text-[9px] font-bold">
                            <span className="text-amber-300">{bannerActionText || 'Action'}</span>
                          </div>
                        </div>

                        <div className="relative z-10 flex items-center gap-2.5 mt-2">
                          <div className="w-10 h-10 rounded-full bg-slate-950 border border-amber-400/50 flex items-center justify-center shrink-0">
                            {bannerType === 'video' ? (
                              <Play className="w-5 h-5 text-rose-500 fill-rose-500" />
                            ) : (
                              <img src="/team_logo.png?v=2.6.0" alt="logo" className="w-full h-full object-cover rounded-full" />
                            )}
                          </div>
                          <div className="flex-1">
                            <h6 className="font-orbitron font-extrabold text-xs text-white leading-tight">
                              {bannerTitle || 'BANNER TITLE'}
                            </h6>
                            <p className="font-bengali text-xs font-bold text-yellow-300 leading-snug">
                              {bannerSubtitle || 'ব্যানারের বাংলা বিবরণ এখানে দেখা যাবে'}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Submit Button */}
                    <div className="pt-2">
                      <button
                        type="submit"
                        className="w-full py-3 bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 hover:from-purple-500 hover:to-indigo-500 text-white font-black font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
                      >
                        <Save className="w-4 h-4" />
                        <span>{editingBannerId ? 'SAVE CHANGES (পরিবর্তন সেভ করুন)' : 'ADD BANNER (ব্যানার যোগ করুন)'}</span>
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}

          {/* TAB: PAGE & CATEGORY PICTURE MANAGER (ডায়মন্ড টপ-আপ ও টুর্নামেন্ট পেজের ছবি পরিবর্তন) */}
          {activeTab === 'category_images' && (
            <div className="space-y-5 font-bengali">
              {/* Header Box - Distinct for Panel (T) vs Panel (D) */}
              <div
                className={`border-2 rounded-3xl p-5 shadow-2xl space-y-4 ${
                  panelMode === 'T'
                    ? 'bg-gradient-to-r from-slate-950 via-amber-950/30 to-slate-950 border-amber-500/40'
                    : 'bg-gradient-to-r from-slate-950 via-cyan-950/40 to-slate-950 border-cyan-500/40'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-md ${
                        panelMode === 'T'
                          ? 'bg-gradient-to-tr from-amber-500 via-orange-500 to-yellow-500 text-slate-950'
                          : 'bg-gradient-to-tr from-cyan-500 via-teal-500 to-emerald-500 text-slate-950'
                      }`}
                    >
                      <ImageIcon className="w-6 h-6 stroke-[2.5]" />
                    </div>
                    <div>
                      <h4
                        className={`text-base font-black font-orbitron flex items-center gap-2 ${
                          panelMode === 'T' ? 'text-amber-400' : 'text-cyan-400'
                        }`}
                      >
                        {panelMode === 'T' ? 'TOURNAMENT CATEGORY PICTURE CONTROL' : 'DIAMOND CARD PICTURE CONTROL'}
                        <span
                          className={`text-[10px] px-2.5 py-0.5 rounded-full font-mono font-bold border ${
                            panelMode === 'T'
                              ? 'bg-amber-500/20 text-amber-300 border-amber-400/30'
                              : 'bg-cyan-500/20 text-cyan-300 border-cyan-400/30'
                          }`}
                        >
                          {panelMode === 'T' ? 'Panel (T) Only' : 'Panel (D) Only'}
                        </span>
                      </h4>
                      <p className="text-xs text-slate-300 font-bengali">
                        {panelMode === 'T'
                          ? 'টুর্নামেন্ট পেজের ১২টি ক্যাটাগরি ছবি পরিবর্তন ও গ্যালারি থেকে HD কোয়ালিটিতে সরাসরি আপলোড করুন।'
                          : 'ডায়মন্ড টপ-আপ পেজের ১০টি প্রোডাক্ট ও অফার কার্ডের ছবি পরিবর্তন ও HD আপলোড করুন।'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (onUpdateSettings) {
                        onUpdateSettings({
                          tournamentImages,
                          topupImages,
                        });
                      }
                      onToast('🔒 সমস্ত ছবি ডাটাবেজে ও সকল ডিভাইসের জন্য সেভ করা হয়েছে!');
                    }}
                    className="py-2.5 px-4 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black font-orbitron text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition active:scale-95 border border-emerald-400/40"
                  >
                    <Save className="w-4 h-4" />
                    <span>SAVE ALL (সব ছবি সেভ করুন)</span>
                  </button>
                </div>

                {/* HD Quality Resolution Selector */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-slate-900/90 border border-slate-800 shadow-inner">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold shadow shrink-0 ${
                        panelMode === 'T'
                          ? 'bg-gradient-to-tr from-amber-500 to-yellow-400 text-slate-950'
                          : 'bg-gradient-to-tr from-cyan-500 to-blue-400 text-slate-950'
                      }`}
                    >
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white font-orbitron">
                          UPLOAD QUALITY:
                        </span>
                        <span
                          className={`text-[10px] font-black px-2 py-0.5 rounded-md border uppercase ${
                            imageUploadQuality === 'ultra'
                              ? 'bg-purple-500/20 text-purple-300 border-purple-400/40'
                              : imageUploadQuality === 'hd'
                              ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                              : 'bg-slate-700/40 text-slate-300 border-slate-600'
                          }`}
                        >
                          {imageUploadQuality === 'ultra'
                            ? 'Ultra HD (1920p / 97%)'
                            : imageUploadQuality === 'hd'
                            ? '🌟 Crystal HD (1280p / 94%)'
                            : 'Standard (640p / 85%)'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 font-bengali">
                        গ্যালারি থেকে ফটো আপলোড দিলে অটোমেটিক নির্বাচিত রেজুলেশনে ক্রিস্টাল ক্লিয়ার কোয়ালিটিতে সেভ হবে
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 bg-black/60 p-1 rounded-xl border border-slate-800">
                    <button
                      type="button"
                      onClick={() => setImageUploadQuality('hd')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold font-rajdhani flex items-center gap-1.5 transition cursor-pointer active:scale-95 ${
                        imageUploadQuality === 'hd'
                          ? 'bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                      title="১২৮০px ক্রিস্টাল ক্লিয়ার এইচডি রেজুলেশন (রিকমেন্ডেড)"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>🌟 HD (1280p)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setImageUploadQuality('ultra')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold font-rajdhani flex items-center gap-1.5 transition cursor-pointer active:scale-95 ${
                        imageUploadQuality === 'ultra'
                          ? 'bg-gradient-to-r from-cyan-500 to-blue-500 text-white shadow-md font-black ring-1 ring-cyan-300'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                      title="১৯২০px আল্ট্রা ম্যাক্সিমাম রেজুলেশন"
                    >
                      <span>🚀 Ultra HD (1920p)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setImageUploadQuality('standard')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold font-rajdhani flex items-center gap-1.5 transition cursor-pointer active:scale-95 ${
                        imageUploadQuality === 'standard'
                          ? 'bg-slate-700 text-white shadow-md font-black'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                      title="৬৪০px স্ট্যান্ডার্ড রেজুলেশন (হালকা সাইজ)"
                    >
                      <span>Standard (640p)</span>
                    </button>
                  </div>
                </div>

                {/* Sub-Tabs Switcher - Strictly Filtered by Panel Mode */}
                <div className="flex items-center gap-2 bg-slate-900/90 p-1.5 rounded-2xl border border-slate-800 overflow-x-auto">
                  {panelMode === 'T' ? (
                    <button
                      type="button"
                      onClick={() => setCategoryImageSubTab('tournament')}
                      className={`flex-1 min-w-[170px] py-2.5 px-3 rounded-xl text-xs font-bold font-rajdhani flex items-center justify-center gap-2 transition cursor-pointer ${
                        categoryImageSubTab !== 'presets'
                          ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-md font-black ring-1 ring-amber-300'
                          : 'text-slate-300 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      <Gamepad2 className="w-4 h-4" />
                      <span>🎮 টুর্নামেন্ট ক্যাটাগরি ({TOURNAMENT_CATEGORY_ITEMS.length})</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCategoryImageSubTab('topup')}
                      className={`flex-1 min-w-[170px] py-2.5 px-3 rounded-xl text-xs font-bold font-rajdhani flex items-center justify-center gap-2 transition cursor-pointer ${
                        categoryImageSubTab !== 'presets'
                          ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-md font-black ring-1 ring-cyan-300'
                          : 'text-slate-300 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      <Gem className="w-4 h-4" />
                      <span>💎 ডায়মন্ড টপ-আপ কার্ড ({TOPUP_CATEGORY_ITEMS.length})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setCategoryImageSubTab('presets')}
                    className={`flex-1 min-w-[170px] py-2.5 px-3 rounded-xl text-xs font-bold font-rajdhani flex items-center justify-center gap-2 transition cursor-pointer ${
                      categoryImageSubTab === 'presets'
                        ? 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-md font-black ring-1 ring-purple-300'
                        : 'text-slate-300 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    <Sparkles className="w-4 h-4 text-yellow-300" />
                    <span>✨ HD ছবি প্রিসেট ({PRESET_GALLERY_IMAGES.length})</span>
                  </button>
                </div>
              </div>

              {/* VIEW 1: TOURNAMENT CATEGORIES (Panel T Only) */}
              {panelMode === 'T' && categoryImageSubTab !== 'presets' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-bold text-amber-400 font-rajdhani uppercase tracking-wider flex items-center gap-1.5">
                      <Flame className="w-4 h-4 text-amber-500" />
                      TOURNAMENT MATCH CATEGORIES ({TOURNAMENT_CATEGORY_ITEMS.length})
                    </span>
                    <span className="text-[11px] text-slate-400">
                      গ্যালারি থেকে ফটো আপলোড করুন বা লিংক দিন
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {TOURNAMENT_CATEGORY_ITEMS.map((item) => {
                      const currentImage = getTournamentImage(item.id, tournamentImages);
                      const isCustom = Boolean(tournamentImages[item.id] && tournamentImages[item.id].trim());

                      return (
                        <div
                          key={item.id}
                          className="bg-slate-950/90 border border-slate-800 hover:border-amber-500/50 rounded-2xl p-3.5 space-y-3 shadow-lg transition"
                        >
                          <div className="flex items-start gap-3">
                            {/* Live Artwork Thumbnail */}
                            <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden border-2 border-amber-500/40 bg-slate-900 shrink-0 shadow-md">
                              <img
                                src={currentImage}
                                alt={item.name}
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                              <div className="absolute bottom-1 left-1 right-1 flex justify-center">
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded-sm font-rajdhani uppercase shadow ${
                                    isCustom
                                      ? 'bg-emerald-500 text-slate-950'
                                      : 'bg-slate-800 text-slate-300'
                                  }`}
                                >
                                  {isCustom ? 'CUSTOM PIC' : 'DEFAULT'}
                                </span>
                              </div>
                            </div>

                            {/* Details & Info */}
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex items-center justify-between gap-1">
                                <h5 className="text-sm font-black font-orbitron text-white truncate">
                                  {item.name}
                                </h5>
                              </div>
                              <p className="text-xs text-amber-300 font-bold font-bengali">
                                {item.bengaliName}
                              </p>
                              <p className="text-[10px] text-slate-400 font-sans leading-tight">
                                {item.description}
                              </p>

                              {/* Upload & Reset Buttons */}
                              <div className="pt-2 flex flex-wrap items-center gap-2">
                                <label
                                  className="px-3 py-1.5 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-bold rounded-lg text-xs flex items-center gap-1.5 shadow cursor-pointer transition active:scale-95"
                                  onClick={() => {
                                    if (typeof window !== 'undefined') {
                                      (window as any).__isPickingImage = true;
                                      setTimeout(() => { (window as any).__isPickingImage = false; }, 90000);
                                    }
                                  }}
                                >
                                  <Upload className="w-3.5 h-3.5" />
                                  <span>গ্যালারি থেকে HD ফটো আপলোড</span>
                                  <span className="text-[9px] bg-black/40 text-amber-200 px-1 py-0.2 rounded font-mono font-bold">
                                    {imageUploadQuality === 'ultra' ? '1920p' : imageUploadQuality === 'hd' ? '1280p' : '640p'}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (typeof window !== 'undefined') {
                                        (window as any).__isPickingImage = true;
                                      }
                                    }}
                                    onChange={(e) => handleCategoryImageUpload(e, 'tournament', item.id)}
                                  />
                                </label>

                                {isCustom && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetTournamentImage(item.id)}
                                    className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg text-xs flex items-center gap-1 transition cursor-pointer"
                                    title="রিসেট করে ডিফল্ট ছবিতে ফেরত যান"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>ডিফল্ট</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Direct URL Input */}
                          <div className="pt-1">
                            <label className="text-[11px] text-slate-400 font-bold block mb-1 font-rajdhani">
                              অথবা অনলাইন ইমেজ লিঙ্ক (Direct URL):
                            </label>
                            <div className="flex gap-2">
                              <input
                                type="url"
                                defaultValue={tournamentImages[item.id] || ''}
                                key={`url-${item.id}-${tournamentImages[item.id] || ''}`}
                                placeholder="https://i.imgur.com/... বা https://...jpg"
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleUpdateTournamentImage(item.id, (e.target as HTMLInputElement).value);
                                  }
                                }}
                                id={`input-tourn-${item.id}`}
                                className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-amber-300 font-mono outline-none focus:border-amber-400"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const el = document.getElementById(`input-tourn-${item.id}`) as HTMLInputElement;
                                  if (el) handleUpdateTournamentImage(item.id, el.value);
                                }}
                                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-400 font-bold rounded-xl text-xs cursor-pointer transition active:scale-95"
                              >
                                সেভ
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* VIEW 2: TOP-UP CATEGORIES (Panel D Only) */}
              {panelMode === 'D' && categoryImageSubTab !== 'presets' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-bold text-cyan-400 font-rajdhani uppercase tracking-wider flex items-center gap-1.5">
                      <Gem className="w-4 h-4 text-cyan-400" />
                      TOP-UP & FEATURED OFFER CARDS ({TOPUP_CATEGORY_ITEMS.length})
                    </span>
                    <span className="text-[11px] text-slate-400">
                      ডায়মন্ড টপআপ পেজের সকল কার্ডের ছবি কাস্টমাইজ করুন
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {TOPUP_CATEGORY_ITEMS.map((item) => {
                      const currentImage = getTopupImage(item.id, topupImages);
                      const isCustom = Boolean(
                        (topupImages[item.id] && topupImages[item.id].trim()) ||
                        (TOPUP_ALIAS_GROUPS[item.id]?.aliases.some((a) => topupImages[a] && topupImages[a].trim()))
                      );

                      return (
                        <div
                          key={item.id}
                          className="bg-slate-950/90 border border-slate-800 hover:border-cyan-500/50 rounded-2xl p-3.5 space-y-3 shadow-lg transition"
                        >
                          <div className="flex items-start gap-3">
                            {/* Live Card Thumbnail */}
                            <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden border-2 border-cyan-500/40 bg-slate-900 shrink-0 shadow-md">
                              <img
                                src={currentImage}
                                alt={item.name}
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                              <div className="absolute bottom-1 left-1 right-1 flex justify-center">
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded-sm font-rajdhani uppercase shadow ${
                                    isCustom
                                      ? 'bg-emerald-500 text-slate-950'
                                      : 'bg-slate-800 text-slate-300'
                                  }`}
                                >
                                  {isCustom ? 'CUSTOM PIC' : 'DEFAULT'}
                                </span>
                              </div>
                            </div>

                            {/* Details & Info */}
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex items-center justify-between gap-1">
                                <h5 className="text-sm font-black font-orbitron text-white truncate">
                                  {item.name}
                                </h5>
                              </div>
                              <p className="text-xs text-cyan-300 font-bold font-bengali">
                                {item.bengaliName}
                              </p>
                              <p className="text-[10px] text-slate-400 font-sans leading-tight">
                                {item.description}
                              </p>

                              {/* Upload & Reset Buttons */}
                              <div className="pt-2 flex flex-wrap items-center gap-2">
                                <label
                                  className="px-3 py-1.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold rounded-lg text-xs flex items-center gap-1.5 shadow cursor-pointer transition active:scale-95"
                                  onClick={() => {
                                    if (typeof window !== 'undefined') {
                                      (window as any).__isPickingImage = true;
                                      setTimeout(() => { (window as any).__isPickingImage = false; }, 90000);
                                    }
                                  }}
                                >
                                  <Upload className="w-3.5 h-3.5" />
                                  <span>গ্যালারি থেকে HD ফটো আপলোড</span>
                                  <span className="text-[9px] bg-black/40 text-cyan-200 px-1 py-0.2 rounded font-mono font-bold">
                                    {imageUploadQuality === 'ultra' ? '1920p' : imageUploadQuality === 'hd' ? '1280p' : '640p'}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (typeof window !== 'undefined') {
                                        (window as any).__isPickingImage = true;
                                      }
                                    }}
                                    onChange={(e) => handleCategoryImageUpload(e, 'topup', item.id)}
                                  />
                                </label>

                                {isCustom && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetTopupImage(item.id)}
                                    className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg text-xs flex items-center gap-1 transition cursor-pointer"
                                    title="রিসেট করে ডিফল্ট ছবিতে ফেরত যান"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>ডিফল্ট</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Direct URL Input */}
                          <div className="pt-1">
                            <label className="text-[11px] text-slate-400 font-bold block mb-1 font-rajdhani">
                              অথবা অনলাইন ইমেজ লিঙ্ক (Direct URL):
                            </label>
                            <div className="flex gap-2">
                              <input
                                type="url"
                                defaultValue={topupImages[item.id] || ''}
                                key={`url-${item.id}-${topupImages[item.id] || ''}`}
                                placeholder="https://i.imgur.com/... বা https://...jpg"
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleUpdateTopupImage(item.id, (e.target as HTMLInputElement).value);
                                  }
                                }}
                                id={`input-topup-${item.id}`}
                                className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-cyan-300 font-mono outline-none focus:border-cyan-400"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const el = document.getElementById(`input-topup-${item.id}`) as HTMLInputElement;
                                  if (el) handleUpdateTopupImage(item.id, el.value);
                                }}
                                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-cyan-400 font-bold rounded-xl text-xs cursor-pointer transition active:scale-95"
                              >
                                সেভ
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* VIEW 3: PRESET HD GAMING CHARACTER GALLERY */}
              {categoryImageSubTab === 'presets' && (
                <div className="space-y-4">
                  <div className="bg-slate-900 border border-purple-500/30 rounded-2xl p-4 space-y-2">
                    <h5 className="text-sm font-black font-orbitron text-purple-400 flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-yellow-300" />
                      PRESET FREE FIRE HD AVATAR GALLERY
                    </h5>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      নিচের হাই-কোয়ালিটি গেমিং চরিত্রগুলোর যেকোনো একটিকে ১-ক্লিকে যেকোনো টুর্নামেন্ট বা টপ-আপ কার্ডে সেট করতে পারবেন:
                    </p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {PRESET_GALLERY_IMAGES.map((preset, idx) => (
                      <div
                        key={idx}
                        className="bg-slate-950 border border-slate-800 hover:border-purple-500/60 rounded-2xl p-2.5 space-y-2 shadow-lg group transition flex flex-col justify-between"
                      >
                        <div className="relative aspect-square rounded-xl overflow-hidden bg-slate-900 border border-slate-700">
                          <img
                            src={preset.url}
                            alt={preset.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                            referrerPolicy="no-referrer"
                          />
                        </div>

                        <div>
                          <span className="text-xs font-bold text-slate-200 block truncate font-rajdhani">
                            {preset.name}
                          </span>
                        </div>

                        {/* Quick Apply Dropdown or action */}
                        <div className="space-y-1.5 pt-1">
                          <select
                            onChange={(e) => {
                              const val = e.target.value;
                              if (!val) return;
                              if (val.startsWith('t:')) {
                                const catId = val.replace('t:', '');
                                handleUpdateTournamentImage(catId, preset.url);
                              } else if (val.startsWith('u:')) {
                                const key = val.replace('u:', '');
                                handleUpdateTopupImage(key, preset.url);
                              }
                              e.target.value = '';
                            }}
                            defaultValue=""
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-purple-300 outline-none focus:border-purple-400 font-rajdhani cursor-pointer"
                          >
                            <option value="" disabled>
                              + এই ছবিতে সেট করুন...
                            </option>
                            {panelMode === 'T' ? (
                              <optgroup label="🎮 টুর্নামেন্ট ক্যাটাগরি">
                                {TOURNAMENT_CATEGORY_ITEMS.map((t) => (
                                  <option key={t.id} value={`t:${t.id}`}>
                                    {t.name} ({t.bengaliName})
                                  </option>
                                ))}
                              </optgroup>
                            ) : (
                              <optgroup label="💎 ডায়মন্ড টপ-আপ কার্ড">
                                {TOPUP_CATEGORY_ITEMS.map((u) => (
                                  <option key={u.id} value={`u:${u.id}`}>
                                    {u.name} ({u.bengaliName})
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 6: DEDICATED PIN SECURITY TAB */}
          {activeTab === 'pin' && (
            <div className="space-y-4">
              {/* 1. OWNER MASTER PIN */}
              <div className="bg-slate-950/90 border-2 border-amber-500/40 rounded-3xl p-5 shadow-2xl space-y-4">
                <div className="flex items-center gap-3 border-b border-slate-800 pb-3">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-500 to-orange-600 flex items-center justify-center text-slate-950 shadow-md">
                    <Key className="w-6 h-6" />
                  </div>
                  <div>
                    <h4 className="text-base font-black font-orbitron text-amber-400">
                      👑 OWNER MASTER PIN (ফুল কন্ট্রোল পিন)
                    </h4>
                    <p className="text-xs text-slate-400 font-bengali">
                      অনার অ্যাডমিন প্যানেলের ফুল-এক্সেস পিন কোড এখান থেকে পরিবর্তন করুন।
                    </p>
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
                  <div>
                    <span className="text-xs text-slate-400 block font-rajdhani">Current Owner Master PIN (বর্তমান অনার পিন):</span>
                    <span className="text-xl font-mono font-black text-amber-300 tracking-widest">•••• (Server Protected)</span>
                  </div>
                  <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2.5 py-1 rounded-full font-bold">
                    🔒 MASTER OWNER ACCESS
                  </span>
                </div>

                <form onSubmit={handleChangePin} className="space-y-3">
                  <div>
                    <label className="text-xs text-slate-200 font-bold block mb-1 font-rajdhani">
                      নতুন ৪ থেকে ৮ ডিজিটের অনার পিন দিন (New Owner PIN):
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={newPinInput}
                      onChange={(e) => setNewPinInput(e.target.value)}
                      placeholder="নতুন গোপন পিন লিখুন"
                      className="w-full bg-slate-900 border-2 border-slate-700 focus:border-amber-400 rounded-xl px-4 py-3 text-lg text-emerald-400 font-mono tracking-widest outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full py-3.5 bg-gradient-to-r from-amber-500 via-orange-500 to-red-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black font-orbitron text-xs rounded-xl shadow-lg cursor-pointer transition active:scale-95"
                  >
                    UPDATE OWNER PIN (অনার পিন সেভ করুন)
                  </button>
                </form>
              </div>

              {/* 2. SUB-ADMIN (MODERATOR) PIN */}
              <div className="bg-slate-950/90 border-2 border-indigo-500/40 rounded-3xl p-5 shadow-2xl space-y-4">
                <div className="flex items-center gap-3 border-b border-slate-800 pb-3">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-indigo-500 to-purple-600 flex items-center justify-center text-white shadow-md">
                    <ShieldCheck className="w-6 h-6 text-cyan-300" />
                  </div>
                  <div>
                    <h4 className="text-base font-black font-orbitron text-indigo-400">
                      🛡️ SUB-ADMIN (MODERATOR) PIN (সীমিত পিন)
                    </h4>
                    <p className="text-xs text-slate-400 font-bengali">
                      সাব-অ্যাডমিন ম্যাচ ম্যানেজ, রুম আইডি/পাস, ম্যাচ রুলস, ফলাফল ও প্রাইজ, ইউজার ও পুশ নোটিফিকেশন পাঠাতে পারবে।
                    </p>
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
                  <div>
                    <span className="text-xs text-slate-400 block font-rajdhani">Current Sub-Admin PIN (বর্তমান সাব-অ্যাডমিন পিন):</span>
                    <span className="text-xl font-mono font-black text-cyan-300 tracking-widest">•••• (Server Protected)</span>
                  </div>
                  <span className="text-[10px] bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 px-2.5 py-1 rounded-full font-bold">
                    🛡️ SUB-ADMIN ENABLED
                  </span>
                </div>

                <form onSubmit={handleChangeModPin} className="space-y-3">
                  <div>
                    <label className="text-xs text-slate-200 font-bold block mb-1 font-rajdhani">
                      নতুন সাব-অ্যাডমিন পিন দিন (New Sub-Admin PIN):
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={newModPinInput}
                      onChange={(e) => setNewModPinInput(e.target.value)}
                      placeholder="নতুন গোপন পিন লিখুন"
                      className="w-full bg-slate-900 border-2 border-slate-700 focus:border-cyan-400 rounded-xl px-4 py-3 text-lg text-cyan-300 font-mono tracking-widest outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full py-3.5 bg-gradient-to-r from-indigo-500 via-purple-500 to-blue-600 hover:from-indigo-400 hover:to-blue-500 text-white font-black font-orbitron text-xs rounded-xl shadow-lg cursor-pointer transition active:scale-95"
                  >
                    UPDATE SUB-ADMIN PIN (সাব-অ্যাডমিন পিন সেভ করুন)
                  </button>
                </form>

                <div className="bg-indigo-500/10 border border-indigo-500/30 rounded-2xl p-3.5 text-xs text-indigo-200/90 font-bengali space-y-1">
                  <p className="font-bold flex items-center gap-1.5 text-cyan-300">
                    💡 সাব-অ্যাডমিন গাইডলাইন:
                  </p>
                  <p>• এই পিনটি দিয়ে লগইন করলে শুধুমাত্র "Manage Matches" এবং "Room ID/Pass" অপশন আসবে।</p>
                  <p>• সাব-অ্যাডমিন কোনো ডিপোজিট/উইথড্র রিকোয়েস্ট, পেমেন্ট নাম্বার বা অন্যান্য সেটিংস দেখতে বা পরিবর্তন করতে পারবে না।</p>
                </div>
              </div>
            </div>
          )}

          {/* TAB: ANTI-HACK & FIREWALL SECURITY TAB */}
          {activeTab === 'security' && (
            <div className="space-y-4">
              <div className="bg-slate-950/90 border-2 border-emerald-500/40 rounded-3xl p-5 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-600 flex items-center justify-center text-slate-950 shadow-md">
                      <ShieldCheck className="w-7 h-7" />
                    </div>
                    <div>
                      <h4 className="text-base font-black font-orbitron text-emerald-400">
                        ANTI-HACK FIREWALL & SECURITY SHIELD
                      </h4>
                      <p className="text-xs text-slate-400 font-bengali">
                        ১০০% নিরাপদ ও সুরক্ষিত সিস্টেম। কোনো হ্যাকিং বা অননুমোদিত অ্যাক্সেস সম্ভব নয়।
                      </p>
                    </div>
                  </div>
                  <span className="hidden sm:inline-block px-3 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 rounded-full text-xs font-mono font-bold">
                    🛡️ 100% PROTECTED
                  </span>
                </div>

                {/* Security Metrics Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-slate-900 border border-slate-800 p-3 rounded-2xl">
                    <span className="text-[11px] text-slate-400 font-rajdhani block">Firewall Status</span>
                    <span className="text-xs font-black font-orbitron text-emerald-400 flex items-center gap-1 mt-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                      ACTIVE & LIVE
                    </span>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 p-3 rounded-2xl">
                    <span className="text-[11px] text-slate-400 font-rajdhani block">Encryption</span>
                    <span className="text-xs font-black font-orbitron text-cyan-400 mt-1 block">
                      256-BIT SSL/TLS
                    </span>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 p-3 rounded-2xl">
                    <span className="text-[11px] text-slate-400 font-rajdhani block">Brute-Force Guard</span>
                    <span className="text-xs font-black font-orbitron text-amber-400 mt-1 block">
                      5 TRIES MAX
                    </span>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 p-3 rounded-2xl">
                    <span className="text-[11px] text-slate-400 font-rajdhani block">Tamper Protection</span>
                    <span className="text-xs font-black font-orbitron text-violet-400 mt-1 block">
                      IMMUTABLE
                    </span>
                  </div>
                </div>

                {/* Security Protection Rules */}
                <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5">
                  <h5 className="font-bold text-amber-400 font-orbitron text-xs flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-emerald-400" />
                    সক্রিয় সিকিউরিটি গার্ডস (Active Security Protections):
                  </h5>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-bengali text-slate-300">
                    <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2">
                      <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" />
                      <div>
                        <strong className="text-white block">অ্যাডমিন পিন ব্রুট-ফোর্স লক:</strong>
                        <span>পরপর ৫ বার ভুল পিন দিলে স্বয়ংক্রিয়ভাবে ১৫ মিনিট লক হয়ে যাবে।</span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2">
                      <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" />
                      <div>
                        <strong className="text-white block">অ্যান্টি-ট্যাম্পার ওয়ালেট শিল্ড:</strong>
                        <span>ব্যবহারকারী তার ব্রাউজারে ব্যালেন্স পরিবর্তন করলে তা ব্লক হয়ে যাবে।</span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2">
                      <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" />
                      <div>
                        <strong className="text-white block">সার্ভার-সাইড ভ্যালিডেশন:</strong>
                        <span>নেগেটিভ অ্যামাউন্ট বা ফেক স্ক্রিপ্ট রিকোয়েস্ট সার্ভারে স্বয়ংক্রিয়ভাবে রিজেক্ট হয়।</span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-start gap-2">
                      <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" />
                      <div>
                        <strong className="text-white block">HTTP সিকিউরিটি হেডারস:</strong>
                        <span>XSS, Clickjacking, MIME-sniffing ও ইনজেকশন অ্যাটাক সম্পূর্ণ সুরক্ষিত।</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Instant Lockdown Action */}
                <div className="flex flex-col sm:flex-row gap-3 pt-2">
                  <button
                    onClick={() => {
                      setIsUnlocked(false);
                      onToast('🔒 অ্যাডমিন প্যানেল তাৎক্ষণিকভাবে লক করা হয়েছে!');
                    }}
                    className="flex-1 py-3 bg-red-600 hover:bg-red-500 text-white font-bold font-orbitron text-xs rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                  >
                    <Lock className="w-4 h-4" />
                    <span>INSTANT LOCK PANEL (এখনই প্যানেল লক করুন)</span>
                  </button>

                  <button
                    onClick={() => {
                      setActiveTab('pin');
                    }}
                    className="flex-1 py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold font-orbitron text-xs rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                  >
                    <Key className="w-4 h-4" />
                    <span>CHANGE MASTER PIN (গোপন পিন বদলান)</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: ANALYTICS & PROFIT STATS */}
          {activeTab === 'stats' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-slate-950/80 border border-slate-800 p-3.5 rounded-2xl">
                  <span className="text-[11px] text-slate-400 font-rajdhani block">Total Matches Hosted</span>
                  <span className="text-2xl font-black font-orbitron text-amber-400">{totalMatchesCount}</span>
                </div>

                <div className="bg-slate-950/80 border border-slate-800 p-3.5 rounded-2xl">
                  <span className="text-[11px] text-slate-400 font-rajdhani block">Total Player Registrations</span>
                  <span className="text-2xl font-black font-orbitron text-cyan-400">{totalJoinedSlots}</span>
                </div>

                <div className="bg-slate-950/80 border border-slate-800 p-3.5 rounded-2xl">
                  <span className="text-[11px] text-slate-400 font-rajdhani block">Entry Fee Collection</span>
                  <span className="text-2xl font-black font-orbitron text-emerald-400">৳{totalRevenue}</span>
                </div>

                <div className="bg-slate-950/80 border border-slate-800 p-3.5 rounded-2xl">
                  <span className="text-[11px] text-slate-400 font-rajdhani block">Estimated Profit</span>
                  <span className="text-2xl font-black font-orbitron text-violet-400">
                    ৳{Math.round(totalRevenue * 0.25)}
                  </span>
                </div>
              </div>

              <div className="bg-slate-950/80 border border-slate-800 p-4 rounded-2xl space-y-2 font-bengali text-xs">
                <h5 className="font-bold text-amber-400 font-orbitron text-sm">💡 লাভ বাড়ানোর কিছু টিপস:</h5>
                <ul className="list-disc list-inside text-slate-300 space-y-1">
                  <li>প্রতিদিন অন্তত ৩টি ভিন্ন এন্ট্রি ফি-এর ম্যাচ রাখুন (৳১০, ৳২০, ৳৫০)।</li>
                  <li>ম্যাচ শুরুর আগে ফেসবুকে পোস্ট দিয়ে রুম কোডের ঘোষণা দিন।</li>
                  <li>দ্রুত ডিপোজিট অ্যাপ্রুভ করলে প্লেয়াররা বেশি ট্রাস্ট করবে।</li>
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* Detailed Order Edit & Status Modal */}
        {editingOrder && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-cyan-500/50 rounded-2xl w-full max-w-2xl max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl font-bengali"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                    <span>Order #{editingOrder.orderId || editingOrder.id}</span>
                    <span className={`text-xs px-2.5 py-0.5 rounded-full font-bold ${
                      String(editingOrder.status).toLowerCase() === 'approved' || String(editingOrder.status).toLowerCase() === 'completed' ? 'bg-emerald-500/20 text-emerald-300' :
                      String(editingOrder.status).toLowerCase() === 'processing' ? 'bg-blue-500/20 text-blue-300' :
                      String(editingOrder.status).toLowerCase() === 'rejected' || String(editingOrder.status).toLowerCase() === 'cancelled' ? 'bg-rose-500/20 text-rose-300' :
                      'bg-amber-500/20 text-amber-300'
                    }`}>
                      {(editOrderStatus || editingOrder.status || 'pending').toUpperCase()}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400 font-mono">Date: {editingOrder.date} | Amount: BDT {editingOrder.amount.toFixed(2)}</p>
                </div>
                <button
                  onClick={() => setEditingOrder(null)}
                  className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Status selector */}
              <div className="space-y-1">
                <label className="text-xs text-slate-300 font-bold">Status Dropdown</label>
                <select
                  value={editOrderStatus}
                  disabled={isOrderDelivering(editingOrder) || !!processingTxnIds[editingOrder.id]}
                  onChange={(e) => setEditOrderStatus(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white font-mono focus:border-cyan-400 outline-none disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                >
                  <option value="Pending">Pending</option>
                  <option value="Completed">Completed</option>
                  <option value="Processing">Processing</option>
                  <option value="Hold">Hold</option>
                  <option value="Cancelled">Cancelled</option>
                  <option value="Looking By Admin">Looking By Admin</option>
                  <option value="Auto Processing">Auto Processing</option>
                </select>
              </div>

              {/* Account Info Table */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider">Account Info</h4>
                <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden text-xs font-mono">
                  <div className="grid grid-cols-2 p-2.5 border-b border-slate-800/60 bg-slate-900/60 font-bold text-slate-400">
                    <span>Name</span>
                    <span>Value</span>
                  </div>
                  <div className="grid grid-cols-2 p-2.5 border-b border-slate-800/40">
                    <span className="text-slate-400">Order ID</span>
                    <span className="text-cyan-300 font-bold">{editingOrder.orderId || editingOrder.id}</span>
                  </div>
                  <div className="grid grid-cols-2 p-2.5 border-b border-slate-800/40">
                    <span className="text-slate-400">User</span>
                    <span className="text-white font-bold">{editingOrder.description.split('(')[0] || 'Script Writing'}</span>
                  </div>
                  <div className="grid grid-cols-2 p-2.5 border-b border-slate-800/40">
                    <span className="text-slate-400">Support PIN</span>
                    <span className="text-amber-300 font-bold">851141</span>
                  </div>
                  <div className="grid grid-cols-2 p-2.5">
                    <span className="text-slate-400">subscription_details / Player UID</span>
                    <span className="text-cyan-400 font-bold">{editingOrder.targetUid || editingOrder.description}</span>
                  </div>
                </div>
              </div>

              {/* Delivery Message textarea */}
              <div className="space-y-1">
                <label className="text-xs text-slate-300 font-bold">Delivery Message / Code Response</label>
                <textarea
                  rows={3}
                  value={editOrderDeliveryMsg}
                  onChange={(e) => setEditOrderDeliveryMsg(e.target.value)}
                  placeholder="Enter voucher PIN or delivery message to customer..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-xs text-white font-mono focus:border-cyan-400 outline-none"
                />
              </div>

              {/* Action buttons */}
              <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                <button
                  type="button"
                  disabled={isOrderDelivering(editingOrder) || !!processingTxnIds[editingOrder.id]}
                  onClick={() => {
                    if (isOrderDelivering(editingOrder) || processingTxnIds[editingOrder.id]) return;
                    setPendingConfirmAction({
                      message: 'Are you sure you want to delete this order?',
                      onConfirm: async () => {
                        setProcessingTxnIds((prev) => ({ ...prev, [editingOrder.id]: true }));
                        try {
                          const ok = await onRejectTransaction(editingOrder.id);
                          if (ok !== false) {
                            setEditingOrder(null);
                          }
                        } finally {
                          setProcessingTxnIds((prev) => {
                            const next = { ...prev };
                            delete next[editingOrder.id];
                            return next;
                          });
                        }
                      },
                    });
                  }}
                  className="px-3.5 py-2 bg-rose-600/20 border border-rose-500/40 hover:bg-rose-600 disabled:opacity-60 disabled:cursor-not-allowed text-rose-300 hover:text-white rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Delete
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingOrder(null)}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isOrderDelivering(editingOrder) || !!processingTxnIds[editingOrder.id]}
                    onClick={async () => {
                      if (isOrderDelivering(editingOrder) || processingTxnIds[editingOrder.id]) return;
                      setProcessingTxnIds((prev) => ({ ...prev, [editingOrder.id]: true }));
                      try {
                        let ok: boolean | void = true;
                        if (editOrderStatus.toLowerCase() === 'completed') {
                          ok = await onApproveTransaction(editingOrder.id, editOrderDeliveryMsg);
                        } else if (editOrderStatus.toLowerCase() === 'cancelled') {
                          ok = await onRejectTransaction(editingOrder.id);
                        }
                        if (ok !== false) {
                          setEditingOrder(null);
                        }
                      } finally {
                        setProcessingTxnIds((prev) => {
                          const next = { ...prev };
                          delete next[editingOrder.id];
                          return next;
                        });
                      }
                    }}
                    className="px-5 py-2 bg-gradient-to-r from-emerald-500 to-teal-600 disabled:opacity-60 disabled:cursor-not-allowed text-slate-950 font-bold rounded-xl text-xs shadow-lg hover:brightness-110 transition cursor-pointer"
                  >
                    {processingTxnIds[editingOrder.id] ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Edit User Modal */}
        {editingUser && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-2xl max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Users className="w-5 h-5 text-amber-400" />
                  <span>Edit User</span>
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setPendingConfirmAction({
                        message: `Are you sure you want to delete user ${editingUser.name}?`,
                        onConfirm: async () => {
                          setUsersList(usersList.filter((u) => u.id !== editingUser.id));
                          await deleteAdminUserRemote(editingUser.id);
                          setEditingUser(null);
                          onToast(`🗑️ User ${editingUser.name} deleted.`);
                        },
                      });
                    }}
                    className="px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-bold transition cursor-pointer"
                  >
                    Delete
                  </button>
                  <button
                    onClick={() => setEditingUser(null)}
                    className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Name *</label>
                  <input
                    type="text"
                    value={editingUser.name}
                    onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Role *</label>
                  <select
                    value={editingUser.role}
                    onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value as 'User' | 'Admin' })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer"
                  >
                    <option value="User">User</option>
                    <option value="Admin">Admin</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Email</label>
                  <input
                    type="email"
                    value={editingUser.email}
                    onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Phone</label>
                  <input
                    type="text"
                    value={editingUser.phone}
                    onChange={(e) => setEditingUser({ ...editingUser, phone: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Tournament Balance (BDT)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editingUser.balance}
                    onChange={(e) => setEditingUser({ ...editingUser, balance: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-cyan-300 font-bold">Diamond Balance (BDT)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editingUser.diamondBalance ?? 0}
                    onChange={(e) => setEditingUser({ ...editingUser, diamondBalance: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-cyan-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Password</label>
                  <input
                    type="text"
                    style={{ WebkitTextSecurity: 'disc' } as any}
                    autoComplete="new-password"
                    placeholder="Leave blank to keep unchanged"
                    value={editingUser.password || ''}
                    onChange={(e) => setEditingUser({ ...editingUser, password: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 bg-slate-950 rounded-xl border border-slate-800">
                  <span className="text-slate-300 font-bold">Status (Active)</span>
                  <button
                    type="button"
                    onClick={() => setEditingUser({ ...editingUser, status: !editingUser.status })}
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition cursor-pointer ${
                      editingUser.status ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-slate-950" />
                  </button>
                </div>

                <div className="flex items-center justify-between p-2.5 bg-slate-950 rounded-xl border border-slate-800">
                  <span className="text-slate-300 font-bold">Reseller</span>
                  <button
                    type="button"
                    onClick={() => setEditingUser({ ...editingUser, reseller: !editingUser.reseller })}
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition cursor-pointer ${
                      editingUser.reseller ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-slate-950" />
                  </button>
                </div>

                <div className="flex items-center justify-between p-2.5 bg-slate-950 rounded-xl border border-slate-800 md:col-span-2">
                  <span className="text-slate-300 font-bold">Auto Vouchers Permission</span>
                  <button
                    type="button"
                    onClick={() => setEditingUser({ ...editingUser, autoVouchers: !editingUser.autoVouchers })}
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition cursor-pointer ${
                      editingUser.autoVouchers ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-slate-950" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await updateAdminUserRemote(editingUser.id, editingUser);
                    if (!res.success) {
                      onToast(`❌ ${res.error || 'ইউজার আপডেট ব্যর্থ হয়েছে!'}`);
                      return;
                    }
                    const nextBal = typeof res.balance === 'number' ? res.balance : editingUser.balance;
                    const nextDia = typeof res.diamondBalance === 'number' ? res.diamondBalance : (editingUser.diamondBalance ?? 0);
                    setUsersList(usersList.map((u) => (u.id === editingUser.id ? { ...editingUser, balance: nextBal, diamondBalance: nextDia } : u)));
                    if (onRefresh) onRefresh();
                    onToast(`✅ ${editingUser.name}-এর তথ্য আপডেট (Tournament: ৳${nextBal}, Diamond: ৳${nextDia}) সেভ হয়েছে!`);
                    setEditingUser(null);
                  }}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-lg transition cursor-pointer"
                >
                  Save changes
                </button>
              </div>
            </div>
          </div>
        )}

        {/* NEW CATEGORY MODAL */}
        {showNewCategoryModal && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-md max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <FolderTree className="w-5 h-5 text-amber-400" />
                  <span>New Category</span>
                </h3>
                <button onClick={() => setShowNewCategoryModal(false)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.target as HTMLFormElement;
                  const title = (form.elements.namedItem('catTitle') as HTMLInputElement).value.trim();
                  const slot = Number((form.elements.namedItem('catSlot') as HTMLInputElement).value) || (categoriesList.length + 1);
                  const fulfillmentType = ((form.elements.namedItem('catFulfillment') as HTMLSelectElement)?.value || 'DIRECT_UID_TOPUP') as TopupFulfillmentType;
                  if (!title) return;
                  
                  const res = await saveTopupCategoryRemote({ title, slot, status: true, fulfillmentType });
                  if (res && res.success && res.category) {
                    setCategoriesList(res.categories || [res.category, ...categoriesList]);
                    onToast(`✅ Category "${title}" created successfully!`);
                  } else {
                    const newCat: CategoryItem = {
                      id: `cat_${Date.now()}`,
                      title,
                      slot,
                      status: true,
                      fulfillmentType,
                    };
                    setCategoriesList([newCat, ...categoriesList]);
                    onToast(`✅ Category "${title}" created!`);
                  }
                  setShowNewCategoryModal(false);
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Title *</label>
                  <input name="catTitle" required placeholder="GAMES" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Fulfillment Type *</label>
                  <select name="catFulfillment" defaultValue="DIRECT_UID_TOPUP" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                    <option value="DIRECT_UID_TOPUP">Direct Free Fire UID Topup</option>
                    <option value="INGAME_ACCOUNT">In-Game Account Topup</option>
                    <option value="VOUCHER_CODE">Voucher Code / UniPin</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Slot Number *</label>
                  <input name="catSlot" type="number" defaultValue={categoriesList.length + 1} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setShowNewCategoryModal(false)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">Cancel</button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer">Save Category</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* EDIT CATEGORY MODAL */}
        {editingCategory && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-md max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Edit className="w-5 h-5 text-amber-400" />
                  <span>Edit Category</span>
                </h3>
                <button onClick={() => setEditingCategory(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const lockedFulfillment = ADMIN_AUTHORITATIVE_CATEGORY_FULFILLMENT[editingCategory.id];
                  const res = await updateTopupCategoryRemote(editingCategory.id, {
                    title: editingCategory.title,
                    slot: editingCategory.slot,
                    status: editingCategory.status,
                    ...(lockedFulfillment ? {} : { fulfillmentType: editingCategory.fulfillmentType }),
                  });
                  if (res && res.success && res.categories) {
                    setCategoriesList(res.categories);
                  } else {
                    setCategoriesList(categoriesList.map((c) => (c.id === editingCategory.id ? editingCategory : c)));
                  }
                  onToast(`✅ Category "${editingCategory.title}" updated!`);
                  setEditingCategory(null);
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Title *</label>
                  <input value={editingCategory.title} onChange={(e) => setEditingCategory({ ...editingCategory, title: e.target.value })} required className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Fulfillment Type</label>
                  {ADMIN_AUTHORITATIVE_CATEGORY_FULFILLMENT[editingCategory.id] ? (
                    <div className="w-full bg-slate-950/70 border border-slate-700 rounded-xl px-3 py-2 text-cyan-300 font-mono text-xs flex items-center justify-between">
                      <span>{ADMIN_AUTHORITATIVE_CATEGORY_FULFILLMENT[editingCategory.id]}</span>
                      <span className="text-[10px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded">SERVER LOCKED</span>
                    </div>
                  ) : (
                    <select
                      value={editingCategory.fulfillmentType || 'DIRECT_UID_TOPUP'}
                      onChange={(e) => setEditingCategory({ ...editingCategory, fulfillmentType: e.target.value as TopupFulfillmentType })}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer"
                    >
                      <option value="DIRECT_UID_TOPUP">Direct Free Fire UID Topup</option>
                      <option value="INGAME_ACCOUNT">In-Game Account Topup</option>
                      <option value="VOUCHER_CODE">Voucher Code / UniPin</option>
                    </select>
                  )}
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Slot Number *</label>
                  <input type="number" value={editingCategory.slot} onChange={(e) => setEditingCategory({ ...editingCategory, slot: Number(e.target.value) })} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setEditingCategory(null)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">Cancel</button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer">Update Category</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* NEW PRODUCT MODAL */}
        {showNewProductModal && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Package className="w-5 h-5 text-amber-400" />
                  <span>New Product</span>
                </h3>
                <button onClick={() => setShowNewProductModal(false)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.target as HTMLFormElement;
                  const title = (form.elements.namedItem('prodTitle') as HTMLInputElement).value;
                  const categoryId = (form.elements.namedItem('prodCategory') as HTMLSelectElement).value;
                  const type = (form.elements.namedItem('prodType') as HTMLSelectElement).value as ProductItem['type'];
                  const slot = Number((form.elements.namedItem('prodSlot') as HTMLInputElement).value) || (productsList.length + 1);
                  if (!title || !categoryId) return;
                  
                  const res = await saveTopupProductRemote({
                    title,
                    categoryId,
                    type,
                    slot,
                    status: true
                  });

                  if (res && res.success && res.product) {
                    setProductsList(res.products as any || [res.product, ...productsList]);
                    onToast(`✅ Product "${title}" created successfully!`);
                  } else {
                    const newProd: ProductItem = {
                      id: `prod_${Date.now()}`,
                      categoryId,
                      title,
                      type,
                      variationsCount: 0,
                      status: true,
                      slot,
                    };
                    setProductsList([newProd, ...productsList]);
                    onToast(`✅ Product "${title}" created!`);
                  }
                  setShowNewProductModal(false);
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Product Title *</label>
                  <input name="prodTitle" required placeholder="FF UID TOPUP BD" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Category *</label>
                    <select name="prodCategory" required className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="">Select Category</option>
                      {categoriesList.map(cat => (
                        <option key={cat.id} value={cat.id}>{cat.title}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Product Type *</label>
                    <select name="prodType" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="Topup">Topup</option>
                      <option value="In Game">In Game</option>
                      <option value="Voucher">Voucher</option>
                      <option value="Subscription">Subscription</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Slot Number</label>
                  <input name="prodSlot" type="number" defaultValue={productsList.length + 1} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setShowNewProductModal(false)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">Cancel</button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer">Save Product</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* EDIT PRODUCT MODAL */}
        {editingProduct && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Edit className="w-5 h-5 text-amber-400" />
                  <span>Edit Product</span>
                </h3>
                <button onClick={() => setEditingProduct(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await updateTopupProductRemote(editingProduct.id, {
                    title: editingProduct.title,
                    categoryId: editingProduct.categoryId,
                    type: editingProduct.type,
                    slot: editingProduct.slot,
                    status: editingProduct.status,
                    image: editingProduct.image,
                  });
                  
                  if (res && res.success && res.products) {
                    setProductsList(res.products as any);
                  } else {
                    setProductsList(productsList.map((p) => (p.id === editingProduct.id ? editingProduct : p)));
                  }
                  onToast(`✅ Product "${editingProduct.title}" updated!`);
                  setEditingProduct(null);
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Product Title *</label>
                  <input value={editingProduct.title} onChange={(e) => setEditingProduct({ ...editingProduct, title: e.target.value })} required className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Category *</label>
                    <select value={editingProduct.categoryId} onChange={(e) => setEditingProduct({ ...editingProduct, categoryId: e.target.value })} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      {categoriesList.map(cat => (
                        <option key={cat.id} value={cat.id}>{cat.title}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Product Type *</label>
                    <select value={editingProduct.type} onChange={(e) => setEditingProduct({ ...editingProduct, type: e.target.value as ProductItem['type'] })} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="Topup">Topup</option>
                      <option value="In Game">In Game</option>
                      <option value="Voucher">Voucher</option>
                      <option value="Subscription">Subscription</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Slot Number</label>
                  <input type="number" value={editingProduct.slot} onChange={(e) => setEditingProduct({ ...editingProduct, slot: Number(e.target.value) })} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setEditingProduct(null)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">Cancel</button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer">Update Product</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* NEW VARIATION MODAL */}
        {showNewVariationModal && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Box className="w-5 h-5 text-amber-400" />
                  <span>New Variation</span>
                </h3>
                <button onClick={() => setShowNewVariationModal(false)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.target as HTMLFormElement;
                  const title = (form.elements.namedItem('varTitle') as HTMLInputElement).value;
                  const productId = (form.elements.namedItem('varProduct') as HTMLSelectElement).value;
                  const buyRate = Number((form.elements.namedItem('varBuyRate') as HTMLInputElement).value) || 0;
                  const price = Number((form.elements.namedItem('varPrice') as HTMLInputElement).value) || 0;
                  const diamondAmount = Number((form.elements.namedItem('varDiamond') as HTMLInputElement).value) || 0;
                  const type = (form.elements.namedItem('varType') as HTMLSelectElement).value as VariationItem['type'];
                  const isActive = Boolean((form.elements.namedItem('varActive') as HTMLInputElement)?.checked);

                  if (!title || !productId) return;
                  if (isActive && price <= 0) {
                    onToast('❌ Active variation requires Sell Price > 0.');
                    return;
                  }

                  const product = productsList.find(p => p.id === productId);
                  const categoryId = product?.categoryId || '';
                  const categoryTitle = categoriesList.find(c => c.id === categoryId)?.title || '';

                  const res = await saveTopupPackageRemote({
                    name: title,
                    productId,
                    productTitle: product?.title,
                    categoryId,
                    categoryTitle,
                    buyRate,
                    price,
                    diamondAmount,
                    isOutOfStock: false,
                    isActive,
                    isConfigured: price > 0,
                    type,
                  });

                  if (res && res.success) {
                    onToast(`✅ Variation "${title}" created successfully!`);
                    const pkgs = await fetchTopupPackagesRemote(true);
                    if (Array.isArray(pkgs)) {
                      setVariationsList(
                        pkgs
                          .filter((pkg: any) => pkg && !pkg.isArchived)
                          .map((pkg: any) => ({
                            id: pkg.id,
                            categoryId: pkg.categoryId,
                            categoryTitle: pkg.categoryTitle,
                            productId: pkg.productId,
                            productTitle: pkg.productTitle,
                            title: pkg.name,
                            buyRate: pkg.buyRate || 0,
                            price: pkg.price || 0,
                            stock: pkg.isOutOfStock ? 'OUT' : '-',
                            type: pkg.type || 'Topup',
                            fulfillmentType: pkg.fulfillmentType,
                            isActive: pkg.isActive !== false,
                            isConfigured: pkg.isConfigured !== false && Number(pkg.price || 0) > 0,
                            voucherDenomination: pkg.voucherDenomination,
                          }))
                      );
                    }
                    window.dispatchEvent(new Event('appDataUpdated'));
                  } else {
                    onToast(`❌ Error: ${res.error || 'Failed to save variation'}`);
                  }
                  setShowNewVariationModal(false);
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Variation Title *</label>
                  <input name="varTitle" required placeholder="25 Diamond" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Product *</label>
                  <select name="varProduct" required className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                    <option value="">Select Product</option>
                    {productsList.map(prod => (
                      <option key={prod.id} value={prod.id}>{prod.title} ({categoriesList.find(c => c.id === prod.categoryId)?.title})</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Buy Rate (৳)</label>
                    <input name="varBuyRate" type="number" step="0.01" defaultValue="20" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Sell Price (৳) *</label>
                    <input name="varPrice" type="number" step="0.01" defaultValue="25" required className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Diamond Amount</label>
                    <input name="varDiamond" type="number" defaultValue="25" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Type</label>
                    <select name="varType" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="Topup">Topup</option>
                      <option value="In Game">In Game</option>
                      <option value="Voucher">Voucher</option>
                      <option value="Subscription">Subscription</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-slate-300 font-bold cursor-pointer pt-1">
                  <input name="varActive" type="checkbox" defaultChecked className="accent-amber-500 w-4 h-4" />
                  <span>Active (Show in public Shop when Price &gt; 0)</span>
                </label>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setShowNewVariationModal(false)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">Cancel</button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer">Save Variation</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* EDIT VARIATION MODAL */}
        {editingVariation && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Edit className="w-5 h-5 text-amber-400" />
                  <span>Edit Variation</span>
                </h3>
                <button onClick={() => setEditingVariation(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const nextActive = editingVariation.isActive !== false;
                  if (nextActive && Number(editingVariation.price) <= 0) {
                    onToast('❌ Active variation requires Sell Price > 0.');
                    return;
                  }
                  const res = await updateTopupPackageRemote(editingVariation.id, {
                    name: editingVariation.title,
                    productId: editingVariation.productId,
                    productTitle: editingVariation.productTitle,
                    categoryId: editingVariation.categoryId,
                    categoryTitle: editingVariation.categoryTitle,
                    buyRate: editingVariation.buyRate,
                    price: editingVariation.price,
                    isOutOfStock: editingVariation.stock === 'OUT',
                    isActive: nextActive,
                    isConfigured: Number(editingVariation.price) > 0,
                    type: editingVariation.type
                  });

                  if (res && res.success) {
                    const updatedVar: VariationItem = {
                      ...editingVariation,
                      isActive: nextActive,
                      isConfigured: Number(editingVariation.price) > 0,
                    };
                    setVariationsList(variationsList.map((v) => (v.id === editingVariation.id ? updatedVar : v)));
                    window.dispatchEvent(new Event('appDataUpdated'));
                    onToast(`✅ Variation "${editingVariation.title}" updated!`);
                  } else {
                    onToast(`❌ Error: ${res.error || 'Failed to update variation'}`);
                  }
                  setEditingVariation(null);
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Variation Title *</label>
                  <input value={editingVariation.title} onChange={(e) => setEditingVariation({ ...editingVariation, title: e.target.value })} required className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Product *</label>
                  <select 
                    value={editingVariation.productId || ''} 
                    onChange={(e) => {
                      const pid = e.target.value;
                      const product = productsList.find(p => p.id === pid);
                      const cat = categoriesList.find(c => c.id === product?.categoryId);
                      setEditingVariation({ 
                        ...editingVariation, 
                        productId: pid, 
                        productTitle: product?.title,
                        categoryId: product?.categoryId || '',
                        categoryTitle: cat?.title || ''
                      });
                    }} 
                    required 
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer"
                  >
                    <option value="">Select Product</option>
                    {productsList.map(prod => (
                      <option key={prod.id} value={prod.id}>{prod.title} ({categoriesList.find(c => c.id === prod.categoryId)?.title})</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Buy Rate (৳)</label>
                    <input type="number" step="0.01" value={editingVariation.buyRate} onChange={(e) => setEditingVariation({ ...editingVariation, buyRate: Number(e.target.value) })} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Sell Price (৳) *</label>
                    <input type="number" step="0.01" value={editingVariation.price} onChange={(e) => setEditingVariation({ ...editingVariation, price: Number(e.target.value) })} required className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Status</label>
                    <select value={editingVariation.stock === 'OUT' ? 'OUT' : 'IN'} onChange={(e) => setEditingVariation({ ...editingVariation, stock: e.target.value === 'OUT' ? 'OUT' : '-' })} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="IN">In Stock</option>
                      <option value="OUT">Out of Stock</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Type</label>
                    <select value={editingVariation.type} onChange={(e) => setEditingVariation({ ...editingVariation, type: e.target.value as VariationItem['type'] })} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="Topup">Topup</option>
                      <option value="In Game">In Game</option>
                      <option value="Voucher">Voucher</option>
                      <option value="Subscription">Subscription</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-slate-300 font-bold cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={editingVariation.isActive !== false}
                    onChange={(e) => setEditingVariation({ ...editingVariation, isActive: e.target.checked })}
                    className="accent-amber-500 w-4 h-4"
                  />
                  <span>Active (Show in public Shop when Price &gt; 0)</span>
                </label>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setEditingVariation(null)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">Cancel</button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer">Update Variation</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* NEW MENU MODAL */}
        {showNewMenuModal && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-md max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <MenuIcon className="w-5 h-5 text-amber-400" />
                  <span>New Menu</span>
                </h3>
                <button onClick={() => setShowNewMenuModal(false)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.target as HTMLFormElement;
                  const name = (form.elements.namedItem('menuName') as HTMLInputElement).value;
                  const link = (form.elements.namedItem('menuLink') as HTMLInputElement).value;
                  const type = (form.elements.namedItem('menuType') as HTMLSelectElement).value as MenuItem['type'];
                  const deviceType = (form.elements.namedItem('menuDevice') as HTMLSelectElement).value as MenuItem['deviceType'];
                  if (!name || !link) return;
                  const newM: MenuItem = {
                    id: `m_${Date.now()}`,
                    name,
                    link,
                    type,
                    deviceType,
                    status: true,
                  };
                  const ok = await persistCmsUpdate({ menus: [newM, ...menusList] });
                  if (ok) onToast(`✅ Menu "${name}" created!`);
                  setShowNewMenuModal(false);
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Menu Name *</label>
                  <input name="menuName" required placeholder="Offers" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Link Path *</label>
                  <input name="menuLink" required defaultValue="/offers" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">User Type</label>
                    <select name="menuType" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="Both">Both</option>
                      <option value="User">User</option>
                      <option value="Guest">Guest</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Device Type</label>
                    <select name="menuDevice" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="both">both</option>
                      <option value="mobile">mobile</option>
                      <option value="desktop">desktop</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setShowNewMenuModal(false)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">Cancel</button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer">Save Menu</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* EDIT MENU MODAL */}
        {editingMenu && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-md max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Edit className="w-5 h-5 text-amber-400" />
                  <span>Edit Menu</span>
                </h3>
                <button onClick={() => setEditingMenu(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const nextMenus = menusList.map((m) => (m.id === editingMenu.id ? editingMenu : m));
                  const ok = await persistCmsUpdate({ menus: nextMenus });
                  if (ok) onToast(`✅ Menu "${editingMenu.name}" updated!`);
                  setEditingMenu(null);
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Menu Name *</label>
                  <input value={editingMenu.name} onChange={(e) => setEditingMenu({ ...editingMenu, name: e.target.value })} required className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Link Path *</label>
                  <input value={editingMenu.link} onChange={(e) => setEditingMenu({ ...editingMenu, link: e.target.value })} required className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">User Type</label>
                    <select value={editingMenu.type} onChange={(e) => setEditingMenu({ ...editingMenu, type: e.target.value as MenuItem['type'] })} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="Both">Both</option>
                      <option value="User">User</option>
                      <option value="Guest">Guest</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Device Type</label>
                    <select value={editingMenu.deviceType} onChange={(e) => setEditingMenu({ ...editingMenu, deviceType: e.target.value as MenuItem['deviceType'] })} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer">
                      <option value="both">both</option>
                      <option value="mobile">mobile</option>
                      <option value="desktop">desktop</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setEditingMenu(null)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">Cancel</button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer">Update Menu</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* NEW PAGE MODAL */}
        {showNewPageModal && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-xl max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <FileText className="w-5 h-5 text-amber-400" />
                  <span>New Page</span>
                </h3>
                <button onClick={() => setShowNewPageModal(false)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.target as HTMLFormElement;
                  const title = (form.elements.namedItem('pageTitle') as HTMLInputElement).value;
                  const slug = (form.elements.namedItem('pageSlug') as HTMLInputElement).value;
                  const content = (form.elements.namedItem('pageContent') as HTMLTextAreaElement).value;
                  if (!title || !slug) return;
                  const newP: PageItem = {
                    id: `pg_${Date.now()}`,
                    title,
                    slug,
                    content,
                    status: true,
                  };
                  const ok = await persistCmsUpdate({ pages: [newP, ...pagesList] });
                  if (ok) onToast(`✅ Page "${title}" created!`);
                  setShowNewPageModal(false);
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Title *</label>
                  <input name="pageTitle" required placeholder="Privacy Policy" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Slug *</label>
                  <input name="pageSlug" required placeholder="privacy-policy" className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400" />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Content</label>
                  <textarea name="pageContent" rows={5} placeholder="Write page content or HTML markdown..." className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 resize-none" />
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setShowNewPageModal(false)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">Cancel</button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer">Save Page</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* EDIT PAGE MODAL (Video 00:37) */}
        {editingPage && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-2xl max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Edit className="w-5 h-5 text-amber-400" />
                  <span>Edit Page</span>
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const nextPages = pagesList.filter((p) => p.id !== editingPage.id);
                      const ok = await persistCmsUpdate({ pages: nextPages });
                      if (ok) onToast(`🗑️ Page "${editingPage.title}" deleted.`);
                      setEditingPage(null);
                    }}
                    className="px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-lg text-xs transition cursor-pointer"
                  >
                    Delete
                  </button>
                  <button onClick={() => setEditingPage(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const nextPages = pagesList.map((p) => (p.id === editingPage.id ? editingPage : p));
                  const ok = await persistCmsUpdate({ pages: nextPages });
                  if (ok) onToast(`✅ Page "${editingPage.title}" saved successfully!`);
                  setEditingPage(null);
                }}
                className="space-y-4"
              >
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Title *</label>
                    <input
                      value={editingPage.title}
                      onChange={(e) => setEditingPage({ ...editingPage, title: e.target.value })}
                      required
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Slug *</label>
                    <input
                      value={editingPage.slug}
                      onChange={(e) => setEditingPage({ ...editingPage, slug: e.target.value })}
                      required
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Content *</label>
                  <textarea
                    value={editingPage.content}
                    onChange={(e) => setEditingPage({ ...editingPage, content: e.target.value })}
                    rows={8}
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-white font-sans text-xs outline-none focus:border-amber-400 resize-none leading-relaxed"
                  />
                </div>

                <div className="flex items-center gap-3 bg-slate-950 p-3 rounded-xl border border-slate-800">
                  <span className="text-slate-300 font-bold">Status *</span>
                  <button
                    type="button"
                    onClick={() => setEditingPage({ ...editingPage, status: !editingPage.status })}
                    className={`w-10 h-5 flex items-center rounded-full p-1 transition cursor-pointer ${
                      editingPage.status ? 'bg-amber-500 justify-end' : 'bg-slate-700 justify-start'
                    }`}
                  >
                    <div className="w-3.5 h-3.5 bg-slate-950 rounded-full shadow-md" />
                  </button>
                  <span className="text-slate-400 font-mono text-[11px]">{editingPage.status ? 'Active' : 'Disabled'}</span>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                  <button type="button" onClick={() => setEditingPage(null)} className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl cursor-pointer">
                    Cancel
                  </button>
                  <button type="submit" className="px-5 py-2 bg-amber-500 text-slate-950 font-bold rounded-xl shadow-lg cursor-pointer hover:bg-amber-400 transition">
                    Save changes
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* New User Modal */}
        {showNewUserModal && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-2xl max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Users className="w-5 h-5 text-amber-400" />
                  <span>New User</span>
                </h3>
                <button
                  onClick={() => setShowNewUserModal(false)}
                  className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.target as HTMLFormElement;
                  const name = (form.elements.namedItem('newName') as HTMLInputElement).value;
                  const email = (form.elements.namedItem('newEmail') as HTMLInputElement).value;
                  const phone = (form.elements.namedItem('newPhone') as HTMLInputElement).value;
                  const role = (form.elements.namedItem('newRole') as HTMLSelectElement).value as 'User' | 'Admin';
                  const pin = Math.floor(100000 + Math.random() * 900000).toString();

                  if (!name) return;

                  const created = await createAdminUserRemote({
                    name,
                    role,
                    email,
                    phone,
                    balance: 0,
                    status: true,
                    reseller: false,
                  });

                  if (created) {
                    setUsersList([created, ...usersList]);
                  } else {
                    const newUser: UserRecord = {
                      id: `u_${Date.now()}`,
                      name,
                      role,
                      email,
                      phone,
                      supportPin: pin,
                      balance: 0,
                      status: true,
                      reseller: false,
                      autoVouchers: false,
                    };
                    setUsersList([newUser, ...usersList]);
                  }
                  onToast(`✅ New ${role} "${name}" created successfully!`);
                  setShowNewUserModal(false);
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Name *</label>
                    <input
                      name="newName"
                      required
                      type="text"
                      placeholder="Player Name"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Role *</label>
                    <select
                      name="newRole"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer"
                    >
                      <option value="User">User</option>
                      <option value="Admin">Admin</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Email</label>
                    <input
                      name="newEmail"
                      type="email"
                      placeholder="user@gmail.com"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-300 font-bold">Phone</label>
                    <input
                      name="newPhone"
                      type="text"
                      placeholder="01700000000"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowNewUserModal(false)}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-lg transition cursor-pointer"
                  >
                    Create User
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* NEW SLIDER MODAL */}
        {showNewSliderModal && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <SlidersHorizontal className="w-5 h-5 text-amber-400" />
                  <span>New Slider</span>
                </h3>
                <button onClick={() => setShowNewSliderModal(false)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.target as HTMLFormElement;
                  const url = (form.elements.namedItem('sliderUrl') as HTMLInputElement).value;
                  const image = (form.elements.namedItem('sliderImage') as HTMLInputElement).value;
                  if (!url || !image) return;
                  const newS: SliderItem = { id: `slider_${Date.now()}`, url, image, status: true };
                  const ok = await persistCmsUpdate({ sliders: [newS, ...slidersList] });
                  if (ok) onToast(`✅ New slider created!`);
                  setShowNewSliderModal(false);
                }}
                className="space-y-4"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Url *</label>
                  <input
                    name="sliderUrl"
                    required
                    type="text"
                    placeholder="https://example.com"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Image *</label>
                  <input
                    name="sliderImage"
                    required
                    type="text"
                    placeholder="Drag & Drop or Browse files"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowNewSliderModal(false)}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-lg cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* EDIT SLIDER MODAL */}
        {editingSlider && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <SlidersHorizontal className="w-5 h-5 text-amber-400" />
                  <span>Edit Slider</span>
                </h3>
                <button onClick={() => setEditingSlider(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="space-y-4">
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Url *</label>
                  <input
                    type="text"
                    value={editingSlider.url}
                    onChange={(e) => setEditingSlider({ ...editingSlider, url: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Image *</label>
                  <input
                    type="text"
                    value={editingSlider.image}
                    onChange={(e) => setEditingSlider({ ...editingSlider, image: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setEditingSlider(null)}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const nextSliders = slidersList.map((s) => (s.id === editingSlider.id ? editingSlider : s));
                      const ok = await persistCmsUpdate({ sliders: nextSliders });
                      if (ok) onToast(`✅ Slider updated!`);
                      setEditingSlider(null);
                    }}
                    className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-lg cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* NEW POPUP MODAL */}
        {showNewPopupModal && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Maximize2 className="w-5 h-5 text-amber-400" />
                  <span>New Popup</span>
                </h3>
                <button onClick={() => setShowNewPopupModal(false)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.target as HTMLFormElement;
                  const url = (form.elements.namedItem('popupUrl') as HTMLInputElement).value;
                  const buttonName = (form.elements.namedItem('popupButtonName') as HTMLInputElement).value;
                  const image = (form.elements.namedItem('popupImage') as HTMLInputElement).value;
                  const type = (form.elements.namedItem('popupType') as HTMLSelectElement).value;
                  if (!url || !buttonName) return;
                  const newP: PopupItem = {
                    id: `popup_${Date.now()}`,
                    url,
                    buttonName,
                    image,
                    type,
                    status: true,
                  };
                  const ok = await persistCmsUpdate({ popups: [newP, ...popupsList] });
                  if (ok) onToast(`✅ New popup created!`);
                  setShowNewPopupModal(false);
                }}
                className="space-y-4"
              >
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Url *</label>
                  <input
                    name="popupUrl"
                    required
                    type="text"
                    placeholder="https://example.com"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Button Name *</label>
                  <input
                    name="popupButtonName"
                    required
                    type="text"
                    placeholder="Join Telegram"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Image</label>
                  <input
                    name="popupImage"
                    type="text"
                    placeholder="Drag & Drop or Browse files"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Type *</label>
                  <select
                    name="popupType"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer"
                  >
                    <option value="Home Screen Banner">Home Screen Banner</option>
                    <option value="Notice Popup">Notice Popup</option>
                    <option value="Modal Promo">Modal Promo</option>
                  </select>
                </div>
                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowNewPopupModal(false)}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-lg cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* EDIT POPUP MODAL */}
        {editingPopup && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[60] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white font-rajdhani flex items-center gap-2">
                  <Maximize2 className="w-5 h-5 text-amber-400" />
                  <span>Edit Popup</span>
                </h3>
                <button onClick={() => setEditingPopup(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="space-y-4">
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Url *</label>
                  <input
                    type="text"
                    value={editingPopup.url}
                    onChange={(e) => setEditingPopup({ ...editingPopup, url: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Button Name *</label>
                  <input
                    type="text"
                    value={editingPopup.buttonName}
                    onChange={(e) => setEditingPopup({ ...editingPopup, buttonName: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Image</label>
                  <input
                    type="text"
                    value={editingPopup.image}
                    onChange={(e) => setEditingPopup({ ...editingPopup, image: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-bold">Type *</label>
                  <select
                    value={editingPopup.type}
                    onChange={(e) => setEditingPopup({ ...editingPopup, type: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-amber-400 cursor-pointer"
                  >
                    <option value="Home Screen Banner">Home Screen Banner</option>
                    <option value="Notice Popup">Notice Popup</option>
                    <option value="Modal Promo">Modal Promo</option>
                  </select>
                </div>
                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setEditingPopup(null)}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const nextPopups = popupsList.map((p) => (p.id === editingPopup.id ? editingPopup : p));
                      const ok = await persistCmsUpdate({ popups: nextPopups });
                      if (ok) onToast(`✅ Popup updated!`);
                      setEditingPopup(null);
                    }}
                    className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shadow-lg cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {handleResetDefaultBannersConfirm && (
          <div
            className="admin-modal-overlay fixed inset-0 z-[100] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div
              className="admin-scroll-container bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-sm max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <h3 className="text-base font-bold text-white font-rajdhani">Confirm Action</h3>
              <p className="text-slate-300 text-xs">{handleResetDefaultBannersConfirm.message}</p>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setPendingConfirmAction(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const action = handleResetDefaultBannersConfirm.onConfirm;
                    setPendingConfirmAction(null);
                    action();
                  }}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl text-xs shadow-lg cursor-pointer"
                >
                  Confirm
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="p-3 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 font-mono">BD Admin App • Isolated Mode</span>
          <button
            type="button"
            onClick={() => {
              if (onLockAdmin) {
                onLockAdmin();
              } else {
                onClose();
              }
            }}
            className="py-1.5 px-4 bg-red-950/70 hover:bg-red-900 text-red-200 border border-red-500/40 text-xs rounded-xl flex items-center gap-1.5 cursor-pointer font-bengali font-bold"
            title="অ্যাডমিন সেশন লক ও লগআউট করুন"
          >
            <Lock className="w-3.5 h-3.5 text-red-400" />
            <span>লক ও লগআউট (Lock Admin)</span>
          </button>
        </div>
      </div>

      {cancelModalMatch && (
        <div
          className="admin-modal-overlay fixed inset-0 z-[105] overflow-y-auto overscroll-y-contain touch-pan-y bg-black/85 flex items-center justify-center p-3 sm:p-4 font-sans text-xs"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <div
            className="admin-scroll-container bg-slate-900 border-2 border-rose-500/50 rounded-2xl w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-y-contain touch-pan-y my-auto p-5 space-y-4 shadow-2xl font-bengali"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white font-rajdhani flex items-center gap-2">
                  <Ban className="w-5 h-5 text-rose-400" />
                  <span>
                    {cancelModalMatch.status === 'cancelled'
                      ? 'বাতিল ম্যাচের এন্ট্রি ফি রিফান্ড'
                      : 'ম্যাচ বাতিল ও রিফান্ড ম্যানেজার'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {cancelModalMatch.title} • Entry: ৳{cancelModalMatch.entryFee}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCancelModalMatch(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {cancelModalMatch.status !== 'cancelled' && (
              <div className="space-y-2">
                <label className="text-slate-300 font-bold block">বাতিলের কারণ (ইউজাররা রেজাল্টে দেখতে পাবে):</label>
                <input
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="কারণ লিখুন..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-rose-400"
                />
              </div>
            )}

            {cancelModalMatch.status === 'cancelled' && (
              <div className="bg-rose-950/40 border border-rose-500/30 rounded-xl p-3 text-rose-200 space-y-1">
                <div className="font-bold">❌ ম্যাচটি বাতিল অবস্থায় আছে</div>
                {cancelModalMatch.cancelReason && (
                  <p className="text-[11px] text-rose-300">কারণ: {cancelModalMatch.cancelReason}</p>
                )}
              </div>
            )}

            {/* Joined Paid Roster */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-300">
                  জয়েন করা প্লেয়ার ({refundRoster.length} জন অ্যাকাউন্ট)
                </span>
                {refundRoster.length > 0 && (
                  <span className="text-[11px] font-mono text-amber-300">
                    মোট পেমেন্ট: ৳{refundRoster.reduce((acc, r) => acc + r.paidAmount, 0)}
                  </span>
                )}
              </div>

              {refundModalLoading ? (
                <div className="text-center py-4 text-slate-400">প্লেয়ার ও পেমেন্ট তালিকা লোড হচ্ছে...</div>
              ) : refundRoster.length === 0 ? (
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-center text-slate-400">
                  এই ম্যাচে কোনো ইউজার জয়েন করেনি। সরাসরি বাতিল করা যাবে।
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                  {refundRoster.map((item) => (
                    <div
                      key={item.userId}
                      className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-white truncate">
                          {item.ign || item.username}{' '}
                          <span className="text-[10px] font-mono text-slate-400">
                            (Slot {item.slots.join(', ')})
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono truncate">
                          User: {item.username} {item.uid ? `| UID: ${item.uid}` : ''} | Paid: ৳{item.paidAmount}
                        </div>
                      </div>

                      {item.paidAmount <= 0 ? (
                        <span className="text-[10px] px-2 py-1 rounded bg-slate-800 text-slate-400 shrink-0">
                          ফ্রি (৳0)
                        </span>
                      ) : item.alreadyRefunded ? (
                        <span className="text-[10px] px-2 py-1 rounded bg-emerald-950 text-emerald-300 border border-emerald-500/40 font-bold shrink-0">
                          ✅ রিফান্ড হয়েছে (৳{item.paidAmount})
                        </span>
                      ) : cancelModalMatch.status === 'cancelled' ? (
                        <button
                          type="button"
                          disabled={cancelLoading}
                          onClick={() => handleRefundPlayersAction({ userIds: [item.userId] })}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          💰 রিফান্ড ৳{item.paidAmount}
                        </button>
                      ) : (
                        <span className="text-[10px] px-2 py-1 rounded bg-amber-950 text-amber-300 border border-amber-500/40 shrink-0">
                          ৳{item.paidAmount} রিফান্ডযোগ্য
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer Action Buttons */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                disabled={cancelLoading}
                onClick={() => setCancelModalMatch(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold cursor-pointer"
              >
                বন্ধ করুন
              </button>

              {cancelModalMatch.status !== 'cancelled' ? (
                <>
                  <button
                    type="button"
                    disabled={cancelLoading}
                    onClick={() => handleConfirmCancelMatch(false)}
                    className="px-4 py-2 bg-rose-700 hover:bg-rose-600 text-white font-bold rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    {cancelLoading ? 'প্রসেস হচ্ছে...' : '❌ শুধু বাতিল করুন (রিফান্ড পরে দেব)'}
                  </button>
                  {refundRoster.some((r) => r.paidAmount > 0 && !r.alreadyRefunded) && (
                    <button
                      type="button"
                      disabled={cancelLoading}
                      onClick={() => handleConfirmCancelMatch(true)}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl shadow-lg cursor-pointer disabled:opacity-50"
                    >
                      {cancelLoading
                        ? 'প্রসেস হচ্ছে...'
                        : `❌ বাতিল ও সব রিফান্ড দিন (৳${refundRoster
                            .filter((r) => !r.alreadyRefunded)
                            .reduce((a, r) => a + r.paidAmount, 0)})`}
                    </button>
                  )}
                </>
              ) : (
                refundRoster.some((r) => r.paidAmount > 0 && !r.alreadyRefunded) && (
                  <button
                    type="button"
                    disabled={cancelLoading}
                    onClick={() => handleRefundPlayersAction({ refundAll: true })}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl shadow-lg cursor-pointer disabled:opacity-50"
                  >
                    {cancelLoading
                      ? 'রিফান্ড হচ্ছে...'
                      : `💰 বাকি সবাইকে রিফান্ড দিন (৳${refundRoster
                          .filter((r) => !r.alreadyRefunded)
                          .reduce((a, r) => a + r.paidAmount, 0)})`}
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {showAdminInstallModal && (
        <InstallModal
          onClose={() => setShowAdminInstallModal(false)}
          deferredPrompt={deferredPrompt || (typeof window !== 'undefined' ? (window as any).deferredInstallPrompt : undefined)}
          adminApkDownloadUrl={adminApkDownloadUrl}
          isAdminMode={true}
        />
      )}
    </div>
  );
};
