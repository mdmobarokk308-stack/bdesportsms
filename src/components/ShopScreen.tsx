import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  CheckCircle2,
  ShieldCheck,
  Zap,
  HelpCircle,
  X,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Phone,
  MessageCircle,
  Facebook,
  Instagram,
  Youtube,
  Mail,
  PlayCircle,
  Flame,
  Wallet,
  CreditCard,
  Lock,
  UserCheck,
  AlertCircle,
  Copy,
  Check,
  PackageCheck,
  Clock,
  RotateCcw,
  ExternalLink,
  Search,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Info,
  ChevronDown,
  ChevronUp,
  Download,
  RefreshCw,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { TOPUP_CATEGORIES, TopupCategoryItem, RechargeOption, TopupProductItem } from '../data/topupData';
import { User, Transaction, AppNotification, VoucherVaultItem, TopupFulfillmentType } from '../types';
import { parseVoucherCode, getPackageRequirement, isVoucherMatchingOption } from '../utils/voucherMatcher';
import { fetchTopupPackagesWithMeta, fetchTopupCategoriesRemote, fetchTopupProductsRemote, placeTopupOrderRemote, getUserToken } from '../api';
import { getTopupImage } from '../data/categoryImages';
import { downloadTransactionReceipt } from '../utils/receiptGenerator';
import { sortTransactionsDesc, groupAndSortOrders, normalizeOrderStatusGroup } from '../utils/orderUtils';

import { useUserTheme } from '../context/UserThemeContext';

type ShopRechargeOption = RechargeOption & {
  fulfillmentType?: TopupFulfillmentType;
  isConfigured?: boolean;
  isActive?: boolean;
  quantityMultiplier?: number;
  voucherDenomination?: string;
};

type ShopCategoryItem = TopupCategoryItem & {
  fulfillmentType?: TopupFulfillmentType;
  rechargeOptions: ShopRechargeOption[];
};

const isValidFulfillmentType = (val: unknown): val is TopupFulfillmentType =>
  val === 'DIRECT_UID_TOPUP' || val === 'INGAME_ACCOUNT' || val === 'VOUCHER_CODE';

export const resolveShopCategoryFulfillment = (
  cat?: Pick<TopupCategoryItem, 'id' | 'type' | 'fulfillmentType'> | null
): TopupFulfillmentType => {
  if (!cat) return 'DIRECT_UID_TOPUP';
  if (isValidFulfillmentType(cat.fulfillmentType)) {
    return cat.fulfillmentType;
  }
  if (cat.id === 'unipin_voucher') return 'VOUCHER_CODE';
  if (cat.type === 'ingame' || cat.id === 'ff_ingame_airdrop') return 'INGAME_ACCOUNT';
  return 'DIRECT_UID_TOPUP';
};

export const buildInitialShopCategories = (
  sourceCategories: TopupCategoryItem[] = TOPUP_CATEGORIES
): ShopCategoryItem[] =>
  sourceCategories.map((cat) => {
    const resolvedFulfillment = resolveShopCategoryFulfillment(cat);
    return {
      ...cat,
      fulfillmentType: resolvedFulfillment,
      rechargeOptions: (cat.rechargeOptions || []).map((opt) => ({
        ...opt,
        fulfillmentType: isValidFulfillmentType(opt.fulfillmentType)
          ? opt.fulfillmentType
          : resolvedFulfillment,
      })),
    };
  });

interface ShopScreenProps {
  user: User;
  transactions?: Transaction[];
  onSuccessOrder: (
    item: any,
    uid: string,
    deliveredCode?: string,
    costInfo?: string,
    paymentMethod?: string,
    passedOrderId?: string,
    createdTxn?: Transaction
  ) => void;
  onOpenWallet?: () => void;
  topupImages?: Record<string, string>;
  settings?: any;
  onRequireLogin?: () => void;
  onToast?: (msg: string) => void;
  onRefresh?: () => Promise<void> | void;
  openOrdersSignal?: number;
}

export const ShopScreen: React.FC<ShopScreenProps> = ({
  user,
  transactions = [],
  onSuccessOrder,
  onOpenWallet,
  topupImages = {},
  settings,
  onRequireLogin,
  onToast,
  onRefresh,
  openOrdersSignal = 0,
}) => {
  const notify = (msg: string) => {
    if (onToast) {
      onToast(msg);
    }
  };
  // Theme sync state via isolated UserThemeContext
  const { isDark: isDarkTheme } = useUserTheme();

  // Messenger, WhatsApp & Telegram Support Links state
  const [messengerLink, setMessengerLink] = useState(() => {
    return (
      settings?.topupMessengerLink ||
      localStorage.getItem('topup_messenger_link') ||
      localStorage.getItem('admin_messenger_link') ||
      localStorage.getItem('permanent_owner_messenger') ||
      'https://m.me/'
    );
  });

  const [whatsappLink, setWhatsappLink] = useState(() => {
    return (
      settings?.topupWhatsappLink ||
      localStorage.getItem('topup_whatsapp_link') ||
      localStorage.getItem('admin_whatsapp_link') ||
      localStorage.getItem('permanent_owner_whatsapp') ||
      'https://wa.me/8801612456053'
    );
  });

  const [telegramLink, setTelegramLink] = useState(() => {
    return (
      settings?.topupTelegramLink ||
      localStorage.getItem('topup_telegram_link') ||
      settings?.tournamentTelegramLink ||
      settings?.telegramLink ||
      localStorage.getItem('tournament_telegram_link') ||
      localStorage.getItem('admin_telegram_link') ||
      localStorage.getItem('permanent_owner_telegram') ||
      'https://t.me/bdesportsms'
    );
  });

  useEffect(() => {
    const syncLinks = () => {
      const mLink =
        settings?.topupMessengerLink ||
        localStorage.getItem('topup_messenger_link') ||
        localStorage.getItem('admin_messenger_link') ||
        localStorage.getItem('permanent_owner_messenger') ||
        'https://m.me/';
      const wLink =
        settings?.topupWhatsappLink ||
        localStorage.getItem('topup_whatsapp_link') ||
        localStorage.getItem('admin_whatsapp_link') ||
        localStorage.getItem('permanent_owner_whatsapp') ||
        'https://wa.me/8801612456053';
      const tLink =
        settings?.topupTelegramLink ||
        localStorage.getItem('topup_telegram_link') ||
        settings?.tournamentTelegramLink ||
        settings?.telegramLink ||
        localStorage.getItem('tournament_telegram_link') ||
        localStorage.getItem('admin_telegram_link') ||
        localStorage.getItem('permanent_owner_telegram') ||
        'https://t.me/bdesportsms';
      setMessengerLink(mLink);
      setWhatsappLink(wLink);
      setTelegramLink(tLink);
    };

    syncLinks();

    window.addEventListener('topupSupportUpdated', syncLinks);
    window.addEventListener('messengerLinkUpdated', syncLinks);
    window.addEventListener('storage', syncLinks);
    return () => {
      window.removeEventListener('topupSupportUpdated', syncLinks);
      window.removeEventListener('messengerLinkUpdated', syncLinks);
      window.removeEventListener('storage', syncLinks);
    };
  }, [settings?.topupMessengerLink, settings?.topupWhatsappLink, settings?.topupTelegramLink]);

  // Voucher Vault & Live Automatic Stock Check State
  const [vaultList, setVaultList] = useState<VoucherVaultItem[]>(() => {
    try {
      const stored = localStorage.getItem('admin_voucher_vault');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const [outOfStockMap, setOutOfStockMap] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('admin_out_of_stock_map');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    const syncStockData = () => {
      try {
        const stored = localStorage.getItem('admin_voucher_vault');
        if (stored) setVaultList(JSON.parse(stored));
      } catch {}
      try {
        const rawMap = localStorage.getItem('admin_out_of_stock_map');
        if (rawMap) setOutOfStockMap(JSON.parse(rawMap));
      } catch {}
    };

    syncStockData();
    const intervalId = setInterval(syncStockData, 2000);
    window.addEventListener('storage', syncStockData);
    window.addEventListener('appDataUpdated', syncStockData);
    window.addEventListener('vouchersUpdated', syncStockData);
    return () => {
      clearInterval(intervalId);
      window.removeEventListener('storage', syncStockData);
      window.removeEventListener('appDataUpdated', syncStockData);
      window.removeEventListener('vouchersUpdated', syncStockData);
    };
  }, []);

  const [categories, setCategories] = useState<ShopCategoryItem[]>(() =>
    buildInitialShopCategories(TOPUP_CATEGORIES)
  );
  const [products, setProducts] = useState<TopupProductItem[]>([]);

  // Sync server-authoritative products
  useEffect(() => {
    let isMounted = true;
    fetchTopupProductsRemote(undefined, false).then((serverProds) => {
      if (isMounted && Array.isArray(serverProds)) {
        setProducts(serverProds);
      }
    });
    return () => { isMounted = false; };
  }, []);

  // Sync server-authoritative categories & packages dynamically (updates prices, adds new variations, removes archived/deleted ones)
  useEffect(() => {
    let isMounted = true;

    const applyCatalogMerge = (
      serverCats: any[],
      pkgs: any[],
      archivedIds: string[]
    ) => {
      const archivedSet = new Set(archivedIds);
      const allPkgs = Array.isArray(pkgs) ? pkgs : [];
      const disabledPkgIds = new Set(
        allPkgs
          .filter(
            (p: any) =>
              p &&
              (p.isArchived || p.isActive === false || p.isConfigured === false || Number(p.price) <= 0)
          )
          .map((p: any) => String(p.id))
      );

      const baseCategories: ShopCategoryItem[] =
        Array.isArray(serverCats) && serverCats.length > 0
          ? serverCats
              .map((sc: any) => {
                const localMatch = TOPUP_CATEGORIES.find((lc) => lc.id === sc.id);
                const resolvedFulfillment: TopupFulfillmentType =
                  sc.fulfillmentType === 'DIRECT_UID_TOPUP' ||
                  sc.fulfillmentType === 'INGAME_ACCOUNT' ||
                  sc.fulfillmentType === 'VOUCHER_CODE'
                    ? sc.fulfillmentType
                    : sc.id === 'unipin_voucher'
                    ? 'VOUCHER_CODE'
                    : (sc.type || localMatch?.type) === 'ingame'
                    ? 'INGAME_ACCOUNT'
                    : 'DIRECT_UID_TOPUP';
                return {
                  id: sc.id,
                  title: sc.title || localMatch?.title || 'Topup',
                  bengaliTitle: sc.bengaliTitle || localMatch?.bengaliTitle || sc.title || 'Topup',
                  categoryTag: sc.categoryTag || localMatch?.categoryTag || 'Ai ডেলিভারি',
                  serverTag: sc.serverTag || localMatch?.serverTag,
                  iconType: (sc.iconType || localMatch?.iconType || 'idcode') as TopupCategoryItem['iconType'],
                  type: (sc.type || localMatch?.type || 'uid') as 'uid' | 'ingame',
                  fulfillmentType: resolvedFulfillment,
                  badgeColor: sc.badgeColor || localMatch?.badgeColor,
                  subtitle: sc.subtitle || localMatch?.subtitle || '',
                  rechargeOptions: (localMatch?.rechargeOptions || []).map((opt) => ({
                    ...opt,
                    fulfillmentType: resolvedFulfillment,
                  })),
                  slot: typeof sc.slot === 'number' && !isNaN(sc.slot) ? sc.slot : 999,
                  rules: localMatch?.rules || [],
                };
              })
              .sort((a: any, b: any) => {
                const slotA = typeof a.slot === 'number' && !isNaN(a.slot) ? a.slot : 999;
                const slotB = typeof b.slot === 'number' && !isNaN(b.slot) ? b.slot : 999;
                return slotA - slotB;
              })
          : buildInitialShopCategories(TOPUP_CATEGORIES);

      const activePkgs = allPkgs.filter(
        (p: any) =>
          p &&
          !p.isArchived &&
          p.isActive !== false &&
          p.isConfigured !== false &&
          Number(p.price) > 0
      );

      const mergedWithPackages = baseCategories.map((cat) => {
        const nextOptions: ShopRechargeOption[] = cat.rechargeOptions
          .filter((opt) => !archivedSet.has(opt.id) && !disabledPkgIds.has(opt.id) && Number(opt.price) > 0)
          .map((opt) => {
            const match = activePkgs.find(
              (p: any) =>
                p.id === opt.id ||
                (p.categoryId === cat.id &&
                  p.name &&
                  opt.name &&
                  p.name.toLowerCase() === opt.name.toLowerCase())
            );
            if (match) {
              return {
                ...opt,
                name: match.name || opt.name,
                price: match.price,
                isOutOfStock: match.isOutOfStock !== undefined ? match.isOutOfStock : opt.isOutOfStock,
                badge: match.badge !== undefined ? match.badge : opt.badge,
                productId: match.productId || opt.productId,
                fulfillmentType: match.fulfillmentType || cat.fulfillmentType,
                isConfigured: match.isConfigured,
                isActive: match.isActive,
                quantityMultiplier: match.quantityMultiplier,
                voucherDenomination: match.voucherDenomination,
              };
            }
            return opt;
          });

        // Append newly created / configured packages belonging to this category
        activePkgs.forEach((p: any) => {
          if (p.categoryId !== cat.id) return;
          const alreadyExists = nextOptions.some(
            (opt) =>
              opt.id === p.id ||
              (p.name && opt.name && p.name.toLowerCase() === p.name.toLowerCase())
          );
          if (!alreadyExists) {
            nextOptions.push({
              id: p.id,
              name: p.name,
              price: p.price,
              isOutOfStock: Boolean(p.isOutOfStock),
              badge: p.badge,
              productId: p.productId,
              amountNumber: typeof p.diamondAmount === 'number' ? p.diamondAmount : undefined,
              fulfillmentType: p.fulfillmentType || cat.fulfillmentType,
              isConfigured: p.isConfigured,
              isActive: p.isActive,
              quantityMultiplier: p.quantityMultiplier,
              voucherDenomination: p.voucherDenomination,
            });
          }
        });

        return {
          ...cat,
          rechargeOptions: nextOptions,
        };
      });

      setCategories(mergedWithPackages);

      setActiveCategory((prevCat) => {
        if (!prevCat) return prevCat;
        return mergedWithPackages.find((c) => c.id === prevCat.id) || prevCat;
      });

      setSelectedOption((prev) => {
        if (!prev) return prev;
        if (archivedSet.has(prev.id) || disabledPkgIds.has(prev.id)) return null;
        const match = activePkgs.find(
          (p: any) => p.id === prev.id || (p.name && prev.name && p.name.toLowerCase() === prev.name.toLowerCase())
        );
        return match
          ? {
              ...prev,
              name: match.name || prev.name,
              price: match.price,
              isOutOfStock: match.isOutOfStock,
              badge: match.badge !== undefined ? match.badge : prev.badge,
              productId: match.productId || prev.productId,
              fulfillmentType: match.fulfillmentType || prev.fulfillmentType,
              isConfigured: match.isConfigured,
              isActive: match.isActive,
              quantityMultiplier: match.quantityMultiplier,
              voucherDenomination: match.voucherDenomination,
            }
          : prev;
      });
    };

    const syncCatalog = () => {
      Promise.all([fetchTopupCategoriesRemote(false), fetchTopupPackagesWithMeta(false)]).then(
        ([serverCats, pkgMeta]) => {
          if (!isMounted) return;
          applyCatalogMerge(serverCats, pkgMeta.packages, pkgMeta.archivedIds);
        }
      );
    };

    syncCatalog();
    window.addEventListener('appDataUpdated', syncCatalog);
    return () => {
      isMounted = false;
      window.removeEventListener('appDataUpdated', syncCatalog);
    };
  }, []);

  // Helper function to check if a package option is STOCK OUT
  // Strictly isolated: ONLY VOUCHER_CODE categories inspect the Voucher Vault;
  // DIRECT_UID_TOPUP and INGAME_ACCOUNT rely purely on explicit package stock flags.
  const isOptionOutOfStock = (opt: ShopRechargeOption, cat: ShopCategoryItem) => {
    if (opt.isOutOfStock) return true;
    if (outOfStockMap[opt.id] === true || outOfStockMap[opt.name] === true) return true;
    if (opt.isActive === false || opt.isConfigured === false || Number(opt.price) <= 0) return true;

    const fType = resolveShopCategoryFulfillment(cat);
    if (fType !== 'VOUCHER_CODE') {
      return false;
    }

    if (vaultList.length > 0) {
      const unused = vaultList.filter((v) => !v.isUsed);
      if (unused.length === 0) {
        return true;
      }

      const multiplierMatch = opt.name.match(/^(\d+)X\s+/i);
      const requiredCount = multiplierMatch ? parseInt(multiplierMatch[1], 10) : 1;

      const matchingCount = unused.filter((v) =>
        isVoucherMatchingOption(v.packageCategory || '', opt.name, opt.id, opt.voucherDenomination)
      ).length;

      if (matchingCount < requiredCount) {
        return true;
      }
    }

    return false;
  };

  // State for Navigation / Detail View
  const [activeCategory, setActiveCategory] = useState<ShopCategoryItem | null>(null);
  const [selectedOption, setSelectedOption] = useState<ShopRechargeOption | null>(null);
  const [playerUid, setPlayerUid] = useState(user.freeFireUid || '');
  
  // Ingame form state
  const [accountType, setAccountType] = useState<'Facebook' | 'Gmail' | 'Twitter'>('Facebook');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountPassword, setAccountPassword] = useState('');
  const [backupCodes, setBackupCodes] = useState('');

  // Payment state (Supports Wallet Pay and Direct Send Money via bKash, Nagad, Rocket, Upay)
  const [paymentOption, setPaymentOption] = useState<'wallet' | 'instant'>('wallet');
  const [showOnlinePaymentModal, setShowOnlinePaymentModal] = useState(false);
  const [selectedSendMoneyMethod, setSelectedSendMoneyMethod] = useState<'nagad' | 'rocket' | 'bkash' | 'upay'>('nagad');
  const [senderPhone, setSenderPhone] = useState('');
  const [senderTrxId, setSenderTrxId] = useState('');
  const [copiedReceiverNumber, setCopiedReceiverNumber] = useState(false);
  const [paymentSubmissionError, setPaymentSubmissionError] = useState<string | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [orderSuccessData, setOrderSuccessData] = useState<{
    orderId: string;
    itemTitle: string;
    optionName: string;
    price: number;
    account: string;
    method: string;
    deliveredCode?: string;
    isAutoDelivered: boolean;
    status: 'approved' | 'pending';
    costSummary?: string;
    fulfillmentType?: TopupFulfillmentType;
  } | null>(null);

  // UI state
  const [showNotice, setShowNotice] = useState(true);
  const [activeSlide, setActiveSlide] = useState(0);
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const [touchEnd, setTouchEnd] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [activeVideoModalUrl, setActiveVideoModalUrl] = useState<string | null>(null);
  const [showTutorialModal, setShowTutorialModal] = useState(false);
  const [showBackupGuideModal, setShowBackupGuideModal] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  // My Orders Modal state
  const [showOrdersModal, setShowOrdersModal] = useState(false);
  const [isRefreshingOrders, setIsRefreshingOrders] = useState(false);
  const [ordersFilter, setOrdersFilter] = useState<'all' | 'approved' | 'pending' | 'rejected'>('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [copiedOrderId, setCopiedOrderId] = useState<string | null>(null);
  const [copiedVoucherPin, setCopiedVoucherPin] = useState<string | null>(null);
  const [expandedIssueId, setExpandedIssueId] = useState<string | null>(null);

  useEffect(() => {
    if (openOrdersSignal > 0) {
      setActiveCategory(null);
      setOrderSuccessData(null);
      setShowOnlinePaymentModal(false);
      setShowOrdersModal(true);
      if (onRefresh) {
        Promise.resolve(onRefresh()).catch(() => {});
      }
    }
  }, [openOrdersSignal]);

  useEffect(() => {
    if (!showOrdersModal || !onRefresh) return;
    Promise.resolve(onRefresh()).catch(() => {});
    const timer = setInterval(() => {
      Promise.resolve(onRefresh()).catch(() => {});
    }, 4500);
    return () => clearInterval(timer);
  }, [showOrdersModal]);

  // Shop Carousel slides supporting Video embed tutorial & Category offer redirects
  const SHOP_SLIDES = [
    {
      id: 'shop-slide-1',
      title: 'কিভাবে ১ সেকেন্ডে ডায়মন্ড টপ-আপ করবেন?',
      subtitle: '⚡ ১ সেকেন্ড ডেলিভারি | 🕒 ২৪ ঘণ্টা সেবা',
      tag: '100% AI DELIVERY',
      type: 'video',
      videoEmbedUrl: 'https://www.youtube.com/embed/kXYiU_JCYtU',
      actionText: 'ক্লিক করে ভিডিও দেখুন',
      actionType: 'video',
      bgGradient: 'from-black via-slate-900 to-red-950',
      badgeBg: 'bg-red-600 text-white',
      btnBg: 'bg-red-600 hover:bg-red-700 text-white',
      icon: '💎',
    },
    {
      id: 'shop-slide-2',
      title: 'কিভাবে ১ সেকেন্ডে ইউনিপিন দিয়ে টপ-আপ করবেন?',
      subtitle: 'ইউনিপিন ভাউচার কোড দিয়ে সবচেয়ে কম রেটে টপআপ করুন',
      tag: 'UNIPIN VOUCHER',
      type: 'topup_category',
      topupCategoryId: 'unipin_voucher',
      actionType: 'topup_category',
      actionText: 'টিউটোরিয়াল ও অফার',
      bgGradient: 'from-indigo-950 via-slate-900 to-purple-950',
      badgeBg: 'bg-cyan-500 text-slate-950',
      btnBg: 'bg-cyan-500 hover:bg-cyan-400 text-slate-950',
      icon: '🎫',
    },
    {
      id: 'shop-slide-3',
      title: 'উইকলি + মান্থলি মেগা কম্বো অফার',
      subtitle: 'BD SERVER INSTANT অটো ডেলিভারি ⚡',
      tag: 'SPECIAL COMBO',
      type: 'topup_category',
      topupCategoryId: 'weekly_monthly_offer',
      actionType: 'topup_category',
      actionText: 'কম্বো অফারটি দেখুন',
      bgGradient: 'from-emerald-950 via-slate-900 to-amber-950',
      badgeBg: 'bg-amber-500 text-slate-950',
      btnBg: 'bg-amber-500 hover:bg-amber-400 text-slate-950',
      icon: '👑',
    },
    {
      id: 'shop-slide-4',
      title: 'ইন্দোনেশিয়া সার্ভার স্পেশাল টপআপ',
      subtitle: 'ইন্দোনেশিয়া সার্ভারের জন্য বিশেষ ছাড় ও ফাস্ট আই-ডি টপআপ',
      tag: 'INDONESIA SERVER',
      type: 'topup_category',
      topupCategoryId: 'indonesia_uid',
      actionType: 'topup_category',
      actionText: 'অফারটি দেখুন',
      bgGradient: 'from-blue-950 via-slate-900 to-indigo-950',
      badgeBg: 'bg-blue-500 text-white',
      btnBg: 'bg-blue-600 hover:bg-blue-500 text-white',
      icon: '🇮🇩',
    },
  ];

  // Auto slide carousel
  useEffect(() => {
    if (isDragging) return;
    const timer = setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SHOP_SLIDES.length);
    }, 4500);
    return () => clearInterval(timer);
  }, [isDragging, SHOP_SLIDES.length]);

  // Touch handlers for finger swiping on mobile
  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStart(e.targetTouches[0].clientX);
    setIsDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStart === null) return;
    const currentTouch = e.targetTouches[0].clientX;
    const diff = currentTouch - touchStart;
    setTouchEnd(currentTouch);
    setDragOffset(diff);
  };

  const handleTouchEnd = () => {
    if (touchStart !== null && touchEnd !== null) {
      const distance = touchStart - touchEnd;
      const isLeftSwipe = distance > 40;
      const isRightSwipe = distance < -40;

      if (isLeftSwipe) {
        setActiveSlide((prev) => (prev + 1) % SHOP_SLIDES.length);
      } else if (isRightSwipe) {
        setActiveSlide((prev) => (prev - 1 + SHOP_SLIDES.length) % SHOP_SLIDES.length);
      }
    }
    setTouchStart(null);
    setTouchEnd(null);
    setIsDragging(false);
    setDragOffset(0);
  };

  // Mouse handlers for desktop dragging
  const handleMouseDown = (e: React.MouseEvent) => {
    setTouchStart(e.clientX);
    setIsDragging(true);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || touchStart === null) return;
    const diff = e.clientX - touchStart;
    setTouchEnd(e.clientX);
    setDragOffset(diff);
  };

  const handleMouseUp = () => {
    if (isDragging) {
      handleTouchEnd();
    }
  };

  // Banner slide click handler
  const handleSlideClick = (slide: (typeof SHOP_SLIDES)[0]) => {
    if (Math.abs(dragOffset) > 10) return;

    if (slide.type === 'video' || slide.actionType === 'video') {
      const embedUrl = slide.videoEmbedUrl || 'https://www.youtube.com/embed/kXYiU_JCYtU';
      setActiveVideoModalUrl(embedUrl);
      setShowTutorialModal(true);
      return;
    }

    if (slide.actionType === 'topup_category' && slide.topupCategoryId) {
      const targetCat = categories.find((c) => c.id === slide.topupCategoryId);
      if (targetCat) {
        handleSelectCategory(targetCat);
        return;
      }
    }

    const defaultCat = categories.find((c) => c.id === 'idcode_bd') || categories[0] || TOPUP_CATEGORIES[0];
    if (defaultCat) handleSelectCategory(defaultCat);
  };

  // Top-up orders list (filtered from transactions and sorted descending by timestamp)
  const topupOrders = sortTransactionsDesc(
    (transactions || []).filter(
      (t) =>
        t.type === 'topup_purchase' ||
        Boolean(t.orderId) ||
        (t.description &&
          (t.description.toLowerCase().includes('top-up') ||
            t.description.toLowerCase().includes('diamond') ||
            t.description.toLowerCase().includes('voucher') ||
            t.description.toLowerCase().includes('membership')))
    )
  );

  // Filtered orders for modal (preserves descending timestamp sort)
  const filteredOrders = topupOrders.filter((ord) => {
    const group = normalizeOrderStatusGroup(ord.status);
    if (ordersFilter !== 'all' && group !== ordersFilter) return false;
    if (orderSearch.trim()) {
      const q = orderSearch.toLowerCase();
      const idMatch = (ord.orderId || ord.id || '').toLowerCase().includes(q);
      const pkgMatch = (ord.packageName || ord.description || '').toLowerCase().includes(q);
      const uidMatch = (ord.targetUid || '').toLowerCase().includes(q);
      const trxMatch = (ord.trxId || '').toLowerCase().includes(q);
      return idMatch || pkgMatch || uidMatch || trxMatch;
    }
    return true;
  });

  const groupedOrders = groupAndSortOrders(filteredOrders);

  // When a category is selected, auto select first in-stock recharge option
  const handleSelectCategory = (cat: ShopCategoryItem) => {
    setActiveCategory(cat);
    const available =
      cat.rechargeOptions.find((opt) => !isOptionOutOfStock(opt, cat)) ||
      cat.rechargeOptions[0] ||
      null;
    setSelectedOption(available);
    setOrderSuccessData(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleReorder = (order: Transaction) => {
    setShowOrdersModal(false);
    const catalog: ShopCategoryItem[] =
      categories.length > 0
        ? categories
        : TOPUP_CATEGORIES.map((c) => ({
            ...c,
            fulfillmentType: c.type === 'ingame' ? 'INGAME_ACCOUNT' : 'DIRECT_UID_TOPUP',
          }));
    let matchedCat = order.categoryId
      ? catalog.find((c) => c.id === order.categoryId) || catalog[0]
      : catalog[0];
    const desc = (order.packageName || order.description || '').toLowerCase();
    if (!order.categoryId || matchedCat === catalog[0]) {
      if (order.fulfillmentType === 'VOUCHER_CODE' || desc.includes('unipin') || desc.includes('voucher')) {
        matchedCat = catalog.find((c) => c.id === 'unipin_voucher' || resolveShopCategoryFulfillment(c) === 'VOUCHER_CODE') || catalog[0];
      } else if (desc.includes('indonesia')) {
        matchedCat = catalog.find((c) => c.id === 'indonesia_uid') || catalog[0];
      } else if (desc.includes('weekly') || desc.includes('monthly') || desc.includes('membership')) {
        matchedCat = catalog.find((c) => c.id === 'weekly_monthly_offer' || c.id === 'weekly_bd') || catalog[0];
      } else if (desc.includes('airdrop')) {
        matchedCat = catalog.find((c) => c.id === 'ff_ingame_airdrop') || catalog[0];
      } else if (desc.includes('level up')) {
        matchedCat = catalog.find((c) => c.id === 'levelup_bd') || catalog[0];
      }
    }

    setActiveCategory(matchedCat);
    if (order.targetUid && resolveShopCategoryFulfillment(matchedCat) === 'DIRECT_UID_TOPUP') {
      setPlayerUid(order.targetUid);
    }
    const matchedOpt =
      matchedCat.rechargeOptions.find(
        (opt) =>
          (order.packageId && opt.id === order.packageId) ||
          desc.includes(opt.name.toLowerCase()) ||
          opt.price === order.amount
      ) ||
      matchedCat.rechargeOptions[2] ||
      matchedCat.rechargeOptions[0] ||
      null;

    setSelectedOption(matchedOpt);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Helper to copy text
  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 2000);
  };

  const getReceiverNumber = (method: 'bkash' | 'nagad' | 'rocket' | 'upay') => {
    if (method === 'bkash') {
      return (settings?.topupBkashNumber || localStorage.getItem('topup_bkash_number') || '01612456053').trim();
    }
    if (method === 'nagad') {
      return (settings?.topupNagadNumber || localStorage.getItem('topup_nagad_number') || '01612456053').trim();
    }
    if (method === 'rocket') {
      return (settings?.topupRocketNumber || localStorage.getItem('topup_rocket_number') || '01612456053').trim();
    }
    if (method === 'upay') {
      return (settings?.topupUpayNumber || localStorage.getItem('topup_upay_number') || '01612456053').trim();
    }
    return '01612456053';
  };

  const getUssdCode = (method: 'bkash' | 'nagad' | 'rocket' | 'upay') => {
    if (method === 'bkash') return '*247#';
    if (method === 'nagad') return '*167#';
    if (method === 'rocket') return '*322#';
    if (method === 'upay') return '*268#';
    return '*167#';
  };

  const normalizeBdPhone = (val: string) => {
    const digits = String(val || '').replace(/\D/g, '');
    if (digits.startsWith('880') && digits.length >= 13) return '0' + digits.slice(3, 13);
    if (digits.startsWith('88') && digits.length >= 13) return digits.slice(2, 13);
    return digits;
  };

  const getAllAdminReceivingNumbers = () => {
    const candidates = [
      getReceiverNumber('bkash'),
      getReceiverNumber('nagad'),
      getReceiverNumber('rocket'),
      getReceiverNumber('upay'),
      settings?.bkashNumber,
      settings?.nagadNumber,
      settings?.rocketNumber,
      settings?.upayNumber,
      settings?.tournamentBkashNumber,
      settings?.tournamentNagadNumber,
      settings?.tournamentRocketNumber,
      settings?.topupBkashNumber,
      settings?.topupNagadNumber,
      settings?.topupRocketNumber,
      settings?.topupUpayNumber,
    ];
    return new Set(candidates.map((n) => normalizeBdPhone(String(n || ''))).filter((n) => n.length >= 10));
  };

  const handleConfirmSendMoneyPayment = async () => {
    if (!activeCategory || !selectedOption) return;

    const cleanPhone = normalizeBdPhone(senderPhone.trim());
    const cleanTrx = senderTrxId.trim().toUpperCase();

    if (!/^01[3-9]\d{8}$/.test(cleanPhone)) {
      setPaymentSubmissionError('⚠️ অনুগ্রহ করে সঠিক ১১ ডিজিটের প্রেরক মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)!');
      return;
    }

    if (getAllAdminReceivingNumbers().has(cleanPhone)) {
      const errMsg = '⚠️ এটি এডমিনের টাকা গ্রহণ করার নম্বর! এখানে আপনার নিজের যে নম্বর থেকে টাকা পাঠিয়েছেন সেই নম্বরটি দিন।';
      setPaymentSubmissionError(errMsg);
      notify(errMsg);
      return;
    }

    if (!cleanTrx || cleanTrx.length < 5) {
      setPaymentSubmissionError('⚠️ অনুগ্রহ করে সঠিক Transaction ID (TrxID) দিন (কমপক্ষে ৫ সংখ্যা/অক্ষর)!');
      return;
    }

    const fType = resolveShopCategoryFulfillment(activeCategory);
    if (isOptionOutOfStock(selectedOption, activeCategory)) {
      setPaymentSubmissionError('⚠️ এই প্যাকেজটির স্টক বর্তমানে শেষ (STOCK OUT)।');
      return;
    }

    setPaymentSubmissionError(null);
    setIsProcessing(true);

    try {
      const res = await placeTopupOrderRemote({
        packageId: selectedOption.id,
        playerUid: fType === 'DIRECT_UID_TOPUP' ? playerUid.trim() : undefined,
        accountType: fType === 'INGAME_ACCOUNT' ? accountType : undefined,
        accountNumber: fType === 'INGAME_ACCOUNT' ? accountNumber.trim() : undefined,
        accountPassword: fType === 'INGAME_ACCOUNT' ? accountPassword.trim() : undefined,
        backupCodes: fType === 'INGAME_ACCOUNT' ? backupCodes.trim() : undefined,
        paymentMethod: selectedSendMoneyMethod,
        senderNumber: cleanPhone,
        trxId: cleanTrx,
        userId: user?.id,
        username: user?.username,
      });

      setIsProcessing(false);

      if (!res.success || !res.orderId) {
        setPaymentSubmissionError(res.error || 'পেমেন্ট সম্পন্ন করতে ব্যর্থ হয়েছে!');
        notify(`❌ ${res.error || 'পেমেন্ট সম্পন্ন করতে ব্যর্থ হয়েছে!'}`);
        return;
      }

      const orderId = res.orderId;
      setShowOnlinePaymentModal(false);
      setSenderPhone('');
      setSenderTrxId('');

      const targetAccountLabel =
        fType === 'DIRECT_UID_TOPUP'
          ? `UID: ${playerUid.trim()}`
          : fType === 'VOUCHER_CODE'
          ? 'UniPin Voucher Delivery (My Orders)'
          : `${accountType}: ${accountNumber.trim()}`;

      setOrderSuccessData({
        orderId,
        itemTitle: activeCategory.title,
        optionName: selectedOption.name,
        price: selectedOption.price,
        account: targetAccountLabel,
        method: `${selectedSendMoneyMethod.toUpperCase()} Send Money`,
        deliveredCode: undefined,
        isAutoDelivered: false,
        status: 'pending',
        fulfillmentType: fType,
        costSummary: `⏳ ট্রানজেকশন আইডি: ${cleanTrx} (এডমিন ভেরিফিকেশন অপেক্ষমান)`,
      });

      try {
        confetti({
          particleCount: 80,
          spread: 80,
          origin: { y: 0.5 },
        });
      } catch {}

      notify(
        fType === 'VOUCHER_CODE'
          ? '✅ আপনার ভাউচার পেমেন্ট রিকোয়েস্ট জমা হয়েছে! এডমিন ভেরিফাই করার পর My Orders-এ কোড পাবেন।'
          : '✅ আপনার পেমেন্ট রিকোয়েস্ট সফলভাবে জমা হয়েছে! এডমিন ভেরিফাই করে ডায়মন্ড প্রদান করবেন।'
      );

      if (onSuccessOrder) {
        onSuccessOrder(
          {
            id: selectedOption.id,
            name: `${activeCategory.title} - ${selectedOption.name}`,
            amount: selectedOption.name,
            price: selectedOption.price,
            category: 'diamond',
            icon: fType === 'VOUCHER_CODE' ? '🎫' : '💎',
          },
          fType === 'DIRECT_UID_TOPUP'
            ? playerUid.trim()
            : fType === 'VOUCHER_CODE'
            ? 'VOUCHER_CODE'
            : accountNumber.trim(),
          undefined,
          `TrxID: ${cleanTrx}`,
          `${selectedSendMoneyMethod.toUpperCase()} Send Money`,
          orderId,
          res.transaction
        );
      }
    } catch (e: any) {
      setIsProcessing(false);
      setPaymentSubmissionError(e?.message || 'সার্ভার যোগাযোগ ত্রুটি হয়েছে!');
    }
  };

  // Process purchase
  const handleStartPurchase = () => {
    if (!activeCategory || !selectedOption) return;

    if (isOptionOutOfStock(selectedOption, activeCategory)) {
      notify('⚠️ এই প্যাকেজটির স্টক বর্তমানে শেষ অথবা এখনও সক্রিয় নয়!');
      return;
    }

    const fType = resolveShopCategoryFulfillment(activeCategory);

    // Strict fulfillment-mode validation
    if (fType === 'DIRECT_UID_TOPUP') {
      const cleanUid = playerUid.trim();
      if (!/^\d{6,15}$/.test(cleanUid)) {
        notify('⚠️ অনুগ্রহ করে সঠিক সংখ্যার Free Fire Player ID (UID) দিন (কমপক্ষে ৬ ডিজিট)!');
        return;
      }
    } else if (fType === 'INGAME_ACCOUNT') {
      if (!accountNumber.trim()) {
        notify('⚠️ অনুগ্রহ করে আপনার ফেসবুক/জিমেইল আইডি বা নাম্বার দিন!');
        return;
      }
      if (!accountPassword.trim()) {
        notify('⚠️ অনুগ্রহ করে পাসওয়ার্ড দিন!');
        return;
      }
      if (!backupCodes.trim()) {
        notify('⚠️ অনুগ্রহ করে ব্যাকআপ কোড বা হোয়াটসঅ্যাপ নাম্বার দিন!');
        return;
      }
    }

    // If Instant Pay (Send Money via bKash/Nagad/Rocket/Upay) is chosen, open dedicated Online Payment Modal directly!
    if (paymentOption === 'instant') {
      setPaymentSubmissionError(null);
      setShowOnlinePaymentModal(true);
      return;
    }

    // For Wallet Pay only: verify user is logged in
    const isGuest = Boolean(
      (!user || !user.id || user.id === 'guest' || user.username === 'Guest User' || user.isGuest === true) &&
      !getUserToken() &&
      !localStorage.getItem('ff_tournament_user')
    );
    if (isGuest) {
      if (onRequireLogin) onRequireLogin();
      return;
    }

    const currentDiamondBal = user.diamondBalance ?? 0;
    if (currentDiamondBal < selectedOption.price) {
      notify(
        `⚠️ আপনার ডায়মন্ড ওয়ালেট ব্যালেন্স অপর্যাপ্ত (আছে ৳${currentDiamondBal}, প্রয়োজন ৳${selectedOption.price})। অনুগ্রহ করে ডায়মন্ড ওয়ালেটে টাকা অ্যাড করুন অথবা 'Instant Pay' নির্বাচন করে সরাসরি বিকাশ/নগদ/রকেট/উপায়-এ পেমেন্ট করুন।`
      );
      return;
    }

    // Process with Server-Authoritative Wallet Topup (/api/topup/order)
    setIsProcessing(true);
    placeTopupOrderRemote({
      packageId: selectedOption.id,
      playerUid: fType === 'DIRECT_UID_TOPUP' ? playerUid.trim() : undefined,
      accountType: fType === 'INGAME_ACCOUNT' ? accountType : undefined,
      accountNumber: fType === 'INGAME_ACCOUNT' ? accountNumber.trim() : undefined,
      accountPassword: fType === 'INGAME_ACCOUNT' ? accountPassword.trim() : undefined,
      backupCodes: fType === 'INGAME_ACCOUNT' ? backupCodes.trim() : undefined,
      paymentMethod: 'wallet',
    }).then((res) => {
      setIsProcessing(false);
      if (!res.success || !res.orderId) {
        notify(`❌ ${res.error || 'টপ-আপ অর্ডার সম্পন্ন করতে ব্যর্থ হয়েছে!'}`);
        return;
      }

      const orderId = res.orderId;
      const targetAccount =
        fType === 'DIRECT_UID_TOPUP'
          ? playerUid.trim()
          : fType === 'VOUCHER_CODE'
          ? 'VOUCHER_CODE'
          : accountNumber.trim();
      const isCompletedAutoDelivery =
        fType === 'VOUCHER_CODE' && Boolean(res.isAutoDelivered && res.deliveredCode);

      setOrderSuccessData({
        orderId,
        itemTitle: activeCategory.title,
        optionName: selectedOption.name,
        price: selectedOption.price,
        account:
          fType === 'DIRECT_UID_TOPUP'
            ? `UID: ${playerUid.trim()}`
            : fType === 'VOUCHER_CODE'
            ? 'UniPin Voucher Delivery (My Orders)'
            : `${accountType}: ${accountNumber.trim()}`,
        method: 'MS Wallet',
        deliveredCode: isCompletedAutoDelivery ? res.deliveredCode : undefined,
        isAutoDelivered: isCompletedAutoDelivery,
        status: isCompletedAutoDelivery ? 'approved' : 'pending',
        fulfillmentType: fType,
        costSummary: isCompletedAutoDelivery
          ? '⚡ ইউনিপিন ভাউচার ভল্ট থেকে সাথে সাথে ডেলিভার্ড'
          : '⏳ অর্ডারটি পেন্ডিং রয়েছে (এডমিন ডেলিভারি / ভেরিফিকেশন)',
      });

      try {
        confetti({
          particleCount: 80,
          spread: 80,
          origin: { y: 0.5 },
        });
      } catch {}

      onSuccessOrder(
        {
          id: selectedOption.id,
          name: `${activeCategory.title} - ${selectedOption.name}`,
          amount: selectedOption.name,
          price: selectedOption.price,
          category: 'diamond',
          icon: fType === 'VOUCHER_CODE' ? '🎫' : '💎',
        },
        targetAccount,
        isCompletedAutoDelivery ? res.deliveredCode : undefined,
        isCompletedAutoDelivery ? 'Voucher Auto-Delivery' : 'Pending Admin',
        'MS Wallet',
        orderId,
        res.transaction
      );
    }).catch((err) => {
      setIsProcessing(false);
      notify(`❌ ${err?.message || 'সার্ভার ত্রুটি, অনুগ্রহ করে পুনরায় চেষ্টা করুন।'}`);
    });
  };

  // Render Category Icon Visual with real Free Fire Character artwork matching reference image
  const renderCardGraphic = (iconType: string, bengaliTitle: string) => {
    // Map real Free Fire character artwork for each category
    const imageSrc = getTopupImage(iconType, topupImages);
    let bannerText = bengaliTitle.replace('\n', ' ');

    if (iconType === 'idcode') {
      bannerText = 'আইডি কোড টপআপ';
    } else if (iconType === 'indonesia') {
      bannerText = 'ইন্দোনেশিয়া সার্ভার';
    } else if (iconType === 'airdrop') {
      bannerText = 'ইনগেম এয়ারড্রপ';
    } else if (iconType === 'levelup') {
      bannerText = 'লেভেল আপ পাস';
    } else if (iconType === 'weekly_lite') {
      bannerText = 'উইকলি লাইট';
    } else if (iconType === 'weekly') {
      bannerText = 'উইকলি মেম্বারশিপ';
    } else if (iconType === 'monthly') {
      bannerText = 'মান্থলি মেম্বারশিপ';
    } else if (iconType === 'weekly_monthly') {
      bannerText = 'উইকলি মান্থলি কম্বো';
    } else if (iconType === 'unipin') {
      bannerText = 'ইউনিপিন ভাউচার 🎫';
    }

    return (
      <div className="relative w-full aspect-[0.92/1] rounded-[20px] overflow-hidden bg-[#070d1f] border-2 border-blue-500/60 flex flex-col justify-end items-center shadow-md group-hover:border-cyan-400 group-hover:shadow-[0_0_20px_rgba(6,182,212,0.6)] transition-all duration-300 p-1">
        {/* Real Character Image Background - Clear High Resolution */}
        <img
          src={imageSrc}
          alt={bannerText}
          referrerPolicy="no-referrer"
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = getTopupImage(iconType);
          }}
          className="absolute inset-0 w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-300"
        />

        {/* Subtle Bottom Vignette for text contrast */}
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-transparent pointer-events-none" />

        {/* Bottom Bengali Title Tag Banner inside card */}
        <div className="w-full text-center z-10">
          <div className="w-full bg-[#080e22]/90 backdrop-blur-xs py-1 px-1 rounded-xl border border-blue-400/50 shadow-lg">
            <p className="text-[10px] sm:text-[11px] font-black text-amber-400 font-bengali leading-tight tracking-wide drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)] whitespace-nowrap overflow-hidden text-ellipsis">
              {bannerText}
            </p>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className={`w-full ${isDarkTheme ? 'bg-[#030712] text-slate-100' : 'bg-[#f1f5f9] text-slate-900'} min-h-screen pb-16 font-['Rajdhani',sans-serif] transition-colors duration-300`}>
      {/* 1. Header Bar (MS TOPUP) */}
      <header className={`sticky top-0 z-30 ${isDarkTheme ? 'bg-[#090d16] border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'} border-b shadow-xs px-3 py-2.5 flex items-center justify-between transition-colors duration-300`}>
        {/* Logo */}
        <div className="flex items-center gap-2">
          {activeCategory && (
            <button
              onClick={() => setActiveCategory(null)}
              className={`p-1 rounded-lg ${isDarkTheme ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-100 text-slate-700'} mr-1`}
              title="Back to games"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-red-600 via-rose-600 to-amber-500 text-white flex items-center justify-center font-black text-sm tracking-wider shadow-md border border-red-300 font-orbitron">
            MS
          </div>
          <div>
            <div className="flex items-center gap-1">
              <span className="font-black text-lg tracking-tight text-red-600 font-orbitron">MS</span>
              <span className={`font-black text-lg tracking-tight ${isDarkTheme ? 'text-white' : 'text-slate-900'} font-orbitron`}>TOPUP</span>
            </div>
            <p className={`text-[9px] ${isDarkTheme ? 'text-slate-400' : 'text-slate-500'} font-bengali font-bold leading-none`}>
              💎 ডায়মন্ড টপআপের বিশ্বস্ত ঠিকানা
            </p>
          </div>
        </div>

        {/* Right Action: My Orders & Wallet Button */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setShowOrdersModal(true)}
            className={`flex items-center gap-1 px-2.5 py-1.5 ${isDarkTheme ? 'bg-amber-950/60 border-amber-800/80 text-amber-300 hover:bg-amber-900/60' : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'} border rounded-xl text-xs font-bold transition cursor-pointer shadow-2xs`}
            title="My Orders"
          >
            <PackageCheck className="w-3.5 h-3.5 text-amber-500" />
            <span className="hidden sm:inline font-rajdhani uppercase font-black text-[11px]">Orders</span>
            {topupOrders.length > 0 && (
              <span className="bg-amber-600 text-white text-[9px] font-black px-1.5 py-0.2 rounded-full min-w-3.5 text-center">
                {topupOrders.length}
              </span>
            )}
          </button>

          <button
            onClick={onOpenWallet}
            className={`flex items-center gap-1 px-2.5 py-1.5 ${isDarkTheme ? 'bg-rose-950/60 border-rose-800/80 text-rose-300 hover:bg-rose-900/60' : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'} border rounded-xl text-xs font-bold font-mono transition cursor-pointer shadow-2xs`}
          >
            <Wallet className="w-3.5 h-3.5" />
            <span>৳{user.diamondBalance ?? 0}</span>
          </button>
        </div>
      </header>

      {/* 2. Top Notice Bar */}
      {showNotice && (
        <div className="bg-gradient-to-r from-red-600 via-rose-600 to-red-600 text-white px-3 py-1.5 flex items-center justify-between text-xs font-bengali shadow-xs">
          <div className="flex items-center gap-2 overflow-hidden">
            <span className="bg-white text-red-600 px-1.5 py-0.5 rounded text-[10px] font-black uppercase shrink-0 font-orbitron">
              📢 NOTICE
            </span>
            <div className="whitespace-nowrap overflow-x-auto text-[11px] font-medium no-scrollbar animate-pulse">
              আমাদের সাইটে রাত-দিন ২৪ ঘণ্টাই অর্ডার করতে পারবেন। যেকোনো সমস্যায় Support-এ যোগাযোগ করুন।
            </div>
          </div>
          <button onClick={() => setShowNotice(false)} className="text-white/80 hover:text-white ml-2">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* =========================================================================
          VIEW A: DETAIL VIEW (When a Game/Package is clicked)
         ========================================================================= */}
      {activeCategory ? (
        <div className="max-w-md mx-auto px-3 py-3 space-y-4 animate-in fade-in zoom-in-95 duration-150">
          {/* Header Card of Product */}
          <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-xs flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-slate-950 border border-cyan-500/50 overflow-hidden shrink-0 flex items-center justify-center text-2xl text-cyan-300 shadow-xs">
                <img
                  src={getTopupImage(activeCategory.iconType, topupImages)}
                  alt={activeCategory.title}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div>
                <h1 className="font-extrabold text-base text-slate-900 tracking-tight leading-tight">
                  {activeCategory.title}
                </h1>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-2 py-0.5 rounded-md flex items-center gap-1">
                    <span>⚡</span>
                    <span>২ সেকেন্ডে টপআপ</span>
                  </span>
                </div>
              </div>
            </div>

            <button
              onClick={() => setActiveCategory(null)}
              className="text-xs font-bold text-slate-500 hover:text-slate-800 bg-slate-100 px-2.5 py-1.5 rounded-xl flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>পরিবর্তন</span>
            </button>
          </div>

          {/* ORDER RESULT SCREEN (LIVE SYNCED WITH SERVER STATUS UPDATES) */}
          {orderSuccessData ? (() => {
            const liveOrderTxn = topupOrders.find(
              (t) =>
                (orderSuccessData.orderId && t.orderId === orderSuccessData.orderId) ||
                t.id === orderSuccessData.orderId
            );
            const liveStatusGroup = liveOrderTxn
              ? normalizeOrderStatusGroup(liveOrderTxn.status)
              : (orderSuccessData.isAutoDelivered && orderSuccessData.deliveredCode ? 'approved' : 'pending');
            const effectiveFulfillment =
              liveOrderTxn?.fulfillmentType ||
              orderSuccessData.fulfillmentType ||
              resolveShopCategoryFulfillment(activeCategory);
            const isVoucherResult = effectiveFulfillment === 'VOUCHER_CODE';
            const liveDeliveredCode = isVoucherResult
              ? liveOrderTxn?.deliveredCode || orderSuccessData.deliveredCode
              : undefined;
            const isLiveApproved = liveStatusGroup === 'approved';
            const isLiveRejected = liveStatusGroup === 'rejected';

            return (
            <div className={`bg-white rounded-3xl p-6 border ${isLiveApproved ? 'border-emerald-200' : isLiveRejected ? 'border-rose-200' : 'border-amber-200'} shadow-xl text-center space-y-4 animate-in zoom-in-95`}>
              <div className={`w-16 h-16 rounded-full ${isLiveApproved ? 'bg-emerald-100 text-emerald-600' : isLiveRejected ? 'bg-rose-100 text-rose-600' : 'bg-amber-100 text-amber-600'} flex items-center justify-center mx-auto shadow-inner`}>
                {isLiveApproved ? (
                  <CheckCircle2 className="w-10 h-10" />
                ) : isLiveRejected ? (
                  <XCircle className="w-10 h-10" />
                ) : (
                  <Clock className="w-10 h-10" />
                )}
              </div>
              <div>
                <span className={`text-[10px] ${isLiveApproved ? 'bg-emerald-600' : isLiveRejected ? 'bg-rose-600' : 'bg-amber-600'} text-white font-black px-2.5 py-0.5 rounded-full font-orbitron uppercase`}>
                  {isLiveApproved ? 'ORDER APPROVED' : isLiveRejected ? 'ORDER REJECTED' : 'ORDER RECEIVED (PENDING)'}
                </span>
                <h2 className="text-xl font-black text-slate-900 font-rajdhani mt-2">
                  {isLiveApproved
                    ? 'অর্ডার সফলভাবে সম্পন্ন হয়েছে!'
                    : isLiveRejected
                    ? 'অর্ডারটি বাতিল করা হয়েছে'
                    : 'অর্ডার গ্রহণ করা হয়েছে (পেন্ডিং)!'}
                </h2>
                <p className="text-xs text-slate-500 font-bengali mt-1">
                  {isLiveApproved
                    ? (isVoucherResult && liveDeliveredCode
                      ? 'আপনার ইউনিপিন ভাউচার কোড সফলভাবে ডেলিভারি করা হয়েছে।'
                      : 'অ্যাডমিন আপনার অর্ডারটি অনুমোদন ও ডেলিভারি সম্পন্ন করেছেন।')
                    : isLiveRejected
                    ? 'অর্ডারটি সম্পন্ন হতে সমস্যা হয়েছে। অনুগ্রহ করে My Orders থেকে বিস্তারিত দেখুন।'
                    : isVoucherResult
                    ? 'আপনার ভাউচার অর্ডারটি জমা হয়েছে। পেমেন্ট ভেরিফিকেশনের পর My Orders-এ কোড পাবেন।'
                    : 'আপনার অর্ডারটি সার্ভারে জমা হয়েছে। এডমিন ভেরিফিকেশনের পর ডেলিভারি সম্পন্ন হবে।'}
                </p>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-left text-xs space-y-2 font-mono">
                <div className="flex justify-between border-b border-slate-200 pb-1.5">
                  <span className="text-slate-500">Order ID:</span>
                  <span className="font-bold text-slate-800">{orderSuccessData.orderId}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 pb-1.5">
                  <span className="text-slate-500">Item:</span>
                  <span className="font-bold text-slate-900">{orderSuccessData.optionName}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 pb-1.5">
                  <span className="text-slate-500">{isVoucherResult ? 'Delivery:' : 'Account:'}</span>
                  <span className="font-bold text-indigo-700">{orderSuccessData.account}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 pb-1.5">
                  <span className="text-slate-500">Payment:</span>
                  <span className="font-bold text-emerald-700">{orderSuccessData.method}</span>
                </div>
                <div className="flex justify-between pt-0.5">
                  <span className="text-slate-500">Paid Amount:</span>
                  <span className="font-extrabold text-red-600 text-sm">৳{orderSuccessData.price} BDT</span>
                </div>

                {orderSuccessData.costSummary && (
                  <div className="pt-2 border-t border-slate-200 text-[11px] text-cyan-800 font-bengali flex items-center justify-between">
                    <span className="font-bold">⚡ সিস্টেম প্রসেসিং:</span>
                    <span className="bg-cyan-100 text-cyan-900 px-2 py-0.5 rounded font-bold">{orderSuccessData.costSummary}</span>
                  </div>
                )}
              </div>

              {/* Delivery Status Banner */}
              <div className={`bg-gradient-to-br ${isLiveApproved ? 'from-emerald-50 to-teal-50 border-emerald-400/80' : isLiveRejected ? 'from-rose-50 to-red-50 border-rose-400/80' : 'from-amber-50 to-orange-50 border-amber-400/80'} border-2 rounded-2xl p-4 text-left space-y-2.5 shadow-md`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-slate-900 font-bold font-rajdhani text-xs">
                    <Zap className={`w-4 h-4 ${isLiveApproved ? 'text-emerald-600 fill-emerald-500 animate-bounce' : isLiveRejected ? 'text-rose-600 fill-rose-500' : 'text-amber-600 fill-amber-500'}`} />
                    <span className="uppercase tracking-wider">
                      {isLiveApproved
                        ? 'ORDER APPROVED & COMPLETED'
                        : isLiveRejected
                        ? 'ORDER CANCELLED / ISSUE'
                        : 'ORDER PROCESSING STATUS'}
                    </span>
                  </div>
                  <span className={`text-[10px] ${isLiveApproved ? 'bg-emerald-600' : isLiveRejected ? 'bg-rose-600' : 'bg-amber-600'} text-white font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider shadow-xs`}>
                    {isLiveApproved ? '⚡ সফল হয়েছে' : isLiveRejected ? '❌ বাতিল হয়েছে' : '⏳ পেন্ডিং রয়েছে'}
                  </span>
                </div>

                <div className="bg-white/90 backdrop-blur-xs border border-slate-200 rounded-xl p-3 shadow-xs space-y-2">
                  <div className={`flex items-center gap-2 ${isLiveApproved ? 'text-emerald-900' : isLiveRejected ? 'text-rose-900' : 'text-amber-900'} font-bold text-xs font-bengali`}>
                    {isLiveApproved ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : isLiveRejected ? (
                      <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    ) : (
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span>
                      {isLiveApproved
                        ? (isVoucherResult
                          ? 'আপনার ইউনিপিন ভাউচার কোড ডেলিভারি সম্পন্ন হয়েছে!'
                          : 'আপনার অর্ডারের ডায়মন্ড ডেলিভারি সম্পন্ন হয়েছে!')
                        : isLiveRejected
                        ? 'অর্ডারটি বাতিল করা হয়েছে এবং ওয়ালেট/সাপোর্ট চেক করুন।'
                        : 'আপনার অর্ডারটি এডমিন ভেরিফিকেশনের জন্য পেন্ডিং তালিকায় রয়েছে।'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 font-mono bg-slate-50 p-2 rounded-lg border border-slate-200/80 flex items-center justify-between">
                    <span>
                      {effectiveFulfillment === 'DIRECT_UID_TOPUP'
                        ? 'টার্গেট Player UID:'
                        : isVoucherResult
                        ? 'ডেলিভারি টাইপ:'
                        : 'টার্গেট Account:'}
                    </span>
                    <span className="font-bold text-slate-900 font-mono">{orderSuccessData.account}</span>
                  </div>

                  {/* Voucher code / PIN box ONLY for VOUCHER_CODE orders */}
                  {isVoucherResult && isLiveApproved && liveDeliveredCode && (() => {
                    const codeLines = liveDeliveredCode.split('\n').map((c) => c.trim()).filter(Boolean);
                    return (
                      <div className="mt-2 pt-2 border-t border-slate-200 space-y-2 font-mono text-xs">
                        <span className="text-[11px] font-bold text-amber-800 font-bengali block">
                          🎟️ আপনার ভাউচার পিন ও রিডিম ডিটেইলস ({codeLines.length}টি কোড):
                        </span>
                        {codeLines.map((line, idx) => {
                          const parsed = parseVoucherCode(line);
                          return (
                            <div key={idx} className="space-y-1.5 border border-slate-200 rounded-lg p-2 bg-slate-50/70">
                              {codeLines.length > 1 && (
                                <span className="text-[10px] font-bold text-slate-600 block">
                                  Code #{idx + 1}:
                                </span>
                              )}
                              {parsed.serial && (
                                <div className="flex items-center justify-between bg-amber-50 p-2 rounded-lg border border-amber-200">
                                  <div>
                                    <span className="text-[10px] text-amber-700 block font-sans font-bold">SERIAL NUMBER:</span>
                                    <span className="font-bold text-slate-900 text-xs">{parsed.serial}</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(parsed.serial!)}
                                    className="px-2 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded text-[10px] font-sans font-bold"
                                  >
                                    COPY
                                  </button>
                                </div>
                              )}
                              {parsed.pin && (
                                <div className="flex items-center justify-between bg-emerald-50 p-2 rounded-lg border border-emerald-200">
                                  <div>
                                    <span className="text-[10px] text-emerald-700 block font-sans font-bold">VOUCHER PIN:</span>
                                    <span className="font-black text-emerald-900 text-xs">{parsed.pin}</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(parsed.pin!)}
                                    className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[10px] font-sans font-bold"
                                  >
                                    COPY PIN
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        <button
                          type="button"
                          onClick={() => {
                            const firstParsed = parseVoucherCode(codeLines[0] || '');
                            if (firstParsed.pin) {
                              navigator.clipboard.writeText(firstParsed.pin);
                            }
                            window.open('https://shop.garena.my', '_blank');
                          }}
                          className="w-full py-2.5 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 text-white font-rajdhani font-black text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-md uppercase tracking-wider cursor-pointer"
                        >
                          <span>🌐 ১-ক্লিকে Garena Shop এ রিডিম করুন (shop.garena.my)</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="space-y-2">
                <button
                  onClick={() => {
                    setOrderSuccessData(null);
                    setActiveCategory(null);
                    setShowOrdersModal(true);
                    if (onRefresh) Promise.resolve(onRefresh()).catch(() => {});
                  }}
                  className="w-full py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 rounded-xl text-xs font-black font-rajdhani uppercase tracking-wider shadow-md cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <PackageCheck className="w-4 h-4" />
                  <span>আমার অর্ডার দেখুন (My Orders)</span>
                </button>
                <div className="flex gap-2">
                  <button
                    onClick={() => setOrderSuccessData(null)}
                    className="flex-1 py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-black font-rajdhani uppercase tracking-wider shadow-md cursor-pointer"
                  >
                    আরেকটি টপআপ করুন
                  </button>
                  <button
                    onClick={() => setActiveCategory(null)}
                    className="flex-1 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black font-rajdhani uppercase tracking-wider shadow-md cursor-pointer"
                  >
                    হোমে ফিরে যান
                  </button>
                </div>
              </div>
            </div>
            );
          })() : (
            <>
              {/* STEP 1: Select Recharge */}
              <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center font-black text-xs">
                      1
                    </span>
                    <h2 className="font-bold text-sm text-slate-800 tracking-wide">Select Recharge</h2>
                  </div>
                  <button
                    onClick={() => setShowTutorialModal(true)}
                    className="text-[11px] font-bold text-red-600 hover:text-red-700 flex items-center gap-1 font-bengali"
                  >
                    <span>কিভাবে অর্ডার করবেন?</span>
                    <span className="text-xs">➡</span>
                  </button>
                </div>

                {/* 2-Column Options Grid */}
                {activeCategory.rechargeOptions.length === 0 ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-center text-xs text-slate-600 font-bengali space-y-1">
                    <p className="font-bold text-slate-800">এই ক্যাটাগরিতে এখনও কোনো সক্রিয় প্যাকেজ সেট করা হয়নি।</p>
                    <p>এডমিন প্যানেল থেকে মূল্য ও প্যাকেজ সক্রিয় করলে এখানে দেখা যাবে।</p>
                  </div>
                ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  {activeCategory.rechargeOptions.map((opt) => {
                    const isSelected = selectedOption?.id === opt.id;
                    const isOut = isOptionOutOfStock(opt, activeCategory);

                    return (
                      <div
                        key={opt.id}
                        id={`opt-${opt.id}`}
                        onClick={() => {
                          if (isOut) {
                            notify('⚠️ এই ডায়মন্ড/ভাউচার প্যাকেজটির স্টক বর্তমানে শেষ (STOCK OUT)! অনুগ্রহ করে অন্য প্যাকেজ সিলেক্ট করুন।');
                            return;
                          }
                          setSelectedOption(opt);
                        }}
                        className={`p-3 rounded-xl border-2 transition-all cursor-pointer flex items-center justify-between select-none relative ${
                          isOut
                            ? 'bg-slate-100/90 border-slate-200 opacity-60 text-slate-400 cursor-not-allowed'
                            : isSelected
                            ? 'bg-rose-50/50 border-red-500 shadow-xs'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {/* STOCK OUT Pill Badge (matching screenshot reference) */}
                        {isOut && (
                          <span className="absolute -top-2 right-2 bg-red-600 text-white text-[9px] font-black uppercase px-2 py-0.5 rounded-full shadow-md tracking-wider border border-white z-10 animate-pulse">
                            STOCK OUT
                          </span>
                        )}

                        <div className="flex items-center gap-2 overflow-hidden">
                          <div
                            className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                              isOut
                                ? 'border-slate-300 bg-slate-200 text-slate-400'
                                : isSelected
                                ? 'border-red-600 bg-red-600 text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {isOut ? (
                              <span className="text-[9px] font-black text-slate-500">✕</span>
                            ) : (
                              isSelected && <div className="w-1.5 h-1.5 rounded-full bg-white" />
                            )}
                          </div>
                          <span className={`text-xs font-bold truncate ${isOut ? 'line-through text-slate-400' : 'text-slate-800'}`}>
                            {opt.name}
                          </span>
                        </div>
                        <span className={`text-xs font-extrabold font-mono shrink-0 ml-1 ${isOut ? 'text-slate-400' : 'text-red-600'}`}>
                          {opt.price} TK
                        </span>
                      </div>
                    );
                  })}
                </div>
                )}
              </div>

              {/* STEP 2: Account Info */}
              <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
                <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                  <span className="w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center font-black text-xs">
                    2
                  </span>
                  <h2 className="font-bold text-sm text-slate-800 tracking-wide">
                    {resolveShopCategoryFulfillment(activeCategory) === 'VOUCHER_CODE' ? 'Voucher Delivery Info' : 'Account Info'}
                  </h2>
                </div>

                {resolveShopCategoryFulfillment(activeCategory) === 'VOUCHER_CODE' ? (
                  <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3.5 text-xs text-indigo-900 font-bengali space-y-1.5">
                    <p className="font-bold flex items-center gap-1.5">
                      <span>🎫</span>
                      <span>ইউনিপিন ভাউচার ডেলিভারি (কোনো Player UID প্রয়োজন নেই)</span>
                    </p>
                    <p className="text-[11px] text-indigo-800 leading-relaxed">
                      পেমেন্ট সম্পন্ন হলে আপনার UniPin Voucher Code / PIN সরাসরি <b>My Orders</b> সেকশনে ডেলিভারি করা হবে। Wallet Pay-তে স্টক থাকলে সাথে সাথেই কোড পাবেন।
                    </p>
                  </div>
                ) : resolveShopCategoryFulfillment(activeCategory) === 'DIRECT_UID_TOPUP' ? (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 font-rajdhani uppercase tracking-wider mb-1">
                      Player ID (UID) <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={playerUid}
                      onChange={(e) => setPlayerUid(e.target.value)}
                      placeholder="এখানে প্লেয়ার আইডি কোড দিন (e.g. 2849182391)"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500 focus:bg-white transition"
                    />
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 font-rajdhani uppercase tracking-wider mb-1">
                        Account Type
                      </label>
                      <select
                        value={accountType}
                        onChange={(e) => setAccountType(e.target.value as any)}
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-red-500"
                      >
                        <option value="Facebook">Facebook</option>
                        <option value="Gmail">Gmail</option>
                        <option value="Twitter">Twitter / X</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 font-rajdhani uppercase tracking-wider mb-1">
                        Your {accountType} Id / Number <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={accountNumber}
                        onChange={(e) => setAccountNumber(e.target.value)}
                        placeholder={`Enter your ${accountType} Id / Number`}
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 font-rajdhani uppercase tracking-wider mb-1">
                        Password <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        style={{ WebkitTextSecurity: 'disc' } as any}
                        autoComplete="off"
                        value={accountPassword}
                        onChange={(e) => setAccountPassword(e.target.value)}
                        placeholder="Enter Password"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between items-center mb-1">
                        <label className="block text-xs font-bold text-slate-700 font-rajdhani uppercase tracking-wider">
                          Backup Code / Your WhatsApp Number <span className="text-red-500">*</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowBackupGuideModal(true)}
                          className="text-[10px] text-blue-600 hover:underline font-bengali font-bold"
                        >
                          কোড কিভাবে পাবেন?
                        </button>
                      </div>
                      <input
                        type="text"
                        value={backupCodes}
                        onChange={(e) => setBackupCodes(e.target.value)}
                        placeholder="Backup Code / Your WhatsApp Number"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* STEP 3: Payment Option */}
              <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
                <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                  <span className="w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center font-black text-xs">
                    3
                  </span>
                  <h2 className="font-bold text-sm text-slate-800 tracking-wide">Select one option</h2>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {/* Option 1: Wallet Pay */}
                  <div
                    onClick={() => setPaymentOption('wallet')}
                    className={`p-3 rounded-2xl border-2 cursor-pointer transition-all relative flex flex-col justify-between ${
                      paymentOption === 'wallet'
                        ? 'border-red-500 bg-rose-50/50 shadow-xs'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    {paymentOption === 'wallet' && (
                      <div className="absolute top-2 right-2 w-4 h-4 bg-red-600 rounded-full text-white flex items-center justify-center text-[10px]">
                        ✓
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-orange-100 text-orange-600 flex items-center justify-center text-lg">
                        👛
                      </div>
                      <div>
                        <p className="text-[11px] font-black text-slate-800 font-bengali leading-tight">
                          MS TOPUP ওয়ালেট
                        </p>
                        <p className="text-[10px] text-slate-500">Wallet Pay</p>
                      </div>
                    </div>
                    <div className="mt-2 pt-1 border-t border-slate-100 flex justify-between text-[11px] font-mono">
                      <span className="text-slate-500 font-bengali">ব্যালেন্স:</span>
                      <span className="font-bold text-slate-900">৳{user.diamondBalance ?? 0}</span>
                    </div>
                  </div>

                  {/* Option 2: Instant Pay (Direct Send Money via bKash, Nagad, Rocket, Upay) */}
                  <div
                    onClick={() => setPaymentOption('instant')}
                    className={`p-3 rounded-2xl border-2 cursor-pointer transition-all relative flex flex-col justify-between ${
                      paymentOption === 'instant'
                        ? 'border-red-500 bg-rose-50/50 shadow-xs'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    {paymentOption === 'instant' && (
                      <div className="absolute top-2 right-2 w-4 h-4 bg-red-600 rounded-full text-white flex items-center justify-center text-[10px]">
                        ✓
                      </div>
                    )}
                    <div>
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className="text-[9px] font-extrabold bg-pink-600 text-white px-1.5 py-0.5 rounded shadow-2xs">
                          bKash
                        </span>
                        <span className="text-[9px] font-extrabold bg-orange-500 text-white px-1.5 py-0.5 rounded shadow-2xs">
                          নগদ
                        </span>
                        <span className="text-[9px] font-extrabold bg-purple-700 text-white px-1.5 py-0.5 rounded shadow-2xs">
                          Rocket
                        </span>
                        <span className="text-[9px] font-extrabold bg-amber-500 text-slate-950 px-1 py-0.5 rounded shadow-2xs">
                          Upay
                        </span>
                      </div>
                      <p className="text-[11px] font-black text-slate-800 font-bengali leading-tight mt-1.5">
                        ইনস্ট্যান্ট পে (Send Money)
                      </p>
                      <p className="text-[10px] text-slate-500 font-bengali">সরাসরি বিকাশ/নগদে পেমেন্ট</p>
                    </div>
                    <div className="mt-2 pt-1 border-t border-slate-100 flex justify-between text-[11px] font-mono">
                      <span className="text-slate-500 font-bengali">পেমেন্ট:</span>
                      <span className="font-extrabold text-red-600">৳{selectedOption?.price || 0}</span>
                    </div>
                  </div>
                </div>

                {/* Sub-helper link for Adding Money to Wallet */}
                <div className="flex items-center justify-between px-1 text-xs font-bengali">
                  <span className="text-slate-500">ওয়ালেটে টাকা যোগ করতে চান?</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenWallet) onOpenWallet();
                    }}
                    className="text-red-600 hover:text-red-700 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <span>➕ ওয়ালেটে অ্যাড মানি করুন</span>
                  </button>
                </div>

                {/* Price alert banner */}
                <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 text-xs font-bengali flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-slate-700">
                    <span className="text-red-600">ℹ️</span>
                    <span>প্রোডাক্টটি কিনতে আপনার প্রয়োজন:</span>
                  </div>
                  <span className="font-extrabold text-red-600 font-mono text-sm">
                    ৳ {selectedOption?.price || 0} টাকা
                  </span>
                </div>

                {/* Big Order Action Button */}
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={handleStartPurchase}
                  className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-red-600 via-rose-600 to-red-600 text-white font-black text-sm uppercase tracking-wider shadow-lg shadow-red-500/30 hover:brightness-105 active:scale-[0.99] transition cursor-pointer flex items-center justify-center gap-2"
                >
                  {isProcessing ? (
                    <span>অর্ডার প্রসেস হচ্ছে...</span>
                  ) : paymentOption === 'instant' ? (
                    <>
                      <span>⚡</span>
                      <span>সরাসরি পেমেন্ট করুন (৳{selectedOption?.price || 0} TK)</span>
                    </>
                  ) : (
                    <>
                      <span>⚡</span>
                      <span>ওয়ালেট দিয়ে অর্ডার করুন (৳{selectedOption?.price || 0} TK)</span>
                    </>
                  )}
                </button>
              </div>

              {/* Rules & Conditions Box */}
              <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
                <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                  <span className="text-red-600 text-base">📋</span>
                  <h3 className="font-bold text-sm text-slate-800">Rules & Conditions</h3>
                </div>

                <div className="space-y-2 text-xs font-bengali text-slate-600 leading-relaxed">
                  {activeCategory.rules.map((rule, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <span className="text-red-500 font-bold shrink-0 mt-0.5">•</span>
                      <p>{rule}</p>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        /* =========================================================================
            VIEW B: MAIN TOPUP STORE HOME (Matching Screenshots & Video)
           ========================================================================= */
        <div className="max-w-md mx-auto px-3 py-3 space-y-4">
          {/* Header Action Bar: WhatsApp Chat (Left), Messenger Button (Middle), Telegram Button & My Orders Button (Right) */}
          <div className="flex items-center gap-1 sm:gap-2 overflow-x-auto no-scrollbar py-0.5">
            {/* WhatsApp Button */}
            <a
              href={whatsappLink}
              target="_blank"
              rel="noreferrer"
              id="shop-topbar-whatsapp-btn"
              className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-600 hover:to-red-700 text-white text-[10px] sm:text-xs font-black font-rajdhani tracking-wide shadow-md shadow-rose-500/20 hover:brightness-110 active:scale-95 transition border border-rose-400/40 shrink-0 cursor-pointer"
              title="Chat on WhatsApp"
            >
              <MessageCircle className="w-3.5 h-3.5 fill-white text-rose-500 shrink-0" />
              <span className="uppercase font-extrabold">WhatsApp</span>
            </a>

            {/* Messenger Button */}
            <a
              href={messengerLink}
              target="_blank"
              rel="noreferrer"
              id="shop-topbar-messenger-btn"
              className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-gradient-to-r from-blue-500 via-indigo-600 to-blue-600 hover:from-blue-600 hover:to-indigo-700 text-white text-[10px] sm:text-xs font-black font-rajdhani tracking-wide shadow-md shadow-blue-500/30 hover:brightness-110 active:scale-95 transition border border-blue-400/40 shrink-0 cursor-pointer"
              title="Chat on Messenger or Join Messenger Group"
            >
              <svg className="w-3.5 h-3.5 fill-white shrink-0" viewBox="0 0 24 24">
                <path d="M12 2C6.48 2 2 6.14 2 11.7c0 2.93 1.22 5.51 3.23 7.3.17.15.26.38.25.61l-.14 2.2c-.06.92.89 1.58 1.71 1.18l2.47-1.19c.19-.09.4-.1.59-.04.62.18 1.28.28 1.89.28 5.52 0 10-4.14 10-9.7C22 6.14 17.52 2 12 2zm-5.2 11.8l3.8-2.8 2.5 2.6 3.1-4.8-3.8 2.8-2.5-2.6-3.1 4.8z" />
              </svg>
              <span className="uppercase font-extrabold">MESSENGER</span>
            </a>

            {/* Telegram Button (Visually consistent with WhatsApp & Messenger) */}
            <a
              href={telegramLink}
              target="_blank"
              rel="noreferrer"
              id="shop-topbar-telegram-btn"
              className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-gradient-to-r from-sky-500 via-blue-500 to-sky-600 hover:from-sky-600 hover:to-blue-600 text-white text-[10px] sm:text-xs font-black font-rajdhani tracking-wide shadow-md shadow-sky-500/30 hover:brightness-110 active:scale-95 transition border border-sky-400/40 shrink-0 cursor-pointer"
              title="Chat on Telegram or Join Channel"
            >
              <svg className="w-3.5 h-3.5 fill-white shrink-0" viewBox="0 0 24 24">
                <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.894 8.221l-1.97 9.28c-.145.658-.537.818-1.084.508l-3-2.21-1.446 1.394c-.16.16-.295.295-.605.295l.213-3.053 5.56-5.023c.242-.213-.054-.333-.373-.121l-6.87 4.326-2.96-.924c-.643-.204-.657-.643.136-.953l11.57-4.461c.537-.194 1.006.131.832.936z"/>
              </svg>
              <span className="uppercase font-extrabold">TELEGRAM</span>
            </a>

            {/* MY ORDERS Button */}
            <button
              id="shop-topbar-my-orders-btn"
              onClick={() => setShowOrdersModal(true)}
              className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-full bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 text-[10px] sm:text-xs font-black font-rajdhani tracking-wide shadow-md shadow-amber-500/20 hover:brightness-110 active:scale-95 transition border border-amber-300/40 shrink-0 cursor-pointer ml-auto"
            >
              <PackageCheck className="w-3.5 h-3.5 text-slate-950 stroke-[2.5] shrink-0" />
              <span className="font-extrabold uppercase">MY ORDERS</span>
              {topupOrders.length > 0 && (
                <span className="bg-slate-950 text-amber-300 text-[9px] font-black px-1.5 py-0.2 rounded-full min-w-3.5 text-center">
                  {topupOrders.length}
                </span>
              )}
            </button>
          </div>

          {/* Promotional Touch-Swipeable & Auto-sliding Carousel Banner */}
          <div
            className="relative w-full rounded-2xl overflow-hidden shadow-xl bg-slate-950 border border-slate-800 aspect-[16/8] select-none touch-pan-y cursor-grab active:cursor-grabbing"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
          >
            {/* Slides container */}
            <div
              className="w-full h-full flex transition-transform duration-300 ease-out"
              style={{
                transform: `translateX(calc(-${activeSlide * 100}% + ${dragOffset}px))`,
              }}
            >
              {SHOP_SLIDES.map((slide) => (
                <div
                  key={slide.id}
                  onClick={() => handleSlideClick(slide)}
                  className={`w-full h-full shrink-0 bg-gradient-to-r ${slide.bgGradient} p-4 flex flex-col justify-between cursor-pointer`}
                >
                  <div className="flex justify-between items-start">
                    <div className="space-y-1">
                      <span
                        className={`text-[9px] font-black px-2 py-0.5 rounded uppercase font-orbitron inline-block ${slide.badgeBg}`}
                      >
                        {slide.tag}
                      </span>
                      <h2 className="text-base sm:text-lg font-black text-white font-bengali leading-snug drop-shadow-md">
                        {slide.title}
                      </h2>
                    </div>
                    <div className="text-3xl sm:text-4xl animate-bounce shrink-0 ml-2">{slide.icon}</div>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <div
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold font-bengali shadow-md transition ${slide.btnBg}`}
                    >
                      {slide.type === 'video' ? (
                        <PlayCircle className="w-3.5 h-3.5 animate-pulse" />
                      ) : (
                        <Zap className="w-3.5 h-3.5" />
                      )}
                      <span>{slide.actionText}</span>
                    </div>

                    <div className="flex items-center gap-2 text-[10px] text-cyan-300 font-bengali font-bold">
                      <span>{slide.subtitle}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Left Arrow Button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveSlide((prev) => (prev - 1 + SHOP_SLIDES.length) % SHOP_SLIDES.length);
              }}
              className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-xs border border-white/20 transition cursor-pointer z-10"
              title="Previous slide"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {/* Right Arrow Button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveSlide((prev) => (prev + 1) % SHOP_SLIDES.length);
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-xs border border-white/20 transition cursor-pointer z-10"
              title="Next slide"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            {/* Carousel Dots */}
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex gap-1.5 z-10">
              {SHOP_SLIDES.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveSlide(idx);
                  }}
                  className={`h-2 rounded-full transition-all cursor-pointer ${
                    activeSlide === idx ? 'bg-white w-5' : 'bg-white/40 w-2'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Featured Offers Top Banner Cards matching reference screenshot */}
          <div className="grid grid-cols-2 gap-3 my-4">
            {/* WEEKLY OFFER CARD */}
            <div
              onClick={() => {
                const weeklyCat = categories.find((c) => c.id === 'weekly_bd') || TOPUP_CATEGORIES.find((c) => c.id === 'weekly_bd');
                if (weeklyCat) handleSelectCategory(weeklyCat);
              }}
              className="relative rounded-2xl overflow-hidden border-2 border-purple-500/60 bg-[#0c1229] p-2.5 cursor-pointer group hover:scale-[1.02] hover:shadow-[0_0_20px_rgba(168,85,247,0.4)] transition-all shadow-lg flex flex-col justify-between"
            >
              <div className="relative aspect-[16/9] rounded-xl overflow-hidden mb-2">
                <img
                  src={getTopupImage('weekly_offer', topupImages)}
                  alt="Weekly Offer"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = getTopupImage('weekly_offer');
                  }}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className="absolute top-1 left-1 bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-[9px] font-black px-2 py-0.5 rounded shadow-sm">
                  Ai ⚡
                </div>
              </div>
              <div className="text-center">
                <h3 className="text-xs font-black text-white font-orbitron uppercase tracking-wider group-hover:text-purple-300 transition">
                  WEEKLY OFFER
                </h3>
                <p className="text-[10px] text-purple-200 font-bengali mt-0.5">
                  উইকলি মেম্বারশিপ 🇧🇩
                </p>
              </div>
            </div>

            {/* MONTHLY OFFER CARD */}
            <div
              onClick={() => {
                const monthlyCat = categories.find((c) => c.id === 'monthly_bd') || TOPUP_CATEGORIES.find((c) => c.id === 'monthly_bd');
                if (monthlyCat) handleSelectCategory(monthlyCat);
              }}
              className="relative rounded-2xl overflow-hidden border-2 border-amber-500/60 bg-[#140e24] p-2.5 cursor-pointer group hover:scale-[1.02] hover:shadow-[0_0_20px_rgba(245,158,11,0.4)] transition-all shadow-lg flex flex-col justify-between"
            >
              <div className="relative aspect-[16/9] rounded-xl overflow-hidden mb-2">
                <img
                  src={getTopupImage('monthly_offer', topupImages)}
                  alt="Monthly Offer"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = getTopupImage('monthly_offer');
                  }}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className="absolute top-1 left-1 bg-gradient-to-r from-amber-500 to-red-600 text-white text-[9px] font-black px-2 py-0.5 rounded shadow-sm">
                  VIP 👑
                </div>
              </div>
              <div className="text-center">
                <h3 className="text-xs font-black text-amber-400 font-orbitron uppercase tracking-wider group-hover:text-amber-300 transition">
                  MONTHLY OFFER
                </h3>
                <p className="text-[10px] text-amber-200 font-bengali mt-0.5">
                  মান্থলি মেম্বারশিপ 🇧🇩
                </p>
              </div>
            </div>
          </div>

          {/* Section 1: BD TOP UP MS */}
          <div>
            <div className="text-center my-4 flex items-center justify-center gap-2 select-none">
              <h2 className="text-xl sm:text-2xl font-black font-orbitron tracking-wider flex items-center justify-center gap-2 flex-wrap">
                <span className="bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 bg-clip-text text-transparent font-black drop-shadow-xs">
                  BD
                </span>
                <span className="bg-gradient-to-r from-amber-400 via-orange-500 to-yellow-500 bg-clip-text text-transparent font-black drop-shadow-xs">
                  TOP
                </span>
                <span className="bg-gradient-to-r from-rose-500 via-red-600 to-pink-600 bg-clip-text text-transparent font-black drop-shadow-xs">
                  UP
                </span>
                <span className="bg-gradient-to-r from-red-600 via-rose-500 to-amber-500 text-white px-2.5 py-0.5 rounded-lg text-sm shadow-md border border-amber-300 tracking-widest font-extrabold shadow-amber-500/30">
                  MS
                </span>
              </h2>
            </div>

            {/* 3-Column Games Topup Grid */}
            <div className="grid grid-cols-3 gap-2.5">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  id={`cat-${cat.id}`}
                  onClick={() => handleSelectCategory(cat)}
                  className="flex flex-col items-center cursor-pointer group hover:-translate-y-1 transition-transform duration-150 select-none"
                >
                  {/* Visual card */}
                  {renderCardGraphic(cat.iconType, cat.bengaliTitle)}

                  {/* Title under card */}
                  <h3 className={`mt-1.5 text-center text-xs font-bold ${isDarkTheme ? 'text-slate-200' : 'text-slate-800'} font-rajdhani line-clamp-2 leading-tight group-hover:text-red-500 transition`}>
                    {cat.title}
                  </h3>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          COMMON FOOTER: STAY CONNECTED & SUPPORT CENTER
         ========================================================================= */}
      <footer className="max-w-md mx-auto mt-8 px-3 space-y-4">
        {/* STAY CONNECTED */}
        <div className="bg-slate-900 text-white rounded-3xl p-5 shadow-lg space-y-3 text-center">
          <h3 className="text-base font-black font-orbitron tracking-wider uppercase text-cyan-300">
            STAY CONNECTED
          </h3>
          <p className="text-xs text-slate-300 font-bengali leading-relaxed">
            কোন সমস্যায় পড়লে হোয়াটসঅ্যাপ এ যোগাযোগ করবেন। তাহলে দ্রুত সমাধান পেয়ে যাবেন।
          </p>

          <div className="flex justify-center gap-3 pt-1">
            {[
              { icon: Facebook, color: 'hover:bg-blue-600', link: 'https://facebook.com' },
              { icon: Instagram, color: 'hover:bg-pink-600', link: 'https://instagram.com' },
              { icon: Youtube, color: 'hover:bg-red-600', link: 'https://youtube.com' },
              { icon: Mail, color: 'hover:bg-amber-600', link: 'mailto:support@mstopup.com' },
            ].map((s, idx) => {
              const Icon = s.icon;
              return (
                <a
                  key={idx}
                  href={s.link}
                  target="_blank"
                  rel="noreferrer"
                  className={`w-9 h-9 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center text-white transition ${s.color}`}
                >
                  <Icon className="w-4 h-4" />
                </a>
              );
            })}
          </div>
        </div>

        {/* SUPPORT CENTER */}
        <div className="bg-[#0b1329] text-white rounded-3xl p-5 shadow-lg border border-slate-800 space-y-3">
          <h3 className="text-xs font-black font-orbitron tracking-wider text-slate-400 uppercase text-center">
            SUPPORT CENTER
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <a
              href={whatsappLink}
              target="_blank"
              rel="noreferrer"
              className="w-full py-2.5 px-3 bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-2xl flex items-center justify-center gap-2 text-xs font-black shadow-md hover:brightness-110 active:scale-95 transition"
            >
              <MessageCircle className="w-4 h-4 fill-white" />
              <span>WhatsApp HelpLine</span>
            </a>
            <a
              href={telegramLink}
              target="_blank"
              rel="noreferrer"
              className="w-full py-2.5 px-3 bg-gradient-to-r from-sky-500 via-blue-500 to-sky-600 text-white rounded-2xl flex items-center justify-center gap-2 text-xs font-black shadow-md hover:brightness-110 active:scale-95 transition"
            >
              <svg className="w-4 h-4 fill-white shrink-0" viewBox="0 0 24 24">
                <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.894 8.221l-1.97 9.28c-.145.658-.537.818-1.084.508l-3-2.21-1.446 1.394c-.16.16-.295.295-.605.295l.213-3.053 5.56-5.023c.242-.213-.054-.333-.373-.121l-6.87 4.326-2.96-.924c-.643-.204-.657-.643.136-.953l11.57-4.461c.537-.194 1.006.131.832.936z"/>
              </svg>
              <span>Telegram Channel / Help</span>
            </a>
          </div>
          <p className="text-center text-[10px] text-slate-500 font-mono pt-1">
            © MS TOPUP 2026 | All Rights Reserved | BD ESPORTS MS
          </p>
        </div>
      </footer>

      {/* =========================================================================
          MODAL 1: TUTORIAL VIDEO / HOW TO ORDER
         ========================================================================= */}
      {showTutorialModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-3 animate-in fade-in">
          <div className="w-full max-w-md bg-white rounded-3xl overflow-hidden shadow-2xl space-y-4">
            <div className="bg-gradient-to-r from-red-600 to-rose-600 text-white p-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <PlayCircle className="w-5 h-5" />
                <h3 className="font-bold text-sm font-bengali">কিভাবে ১ সেকেন্ডে টপ-আপ করবেন?</h3>
              </div>
              <button
                onClick={() => setShowTutorialModal(false)}
                className="w-7 h-7 rounded-full bg-white/20 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 font-bengali text-xs text-slate-700">
              <div className="aspect-video bg-slate-950 rounded-2xl overflow-hidden relative flex items-center justify-center border border-slate-800 shadow-md">
                <iframe
                  src={activeVideoModalUrl || 'https://www.youtube.com/embed/kXYiU_JCYtU?autoplay=1'}
                  title="Tutorial Video"
                  className="w-full h-full rounded-2xl border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>

              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 space-y-1.5">
                <p className="font-bold text-slate-900">সহজ ৩টি ধাপ:</p>
                <p>১. আপনার কাঙ্ক্ষিত ডায়মন্ড প্যাকেজ সিলেক্ট করুন।</p>
                <p>২. আপনার ফ্রি ফায়ার প্লেয়ার UID কোড দিন।</p>
                <p>৩. ওয়ালেট বা বিকাশ অটো পেমেন্ট দিয়ে অর্ডার সম্পন্ন করুন।</p>
              </div>

              <button
                onClick={() => setShowTutorialModal(false)}
                className="w-full py-2.5 bg-slate-900 text-white rounded-xl text-xs font-bold font-orbitron"
              >
                GOT IT
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 2: HOW TO GET 2-STEP BACKUP CODES (Facebook)
         ========================================================================= */}
      {showBackupGuideModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-3 animate-in fade-in">
          <div className="w-full max-w-md bg-white rounded-3xl overflow-hidden shadow-2xl">
            <div className="bg-slate-900 text-white p-4 flex items-center justify-between">
              <h3 className="font-bold text-sm font-bengali">ফেসবুক ব্যাকআপ কোড বের করার নিয়ম</h3>
              <button
                onClick={() => setShowBackupGuideModal(false)}
                className="w-7 h-7 rounded-full bg-white/20 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 font-bengali text-xs text-slate-700 leading-relaxed">
              <p>১. ফেসবুক সেটিংস এ গিয়ে <b>Password and Security</b> তে যান।</p>
              <p>২. <b>Two-Factor Authentication</b> এ ক্লিক করুন।</p>
              <p>৩. <b>Additional Methods</b> বা <b>Recovery Codes</b> এ ক্লিক করুন।</p>
              <p>৪. সেখান থেকে যেকোনো ৮ ডিজিটের ২টি কোড কপি করে এখানে দিন।</p>

              <button
                onClick={() => setShowBackupGuideModal(false)}
                className="w-full py-2.5 bg-red-600 text-white rounded-xl text-xs font-bold"
              >
                বুঝেছি
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: DEDICATED ONLINE PAYMENT MODAL (Send Money - bKash, Nagad, Rocket, Upay)
          Matches reference video: Screen_Recording_20261024_194148_77a21e6e.mp4
         ========================================================================= */}
      {showOnlinePaymentModal && activeCategory && selectedOption && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-slate-100 border border-slate-300 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl my-auto animate-in zoom-in-95 duration-200 text-slate-900">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800 text-white px-4 py-3 flex items-center justify-between shadow-md">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowOnlinePaymentModal(false)}
                  className="w-7 h-7 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-xs font-bold transition cursor-pointer"
                  title="পিছনে যান"
                >
                  ←
                </button>
                <span className="font-bold text-sm tracking-wide font-bengali">
                  নিরাপদ পেমেন্ট - ONLINE PAYMENT
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowOnlinePaymentModal(false)}
                className="w-7 h-7 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-xs font-bold transition cursor-pointer"
                title="বন্ধ করুন"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-3.5 max-h-[82vh] overflow-y-auto">
              {/* Order Info Summary Box */}
              <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-xs flex items-center justify-between">
                <div className="space-y-0.5">
                  <span className="text-[10px] text-slate-500 font-rajdhani uppercase font-bold block">
                    Item & Target Account
                  </span>
                  <div className="font-bold text-xs text-slate-800">
                    {selectedOption.name} ({activeCategory.title})
                  </div>
                  <div className="text-[11px] font-mono text-indigo-700 font-bold">
                    {resolveShopCategoryFulfillment(activeCategory) === 'VOUCHER_CODE'
                      ? 'UniPin Voucher Code (My Orders)'
                      : resolveShopCategoryFulfillment(activeCategory) === 'DIRECT_UID_TOPUP'
                      ? `UID: ${playerUid}`
                      : `${accountType}: ${accountNumber}`}
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-slate-500 font-rajdhani uppercase font-bold block">
                    Payable Amount
                  </span>
                  <span className="text-lg font-black font-mono text-red-600">
                    ৳ {selectedOption.price}
                  </span>
                </div>
              </div>

              {/* Payment Method Selector Grid */}
              <div className="bg-white rounded-2xl p-3 border border-slate-200 space-y-2">
                <div className="text-xs font-bold text-slate-700 font-bengali text-center pb-1 border-b border-slate-100">
                  পেমেন্ট মেথড নির্বাচন করুন
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {[
                    { id: 'nagad', name: 'নগদ', bg: 'bg-orange-500', border: 'border-orange-500' },
                    { id: 'rocket', name: 'রকেট', bg: 'bg-purple-600', border: 'border-purple-600' },
                    { id: 'bkash', name: 'বিকাশ', bg: 'bg-pink-600', border: 'border-pink-600' },
                    { id: 'upay', name: 'উপায়', bg: 'bg-amber-500', border: 'border-amber-500' },
                  ].map((m) => {
                    const isSel = selectedSendMoneyMethod === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedSendMoneyMethod(m.id as any);
                          setPaymentSubmissionError(null);
                        }}
                        className={`py-2 px-1 rounded-xl border-2 flex flex-col items-center justify-center gap-1 transition cursor-pointer select-none ${
                          isSel
                            ? `${m.border} bg-rose-50/70 shadow-sm ring-1 ring-offset-1 ring-red-400`
                            : 'border-slate-200 bg-slate-50 hover:border-slate-300'
                        }`}
                      >
                        <span className={`w-6 h-6 rounded-full ${m.bg} text-white text-[11px] font-black flex items-center justify-center shadow-xs`}>
                          {m.id === 'bkash' ? 'b' : m.id === 'nagad' ? 'ন' : m.id === 'rocket' ? 'R' : 'U'}
                        </span>
                        <span className="text-[11px] font-bold text-slate-800 font-bengali">
                          {m.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dedicated Red/Crimson Payment Instruction Box (matching reference video) */}
              <div className="bg-gradient-to-br from-red-600 via-rose-600 to-red-700 text-white rounded-2xl p-4 shadow-lg space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-white/20">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-white text-red-600 font-black text-xs flex items-center justify-center shadow-xs">
                      {selectedSendMoneyMethod === 'bkash' ? 'b' : selectedSendMoneyMethod === 'nagad' ? 'ন' : selectedSendMoneyMethod === 'rocket' ? 'R' : 'U'}
                    </span>
                    <span className="font-bold text-xs uppercase tracking-wider font-rajdhani">
                      {selectedSendMoneyMethod.toUpperCase()} SEND MONEY
                    </span>
                  </div>
                  <div className="bg-white/20 px-2.5 py-0.5 rounded-full text-xs font-mono font-bold">
                    টাকার পরিমাণ: ৳{selectedOption.price}
                  </div>
                </div>

                {/* Bengali Step-by-Step Instructions */}
                <div className="text-xs font-bengali space-y-2 leading-relaxed">
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold">•</span>
                    <span>
                      <strong className="font-mono text-yellow-300">{getUssdCode(selectedSendMoneyMethod)}</strong> ডায়াল করে আপনার {selectedSendMoneyMethod.toUpperCase()} মোবাইল মেনুতে যান অথবা {selectedSendMoneyMethod.toUpperCase()} অ্যাপে যান।
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold">•</span>
                    <span>
                      <strong className="text-yellow-300">Send Money</strong>-এ ক্লিক করুন।
                    </span>
                  </div>
                  <div className="flex items-center justify-between bg-black/25 p-2 rounded-xl border border-white/20">
                    <div className="space-y-0.5">
                      <span className="text-[10px] text-red-100 block">এই নম্বরে টাকা পাঠান:</span>
                      <span className="font-mono text-sm font-black text-yellow-300 tracking-wider">
                        {getReceiverNumber(selectedSendMoneyMethod)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(getReceiverNumber(selectedSendMoneyMethod));
                        setCopiedReceiverNumber(true);
                        notify('📋 রিসিভার নম্বর কপি করা হয়েছে!');
                        setTimeout(() => setCopiedReceiverNumber(false), 2000);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                        copiedReceiverNumber
                          ? 'bg-emerald-500 text-white font-black'
                          : 'bg-white text-red-700 hover:bg-red-50'
                      }`}
                    >
                      <span>{copiedReceiverNumber ? '✓ কপিড!' : '📋 কপি'}</span>
                    </button>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold">•</span>
                    <span>
                      টাকার পরিমাণ: <strong className="font-mono text-yellow-300">{selectedOption.price}</strong>
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold">•</span>
                    <span>
                      নিশ্চিত করে এখন আপনার {selectedSendMoneyMethod.toUpperCase()} মোবাইল মেনু PIN লিখুন।
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold">•</span>
                    <span>
                      টাকা পাঠান এবং ট্রানজেকশন আইডি কপি করুন।
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold">•</span>
                    <span>
                      নিচের ঘরে প্রেরক মোবাইল নম্বর ও ট্রানজেকশন আইডি দিয়ে ভেরিফাই চাপুন।
                    </span>
                  </div>
                </div>

                {/* Form Inputs */}
                <div className="pt-2 border-t border-white/20 space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-red-100 mb-1 font-bengali">
                      আপনার {selectedSendMoneyMethod.toUpperCase()} প্রেরক নম্বর দিন:
                    </label>
                    <input
                      type="tel"
                      value={senderPhone}
                      onChange={(e) => {
                        setSenderPhone(e.target.value);
                        if (paymentSubmissionError) setPaymentSubmissionError(null);
                      }}
                      placeholder="01XXXXXXXXX"
                      className="w-full px-3 py-2 bg-white text-slate-900 rounded-xl text-sm font-mono font-bold focus:outline-none focus:ring-2 focus:ring-yellow-400 placeholder:text-slate-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-red-100 mb-1 font-bengali">
                      ট্রানজেকশন আইডি দিন:
                    </label>
                    <input
                      type="text"
                      value={senderTrxId}
                      onChange={(e) => {
                        setSenderTrxId(e.target.value);
                        if (paymentSubmissionError) setPaymentSubmissionError(null);
                      }}
                      placeholder="ট্রানজেকশন আইডি দিন (e.g. 9J37K8L2P)"
                      className="w-full px-3 py-2 bg-white text-slate-900 rounded-xl text-sm font-mono font-bold uppercase focus:outline-none focus:ring-2 focus:ring-yellow-400 placeholder:text-slate-400"
                    />
                  </div>

                  {paymentSubmissionError && (
                    <div className="bg-black/40 text-yellow-300 border border-yellow-400/50 rounded-xl p-2.5 text-xs font-bengali font-bold">
                      {paymentSubmissionError}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={handleConfirmSendMoneyPayment}
                    className="w-full py-3 bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black text-sm uppercase tracking-wider rounded-xl shadow-md transition active:scale-98 cursor-pointer flex items-center justify-center gap-1.5 mt-2"
                  >
                    {isProcessing ? (
                      <span>পেমেন্ট ভেরিফাই হচ্ছে...</span>
                    ) : (
                      <>
                        <span>✓</span>
                        <span>ভেরিফাই ও পেমেন্ট নিশ্চিত করুন</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MY ORDERS MODAL (Order History, Live Status & Issue Resolution)
         ========================================================================= */}
      {showOrdersModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-slate-700 w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-rose-600 p-4 text-white flex items-center justify-between shadow-md shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-slate-950/30 backdrop-blur-xs border border-white/20 flex items-center justify-center">
                  <PackageCheck className="w-5 h-5 text-amber-200" />
                </div>
                <div>
                  <h3 className="font-black text-base font-rajdhani uppercase tracking-wider flex items-center gap-2">
                    <span>MY ORDERS (আমার অর্ডার)</span>
                    <span className="text-[10px] bg-slate-950 text-amber-300 font-bold px-2 py-0.5 rounded-full">
                      {topupOrders.length} টি অর্ডার
                    </span>
                  </h3>
                  <p className="text-[11px] text-amber-100 font-bengali">
                    টপ-আপ অর্ডারের লাইভ স্ট্যাটাস, ভাউচার কোড ও সমস্যা সমাধান
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {onRefresh && (
                  <button
                    type="button"
                    onClick={async () => {
                      setIsRefreshingOrders(true);
                      try {
                        await onRefresh();
                      } finally {
                        setIsRefreshingOrders(false);
                      }
                    }}
                    className="w-8 h-8 rounded-full bg-black/20 hover:bg-black/40 text-white flex items-center justify-center transition cursor-pointer"
                    title="Refresh Orders"
                  >
                    <RefreshCw className={`w-4 h-4 ${isRefreshingOrders ? 'animate-spin' : ''}`} />
                  </button>
                )}
                <button
                  onClick={() => setShowOrdersModal(false)}
                  className="w-8 h-8 rounded-full bg-black/20 hover:bg-black/40 text-white flex items-center justify-center transition cursor-pointer"
                  title="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Filter Tabs & Search */}
            <div className="p-3 bg-slate-950/60 border-b border-slate-800 space-y-2 shrink-0">
              {/* Search Box */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Order ID, UID বা প্যাকেজ নাম দিয়ে খুঁজুন..."
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-800/80 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-400 font-bengali focus:outline-none focus:border-amber-500"
                />
                {orderSearch && (
                  <button
                    onClick={() => setOrderSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* Status Filter Buttons */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none text-[11px] font-bold font-bengali">
                <button
                  onClick={() => setOrdersFilter('all')}
                  className={`px-2.5 py-1 rounded-lg transition whitespace-nowrap ${
                    ordersFilter === 'all'
                      ? 'bg-amber-500 text-slate-950 font-black shadow-xs'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  সব ({topupOrders.length})
                </button>
                <button
                  onClick={() => setOrdersFilter('pending')}
                  className={`px-2.5 py-1 rounded-lg transition whitespace-nowrap flex items-center gap-1 ${
                    ordersFilter === 'pending'
                      ? 'bg-amber-600 text-white font-black shadow-xs'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse"></span>
                  Pending ({topupOrders.filter((t) => normalizeOrderStatusGroup(t.status) === 'pending').length})
                </button>
                <button
                  onClick={() => setOrdersFilter('approved')}
                  className={`px-2.5 py-1 rounded-lg transition whitespace-nowrap flex items-center gap-1 ${
                    ordersFilter === 'approved'
                      ? 'bg-emerald-600 text-white font-black shadow-xs'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                  Approved ({topupOrders.filter((t) => normalizeOrderStatusGroup(t.status) === 'approved').length})
                </button>
                <button
                  onClick={() => setOrdersFilter('rejected')}
                  className={`px-2.5 py-1 rounded-lg transition whitespace-nowrap flex items-center gap-1 ${
                    ordersFilter === 'rejected'
                      ? 'bg-rose-600 text-white font-black shadow-xs'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400"></span>
                  Rejected ({topupOrders.filter((t) => normalizeOrderStatusGroup(t.status) === 'rejected').length})
                </button>
              </div>
            </div>

            {/* Orders List Body (Sorted Descending by Timestamp & Visually Grouped by Status) */}
            <div className="p-3 overflow-y-auto space-y-4 flex-1">
              {filteredOrders.length === 0 ? (
                <div className="py-10 text-center space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mx-auto text-2xl shadow-inner">
                    📦
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white font-bengali">কোনো টপ-আপ অর্ডার পাওয়া যায়নি</h4>
                    <p className="text-xs text-slate-400 font-bengali mt-0.5">
                      আপনি যখনই শপ থেকে ডায়মন্ড টপ-আপ করবেন, তার লাইভ স্ট্যাটাস এখানে দেখতে পাবেন।
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setShowOrdersModal(false);
                      if (!activeCategory) {
                        handleSelectCategory(categories[0] || TOPUP_CATEGORIES[0]);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 text-xs font-black rounded-xl shadow-md cursor-pointer transition active:scale-95"
                  >
                    <Zap className="w-3.5 h-3.5 fill-slate-950" />
                    <span>এখনই ডায়মন্ড টপ-আপ করুন</span>
                  </button>
                </div>
              ) : (() => {
                const renderOrderCard = (ord: Transaction, index: number) => {
                  const statusGroup = normalizeOrderStatusGroup(ord.status);
                  const isDelivered = statusGroup === 'approved';
                  const isRejected = statusGroup === 'rejected';
                  const isPending = statusGroup === 'pending';
                  const orderId = ord.orderId || ord.id || `MS-${index + 1000}`;

                  return (
                    <div
                      key={ord.id || orderId}
                      data-order-id={orderId}
                      data-order-status={statusGroup}
                      className={`rounded-xl border transition overflow-hidden shadow-sm ${
                        isDelivered
                          ? 'border-emerald-500/30 bg-gradient-to-b from-slate-900 via-emerald-950/10 to-slate-900'
                          : isPending
                          ? 'border-amber-500/30 bg-gradient-to-b from-slate-900 via-amber-950/10 to-slate-900'
                          : 'border-rose-500/40 bg-gradient-to-b from-slate-900 via-rose-950/20 to-slate-900'
                      }`}
                    >
                      {/* Top Bar of Card */}
                      <div className="px-3 py-2 bg-slate-950/70 border-b border-slate-800/80 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-400 font-mono">ORDER ID:</span>
                          <span className="text-xs font-mono font-black text-amber-300">{orderId}</span>
                          <button
                            onClick={() => {
                              handleCopy(orderId);
                              setCopiedOrderId(orderId);
                              setTimeout(() => setCopiedOrderId(null), 2000);
                            }}
                            className="p-1 rounded text-slate-400 hover:text-amber-300 transition cursor-pointer"
                            title="Copy Order ID"
                          >
                            {copiedOrderId === orderId ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                          <button
                            onClick={() => downloadTransactionReceipt(ord, 'BD ESPORTS MS')}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 active:scale-95 text-[10px] font-mono text-slate-300 hover:text-white transition cursor-pointer border border-slate-700"
                            title="Download Receipt"
                          >
                            <Download className="w-2.5 h-2.5 text-amber-400" />
                            <span>Receipt</span>
                          </button>
                        </div>

                        {/* Status Badge */}
                        <div className="shrink-0">
                          {isDelivered && (
                            <span className="inline-flex items-center gap-1 text-[10px] bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 font-bold px-2 py-0.5 rounded-full font-bengali">
                              <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                              <span>Approved • সফল</span>
                            </span>
                          )}
                          {isPending && (
                            <span className="inline-flex items-center gap-1 text-[10px] bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold px-2 py-0.5 rounded-full font-bengali">
                              <Clock className="w-3 h-3 text-amber-300 animate-spin" />
                              <span>Pending • অপেক্ষমাণ</span>
                            </span>
                          )}
                          {isRejected && (
                            <span className="inline-flex items-center gap-1 text-[10px] bg-rose-500/20 border border-rose-500/40 text-rose-400 font-bold px-2 py-0.5 rounded-full font-bengali animate-pulse">
                              <AlertTriangle className="w-3 h-3 text-rose-400" />
                              <span>Rejected • বাতিল</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Card Content */}
                      <div className="p-3 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h4 className="text-sm font-bold text-white font-rajdhani flex items-center gap-1.5">
                              <span>💎</span>
                              <span>{ord.packageName || ord.description}</span>
                            </h4>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 mt-1 font-mono">
                              {ord.targetUid &&
                                ord.fulfillmentType !== 'VOUCHER_CODE' &&
                                ord.categoryId !== 'unipin_voucher' && (
                                  <span className="text-cyan-300 font-bold bg-cyan-950/60 px-1.5 py-0.5 rounded border border-cyan-800/40">
                                    UID: {ord.targetUid}
                                  </span>
                                )}
                              <span className="text-slate-400 text-[11px] font-sans">{ord.date}</span>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <span className="text-base font-black text-amber-400 font-rajdhani">৳{ord.amount}</span>
                            {ord.method && (
                              <p className="text-[10px] text-slate-400 font-sans uppercase">{ord.method}</p>
                            )}
                          </div>
                        </div>

                        {/* Status Explanations & Action Boxes */}
                        {isDelivered && (
                          <div className="space-y-2">
                            <div className="bg-emerald-950/60 border border-emerald-500/30 rounded-xl p-3 space-y-2 text-xs font-bengali text-emerald-200">
                              <div className="flex items-center gap-2">
                                <div className="w-6 h-6 rounded-full bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
                                  <CheckCircle className="w-4 h-4 text-emerald-400" />
                                </div>
                                <div className="leading-tight">
                                  <span className="font-bold text-emerald-300 block">
                                    ডায়মন্ড ডেলিভারি সফলভাবে সম্পন্ন হয়েছে!
                                  </span>
                                  <span className="text-[11px] text-emerald-200/80">
                                    {ord.isAutoDelivered ? 'অটোমেটিক প্রসেসিং সম্পন্ন হয়েছে' : 'অ্যাডমিন অনুমোদন ও ডেলিভারি সম্পন্ন হয়েছে'}
                                  </span>
                                </div>
                              </div>

                              {ord.deliveredCode &&
                                ord.fulfillmentType !== 'DIRECT_UID_TOPUP' &&
                                ord.fulfillmentType !== 'INGAME_ACCOUNT' &&
                                (() => {
                                const parsed = parseVoucherCode(ord.deliveredCode);
                                return (
                                  <div className="bg-slate-950/90 border border-amber-500/40 rounded-xl p-2.5 space-y-2 font-mono mt-2">
                                    <span className="text-[10px] text-amber-300 font-sans font-bold block uppercase">
                                      🎟️ ভাউচার ডেলিভারি ডিটেইলস:
                                    </span>
                                    {parsed.serial && (
                                      <div className="flex items-center justify-between bg-slate-900 px-2 py-1.5 rounded border border-slate-800 text-[11px]">
                                        <div>
                                          <span className="text-[9px] text-slate-400 block font-sans">SERIAL:</span>
                                          <span className="font-bold text-amber-200">{parsed.serial}</span>
                                        </div>
                                        <button
                                          onClick={() => handleCopy(parsed.serial!)}
                                          className="px-2 py-0.5 bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 rounded text-[10px] font-sans font-bold"
                                        >
                                          COPY
                                        </button>
                                      </div>
                                    )}
                                    {parsed.pin && (
                                      <div className="flex items-center justify-between bg-emerald-950/40 px-2 py-1.5 rounded border border-emerald-500/30 text-[11px]">
                                        <div>
                                          <span className="text-[9px] text-emerald-400 block font-sans">PIN:</span>
                                          <span className="font-black text-yellow-300">{parsed.pin}</span>
                                        </div>
                                        <button
                                          onClick={() => handleCopy(parsed.pin!)}
                                          className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-[10px] font-sans font-bold"
                                        >
                                          COPY PIN
                                        </button>
                                      </div>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (parsed.pin) {
                                          navigator.clipboard.writeText(parsed.pin);
                                        }
                                        window.open('https://shop.garena.my', '_blank');
                                      }}
                                      className="w-full py-2 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white font-rajdhani font-black text-xs rounded-lg flex items-center justify-center gap-1 shadow-xs uppercase tracking-wider cursor-pointer"
                                    >
                                      <span>🌐 Garena Shop এ রিডিম করুন</span>
                                      <ExternalLink className="w-3 h-3" />
                                    </button>
                                  </div>
                                );
                              })()}

                              <div className="bg-slate-950/80 border border-emerald-500/20 rounded-lg p-2 flex items-center justify-between text-[11px]">
                                <span className="text-slate-400">ডেলিভারি স্ট্যাটাস:</span>
                                <span className="text-emerald-400 font-bold font-mono">
                                  ⚡ 100% Complete & Verified
                                </span>
                              </div>
                            </div>
                          </div>
                        )}

                        {isPending && (
                          <div className="bg-amber-950/40 border border-amber-500/30 rounded-lg p-2 flex items-start gap-2 text-xs font-bengali text-amber-200">
                            <Clock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 animate-pulse" />
                            <p className="leading-snug">
                              অর্ডারটি প্রক্রিয়াধীন রয়েছে। সাধারণত ১ থেকে ৫ মিনিটের মধ্যে ডায়মন্ড অ্যাকাউন্টে যোগ হয়। কোনো সমস্যা হলে সাপোর্টে যোগাযোগ করতে পারেন।
                            </p>
                          </div>
                        )}

                        {/* REJECTED / ISSUE STATE WITH STEP-BY-STEP INSTRUCTIONS */}
                        {isRejected && (
                          <div className="space-y-2">
                            <div className="bg-rose-950/60 border border-rose-500/40 rounded-lg p-2.5 space-y-2 text-xs font-bengali text-rose-200">
                              <div className="flex items-start gap-2">
                                <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                                <div>
                                  <p className="font-bold text-rose-300">
                                    অর্ডারটি সম্পূর্ণ হতে সমস্যা হয়েছে (Failed / Issue)
                                  </p>
                                  <p className="text-[11px] text-rose-200/90 mt-0.5">
                                    সম্ভাব্য কারণ: আপনার দেওয়া Free Fire UID টি ভুল ছিল, অথবা অ্যাকাউন্টে সিকিউরিটি টু-স্টেপ লক ছিল।
                                  </p>
                                </div>
                              </div>

                              {/* How to Fix & Re-order Box */}
                              <div className="bg-slate-950/80 border border-rose-500/30 rounded-lg p-2 space-y-1.5">
                                <div className="flex items-center justify-between text-[11px] font-bold text-amber-300">
                                  <span className="flex items-center gap-1">
                                    <Info className="w-3.5 h-3.5 text-amber-400" />
                                    <span>কীভাবে সঠিক করে পুনরায় অর্ডার করবেন?</span>
                                  </span>
                                </div>

                                <div className="space-y-1 text-[11px] text-slate-300 pl-1 leading-relaxed">
                                  <p>1️⃣ আপনার গেম ওপেন করে প্রোফাইল থেকে সঠিক Player ID (UID) কপি করুন।</p>
                                  <p>2️⃣ নিচের <strong className="text-amber-300">"রি-অর্ডার করুন"</strong> বাটনে ক্লিক করে সঠিক UID টি পেস্ট করুন।</p>
                                  <p>3️⃣ অর্ডার কনফার্ম করলেই সাথে সাথে ডায়মন্ড পৌঁছে যাবে।</p>
                                </div>
                              </div>
                            </div>

                            {/* Action Buttons for Rejected Orders */}
                            <div className="flex items-center gap-2 pt-1">
                              <button
                                onClick={() => handleReorder(ord)}
                                className="flex-1 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-black text-xs rounded-lg flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition cursor-pointer font-bengali"
                              >
                                <RotateCcw className="w-3.5 h-3.5 stroke-[2.5]" />
                                <span>পুনরায় সঠিক অর্ডার করুন (Re-order)</span>
                              </button>

                              <a
                                href={`https://wa.me/8801612456053?text=Hello%20Support,%20I%20have%20an%20issue%20with%20Order%20ID:%20${orderId}`}
                                target="_blank"
                                rel="noreferrer"
                                className="px-3 py-2 bg-rose-600/30 hover:bg-rose-600/50 border border-rose-500/40 text-rose-200 font-bold text-xs rounded-lg flex items-center gap-1 transition shrink-0"
                                title="Chat on WhatsApp"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>সাপোর্ট</span>
                              </a>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                };

                const statusSections: Array<{
                  key: 'pending' | 'approved' | 'rejected';
                  title: string;
                  subtitle: string;
                  items: Transaction[];
                  wrapperClass: string;
                  headerClass: string;
                  badgeClass: string;
                }> = [
                  {
                    key: 'pending',
                    title: 'Pending',
                    subtitle: 'অপেক্ষমাণ অর্ডার',
                    items: groupedOrders.pending,
                    wrapperClass: 'border-amber-500/30 bg-amber-950/15',
                    headerClass: 'bg-amber-500/15 border-amber-500/30 text-amber-300',
                    badgeClass: 'bg-amber-500 text-slate-950',
                  },
                  {
                    key: 'approved',
                    title: 'Approved',
                    subtitle: 'সফল / কনফার্মড অর্ডার',
                    items: groupedOrders.approved,
                    wrapperClass: 'border-emerald-500/30 bg-emerald-950/15',
                    headerClass: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
                    badgeClass: 'bg-emerald-500 text-slate-950',
                  },
                  {
                    key: 'rejected',
                    title: 'Rejected',
                    subtitle: 'বাতিল / সমস্যাযুক্ত অর্ডার',
                    items: groupedOrders.rejected,
                    wrapperClass: 'border-rose-500/30 bg-rose-950/15',
                    headerClass: 'bg-rose-500/15 border-rose-500/30 text-rose-300',
                    badgeClass: 'bg-rose-500 text-white',
                  },
                ];

                return statusSections
                  .filter((section) => section.items.length > 0)
                  .map((section) => (
                    <section
                      key={section.key}
                      data-status-group={section.key}
                      className={`rounded-2xl border p-2.5 space-y-2.5 ${section.wrapperClass}`}
                    >
                      <div className={`px-3 py-2 rounded-xl border flex items-center justify-between ${section.headerClass}`}>
                        <div className="flex items-center gap-2">
                          {section.key === 'pending' && <Clock className="w-4 h-4 text-amber-400 animate-pulse shrink-0" />}
                          {section.key === 'approved' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                          {section.key === 'rejected' && <XCircle className="w-4 h-4 text-rose-400 shrink-0" />}
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-xs font-black font-rajdhani uppercase tracking-wider">{section.title}</span>
                            <span className="text-[11px] font-bengali opacity-85">({section.subtitle})</span>
                          </div>
                        </div>
                        <span className={`text-[11px] font-black font-mono px-2 py-0.5 rounded-full ${section.badgeClass}`}>
                          {section.items.length}
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {section.items.map((ord, idx) => renderOrderCard(ord, idx))}
                      </div>
                    </section>
                  ));
              })()}
            </div>

            {/* Modal Bottom Quick Help Guideline */}
            <div className="p-3 bg-slate-950 border-t border-slate-800 text-[11px] text-slate-400 font-bengali flex items-center justify-between shrink-0">
              <div className="flex items-center gap-1.5">
                <HelpCircle className="w-3.5 h-3.5 text-amber-400" />
                <span>যেকোনো সমস্যায় WhatsApp বা Telegram-এ অর্ডার আইডি পাঠিয়ে দ্রুত সমাধান নিন।</span>
              </div>
              <button
                onClick={() => setShowOrdersModal(false)}
                className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-xs font-bold transition cursor-pointer shrink-0 ml-2"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

