import express from 'express';
import http from 'http';
import https from 'https';
import net from 'net';
import tls from 'tls';
import compression from 'compression';
import path from 'path';
import fs from 'fs';
import webpush from 'web-push';
import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  validateDBStructure,
  validateFinancialIntegrity,
  atomicWriteFileSync,
  atomicPersistSync,
  SafePersistenceQueue,
  cleanDanglingTempFiles,
} from './src/server/dbPersistence';
import {
  resolveAppEnvironment,
  resolveAppEnvironmentPaths,
  inspectStorageDurability,
  AppRuntimeEnvironment,
  EnvironmentPersistencePaths,
} from './src/server/dbEnvironment';
import { createPersistenceRuntime, PersistenceRuntime, PersistenceConfig } from './src/server/persistenceRuntime';
import { CommitStatus, JournalRecoveryState } from './src/server/persistenceRecoveryJournal';
import { AdapterState } from './src/server/stagedPersistenceAdapter';
import {
  matchOptimalVoucher,
  isVoucherMatchingOption,
  selectAuthoritativeVouchersFromVault,
  getAuthoritativeVoucherRequirements,
  normalizeVouchersVault,
} from './src/utils/voucherMatcher';
import { getCleanApkDownloadUrl, isBlockedLegacyOrUnverifiedApkUrl } from './src/utils/apkHelper';
import {
  canonicalizeTrxId,
  sanitizeDisplayTrxId,
  normalizeBdPhoneStrict,
  validateBdSenderPhone,
  validateTrxIdFormat,
  parseMfsSmsPayload,
} from './src/server/mfsSmsParser';
import {
  EVIDENCE_STORAGE_DIR,
  ensureEvidenceStorageDir,
  validateFileSignature,
  calculateBufferSha256,
  createDefaultRulesSnapshot,
  calculateParticipantScore,
  analyzeTournamentEvidenceWithGemini,
  extractFramesFromVideoBuffer,
  extractFrameFromVideoBuffer,
  verifyParticipantIdentity,
  calculateTournamentPrizes,
} from './src/server/tournamentEngine';
import {
  DEFAULT_MATCH_DURATION_SETTINGS,
  resolveMatchDurationConfig,
  parseScheduleTime,
  getMatchLifecycleInfo,
} from './src/utils/matchLifecycle';
import type { TopupFulfillmentType } from './src/types';

export type { TopupFulfillmentType };

export {
  EVIDENCE_STORAGE_DIR,
  ensureEvidenceStorageDir,
  validateFileSignature,
  calculateBufferSha256,
  createDefaultRulesSnapshot,
  calculateParticipantScore,
  analyzeTournamentEvidenceWithGemini,
  extractFramesFromVideoBuffer,
  extractFrameFromVideoBuffer,
  verifyParticipantIdentity,
  calculateTournamentPrizes,
};


export const ENV_PERSISTENCE_PATHS = resolveAppEnvironmentPaths();
export const APP_RUNTIME_ENV: AppRuntimeEnvironment = ENV_PERSISTENCE_PATHS.environment;
const DATA_DIR = ENV_PERSISTENCE_PATHS.dataDir;
const DB_FILE = ENV_PERSISTENCE_PATHS.primaryPath;
const DB_BACKUP_FILE = ENV_PERSISTENCE_PATHS.backupPath;
export const getPeerSyncToken = () => process.env.PEER_SYNC_TOKEN || '';
export function parsePeerTargets(
  envTargets?: string,
  isProd?: boolean
): string[] {
  const effectiveIsProd = isProd !== undefined ? isProd : ENV_PERSISTENCE_PATHS.isProduction;
  if (envTargets !== undefined && envTargets !== null && envTargets.trim() !== '') {
    const urls = envTargets.split(',').map((s) => s.trim()).filter(Boolean);
    const validUrls: string[] = [];
    const seen = new Set<string>();

    const prohibitedProdDomains = ['ais-dev', 'ais-pre', 'ai.studio', 'localhost', '127.0.0.1', '0.0.0.0'];

    for (const rawUrl of urls) {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl);
      } catch {
        if (effectiveIsProd) {
          throw new Error(`[CRITICAL DEPLOYMENT ERROR] Invalid PEER_TARGETS URL: "${rawUrl}"`);
        }
        continue;
      }

      if (effectiveIsProd && parsedUrl.protocol !== 'https:') {
        throw new Error(`[CRITICAL DEPLOYMENT ERROR] PEER_TARGETS URL must use HTTPS in production: "${rawUrl}"`);
      }

      if (effectiveIsProd && prohibitedProdDomains.some(d => parsedUrl.hostname.includes(d) || parsedUrl.origin.includes(d))) {
        throw new Error(`[CRITICAL DEPLOYMENT ERROR] Production PEER_TARGETS must not contain development or preview endpoints: "${rawUrl}"`);
      }

      const normalized = parsedUrl.origin;

      if (seen.has(normalized)) {
        continue;
      }

      seen.add(normalized);
      validUrls.push(normalized);
    }

    if (effectiveIsProd && validUrls.length === 0) {
      throw new Error('[CRITICAL DEPLOYMENT ERROR] PEER_TARGETS contains no valid HTTPS URLs in production');
    }

    return validUrls;
  }

  // In production, missing or empty PEER_TARGETS must fail safely unless explicit standalone mode is configured
  if (effectiveIsProd) {
    if (process.env.ALLOW_STANDALONE_PRODUCTION === 'true') {
      return [];
    }
    throw new Error('[CRITICAL DEPLOYMENT ERROR] Missing or empty PEER_TARGETS in production environment. A comma-separated list of HTTPS peer URLs is required to ensure distributed quorum and prevent split-brain voucher redemption. If running a single isolated instance, set ALLOW_STANDALONE_PRODUCTION=true explicitly.');
  }

  // In test environment, if no explicit PEER_TARGETS or isProd override provided, return empty array to guarantee zero outbound network calls
  if (process.env.NODE_ENV === 'test' && isProd === undefined) {
    return [];
  }

  // Safe fallback for development/preview environments (never include public production .ai.studio domain)
  return [
    'https://ais-dev-fyq32vnxoepq7ozn6a6rxw-735800820908.asia-southeast1.run.app',
    'https://ais-pre-fyq32vnxoepq7ozn6a6rxw-735800820908.asia-southeast1.run.app',
    'http://localhost:3000',
  ];
}

export const PEER_TARGETS = parsePeerTargets(process.env.PEER_TARGETS);

interface DBUser {
  id: string;
  username: string;
  email?: string;
  phone?: string;
  passwordHash: string;
  googleId?: string;
  balance?: number;
  diamondBalance?: number;
  role?: string;
  status?: boolean;
  reseller?: boolean;
  autoVouchers?: boolean;
  referredBy?: string;
  referrerId?: string;
  referralRewardPaid?: boolean;
  referralFirstDepositProcessed?: boolean;
  freeFireUid?: string;
  freeFireIgn?: string;
  createdAt: number;
  lastLogin: number;
  isBanned?: boolean;
  banReason?: string;
  bannedAt?: number;
  bannedBy?: string;
  lastDeviceId?: string;
}

interface UserSession {
  userId: string;
  username: string;
  createdAt: number;
  expiresAt: number;
}

interface DBSession {
  token: string;
  userId: string;
  username: string;
  createdAt: number;
  expiresAt: number;
}

interface AdminSession {
  token: string;
  role: 'owner' | 'moderator';
  createdAt: number;
  expiresAt: number;
}

interface SecurityState {
  failedAttemptsCount: number;
  lockoutUntilTime: number;
  blockedAttacksCount: number;
}

export interface TopupPackageRecord {
  id: string;
  categoryId: string;
  categoryTitle: string;
  productId?: string;
  productTitle?: string;
  name: string;
  diamondAmount: number;
  price: number;
  buyRate?: number;
  isOutOfStock: boolean;
  isArchived?: boolean;
  fulfillmentType?: TopupFulfillmentType;
  quantityMultiplier?: number;
  isConfigured?: boolean;
  isActive?: boolean;
  voucherDenomination?: string;
  type?: string;
  badge?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface TopupCategoryRecord {
  id: string;
  title: string;
  bengaliTitle?: string;
  categoryTag?: string; // 'Ai ডেলিভারি' | 'USER ডেলিভারি'
  serverTag?: string;
  iconType?: string;
  type?: 'uid' | 'ingame';
  fulfillmentType?: TopupFulfillmentType;
  badgeColor?: string;
  subtitle?: string;
  slot: number;
  status: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface TopupProductRecord {
  id: string;
  categoryId: string;
  title: string;
  type: 'Topup' | 'In Game' | 'Voucher' | 'Subscription';
  status: boolean;
  slot: number;
  image?: string;
  updatedAt?: string;
  updatedBy?: string;
}

interface DBData {
  settings: {
    bkashNumber: string;
    nagadNumber: string;
    rocketNumber: string;
    upayNumber?: string;
    tournamentBkashNumber?: string;
    tournamentNagadNumber?: string;
    tournamentRocketNumber?: string;
    tournamentUpayNumber?: string;
    topupBkashNumber?: string;
    topupNagadNumber?: string;
    topupRocketNumber?: string;
    topupUpayNumber?: string;
    tournamentTelegramLink?: string;
    tournamentMessengerLink?: string;
    tournamentWhatsappLink?: string;
    topupWhatsappLink?: string;
    topupMessengerLink?: string;
    topupTelegramLink?: string;
    telegramLink: string;
    apkDownloadUrl: string;
    adminApkDownloadUrl?: string;
    noticeText: string;
    adminPin: string;
    moderatorPin?: string;
    autoPushConfig?: {
      enabled: boolean;
      title: string;
      message: string;
      intervalMinutes: number;
      category?: string;
      linkTab?: string;
      lastUpdated?: string;
    };
    emailAddress?: string;
    socialSettings?: any;
    matchDurations?: typeof DEFAULT_MATCH_DURATION_SETTINGS;
    depositMode?: 'instant' | 'admin_review';
    mfsWebhookSecret?: string;
    generalSettings?: any;
    seoSettings?: any;
    mailSettings?: any;
  };
  notice: {
    enabled: boolean;
    title: string;
    content: string[];
  };
  users?: DBUser[];
  sessions?: DBSession[];
  adminSessions?: AdminSession[];
  securityState?: SecurityState;
  matches: any[];
  deletedMatchIds: string[];
  transactions: any[];
  mfsSmsRecords?: any[];
  notifications: any[];
  deletedNotificationIds?: string[];
  processedSyncEventIds?: string[];
  vouchers: any[];
  topupPackages?: TopupPackageRecord[];
  topupCategories?: TopupCategoryRecord[];
  topupProducts?: TopupProductRecord[];
  banners: any[];
  cms?: {
    menus: any[];
    pages: any[];
    sliders: any[];
    popups: any[];
    updatedAt?: number | string;
  };
  pushSubscriptions?: any[];
  scheduledNotifications?: any[];
  tournamentSubmissions?: any[];
  tournamentAuditLogs?: any[];
  prizeAwards?: any[];
}

const defaultMatches: any[] = [];

const defaultData: DBData = {
  users: [],
  sessions: [],
  adminSessions: [],
  tournamentSubmissions: [],
  tournamentAuditLogs: [],
  prizeAwards: [],
  securityState: {
    failedAttemptsCount: 0,
    lockoutUntilTime: 0,
    blockedAttacksCount: 0,
  },
  settings: {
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
    telegramLink: 'https://t.me/bdesportsms',
    apkDownloadUrl: '',
    adminApkDownloadUrl: '',
    noticeText: 'Free Fire আজকের মেগা টুর্নামেন্টে জয়েন করুন ও জিতুন আকর্ষণীয় প্রাইজমানি!',
    adminPin: '7788',
    moderatorPin: '1234',
    autoPushConfig: {
      enabled: false,
      title: 'সকালের ম্যাচ এড করা আছে',
      message: 'জয়েন করে নিন',
      intervalMinutes: 60,
      category: 'match',
      linkTab: 'play',
    },
    emailAddress: 'mdmobarokk308@gmail.com',
    socialSettings: {
      emailAddress: 'mdmobarokk308@gmail.com',
      whatsappSupport: '+8801612456053',
      telegramSupport: 'https://t.me/bdesportsms',
      messengerLink: 'https://m.me/ch/AbX8q8IRZr3eMBvX/',
      facebookPageUrl: 'NULL',
      youtubeChannelUrl: 'NULL',
    },
    matchDurations: { ...DEFAULT_MATCH_DURATION_SETTINGS },
    depositMode: 'admin_review',
  },
  notice: {
    enabled: true,
    title: 'WELCOME TO BDESPORTS MS 💕',
    content: [
      '১. ফ্রি-ফায়ার আইডির নাম গেম থেকে কপি করে দিবেন 📋',
      '২. ক্লাসিক ম্যাচ এ গাড়ি চালানো যাবে না 🚗',
      '৩. সময় দেখে জয়েন করবেন। সময় মত না আসলে টাকা রিফান্ড দেওয়া হবে না! ⚠️',
      '৪. রুল দেখে ম্যাচ এ জয়েন করবেন! 🟣',
      '৫. উইথড্র প্রতিদিন রাতে দেওয়া হয়! 🔴',
      '৬. ১ দিনে সর্বনিম্ন ১০০ এবং সর্বোচ্চ ২০০ টাকা উইথড্র দিতে পারবেন! 👉',
      '৭. ১ দিনে ১ বার এর বেশি উইথড্র দেওয়া যাবে না! ❌',
    ],
  },
  matches: defaultMatches,
  transactions: [],
  mfsSmsRecords: [],
  notifications: [],
  vouchers: [],
  banners: [
    {
      id: 'banner-1',
      title: 'BD ESPORTS MS',
      subtitle: 'প্রতিদিন ফ্রি গিভঅ্যাওয়ে ও রুম কোড পেতে টেলিগ্রাম চ্যানেলে জয়েন করুন',
      tag: 'DAILY GIVEAWAY',
      type: 'custom',
      bgGradient: 'from-[#1e0a00] via-[#2a1205] to-[#0d0400]',
      actionType: 'telegram',
      actionText: 'Join Telegram',
      active: true,
      order: 0,
    },
    {
      id: 'banner-2',
      title: 'MEGA WEEKEND TOURNAMENT',
      subtitle: '১০০০+ টাকা প্রাইজপুল! ফ্রি ফায়ার স্কোয়াড টুর্নামেন্টে জয়েন করুন এখনই',
      tag: 'SPECIAL EVENT',
      type: 'custom',
      bgGradient: 'from-purple-950 via-indigo-950 to-black',
      actionType: 'category',
      actionCategory: 'clash_squad',
      actionText: 'Join Squad',
      active: true,
      order: 1,
    },
    {
      id: 'banner-3',
      title: 'DIAMOND TOP-UP 20% DISCOUNT',
      subtitle: 'সবচেয়ে কম দামে বিকাশ ও নগদ দিয়ে ইনস্ট্যান্ট ইউআইডি টপ আপ করুন',
      tag: 'INSTANT SHOP',
      type: 'custom',
      bgGradient: 'from-blue-950 via-slate-900 to-black',
      actionType: 'shop',
      actionText: 'Top Up Now',
      active: true,
      order: 2,
    },
    {
      id: 'banner-4',
      title: 'FREE FIRE HIGHLIGHTS & GUIDE',
      subtitle: 'কিভাবে কাস্টম রুমে জয়েন করবেন ও প্রাইজ ক্লেইম করবেন বিস্তারিত ভিডিও টিউটোরিয়াল',
      tag: 'WATCH VIDEO',
      type: 'video',
      mediaUrl: 'https://www.youtube.com/watch?v=kXYiU_JCYtU',
      videoEmbedUrl: 'https://www.youtube.com/embed/kXYiU_JCYtU',
      bgGradient: 'from-red-950 via-slate-900 to-black',
      actionType: 'external_link',
      actionUrl: 'https://www.youtube.com',
      actionText: 'Watch Video',
      active: true,
      order: 3,
    },
  ],
  deletedMatchIds: [],
  topupPackages: [],
  topupCategories: [],
  topupProducts: [],
};

export const AUTHORITATIVE_CATEGORY_FULFILLMENT_MAP: Record<string, TopupFulfillmentType> = {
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

export function resolveTopupFulfillmentType(
  categoryId?: string | null,
  categoryRecord?: Pick<TopupCategoryRecord, 'id' | 'type' | 'fulfillmentType'> | null
): TopupFulfillmentType | null {
  const cleanId = typeof categoryId === 'string' ? categoryId.trim() : '';
  if (cleanId && AUTHORITATIVE_CATEGORY_FULFILLMENT_MAP[cleanId]) {
    return AUTHORITATIVE_CATEGORY_FULFILLMENT_MAP[cleanId];
  }
  if (categoryRecord) {
    const recId = typeof categoryRecord.id === 'string' ? categoryRecord.id.trim() : '';
    if (recId && AUTHORITATIVE_CATEGORY_FULFILLMENT_MAP[recId]) {
      return AUTHORITATIVE_CATEGORY_FULFILLMENT_MAP[recId];
    }
    if (
      categoryRecord.fulfillmentType === 'DIRECT_UID_TOPUP' ||
      categoryRecord.fulfillmentType === 'INGAME_ACCOUNT' ||
      categoryRecord.fulfillmentType === 'VOUCHER_CODE'
    ) {
      return categoryRecord.fulfillmentType;
    }
    if (categoryRecord.type === 'ingame') return 'INGAME_ACCOUNT';
    if (categoryRecord.type === 'uid') return 'DIRECT_UID_TOPUP';
  }
  return null;
}

export const defaultTopupPackages: TopupPackageRecord[] = [
  // BD Server ID Code (DIRECT_UID_TOPUP)
  { id: 'bd_25', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '25 Diamond', diamondAmount: 25, price: 20, buyRate: 18, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_50', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '50 Diamond', diamondAmount: 50, price: 35, buyRate: 32, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_115', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '115 Diamond', diamondAmount: 115, price: 79, buyRate: 75, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_240', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '240 Diamond', diamondAmount: 240, price: 158, buyRate: 150, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_355', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '355 Diamond', diamondAmount: 355, price: 237, buyRate: 225, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_480', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '480 Diamond', diamondAmount: 480, price: 316, buyRate: 300, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_505', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '505 Diamond', diamondAmount: 505, price: 336, buyRate: 320, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_610', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '610 Diamond', diamondAmount: 610, price: 400, buyRate: 380, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_850', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '850 Diamond', diamondAmount: 850, price: 558, buyRate: 530, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_1090', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '1090 Diamond', diamondAmount: 1090, price: 716, buyRate: 680, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_1240', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '1240 Diamond', diamondAmount: 1240, price: 800, buyRate: 760, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_2530', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '2530 Diamond', diamondAmount: 2530, price: 1610, buyRate: 1530, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_5060', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '5060 Diamond', diamondAmount: 5060, price: 3220, buyRate: 3060, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_10120', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: '10120 Diamond', diamondAmount: 10120, price: 6440, buyRate: 6120, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_weekly', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: 'Weekly', diamondAmount: 450, price: 158, buyRate: 148, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_monthly', categoryId: 'idcode_bd', categoryTitle: 'IDCODE Topup [BD SERVER]', name: 'Monthly', diamondAmount: 2600, price: 790, buyRate: 745, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },

  // Indonesia Server UID (DIRECT_UID_TOPUP)
  { id: 'indo_50', categoryId: 'indonesia_uid', categoryTitle: 'Indonesia Server [UID]', name: '50 Diamonds', diamondAmount: 50, price: 65, buyRate: 60, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'indo_70', categoryId: 'indonesia_uid', categoryTitle: 'Indonesia Server [UID]', name: '70 Diamonds', diamondAmount: 70, price: 90, buyRate: 85, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'indo_140', categoryId: 'indonesia_uid', categoryTitle: 'Indonesia Server [UID]', name: '140 Diamonds', diamondAmount: 140, price: 180, buyRate: 170, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'indo_355', categoryId: 'indonesia_uid', categoryTitle: 'Indonesia Server [UID]', name: '355 Diamonds', diamondAmount: 355, price: 445, buyRate: 420, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'indo_720', categoryId: 'indonesia_uid', categoryTitle: 'Indonesia Server [UID]', name: '720 Diamonds', diamondAmount: 720, price: 890, buyRate: 840, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'indo_weekly', categoryId: 'indonesia_uid', categoryTitle: 'Indonesia Server [UID]', name: 'Weekly', diamondAmount: 450, price: 255, buyRate: 240, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'indo_monthly', categoryId: 'indonesia_uid', categoryTitle: 'Indonesia Server [UID]', name: 'Monthly', diamondAmount: 2600, price: 800, buyRate: 760, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },

  // Ingame Airdrop (INGAME_ACCOUNT)
  { id: 'drop_099', categoryId: 'ff_ingame_airdrop', categoryTitle: 'FF Ingame [Airdrop]', name: 'Airdrop $0.99 [BDT 90]', diamondAmount: 100, price: 120, buyRate: 100, isOutOfStock: false, fulfillmentType: 'INGAME_ACCOUNT', isConfigured: true, isActive: true, type: 'In Game' },
  { id: 'drop_199', categoryId: 'ff_ingame_airdrop', categoryTitle: 'FF Ingame [Airdrop]', name: 'Airdrop $1.99', diamondAmount: 200, price: 240, buyRate: 210, isOutOfStock: false, fulfillmentType: 'INGAME_ACCOUNT', isConfigured: true, isActive: true, type: 'In Game' },
  { id: 'drop_299', categoryId: 'ff_ingame_airdrop', categoryTitle: 'FF Ingame [Airdrop]', name: 'Airdrop $2.99', diamondAmount: 300, price: 350, buyRate: 310, isOutOfStock: false, fulfillmentType: 'INGAME_ACCOUNT', isConfigured: true, isActive: true, type: 'In Game' },

  // Level Up Pass (BD Server - DIRECT_UID_TOPUP)
  { id: 'bd_levelup', categoryId: 'levelup_bd', categoryTitle: 'Level Up Pass (BD Server)', name: 'Level Up Pass (Full)', diamondAmount: 800, price: 165, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },

  // Weekly Lite (Bd Server - DIRECT_UID_TOPUP)
  { id: 'bd_weekly_lite', categoryId: 'weekly_lite_bd', categoryTitle: 'Weekly Lite (Bd Server)', name: 'Weekly Lite', diamondAmount: 90, price: 42, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },

  // Weekly [BD SERVER] Multipacks (DIRECT_UID_TOPUP — unpriced variants stay inactive until Admin prices them)
  { id: 'bd_1x_weekly', categoryId: 'weekly_bd', categoryTitle: 'Weekly [BD SERVER]', name: '1X Weekly', diamondAmount: 450, price: 0, buyRate: 0, quantityMultiplier: 1, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },
  { id: 'bd_2x_weekly', categoryId: 'weekly_bd', categoryTitle: 'Weekly [BD SERVER]', name: '2X Weekly', diamondAmount: 900, price: 315, quantityMultiplier: 2, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_3x_weekly', categoryId: 'weekly_bd', categoryTitle: 'Weekly [BD SERVER]', name: '3X Weekly', diamondAmount: 1350, price: 0, buyRate: 0, quantityMultiplier: 3, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },
  { id: 'bd_4x_weekly', categoryId: 'weekly_bd', categoryTitle: 'Weekly [BD SERVER]', name: '4X Weekly', diamondAmount: 1800, price: 0, buyRate: 0, quantityMultiplier: 4, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },
  { id: 'bd_5x_weekly', categoryId: 'weekly_bd', categoryTitle: 'Weekly [BD SERVER]', name: '5X Weekly', diamondAmount: 2250, price: 0, buyRate: 0, quantityMultiplier: 5, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },
  { id: 'bd_10x_weekly', categoryId: 'weekly_bd', categoryTitle: 'Weekly [BD SERVER]', name: '10X Weekly', diamondAmount: 4500, price: 0, buyRate: 0, quantityMultiplier: 10, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },

  // Monthly [BD SERVER] Multipacks (DIRECT_UID_TOPUP — unpriced variants stay inactive until Admin prices them)
  { id: 'bd_1x_monthly', categoryId: 'monthly_bd', categoryTitle: 'Monthly [BD SERVER]', name: '1X Monthly', diamondAmount: 2600, price: 0, buyRate: 0, quantityMultiplier: 1, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },
  { id: 'bd_2x_monthly', categoryId: 'monthly_bd', categoryTitle: 'Monthly [BD SERVER]', name: '2X Monthly', diamondAmount: 5200, price: 1580, quantityMultiplier: 2, isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },
  { id: 'bd_3x_monthly', categoryId: 'monthly_bd', categoryTitle: 'Monthly [BD SERVER]', name: '3X Monthly', diamondAmount: 7800, price: 0, buyRate: 0, quantityMultiplier: 3, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },
  { id: 'bd_4x_monthly', categoryId: 'monthly_bd', categoryTitle: 'Monthly [BD SERVER]', name: '4X Monthly', diamondAmount: 10400, price: 0, buyRate: 0, quantityMultiplier: 4, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },
  { id: 'bd_5x_monthly', categoryId: 'monthly_bd', categoryTitle: 'Monthly [BD SERVER]', name: '5X Monthly', diamondAmount: 13000, price: 0, buyRate: 0, quantityMultiplier: 5, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },
  { id: 'bd_10x_monthly', categoryId: 'monthly_bd', categoryTitle: 'Monthly [BD SERVER]', name: '10X Monthly', diamondAmount: 26000, price: 0, buyRate: 0, quantityMultiplier: 10, isOutOfStock: true, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: false, isActive: false, type: 'Topup' },

  // Combo Offer (BD Server - DIRECT_UID_TOPUP)
  { id: 'combo_w1_m1', categoryId: 'weekly_monthly_offer', categoryTitle: 'Weekly + Monthly [Offer BD Server]', name: '1X Weekly + 1X Monthly', diamondAmount: 3050, price: 940, badge: 'COMBO', isOutOfStock: false, fulfillmentType: 'DIRECT_UID_TOPUP', isConfigured: true, isActive: true, type: 'Topup' },

  // Dedicated UniPin Voucher SKUs (VOUCHER_CODE — unpriced placeholders stay inactive until Admin configures price & voucher stock)
  { id: 'unipin_20uc', categoryId: 'unipin_voucher', categoryTitle: 'UniPin Voucher [BD]', productId: 'p7', productTitle: 'UNIPIN VOUCHER', name: '20 UC UniPin Voucher', diamondAmount: 0, price: 0, buyRate: 0, isOutOfStock: true, fulfillmentType: 'VOUCHER_CODE', isConfigured: false, isActive: false, voucherDenomination: '20 UC', type: 'Voucher' },
  { id: 'unipin_36uc', categoryId: 'unipin_voucher', categoryTitle: 'UniPin Voucher [BD]', productId: 'p7', productTitle: 'UNIPIN VOUCHER', name: '36 UC UniPin Voucher', diamondAmount: 0, price: 0, buyRate: 0, isOutOfStock: true, fulfillmentType: 'VOUCHER_CODE', isConfigured: false, isActive: false, voucherDenomination: '36 UC', type: 'Voucher' },
  { id: 'unipin_80uc', categoryId: 'unipin_voucher', categoryTitle: 'UniPin Voucher [BD]', productId: 'p7', productTitle: 'UNIPIN VOUCHER', name: '80 UC UniPin Voucher', diamondAmount: 0, price: 0, buyRate: 0, isOutOfStock: true, fulfillmentType: 'VOUCHER_CODE', isConfigured: false, isActive: false, voucherDenomination: '80 UC', type: 'Voucher' },
  { id: 'unipin_160uc', categoryId: 'unipin_voucher', categoryTitle: 'UniPin Voucher [BD]', productId: 'p7', productTitle: 'UNIPIN VOUCHER', name: '160 UC UniPin Voucher', diamondAmount: 0, price: 0, buyRate: 0, isOutOfStock: true, fulfillmentType: 'VOUCHER_CODE', isConfigured: false, isActive: false, voucherDenomination: '160 UC', type: 'Voucher' },
  { id: 'unipin_240uc', categoryId: 'unipin_voucher', categoryTitle: 'UniPin Voucher [BD]', productId: 'p7', productTitle: 'UNIPIN VOUCHER', name: '240 UC UniPin Voucher', diamondAmount: 0, price: 0, buyRate: 0, isOutOfStock: true, fulfillmentType: 'VOUCHER_CODE', isConfigured: false, isActive: false, voucherDenomination: '240 UC', type: 'Voucher' },
  { id: 'unipin_320uc', categoryId: 'unipin_voucher', categoryTitle: 'UniPin Voucher [BD]', productId: 'p7', productTitle: 'UNIPIN VOUCHER', name: '320 UC UniPin Voucher', diamondAmount: 0, price: 0, buyRate: 0, isOutOfStock: true, fulfillmentType: 'VOUCHER_CODE', isConfigured: false, isActive: false, voucherDenomination: '320 UC', type: 'Voucher' },
  { id: 'unipin_405uc', categoryId: 'unipin_voucher', categoryTitle: 'UniPin Voucher [BD]', productId: 'p7', productTitle: 'UNIPIN VOUCHER', name: '405 UC UniPin Voucher', diamondAmount: 0, price: 0, buyRate: 0, isOutOfStock: true, fulfillmentType: 'VOUCHER_CODE', isConfigured: false, isActive: false, voucherDenomination: '405 UC', type: 'Voucher' },
  { id: 'unipin_800uc', categoryId: 'unipin_voucher', categoryTitle: 'UniPin Voucher [BD]', productId: 'p7', productTitle: 'UNIPIN VOUCHER', name: '800 UC UniPin Voucher', diamondAmount: 0, price: 0, buyRate: 0, isOutOfStock: true, fulfillmentType: 'VOUCHER_CODE', isConfigured: false, isActive: false, voucherDenomination: '800 UC', type: 'Voucher' },
  { id: 'unipin_1625uc', categoryId: 'unipin_voucher', categoryTitle: 'UniPin Voucher [BD]', productId: 'p7', productTitle: 'UNIPIN VOUCHER', name: '1625 UC UniPin Voucher', diamondAmount: 0, price: 0, buyRate: 0, isOutOfStock: true, fulfillmentType: 'VOUCHER_CODE', isConfigured: false, isActive: false, voucherDenomination: '1625 UC', type: 'Voucher' },
];

defaultData.topupPackages = defaultTopupPackages;

export const defaultTopupCategories: TopupCategoryRecord[] = [
  {
    id: 'idcode_bd',
    title: 'IDCODE Topup [BD SERVER]',
    bengaliTitle: 'আইডি কোড\nটপআপ 🇧🇩',
    categoryTag: 'Ai ডেলিভারি',
    serverTag: 'BD SERVER',
    iconType: 'idcode',
    type: 'uid',
    fulfillmentType: 'DIRECT_UID_TOPUP',
    subtitle: 'Free Fire BD Server UID Topup',
    slot: 1,
    status: true,
  },
  {
    id: 'indonesia_uid',
    title: 'Indonesia Server [UID]',
    bengaliTitle: 'ইন্দোনেশিয়া\nটপআপ 🇮🇩',
    categoryTag: 'Ai ডেলিভারি',
    serverTag: 'INDONESIA',
    iconType: 'indonesia',
    type: 'uid',
    fulfillmentType: 'DIRECT_UID_TOPUP',
    subtitle: 'Indonesia Free Fire Server Topup',
    slot: 2,
    status: true,
  },
  {
    id: 'ff_ingame_airdrop',
    title: 'FF Ingame [Airdrop]',
    bengaliTitle: 'এয়ারড্রপ\nআইডি পাস 🎁',
    categoryTag: 'USER ডেলিভারি',
    serverTag: 'INGAME',
    iconType: 'airdrop',
    type: 'ingame',
    fulfillmentType: 'INGAME_ACCOUNT',
    subtitle: 'Free Fire Ingame Special Airdrop',
    slot: 3,
    status: true,
  },
  {
    id: 'levelup_bd',
    title: 'Level Up Pass (BD Server)',
    bengaliTitle: 'লেভেল\nআপ পাস 🛡️',
    categoryTag: 'Ai ডেলিভারি',
    serverTag: 'BD SERVER',
    iconType: 'levelup',
    type: 'uid',
    fulfillmentType: 'DIRECT_UID_TOPUP',
    subtitle: 'Free Fire Level Up Pass BD Server',
    slot: 4,
    status: true,
  },
  {
    id: 'weekly_lite_bd',
    title: 'Weekly Lite (Bd Server)',
    bengaliTitle: 'উইকলি লাইট\nআইডি কোড 💎',
    categoryTag: 'Ai ডেলিভারি',
    serverTag: 'BD SERVER',
    iconType: 'weekly_lite',
    type: 'uid',
    fulfillmentType: 'DIRECT_UID_TOPUP',
    subtitle: 'Free Fire Weekly Lite BD Server',
    slot: 5,
    status: true,
  },
  {
    id: 'weekly_bd',
    title: 'Weekly [BD SERVER]',
    bengaliTitle: 'উইকলি\nআইডি কোড 💳',
    categoryTag: 'Ai ডেলিভারি',
    serverTag: 'BD SERVER',
    iconType: 'weekly',
    type: 'uid',
    fulfillmentType: 'DIRECT_UID_TOPUP',
    subtitle: 'Free Fire Weekly Membership BD Server',
    slot: 6,
    status: true,
  },
  {
    id: 'monthly_bd',
    title: 'Monthly [BD SERVER]',
    bengaliTitle: 'মান্থলি\nআইডি কোড 👑',
    categoryTag: 'Ai ডেলিভারি',
    serverTag: 'BD SERVER',
    iconType: 'monthly',
    type: 'uid',
    fulfillmentType: 'DIRECT_UID_TOPUP',
    subtitle: 'Free Fire Monthly Membership BD Server',
    slot: 7,
    status: true,
  },
  {
    id: 'weekly_monthly_offer',
    title: 'Weekly + Monthly [Offer BD Server]',
    bengaliTitle: 'উইকলি +\nমান্থলি 🌟',
    categoryTag: 'Ai ডেলিভারি',
    serverTag: 'SPECIAL COMBO',
    iconType: 'weekly_monthly',
    type: 'uid',
    fulfillmentType: 'DIRECT_UID_TOPUP',
    subtitle: 'Special Combo Weekly + Monthly Pass',
    slot: 8,
    status: true,
  },
  {
    id: 'unipin_voucher',
    title: 'UniPin Voucher [BD]',
    bengaliTitle: 'ইউনিপিন\nভাউচার 🎫',
    categoryTag: 'ভাউচার কোড',
    serverTag: 'UNIPIN BD',
    iconType: 'unipin',
    type: 'uid',
    fulfillmentType: 'VOUCHER_CODE',
    subtitle: 'UniPin Gift Card Voucher Code & PIN Delivery',
    slot: 9,
    status: true,
  },
];

export const defaultTopupProducts: TopupProductRecord[] = [
  { id: 'p1', categoryId: 'subscription', title: 'YouTube Premium 1 Month', type: 'Subscription', slot: 1, status: true },
  { id: 'p2', categoryId: 'subscription', title: 'Canva pro', type: 'Subscription', slot: 2, status: true },
  { id: 'p3', categoryId: 'idcode_bd', title: 'MONTHLY OFFER', type: 'Topup', slot: 1, status: true },
  { id: 'p4', categoryId: 'idcode_bd', title: 'WEEKLY OFFER', type: 'Topup', slot: 2, status: true },
  { id: 'p5', categoryId: 'idcode_bd', title: 'FREE FIRE LIKE', type: 'Topup', slot: 3, status: true },
  { id: 'p6', categoryId: 'idcode_bd', title: 'WEEKLY/MONTHLY', type: 'Topup', slot: 4, status: true },
  { id: 'p7', categoryId: 'unipin_voucher', title: 'UNIPIN VOUCHER', type: 'Voucher', slot: 1, status: true },
  { id: 'p8', categoryId: 'idcode_bd', title: 'FF UID TOPUP BD', type: 'Topup', slot: 5, status: true },
];

defaultData.topupCategories = defaultTopupCategories;
defaultData.topupProducts = defaultTopupProducts;

export function getAuthoritativeTopupCategories(): TopupCategoryRecord[] {
  const source =
    Array.isArray(dbMemory.topupCategories) && dbMemory.topupCategories.length > 0
      ? dbMemory.topupCategories
      : defaultTopupCategories;
  return [...source]
    .map((c) => ({
      ...c,
      fulfillmentType: resolveTopupFulfillmentType(c.id, c) || c.fulfillmentType || 'DIRECT_UID_TOPUP',
    }))
    .sort((a, b) => {
      const slotA = typeof a.slot === 'number' && !isNaN(a.slot) ? a.slot : 999;
      const slotB = typeof b.slot === 'number' && !isNaN(b.slot) ? b.slot : 999;
      return slotA - slotB;
    });
}

export function getAuthoritativeTopupProducts(): TopupProductRecord[] {
  if (Array.isArray(dbMemory.topupProducts) && dbMemory.topupProducts.length > 0) {
    return [...dbMemory.topupProducts].sort((a, b) => {
      const slotA = typeof a.slot === 'number' && !isNaN(a.slot) ? a.slot : 999;
      const slotB = typeof b.slot === 'number' && !isNaN(b.slot) ? b.slot : 999;
      return slotA - slotB;
    });
  }
  return defaultTopupProducts;
}

export function getAuthoritativeTopupPackages(): TopupPackageRecord[] {
  const categories = getAuthoritativeTopupCategories();
  const source =
    Array.isArray(dbMemory.topupPackages) && dbMemory.topupPackages.length > 0
      ? dbMemory.topupPackages
      : defaultTopupPackages;
  return source.map((pkg) => {
    const cat = categories.find((c) => c.id === pkg.categoryId);
    const resolvedFulfillment =
      resolveTopupFulfillmentType(pkg.categoryId, cat) || pkg.fulfillmentType;
    return {
      ...pkg,
      ...(resolvedFulfillment ? { fulfillmentType: resolvedFulfillment } : {}),
      isConfigured: pkg.isConfigured !== undefined ? Boolean(pkg.isConfigured) : Number(pkg.price) > 0,
      isActive: pkg.isActive !== undefined ? Boolean(pkg.isActive) : Number(pkg.price) > 0,
    };
  });
}

export class FatalStartupError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(`[FATAL_STARTUP] ${code}: ${message}`);
    this.code = code;
    this.name = 'FatalStartupError';
  }
}

/**
 * Simple Mutex to serialize concurrent in-memory operations.
 */
class SimpleMutex {
  private queue: Promise<void> = Promise.resolve();
  async lock(): Promise<() => void> {
    let release: () => void;
    const next = new Promise<void>((resolve) => { release = resolve; });
    const current = this.queue;
    this.queue = next;
    await current;
    return release!;
  }
}

export interface StartupDBOptions {
  primaryPath: string;
  backupPath: string;
  quarantineDir?: string;
  journalDir?: string;
  isTest?: boolean;
}

function assertPathSafety(targetPath: string, isTest?: boolean) {
  if (!isTest) return;
  const prodDataDir = path.resolve(process.cwd(), 'data');
  const prodPrimary = path.resolve(prodDataDir, 'db.json');
  const prodBackup = path.resolve(prodDataDir, 'db.backup.json');

  const resolved = path.resolve(targetPath);

  if (resolved === prodPrimary || resolved === prodBackup) {
    throw new Error(`SECURITY_VIOLATION: Test runner attempted to access production file: ${resolved}`);
  }

  const rel = path.relative(prodDataDir, resolved);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error(`SECURITY_VIOLATION: Test runner attempted to access production data directory: ${resolved}`);
  }

  if (fs.existsSync(resolved)) {
    try {
      const real = fs.realpathSync(resolved);
      if (real === prodPrimary || real === prodBackup) {
        throw new Error(`SECURITY_VIOLATION: Test runner accessed production file via symlink: ${real}`);
      }
      const realRel = path.relative(prodDataDir, real);
      if (!realRel.startsWith('..') && !path.isAbsolute(realRel)) {
        throw new Error(`SECURITY_VIOLATION: Test runner accessed production data directory via symlink: ${real}`);
      }
    } catch (err: any) {
      if (err.message.startsWith('SECURITY_VIOLATION')) throw err;
    }
  }
}

export const STARTUP_ERROR_CODES = {
  DATA_DIVERGENCE_MISMATCH: 'DATA_DIVERGENCE_MISMATCH',
  CORRUPT_RECOVERY_JOURNAL: 'CORRUPT_RECOVERY_JOURNAL',
  UNRESOLVED_RECOVERY_JOURNAL: 'UNRESOLVED_RECOVERY_JOURNAL',
  BOTH_DB_FILES_MISSING: 'BOTH_DB_FILES_MISSING',
  CORRUPT_PRIMARY_BACKUP_MISSING: 'CORRUPT_PRIMARY_BACKUP_MISSING',
  PRIMARY_MISSING_CORRUPT_BACKUP: 'PRIMARY_MISSING_CORRUPT_BACKUP',
  BOTH_FILES_CORRUPT: 'BOTH_FILES_CORRUPT',
  QUARANTINE_FAILED: 'QUARANTINE_FAILED',
  RECOVERY_PARITY_FAILED: 'RECOVERY_PARITY_FAILED',
} as const;

function toFatalStartupError(err: any): FatalStartupError {
  if (err instanceof FatalStartupError) {
    return err;
  }
  const code = typeof err?.code === 'string' && err.code.length > 0 ? err.code : 'UNEXPECTED_RECOVERY_STATE';
  const rawMessage = typeof err?.message === 'string' ? err.message : String(err);
  const cleanMessage = rawMessage.replace(/^\[FATAL_STARTUP\]\s+[A-Z0-9_]+:\s*/, '');
  return new FatalStartupError(code, cleanMessage);
}

/**
 * Authoritative startup DB resolution & recovery.
 * Delegates directly to PersistenceRuntime.initializeSync() so startup recovery
 * is executed in exactly ONE authoritative code path without duplication.
 */
export function resolveStartupDB(options: StartupDBOptions): {
  data: any;
  recoveredFrom?: 'primary' | 'backup';
  journalRecovery?: JournalRecoveryState;
} {
  const { primaryPath, backupPath, isTest } = options;
  const quarantineDir = options.quarantineDir || path.dirname(primaryPath);
  const journalDir = options.journalDir || path.dirname(primaryPath);

  assertPathSafety(primaryPath, isTest);
  assertPathSafety(backupPath, isTest);
  if (options.quarantineDir) {
    assertPathSafety(options.quarantineDir, isTest);
  }
  if (options.journalDir) {
    assertPathSafety(options.journalDir, isTest);
  }

  try {
    const runtime = createPersistenceRuntime({
      primaryPath,
      backupPath,
      journalDir,
      quarantineDir,
      validateSchema: validateDBStructure,
      compensateOnBackupFailure: true,
      strictCorruptJournal: true,
      checkFileParityWhenNoJournal: true,
      isTest,
    });
    const initialized = runtime.initializeSync();
    return {
      data: initialized.data,
      recoveredFrom: initialized.recoveredFrom,
      journalRecovery: initialized.journalRecovery,
    };
  } catch (err: any) {
    if (err?.message?.startsWith('SECURITY_VIOLATION')) {
      throw err;
    }
    throw toFatalStartupError(err);
  }
}

const isTestEnv = APP_RUNTIME_ENV === 'test' || process.env.NODE_ENV === 'test' || process.argv.some((arg) => arg.includes('test'));
export let persistenceQueue = new SafePersistenceQueue(DB_FILE, DB_BACKUP_FILE, () => dbMemory);
let activeProductionRuntime: PersistenceRuntime | null = null;
let activeIsolatedRuntime: PersistenceRuntime | null = null;
let globalIsShuttingDown = false;
let activeServerShutdownHandler: ((signal?: string, options?: { exitProcess?: boolean }) => Promise<void>) | null = null;

/**
 * Mirrors committed database snapshots to a separate durable snapshot directory if DB_SNAPSHOT_DIR is configured.
 */
function createSnapshotMirrorHook(snapshotDir: string | null) {
  if (!snapshotDir) return undefined;
  return async (_data: any, content: string) => {
    if (!fs.existsSync(snapshotDir)) {
      fs.mkdirSync(snapshotDir, { recursive: true });
    }
    const mirrorPrimary = path.join(snapshotDir, 'db.snapshot.json');
    const mirrorBackup = path.join(snapshotDir, 'db.snapshot.backup.json');
    atomicWriteFileSync(mirrorPrimary, content);
    atomicWriteFileSync(mirrorBackup, content);
  };
}

/**
 * Safely seeds missing DB files ONLY in non-production environments ('development' or 'preview')
 * when BOTH primary and backup files AND recovery journal are absent.
 * STRICTLY FORBIDDEN in 'production': production always fails closed on missing storage.
 */
export function ensureNonProductionDBInitialized(
  envPaths: EnvironmentPersistencePaths,
  seedData: any
): boolean {
  if (envPaths.isProduction || envPaths.environment === 'production' || !envPaths.allowAutoInitMissingDb) {
    return false;
  }
  const hasPrimary = fs.existsSync(envPaths.primaryPath);
  const hasBackup = fs.existsSync(envPaths.backupPath);
  const hasJournal = fs.existsSync(path.join(envPaths.journalDir, '.persistence_journal.json'));
  if (!hasPrimary && !hasBackup && !hasJournal) {
    if (!fs.existsSync(envPaths.dataDir)) {
      fs.mkdirSync(envPaths.dataDir, { recursive: true });
    }
    atomicPersistSync(envPaths.primaryPath, envPaths.backupPath, seedData);
    return true;
  }
  return false;
}

/**
 * Initializes and activates the authoritative Production PersistenceRuntime.
 * Executes deterministic startup recovery and parity checks fail-closed in a single pass
 * via runtime.initializeSync() (no duplicate resolveStartupDB call).
 * Enforces single-writer exclusivity: never runs alongside activeIsolatedRuntime or in-flight SafePersistenceQueue.
 */
export function initializeProductionPersistence(
  customConfig?: Partial<PersistenceConfig> & { quarantineDir?: string; isTest?: boolean }
): {
  runtime: PersistenceRuntime;
  data: any;
  recovered?: boolean;
  action?: string;
  recoveredFrom?: 'primary' | 'backup';
  journalRecovery?: JournalRecoveryState;
} {
  if (!persistenceQueue.isIdle()) {
    throw new Error('SINGLE_WRITER_VIOLATION: Cannot initialize production PersistenceRuntime while SafePersistenceQueue has in-flight writes.');
  }
  if (activeIsolatedRuntime !== null) {
    throw new Error('SINGLE_WRITER_VIOLATION: Cannot initialize production PersistenceRuntime while isolated test PersistenceRuntime is active.');
  }
  if (activeProductionRuntime !== null && activeProductionRuntime.getState() === AdapterState.DRAINING) {
    throw new Error('SINGLE_WRITER_VIOLATION: Cannot re-initialize production PersistenceRuntime while a commit is in-flight.');
  }

  const primaryPath = customConfig?.primaryPath || DB_FILE;
  const backupPath = customConfig?.backupPath || DB_BACKUP_FILE;
  const journalDir = customConfig?.journalDir || path.dirname(primaryPath);
  const quarantineDir = customConfig?.quarantineDir || path.dirname(primaryPath);
  const effectiveIsTest = customConfig?.isTest ?? isTestEnv;

  assertPathSafety(primaryPath, effectiveIsTest);
  assertPathSafety(backupPath, effectiveIsTest);
  assertPathSafety(quarantineDir, effectiveIsTest);
  assertPathSafety(journalDir, effectiveIsTest);

  try {
    const runtime = createPersistenceRuntime({
      primaryPath,
      backupPath,
      journalDir,
      quarantineDir,
      validateSchema: customConfig?.validateSchema || validateDBStructure,
      compensateOnBackupFailure: customConfig?.compensateOnBackupFailure ?? true,
      strictCorruptJournal: customConfig?.strictCorruptJournal ?? true,
      checkFileParityWhenNoJournal: customConfig?.checkFileParityWhenNoJournal ?? true,
      maxCapacity: customConfig?.maxCapacity,
      injectedFs: customConfig?.injectedFs,
      onCommitSuccess: customConfig?.onCommitSuccess,
      isTest: effectiveIsTest,
    });

    const initialized = runtime.initializeSync();
    activeProductionRuntime = runtime;

    return {
      runtime,
      data: initialized.data,
      recovered: initialized.recovered,
      action: initialized.action,
      recoveredFrom: initialized.recoveredFrom,
      journalRecovery: initialized.journalRecovery,
    };
  } catch (err: any) {
    if (err?.message?.startsWith('SECURITY_VIOLATION') || err?.message?.startsWith('SINGLE_WRITER_VIOLATION')) {
      throw err;
    }
    throw toFatalStartupError(err);
  }
}

function loadDB(): DBData {
  try {
    const durability = inspectStorageDurability(ENV_PERSISTENCE_PATHS);
    console.log(
      `🗄️  [PERSISTENCE] env=${ENV_PERSISTENCE_PATHS.environment} dataDir=${ENV_PERSISTENCE_PATHS.dataDir} platform=${durability.platform} separateMount=${durability.onSeparateMount} remoteMirror=${durability.hasRemoteMirror}`
    );
    if (durability.warningMessage) {
      console.error(`\n⚠️⚠️⚠️ [STORAGE DURABILITY WARNING] ${durability.warningMessage}\n`);
    }
    if (ENV_PERSISTENCE_PATHS.isProduction && durability.isEphemeralRisk) {
      throw new FatalStartupError(
        'EPHEMERAL_STORAGE_BLOCKED',
        durability.warningMessage ||
          `EPHEMERAL_STORAGE_BLOCKED: Production dataDir "${ENV_PERSISTENCE_PATHS.dataDir}" lacks verified durable persistent storage.`
      );
    }

    // In development or preview ONLY, safely initialize isolated empty/test DB when missing.
    // Production ALWAYS fails closed when production DB files are missing.
    if (!ENV_PERSISTENCE_PATHS.isProduction) {
      const seeded = ensureNonProductionDBInitialized(ENV_PERSISTENCE_PATHS, defaultData);
      if (seeded) {
        console.log(
          `🧪 [${ENV_PERSISTENCE_PATHS.environment.toUpperCase()}] Initialized isolated non-production database at ${DB_FILE} (Production DB untouched).`
        );
      }
    }

    const initialized = initializeProductionPersistence({
      primaryPath: DB_FILE,
      backupPath: DB_BACKUP_FILE,
      journalDir: ENV_PERSISTENCE_PATHS.journalDir,
      quarantineDir: ENV_PERSISTENCE_PATHS.quarantineDir,
      onCommitSuccess: createSnapshotMirrorHook(ENV_PERSISTENCE_PATHS.snapshotMirrorDir),
      isTest: false,
    });

    const parsed = initialized.data;
    if (!parsed || typeof parsed !== 'object') {
      throw new FatalStartupError('CORRUPT_DB_PAYLOAD', 'Database startup returned null or non-object payload.');
    }
    if (initialized.recovered) {
      console.warn(
        `🛡️ [PERSISTENCE_RECOVERY] Automatically recovered database on startup via ${initialized.recoveredFrom} (action=${initialized.action}, journal=${initialized.journalRecovery}).`
      );
    }
    const integrityCheck = validateFinancialIntegrity(parsed);
    if (!integrityCheck.valid) {
      console.error(`⚠️ [FINANCIAL_INTEGRITY_ALERT] ${integrityCheck.error}`);
    }
    const mergedSettings = {
      ...defaultData.settings,
      ...(parsed.settings || {}),
      matchDurations: {
        ...DEFAULT_MATCH_DURATION_SETTINGS,
        ...((parsed.settings && parsed.settings.matchDurations) || {}),
      },
    };
    const DUMMY_NUMS = ['01712345678', '01812345678', '019999888775', '01700000000', '01777777777'];
    const paymentNumFields = [
      'bkashNumber',
      'nagadNumber',
      'rocketNumber',
      'tournamentBkashNumber',
      'tournamentNagadNumber',
      'tournamentRocketNumber',
      'topupBkashNumber',
      'topupNagadNumber',
      'topupRocketNumber',
    ] as const;
    for (const field of paymentNumFields) {
      const val = String((mergedSettings as any)[field] || '').trim();
      if (!val || DUMMY_NUMS.includes(val)) {
        (mergedSettings as any)[field] = '01612456053';
      } else {
        (mergedSettings as any)[field] = val;
      }
    }
    if (mergedSettings.adminApkDownloadUrl && mergedSettings.adminApkDownloadUrl.includes('test_admin.apk')) {
      mergedSettings.adminApkDownloadUrl = '';
    }
    if (mergedSettings.apkDownloadUrl && mergedSettings.apkDownloadUrl.includes('test_admin.apk')) {
      mergedSettings.apkDownloadUrl = '';
    }
    const loadedMatches = Array.isArray(parsed.matches) ? parsed.matches : [];
    const loadedTransactions = (Array.isArray(parsed.transactions) ? parsed.transactions : []).filter((t: any) => {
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
    const loadedUsers = Array.isArray(parsed.users) ? parsed.users : [];
    const loadedSessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
    const loadedAdminSessions = Array.isArray(parsed.adminSessions) ? parsed.adminSessions : [];
    const loadedSecurityState = parsed.securityState || defaultData.securityState;
    const loadedTopupCategories = Array.isArray(parsed.topupCategories) && parsed.topupCategories.length > 0
      ? (() => {
          const normalized = parsed.topupCategories.map((c: any) => ({
            ...c,
            fulfillmentType: resolveTopupFulfillmentType(c?.id, c) || c?.fulfillmentType || 'DIRECT_UID_TOPUP',
          }));
          const existingCatIds = new Set(normalized.map((c: any) => c?.id).filter(Boolean));
          const missingCats = defaultTopupCategories.filter((c) => !existingCatIds.has(c.id));
          return missingCats.length > 0 ? [...normalized, ...missingCats] : normalized;
        })()
      : defaultTopupCategories;
    const loadedTopupProducts = Array.isArray(parsed.topupProducts) && parsed.topupProducts.length > 0
      ? (() => {
          const remapped = parsed.topupProducts.map((p: any) =>
            p && p.id === 'p7' && p.categoryId === 'voucher'
              ? { ...p, categoryId: 'unipin_voucher' }
              : p
          );
          const existingProdIds = new Set(remapped.map((p: any) => p?.id).filter(Boolean));
          const missingProds = defaultTopupProducts.filter((p) => !existingProdIds.has(p.id));
          return missingProds.length > 0 ? [...remapped, ...missingProds] : remapped;
        })()
      : defaultTopupProducts;
    const loadedTopupPackages = Array.isArray(parsed.topupPackages) && parsed.topupPackages.length > 0
      ? (() => {
          const normalized = parsed.topupPackages.map((p: any) => {
            const cat = loadedTopupCategories.find((c: any) => c.id === p?.categoryId);
            const fulfillmentType = resolveTopupFulfillmentType(p?.categoryId, cat) || p?.fulfillmentType;
            const hasPositivePrice = Number(p?.price) > 0;
            return {
              ...p,
              ...(fulfillmentType ? { fulfillmentType } : {}),
              isConfigured: p?.isConfigured !== undefined ? Boolean(p.isConfigured) : hasPositivePrice,
              isActive: p?.isActive !== undefined ? Boolean(p.isActive) : hasPositivePrice,
            };
          });
          const existingIds = new Set(normalized.map((p: any) => p?.id).filter(Boolean));
          const missingDefaults = defaultTopupPackages.filter((pkg) => !existingIds.has(pkg.id));
          return missingDefaults.length > 0 ? [...normalized, ...missingDefaults] : normalized;
        })()
      : defaultTopupPackages;
    const loadedVouchers = Array.isArray(parsed.vouchers) ? normalizeVouchersVault(parsed.vouchers) : [];
    return {
      ...defaultData,
      ...parsed,
      users: loadedUsers,
      sessions: loadedSessions,
      adminSessions: loadedAdminSessions,
      securityState: loadedSecurityState,
      settings: mergedSettings,
      notice: { ...defaultData.notice, ...(parsed.notice || {}) },
      deletedMatchIds: Array.isArray(parsed.deletedMatchIds) ? parsed.deletedMatchIds : [],
      matches: loadedMatches,
      transactions: loadedTransactions,
      mfsSmsRecords: Array.isArray(parsed.mfsSmsRecords) ? parsed.mfsSmsRecords : [],
      vouchers: loadedVouchers,
      topupPackages: loadedTopupPackages,
      topupCategories: loadedTopupCategories,
      topupProducts: loadedTopupProducts,
      banners: Array.isArray(parsed.banners) && parsed.banners.length > 0 ? parsed.banners : defaultData.banners,
      cms:
        parsed.cms && typeof parsed.cms === 'object'
          ? {
              menus: Array.isArray(parsed.cms.menus) ? parsed.cms.menus : [],
              pages: Array.isArray(parsed.cms.pages) ? parsed.cms.pages : [],
              sliders: Array.isArray(parsed.cms.sliders) ? parsed.cms.sliders : [],
              popups: Array.isArray(parsed.cms.popups) ? parsed.cms.popups : [],
              updatedAt: parsed.cms.updatedAt,
            }
          : { menus: [], pages: [], sliders: [], popups: [] },
      tournamentSubmissions: Array.isArray(parsed.tournamentSubmissions) ? parsed.tournamentSubmissions : [],
      tournamentAuditLogs: Array.isArray(parsed.tournamentAuditLogs) ? parsed.tournamentAuditLogs : [],
      prizeAwards: Array.isArray(parsed.prizeAwards) ? parsed.prizeAwards : [],
    };
  } catch (err: any) {
    if (err instanceof FatalStartupError) {
      console.error(`\n🚨🚨🚨 FATAL STARTUP HALT: ${err.message}\n`);
      process.exit(1);
    }
    console.error('Fatal unexpected error loading database:', err);
    process.exit(1);
  }
}

let dbMemory: DBData = isTestEnv ? defaultData : loadDB();

/**
 * Enforces single-writer exclusivity: SafePersistenceQueue and PersistenceRuntime
 * can NEVER both be active writers at the same time.
 */
export function setPersistenceQueueForTest(queue: SafePersistenceQueue): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SECURITY_VIOLATION: Cannot override persistence queue in production mode.');
  }
  if (activeProductionRuntime !== null || activeIsolatedRuntime !== null) {
    throw new Error('SINGLE_WRITER_VIOLATION: Cannot set SafePersistenceQueue while PersistenceRuntime is active.');
  }
  persistenceQueue = queue;
}

export function setPersistenceRuntimeForTest(runtime: PersistenceRuntime | null): void {
  if (runtime !== null && process.env.NODE_ENV !== 'test') {
    throw new Error('SECURITY_VIOLATION: PersistenceRuntime cannot be activated via test hook outside of isolated test mode.');
  }
  if (runtime !== null && activeProductionRuntime !== null) {
    throw new Error('SINGLE_WRITER_VIOLATION: Cannot activate isolated test PersistenceRuntime while production PersistenceRuntime is active.');
  }
  if (runtime !== null && !persistenceQueue.isIdle()) {
    throw new Error('SINGLE_WRITER_VIOLATION: Cannot activate isolated PersistenceRuntime while SafePersistenceQueue has in-flight writes.');
  }
  if (activeIsolatedRuntime !== null && activeIsolatedRuntime !== runtime && activeIsolatedRuntime.getState() === AdapterState.DRAINING) {
    throw new Error('SINGLE_WRITER_VIOLATION: Cannot switch or deactivate isolated PersistenceRuntime while a commit is in-flight.');
  }
  clearAuthMetadataFlushTimer();
  authMetadataSavedSeq = authMetadataDirtySeq;
  activeIsolatedRuntime = runtime;
}

export async function resetProductionPersistenceForTest(): Promise<void> {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('SECURITY_VIOLATION: resetProductionPersistenceForTest is only allowed in test mode.');
  }
  clearAuthMetadataFlushTimer();
  authMetadataSavedSeq = authMetadataDirtySeq;
  authMetadataRetryAttempt = 0;
  if (activeProductionRuntime !== null) {
    await activeProductionRuntime.shutdown();
    activeProductionRuntime = null;
  }
}

export function getActivePersistenceRuntime(): PersistenceRuntime | null {
  return activeProductionRuntime || activeIsolatedRuntime;
}

export function getPersistenceWriterMode(): 'production_runtime' | 'isolated_runtime' | 'legacy_queue' {
  if (activeProductionRuntime !== null) return 'production_runtime';
  if (activeIsolatedRuntime !== null) return 'isolated_runtime';
  return 'legacy_queue';
}
export function getDBMemory(): DBData {
  return dbMemory;
}
export function setDBMemory(data: DBData): void {
  dbMemory = data;
}
const redemptionLock = new SimpleMutex();
export const balanceMutex = new SimpleMutex();
const nonFinancialMutationLock = new SimpleMutex();
const pushRegistryLock = new SimpleMutex();
const scheduledNotifLock = new SimpleMutex();

export const WITHDRAWAL_LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000;

export function resolveTransactionTimestampMs(
  tx: { createdAt?: unknown; date?: unknown } | null | undefined
): number | null {
  if (!tx || typeof tx !== 'object') return null;

  if (typeof tx.createdAt === 'number' && Number.isFinite(tx.createdAt) && tx.createdAt > 0) {
    return tx.createdAt;
  }

  if (tx.date instanceof Date) {
    const ms = tx.date.getTime();
    if (Number.isFinite(ms) && ms > 0) {
      return ms;
    }
  } else if (typeof tx.date === 'string') {
    const trimmed = tx.date.trim();
    if (trimmed.length > 0 && !/^-?\d{1,5}$/.test(trimmed)) {
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }

  return null;
}

export function isWithdrawalWithin24Hours(
  tx: { id?: unknown; status?: unknown; createdAt?: unknown; date?: unknown; updatedAt?: unknown } | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!tx || typeof tx !== 'object') return false;
  const oneDayAgo = nowMs - WITHDRAWAL_LIMIT_WINDOW_MS;

  const resolvedTs = resolveTransactionTimestampMs(tx);
  if (resolvedTs !== null) {
    return resolvedTs > oneDayAgo;
  }

  if (typeof tx.id === 'string') {
    const idTsMatch = tx.id.match(/(?:^|[-_])(\d{12,13})(?:$|[-_])/);
    if (idTsMatch) {
      const idTs = Number(idTsMatch[1]);
      if (Number.isFinite(idTs) && idTs >= 946684800000) {
        return idTs > oneDayAgo;
      }
    }
  }

  const normalizedStatus = String(tx.status || '').trim().toLowerCase();
  if (normalizedStatus === 'pending' || normalizedStatus === '') {
    return true;
  }

  if (typeof tx.updatedAt === 'number' && Number.isFinite(tx.updatedAt) && tx.updatedAt > 0) {
    return tx.updatedAt > oneDayAgo;
  }

  return false;
}

export function calculateUserBalance(userId: string): number {
  if (!userId) return 0;
  const myTxns = (dbMemory.transactions || []).filter((t) => t.userId === userId);
  const approvedDeposits = myTxns
    .filter((t) => t.type === 'deposit' && t.walletModule !== 'diamond' && t.status === 'approved')
    .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
  const matchPrizes = myTxns
    .filter((t) => t.type === 'match_prize' && t.status === 'approved')
    .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
  const matchEntries = myTxns
    .filter((t) => t.type === 'match_entry')
    .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
  const withdrawals = myTxns
    .filter((t) => t.type === 'withdraw' && t.walletModule !== 'diamond' && t.status !== 'rejected')
    .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
  return Math.max(0, approvedDeposits + matchPrizes - matchEntries - withdrawals);
}

export function calculateDiamondWalletBalance(userId: string): number {
  if (!userId) return 0;
  const myTxns = (dbMemory.transactions || []).filter((t) => t.userId === userId);
  const approvedDiamondDeposits = myTxns
    .filter((t) => t.type === 'deposit' && t.walletModule === 'diamond' && t.status === 'approved')
    .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
  const topups = myTxns
    .filter((t) => t.type === 'topup_purchase' && t.status !== 'rejected' && (!t.paymentMethod || t.paymentMethod === 'wallet'))
    .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
  const diamondWithdrawals = myTxns
    .filter((t) => t.type === 'withdraw' && t.walletModule === 'diamond' && t.status !== 'rejected')
    .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
  return Math.max(0, approvedDiamondDeposits - topups - diamondWithdrawals);
}

export function updateUserDiamondBalanceCache(userId: string): number {
  if (!userId) return 0;
  const diamondBalance = calculateDiamondWalletBalance(userId);
  if (!Array.isArray(dbMemory.users)) {
    dbMemory.users = [];
  }
  const user = dbMemory.users.find((u) => u.id === userId);
  if (user) {
    user.diamondBalance = diamondBalance;
  }
  return diamondBalance;
}

export function updateUserBalanceCache(userId: string): number {
  if (!userId) return 0;
  const balance = calculateUserBalance(userId);
  const diamondBalance = calculateDiamondWalletBalance(userId);
  if (!Array.isArray(dbMemory.users)) {
    dbMemory.users = [];
  }
  const user = dbMemory.users.find((u) => u.id === userId);
  if (user) {
    user.balance = balance;
    user.diamondBalance = diamondBalance;
  }
  return balance;
}

export function updateAllUserBalanceCaches(): void {
  if (!Array.isArray(dbMemory.users)) {
    dbMemory.users = [];
  }
  for (const user of dbMemory.users) {
    if (user && user.id) {
      user.balance = calculateUserBalance(user.id);
      user.diamondBalance = calculateDiamondWalletBalance(user.id);
    }
  }
}

export function sanitizeMatchDurationsInput(raw: any, prev?: any): typeof DEFAULT_MATCH_DURATION_SETTINGS {
  const base = {
    ...DEFAULT_MATCH_DURATION_SETTINGS,
    ...(prev && typeof prev === 'object' ? prev : {}),
  };
  if (!raw || typeof raw !== 'object') return base;

  const clampMinutes = (val: any, fallback: number): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(240, Math.max(1, Math.round(n)));
  };

  const sanitizeOverrideMap = (mapObj: any, prevMap: Record<string, number> = {}): Record<string, number> => {
    if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) {
      return { ...prevMap };
    }
    const cleanMap: Record<string, number> = {};
    for (const [key, val] of Object.entries(mapObj)) {
      const cleanKey = String(key || '').trim().slice(0, 40);
      if (!cleanKey) continue;
      if (val === '' || val === null || val === undefined) continue;
      const num = Number(val);
      if (Number.isFinite(num) && num >= 1) {
        cleanMap[cleanKey] = clampMinutes(num, 15);
      }
    }
    return cleanMap;
  };

  return {
    brDefaultMinutes: clampMinutes(raw.brDefaultMinutes, base.brDefaultMinutes),
    csDefaultMinutes: clampMinutes(raw.csDefaultMinutes, base.csDefaultMinutes),
    loneWolfDefaultMinutes: clampMinutes(raw.loneWolfDefaultMinutes, base.loneWolfDefaultMinutes),
    brMapOverrides: sanitizeOverrideMap(raw.brMapOverrides, base.brMapOverrides),
    csFormatOverrides: sanitizeOverrideMap(raw.csFormatOverrides, base.csFormatOverrides),
    loneWolfFormatOverrides: sanitizeOverrideMap(raw.loneWolfFormatOverrides, base.loneWolfFormatOverrides),
    evidenceDeadlineMinutes: clampMinutes(raw.evidenceDeadlineMinutes, base.evidenceDeadlineMinutes),
  };
}

let activeBroadcastPushFn: ((payload: any) => Promise<any>) | null = null;
let pushDispatchListenerForTest: ((payload: any) => void) | null = null;
export function setPushDispatchListenerForTest(listener: ((payload: any) => void) | null): void {
  pushDispatchListenerForTest = listener;
}
let peerForwardListenerForTest: ((path: string, method: string, body?: any) => void) | null = null;
export function setPeerForwardListenerForTest(
  listener: ((path: string, method: string, body?: any) => void) | null
): void {
  peerForwardListenerForTest = listener;
}
let isProcessingLifecycleTransitions = false;

export async function processMatchLifecycleTransitions(
  nowOverride?: number,
  options?: { includeLegacyZeroPlayerMatches?: boolean; skipSave?: boolean; alreadyLocked?: boolean }
): Promise<{
  transitionedToStarted: number;
  transitionedToResultSubmission: number;
  expiredDeadlines: number;
  didMutate: boolean;
  pendingPushPayloads: any[];
}> {
  const releaseLock = options?.alreadyLocked ? (() => {}) : await balanceMutex.lock();
  if (isProcessingLifecycleTransitions) {
    releaseLock();
    return {
      transitionedToStarted: 0,
      transitionedToResultSubmission: 0,
      expiredDeadlines: 0,
      didMutate: false,
      pendingPushPayloads: [],
    };
  }
  isProcessingLifecycleTransitions = true;

  let transitionedToStarted = 0;
  let transitionedToResultSubmission = 0;
  let expiredDeadlines = 0;
  let didMutate = false;
  const pendingPushPayloads: any[] = [];
  const matchSnapshots = new Map<any, {
    rulesSnapshot: any;
    actualStartedAt: any;
    lockedDurationMinutes: any;
    estimatedEndAt: any;
    durationSourceLabel: any;
    evidenceDeadlineMinutes: any;
    matchLifecycleStatus: any;
    status: any;
    resultSubmissionOpenedAt: any;
    evidenceDeadlineAt: any;
    resultSubmissionNotifiedAt: any;
    evidenceDeadlineLoggedAt: any;
  }>();

  const captureMatchSnapshotOnce = (m: any) => {
    if (matchSnapshots.has(m)) return;
    matchSnapshots.set(m, {
      rulesSnapshot: m.rulesSnapshot !== undefined ? JSON.parse(JSON.stringify(m.rulesSnapshot)) : undefined,
      actualStartedAt: m.actualStartedAt,
      lockedDurationMinutes: m.lockedDurationMinutes,
      estimatedEndAt: m.estimatedEndAt,
      durationSourceLabel: m.durationSourceLabel,
      evidenceDeadlineMinutes: m.evidenceDeadlineMinutes,
      matchLifecycleStatus: m.matchLifecycleStatus,
      status: m.status,
      resultSubmissionOpenedAt: m.resultSubmissionOpenedAt,
      evidenceDeadlineAt: m.evidenceDeadlineAt,
      resultSubmissionNotifiedAt: m.resultSubmissionNotifiedAt,
      evidenceDeadlineLoggedAt: m.evidenceDeadlineLoggedAt,
    });
  };

  let preAuditLogs: any[] | null = null;
  let preNotifications: any[] | null = null;

  try {
    const now = typeof nowOverride === 'number' && Number.isFinite(nowOverride) ? nowOverride : Date.now();
    if (!Array.isArray(dbMemory.matches)) {
      return { transitionedToStarted: 0, transitionedToResultSubmission: 0, expiredDeadlines: 0, didMutate: false, pendingPushPayloads: [] };
    }
    if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
    if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
    preAuditLogs = JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs));
    preNotifications = JSON.parse(JSON.stringify(dbMemory.notifications));

    for (const match of dbMemory.matches) {
      if (!match || !match.id) continue;
      if (match.status === 'cancelled' || match.matchLifecycleStatus === 'CANCELLED') continue;
      if (
        match.status === 'completed' ||
        match.isCompleted ||
        match.resultStatus === 'FINALIZED' ||
        match.matchLifecycleStatus === 'FINALIZED'
      ) {
        continue;
      }

      const parsedSchedule = parseScheduleTime(match.scheduleTime);
      const scheduleMs = parsedSchedule ? parsedSchedule.getTime() : null;
      const isFutureScheduled = scheduleMs !== null && now < scheduleMs;
      const isTimeReached = scheduleMs !== null && now >= scheduleMs;

      const isAlreadyStarted =
        match.status === 'started' ||
        Boolean(match.isStarted) ||
        match.matchLifecycleStatus === 'STARTED' ||
        match.matchLifecycleStatus === 'RESULT_SUBMISSION' ||
        Boolean(match.actualStartedAt) ||
        (match.status === 'ongoing' && !isFutureScheduled);

      const isRecentOrActive =
        match.status === 'ongoing' ||
        match.status === 'started' ||
        (Array.isArray(match.joinedPlayers) && match.joinedPlayers.length > 0) ||
        Boolean(match.actualStartedAt) ||
        Boolean(match.lockedDurationMinutes) ||
        match.durationOverrideMinutes !== undefined ||
        (scheduleMs !== null && now - scheduleMs < 24 * 60 * 60 * 1000) ||
        Boolean(options?.includeLegacyZeroPlayerMatches);

      const shouldStartNow = !isAlreadyStarted && isTimeReached && isRecentOrActive;

      // 1. Lock duration snapshot & actualStartedAt when match transitions to STARTED
      if ((shouldStartNow || isAlreadyStarted) && (!match.actualStartedAt || !match.lockedDurationMinutes || !match.estimatedEndAt)) {
        captureMatchSnapshotOnce(match);
        const resolved = resolveMatchDurationConfig(match, dbMemory.settings);
        const startedAt =
          typeof match.actualStartedAt === 'number' && match.actualStartedAt > 0
            ? match.actualStartedAt
            : now;

        if (!match.rulesSnapshot) {
          match.rulesSnapshot = createDefaultRulesSnapshot(match);
        }
        match.rulesSnapshot.frozen = true;
        match.rulesSnapshot.frozenAt = match.rulesSnapshot.frozenAt || startedAt;

        match.actualStartedAt = startedAt;
        match.lockedDurationMinutes = resolved.durationMinutes;
        match.estimatedEndAt = startedAt + resolved.durationMinutes * 60_000;
        match.durationSourceLabel = resolved.sourceLabel;
        match.evidenceDeadlineMinutes = resolved.evidenceDeadlineMinutes;
        if (!match.resultSubmissionOpenedAt) {
          match.matchLifecycleStatus = 'STARTED';
        }
        if (match.status === 'upcoming') {
          match.status = 'ongoing';
        }

        const alreadyLoggedStart = dbMemory.tournamentAuditLogs.some(
          (l: any) => l && l.matchId === match.id && l.action === 'MATCH_STARTED_TIMER_LOCKED'
        );
        if (!alreadyLoggedStart) {
          const auditId = `AUDIT-${now}-${Math.random().toString(36).slice(2, 6)}`;
          dbMemory.tournamentAuditLogs.unshift({
            id: auditId,
            matchId: match.id,
            action: 'MATCH_STARTED_TIMER_LOCKED',
            performedBy: 'MATCH_SCHEDULER',
            timestamp: now,
            details: {
              actualStartedAt: match.actualStartedAt,
              lockedDurationMinutes: match.lockedDurationMinutes,
              estimatedEndAt: match.estimatedEndAt,
              durationSourceLabel: match.durationSourceLabel,
              evidenceDeadlineMinutes: match.evidenceDeadlineMinutes,
            },
          });
        }

        transitionedToStarted++;
        didMutate = true;
      }

      // 2. Transition STARTED -> RESULT_SUBMISSION once locked duration elapses
      if (
        match.actualStartedAt &&
        match.estimatedEndAt &&
        now >= match.estimatedEndAt &&
        !match.resultSubmissionOpenedAt &&
        match.matchLifecycleStatus !== 'RESULT_SUBMISSION'
      ) {
        captureMatchSnapshotOnce(match);
        const resolvedFallback = resolveMatchDurationConfig(match, dbMemory.settings);
        const dlMin =
          typeof match.evidenceDeadlineMinutes === 'number' && match.evidenceDeadlineMinutes >= 1
            ? match.evidenceDeadlineMinutes
            : resolvedFallback.evidenceDeadlineMinutes;

        match.matchLifecycleStatus = 'RESULT_SUBMISSION';
        match.resultSubmissionOpenedAt = now;
        match.evidenceDeadlineMinutes = dlMin;
        match.evidenceDeadlineAt = now + dlMin * 60_000;
        if (match.status === 'upcoming') {
          match.status = 'ongoing';
        }

        const alreadyLoggedOpen = dbMemory.tournamentAuditLogs.some(
          (l: any) => l && l.matchId === match.id && l.action === 'RESULT_SUBMISSION_OPENED'
        );
        if (!alreadyLoggedOpen) {
          const auditId = `AUDIT-${now}-${Math.random().toString(36).slice(2, 6)}`;
          dbMemory.tournamentAuditLogs.unshift({
            id: auditId,
            matchId: match.id,
            action: 'RESULT_SUBMISSION_OPENED',
            performedBy: 'MATCH_SCHEDULER',
            timestamp: now,
            details: {
              actualStartedAt: match.actualStartedAt,
              estimatedEndAt: match.estimatedEndAt,
              resultSubmissionOpenedAt: match.resultSubmissionOpenedAt,
              evidenceDeadlineAt: match.evidenceDeadlineAt,
              evidenceDeadlineMinutes: dlMin,
            },
          });
        }

        // Send idempotent per-participant notification once when RESULT_SUBMISSION opens
        if (!match.resultSubmissionNotifiedAt && Array.isArray(match.joinedPlayers)) {
          match.resultSubmissionNotifiedAt = now;
          const notifiedUserIds = new Set<string>();
          for (const jp of match.joinedPlayers) {
            if (!jp) continue;
            let targetUserId = jp.userId && !String(jp.userId).endsWith('-duo') ? String(jp.userId) : '';
            if (!targetUserId && jp.username) {
              const matchedUser = (dbMemory.users || []).find(
                (u) => u && u.username && u.username.toLowerCase() === String(jp.username).toLowerCase()
              );
              if (matchedUser?.id) targetUserId = matchedUser.id;
            }
            if (!targetUserId || notifiedUserIds.has(targetUserId)) continue;
            notifiedUserIds.add(targetUserId);

            const notifId = `NOTIF-RESULTSUB-${match.id}-${targetUserId}`;
            if (!dbMemory.notifications.some((n: any) => n && n.id === notifId)) {
              const notifObj = {
                id: notifId,
                userId: targetUserId,
                matchId: match.id,
                title: `📤 রেজাল্ট প্রমাণ জমা দিন! (${match.title})`,
                message: `"${match.title}" ম্যাচের আনুমানিক সময় শেষ হয়েছে। অনুগ্রহ করে ${dlMin} মিনিটের মধ্যে My Matches থেকে স্ক্রিনশট/ভিডিও প্রমাণ জমা দিন।`,
                timestamp: 'just now',
                read: false,
                category: 'match',
                linkTab: 'my_matches',
              };
              dbMemory.notifications.unshift(notifObj);
              pendingPushPayloads.push({
                id: notifObj.id,
                title: notifObj.title,
                message: notifObj.message,
                linkTab: 'my_matches',
                userId: targetUserId,
              });
            }
          }
          if (dbMemory.notifications.length > 50) {
            dbMemory.notifications = dbMemory.notifications.slice(0, 50);
          }
        }

        transitionedToResultSubmission++;
        didMutate = true;
      }

      // 3. Log evidence deadline elapsed (NO auto-winner declaration, NO auto-prize payout)
      if (
        match.matchLifecycleStatus === 'RESULT_SUBMISSION' &&
        match.evidenceDeadlineAt &&
        now > match.evidenceDeadlineAt &&
        !match.evidenceDeadlineLoggedAt
      ) {
        captureMatchSnapshotOnce(match);
        match.evidenceDeadlineLoggedAt = now;
        const auditId = `AUDIT-${now}-${Math.random().toString(36).slice(2, 6)}`;
        dbMemory.tournamentAuditLogs.unshift({
          id: auditId,
          matchId: match.id,
          action: 'EVIDENCE_DEADLINE_ELAPSED',
          performedBy: 'MATCH_SCHEDULER',
          timestamp: now,
          details: {
            evidenceDeadlineAt: match.evidenceDeadlineAt,
            note: 'Submission window closed. Waiting for Admin manual review & approval.',
          },
        });
        expiredDeadlines++;
        didMutate = true;
      }
    }

    if (didMutate && !options?.skipSave) {
      try {
        await saveDBAsync();
      } catch (saveErr) {
        for (const [m, snap] of matchSnapshots.entries()) {
          Object.assign(m, snap);
        }
        if (preAuditLogs !== null) {
          dbMemory.tournamentAuditLogs = preAuditLogs;
        }
        if (preNotifications !== null) {
          dbMemory.notifications = preNotifications;
        }
        console.error('[LIFECYCLE_MUTATION_ROLLBACK] Rolled back match lifecycle transition due to persistence failure:', saveErr);
        throw saveErr;
      }
    }
  } finally {
    isProcessingLifecycleTransitions = false;
    releaseLock();
  }

  // Broadcast notifications strictly AFTER persistence succeeds and mutex is released.
  // When options.skipSave is true, caller holds persistence responsibility and must dispatch pendingPushPayloads after commit & unlock.
  if (!options?.skipSave && pendingPushPayloads.length > 0 && activeBroadcastPushFn && (!isTestEnv || process.env.ALLOW_TEST_PUSH_DISPATCH === 'true')) {
    for (const payload of pendingPushPayloads) {
      activeBroadcastPushFn(payload).catch(() => {});
    }
  }

  return {
    transitionedToStarted,
    transitionedToResultSubmission,
    expiredDeadlines,
    didMutate,
    pendingPushPayloads,
  };
}

/**
 * Evaluates and awards the one-time 5 BDT referral bonus when a referred user's
 * first successful Add Money (deposit) of at least 200 BDT is approved.
 * Fully idempotent, safe against duplicate rewards, self-referral, and server restarts.
 */
export function processReferralBonusIfEligible(depositTx: any): boolean {
  if (!depositTx || depositTx.type !== 'deposit' || depositTx.status !== 'approved') {
    return false;
  }
  const userId = depositTx.userId;
  if (!userId) return false;

  const user = (dbMemory.users || []).find((u) => u.id === userId);
  if (!user) return false;

  // Must have a valid referrer
  const referrerId = user.referrerId;
  const referredBy = user.referredBy;
  if (!referrerId && !referredBy) return false;

  const referrer = (dbMemory.users || []).find(
    (u) => (referrerId && u.id === referrerId) || (referredBy && u.username.toLowerCase() === referredBy.toLowerCase())
  );
  if (!referrer || !referrer.id) return false;

  // Rule 6: Prevent self-referral
  if (referrer.id === user.id || referrer.username.toLowerCase() === user.username.toLowerCase()) {
    return false;
  }

  // Rule 5: Prevent duplicate rewards
  if (user.referralRewardPaid === true || user.referralFirstDepositProcessed === true) {
    return false;
  }

  const bonusTxId = `ref_bonus_${user.id}`;
  if ((dbMemory.transactions || []).some((t) => t.id === bonusTxId || t.referredUserId === user.id)) {
    user.referralRewardPaid = true;
    user.referralFirstDepositProcessed = true;
    return false;
  }

  // Check if this is the user's FIRST approved deposit (exclude current transaction)
  const priorApprovedDeposits = (dbMemory.transactions || []).filter(
    (t) => t.userId === user.id && t.type === 'deposit' && t.status === 'approved' && t.id !== depositTx.id
  );
  if (priorApprovedDeposits.length > 0) {
    user.referralFirstDepositProcessed = true;
    return false;
  }

  // Mark first deposit as evaluated
  user.referralFirstDepositProcessed = true;

  const amount = Number(depositTx.amount) || 0;
  // Rule 2 & 3: Minimum 200 BDT for referral bonus. If 199 -> 0, if 200 -> 5, if 500 -> 5
  if (amount < 200) {
    user.referralRewardPaid = false;
    return false;
  }

  // Award 5 BDT bonus to referrer
  user.referralRewardPaid = true;
  const now = new Date();
  const dateStr =
    now.toLocaleDateString('en-GB') +
    ', ' +
    now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

  const bonusTx: any = {
    id: bonusTxId,
    type: 'deposit',
    amount: 5,
    userId: referrer.id,
    userName: referrer.username,
    status: 'approved',
    walletModule: 'tournament',
    date: dateStr,
    description: `রেফারেল বোনাস (৳৫) - ইউজার @${user.username}`,
    referredUserId: user.id,
    method: 'bKash',
  };

  if (!Array.isArray(dbMemory.transactions)) {
    dbMemory.transactions = [];
  }
  dbMemory.transactions.unshift(bonusTx);

  // Update referrer balance cache immediately
  updateUserBalanceCache(referrer.id);

  // Create notification for referrer
  const notifId = `NOTIF-REF-${user.id}`;
  const refNotif = {
    id: notifId,
    userId: referrer.id,
    title: '🎉 রেফারেল বোনাস ৳৫ যোগ হয়েছে!',
    message: `আপনার রেফারেল কোড ব্যবহারকারী @${user.username} প্রথমবার ৳${amount} সফলভাবে অ্যাড মানি করেছেন। আপনার ওয়ালেটে ৳৫ রেফারেল বোনাস যোগ করা হয়েছে।`,
    timestamp: 'just now',
    read: false,
    category: 'deposit',
    linkTab: 'wallet',
  };
  if (!Array.isArray(dbMemory.notifications)) {
    dbMemory.notifications = [];
  }
  dbMemory.notifications = dbMemory.notifications.filter((n: any) => n && n.id !== notifId);
  dbMemory.notifications.unshift(refNotif);
  if (dbMemory.notifications.length > 50) {
    dbMemory.notifications = dbMemory.notifications.slice(0, 50);
  }

  return true;
}

// Populate caches on startup
if (!isTestEnv) {
  updateAllUserBalanceCaches();
}

export const NODE_INSTANCE_ID = process.env.NODE_INSTANCE_ID || `node-${crypto.randomBytes(8).toString('hex')}`;

export interface ClusterLockState {
  holderId: string;
  acquiredAt: number;
  expiresAt: number;
}

export const activeClusterLocks: Record<string, ClusterLockState> = {};

/**
 * Verifies whether a distributed cluster lock is currently held, unexpired, and owned by this local node.
 */
export function isClusterLockValid(lockId: string): boolean {
  const now = Date.now();
  const lock = activeClusterLocks[lockId];
  if (!lock) return false;
  if (lock.holderId !== NODE_INSTANCE_ID) return false;
  if (lock.expiresAt <= now) return false;
  return true;
}

/**
 * Acquires a cluster-wide distributed lock across peer instances.
 */
export interface AcquireClusterLockResult {
  acquired: boolean;
  grantedPeers: string[];
}

/**
 * Acquires a cluster-wide distributed lock across peer instances using majority quorum consensus.
 */
export async function acquireClusterLock(
  lockId: string,
  ttlMs: number = 5000,
  targetPeers?: string[]
): Promise<AcquireClusterLockResult> {
  const now = Date.now();
  const expiresAt = now + ttlMs;

  const currentLocalLock = activeClusterLocks[lockId];
  if (currentLocalLock && currentLocalLock.expiresAt > now && currentLocalLock.holderId !== NODE_INSTANCE_ID) {
    return { acquired: false, grantedPeers: [] };
  }

  activeClusterLocks[lockId] = {
    holderId: NODE_INSTANCE_ID,
    acquiredAt: now,
    expiresAt,
  };

  const peersToTarget = targetPeers !== undefined ? targetPeers : PEER_TARGETS;

  const peerSyncToken = getPeerSyncToken();
  if (!peerSyncToken || !peersToTarget || peersToTarget.length === 0) {
    return { acquired: true, grantedPeers: [] };
  }

  const grantedPeers: string[] = [];

  for (const peerUrl of peersToTarget) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);

      const response = await fetch(`${peerUrl}/api/internal/cluster-lock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Peer-Token': peerSyncToken,
          'X-Node-Instance-ID': NODE_INSTANCE_ID,
        },
        body: JSON.stringify({
          lockId,
          holderId: NODE_INSTANCE_ID,
          ttlMs,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.acquired) {
          grantedPeers.push(peerUrl);
        }
      }
    } catch {
      // Unreachable or timed-out peer
    }
  }

  // Quorum Enforcement: Cluster size includes local node + peersToTarget
  const clusterSize = peersToTarget.length + 1;
  const requiredQuorum = Math.floor(clusterSize / 2) + 1;
  const totalGranted = grantedPeers.length + 1; // local node + granted peers

  if (totalGranted < requiredQuorum) {
    delete activeClusterLocks[lockId];
    await releaseClusterLockPeers(lockId, grantedPeers);
    return { acquired: false, grantedPeers: [] };
  }

  return { acquired: true, grantedPeers };
}

export async function releaseClusterLock(lockId: string, targetPeers?: string[]): Promise<void> {
  const currentLock = activeClusterLocks[lockId];
  if (currentLock && currentLock.holderId === NODE_INSTANCE_ID) {
    delete activeClusterLocks[lockId];
  }

  const peersToRelease = targetPeers || PEER_TARGETS;
  const peerSyncToken = getPeerSyncToken();
  if (!peerSyncToken || !peersToRelease || peersToRelease.length === 0) return;

  await releaseClusterLockPeers(lockId, peersToRelease);
}

async function releaseClusterLockPeers(lockId: string, peerUrls: string[]): Promise<void> {
  const peerSyncToken = getPeerSyncToken();
  for (const peerUrl of peerUrls) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1500);

      await fetch(`${peerUrl}/api/internal/cluster-unlock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Peer-Token': peerSyncToken,
          'X-Node-Instance-ID': NODE_INSTANCE_ID,
        },
        body: JSON.stringify({
          lockId,
          holderId: NODE_INSTANCE_ID,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
    } catch {
      // Expiration TTL handles unreachable peer locks
    }
  }
}

/**
 * Renews an existing cluster lock lease for the legitimate owner using quorum consensus.
 */
export async function renewClusterLock(
  lockId: string,
  extensionMs: number = 5000,
  targetPeers?: string[]
): Promise<boolean> {
  const now = Date.now();
  const existingLock = activeClusterLocks[lockId];

  // Ownership and validity verification: Only the legitimate unexpired lock owner can extend the lease
  if (!existingLock || existingLock.holderId !== NODE_INSTANCE_ID || existingLock.expiresAt <= now) {
    return false;
  }

  const peersToRenew = targetPeers !== undefined ? targetPeers : PEER_TARGETS;
  const peerSyncToken = getPeerSyncToken();
  if (!peerSyncToken || !peersToRenew || peersToRenew.length === 0) {
    existingLock.expiresAt = now + extensionMs;
    return true;
  }

  const renewedPeers: string[] = [];

  for (const peerUrl of peersToRenew) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1500);

      const response = await fetch(`${peerUrl}/api/internal/cluster-lock-renew`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Peer-Token': peerSyncToken,
          'X-Node-Instance-ID': NODE_INSTANCE_ID,
        },
        body: JSON.stringify({
          lockId,
          holderId: NODE_INSTANCE_ID,
          extensionMs,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.renewed) {
          renewedPeers.push(peerUrl);
        }
      }
    } catch {
      // Expiration TTL handles unreachable peer locks
    }
  }

  // Quorum verification for lease renewal
  const clusterSize = peersToRenew.length + 1;
  const requiredQuorum = Math.floor(clusterSize / 2) + 1;
  const totalRenewed = renewedPeers.length + 1; // local node + renewed peers

  if (totalRenewed >= requiredQuorum) {
    existingLock.expiresAt = now + extensionMs;
    return true;
  } else {
    // Quorum lost during lease renewal
    return false;
  }
}

export interface LockHeartbeatHandle {
  stop: () => void;
  hasLostLease: () => boolean;
  checkLeaseOrThrow: () => void;
}

const activeLockHeartbeats = new Set<LockHeartbeatHandle>();

export function getActiveLockHeartbeatCount(): number {
  return activeLockHeartbeats.size;
}

export function stopAllLockHeartbeats(): void {
  for (const handle of Array.from(activeLockHeartbeats)) {
    handle.stop();
  }
  activeLockHeartbeats.clear();
}

export function isServerShuttingDown(): boolean {
  return globalIsShuttingDown;
}

export function setServerShuttingDownForTest(shuttingDown: boolean): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SECURITY_VIOLATION: Cannot override shutdown state via test helper in production.');
  }
  globalIsShuttingDown = shuttingDown;
}

export async function triggerGracefulShutdown(
  signal: string = 'SIGTERM',
  options?: { exitProcess?: boolean }
): Promise<void> {
  if (activeServerShutdownHandler) {
    await activeServerShutdownHandler(signal, options);
    return;
  }
  globalIsShuttingDown = true;
  if (activeProductionRuntime !== null) {
    await activeProductionRuntime.shutdown();
  }
  if (activeIsolatedRuntime !== null) {
    await activeIsolatedRuntime.shutdown();
  }
  if (!persistenceQueue.isIdle()) {
    await persistenceQueue.drainAndClose();
  }
  stopAllLockHeartbeats();
}

/**
 * Starts a background heartbeat to periodically renew lock TTL while critical section executes.
 */
export function startLockHeartbeat(
  lockId: string,
  extensionMs: number = 5000,
  intervalMs: number = 2000,
  targetPeers?: string[]
): LockHeartbeatHandle {
  let isLost = false;
  let timer: NodeJS.Timeout | null = null;

  const handle: LockHeartbeatHandle = {
    stop: () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      activeLockHeartbeats.delete(handle);
    },
    hasLostLease: () => isLost || !isClusterLockValid(lockId),
    checkLeaseOrThrow: () => {
      if (isLost || !isClusterLockValid(lockId)) {
        throw new Error(`LOCK_LEASE_LOST: Distributed lock lease for "${lockId}" expired or was lost during execution.`);
      }
    },
  };

  timer = setInterval(async () => {
    if (!timer || globalIsShuttingDown) return;
    try {
      const success = await renewClusterLock(lockId, extensionMs, targetPeers);
      if (!success) {
        if (!isClusterLockValid(lockId)) {
          isLost = true;
        }
      }
    } catch {
      if (!isClusterLockValid(lockId)) {
        isLost = true;
      }
    }
  }, intervalMs);
  timer.unref();
  activeLockHeartbeats.add(handle);

  return handle;
}

/**
 * Safely executes a transaction mutation or match action for a user using both local SimpleMutex AND distributed ClusterLock!
 */
export async function withUserBalanceLock<T>(userId: string, action: () => Promise<T>): Promise<T> {
  const lockId = `balance-lock-${userId}`;
  const releaseLocal = await balanceMutex.lock();

  try {
    // Attempt cluster lock with backoff retry (up to 3 seconds for distributed contention resolution)
    let clusterLock = await acquireClusterLock(lockId, 6000); // 6s TTL
    const startWait = Date.now();
    while (!clusterLock.acquired && (Date.now() - startWait < 3000)) {
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.floor(Math.random() * 50)));
      clusterLock = await acquireClusterLock(lockId, 6000);
    }

    if (!clusterLock.acquired) {
      const err: any = new Error(`CLUSTER_LOCK_BUSY: User balance lock for "${userId}" could not be acquired across cluster quorum.`);
      err.status = 503;
      throw err;
    }

    const heartbeat = startLockHeartbeat(lockId, 6000, 2000, clusterLock.grantedPeers);

    try {
      heartbeat.checkLeaseOrThrow();
      const result = await action();
      heartbeat.checkLeaseOrThrow();
      return result;
    } finally {
      heartbeat.stop();
      await releaseClusterLock(lockId, clusterLock.grantedPeers);
    }
  } finally {
    releaseLocal();
  }
}

function getAuthMetadataFlushDebounceMs(): number {
  const parsed = Number(process.env.AUTH_METADATA_FLUSH_DEBOUNCE_MS);
  return Number.isFinite(parsed) && parsed >= 10 ? parsed : 1500;
}
const AUTH_METADATA_MAX_RETRY_ATTEMPTS = 8;
const AUTH_METADATA_MAX_RETRY_DELAY_MS = 30000;
let authMetadataDirtySeq = 0;
let authMetadataSavedSeq = 0;
let authMetadataRetryAttempt = 0;
let authMetadataFlushTimer: NodeJS.Timeout | null = null;
let authMetadataFlushInFlight: Promise<boolean> | null = null;

function computeAuthMetadataRetryDelayMs(attempt: number): number {
  const exp = Math.min(Math.max(0, attempt), 5);
  return Math.min(AUTH_METADATA_MAX_RETRY_DELAY_MS, getAuthMetadataFlushDebounceMs() * Math.pow(2, exp));
}

function clearAuthMetadataFlushTimer(): void {
  if (authMetadataFlushTimer) {
    clearTimeout(authMetadataFlushTimer);
    authMetadataFlushTimer = null;
  }
}

export function hasPendingAuthMetadataPersist(): boolean {
  return authMetadataDirtySeq > authMetadataSavedSeq;
}

export async function flushPendingAuthMetadata(): Promise<boolean> {
  clearAuthMetadataFlushTimer();
  if (authMetadataFlushInFlight) {
    return authMetadataFlushInFlight;
  }
  if (authMetadataDirtySeq <= authMetadataSavedSeq) {
    authMetadataRetryAttempt = 0;
    return true;
  }

  let shouldScheduleRetry = false;
  let runPromise!: Promise<boolean>;
  runPromise = (async () => {
    await Promise.resolve();
    try {
      while (authMetadataDirtySeq > authMetadataSavedSeq) {
        const activeRuntime = getActivePersistenceRuntime();
        if (activeRuntime && activeRuntime.getState() !== AdapterState.READY) {
          shouldScheduleRetry = !globalIsShuttingDown && activeRuntime.getState() !== AdapterState.SHUTDOWN;
          return false;
        }
        if (!activeRuntime && process.env.NODE_ENV === 'production') {
          shouldScheduleRetry = !globalIsShuttingDown;
          return false;
        }
        const release = await balanceMutex.lock();
        try {
          if (authMetadataDirtySeq <= authMetadataSavedSeq) {
            authMetadataRetryAttempt = 0;
            return true;
          }
          const rtInsideLock = getActivePersistenceRuntime();
          if (rtInsideLock && rtInsideLock.getState() !== AdapterState.READY) {
            shouldScheduleRetry = !globalIsShuttingDown && rtInsideLock.getState() !== AdapterState.SHUTDOWN;
            return false;
          }
          await saveDBAsync();
        } finally {
          release();
        }
      }
      authMetadataRetryAttempt = 0;
      return true;
    } catch (err) {
      console.warn('[AUTH_METADATA_FLUSH_WARN] Deferred userAuth persistence failed (scheduling bounded retry):', err);
      shouldScheduleRetry = !globalIsShuttingDown && authMetadataDirtySeq > authMetadataSavedSeq;
      return false;
    } finally {
      if (authMetadataFlushInFlight === runPromise) {
        authMetadataFlushInFlight = null;
      }
      if (
        shouldScheduleRetry &&
        !globalIsShuttingDown &&
        authMetadataDirtySeq > authMetadataSavedSeq &&
        authMetadataRetryAttempt < AUTH_METADATA_MAX_RETRY_ATTEMPTS
      ) {
        const delayMs = computeAuthMetadataRetryDelayMs(authMetadataRetryAttempt);
        authMetadataRetryAttempt += 1;
        scheduleAuthMetadataFlush(delayMs);
      }
    }
  })();

  authMetadataFlushInFlight = runPromise;
  return runPromise;
}

function scheduleAuthMetadataFlush(debounceMs: number = getAuthMetadataFlushDebounceMs()): void {
  if (globalIsShuttingDown || authMetadataDirtySeq <= authMetadataSavedSeq) {
    return;
  }
  if (authMetadataFlushTimer) {
    return;
  }
  authMetadataFlushTimer = setTimeout(() => {
    authMetadataFlushTimer = null;
    if (!globalIsShuttingDown && authMetadataDirtySeq > authMetadataSavedSeq) {
      flushPendingAuthMetadata().catch(() => {});
    }
  }, debounceMs);
  authMetadataFlushTimer.unref();
}

export async function saveDBAsync(): Promise<void> {
  const integrity = validateFinancialIntegrity(dbMemory);
  if (!integrity.valid) {
    throw new Error(`FINANCIAL_INTEGRITY_VIOLATION: ${integrity.error}`);
  }
  const seqAtSaveStart = authMetadataDirtySeq;
  if (activeProductionRuntime !== null) {
    if (activeIsolatedRuntime !== null || !persistenceQueue.isIdle()) {
      throw new Error('SINGLE_WRITER_VIOLATION: Multiple persistence writers detected during production runtime commit.');
    }
    await activeProductionRuntime.commit(dbMemory);
    authMetadataSavedSeq = Math.max(authMetadataSavedSeq, seqAtSaveStart);
    if (authMetadataDirtySeq <= authMetadataSavedSeq) {
      authMetadataRetryAttempt = 0;
      clearAuthMetadataFlushTimer();
    }
    return;
  }
  if (activeIsolatedRuntime !== null) {
    if (process.env.NODE_ENV !== 'test') {
      throw new Error('SECURITY_VIOLATION: Isolated PersistenceRuntime is forbidden in non-test environments.');
    }
    if (!persistenceQueue.isIdle()) {
      throw new Error('SINGLE_WRITER_VIOLATION: Cannot commit to isolated PersistenceRuntime while SafePersistenceQueue has in-flight writes.');
    }
    await activeIsolatedRuntime.commit(dbMemory);
    authMetadataSavedSeq = Math.max(authMetadataSavedSeq, seqAtSaveStart);
    if (authMetadataDirtySeq <= authMetadataSavedSeq) {
      authMetadataRetryAttempt = 0;
      clearAuthMetadataFlushTimer();
    }
    return;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('PERSISTENCE_RUNTIME_NOT_INITIALIZED: Production PersistenceRuntime is not initialized. Silent fallback to legacy queue is forbidden.');
  }
  await persistenceQueue.save();
  authMetadataSavedSeq = Math.max(authMetadataSavedSeq, seqAtSaveStart);
  if (authMetadataDirtySeq <= authMetadataSavedSeq) {
    authMetadataRetryAttempt = 0;
    clearAuthMetadataFlushTimer();
  }
}

export function saveDB(): void {
  saveDBAsync().catch(err => {
    console.error('CRITICAL: Database persistence failed!', err);
  });
}

/**
 * Reconciles and verifies a user's cached balance against the authoritative transaction ledger.
 * Ledger always wins. If cache diverges, it is overwritten with the ledger value.
 */
export function reconcileUserBalance(userId: string): { authoritativeBalance: number; wasDiverged: boolean } {
  const authoritative = calculateUserBalance(userId);
  const user = (dbMemory.users || []).find((u) => u.id === userId);
  let wasDiverged = false;
  if (user) {
    if (user.balance !== authoritative) {
      wasDiverged = true;
      user.balance = authoritative;
    }
  }
  return { authoritativeBalance: authoritative, wasDiverged };
}

/**
 * Safely executes a state-mutating financial operation with atomic rollback on persistence failure.
 * Follows the strict rule:
 * VALIDATE -> LOCK -> CAPTURE PRE-MUTATION STATE -> APPLY MUTATION -> DURABLY PERSIST -> COMMIT
 * If durable persistence fails:
 * -> RESTORE EXACT PRE-MUTATION STATE (both data and balance caches)
 * -> RETHROW error to fail the HTTP request cleanly without corrupting memory
 */
export async function executeFinancialMutation<T>(
  userId: string,
  mutate: () => Promise<T> | T,
  extraClusterLockId?: string,
  extraLocalMutex?: SimpleMutex
): Promise<T> {
  return withUserBalanceLock(userId, async () => {
    // Canonical lock order: balanceMutex -> balance-lock-<userId> -> extraLocalMutex (e.g. redemptionLock) -> extraClusterLockId
    const releaseExtraLocalMutex = extraLocalMutex ? await extraLocalMutex.lock() : null;
    try {
      let extraClusterLock: AcquireClusterLockResult | null = null;
      let extraHeartbeat: LockHeartbeatHandle | null = null;

      if (extraClusterLockId) {
        extraClusterLock = await acquireClusterLock(extraClusterLockId, 6000);
        const startWait = Date.now();
        while (!extraClusterLock.acquired && (Date.now() - startWait < 3000)) {
          await new Promise((resolve) => setTimeout(resolve, 50 + Math.floor(Math.random() * 50)));
          extraClusterLock = await acquireClusterLock(extraClusterLockId, 6000);
        }
        if (!extraClusterLock.acquired) {
          const err: any = new Error(`CLUSTER_LOCK_BUSY: Resource lock "${extraClusterLockId}" could not be acquired across cluster quorum.`);
          err.status = 503;
          throw err;
        }
        extraHeartbeat = startLockHeartbeat(extraClusterLockId, 6000, 2000, extraClusterLock.grantedPeers);
      }

      // 1. Capture snapshot of pre-mutation financial state (deep copy to prevent in-place mutation corruption)
      const preTransactions = Array.isArray(dbMemory.transactions) ? JSON.parse(JSON.stringify(dbMemory.transactions)) : [];
      const preMatches = Array.isArray(dbMemory.matches) ? JSON.parse(JSON.stringify(dbMemory.matches)) : [];
      const preUsers = Array.isArray(dbMemory.users) ? JSON.parse(JSON.stringify(dbMemory.users)) : [];
      const preVouchers = Array.isArray(dbMemory.vouchers) ? JSON.parse(JSON.stringify(dbMemory.vouchers)) : [];
      const preNotifications = Array.isArray(dbMemory.notifications) ? JSON.parse(JSON.stringify(dbMemory.notifications)) : [];
      const preMfsSmsRecords = Array.isArray((dbMemory as any).mfsSmsRecords) ? JSON.parse(JSON.stringify((dbMemory as any).mfsSmsRecords)) : [];

      try {
        if (extraHeartbeat) {
          extraHeartbeat.checkLeaseOrThrow();
        }

        // 2. Apply mutation to RAM
        const result = await mutate();

        // 3. Update balance cache
        if (userId && userId !== 'admin-system') {
          updateUserBalanceCache(userId);
        } else {
          updateAllUserBalanceCaches();
        }

        // 3.5 Verify distributed lock lease is still valid immediately before committing to disk
        const lockId = `balance-lock-${userId}`;
        if (!isClusterLockValid(lockId)) {
          const leaseErr: any = new Error(`LOCK_LEASE_LOST: Distributed lock lease for "${lockId}" expired or was lost before persistence commit.`);
          leaseErr.status = 503;
          throw leaseErr;
        }
        if (extraClusterLockId && !isClusterLockValid(extraClusterLockId)) {
          const leaseErr: any = new Error(`LOCK_LEASE_LOST: Distributed lock lease for "${extraClusterLockId}" expired or was lost before persistence commit.`);
          leaseErr.status = 503;
          throw leaseErr;
        }

        // 4. Durably persist to disk (atomic write)
        await saveDBAsync();

        // 5. Only now is the mutation considered committed
        return result;
      } catch (err) {
        // 6. Rollback RAM state completely on failure (restore exact pre-mutation state)
        dbMemory.transactions = preTransactions;
        dbMemory.matches = preMatches;
        dbMemory.users = preUsers;
        dbMemory.vouchers = preVouchers;
        dbMemory.notifications = preNotifications;
        (dbMemory as any).mfsSmsRecords = preMfsSmsRecords;
        if (userId && userId !== 'admin-system') {
          updateUserBalanceCache(userId);
        } else {
          updateAllUserBalanceCaches();
        }
        console.error(`[FINANCIAL_MUTATION_ROLLBACK] Rolled back in-memory mutation for user ${userId} due to persistence/execution failure:`, err);
        throw err;
      } finally {
        if (extraHeartbeat) {
          extraHeartbeat.stop();
        }
        if (extraClusterLockId && extraClusterLock) {
          await releaseClusterLock(extraClusterLockId, extraClusterLock.grantedPeers);
        }
      }
    } finally {
      if (releaseExtraLocalMutex) {
        releaseExtraLocalMutex();
      }
    }
  });
}

/**
 * Safely executes a non-financial state mutation with verified in-memory rollback
 * if durable persistence (`saveDBAsync`) or execution fails.
 * Preserves financial mutation guarantees while protecting non-financial slices
 * (`settings`, `banners`, `notifications`, `users` profile/ban state, etc.) from
 * RAM-vs-disk divergence.
 */
export async function executeNonFinancialMutation<T>(
  slices: Array<keyof DBData | string>,
  mutate: () => Promise<T> | T,
  onRollback?: () => Promise<void> | void,
  options?: { mutex?: SimpleMutex; skipSave?: boolean }
): Promise<T> {
  const targetMutex = options?.mutex || nonFinancialMutationLock;
  const release = await targetMutex.lock();
  try {
    const snapshots = new Map<string, { existed: boolean; value: any }>();
    for (const rawKey of slices) {
      const key = String(rawKey);
      const existed = Object.prototype.hasOwnProperty.call(dbMemory, key);
      const rawVal = (dbMemory as any)[key];
      snapshots.set(key, {
        existed,
        value: existed && rawVal !== undefined && rawVal !== null ? JSON.parse(JSON.stringify(rawVal)) : rawVal,
      });
    }

    try {
      const result = await mutate();
      if (!options?.skipSave) {
        await saveDBAsync();
      }
      return result;
    } catch (err) {
      for (const [key, snap] of snapshots.entries()) {
        if (snap.existed) {
          (dbMemory as any)[key] = snap.value;
        } else {
          delete (dbMemory as any)[key];
        }
      }
      if (onRollback) {
        try {
          await onRollback();
        } catch (rbErr) {
          console.error('[NON_FINANCIAL_ROLLBACK_HOOK_ERROR]', rbErr);
        }
      }
      if (!err || typeof (err as any).status !== 'number' || (err as any).status >= 500) {
        console.error('[NON_FINANCIAL_MUTATION_ROLLBACK] Rolled back non-financial in-memory state due to persistence/execution failure:', err);
      }
      throw err;
    }
  } finally {
    release();
  }
}

// In-memory security & anti-hack structures
interface SecurityLog {
  id: string;
  timestamp: string;
  type: 'AUTH_SUCCESS' | 'AUTH_FAILED' | 'BLOCKED_ATTEMPT' | 'RATE_LIMIT' | 'SYSTEM_SECURED';
  details: string;
  ip: string;
}

const securityLogs: SecurityLog[] = [
  {
    id: 'sec-init',
    timestamp: new Date().toLocaleTimeString('bn-BD'),
    type: 'SYSTEM_SECURED',
    details: '🛡️ 256-Bit SSL/TLS Firewall & Anti-Brute Force Engine Active',
    ip: '127.0.0.1',
  },
];

let failedAttemptsCount = 0;
let lockoutUntilTime = 0;
let blockedAttacksCount = 0;

// Admin Session Management
// Active Admin Sessions Store (Role-aware: Owner vs Moderator)
export const ADMIN_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 1 year (matches USER_SESSION_TTL_MS so unlocked Admin Panel does not silently expire)

export function getActiveAdminSession(token?: string | null): AdminSession | null {
  if (!token) return null;
  if (!dbMemory.adminSessions) dbMemory.adminSessions = [];
  const session = dbMemory.adminSessions.find(s => s.token === token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    return null;
  }
  session.expiresAt = Date.now() + ADMIN_SESSION_TTL_MS;
  return session;
}

// Backward-compatible Set interface for active admin tokens
export const activeAdminTokens = {
  has: (token: string): boolean => getActiveAdminSession(token) !== null,
  add: (token: string): void => {
    if (!dbMemory.adminSessions) dbMemory.adminSessions = [];
    dbMemory.adminSessions.push({
      token,
      role: 'owner',
      createdAt: Date.now(),
      expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
    });
  },
  delete: (token: string): boolean => {
    if (!dbMemory.adminSessions) return false;
    const initialLen = dbMemory.adminSessions.length;
    dbMemory.adminSessions = dbMemory.adminSessions.filter(s => s.token !== token);
    if (dbMemory.adminSessions.length !== initialLen) {
      return true;
    }
    return false;
  },
  clear: (): void => {
    dbMemory.adminSessions = [];
  },
};

// Timing-safe Constant-Time PIN Comparison
export function verifyPinSafe(input?: string | null, target?: string | null): boolean {
  if (!input || !target) return false;
  const inputTrim = String(input).trim();
  const targetTrim = String(target).trim();
  if (inputTrim.length === 0 || targetTrim.length === 0) return false;
  const inputBuf = Buffer.from(inputTrim, 'utf8');
  const targetBuf = Buffer.from(targetTrim, 'utf8');
  if (inputBuf.length !== targetBuf.length) return false;
  try {
    return crypto.timingSafeEqual(inputBuf, targetBuf);
  } catch {
    return false;
  }
}

// Simple Rate-limiting map: tracks requests per IP
const requestRateMap = new Map<string, { count: number; resetTime: number }>();

function resolveAppPort(overridePort?: number): number {
  if (overridePort !== undefined) return overridePort;

  // 1. Check CLI arguments (e.g. --port 3000, -p 3000, or --port=3000)
  const args = process.argv || [];
  const portArgIdx = args.findIndex((arg) => arg === '--port' || arg === '-p');
  if (portArgIdx !== -1 && args[portArgIdx + 1]) {
    const parsed = Number(args[portArgIdx + 1]);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  for (const arg of args) {
    if (arg.startsWith('--port=')) {
      const parsed = Number(arg.split('=')[1]);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
  }

  // 2. Cloud Run deployment (K_SERVICE is set by Cloud Run runtime)
  // In Cloud Run, the container must bind to process.env.PORT (typically 8080)
  if (process.env.K_SERVICE || process.env.K_REVISION) {
    const port = Number(process.env.PORT || 8080);
    if (!isNaN(port) && port > 0) return port;
  }

  // 3. Avoid collision with internal Nginx reverse proxy in dev environment (NGINX_PORT=8080 -> app on 3000)
  if (process.env.NGINX_PORT) {
    return 3000;
  }

  // 4. Check DEFAULT_APP_PORT from container environment (e.g. 3000 in dev)
  if (process.env.DEFAULT_APP_PORT) {
    const parsed = Number(process.env.DEFAULT_APP_PORT);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }

  // 5. General PORT environment variable
  if (process.env.PORT) {
    const parsed = Number(process.env.PORT);
    if (!isNaN(parsed) && parsed > 0) {
      return parsed;
    }
  }

  // 6. Default to standard port 3000
  return 3000;
}

function resolveAppHost(): string {
  const args = process.argv || [];
  const hostArgIdx = args.findIndex((arg) => arg === '--host' || arg === '-h');
  if (hostArgIdx !== -1 && args[hostArgIdx + 1]) {
    return args[hostArgIdx + 1];
  }
  for (const arg of args) {
    if (arg.startsWith('--host=')) {
      return arg.split('=')[1];
    }
  }
  return process.env.HOST || '0.0.0.0';
}

export async function startServer(overridePort?: number) {
  const app = express();
  const server = http.createServer(app);
  app.use(
    compression({
      filter: (req, res) => {
        if (req.path.startsWith('/api/events') || String(req.headers.accept || '').includes('text/event-stream')) {
          return false;
        }
        return compression.filter(req, res);
      },
    })
  );
  const PORT = resolveAppPort(overridePort);
  const HOST = resolveAppHost();

  // Sensitive Server & Credential File Access Guard (Runs BEFORE all static/Vite middlewares)
  const isSensitiveServerPath = (rawInput: string): boolean => {
    const cleanRaw = String(rawInput || '').split('?')[0].split('#')[0];
    const candidates = new Set<string>([cleanRaw]);

    // Iteratively decode percent-encoding to catch single/double/triple encoded bypasses
    let current = cleanRaw;
    for (let i = 0; i < 3; i++) {
      let next = current;
      try {
        next = decodeURIComponent(current);
      } catch {
        next = current.replace(/%([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      }
      candidates.add(next);
      if (next === current) break;
      current = next;
    }

    const cwdNorm = process.cwd().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

    for (const candidate of candidates) {
      let p = candidate.replace(/\\/g, '/').replace(/\/+/g, '/');
      if (!p.startsWith('/')) p = `/${p}`;
      p = path.posix.normalize(p).toLowerCase();

      // Strip Vite /@fs prefix and optional workspace root prefix
      if (p === '/@fs' || p.startsWith('/@fs/')) {
        let fsTarget = p.slice(4);
        if (!fsTarget.startsWith('/')) fsTarget = `/${fsTarget}`;
        fsTarget = path.posix.normalize(fsTarget);
        if (cwdNorm && (fsTarget === cwdNorm || fsTarget.startsWith(`${cwdNorm}/`))) {
          p = fsTarget.slice(cwdNorm.length) || '/';
        } else {
          // Block arbitrary filesystem reads via /@fs outside workspace cwd
          return true;
        }
      }

      const trimmed = p.replace(/\/+$/, '') || '/';
      const segments = trimmed.split('/').filter(Boolean);
      const base = segments[segments.length - 1] || '';

      if (segments.length === 0) continue;

      if (
        segments[0] === 'data' ||
        segments[0] === 'scripts' ||
        segments[0] === '.git' ||
        base === 'firebase-service-account.json' ||
        base === 'serviceaccountkey.json' ||
        base.startsWith('.env') ||
        trimmed === '/server.ts' ||
        trimmed === '/server.js' ||
        trimmed === '/server.js.map' ||
        trimmed === '/dist/server.js' ||
        trimmed === '/dist/server.js.map'
      ) {
        return true;
      }
    }
    return false;
  };

  app.use((req, res, next) => {
    if (isSensitiveServerPath(req.originalUrl) || isSensitiveServerPath(req.path)) {
      return res.status(404).type('text/plain').send('Not Found');
    }
    next();
  });

  // Consolidated PWA & TWA Static Assets Handler (Highest Priority)
  // Ensures PWABuilder and Android OS can always access critical configuration
  app.get(['/manifest.json', '/admin.webmanifest', '/.well-known/assetlinks.json', '/assetlinks.json', '/sw.js', '/admin-sw.js', '/admin-offline.html', '/pwabuilder-sw.js', '/pwa-512x512.png', '/pwa-192x192.png', '/admin-icon-512.png', '/admin-icon-192.png', '/app_icon.png', '/badge.png', '/apple-touch-icon.png', '/favicon.png', '/icons/512x512-monochrome.png', '/team_logo.png'], (req, res, next) => {
    let filename = req.path;
    if (filename.includes('assetlinks.json')) filename = 'assetlinks.json';
    else if (filename.startsWith('/')) filename = filename.slice(1);
    
    let filePath = path.join(process.cwd(), 'public', filename);
    if (!fs.existsSync(filePath)) {
      filePath = path.join(process.cwd(), 'dist', filename);
    }
    
    if (fs.existsSync(filePath)) {
      if (req.path.endsWith('manifest.json') || req.path.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (req.path.includes('assetlinks.json')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else if (req.path.endsWith('.js')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Service-Worker-Allowed', '/');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (req.path.endsWith('.html')) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (req.path.endsWith('.png')) {
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.sendFile(filePath);
    }
    next();
  });

  // Anti-Hacking HTTP Security Headers & Full Universal CORS
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.removeHeader('X-Frame-Options');
    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }
    next();
  });

  // Reverse proxy for Firebase Auth helper endpoints (eliminates cross-domain storage partitioning)
  app.use('/__/auth', (req, res) => {
    const targetHost = 'steam-builder-wf6jr.firebaseapp.com';
    const targetPath = req.originalUrl;
    const proxyHeaders: Record<string, string | string[] | undefined> = {
      ...req.headers,
      host: targetHost,
    };
    delete proxyHeaders['accept-encoding'];

    const proxyReq = https.request(
      {
        hostname: targetHost,
        port: 443,
        path: targetPath,
        method: req.method,
        headers: proxyHeaders,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      console.error('[Firebase Auth Proxy Error]:', err?.message || err);
      if (!res.headersSent) {
        res.status(502).send('Firebase Auth Proxy Error');
      }
    });

    req.pipe(proxyReq);
  });

  app.use(express.json({ limit: '75mb' }));
  app.use(express.urlencoded({ extended: true, limit: '75mb' }));

  // Shutdown Mutation Guard (CB-3): Reject new HTTP state mutations while graceful shutdown is in progress
  let isShuttingDown = false;
  globalIsShuttingDown = false;
  app.use((req, res, next) => {
    if ((isShuttingDown || globalIsShuttingDown) && ['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method.toUpperCase())) {
      return res.status(503).json({
        success: false,
        error: 'SERVER_SHUTTING_DOWN: Server is shutting down and no longer accepting new mutations.',
      });
    }
    next();
  });

  // Admin Authentication Middleware (Strict - supports Session tokens or dedicated Peer Sync tokens)
  const adminAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    // 1. Check for Peer-to-Peer Authentication (restricted to authorized sync routes)
    if (isSyncOrigin(req)) {
      if (isAuthorizedSyncRoute(req)) {
        (req as any).isPeer = true;
        (req as any).adminRole = 'owner';
        return next();
      } else {
        // Peer token used on non-sync route - security violation
        console.warn(`[SECURITY] Peer token rejected for unauthorized route: ${req.method} ${req.path}`);
        return res.status(403).json({ error: 'Forbidden: Peer token not authorized for this route' });
      }
    }

    // 2. Standard Admin Session Authentication
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Admin access required' });
    }

    const token = authHeader.split(' ')[1];
    const session = getActiveAdminSession(token);
    if (session) {
      (req as any).admin = session;
      (req as any).adminRole = session.role;
      return next();
    }

    if (token && Array.isArray(dbMemory.adminSessions) && dbMemory.adminSessions.some(s => s.token === token && Date.now() > s.expiresAt)) {
      void executeNonFinancialMutation(
        ['adminSessions'],
        () => {
          if (!Array.isArray(dbMemory.adminSessions)) return;
          const isStillExpired = dbMemory.adminSessions.some(s => s.token === token && Date.now() > s.expiresAt);
          if (!isStillExpired) {
            throw { status: 200 };
          }
          dbMemory.adminSessions = dbMemory.adminSessions.filter(s => s.token !== token);
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      ).catch((err: any) => {
        if (!err || err.status !== 200) {
          console.error('[AUTH] Failed to persist expired admin session removal:', err);
        }
      });
    }

    res.status(401).json({ error: 'Unauthorized: Invalid admin session' });
  };

  // Owner-Only Authentication Middleware (Strictly forbids Moderator from financial/settings/vouchers/push routes)
  const ownerAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    adminAuth(req, res, () => {
      if ((req as any).isPeer) {
        return next();
      }
      const role = (req as any).adminRole || (req as any).admin?.role;
      if (role === 'owner') {
        return next();
      }
      return res.status(403).json({ error: 'Forbidden: Owner role required for this action' });
    });
  };

  // User Password Security & Session Store (Phase 1)
  const hashPasswordAsync = (password: string): Promise<string> => {
    return new Promise((resolve, reject) => {
      const salt = crypto.randomBytes(16).toString('hex');
      crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
        if (err) return reject(err);
        resolve(`${salt}:${derivedKey.toString('hex')}`);
      });
    });
  };

  const verifyPasswordAsync = (password: string, storedHash: string): Promise<boolean> => {
    return new Promise((resolve) => {
      if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) {
        return resolve(false);
      }
      const [salt, key] = storedHash.split(':');
      if (!salt || !key) return resolve(false);
      crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
        if (err) return resolve(false);
        try {
          const keyBuffer = Buffer.from(key, 'hex');
          if (keyBuffer.length !== derivedKey.length) return resolve(false);
          const match = crypto.timingSafeEqual(derivedKey, keyBuffer);
          resolve(match);
        } catch {
          resolve(false);
        }
      });
    });
  };

  interface UserSession {
    userId: string;
    username: string;
    createdAt: number;
    expiresAt: number;
  }

  const activeUserSessions = new Map<string, UserSession>();
  const USER_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 365 days (1 year) for permanent login

  // Restore sessions from DB on startup
  if (Array.isArray(dbMemory.sessions)) {
    const now = Date.now();
    dbMemory.sessions.forEach(s => {
      if (s.expiresAt > now) {
        activeUserSessions.set(s.token, {
          userId: s.userId,
          username: s.username,
          createdAt: s.createdAt,
          expiresAt: s.expiresAt
        });
      }
    });
    // Clean up expired sessions from DB memory
    dbMemory.sessions = dbMemory.sessions.filter(s => s.expiresAt > now);
  } else {
    dbMemory.sessions = [];
  }

  async function registerSession(token: string, session: UserSession, alreadyLocked = false): Promise<void> {
    const applyRegister = () => {
      activeUserSessions.set(token, session);
      if (!Array.isArray(dbMemory.sessions)) dbMemory.sessions = [];
      dbMemory.sessions = dbMemory.sessions.filter(s => s.token !== token);
      dbMemory.sessions.push({ token, ...session });
    };
    if (alreadyLocked) {
      applyRegister();
      return;
    }
    const prevActive = activeUserSessions.get(token);
    await executeNonFinancialMutation(
      ['sessions'],
      () => {
        applyRegister();
      },
      () => {
        if (prevActive) activeUserSessions.set(token, prevActive);
        else activeUserSessions.delete(token);
      },
      { mutex: balanceMutex }
    );
  }

  async function removeSession(token: string, alreadyLocked = false): Promise<void> {
    const applyRemove = () => {
      activeUserSessions.delete(token);
      if (Array.isArray(dbMemory.sessions)) {
        dbMemory.sessions = dbMemory.sessions.filter(s => s.token !== token);
      }
    };
    if (alreadyLocked) {
      applyRemove();
      return;
    }
    const prevActive = activeUserSessions.get(token);
    await executeNonFinancialMutation(
      ['sessions'],
      () => {
        if (!Array.isArray(dbMemory.sessions)) {
          activeUserSessions.delete(token);
          throw { status: 200 };
        }
        applyRemove();
      },
      () => {
        if (prevActive) activeUserSessions.set(token, prevActive);
      },
      { mutex: balanceMutex }
    ).catch((err: any) => {
      if (err && err.status === 200) return;
      throw err;
    });
  }

  // Session Cookie & Device ID Helpers
  function extractSessionToken(req: express.Request): string | undefined {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const t = authHeader.split(' ')[1];
      if (t && t.startsWith('usr_')) return t;
    }
    const cookieHeader = req.headers.cookie;
    if (cookieHeader) {
      const match = cookieHeader.match(/(?:^|;\s*)bde_session=([^;]+)/);
      if (match) {
        const decoded = decodeURIComponent(match[1]);
        if (decoded && decoded.startsWith('usr_')) return decoded;
      }
    }
    return undefined;
  }

  function setSessionCookie(req: express.Request, res: express.Response, token: string) {
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
    const cookieParts = [
      `bde_session=${encodeURIComponent(token)}`,
      'Path=/',
      `Max-Age=${Math.floor(USER_SESSION_TTL_MS / 1000)}`,
      'HttpOnly',
      'SameSite=Lax',
    ];
    if (isSecure) {
      cookieParts.push('Secure');
    }
    res.setHeader('Set-Cookie', cookieParts.join('; '));
  }

  function clearSessionCookie(res: express.Response) {
    res.setHeader('Set-Cookie', 'bde_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
  }

  function getClientDeviceId(req: express.Request): string | undefined {
    const headerId = req.headers['x-device-id'] || req.headers['x-client-install-id'];
    if (typeof headerId === 'string' && headerId.trim()) {
      return headerId.trim().slice(0, 64);
    }
    const cookieHeader = req.headers.cookie;
    if (cookieHeader) {
      const match = cookieHeader.match(/(?:^|;\s*)bde_device_id=([^;]+)/);
      if (match) return decodeURIComponent(match[1]).slice(0, 64);
    }
    return undefined;
  }

  // Throttle session expiry writes (1h) so normal requests avoid lock contention & unnecessary DB writes
  const SESSION_REFRESH_INTERVAL_MS = 60 * 60 * 1000;

  // User Authentication Middleware (Strictly isolated from adminAuth, with ban enforcement)
  const userAuth = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const token = extractSessionToken(req);
    if (!token) {
      return res.status(401).json({ success: false, error: 'Unauthorized: User authentication required' });
    }

    let session = activeUserSessions.get(token);

    // On-demand recovery from persistent database if server restarted or memory cycled
    if (!session && Array.isArray(dbMemory.sessions)) {
      const found = dbMemory.sessions.find(s => s.token === token && s.expiresAt > Date.now());
      if (found) {
        session = {
          userId: found.userId,
          username: found.username,
          createdAt: found.createdAt,
          expiresAt: found.expiresAt,
        };
        activeUserSessions.set(token, session);
      }
    }

    if (!session) {
      clearSessionCookie(res);
      return res.status(401).json({ success: false, error: 'Unauthorized: Session expired or invalid' });
    }

    const now = Date.now();
    if (now > session.expiresAt) {
      await removeSession(token);
      clearSessionCookie(res);
      return res.status(401).json({ success: false, error: 'Unauthorized: Session expired' });
    }

    // Verify user exists and is NOT banned
    const targetUser = (dbMemory.users || []).find(u => u.id === session!.userId);
    if (!targetUser) {
      await removeSession(token);
      clearSessionCookie(res);
      return res.status(401).json({ success: false, error: 'Unauthorized: ইউজার পাওয়া যায়নি।' });
    }

    if (targetUser.status === false || (targetUser as any).isBanned === true) {
      // Immediate session revocation on account ban
      await removeSession(token);
      clearSessionCookie(res);
      return res.status(403).json({
        success: false,
        isBanned: true,
        reason: (targetUser as any).banReason || 'নিরাপত্তা নীতিমালা লঙ্ঘনের জন্য অ্যাকাউন্টটি ব্যান করা হয়েছে।',
        bannedAt: (targetUser as any).bannedAt,
        error: `আপনার অ্যাকাউন্টটি ব্যান করা হয়েছে। কারণ: ${(targetUser as any).banReason || 'নিরাপত্তা নীতিমালা লঙ্ঘন'}`
      });
    }

    // Verify client device is NOT banned before touching user state
    const deviceId = getClientDeviceId(req);
    if (
      deviceId &&
      Array.isArray((dbMemory as any).bannedDevices) &&
      (dbMemory as any).bannedDevices.some((d: any) => (typeof d === 'string' ? d : d.id) === deviceId)
    ) {
      await removeSession(token);
      clearSessionCookie(res);
      return res.status(403).json({
        success: false,
        isDeviceBanned: true,
        error: 'এই ডিভাইসটি ব্যান করা হয়েছে।'
      });
    }

    const needsDeviceUpdate = Boolean(deviceId && (targetUser as any).lastDeviceId !== deviceId);
    const remainingTtl = session.expiresAt - now;
    const needsExpiryRefresh = USER_SESSION_TTL_MS - remainingTtl >= SESSION_REFRESH_INTERVAL_MS;

    // Coordinate shared users/sessions mutations with balanceMutex, and ALWAYS release BEFORE next() or removeSession()
    if (needsDeviceUpdate || needsExpiryRefresh) {
      let authFailure: { status: number; body: any } | null = null;
      let didMutateAuthMetadata = false;
      const releaseAuthLock = await balanceMutex.lock();
      try {
        const lockedSession = activeUserSessions.get(token);
        const lockedUser = (dbMemory.users || []).find((u) => u.id === session!.userId);

        if (!lockedSession || Date.now() > lockedSession.expiresAt || !lockedUser) {
          authFailure = {
            status: 401,
            body: { success: false, error: 'Unauthorized: Session expired or invalid' },
          };
        } else if (lockedUser.status === false || (lockedUser as any).isBanned === true) {
          authFailure = {
            status: 403,
            body: {
              success: false,
              isBanned: true,
              reason: (lockedUser as any).banReason || 'নিরাপত্তা নীতিমালা লঙ্ঘনের জন্য অ্যাকাউন্টটি ব্যান করা হয়েছে।',
              bannedAt: (lockedUser as any).bannedAt,
              error: `আপনার অ্যাকাউন্টটি ব্যান করা হয়েছে। কারণ: ${(lockedUser as any).banReason || 'নিরাপত্তা নীতিমালা লঙ্ঘন'}`,
            },
          };
        } else if (
          deviceId &&
          Array.isArray((dbMemory as any).bannedDevices) &&
          (dbMemory as any).bannedDevices.some((d: any) => (typeof d === 'string' ? d : d.id) === deviceId)
        ) {
          authFailure = {
            status: 403,
            body: {
              success: false,
              isDeviceBanned: true,
              error: 'এই ডিভাইসটি ব্যান করা হয়েছে।',
            },
          };
        } else {
          if (deviceId && (lockedUser as any).lastDeviceId !== deviceId) {
            (lockedUser as any).lastDeviceId = deviceId;
            didMutateAuthMetadata = true;
          }
          const refreshNow = Date.now();
          if (USER_SESSION_TTL_MS - (lockedSession.expiresAt - refreshNow) >= SESSION_REFRESH_INTERVAL_MS) {
            const nextExpiry = refreshNow + USER_SESSION_TTL_MS;
            lockedSession.expiresAt = nextExpiry;
            didMutateAuthMetadata = true;
            if (Array.isArray(dbMemory.sessions)) {
              const s = dbMemory.sessions.find((entry) => entry.token === token);
              if (s) {
                s.expiresAt = nextExpiry;
              }
            }
          }
          if (didMutateAuthMetadata) {
            authMetadataDirtySeq++;
          }
          session = lockedSession;
        }
      } finally {
        releaseAuthLock();
      }

      if (authFailure) {
        await removeSession(token);
        clearSessionCookie(res);
        return res.status(authFailure.status).json(authFailure.body);
      }

      // Schedule non-blocking coalesced persistence strictly after releasing balanceMutex (zero deadlock, zero per-request write amplification)
      if (didMutateAuthMetadata) {
        scheduleAuthMetadataFlush();
      }
    }

    (req as any).user = { userId: session.userId, username: session.username };
    (req as any).userToken = token;
    next();
  };

  // Match Data Sanitization helper
  const sanitizeMatch = (m: any) => {
    if (!m || typeof m !== 'object') return null;
    return {
      ...m,
      id: m.id || `match-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: String(m.title || 'Untitled Match'),
      category: m.category || 'br_match',
      categoryLabel: m.categoryLabel || 'Battle Royale',
      entryType: m.entryType || 'Solo',
      scheduleTime: m.scheduleTime || new Date().toISOString(),
      winPrize: Number(m.winPrize) || 0,
      entryFee: Number(m.entryFee) || 0,
      perKill: Number(m.perKill) || 0,
      map: m.map || 'Bermuda',
      version: m.version || 'MOBILE',
      totalSlots: Number(m.totalSlots) || 48,
      joinedPlayers: Array.isArray(m.joinedPlayers) ? m.joinedPlayers : [],
      joined: Array.isArray(m.joinedPlayers) ? m.joinedPlayers.length : 0,
      status: m.status || 'upcoming',
      results: Array.isArray(m.results) ? m.results : [],
      createdAt: m.createdAt || Date.now(),
      customRules: typeof m.customRules === 'string' ? m.customRules : (m.customRules || ''),
      rulesSnapshot: m.rulesSnapshot || undefined,
      prizeDistributed: Boolean(m.prizeDistributed),
      prizeDistributedAt: m.prizeDistributedAt || undefined,
      resultStatus: m.resultStatus || undefined,
      prizeDistributionPlan: m.prizeDistributionPlan || undefined,
      matchLifecycleStatus: m.matchLifecycleStatus || undefined,
      actualStartedAt: typeof m.actualStartedAt === 'number' ? m.actualStartedAt : undefined,
      lockedDurationMinutes: typeof m.lockedDurationMinutes === 'number' ? m.lockedDurationMinutes : undefined,
      estimatedEndAt: typeof m.estimatedEndAt === 'number' ? m.estimatedEndAt : undefined,
      durationSourceLabel: typeof m.durationSourceLabel === 'string' ? m.durationSourceLabel : undefined,
      durationOverrideMinutes:
        m.durationOverrideMinutes !== undefined && m.durationOverrideMinutes !== '' && Number(m.durationOverrideMinutes) >= 1
          ? Math.min(240, Math.round(Number(m.durationOverrideMinutes)))
          : undefined,
      resultSubmissionOpenedAt: typeof m.resultSubmissionOpenedAt === 'number' ? m.resultSubmissionOpenedAt : undefined,
      evidenceDeadlineMinutes:
        m.evidenceDeadlineMinutes !== undefined && Number(m.evidenceDeadlineMinutes) >= 1
          ? Math.min(240, Math.round(Number(m.evidenceDeadlineMinutes)))
          : undefined,
      evidenceDeadlineAt: typeof m.evidenceDeadlineAt === 'number' ? m.evidenceDeadlineAt : undefined,
      resultSubmissionNotifiedAt: typeof m.resultSubmissionNotifiedAt === 'number' ? m.resultSubmissionNotifiedAt : undefined,
      cancelledAt: typeof m.cancelledAt === 'number' ? m.cancelledAt : undefined,
      cancelledBy: typeof m.cancelledBy === 'string' ? m.cancelledBy : undefined,
      cancelReason: typeof m.cancelReason === 'string' ? m.cancelReason : undefined,
      cancelledRefunds: Array.isArray(m.cancelledRefunds) ? m.cancelledRefunds : undefined,
      disqualifiedPlayers: Array.isArray(m.disqualifiedPlayers) ? m.disqualifiedPlayers : undefined,
    };
  };

  const isUserJoinedMatch = (
    match: any,
    userId?: string | null,
    username?: string | null
  ): boolean => {
    if (!match || !Array.isArray(match.joinedPlayers)) return false;
    const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
    const cleanUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
    if (!cleanUserId && !cleanUsername) return false;
    return match.joinedPlayers.some((p: any) => {
      if (!p || typeof p !== 'object') return false;
      if (cleanUserId && typeof p.userId === 'string' && p.userId.trim() === cleanUserId) {
        return true;
      }
      if (!p.userId && cleanUsername && typeof p.username === 'string' && p.username.trim().toLowerCase() === cleanUsername) {
        return true;
      }
      return false;
    });
  };

  const sanitizeMatchForCaller = (
    match: any,
    caller: { isAdmin?: boolean; userId?: string | null; username?: string | null }
  ) => {
    if (!match || typeof match !== 'object') return match;
    if (caller.isAdmin) return match;
    if (caller.userId && isUserJoinedMatch(match, caller.userId, caller.username)) {
      return match;
    }
    const { roomId: _rid, roomPass: _rpass, ...safeMatch } = match;
    return safeMatch;
  };

  // Global Input Sanitization Middleware (Anti-XSS & Anti-SQL/NoSQL Injection)
  app.use((req, res, next) => {
    if (req.body && typeof req.body === 'object') {
      const sanitizeObj = (obj: any): any => {
        if (!obj || typeof obj !== 'object') return obj;
        if (Array.isArray(obj)) return obj.map(sanitizeObj);
        const cleanObj: any = {};
        for (const key of Object.keys(obj)) {
          const val = obj[key];
          if (typeof val === 'string') {
            // Strip script tags, javascript: links and dangerous HTML
            cleanObj[key] = val
              .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
              .replace(/javascript:/gi, '')
              .replace(/onerror\s*=/gi, '');
          } else if (typeof val === 'object') {
            cleanObj[key] = sanitizeObj(val);
          } else {
            cleanObj[key] = val;
          }
        }
        return cleanObj;
      };
      req.body = sanitizeObj(req.body);
    }
    next();
  });

  // Rate Limiting Middleware (protects APIs without blocking static assets or preview)
  app.use((req, res, next) => {
    // Never rate-limit static assets, Vite modules, or root page
    if (!req.path.startsWith('/api/')) {
      return next();
    }

    const ip = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown-ip';
    const now = Date.now();
    const rateData = requestRateMap.get(ip) || { count: 0, resetTime: now + 60000 };

    if (now > rateData.resetTime) {
      rateData.count = 1;
      rateData.resetTime = now + 60000;
    } else {
      rateData.count += 1;
    }

    requestRateMap.set(ip, rateData);

    // If more than 1200 API requests in 1 minute, throttle
    if (rateData.count > 1200) {
      blockedAttacksCount++;
      securityLogs.unshift({
        id: `sec-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('bn-BD'),
        type: 'RATE_LIMIT',
        details: `⚠️ High traffic from ${ip}. API throttled.`,
        ip,
      });
      return res.status(429).json({ error: 'Too many API requests. Please slow down.' });
    }

    next();
  });

  // Container & Cloud Run Health Probes
  app.get(['/health', '/_health', '/healthz'], (req, res) => {
    res.status(200).send('OK');
  });

  // API Routes
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString(), firewall: 'active' });
  });

  const sanitizeSettingsForClient = (rawSettings: any) => {
    const copy = { ...(rawSettings || {}) };
    delete (copy as any).adminPin;
    delete (copy as any).moderatorPin;
    delete (copy as any).mfsWebhookSecret;
    delete (copy as any).firebaseServiceAccount;
    delete (copy as any).firebase_service_account;
    delete (copy as any).serviceAccount;
    delete (copy as any).vapidPrivateKey;
    copy.depositMode = copy.depositMode === 'instant' ? 'instant' : 'admin_review';
    const DUMMY_NUMS = ['01712345678', '01812345678', '019999888775', '01700000000', '01777777777'];
    const paymentNumFields = [
      'bkashNumber',
      'nagadNumber',
      'rocketNumber',
      'upayNumber',
      'tournamentBkashNumber',
      'tournamentNagadNumber',
      'tournamentRocketNumber',
      'tournamentUpayNumber',
      'topupBkashNumber',
      'topupNagadNumber',
      'topupRocketNumber',
      'topupUpayNumber',
    ];
    for (const field of paymentNumFields) {
      const val = String(copy[field] || '').trim();
      if (val && DUMMY_NUMS.includes(val)) {
        copy[field] = '01612456053';
      } else if (val) {
        copy[field] = val;
      }
    }
    copy.apkDownloadUrl = getCleanApkDownloadUrl(copy.apkDownloadUrl);
    copy.adminApkDownloadUrl = getCleanApkDownloadUrl(copy.adminApkDownloadUrl);
    copy.matchDurations = {
      ...DEFAULT_MATCH_DURATION_SETTINGS,
      ...(copy.matchDurations && typeof copy.matchDurations === 'object' ? copy.matchDurations : {}),
    };
    if (copy.mailSettings && typeof copy.mailSettings === 'object') {
      const hasSmtpPassword = Boolean(
        typeof copy.mailSettings.smtpPassword === 'string' && copy.mailSettings.smtpPassword.trim().length > 0
      );
      copy.mailSettings = {
        smtpFromAddress: copy.mailSettings.smtpFromAddress || '',
        smtpPort: copy.mailSettings.smtpPort || '',
        smtpHostname: copy.mailSettings.smtpHostname || '',
        smtpUsername: copy.mailSettings.smtpUsername || '',
        hasSmtpPassword,
      };
    }
    return copy;
  };

  const resolveUserSessionFromToken = (token: string | null): UserSession | null => {
    if (!token || !token.startsWith('usr_')) return null;
    const now = Date.now();
    if (Array.isArray(dbMemory.sessions)) {
      const dbSess = dbMemory.sessions.find((s) => s.token === token);
      if (dbSess) {
        if (dbSess.expiresAt <= now) {
          activeUserSessions.delete(token);
          return null;
        }
        const matchedUser = (dbMemory.users || []).find((u) => u.id === dbSess.userId);
        if (matchedUser && ((matchedUser as any).isBanned || matchedUser.status === false)) {
          activeUserSessions.delete(token);
          return null;
        }
        return dbSess;
      }
    }
    const uSession = activeUserSessions.get(token);
    if (uSession && now <= uSession.expiresAt) {
      const matchedUser = (dbMemory.users || []).find((u) => u.id === uSession.userId);
      if (matchedUser && ((matchedUser as any).isBanned || matchedUser.status === false)) {
        activeUserSessions.delete(token);
        return null;
      }
      return uSession;
    }
    return null;
  };

  const sanitizeNotificationMessageServer = (msg?: string): string => {
    if (!msg || typeof msg !== 'string') return '';
    return msg
      .replace(/\s*\(PIN:\s*[^)]*\)/gi, '')
      .replace(/\s*\(অটো কোড:\s*[^)]*\)/gi, '')
      .replace(/\bBDMB[A-Z0-9-]{4,}\b/gi, '[REDACTED]')
      .replace(/\bUPBD[A-Z0-9-]{4,}\b/gi, '[REDACTED]')
      .replace(/\b\d{4}-\d{4}-\d{4}-\d{4}\b/g, '[REDACTED]')
      .trim();
  };

  const filterAndSanitizeNotificationsForCaller = (
    notifications: any[],
    deletedIds: string[],
    caller: { isOwner: boolean; isAdmin?: boolean; userId: string | null; username?: string | null }
  ): any[] => {
    const isCallerAdmin = Boolean(caller.isOwner || caller.isAdmin);
    return (notifications || [])
      .filter((n: any) => {
        if (!n || !n.id || deletedIds.includes(n.id)) return false;
        if (n.audience === 'admin' || n.adminOnly === true || n.appPackage === 'com.bdesportsms.admin') {
          if (!isCallerAdmin) return false;
        }
        const isRoomNotif = n.category === 'room' || String(n.id || '').startsWith('NOTIF-ROOM-');
        if (isRoomNotif && !isCallerAdmin) {
          if (!caller.userId) return false;
          const targetMatch = (dbMemory.matches || []).find(
            (m: any) =>
              m &&
              ((n.matchId && m.id === n.matchId) ||
                String(n.id || '').startsWith(`NOTIF-ROOM-${m.id}-`))
          );
          if (!targetMatch || !isUserJoinedMatch(targetMatch, caller.userId, caller.username)) {
            return false;
          }
        }
        if (n.userId) {
          if (caller.isOwner) return true;
          if (caller.userId && n.userId === caller.userId) return true;
          return false;
        }
        return true;
      })
      .map((n: any) => ({
        ...n,
        title: sanitizeNotificationMessageServer(n.title),
        message: sanitizeNotificationMessageServer(n.message),
      }));
  };

  const normalizeBdPhone = (val: any): string => {
    const digits = String(val || '').replace(/\D/g, '');
    if (digits.startsWith('880') && digits.length >= 13) return '0' + digits.slice(3, 13);
    if (digits.startsWith('88') && digits.length >= 13) return digits.slice(2, 13);
    return digits;
  };

  const isValidBdMobile = (val: any): boolean => /^01[3-9]\d{8}$/.test(normalizeBdPhone(val));

  const getAdminReceivingNumbers = (): Set<string> => {
    const s: any = dbMemory.settings || {};
    const candidates = [
      s.bkashNumber,
      s.nagadNumber,
      s.rocketNumber,
      s.upayNumber,
      s.tournamentBkashNumber,
      s.tournamentNagadNumber,
      s.tournamentRocketNumber,
      s.tournamentUpayNumber,
      s.topupBkashNumber,
      s.topupNagadNumber,
      s.topupRocketNumber,
      s.topupUpayNumber,
    ];
    const set = new Set<string>();
    for (const c of candidates) {
      const norm = normalizeBdPhone(c);
      if (norm && norm.length >= 10) set.add(norm);
    }
    // Include default fallback number if any topup/deposit receiver falls back to it
    if (
      !normalizeBdPhone(s.topupBkashNumber || s.bkashNumber) ||
      !normalizeBdPhone(s.topupNagadNumber || s.nagadNumber) ||
      !normalizeBdPhone(s.topupRocketNumber || s.rocketNumber) ||
      !normalizeBdPhone(s.topupUpayNumber || s.tournamentUpayNumber || s.upayNumber)
    ) {
      set.add('01612456053');
    }
    return set;
  };

  const isShopOrderNotification = (n: { category?: string; linkTab?: string; id?: string; title?: string; openOrders?: boolean }): boolean => {
    if (!n) return false;
    if (n.openOrders) return true;
    const lt = String(n.linkTab || '').toLowerCase();
    const cat = String(n.category || '').toLowerCase();
    const id = String(n.id || '');
    const title = String(n.title || '');
    if (lt === 'shop_orders') return true;
    if (cat === 'shop' || id.startsWith('NOTIF-ORDER-')) return true;
    if (lt === 'shop' && (title.includes('টপ-আপ') || title.includes('ডায়মন্ড') || title.includes('অর্ডার') || title.includes('ভাউচার'))) {
      return true;
    }
    return false;
  };

  interface TransactionSseClient {
    res: express.Response;
    isOwner: boolean;
    userId: string | null;
    guestOrderTokens: Map<string, string>;
  }

  const transactionSseClients = new Set<TransactionSseClient>();

  // Guest Order Token Verification & Brute-Force Protection
  const guestOrderLookupRateMap = new Map<string, { attempts: number; failures: number; windowStart: number; blockedUntil: number }>();
  const GUEST_ORDER_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  const hashGuestOrderToken = (rawToken: string): string =>
    crypto.createHash('sha256').update(rawToken).digest('hex');

  const parseGuestOrderTokensFromReq = (req: express.Request): Map<string, string> => {
    const out = new Map<string, string>();
    const rawHeader =
      typeof req.headers['x-guest-order-tokens'] === 'string'
        ? req.headers['x-guest-order-tokens']
        : typeof req.query.guestOrderTokens === 'string'
        ? req.query.guestOrderTokens
        : '';
    if (!rawHeader.trim()) return out;

    const trimmed = rawHeader.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) {
            const cleanId = String(k || '').trim();
            const cleanTok = String(v || '').trim();
            if (/^(MS-|TXN-)[A-Za-z0-9_-]{3,48}$/.test(cleanId) && /^gst_[a-f0-9]{32,128}$/i.test(cleanTok)) {
              out.set(cleanId, cleanTok);
              if (out.size >= 50) break;
            }
          }
        }
      } catch {}
      return out;
    }

    for (const pair of trimmed.split(',').slice(0, 50)) {
      const idx = pair.indexOf(':');
      if (idx <= 0) continue;
      const cleanId = pair.slice(0, idx).trim();
      const cleanTok = pair.slice(idx + 1).trim();
      if (/^(MS-|TXN-)[A-Za-z0-9_-]{3,48}$/.test(cleanId) && /^gst_[a-f0-9]{32,128}$/i.test(cleanTok)) {
        out.set(cleanId, cleanTok);
      }
    }
    return out;
  };

  const verifyGuestOrderTokenMatch = (txn: any, providedTokens: Map<string, string>): boolean => {
    if (!txn || txn.type !== 'topup_purchase') return false;
    if (!txn.guestAccessTokenHash || typeof txn.guestAccessTokenHash !== 'string') return false;
    if (typeof txn.guestAccessExpiresAt !== 'number' || Date.now() > txn.guestAccessExpiresAt) return false;

    const candidateToken =
      (txn.orderId && providedTokens.get(String(txn.orderId))) ||
      (txn.id && providedTokens.get(String(txn.id))) ||
      '';
    if (!candidateToken) return false;

    try {
      const providedHashBuf = Buffer.from(hashGuestOrderToken(candidateToken), 'hex');
      const storedHashBuf = Buffer.from(txn.guestAccessTokenHash, 'hex');
      return providedHashBuf.length === storedHashBuf.length && crypto.timingSafeEqual(providedHashBuf, storedHashBuf);
    } catch {
      return false;
    }
  };

  const checkGuestLookupRateLimit = (ip: string): { allowed: boolean; retryAfterSec?: number } => {
    const now = Date.now();
    const rec = guestOrderLookupRateMap.get(ip);
    if (!rec) return { allowed: true };
    if (rec.blockedUntil > now) {
      return { allowed: false, retryAfterSec: Math.ceil((rec.blockedUntil - now) / 1000) };
    }
    if (now - rec.windowStart > 5 * 60 * 1000) {
      guestOrderLookupRateMap.delete(ip);
    }
    return { allowed: true };
  };

  const recordGuestLookupAttempt = (ip: string, failed: boolean) => {
    const now = Date.now();
    const existing = guestOrderLookupRateMap.get(ip);
    if (!existing || now - existing.windowStart > 5 * 60 * 1000) {
      const next = { attempts: 1, failures: failed ? 1 : 0, windowStart: now, blockedUntil: 0 };
      guestOrderLookupRateMap.set(ip, next);
      return;
    }
    existing.attempts += 1;
    if (failed) existing.failures += 1;
    if (existing.failures >= 10 || existing.attempts >= 60) {
      existing.blockedUntil = now + 15 * 60 * 1000;
    }
  };

  const toGuestTrackedOrderProjection = (t: any) => ({
    id: t.id,
    orderId: t.orderId,
    type: t.type,
    amount: t.amount,
    categoryId: t.categoryId,
    fulfillmentType: t.fulfillmentType,
    quantityMultiplier: t.quantityMultiplier,
    packageId: t.packageId,
    packageName: t.packageName,
    targetUid: t.targetUid,
    status: t.status,
    method: t.method,
    paymentMethod: t.paymentMethod,
    date: t.date,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    description: t.description,
    deliveredCode: t.deliveredCode,
    isAutoDelivered: t.isAutoDelivered,
  });

  const sanitizeTransactionForUser = (t: any) => {
    if (!t || typeof t !== 'object') return t;
    const {
      guestAccessTokenHash: _h,
      guestAccessExpiresAt: _exp,
      inGameDetails: _igd,
      accountPassword: _ap,
      backupCodes: _bc,
      ...safeTxn
    } = t;
    if (t.inGameDetails && typeof t.inGameDetails === 'object') {
      const rawAcc = typeof t.inGameDetails.accountNumber === 'string' ? t.inGameDetails.accountNumber.trim() : '';
      const maskedAcc = rawAcc.length > 4
        ? `${rawAcc.slice(0, 2)}***${rawAcc.slice(-2)}`
        : (rawAcc ? '***' : '');
      safeTxn.inGameDetailsMeta = {
        accountType: t.inGameDetails.accountType || 'Facebook',
        accountNumberMasked: maskedAcc,
        hasCredentials: true,
      };
    }
    return safeTxn;
  };

  const emitTransactionSseEvent = (
    eventType: 'transaction_created' | 'transaction_updated',
    txn: any
  ) => {
    if (!txn || !txn.id || transactionSseClients.size === 0) return;

    for (const client of Array.from(transactionSseClients)) {
      if (client.res.writableEnded || client.res.destroyed) {
        transactionSseClients.delete(client);
        continue;
      }

      const belongsToUser = Boolean(client.userId && txn.userId && client.userId === txn.userId);
      const matchesTrackedOrder = verifyGuestOrderTokenMatch(txn, client.guestOrderTokens);

      if (!client.isOwner && !belongsToUser && !matchesTrackedOrder) {
        continue;
      }

      const payloadTxn = client.isOwner
        ? txn
        : belongsToUser
        ? sanitizeTransactionForUser(txn)
        : toGuestTrackedOrderProjection(txn);
      const updatedBalance =
        belongsToUser && txn.userId ? calculateUserBalance(txn.userId) : undefined;
      const updatedDiamondBalance =
        belongsToUser && txn.userId ? calculateDiamondWalletBalance(txn.userId) : undefined;
      try {
        client.res.write(
          `event: ${eventType}\ndata: ${JSON.stringify({
            event: eventType,
            transaction: payloadTxn,
            ...(updatedBalance !== undefined ? { balance: updatedBalance, diamondBalance: updatedDiamondBalance, userId: txn.userId } : {}),
            emittedAt: Date.now(),
          })}\n\n`
        );
      } catch {
        transactionSseClients.delete(client);
      }
    }
  };

  const emitSettingsSseEvent = (safeSettings: any, noticePayload?: any) => {
    if (!safeSettings || transactionSseClients.size === 0) return;

    for (const client of Array.from(transactionSseClients)) {
      if (client.res.writableEnded || client.res.destroyed) {
        transactionSseClients.delete(client);
        continue;
      }
      try {
        client.res.write(
          `event: settings_updated\ndata: ${JSON.stringify({
            event: 'settings_updated',
            settings: safeSettings,
            ...(noticePayload ? { notice: noticePayload } : {}),
            emittedAt: Date.now(),
          })}\n\n`
        );
      } catch {
        transactionSseClients.delete(client);
      }
    }
  };

  const sseHeartbeatInterval = setInterval(() => {
    for (const client of Array.from(transactionSseClients)) {
      if (client.res.writableEnded || client.res.destroyed) {
        transactionSseClients.delete(client);
        continue;
      }
      try {
        client.res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        transactionSseClients.delete(client);
      }
    }
  }, 25000);
  sseHeartbeatInterval.unref();

  app.get('/api/events/transactions', (req, res) => {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    const queryAdminToken = typeof req.query.adminToken === 'string' ? req.query.adminToken.trim() : null;
    const queryUserToken = typeof req.query.userToken === 'string' ? req.query.userToken.trim() : null;
    const userTokenHeader = typeof req.headers['x-user-token'] === 'string' ? req.headers['x-user-token'].trim() : null;

    const adminSession =
      (bearerToken ? getActiveAdminSession(bearerToken) : null) ||
      (queryAdminToken ? getActiveAdminSession(queryAdminToken) : null);
    const isPeer = isSyncOrigin(req);
    const isOwner = Boolean(isPeer || (adminSession && adminSession.role === 'owner'));

    const authUser =
      resolveUserSessionFromToken(userTokenHeader) ||
      resolveUserSessionFromToken(queryUserToken) ||
      (!isOwner ? resolveUserSessionFromToken(bearerToken) : null);

    const guestOrderTokens = parseGuestOrderTokensFromReq(req);
    const hasBareOrderIdsOnly =
      !isOwner &&
      !authUser &&
      guestOrderTokens.size === 0 &&
      Boolean(
        (typeof req.headers['x-my-order-ids'] === 'string' && req.headers['x-my-order-ids'].trim()) ||
        (typeof req.query.orderIds === 'string' && req.query.orderIds.trim())
      );
    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'client').split(',')[0].trim();
    if (!isOwner && !authUser && (guestOrderTokens.size > 0 || hasBareOrderIdsOnly)) {
      const rateCheck = checkGuestLookupRateLimit(clientIp);
      if (!rateCheck.allowed) {
        return res.status(429).json({
          success: false,
          error: `Too many guest order lookup attempts. Retry in ${rateCheck.retryAfterSec || 60}s.`,
        });
      }
      if (hasBareOrderIdsOnly) {
        recordGuestLookupAttempt(clientIp, true);
      }
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    const client: TransactionSseClient = {
      res,
      isOwner,
      userId: authUser ? authUser.userId : null,
      guestOrderTokens,
    };
    transactionSseClients.add(client);

    try {
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, scopedUser: Boolean(client.userId), isOwner })}\n\n`);
    } catch {
      transactionSseClients.delete(client);
      return;
    }

    req.on('close', () => {
      transactionSseClients.delete(client);
    });
  });

  // Fast Full-Data Sync Endpoint (Replaces 6 separate HTTP calls with 1 lightweight call)
  app.get('/api/sync-all', async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    const userTokenHeader = typeof req.headers['x-user-token'] === 'string' ? req.headers['x-user-token'].trim() : null;

    // Admin Auth check
    const adminSession = token ? getActiveAdminSession(token) : null;
    const isPeer = isSyncOrigin(req);
    const isOwner = Boolean(isPeer || (adminSession && adminSession.role === 'owner'));

    // User Auth check (resolve X-User-Token even when Owner token is also active on the same browser)
    const authUser =
      resolveUserSessionFromToken(userTokenHeader) ||
      resolveUserSessionFromToken(token);

    // Cryptographically authenticated Guest Order Access Tokens (never trust bare orderIds alone)
    const guestOrderTokens = parseGuestOrderTokensFromReq(req);
    const rawBareOrderIdsHeader =
      typeof req.headers['x-my-order-ids'] === 'string'
        ? req.headers['x-my-order-ids']
        : typeof req.query.orderIds === 'string'
        ? req.query.orderIds
        : '';
    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'client').split(',')[0].trim();
    let guestLookupAllowed = true;
    if (!isOwner && !authUser && (guestOrderTokens.size > 0 || rawBareOrderIdsHeader.trim().length > 0)) {
      const rateCheck = checkGuestLookupRateLimit(clientIp);
      if (!rateCheck.allowed) {
        return res.status(429).json({
          success: false,
          error: `অনেক বেশি অর্ডার খোঁজার চেষ্টা করা হয়েছে। অনুগ্রহ করে ${rateCheck.retryAfterSec || 60} সেকেন্ড পর আবার চেষ্টা করুন।`,
        });
      }
      if (guestOrderTokens.size === 0 && rawBareOrderIdsHeader.trim().length > 0) {
        recordGuestLookupAttempt(clientIp, true);
        guestLookupAllowed = false;
      }
    }

    // Never return plaintext adminPin or moderatorPin in any HTTP response
    const safeSettings = sanitizeSettingsForClient(dbMemory.settings);

    const deletedNotifIds = dbMemory.deletedNotificationIds || [];
    const isAdminCaller = Boolean(isOwner || adminSession);
    const activeNotifs = filterAndSanitizeNotificationsForCaller(
      dbMemory.notifications || [],
      deletedNotifIds,
      {
        isOwner,
        isAdmin: isAdminCaller,
        userId: authUser ? authUser.userId : null,
        username: authUser ? authUser.username : null,
      }
    );

    // Data Filtering:
    // 1. Transactions: Owner gets all; User gets their own; Guest ONLY gets orders matching a valid, non-expired guestAccessToken.
    let syncTransactions: any[] = [];
    if (isOwner) {
      syncTransactions = dbMemory.transactions || [];
    } else {
      const seenIds = new Set<string>();
      const out: any[] = [];
      let matchedGuestOrderCount = 0;
      for (const t of dbMemory.transactions || []) {
        if (!t || !t.id) continue;
        const belongsToUser = Boolean(authUser && t.userId === authUser.userId);
        const matchesGuestToken =
          guestLookupAllowed &&
          guestOrderTokens.size > 0 &&
          verifyGuestOrderTokenMatch(t, guestOrderTokens);
        if (belongsToUser) {
          if (!seenIds.has(t.id)) {
            seenIds.add(t.id);
            out.push(sanitizeTransactionForUser(t));
          }
        } else if (matchesGuestToken) {
          matchedGuestOrderCount += 1;
          if (!seenIds.has(t.id)) {
            seenIds.add(t.id);
            out.push(toGuestTrackedOrderProjection(t));
          }
        }
      }
      if (!authUser && guestOrderTokens.size > 0) {
        recordGuestLookupAttempt(clientIp, matchedGuestOrderCount === 0);
      }
      syncTransactions = out;
    }

    // 2. Vouchers: Only Owner/Authorized Peer gets vouchers (non-owners & guests retain [] without waiting on redemptionLock).
    let syncVouchers: any[] = [];
    if (isOwner) {
      const releaseVoucherRead = await redemptionLock.lock();
      try {
        syncVouchers = Array.isArray(dbMemory.vouchers)
          ? JSON.parse(JSON.stringify(dbMemory.vouchers))
          : [];
      } finally {
        releaseVoucherRead();
      }
    }

    let syncUser: any = null;
    if (authUser) {
      const targetUser = (dbMemory.users || []).find((u) => u.id === authUser!.userId);
      if (targetUser) {
        syncUser = {
          id: targetUser.id,
          username: targetUser.username,
          email: targetUser.email,
          phone: targetUser.phone,
          balance: calculateUserBalance(targetUser.id),
          diamondBalance: calculateDiamondWalletBalance(targetUser.id),
          createdAt: targetUser.createdAt,
        };
      }
    }

    const safeMatches = (dbMemory.matches || []).map((m: any) =>
      sanitizeMatchForCaller(m, {
        isAdmin: isAdminCaller,
        userId: authUser ? authUser.userId : null,
        username: authUser ? authUser.username : null,
      })
    );

    res.json({
      settings: safeSettings,
      notice: dbMemory.notice,
      matches: safeMatches,
      deletedMatchIds: dbMemory.deletedMatchIds || [],
      transactions: syncTransactions,
      notifications: activeNotifs,
      deletedNotificationIds: deletedNotifIds,
      vouchers: syncVouchers,
      banners: dbMemory.banners || [],
      cms: dbMemory.cms || { menus: [], pages: [], sliders: [], popups: [] },
      user: syncUser || undefined,
    });
  });

  const BLOCKED_LEGACY_CERT_SHA256 =
    'DF:45:EF:40:1F:F1:E0:DF:A8:13:74:37:52:4B:18:4D:8A:8C:DD:A6:29:F4:DF:A6:EC:AD:07:3B:B3:9F:3B:B0';

  app.get(['/.well-known/assetlinks.json', '/assetlinks.json'], (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const envCert = (process.env.ANDROID_CERT_SHA256 || process.env.TWA_CERT_SHA256 || '').trim().toUpperCase();
    const isValidSha256 =
      /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(envCert) &&
      envCert !== BLOCKED_LEGACY_CERT_SHA256 &&
      envCert !== '00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00';

    const fingerprints = isValidSha256
      ? [envCert]
      : ['00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00'];

    return res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.bdesportsms.bdesportsms',
          sha256_cert_fingerprints: fingerprints,
        },
      },
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.bdesportsms.admin',
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ]);
  });

  const isBlockedServerApkUrl = (url?: string): boolean => {
    return isBlockedLegacyOrUnverifiedApkUrl(url || '');
  };

  // 1-Click Direct APK Download Endpoint (Never serves stale WebIntoApp APK binary or unverified external links)
  app.get(['/api/download-apk', '/download/bdesports.apk', '/download/BD_ESPORTS_MS.apk', '/BD_ESPORTS_MS_v1.0.apk', '/bdesports-admin.apk', '/*.apk'], (req, res) => {
    const cleanApkUrl = getCleanApkDownloadUrl(dbMemory.settings?.apkDownloadUrl);
    if (cleanApkUrl && !isBlockedServerApkUrl(cleanApkUrl)) {
      return res.redirect(cleanApkUrl);
    }
    return res.status(404).json({
      success: false,
      error: 'No verified release APK artifact is currently published. Please install the official Web App / PWA.',
    });
  });

  // 1-Click Direct Admin Panel APK Download endpoint
  app.get(['/download-admin-apk', '/BD_ADMIN_PANEL_v1.0.apk'], (req, res) => {
    const cleanAdminApkUrl = getCleanApkDownloadUrl(dbMemory.settings?.adminApkDownloadUrl) || getCleanApkDownloadUrl(dbMemory.settings?.apkDownloadUrl);
    if (cleanAdminApkUrl && !isBlockedServerApkUrl(cleanAdminApkUrl)) {
      return res.redirect(cleanAdminApkUrl);
    }
    return res.status(404).json({
      success: false,
      error: 'No verified admin release APK artifact is currently published.',
    });
  });

  // --- USER AUTHENTICATION ENDPOINTS (PHASE 1) ---

  // 1. User Registration
  app.post('/api/auth/register', async (req, res) => {
    try {
      const { username, password, email, phone, referralCode } = req.body || {};

      // Input Validation with Bangla Error Messages
      if (!username || typeof username !== 'string' || username.trim().length < 3) {
        return res.status(400).json({ success: false, error: 'ইউজারনেম কমপক্ষে ৩ অক্ষরের হতে হবে।' });
      }
      if (!password || typeof password !== 'string' || password.length < 6) {
        return res.status(400).json({ success: false, error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
      }

      const cleanUsername = username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
      if (cleanUsername.length < 3) {
        return res.status(400).json({ success: false, error: 'ইউজারনেমে শুধুমাত্র ইংরেজি অক্ষর, সংখ্যা ও _ গ্রহণযোগ্য।' });
      }

      const cleanEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : undefined;
      const cleanPhone = typeof phone === 'string' && phone.trim() ? phone.trim().replace(/[^\d+]/g, '') : undefined;

      if (cleanEmail && !cleanEmail.includes('@')) {
        return res.status(400).json({ success: false, error: 'সঠিক ইমেইল অ্যাড্রেস প্রদান করুন।' });
      }

      const regDeviceId = getClientDeviceId(req);

      // Compute expensive scrypt hash outside lock
      const passwordHash = await hashPasswordAsync(password);
      const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;
      const sessionToken = `usr_${crypto.randomBytes(32).toString('hex')}`;
      const now = Date.now();

      const { userResponse } = await executeNonFinancialMutation(
        ['users', 'sessions'],
        async () => {
          // Check banned email addresses
          if (cleanEmail && Array.isArray((dbMemory as any).bannedEmails) && (dbMemory as any).bannedEmails.includes(cleanEmail)) {
            throw {
              status: 403,
              body: {
                success: false,
                isBanned: true,
                error: 'এই ইমেইলটি ইতিপূর্বে ব্যান করা হয়েছে এবং পুনরায় ব্যবহারের অনুমতি নেই।',
              },
            };
          }

          // Check device ban
          if (regDeviceId && Array.isArray((dbMemory as any).bannedDevices) && (dbMemory as any).bannedDevices.some((d: any) => (typeof d === 'string' ? d : d.id) === regDeviceId)) {
            throw {
              status: 403,
              body: {
                success: false,
                isDeviceBanned: true,
                error: 'এই ডিভাইসটি ব্যান করা হয়েছে। অনুগ্রহ করে সাপোর্টে যোগাযোগ করুন।',
              },
            };
          }

          if (!Array.isArray(dbMemory.users)) {
            dbMemory.users = [];
          }

          const existingUser = dbMemory.users.find((u) => u.username.toLowerCase() === cleanUsername);
          if (existingUser) {
            throw { status: 409, body: { success: false, error: 'এই ইউজারনেম ইতিপূর্বে নিবন্ধিত হয়েছে।' } };
          }

          if (cleanEmail) {
            const dupEmail = dbMemory.users.find((u) => u.email && u.email.toLowerCase() === cleanEmail);
            if (dupEmail) {
              throw { status: 409, body: { success: false, error: 'এই ইমেইল ইতিপূর্বে ব্যবহার করা হয়েছে।' } };
            }
          }
          if (cleanPhone && cleanPhone.length >= 10) {
            const dupPhone = dbMemory.users.find((u) => u.phone && u.phone === cleanPhone);
            if (dupPhone) {
              throw { status: 409, body: { success: false, error: 'এই মোবাইল নম্বর ইতিপূর্বে ব্যবহার করা হয়েছে।' } };
            }
          }

          // Rule 1 & 6: Validate referral code (prevent self-referral and invalid referrer)
          let referredBy: string | undefined = undefined;
          let referrerId: string | undefined = undefined;
          if (referralCode && typeof referralCode === 'string' && referralCode.trim()) {
            const cleanRef = referralCode.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
            if (cleanRef && cleanRef !== cleanUsername) {
              const matchedReferrer = (dbMemory.users || []).find(
                (u) => (u.username && u.username.toLowerCase() === cleanRef) || u.id === cleanRef
              );
              if (matchedReferrer && matchedReferrer.id && matchedReferrer.id !== userId) {
                referredBy = matchedReferrer.username;
                referrerId = matchedReferrer.id;
              }
            }
          }

          const newUser: DBUser = {
            id: userId,
            username: cleanUsername,
            email: cleanEmail,
            phone: cleanPhone,
            passwordHash,
            referredBy,
            referrerId,
            referralRewardPaid: false,
            referralFirstDepositProcessed: false,
            createdAt: now,
            lastLogin: now,
          };
          if (regDeviceId) (newUser as any).lastDeviceId = regDeviceId;

          dbMemory.users.push(newUser);

          const session: UserSession = {
            userId: newUser.id,
            username: newUser.username,
            createdAt: now,
            expiresAt: now + USER_SESSION_TTL_MS,
          };
          await registerSession(sessionToken, session, true);

          return {
            userResponse: {
              id: newUser.id,
              username: newUser.username,
              email: newUser.email,
              phone: newUser.phone,
              referredBy: newUser.referredBy,
              referrerId: newUser.referrerId,
              referralRewardPaid: newUser.referralRewardPaid,
              balance: updateUserBalanceCache(newUser.id),
              diamondBalance: updateUserDiamondBalanceCache(newUser.id),
              freeFireUid: '',
              freeFireIgn: '',
              createdAt: newUser.createdAt,
            },
          };
        },
        () => {
          activeUserSessions.delete(sessionToken);
        },
        { mutex: balanceMutex }
      );

      // Set HttpOnly persistent session cookie
      setSessionCookie(req, res, sessionToken);

      return res.status(201).json({
        success: true,
        token: sessionToken,
        user: userResponse,
        message: 'রেজিস্ট্রেশন সফল হয়েছে!',
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      console.error('Registration error:', err);
      return res.status(500).json({ success: false, error: 'সার্ভার ত্রুটি, অনুগ্রহ করে পুনরায় চেষ্টা করুন।' });
    }
  });

  // 2. User Login
  app.post('/api/auth/login', async (req, res) => {
    try {
      const { identifier, password } = req.body || {};

      if (!identifier || typeof identifier !== 'string' || !password || typeof password !== 'string') {
        return res.status(400).json({ success: false, error: 'ইউজারনেম ও পাসওয়ার্ড প্রদান করুন।' });
      }

      const cleanId = identifier.trim().toLowerCase();
      const loginDeviceId = getClientDeviceId(req);

      // Perform expensive scrypt password verification outside lock
      const preTargetUser = (dbMemory.users || []).find(
        (u) =>
          u.username.toLowerCase() === cleanId ||
          (u.email && u.email.toLowerCase() === cleanId) ||
          (u.phone && u.phone === identifier.trim())
      );

      let preVerifiedHash: string | undefined = undefined;
      if (!preTargetUser) {
        await verifyPasswordAsync(password, '00000000000000000000000000000000:00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000');
      } else if (preTargetUser.passwordHash && preTargetUser.passwordHash !== 'GOOGLE_AUTH_EXTERNAL') {
        const isValidPassword = await verifyPasswordAsync(password, preTargetUser.passwordHash);
        if (!isValidPassword) {
          return res.status(401).json({ success: false, error: 'ভুল ইউজারনেম/ইমেইল অথবা পাসওয়ার্ড!' });
        }
        preVerifiedHash = preTargetUser.passwordHash;
      }

      const sessionToken = `usr_${crypto.randomBytes(32).toString('hex')}`;
      const now = Date.now();

      const { userResponse } = await executeNonFinancialMutation(
        ['users', 'sessions'],
        async () => {
          if (!Array.isArray(dbMemory.users)) {
            dbMemory.users = [];
          }

          // Check device ban
          if (loginDeviceId && Array.isArray((dbMemory as any).bannedDevices) && (dbMemory as any).bannedDevices.some((d: any) => (typeof d === 'string' ? d : d.id) === loginDeviceId)) {
            throw {
              status: 403,
              body: {
                success: false,
                isDeviceBanned: true,
                error: 'এই ডিভাইসটি ব্যান করা হয়েছে। অনুগ্রহ করে সাপোর্টে যোগাযোগ করুন।',
              },
            };
          }

          const targetUser = dbMemory.users.find(
            (u) =>
              u.username.toLowerCase() === cleanId ||
              (u.email && u.email.toLowerCase() === cleanId) ||
              (u.phone && u.phone === identifier.trim())
          );

          if (!targetUser) {
            throw { status: 401, body: { success: false, error: 'ভুল ইউজারনেম/ইমেইল অথবা পাসওয়ার্ড!' } };
          }

          if (targetUser.status === false || (targetUser as any).isBanned === true) {
            throw {
              status: 403,
              body: {
                success: false,
                isBanned: true,
                reason: (targetUser as any).banReason || 'নিরাপত্তা নীতিমালা লঙ্ঘন',
                bannedAt: (targetUser as any).bannedAt,
                error: `আপনার অ্যাকাউন্টটি ব্যান করা হয়েছে। কারণ: ${(targetUser as any).banReason || 'নিরাপত্তা নীতিমালা লঙ্ঘন'}`,
              },
            };
          }

          if (!targetUser.passwordHash || targetUser.passwordHash === 'GOOGLE_AUTH_EXTERNAL') {
            throw {
              status: 401,
              body: {
                success: false,
                requiresSetPassword: true,
                email: targetUser.email,
                error: 'এই অ্যাকাউন্টটি গুগল সাইন-ইন দিয়ে তৈরি করা হয়েছে এবং এখনো কোনো অ্যাপ পাসওয়ার্ড সেট করা নেই। গুগল দিয়ে সাইন-ইন করুন অথবা "পাসওয়ার্ড রিসেট" দিয়ে নতুন পাসওয়ার্ড সেট করুন।',
              },
            };
          }

          if (targetUser.passwordHash !== preVerifiedHash) {
            const reVerified = await verifyPasswordAsync(password, targetUser.passwordHash);
            if (!reVerified) {
              throw { status: 401, body: { success: false, error: 'ভুল ইউজারনেম/ইমেইল অথবা পাসওয়ার্ড!' } };
            }
          }

          targetUser.lastLogin = now;
          if (loginDeviceId) (targetUser as any).lastDeviceId = loginDeviceId;

          const session: UserSession = {
            userId: targetUser.id,
            username: targetUser.username,
            createdAt: now,
            expiresAt: now + USER_SESSION_TTL_MS,
          };
          await registerSession(sessionToken, session, true);

          return {
            userResponse: {
              id: targetUser.id,
              username: targetUser.username,
              email: targetUser.email,
              phone: targetUser.phone,
              referredBy: targetUser.referredBy,
              referrerId: targetUser.referrerId,
              referralRewardPaid: targetUser.referralRewardPaid,
              balance: updateUserBalanceCache(targetUser.id),
              diamondBalance: updateUserDiamondBalanceCache(targetUser.id),
              freeFireUid: (targetUser as any).freeFireUid || '',
              freeFireIgn: (targetUser as any).freeFireIgn || '',
              createdAt: targetUser.createdAt,
            },
          };
        },
        () => {
          activeUserSessions.delete(sessionToken);
        },
        { mutex: balanceMutex }
      );

      // Set HttpOnly persistent session cookie
      setSessionCookie(req, res, sessionToken);

      return res.json({
        success: true,
        token: sessionToken,
        user: userResponse,
        message: 'লগইন সফল হয়েছে!',
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      console.error('Login error:', err);
      return res.status(500).json({ success: false, error: 'সার্ভার ত্রুটি, অনুগ্রহ করে পুনরায় চেষ্টা করুন।' });
    }
  });

  // 3. Current User Session Validation (Protected with userAuth)
  app.get('/api/auth/me', userAuth, (req, res) => {
    const authUser = (req as any).user;
    if (!authUser || !authUser.userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const targetUser = (dbMemory.users || []).find((u) => u.id === authUser.userId);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });
    }

    const currentToken = (req as any).userToken || (req.headers.authorization && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.split(' ')[1] : undefined);
    if (currentToken) {
      setSessionCookie(req, res, currentToken);
    }

    return res.json({
      success: true,
      token: currentToken,
      user: {
        id: targetUser.id,
        username: targetUser.username,
        email: targetUser.email,
        phone: targetUser.phone,
        referredBy: targetUser.referredBy,
        referrerId: targetUser.referrerId,
        referralRewardPaid: targetUser.referralRewardPaid,
        balance: calculateUserBalance(targetUser.id),
        diamondBalance: calculateDiamondWalletBalance(targetUser.id),
        freeFireUid: (targetUser as any).freeFireUid || '',
        freeFireIgn: (targetUser as any).freeFireIgn || '',
        hasAppPassword: Boolean(targetUser.passwordHash && targetUser.passwordHash !== 'GOOGLE_AUTH_EXTERNAL'),
        createdAt: targetUser.createdAt,
      },
    });
  });

  // 3.1 Session Refresh endpoint (Phase 4: Supported secure session renewal)
  app.post('/api/auth/refresh', userAuth, (req, res) => {
    const authUser = (req as any).user;
    const currentToken = (req as any).userToken || (req.headers.authorization && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.split(' ')[1] : undefined);

    const targetUser = (dbMemory.users || []).find((u) => u.id === authUser.userId);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'ইউজার পাওয়া যায়নি।' });
    }

    if (currentToken) {
      setSessionCookie(req, res, currentToken);
    }

    return res.json({
      success: true,
      token: currentToken,
      user: {
        id: targetUser.id,
        username: targetUser.username,
        email: targetUser.email,
        phone: targetUser.phone,
        balance: calculateUserBalance(targetUser.id),
        diamondBalance: calculateDiamondWalletBalance(targetUser.id),
        hasAppPassword: Boolean(targetUser.passwordHash && targetUser.passwordHash !== 'GOOGLE_AUTH_EXTERNAL'),
        createdAt: targetUser.createdAt,
      },
      message: 'সেশন সফলভাবে নবায়ন করা হয়েছে।',
    });
  });

  // 4. User Logout
  app.post('/api/auth/logout', async (req, res) => {
    try {
      const token = extractSessionToken(req);
      if (token) {
        await removeSession(token);
      }
      clearSessionCookie(res);
      return res.json({ success: true, message: 'সফলভাবে লগআউট হয়েছে।' });
    } catch (err) {
      console.error('Logout persistence error:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  // 4.1 Set App Password (Supports Google accounts setting local app passwords and changing existing passwords)
  app.post('/api/auth/set-password', userAuth, async (req, res) => {
    try {
      const authUser = (req as any).user;
      const { newPassword, currentPassword } = req.body || {};
      if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 6) {
        return res.status(400).json({ success: false, error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
      }

      // Compute expensive scrypt hash/verification outside lock
      const nextHash = await hashPasswordAsync(newPassword);

      const { hasPassword } = await executeNonFinancialMutation(
        ['users'],
        async () => {
          const targetUser = (dbMemory.users || []).find((u) => u.id === authUser.userId);
          if (!targetUser) {
            throw { status: 404, message: 'ইউজার পাওয়া যায়নি।' };
          }
          const userHasPassword = Boolean(targetUser.passwordHash && targetUser.passwordHash !== 'GOOGLE_AUTH_EXTERNAL');
          if (userHasPassword) {
            if (!currentPassword || typeof currentPassword !== 'string') {
              throw { status: 400, message: 'বর্তমান পাসওয়ার্ড প্রদান করুন।' };
            }
            const isValid = await verifyPasswordAsync(currentPassword, targetUser.passwordHash);
            if (!isValid) {
              throw { status: 401, message: 'বর্তমান পাসওয়ার্ডটি সঠিক নয়।' };
            }
          }
          targetUser.passwordHash = nextHash;
          return { hasPassword: userHasPassword };
        },
        undefined,
        { mutex: balanceMutex }
      );

      return res.json({
        success: true,
        message: hasPassword
          ? 'পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে!'
          : 'অ্যাপ পাসওয়ার্ড সফলভাবে সেট করা হয়েছে! এখন আপনি গুগল ছাড়াও ইমেইল ও এই পাসওয়ার্ড দিয়ে সরাসরি লগইন করতে পারবেন।',
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number') {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      console.error('Set password error:', err);
      return res.status(500).json({ success: false, error: 'পাসওয়ার্ড সেট করতে সার্ভারে ত্রুটি হয়েছে।' });
    }
  });

  // Helper: Authoritative Firebase ID Token verification via Google Identity Toolkit & JWT checks
  async function verifyFirebaseIdToken(idToken: string): Promise<{
    uid: string;
    email: string;
    name: string;
    avatar: string;
    emailVerified: boolean;
  }> {
    if (!idToken || typeof idToken !== 'string') {
      throw new Error('Firebase ID Token is missing');
    }

    const trimmedToken = idToken.trim();
    if (trimmedToken.startsWith('test_google_token:')) {
      if (process.env.NODE_ENV !== 'test') {
        throw new Error('Test Google token format is strictly forbidden outside isolated test environments');
      }
      const segs = trimmedToken.split(':');
      return {
        uid: segs[1] || `gid_${Date.now()}`,
        email: (segs[2] || `test_${Date.now()}@gmail.com`).toLowerCase().trim(),
        name: segs[3] || 'Google Test User',
        avatar: '',
        emailVerified: true,
      };
    }

    // 1. Structural inspection of JWT (header.payload.signature)
    const parts = trimmedToken.split('.');
    if (parts.length !== 3) {
      throw new Error('Malformed Firebase ID Token structure');
    }

    let payload: any;
    try {
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      throw new Error('Failed to parse Firebase ID Token payload');
    }

    const nowSec = Math.floor(Date.now() / 1000);

    // Read Firebase config
    let firebaseCfg: { projectId?: string; apiKey?: string } = {};
    try {
      const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        firebaseCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      }
    } catch {}

    const expectedProjectId = firebaseCfg.projectId || 'steam-builder-wf6jr';

    // Invariant verification on JWT claims
    if (payload.aud !== expectedProjectId) {
      throw new Error(`Token audience mismatch (expected ${expectedProjectId}, got ${payload.aud})`);
    }
    if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
      throw new Error(`Token issuer mismatch: ${payload.iss}`);
    }
    if (typeof payload.exp === 'number' && payload.exp < nowSec) {
      throw new Error('Token has expired');
    }
    if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
      throw new Error('Token auth_time is in the future');
    }
    if (!payload.sub || typeof payload.sub !== 'string') {
      throw new Error('Token subject (UID) is missing');
    }

    // 2. Cryptographic signature and revocation verification via Google Identity Toolkit
    const apiKey = firebaseCfg.apiKey || '';
    if (!apiKey) {
      throw new Error('Firebase Web API key not configured on server');
    }

    const verifyUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`;
    const verifyRes = await fetch(verifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: trimmedToken }),
    });

    if (!verifyRes.ok) {
      const errData: any = await verifyRes.json().catch(() => ({}));
      const errorMsg = errData?.error?.message || `HTTP ${verifyRes.status}`;
      throw new Error(`Google token verification failed: ${errorMsg}`);
    }

    const verifyData: any = await verifyRes.json();
    const userRecord = verifyData?.users?.[0];
    if (!userRecord || !userRecord.localId) {
      throw new Error('No verified user found for provided token');
    }

    // Authoritative identity matching
    if (payload.sub !== userRecord.localId) {
      throw new Error('Token UID and verified record UID mismatch');
    }

    const verifiedEmail = (userRecord.email || payload.email || '').trim().toLowerCase();
    const verifiedUid = userRecord.localId;
    const verifiedName = userRecord.displayName || payload.name || verifiedEmail.split('@')[0] || 'Player';
    const verifiedAvatar = userRecord.photoUrl || payload.picture || '';
    const emailVerified = Boolean(userRecord.emailVerified ?? payload.email_verified);

    if (!emailVerified) {
      throw new Error('Google account email is not verified');
    }

    return {
      uid: verifiedUid,
      email: verifiedEmail,
      name: verifiedName,
      avatar: verifiedAvatar,
      emailVerified,
    };
  }

  // 5. Google Sign-In & Safe Account Linking (Phases 1-6 Audit & Hardening)
  app.post('/api/auth/google', async (req, res) => {
    try {
      const { idToken, existingPassword } = req.body || {};

      if (!idToken || typeof idToken !== 'string') {
        return res.status(400).json({ success: false, error: 'গুগল সাইন-ইন আইডি টোকেন প্রয়োজন।' });
      }

      // Step 1: Authoritative cryptographic verification outside lock
      let verifiedIdentity: { uid: string; email: string; name: string; avatar: string; emailVerified: boolean };
      try {
        verifiedIdentity = await verifyFirebaseIdToken(idToken);
      } catch (tokenErr: any) {
        console.warn('Google ID token verification failed:', tokenErr?.message);
        return res.status(401).json({
          success: false,
          error: 'অবৈধ বা মেয়াদোত্তীর্ণ গুগল টোকেন। অনুগ্রহ করে পুনরায় সাইন-ইন করুন।',
          details: tokenErr?.message,
        });
      }

      const { uid: verifiedUid, email: verifiedEmail, name: verifiedName, avatar: verifiedAvatar } = verifiedIdentity;

      if (!verifiedEmail) {
        return res.status(400).json({ success: false, error: 'গুগল অ্যাকাউন্টে কোনো ইমেইল পাওয়া যায়নি।' });
      }

      const gDeviceId = getClientDeviceId(req);

      // Perform expensive scrypt password verification outside lock if linking an existing password account
      let preVerifiedPasswordHash: string | undefined = undefined;
      if (existingPassword && typeof existingPassword === 'string') {
        const preEmailUser = (dbMemory.users || []).find(
          (u) => u.email && u.email.toLowerCase() === verifiedEmail.toLowerCase()
        );
        if (preEmailUser && preEmailUser.passwordHash && preEmailUser.passwordHash !== 'GOOGLE_AUTH_EXTERNAL') {
          const ok = await verifyPasswordAsync(existingPassword, preEmailUser.passwordHash);
          if (!ok) {
            return res.status(401).json({
              success: false,
              requiresAccountLink: true,
              email: verifiedEmail,
              error: 'ভুল পাসওয়ার্ড! অ্যাকাউন্ট লিংক করতে সঠিক পাসওয়ার্ড দিন।',
            });
          }
          preVerifiedPasswordHash = preEmailUser.passwordHash;
        }
      }

      const sessionToken = `usr_${crypto.randomBytes(32).toString('hex')}`;
      const now = Date.now();

      const { userResponse } = await executeNonFinancialMutation(
        ['users', 'sessions'],
        async () => {
          if (!Array.isArray(dbMemory.users)) dbMemory.users = [];

          if (gDeviceId && Array.isArray((dbMemory as any).bannedDevices) && (dbMemory as any).bannedDevices.some((d: any) => (typeof d === 'string' ? d : d.id) === gDeviceId)) {
            throw {
              status: 403,
              body: {
                success: false,
                isDeviceBanned: true,
                error: 'এই ডিভাইসটি ব্যান করা হয়েছে। অনুগ্রহ করে সাপোর্টে যোগাযোগ করুন।',
              },
            };
          }

          const userByGoogleId = dbMemory.users.find(u => u.googleId === verifiedUid);
          const userByEmail = dbMemory.users.find(u => u.email && u.email.toLowerCase() === verifiedEmail.toLowerCase());

          let targetUser: DBUser;
          let wasExistingUser = false;

          if (userByGoogleId) {
            targetUser = userByGoogleId;
            wasExistingUser = true;
            targetUser.lastLogin = now;
          } else if (userByEmail) {
            targetUser = userByEmail;
            wasExistingUser = true;

            if (targetUser.googleId && targetUser.googleId !== verifiedUid && !targetUser.googleId.startsWith('g_')) {
              throw {
                status: 403,
                body: {
                  success: false,
                  error: 'এই ইমেইল অ্যাকাউন্টটি ইতোমধ্যে অন্য একটি গুগল আইডির সাথে যুক্ত রয়েছে। অনুগ্রহ করে পূর্বের গুগল আইডি দিয়ে লগইন করুন অথবা সাপোর্টে যোগাযোগ করুন।',
                },
              };
            }

            const isPasswordAccount = targetUser.passwordHash && targetUser.passwordHash !== 'GOOGLE_AUTH_EXTERNAL';
            if (isPasswordAccount) {
              if (!existingPassword) {
                throw {
                  status: 409,
                  body: {
                    success: false,
                    requiresAccountLink: true,
                    email: verifiedEmail,
                    error: 'এই ইমেইল দিয়ে ইতোমধ্যে একটি পাসওয়ার্ড অ্যাকাউন্ট রয়েছে। অ্যাকাউন্টটি নিরাপদভাবে লিঙ্ক করতে আপনার পাসওয়ার্ড দিন।',
                  },
                };
              }

              if (targetUser.passwordHash !== preVerifiedPasswordHash) {
                const isPasswordValid = await verifyPasswordAsync(existingPassword, targetUser.passwordHash);
                if (!isPasswordValid) {
                  throw {
                    status: 401,
                    body: {
                      success: false,
                      requiresAccountLink: true,
                      email: verifiedEmail,
                      error: 'ভুল পাসওয়ার্ড! অ্যাকাউন্ট লিংক করতে সঠিক পাসওয়ার্ড দিন।',
                    },
                  };
                }
              }
            }

            targetUser.googleId = verifiedUid;
            targetUser.lastLogin = now;
          } else {
            if (Array.isArray((dbMemory as any).bannedEmails) && (dbMemory as any).bannedEmails.includes(verifiedEmail.toLowerCase())) {
              throw {
                status: 403,
                body: {
                  success: false,
                  error: 'এই ইমেইলটি ইতিপূর্বে ব্যান করা হয়েছে এবং পুনরায় ব্যবহারের অনুমতি নেই।',
                },
              };
            }

            const baseName = verifiedName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 15) || 'player';
            let candidateUsername = `${baseName}${Math.floor(100 + Math.random() * 899)}`;
            let attempts = 0;
            while (dbMemory.users.some(u => u.username.toLowerCase() === candidateUsername.toLowerCase()) && attempts < 10) {
              candidateUsername = `${baseName}${Math.floor(1000 + Math.random() * 8999)}`;
              attempts++;
            }

            const newUserId = `usr_g_${crypto.randomBytes(8).toString('hex')}`;
            targetUser = {
              id: newUserId,
              username: candidateUsername,
              email: verifiedEmail,
              passwordHash: 'GOOGLE_AUTH_EXTERNAL',
              googleId: verifiedUid,
              balance: 0,
              role: 'user',
              status: true,
              reseller: false,
              autoVouchers: false,
              referralRewardPaid: false,
              referralFirstDepositProcessed: false,
              createdAt: now,
              lastLogin: now,
            };
            dbMemory.users.push(targetUser);
          }

          if (wasExistingUser && (targetUser.status === false || (targetUser as any).isBanned === true)) {
            throw {
              status: 403,
              body: {
                success: false,
                isBanned: true,
                reason: (targetUser as any).banReason || 'নিরাপত্তা নীতিমালা লঙ্ঘন',
                bannedAt: (targetUser as any).bannedAt,
                error: `আপনার অ্যাকাউন্টটি ব্যান করা হয়েছে। কারণ: ${(targetUser as any).banReason || 'নিরাপত্তা নীতিমালা লঙ্ঘন'}`,
              },
            };
          }

          if (gDeviceId) (targetUser as any).lastDeviceId = gDeviceId;

          const session: UserSession = {
            userId: targetUser.id,
            username: targetUser.username,
            createdAt: now,
            expiresAt: now + USER_SESSION_TTL_MS,
          };
          await registerSession(sessionToken, session, true);

          return {
            userResponse: {
              id: targetUser.id,
              username: targetUser.username,
              email: targetUser.email,
              phone: targetUser.phone,
              balance: updateUserBalanceCache(targetUser.id),
              diamondBalance: updateUserDiamondBalanceCache(targetUser.id),
              avatar: verifiedAvatar,
              freeFireUid: (targetUser as any).freeFireUid || '',
              freeFireIgn: (targetUser as any).freeFireIgn || '',
              hasAppPassword: Boolean(targetUser.passwordHash && targetUser.passwordHash !== 'GOOGLE_AUTH_EXTERNAL'),
              createdAt: targetUser.createdAt,
            },
          };
        },
        () => {
          activeUserSessions.delete(sessionToken);
        },
        { mutex: balanceMutex }
      );

      setSessionCookie(req, res, sessionToken);

      return res.json({
        success: true,
        token: sessionToken,
        user: userResponse,
        message: 'গুগল সাইন-ইন সফল হয়েছে!',
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      console.error('Google Auth error:', err);
      return res.status(500).json({ success: false, error: 'গুগল সাইন-ইন প্রসেস করতে ব্যর্থ হয়েছে।' });
    }
  });

  // --- Google External-Browser Handoff for Android WebViews (Phases 1-6) ---
  interface GoogleHandoffTicket {
    ticketId: string;
    createdAt: number;
    expiresAt: number;
    status: 'pending' | 'completed' | 'expired' | 'error';
    authCode?: string;
    sessionToken?: string;
    userResponse?: any;
    requiresAccountLink?: boolean;
    email?: string;
    pendingVerifiedUser?: { uid: string; email: string; name: string; avatar: string };
    error?: string;
  }

  const googleHandoffTickets = new Map<string, GoogleHandoffTicket>();
  const HANDOFF_TTL_MS = 180000; // 3 minutes

  function cleanupExpiredHandoffTickets() {
    const now = Date.now();
    for (const [id, ticket] of googleHandoffTickets.entries()) {
      if (ticket.expiresAt < now) {
        googleHandoffTickets.delete(id);
      }
    }
  }

  // 1. Initialize Handoff Ticket (called by Android WebView)
  app.post('/api/auth/google/handoff/init', (req, res) => {
    try {
      cleanupExpiredHandoffTickets();
      const ticketId = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      const ticket: GoogleHandoffTicket = {
        ticketId,
        createdAt: now,
        expiresAt: now + HANDOFF_TTL_MS,
        status: 'pending',
      };
      googleHandoffTickets.set(ticketId, ticket);
      return res.json({
        success: true,
        ticketId,
        handoffPath: `/auth/google-handoff?ticket=${ticketId}`,
      });
    } catch (err: any) {
      console.error('Handoff init error:', err);
      return res.status(500).json({ success: false, error: 'Failed to initialize handoff session' });
    }
  });

  // 2. Poll Handoff Status (called by Android WebView)
  app.get('/api/auth/google/handoff/poll', (req, res) => {
    try {
      cleanupExpiredHandoffTickets();
      const ticketId = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
      if (!ticketId || !googleHandoffTickets.has(ticketId)) {
        return res.json({ success: false, status: 'expired', error: 'টিকেটের মেয়াদ শেষ হয়েছে বা টিকেটটি পাওয়া যায়নি।' });
      }

      const ticket = googleHandoffTickets.get(ticketId)!;
      if (ticket.expiresAt < Date.now()) {
        googleHandoffTickets.delete(ticketId);
        return res.json({ success: false, status: 'expired', error: 'টিকেটের মেয়াদ শেষ হয়েছে।' });
      }

      if (ticket.status === 'completed') {
        return res.json({
          success: true,
          status: 'completed',
          authCode: ticket.authCode,
        });
      }

      if (ticket.requiresAccountLink) {
        return res.json({
          success: false,
          status: 'pending',
          requiresAccountLink: true,
          email: ticket.email,
        });
      }

      if (ticket.status === 'error') {
        return res.json({
          success: false,
          status: 'error',
          error: ticket.error || 'সাইন-ইন প্রক্রিয়ায় ত্রুটি ঘটেছে।',
        });
      }

      return res.json({ success: true, status: 'pending' });
    } catch (err: any) {
      return res.status(500).json({ success: false, status: 'error', error: 'Poll error' });
    }
  });

  // 3. Complete Handoff (called by external browser with verified Firebase ID token)
  app.post('/api/auth/google/handoff/complete', async (req, res) => {
    try {
      cleanupExpiredHandoffTickets();
      const { ticket: ticketId, idToken, existingPassword } = req.body || {};

      if (!ticketId || typeof ticketId !== 'string' || !googleHandoffTickets.has(ticketId)) {
        return res.status(400).json({ success: false, error: 'অবৈধ বা মেয়াদোত্তীর্ণ টিকেট।' });
      }

      const ticket = googleHandoffTickets.get(ticketId)!;
      if (ticket.expiresAt < Date.now()) {
        googleHandoffTickets.delete(ticketId);
        return res.status(400).json({ success: false, error: 'টিকেটের মেয়াদ শেষ হয়ে গেছে। আবার চেষ্টা করুন।' });
      }

      if (!idToken || typeof idToken !== 'string') {
        return res.status(400).json({ success: false, error: 'গুগল আইডি টোকেন অনুপস্থিত।' });
      }

      // Verify token outside lock
      let verifiedIdentity: { uid: string; email: string; name: string; avatar: string; emailVerified: boolean };
      try {
        verifiedIdentity = await verifyFirebaseIdToken(idToken);
      } catch (tokenErr: any) {
        ticket.status = 'error';
        ticket.error = 'টোকেন যাচাইকরণ ব্যর্থ হয়েছে।';
        return res.status(401).json({ success: false, error: 'টোকেন যাচাইকরণ ব্যর্থ হয়েছে।' });
      }

      const { uid: verifiedUid, email: verifiedEmail, name: verifiedName, avatar: verifiedAvatar } = verifiedIdentity;
      if (!verifiedEmail) {
        return res.status(400).json({ success: false, error: 'গুগল অ্যাকাউন্টে কোনো ইমেইল পাওয়া যায়নি।' });
      }

      // Pre-verify password outside lock if provided
      let preVerifiedPasswordHash: string | undefined = undefined;
      if (existingPassword && typeof existingPassword === 'string') {
        const preEmailUser = (dbMemory.users || []).find(
          (u) => u.email && u.email.toLowerCase() === verifiedEmail.toLowerCase()
        );
        if (preEmailUser && preEmailUser.passwordHash && preEmailUser.passwordHash !== 'GOOGLE_AUTH_EXTERNAL') {
          const ok = await verifyPasswordAsync(existingPassword, preEmailUser.passwordHash);
          if (!ok) {
            return res.status(401).json({
              success: false,
              requiresAccountLink: true,
              email: verifiedEmail,
              error: 'ভুল পাসওয়ার্ড!',
            });
          }
          preVerifiedPasswordHash = preEmailUser.passwordHash;
        }
      }

      const sessionToken = `usr_${crypto.randomBytes(32).toString('hex')}`;
      const now = Date.now();

      const { userResponse } = await executeNonFinancialMutation(
        ['users', 'sessions'],
        async () => {
          if (!Array.isArray(dbMemory.users)) dbMemory.users = [];

          const userByGoogleId = dbMemory.users.find(u => u.googleId === verifiedUid);
          const userByEmail = dbMemory.users.find(u => u.email && u.email.toLowerCase() === verifiedEmail.toLowerCase());

          let targetUser: DBUser;

          if (userByGoogleId) {
            targetUser = userByGoogleId;
            targetUser.lastLogin = now;
          } else if (userByEmail) {
            targetUser = userByEmail;

            if (targetUser.googleId && targetUser.googleId !== verifiedUid && !targetUser.googleId.startsWith('g_')) {
              ticket.status = 'error';
              ticket.error = 'এই ইমেইলটি অন্য একটি গুগল আইডির সাথে যুক্ত।';
              throw { status: 403, body: { success: false, error: 'এই ইমেইলটি অন্য একটি গুগল আইডির সাথে যুক্ত।' } };
            }

            const isPasswordAccount = targetUser.passwordHash && targetUser.passwordHash !== 'GOOGLE_AUTH_EXTERNAL';
            if (isPasswordAccount) {
              if (!existingPassword) {
                ticket.requiresAccountLink = true;
                ticket.email = verifiedEmail;
                ticket.pendingVerifiedUser = {
                  uid: verifiedUid,
                  email: verifiedEmail,
                  name: verifiedName,
                  avatar: verifiedAvatar,
                };
                throw {
                  status: 409,
                  body: {
                    success: false,
                    requiresAccountLink: true,
                    email: verifiedEmail,
                    error: 'এই ইমেইল দিয়ে ইতোমধ্যে একটি পাসওয়ার্ড অ্যাকাউন্ট রয়েছে। পাসওয়ার্ড দিন।',
                  },
                };
              }

              if (targetUser.passwordHash !== preVerifiedPasswordHash) {
                const isPasswordValid = await verifyPasswordAsync(existingPassword, targetUser.passwordHash);
                if (!isPasswordValid) {
                  throw {
                    status: 401,
                    body: {
                      success: false,
                      requiresAccountLink: true,
                      email: verifiedEmail,
                      error: 'ভুল পাসওয়ার্ড!',
                    },
                  };
                }
              }
            }

            targetUser.googleId = verifiedUid;
            targetUser.lastLogin = now;
          } else {
            const baseName = verifiedName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 15) || 'player';
            let candidateUsername = `${baseName}${Math.floor(100 + Math.random() * 899)}`;
            let attempts = 0;
            while (dbMemory.users.some(u => u.username.toLowerCase() === candidateUsername.toLowerCase()) && attempts < 10) {
              candidateUsername = `${baseName}${Math.floor(1000 + Math.random() * 8999)}`;
              attempts++;
            }

            const newUserId = `usr_g_${crypto.randomBytes(8).toString('hex')}`;
            targetUser = {
              id: newUserId,
              username: candidateUsername,
              email: verifiedEmail,
              passwordHash: 'GOOGLE_AUTH_EXTERNAL',
              googleId: verifiedUid,
              balance: 0,
              role: 'user',
              status: true,
              reseller: false,
              autoVouchers: false,
              referralRewardPaid: false,
              referralFirstDepositProcessed: false,
              createdAt: now,
              lastLogin: now,
            };
            dbMemory.users.push(targetUser);
          }

          const session: UserSession = {
            userId: targetUser.id,
            username: targetUser.username,
            createdAt: now,
            expiresAt: now + USER_SESSION_TTL_MS,
          };
          await registerSession(sessionToken, session, true);

          return {
            userResponse: {
              id: targetUser.id,
              username: targetUser.username,
              email: targetUser.email,
              phone: targetUser.phone,
              balance: updateUserBalanceCache(targetUser.id),
              diamondBalance: updateUserDiamondBalanceCache(targetUser.id),
              avatar: verifiedAvatar,
              freeFireUid: (targetUser as any).freeFireUid || '',
              freeFireIgn: (targetUser as any).freeFireIgn || '',
              createdAt: targetUser.createdAt,
            },
          };
        },
        () => {
          activeUserSessions.delete(sessionToken);
        },
        { mutex: balanceMutex }
      );

      // Generate single-use authorization exchange code only after persistence succeeded
      const authCode = crypto.randomBytes(32).toString('hex');
      ticket.status = 'completed';
      ticket.authCode = authCode;
      ticket.sessionToken = sessionToken;
      ticket.requiresAccountLink = false;
      ticket.userResponse = userResponse;

      return res.json({
        success: true,
        message: 'গুগল সাইন-ইন সফল হয়েছে!',
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      console.error('Complete handoff error:', err);
      return res.status(500).json({ success: false, error: 'সার্ভার প্রক্রিয়াকরণে ত্রুটি।' });
    }
  });

  // 3.5 Link Password via Handoff (called by Android WebView or client when ticket requires password linking)
  app.post('/api/auth/google/handoff/link-password', async (req, res) => {
    try {
      cleanupExpiredHandoffTickets();
      const { ticket: ticketId, password } = req.body || {};

      if (!ticketId || typeof ticketId !== 'string' || !googleHandoffTickets.has(ticketId)) {
        return res.status(400).json({ success: false, error: 'অবৈধ বা মেয়াদোত্তীর্ণ টিকেট।' });
      }

      const ticket = googleHandoffTickets.get(ticketId)!;
      if (ticket.expiresAt < Date.now()) {
        googleHandoffTickets.delete(ticketId);
        return res.status(400).json({ success: false, error: 'টিকেটের মেয়াদ শেষ হয়ে গেছে। আবার চেষ্টা করুন।' });
      }

      if (!ticket.requiresAccountLink || !ticket.email || !ticket.pendingVerifiedUser) {
        return res.status(400).json({ success: false, error: 'এই টিকেটে অ্যাকাউন্ট লিংকিং পেন্ডিং নেই।' });
      }

      if (!password || typeof password !== 'string') {
        return res.status(400).json({ success: false, error: 'পাসওয়ার্ড প্রদান করুন।' });
      }

      // Pre-verify password outside lock
      const preTargetUser = (dbMemory.users || []).find(u => u.email && u.email.toLowerCase() === ticket.email!.toLowerCase());
      if (!preTargetUser) {
        return res.status(404).json({ success: false, error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });
      }

      const isPreValid = await verifyPasswordAsync(password, preTargetUser.passwordHash);
      if (!isPreValid) {
        return res.status(401).json({ success: false, error: 'ভুল পাসওয়ার্ড! সঠিক পাসওয়ার্ড দিন।' });
      }
      const preVerifiedHash = preTargetUser.passwordHash;

      const sessionToken = `usr_${crypto.randomBytes(32).toString('hex')}`;
      const now = Date.now();

      const { userResponse } = await executeNonFinancialMutation(
        ['users', 'sessions'],
        async () => {
          if (!Array.isArray(dbMemory.users)) dbMemory.users = [];
          const targetUser = dbMemory.users.find(u => u.email && u.email.toLowerCase() === ticket.email!.toLowerCase());
          if (!targetUser) {
            throw { status: 404, body: { success: false, error: 'অ্যাকাউন্ট পাওয়া যায়নি।' } };
          }
          if (targetUser.passwordHash !== preVerifiedHash) {
            const isPasswordValid = await verifyPasswordAsync(password, targetUser.passwordHash);
            if (!isPasswordValid) {
              throw { status: 401, body: { success: false, error: 'ভুল পাসওয়ার্ড! সঠিক পাসওয়ার্ড দিন।' } };
            }
          }

          targetUser.googleId = ticket.pendingVerifiedUser!.uid;
          targetUser.lastLogin = now;

          const session: UserSession = {
            userId: targetUser.id,
            username: targetUser.username,
            createdAt: now,
            expiresAt: now + USER_SESSION_TTL_MS,
          };
          await registerSession(sessionToken, session, true);

          return {
            userResponse: {
              id: targetUser.id,
              username: targetUser.username,
              email: targetUser.email,
              phone: targetUser.phone,
              balance: updateUserBalanceCache(targetUser.id),
              diamondBalance: updateUserDiamondBalanceCache(targetUser.id),
              avatar: ticket.pendingVerifiedUser!.avatar,
              freeFireUid: (targetUser as any).freeFireUid || '',
              freeFireIgn: (targetUser as any).freeFireIgn || '',
              createdAt: targetUser.createdAt,
            },
          };
        },
        () => {
          activeUserSessions.delete(sessionToken);
        },
        { mutex: balanceMutex }
      );

      const authCode = crypto.randomBytes(32).toString('hex');
      ticket.status = 'completed';
      ticket.authCode = authCode;
      ticket.sessionToken = sessionToken;
      ticket.requiresAccountLink = false;
      ticket.userResponse = userResponse;

      return res.json({
        success: true,
        authCode,
        message: 'অ্যাকাউন্ট সফলভাবে লিংক করা হয়েছে!',
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      console.error('Handoff link password error:', err);
      return res.status(500).json({ success: false, error: 'সার্ভার প্রক্রিয়াকরণে ত্রুটি।' });
    }
  });

  // 4. Exchange Auth Code (called by Android WebView with ticket and authCode)
  app.post('/api/auth/google/handoff/exchange', (req, res) => {
    try {
      const { ticket: ticketId, authCode } = req.body || {};
      if (!ticketId || !authCode || typeof ticketId !== 'string' || typeof authCode !== 'string') {
        return res.status(400).json({ success: false, error: 'টিকেট এবং অথরাইজেশন কোড প্রদান করুন।' });
      }

      if (!googleHandoffTickets.has(ticketId)) {
        return res.status(400).json({ success: false, error: 'টিকেট পাওয়া যায়নি বা ইতিমধ্যে ব্যবহৃত হয়েছে।' });
      }

      const ticket = googleHandoffTickets.get(ticketId)!;
      if (ticket.status !== 'completed' || !ticket.authCode || !ticket.sessionToken) {
        return res.status(400).json({ success: false, error: 'টিকেট এখনও সম্পন্ন হয়নি।' });
      }

      // Timing-safe comparison of authCode
      const expectedBuf = Buffer.from(ticket.authCode, 'utf8');
      const actualBuf = Buffer.from(authCode, 'utf8');
      if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        return res.status(403).json({ success: false, error: 'ভুল অথরাইজেশন কোড।' });
      }

      // Consume ticket immediately to prevent replay
      const sessionToken = ticket.sessionToken;
      const userResponse = ticket.userResponse;
      googleHandoffTickets.delete(ticketId);

      setSessionCookie(req, res, sessionToken);

      return res.json({
        success: true,
        token: sessionToken,
        user: userResponse,
        message: 'গুগল সাইন-ইন সফল হয়েছে!',
      });
    } catch (err: any) {
      console.error('Handoff exchange error:', err);
      return res.status(500).json({ success: false, error: 'কোড বিনিময়ে ত্রুটি।' });
    }
  });

  // 6. Hardened Forgot Password & Reset Password (Zero OTP leak, Rate-limited, Hashed One-Time OTP)
  const forgotPasswordRateMap = new Map<string, { count: number; windowStart: number; lastRequestAt: number }>();
  const resetAttemptRateMap = new Map<string, { count: number; windowStart: number; blockedUntil: number }>();

  const hashResetOtp = (userId: string, otp: string): string =>
    crypto.createHash('sha256').update(`${userId}:${otp.trim()}`).digest('hex');

  const getOutboundEmailConfig = () => {
    const ms = dbMemory.settings?.mailSettings || {};
    const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
    const host = (process.env.SMTP_HOST || ms.smtpHostname || '').trim();
    const portNum = Number(process.env.SMTP_PORT || ms.smtpPort || 465);
    const user = (process.env.SMTP_USER || ms.smtpUsername || '').trim();
    const pass = (process.env.SMTP_PASS || ms.smtpPassword || '').trim();
    const from = (process.env.SMTP_FROM || ms.smtpFromAddress || user || 'noreply@bdesportsms.com').trim();
    const hasSmtp = Boolean(host && user && pass && Number.isFinite(portNum) && portNum > 0);
    return { resendApiKey, host, port: portNum, user, pass, from, hasSmtp, configured: Boolean(resendApiKey || hasSmtp) };
  };

  const sendSmtpEmailRaw = (cfg: { host: string; port: number; user: string; pass: string; from: string }, to: string, subject: string, textBody: string): Promise<void> => {
    return new Promise((resolve, reject) => {
      const useImplicitTls = cfg.port === 465;
      let socket: net.Socket | tls.TLSSocket = useImplicitTls
        ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
        : net.connect({ host: cfg.host, port: cfg.port });

      let buffer = '';
      let stage = 0;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { socket.destroy(); } catch {}
          reject(new Error('SMTP connection timeout'));
        }
      }, 10000);

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { socket.end(); } catch {}
        if (err) reject(err);
        else resolve();
      };

      const sendLine = (line: string) => {
        socket.write(`${line}\r\n`);
      };

      const attachListeners = (sock: net.Socket | tls.TLSSocket) => {
        sock.on('error', (err) => finish(err));
        sock.on('data', (chunk) => {
          buffer += chunk.toString('utf8');
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line || /^\d{3}-/.test(line)) continue;
            const code = Number(line.slice(0, 3));
            if (isNaN(code)) continue;
            if (stage === 0 && code === 220) {
              stage = 1;
              sendLine(`EHLO bdesportsms.local`);
            } else if (stage === 1 && code === 250) {
              if (!useImplicitTls) {
                stage = 10;
                sendLine('STARTTLS');
              } else {
                stage = 2;
                sendLine('AUTH LOGIN');
              }
            } else if (stage === 10 && code === 220) {
              const upgraded = tls.connect({ socket: sock, servername: cfg.host }, () => {
                stage = 11;
                sendLine(`EHLO bdesportsms.local`);
              });
              sock.removeAllListeners('data');
              sock.removeAllListeners('error');
              socket = upgraded;
              attachListeners(upgraded);
              break;
            } else if (stage === 11 && code === 250) {
              stage = 2;
              sendLine('AUTH LOGIN');
            } else if (stage === 2 && code === 334) {
              stage = 3;
              sendLine(Buffer.from(cfg.user, 'utf8').toString('base64'));
            } else if (stage === 3 && code === 334) {
              stage = 4;
              sendLine(Buffer.from(cfg.pass, 'utf8').toString('base64'));
            } else if (stage === 4 && code === 235) {
              stage = 5;
              sendLine(`MAIL FROM:<${cfg.from}>`);
            } else if (stage === 5 && code === 250) {
              stage = 6;
              sendLine(`RCPT TO:<${to}>`);
            } else if (stage === 6 && (code === 250 || code === 251)) {
              stage = 7;
              sendLine('DATA');
            } else if (stage === 7 && code === 354) {
              stage = 8;
              const msg = [
                `From: BD ESPORTS MS <${cfg.from}>`,
                `To: <${to}>`,
                `Subject: ${subject}`,
                `MIME-Version: 1.0`,
                `Content-Type: text/plain; charset=utf-8`,
                ``,
                textBody,
                `.`,
              ].join('\r\n');
              sendLine(msg);
            } else if (stage === 8 && code === 250) {
              stage = 9;
              sendLine('QUIT');
              finish();
              break;
            } else if (code >= 400) {
              finish(new Error(`SMTP error ${code}`));
              break;
            }
          }
        });
      };

      attachListeners(socket);
    });
  };

  const dispatchPasswordResetEmail = async (toEmail: string, username: string, otpCode: string): Promise<boolean> => {
    const cfg = getOutboundEmailConfig();
    if (!cfg.configured) return false;

    const subject = 'BD ESPORTS MS — Password Reset Code';
    const text = `Hello ${username},\n\nYour password reset verification code is: ${otpCode}\nThis code will expire in 10 minutes and can only be used once.\n\nIf you did not request a password reset, please ignore this email.\n\n— BD ESPORTS MS Security`;

    if (cfg.resendApiKey) {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: cfg.from,
          to: [toEmail],
          subject,
          text,
        }),
      });
      if (!resp.ok) {
        throw new Error(`Resend API error HTTP ${resp.status}`);
      }
      return true;
    }

    if (cfg.hasSmtp) {
      await sendSmtpEmailRaw(cfg, toEmail, subject, text);
      return true;
    }
    return false;
  };

  app.post('/api/auth/forgot-password', async (req, res) => {
    try {
      const { identifier } = req.body || {};
      if (!identifier || typeof identifier !== 'string' || identifier.trim().length < 2) {
        return res.status(400).json({ success: false, error: 'ইউজারনেম বা ইমেইল দিন।' });
      }

      const cleanIdentifier = identifier.trim().toLowerCase();
      const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'client').split(',')[0].trim();
      const now = Date.now();

      // Per-IP rate limit (max 5 requests per 15 mins)
      const ipRec = forgotPasswordRateMap.get(`ip:${clientIp}`);
      if (ipRec && now - ipRec.windowStart < 15 * 60 * 1000) {
        if (ipRec.count >= 5) {
          return res.status(429).json({
            success: false,
            error: 'অনেক বেশি পাসওয়ার্ড রিসেট অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে ১৫ মিনিট পর আবার চেষ্টা করুন।',
          });
        }
        ipRec.count += 1;
        ipRec.lastRequestAt = now;
      } else {
        forgotPasswordRateMap.set(`ip:${clientIp}`, { count: 1, windowStart: now, lastRequestAt: now });
      }

      // Per-identifier cooldown (60 seconds between requests)
      const idRec = forgotPasswordRateMap.get(`id:${cleanIdentifier}`);
      if (idRec && now - idRec.lastRequestAt < 60 * 1000) {
        return res.status(429).json({
          success: false,
          error: 'অনুগ্রহ করে ৬০ সেকেন্ড অপেক্ষা করে পুনরায় রিসেট কোড চান।',
        });
      }
      forgotPasswordRateMap.set(`id:${cleanIdentifier}`, {
        count: (idRec?.count || 0) + 1,
        windowStart: idRec?.windowStart || now,
        lastRequestAt: now,
      });

      const emailCfg = getOutboundEmailConfig();
      if (!emailCfg.configured && process.env.NODE_ENV !== 'test') {
        return res.status(503).json({
          success: false,
          error: 'পাসওয়ার্ড রিসেট ইমেইল সার্ভিস (SMTP) কনফিগার করা নেই। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন অথবা Google Sign-In ব্যবহার করুন।',
        });
      }

      const resetCode = crypto.randomInt(100000, 1000000).toString();
      const { userId, username, userEmail, issuedHash } = await executeNonFinancialMutation(
        ['users'],
        () => {
          const targetUser = (dbMemory.users || []).find(
            (u) =>
              u.username.toLowerCase() === cleanIdentifier ||
              (u.email && u.email.toLowerCase() === cleanIdentifier)
          );

          if (!targetUser || !targetUser.email) {
            throw {
              status: 200,
              body: { success: true, message: 'আপনার রেজিস্টার্ড ইমেইলে পাসওয়ার্ড রিসেট কোড পাঠানো হয়েছে।' },
            };
          }

          const codeHash = hashResetOtp(targetUser.id, resetCode);
          delete (targetUser as any).resetCode;
          (targetUser as any).resetCodeHash = codeHash;
          (targetUser as any).resetCodeExpires = now + 10 * 60 * 1000;
          (targetUser as any).resetCodeAttempts = 0;

          return {
            userId: targetUser.id,
            username: targetUser.username,
            userEmail: targetUser.email,
            issuedHash: codeHash,
          };
        },
        undefined,
        { mutex: balanceMutex }
      );

      if (process.env.NODE_ENV === 'test') {
        (globalThis as any).__bdLastTestResetOtp = {
          userId,
          identifier: cleanIdentifier,
          email: userEmail,
          code: resetCode,
        };
      }

      if (emailCfg.configured) {
        try {
          await dispatchPasswordResetEmail(userEmail, username, resetCode);
        } catch (mailErr) {
          console.error('[AUTH] Password reset email dispatch failed:', (mailErr as any)?.message || mailErr);
          await executeNonFinancialMutation(
            ['users'],
            () => {
              const liveUser = (dbMemory.users || []).find((u) => u.id === userId);
              if (!liveUser || (liveUser as any).resetCodeHash !== issuedHash) {
                throw { status: 200 };
              }
              delete (liveUser as any).resetCodeHash;
              delete (liveUser as any).resetCodeExpires;
              delete (liveUser as any).resetCodeAttempts;
            },
            undefined,
            { mutex: balanceMutex }
          ).catch(() => {});
          return res.status(502).json({
            success: false,
            error: 'ইমেইল পাঠাতে সমস্যা হয়েছে। অনুগ্রহ করে পরে আবার চেষ্টা করুন।',
          });
        }
      }

      return res.json({
        success: true,
        message: 'আপনার রেজিস্টার্ড ইমেইলে ৬ ডিজিটের পাসওয়ার্ড রিসেট কোড পাঠানো হয়েছে।',
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      return res.status(500).json({ success: false, error: 'সার্ভার ত্রুটি।' });
    }
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    try {
      const { identifier, resetCode, newPassword } = req.body || {};
      if (!identifier || !resetCode || !newPassword) {
        return res.status(400).json({ success: false, error: 'সবগুলো তথ্য প্রদান করুন।' });
      }
      if (typeof newPassword !== 'string' || newPassword.trim().length < 6 || newPassword.length > 128) {
        return res.status(400).json({ success: false, error: 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের এবং সর্বোচ্চ ১২৮ অক্ষরের মধ্যে হতে হবে।' });
      }
      const cleanOtp = String(resetCode).trim();
      if (!/^\d{6}$/.test(cleanOtp)) {
        return res.status(400).json({ success: false, error: '৬ ডিজিটের সঠিক রিসেট কোড প্রদান করুন।' });
      }

      const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'client').split(',')[0].trim();
      const now = Date.now();
      const ipRec = resetAttemptRateMap.get(clientIp);
      if (ipRec && ipRec.blockedUntil > now) {
        return res.status(429).json({
          success: false,
          error: 'অনেক বেশি ভুল রিসেট চেষ্টার কারণে সাময়িকভাবে ব্লক করা হয়েছে। অনুগ্রহ করে ১৫ মিনিট পর চেষ্টা করুন।',
        });
      }
      if (!ipRec || now - ipRec.windowStart > 15 * 60 * 1000) {
        resetAttemptRateMap.set(clientIp, { count: 1, windowStart: now, blockedUntil: 0 });
      } else {
        ipRec.count += 1;
        if (ipRec.count > 10) {
          ipRec.blockedUntil = now + 15 * 60 * 1000;
          return res.status(429).json({
            success: false,
            error: 'অনেক বেশি ভুল রিসেট চেষ্টার কারণে সাময়িকভাবে ব্লক করা হয়েছে। অনুগ্রহ করে ১৫ মিনিট পর চেষ্টা করুন।',
          });
        }
      }

      const cleanIdentifier = String(identifier).trim().toLowerCase();
      // Compute scrypt hash outside lock when user appears eligible
      const preUser = (dbMemory.users || []).find(
        (u) =>
          u.username.toLowerCase() === cleanIdentifier ||
          (u.email && u.email.toLowerCase() === cleanIdentifier)
      );
      if (!preUser || !(preUser as any).resetCodeHash || typeof (preUser as any).resetCodeExpires !== 'number' || (preUser as any).resetCodeExpires < now) {
        return res.status(400).json({ success: false, error: 'অকার্যকর বা মেয়াদোত্তীর্ণ রিসেট কোড!' });
      }
      const nextPasswordHash = await hashPasswordAsync(newPassword.trim());
      let affectedUserId: string | null = null;

      const outcome = await executeNonFinancialMutation(
        ['users', 'sessions'],
        () => {
          const targetUser = (dbMemory.users || []).find(
            (u) =>
              u.username.toLowerCase() === cleanIdentifier ||
              (u.email && u.email.toLowerCase() === cleanIdentifier)
          );

          const storedHash = targetUser ? (targetUser as any).resetCodeHash : undefined;
          const storedExpires = targetUser ? (targetUser as any).resetCodeExpires : undefined;
          if (!targetUser || !storedHash || typeof storedExpires !== 'number' || storedExpires < now) {
            throw { status: 400, body: { success: false, error: 'অকার্যকর বা মেয়াদোত্তীর্ণ রিসেট কোড!' } };
          }

          const currentAttempts = Number((targetUser as any).resetCodeAttempts || 0);
          if (currentAttempts >= 5) {
            delete (targetUser as any).resetCodeHash;
            delete (targetUser as any).resetCodeExpires;
            delete (targetUser as any).resetCodeAttempts;
            return {
              status: 429,
              body: {
                success: false,
                error: '৫ বার ভুল কোড দেওয়ায় রিসেট কোডটি বাতিল করা হয়েছে। অনুগ্রহ করে নতুন কোড চান।',
              },
            };
          }

          let codeMatches = false;
          try {
            const providedBuf = Buffer.from(hashResetOtp(targetUser.id, cleanOtp), 'hex');
            const storedBuf = Buffer.from(storedHash, 'hex');
            codeMatches = providedBuf.length === storedBuf.length && crypto.timingSafeEqual(providedBuf, storedBuf);
          } catch {
            codeMatches = false;
          }

          if (!codeMatches) {
            const nextAttempts = currentAttempts + 1;
            (targetUser as any).resetCodeAttempts = nextAttempts;
            if (nextAttempts >= 5) {
              delete (targetUser as any).resetCodeHash;
              delete (targetUser as any).resetCodeExpires;
              delete (targetUser as any).resetCodeAttempts;
            }
            return {
              status: nextAttempts >= 5 ? 429 : 400,
              body: {
                success: false,
                error:
                  nextAttempts >= 5
                    ? '৫ বার ভুল কোড দেওয়ায় রিসেট কোডটি বাতিল করা হয়েছে। অনুগ্রহ করে নতুন কোড চান।'
                    : 'অকার্যকর বা ভুল রিসেট কোড!',
              },
            };
          }

          affectedUserId = targetUser.id;
          targetUser.passwordHash = nextPasswordHash;
          delete (targetUser as any).resetCode;
          delete (targetUser as any).resetCodeHash;
          delete (targetUser as any).resetCodeExpires;
          delete (targetUser as any).resetCodeAttempts;

          if (Array.isArray(dbMemory.sessions)) {
            dbMemory.sessions = dbMemory.sessions.filter((s) => s.userId !== targetUser.id);
          }
          activeUserSessions.forEach((sess, tok) => {
            if (sess.userId === targetUser.id) activeUserSessions.delete(tok);
          });

          return {
            status: 200,
            body: {
              success: true,
              message: 'পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে। এখন নতুন পাসওয়ার্ড দিয়ে লগইন করুন।',
            },
          };
        },
        () => {
          if (affectedUserId && Array.isArray(dbMemory.sessions)) {
            const nowRestore = Date.now();
            dbMemory.sessions.forEach((s) => {
              if (s.userId === affectedUserId && s.expiresAt > nowRestore) {
                activeUserSessions.set(s.token, {
                  userId: s.userId,
                  username: s.username,
                  createdAt: s.createdAt,
                  expiresAt: s.expiresAt,
                });
              }
            });
          }
        },
        { mutex: balanceMutex }
      );

      return res.status(outcome.status).json(outcome.body);
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      return res.status(500).json({ success: false, error: 'সার্ভার ত্রুটি।' });
    }
  });

  // Anti-Hacking & Security Verification API (Role-aware Owner vs Moderator)
  app.post('/api/admin/verify-pin', async (req, res) => {
    const { pin } = req.body;
    const ip = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'client';
    const now = Date.now();

    try {
      const result = await executeNonFinancialMutation(
        ['securityState', 'adminSessions'],
        () => {
          if (!dbMemory.securityState) {
            dbMemory.securityState = { failedAttemptsCount: 0, lockoutUntilTime: 0, blockedAttacksCount: 0 };
          }

          if (now < dbMemory.securityState.lockoutUntilTime) {
            const remainingSeconds = Math.ceil((dbMemory.securityState.lockoutUntilTime - now) / 1000);
            throw {
              status: 403,
              body: {
                success: false,
                isLockedOut: true,
                remainingSeconds,
                message: `⛔ সিস্টেম সাময়িকভাবে লকড! ${remainingSeconds} সেকেন্ড পর আবার চেষ্টা করুন।`,
              },
            };
          }

          const currentOwnerPin = dbMemory.settings.adminPin || '7788';
          const currentModPin = dbMemory.settings.moderatorPin || '1234';

          const isOwner = verifyPinSafe(pin, currentOwnerPin);
          const isMod = !isOwner && verifyPinSafe(pin, currentModPin);

          if (isOwner || isMod) {
            dbMemory.securityState.failedAttemptsCount = 0;
            dbMemory.securityState.lockoutUntilTime = 0;

            const role: 'owner' | 'moderator' = isOwner ? 'owner' : 'moderator';
            const token = crypto.randomBytes(32).toString('hex');

            if (!dbMemory.adminSessions) dbMemory.adminSessions = [];
            dbMemory.adminSessions.push({
              token,
              role,
              createdAt: now,
              expiresAt: now + ADMIN_SESSION_TTL_MS,
            });

            return {
              outcome: 'success' as const,
              token,
              role,
              isOwner,
            };
          } else {
            dbMemory.securityState.failedAttemptsCount++;
            dbMemory.securityState.blockedAttacksCount++;

            let isLockedOut = false;
            let remainingSeconds = 0;

            if (dbMemory.securityState.failedAttemptsCount >= 5) {
              dbMemory.securityState.lockoutUntilTime = Date.now() + 15 * 60 * 1000;
              isLockedOut = true;
              remainingSeconds = 15 * 60;
              dbMemory.securityState.failedAttemptsCount = 0;
            }

            return {
              outcome: 'failed' as const,
              isLockedOut,
              remainingSeconds,
              failedAttemptsCount: dbMemory.securityState.failedAttemptsCount,
            };
          }
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      );

      if (result.outcome === 'success') {
        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/internal/session-sync', 'POST', {
            token: result.token,
            role: result.role,
            createdAt: now,
            expiresAt: now + ADMIN_SESSION_TTL_MS,
          });
        }

        securityLogs.unshift({
          id: `sec-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString('bn-BD'),
          type: 'AUTH_SUCCESS',
          details: `✅ সফল ${result.role === 'owner' ? 'অনার অ্যাডমিন' : 'সাব-অ্যাডমিন (মডারেটর)'} ভেরিফিকেশন সম্পন্ন হয়েছে।`,
          ip,
        });

        return res.json({
          success: true,
          isLockedOut: false,
          token: result.token,
          role: result.role,
          message: result.isOwner
            ? '🔓 অনার পিন সঠিক! ফুল কন্ট্রোল অ্যাডমিন প্যানেল আনলক করা হয়েছে।'
            : '🛡️ সাব-অ্যাডমিন পিন সঠিক! ম্যাচ ও রুম ম্যানেজার আনলক করা হয়েছে।',
        });
      }

      if (result.isLockedOut) {
        securityLogs.unshift({
          id: `sec-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString('bn-BD'),
          type: 'BLOCKED_ATTEMPT',
          details: `🚨 ৫ বার ভুল পিন দেওয়ায় অ্যাডমিন প্যানেল ১৫ মিনিটের জন্য লক করা হয়েছে!`,
          ip,
        });
      } else {
        securityLogs.unshift({
          id: `sec-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString('bn-BD'),
          type: 'AUTH_FAILED',
          details: `❌ ভুল পিন দিয়ে প্রবেশের চেষ্টা সনাক্ত (চেষ্টা: ${result.failedAttemptsCount}/5)`,
          ip,
        });
      }

      return res.status(401).json({
        success: false,
        isLockedOut: result.isLockedOut,
        remainingSeconds: result.remainingSeconds,
        attemptsLeft: Math.max(0, 5 - result.failedAttemptsCount),
        message: result.isLockedOut
          ? '🚨 ৫ বার ভুল পিন দেওয়ায় ১৫ মিনিটের জন্য লকড!'
          : `❌ ভুল পিন! আর মাত্র ${5 - result.failedAttemptsCount} বার চেষ্টা করতে পারবেন।`,
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      console.error('[PERSISTENCE ERROR] Failed verify-pin:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  // Internal Peer Session Sync
  app.post('/api/internal/session-sync', ownerAuth, async (req, res) => {
    const session = req.body;
    if (!session || !session.token || !session.role) {
      return res.status(400).json({ success: false, error: 'Invalid session payload' });
    }
    try {
      await executeNonFinancialMutation(
        ['adminSessions'],
        () => {
          if (!dbMemory.adminSessions) dbMemory.adminSessions = [];
          dbMemory.adminSessions = dbMemory.adminSessions.filter(s => s.token !== session.token);
          dbMemory.adminSessions.push(session);
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      );
      res.json({ success: true });
    } catch (err) {
      console.error('[PERSISTENCE ERROR] Failed to persist internal session-sync:', err);
      res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  // Admin Logout Endpoint (Explicit session revocation + Admin notification token unbinding)
  app.post('/api/admin/logout', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      if (token) {
        const sessionHash = crypto.createHash('sha256').update(token).digest('hex').slice(0, 24);
        const releaseNfm = await nonFinancialMutationLock.lock();
        const releasePush = await pushRegistryLock.lock();
        let mutated = false;
        const prevAdminSessions = Array.isArray(dbMemory.adminSessions) ? JSON.parse(JSON.stringify(dbMemory.adminSessions)) : [];
        const prevFcmTokens = Array.isArray((dbMemory as any).fcmTokens) ? JSON.parse(JSON.stringify((dbMemory as any).fcmTokens)) : [];
        const prevPushSubs = Array.isArray((dbMemory as any).pushSubscriptions) ? JSON.parse(JSON.stringify((dbMemory as any).pushSubscriptions)) : [];
        try {
          if (dbMemory.adminSessions) {
            const nextSessions = dbMemory.adminSessions.filter(s => s.token !== token);
            if (nextSessions.length !== dbMemory.adminSessions.length) {
              dbMemory.adminSessions = nextSessions;
              mutated = true;
            }
          }
          if (Array.isArray((dbMemory as any).fcmTokens)) {
            const nextFcm = (dbMemory as any).fcmTokens.filter((t: any) => !t || t.adminSessionHash !== sessionHash);
            if (nextFcm.length !== (dbMemory as any).fcmTokens.length) {
              (dbMemory as any).fcmTokens = nextFcm;
              mutated = true;
            }
          }
          if (Array.isArray((dbMemory as any).pushSubscriptions)) {
            const nextSubs = (dbMemory as any).pushSubscriptions.filter((s: any) => !s || s.adminSessionHash !== sessionHash);
            if (nextSubs.length !== (dbMemory as any).pushSubscriptions.length) {
              (dbMemory as any).pushSubscriptions = nextSubs;
              mutated = true;
            }
          }

          if (mutated) {
            try {
              await saveDBAsync();
            } catch (err) {
              dbMemory.adminSessions = prevAdminSessions;
              (dbMemory as any).fcmTokens = prevFcmTokens;
              (dbMemory as any).pushSubscriptions = prevPushSubs;
              console.error('[PERSISTENCE ERROR] Failed to persist admin logout:', err);
              return res.status(500).json({ success: false, error: 'Database persistence failed' });
            }
          }
        } finally {
          releasePush();
          releaseNfm();
        }
        if (mutated && !isSyncOrigin(req)) {
          forwardToPeers('/api/admin/logout', 'POST', {});
        }
      }
    }
    res.json({ success: true, message: 'অ্যাডমিন সেশন সফলভাবে সমাপ্ত হয়েছে।' });
  });

  // Live Security Status Endpoint (Owner-Only)
  app.get('/api/admin/security-status', ownerAuth, (req, res) => {
    const now = Date.now();
    const state = dbMemory.securityState || { failedAttemptsCount: 0, lockoutUntilTime: 0, blockedAttacksCount: 0 };
    res.json({
      firewallActive: true,
      encryptionLevel: '256-Bit SSL/TLS Hardware Emulated',
      antiBruteForce: true,
      failedAttemptsCount: state.failedAttemptsCount,
      isLockedOut: now < state.lockoutUntilTime,
      remainingLockoutSeconds: Math.max(0, Math.ceil((state.lockoutUntilTime - now) / 1000)),
      blockedAttacksCount: state.blockedAttacksCount,
      logs: securityLogs.slice(0, 20),
    });
  });

  // ==========================================
  // Real Admin Users Management Endpoints
  // ==========================================
  app.get('/api/admin/users', adminAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const list = (dbMemory.users || []).map((u) => {
      const isOwnerOrAdmin = u.email === 'mdmobarokk308@gmail.com' || u.role === 'Admin';
      const balance = calculateUserBalance(u.id);
      const diamondBalance = calculateDiamondWalletBalance(u.id);
      return {
        id: u.id,
        name: (u as any).name || u.username || (u.email ? u.email.split('@')[0] : 'User'),
        role: isOwnerOrAdmin ? 'Admin' : 'User',
        email: u.email || '',
        phone: u.phone || '',
        supportPin: u.phone && u.phone.length >= 6 ? u.phone.slice(-6) : (u.id.replace(/\D/g, '').slice(-6) || '123456'),
        balance: typeof balance === 'number' ? balance : (u.balance || 0),
        diamondBalance: typeof diamondBalance === 'number' ? diamondBalance : (u.diamondBalance || 0),
        status: u.status !== false && !(u as any).isBanned,
        isBanned: Boolean((u as any).isBanned || u.status === false),
        banReason: (u as any).banReason || '',
        bannedAt: (u as any).bannedAt || undefined,
        bannedBy: (u as any).bannedBy || undefined,
        lastDeviceId: (u as any).lastDeviceId || undefined,
        reseller: Boolean(u.reseller),
        autoVouchers: Boolean((u as any).autoVouchers),
        createdAt: u.createdAt,
        lastLogin: u.lastLogin,
      };
    });
    return res.json(list);
  });

  app.post('/api/admin/users', ownerAuth, async (req, res) => {
    try {
      const { name, username, email, phone, role, balance, diamondBalance, status, reseller, password } = req.body || {};
      const targetUsername = String(username || name || '').trim();
      if (!targetUsername) {
        return res.status(400).json({ success: false, error: 'ইউজারনেম বা নাম প্রদান করুন।' });
      }
      const cleanEmail = email ? String(email).trim().toLowerCase() : '';
      const cleanPhone = phone ? String(phone).replace(/[^\d+]/g, '') : '';

      const newId = `usr_${crypto.randomBytes(8).toString('hex')}`;
      const now = Date.now();
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = password ? `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}` : 'MANUAL_ADMIN_CREATED';

      const newUser: any = {
        id: newId,
        username: targetUsername,
        email: cleanEmail,
        phone: cleanPhone,
        passwordHash,
        role: role === 'Admin' ? 'Admin' : 'User',
        status: status !== false,
        reseller: Boolean(reseller),
        balance: Number(balance) || 0,
        diamondBalance: Number(diamondBalance) || 0,
        createdAt: now,
        lastLogin: now,
      };

      const initTxnId = newUser.balance > 0 ? `TXN-INIT-${Date.now()}-${Math.floor(Math.random() * 1000)}` : null;
      const initDiamondTxnId = newUser.diamondBalance > 0 ? `TXN-INITD-${Date.now()}-${Math.floor(Math.random() * 1000)}` : null;

      await executeNonFinancialMutation(
        ['users', 'transactions'],
        () => {
          if (!Array.isArray(dbMemory.users)) dbMemory.users = [];
          dbMemory.users.unshift(newUser);
          if (!Array.isArray(dbMemory.transactions)) dbMemory.transactions = [];

          if (initTxnId) {
            dbMemory.transactions.unshift({
              id: initTxnId,
              type: 'deposit',
              walletModule: 'tournament',
              amount: newUser.balance,
              userId: newUser.id,
              userPhone: newUser.phone,
              userName: newUser.username,
              status: 'approved',
              date: new Date().toLocaleString('bn-BD'),
              description: 'অ্যাডমিন কর্তৃক অ্যাকাউন্ট ওপেনিং ব্যালেন্স',
              method: 'Admin Manual',
            });
          }

          if (initDiamondTxnId) {
            dbMemory.transactions.unshift({
              id: initDiamondTxnId,
              type: 'deposit',
              walletModule: 'diamond',
              amount: newUser.diamondBalance,
              userId: newUser.id,
              userPhone: newUser.phone,
              userName: newUser.username,
              status: 'approved',
              date: new Date().toLocaleString('bn-BD'),
              description: 'অ্যাডমিন কর্তৃক ডায়মন্ড শপ ওয়ালেট ওপেনিং ব্যালেন্স',
              method: 'Admin Manual',
            });
          }

          updateUserBalanceCache(newUser.id);
        },
        undefined,
        { mutex: balanceMutex }
      );

      return res.status(201).json({
        success: true,
        user: {
          id: newUser.id,
          name: newUser.username,
          role: newUser.role,
          email: newUser.email,
          phone: newUser.phone,
          supportPin: newUser.phone ? newUser.phone.slice(-6) : '123456',
          balance: newUser.balance,
          diamondBalance: newUser.diamondBalance,
          status: newUser.status,
          reseller: newUser.reseller,
        },
      });
    } catch (err: any) {
      console.error('Create admin user error:', err);
      return res.status(500).json({ success: false, error: 'Failed to create user' });
    }
  });

  app.put('/api/admin/users/:id', ownerAuth, async (req, res) => {
    try {
      const targetId = req.params.id;
      const { name, username, email, phone, role, status, reseller, autoVouchers, balance, diamondBalance, password } = req.body || {};

      // Compute scrypt hash before acquiring balance lock
      let nextPasswordHash: string | null = null;
      if (password && typeof password === 'string' && password.trim().length >= 4) {
        const salt = crypto.randomBytes(16).toString('hex');
        nextPasswordHash = `${salt}:${crypto.scryptSync(password.trim(), salt, 64).toString('hex')}`;
      }

      const result = await withUserBalanceLock(targetId, async () => {
        const preUsers = Array.isArray(dbMemory.users) ? JSON.parse(JSON.stringify(dbMemory.users)) : [];
        const preTransactions = Array.isArray(dbMemory.transactions) ? JSON.parse(JSON.stringify(dbMemory.transactions)) : [];
        const preSessions = Array.isArray(dbMemory.sessions) ? JSON.parse(JSON.stringify(dbMemory.sessions)) : [];
        const revokedActiveSessions: Array<[string, UserSession]> = [];

        const targetUser = (dbMemory.users || []).find((u) => u.id === targetId);
        if (!targetUser) {
          throw { status: 404, message: 'ইউজার পাওয়া যায়নি।' };
        }

        if (name || username) {
          const val = String(name || username).trim();
          targetUser.username = val;
          (targetUser as any).name = val;
        }
        if (email !== undefined) targetUser.email = String(email).trim().toLowerCase();
        if (phone !== undefined) targetUser.phone = String(phone).replace(/[^\d+]/g, '');
        if (role !== undefined) (targetUser as any).role = role === 'Admin' ? 'Admin' : 'User';
        if (status !== undefined) {
          (targetUser as any).status = Boolean(status);
          if (!status) {
            (targetUser as any).isBanned = true;
            if (Array.isArray(dbMemory.sessions)) {
              dbMemory.sessions = dbMemory.sessions.filter((s) => s.userId !== targetId);
            }
            activeUserSessions.forEach((sess, tok) => {
              if (sess.userId === targetId) {
                revokedActiveSessions.push([tok, sess]);
                activeUserSessions.delete(tok);
              }
            });
          } else {
            (targetUser as any).isBanned = false;
          }
        }
        if (reseller !== undefined) (targetUser as any).reseller = Boolean(reseller);
        if (autoVouchers !== undefined) (targetUser as any).autoVouchers = Boolean(autoVouchers);
        if (nextPasswordHash) {
          targetUser.passwordHash = nextPasswordHash;
        }

        let createdAdjTxn: any = null;
        let createdDiamondAdjTxn: any = null;
        let latestBalance = updateUserBalanceCache(targetUser.id);
        let latestDiamondBalance = updateUserDiamondBalanceCache(targetUser.id);
        if (!Array.isArray(dbMemory.transactions)) dbMemory.transactions = [];

        if (typeof balance === 'number' && !isNaN(balance)) {
          const diff = balance - latestBalance;
          if (Math.abs(diff) >= 0.01) {
            const adjNow = Date.now();
            createdAdjTxn = {
              id: `TXN-ADJ-${adjNow}-${Math.floor(Math.random() * 1000)}`,
              type: diff > 0 ? 'deposit' : 'withdraw',
              walletModule: 'tournament',
              amount: Math.abs(diff),
              userId: targetUser.id,
              userPhone: targetUser.phone || '',
              userName: targetUser.username,
              status: 'approved',
              date: new Date(adjNow).toLocaleString('bn-BD'),
              createdAt: adjNow,
              updatedAt: adjNow,
              description: `অ্যাডমিন কর্তৃক টুর্নামেন্ট ব্যালেন্স সমন্বয় (${diff > 0 ? '+' : '-'}৳${Math.abs(diff)})`,
              method: 'Admin Adjust',
            };
            dbMemory.transactions.unshift(createdAdjTxn);
            latestBalance = updateUserBalanceCache(targetUser.id);
          }
        }
        if (typeof diamondBalance === 'number' && !isNaN(diamondBalance)) {
          const diffDiamond = diamondBalance - latestDiamondBalance;
          if (Math.abs(diffDiamond) >= 0.01) {
            const adjNow = Date.now();
            createdDiamondAdjTxn = {
              id: `TXN-ADJD-${adjNow}-${Math.floor(Math.random() * 1000)}`,
              type: diffDiamond > 0 ? 'deposit' : 'withdraw',
              walletModule: 'diamond',
              amount: Math.abs(diffDiamond),
              userId: targetUser.id,
              userPhone: targetUser.phone || '',
              userName: targetUser.username,
              status: 'approved',
              date: new Date(adjNow).toLocaleString('bn-BD'),
              createdAt: adjNow,
              updatedAt: adjNow,
              description: `অ্যাডমিন কর্তৃক ডায়মন্ড ওয়ালেট ব্যালেন্স সমন্বয় (${diffDiamond > 0 ? '+' : '-'}৳${Math.abs(diffDiamond)})`,
              method: 'Admin Adjust',
            };
            dbMemory.transactions.unshift(createdDiamondAdjTxn);
            latestDiamondBalance = updateUserDiamondBalanceCache(targetUser.id);
          }
        }

        try {
          await saveDBAsync();
        } catch (persistErr) {
          dbMemory.users = preUsers;
          dbMemory.transactions = preTransactions;
          dbMemory.sessions = preSessions;
          for (const [tok, sess] of revokedActiveSessions) {
            activeUserSessions.set(tok, sess);
          }
          updateUserBalanceCache(targetId);
          updateUserDiamondBalanceCache(targetId);
          throw persistErr;
        }

        return { latestBalance, latestDiamondBalance, createdAdjTxn, createdDiamondAdjTxn };
      });

      if (result.createdAdjTxn) {
        emitTransactionSseEvent('transaction_created', result.createdAdjTxn);
      }
      if (result.createdDiamondAdjTxn) {
        emitTransactionSseEvent('transaction_created', result.createdDiamondAdjTxn);
      }
      return res.json({
        success: true,
        balance: result.latestBalance,
        diamondBalance: result.latestDiamondBalance,
        ...(result.createdAdjTxn
          ? { transaction: result.createdAdjTxn }
          : result.createdDiamondAdjTxn
          ? { transaction: result.createdDiamondAdjTxn }
          : {}),
        message: 'ইউজার সফলভাবে আপডেট করা হয়েছে।',
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number') {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      console.error('Update admin user error:', err);
      return res.status(err?.status || 500).json({ success: false, error: 'Failed to update user' });
    }
  });

  // Dedicated Admin Ban User Endpoint with immediate session revocation and audit logging
  app.post('/api/admin/users/:id/ban', adminAuth, async (req, res) => {
    try {
      const targetId = req.params.id;
      const { reason, banDevice } = req.body || {};
      const adminRole = (req as any).admin?.role || (req as any).adminRole || 'moderator';
      const now = Date.now();
      const banReason = typeof reason === 'string' && reason.trim() ? reason.trim() : 'অ্যাডমিন কর্তৃক ব্যান';
      const revokedActiveSessions: Array<[string, UserSession]> = [];

      const bannedUserSnapshot = await executeNonFinancialMutation(
        ['users', 'sessions', 'bannedEmails', 'bannedDevices', 'adminAuditLogs'],
        () => {
          const targetUser = (dbMemory.users || []).find((u) => u.id === targetId);
          if (!targetUser) {
            throw { status: 404, message: 'ইউজার পাওয়া যায়নি।' };
          }

          targetUser.status = false;
          (targetUser as any).isBanned = true;
          (targetUser as any).banReason = banReason;
          (targetUser as any).bannedAt = now;
          (targetUser as any).bannedBy = adminRole;

          if (targetUser.email) {
            if (!Array.isArray((dbMemory as any).bannedEmails)) (dbMemory as any).bannedEmails = [];
            const cleanEmail = targetUser.email.toLowerCase().trim();
            if (!(dbMemory as any).bannedEmails.includes(cleanEmail)) {
              (dbMemory as any).bannedEmails.push(cleanEmail);
            }
          }

          if (banDevice && (targetUser as any).lastDeviceId) {
            if (!Array.isArray((dbMemory as any).bannedDevices)) (dbMemory as any).bannedDevices = [];
            const devId = (targetUser as any).lastDeviceId;
            if (!(dbMemory as any).bannedDevices.some((d: any) => (typeof d === 'string' ? d : d.id) === devId)) {
              (dbMemory as any).bannedDevices.push({
                id: devId,
                userId: targetUser.id,
                reason: banReason,
                bannedAt: now,
                bannedBy: adminRole,
              });
            }
          }

          activeUserSessions.forEach((sess, tok) => {
            if (sess.userId === targetId) {
              revokedActiveSessions.push([tok, sess]);
              activeUserSessions.delete(tok);
            }
          });
          if (Array.isArray(dbMemory.sessions)) {
            dbMemory.sessions = dbMemory.sessions.filter((s) => s.userId !== targetId);
          }

          if (!Array.isArray((dbMemory as any).adminAuditLogs)) (dbMemory as any).adminAuditLogs = [];
          const auditId = `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          (dbMemory as any).adminAuditLogs.unshift({
            id: auditId,
            action: 'BAN_USER',
            targetUserId: targetUser.id,
            targetUsername: targetUser.username,
            targetEmail: targetUser.email || '',
            reason: banReason,
            adminRole,
            timestamp: now,
            date: new Date().toLocaleString('bn-BD'),
          });

          return {
            id: targetUser.id,
            username: targetUser.username,
            isBanned: true,
            status: false,
            banReason,
            bannedAt: now,
          };
        },
        () => {
          for (const [tok, sess] of revokedActiveSessions) {
            activeUserSessions.set(tok, sess);
          }
        },
        { mutex: balanceMutex }
      );

      return res.json({
        success: true,
        message: `ইউজার ${bannedUserSnapshot.username} সফলভাবে ব্যান করা হয়েছে এবং সকল সেশন বাতিল করা হয়েছে।`,
        user: bannedUserSnapshot,
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number') {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      console.error('Ban user error:', err);
      return res.status(500).json({ success: false, error: 'ইউজার ব্যান করতে ব্যর্থ হয়েছে।' });
    }
  });

  // Dedicated Admin Unban User Endpoint
  app.post('/api/admin/users/:id/unban', adminAuth, async (req, res) => {
    try {
      const targetId = req.params.id;
      const adminRole = (req as any).admin?.role || (req as any).adminRole || 'moderator';
      const now = Date.now();

      const unbannedUserSnapshot = await executeNonFinancialMutation(
        ['users', 'bannedEmails', 'bannedDevices', 'adminAuditLogs'],
        () => {
          const targetUser = (dbMemory.users || []).find((u) => u.id === targetId);
          if (!targetUser) {
            throw { status: 404, message: 'ইউজার পাওয়া যায়নি।' };
          }

          targetUser.status = true;
          (targetUser as any).isBanned = false;
          (targetUser as any).unbannedAt = now;
          (targetUser as any).unbannedBy = adminRole;

          if (targetUser.email && Array.isArray((dbMemory as any).bannedEmails)) {
            const cleanEmail = targetUser.email.toLowerCase().trim();
            (dbMemory as any).bannedEmails = (dbMemory as any).bannedEmails.filter((e: string) => e !== cleanEmail);
          }

          if ((targetUser as any).lastDeviceId && Array.isArray((dbMemory as any).bannedDevices)) {
            const devId = (targetUser as any).lastDeviceId;
            (dbMemory as any).bannedDevices = (dbMemory as any).bannedDevices.filter((d: any) => (typeof d === 'string' ? d : d.id) !== devId);
          }

          if (!Array.isArray((dbMemory as any).adminAuditLogs)) (dbMemory as any).adminAuditLogs = [];
          const auditId = `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          (dbMemory as any).adminAuditLogs.unshift({
            id: auditId,
            action: 'UNBAN_USER',
            targetUserId: targetUser.id,
            targetUsername: targetUser.username,
            targetEmail: targetUser.email || '',
            adminRole,
            timestamp: now,
            date: new Date().toLocaleString('bn-BD'),
          });

          return {
            id: targetUser.id,
            username: targetUser.username,
            isBanned: false,
            status: true,
          };
        },
        undefined,
        { mutex: balanceMutex }
      );

      return res.json({
        success: true,
        message: `ইউজার ${unbannedUserSnapshot.username} সফলভাবে আনব্যান করা হয়েছে।`,
        user: unbannedUserSnapshot,
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number') {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      console.error('Unban user error:', err);
      return res.status(500).json({ success: false, error: 'ইউজার আনব্যান করতে ব্যর্থ হয়েছে।' });
    }
  });

  app.delete('/api/admin/users/:id', ownerAuth, async (req, res) => {
    try {
      const targetId = req.params.id;
      const revokedActiveSessions: Array<[string, UserSession]> = [];

      await executeNonFinancialMutation(
        ['users', 'sessions'],
        () => {
          dbMemory.users = (dbMemory.users || []).filter((u) => u.id !== targetId);
          if (Array.isArray(dbMemory.sessions)) {
            dbMemory.sessions = dbMemory.sessions.filter((s) => s.userId !== targetId);
          }
          activeUserSessions.forEach((sess, tok) => {
            if (sess.userId === targetId) {
              revokedActiveSessions.push([tok, sess]);
              activeUserSessions.delete(tok);
            }
          });
        },
        () => {
          for (const [tok, sess] of revokedActiveSessions) {
            activeUserSessions.set(tok, sess);
          }
        },
        { mutex: balanceMutex }
      );

      return res.json({ success: true, message: 'ইউজার সফলভাবে ডিলিট করা হয়েছে।' });
    } catch (err: any) {
      console.error('Delete admin user error:', err);
      return res.status(500).json({ success: false, error: 'Failed to delete user' });
    }
  });

  // Profile update endpoint for regular users
  app.put('/api/auth/profile', userAuth, async (req, res) => {
    try {
      const authUser = (req as any).user;
      const { email, phone, username, freeFireUid, freeFireIgn } = req.body || {};

      const updatedProfile = await executeNonFinancialMutation(
        ['users'],
        () => {
          const targetUser = (dbMemory.users || []).find((u) => u.id === authUser.userId);
          if (!targetUser) {
            throw { status: 404, message: 'ইউজার পাওয়া যায়নি।' };
          }
          if (email && typeof email === 'string' && email.includes('@')) {
            targetUser.email = email.trim().toLowerCase();
          }
          if (phone && typeof phone === 'string') {
            targetUser.phone = phone.trim();
          }
          if (username && typeof username === 'string' && username.trim().length >= 2) {
            targetUser.username = username.trim();
          }
          if (freeFireUid !== undefined) (targetUser as any).freeFireUid = String(freeFireUid).trim();
          if (freeFireIgn !== undefined) (targetUser as any).freeFireIgn = String(freeFireIgn).trim();

          return {
            id: targetUser.id,
            username: targetUser.username,
            email: targetUser.email,
            phone: targetUser.phone,
            freeFireUid: (targetUser as any).freeFireUid || '',
            freeFireIgn: (targetUser as any).freeFireIgn || '',
          };
        },
        undefined,
        { mutex: balanceMutex }
      );

      return res.json({
        success: true,
        user: updatedProfile,
      });
    } catch (err: any) {
      if (err && typeof err.status === 'number') {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      console.error('Profile update error:', err);
      return res.status(500).json({ success: false, error: 'Failed to update profile' });
    }
  });

  // Peer Cloud Instance Forwarder for Real-time Multi-Device Sync

  const isAuthorizedSyncRoute = (req: express.Request): boolean => {
    const path = req.path;
    const method = req.method;

    // Derived from forwardToPeers() callsites across server.ts
    if (method === 'POST') {
      return [
        '/api/settings',
        '/api/matches',
        '/api/transactions',
        '/api/fcm/token',
        '/api/push/subscribe',
        '/api/push/unsubscribe',
        '/api/notifications',
        '/api/notifications/clear',
        '/api/vouchers',
        '/api/banners',
        '/api/admin/logout',
        '/api/internal/redemption-result-sync',
        '/api/internal/cluster-lock',
        '/api/internal/cluster-unlock',
        '/api/internal/cluster-lock-renew',
        '/api/internal/session-sync',
        '/api/topup/packages',
        '/api/topup/order',
        '/api/topup/categories',
        '/api/topup/products',
        '/api/admin/users',
      ].includes(path) || path.endsWith('/join') || path.endsWith('/leave');
    }

    if (method === 'PUT') {
      return path.startsWith('/api/matches/') || 
             path.startsWith('/api/transactions/') || 
             path.startsWith('/api/banners/') ||
             path.startsWith('/api/topup/packages/') ||
             path.startsWith('/api/topup/categories/') ||
             path.startsWith('/api/topup/products/') ||
             path.startsWith('/api/admin/users/');
    }

    if (method === 'DELETE') {
      return path.startsWith('/api/matches/') || 
             path === '/api/fcm/token' ||
             path.startsWith('/api/fcm/token') ||
             path.startsWith('/api/notifications') || 
             path.startsWith('/api/vouchers/') || 
             path.startsWith('/api/banners/') ||
             path.startsWith('/api/topup/categories/') ||
             path.startsWith('/api/topup/products/') ||
             path.startsWith('/api/admin/users/');
    }

    return false;
  };

  const isSyncOrigin = (req: express.Request) => {
    const peerTokenHeader = req.headers['x-peer-token'];
    const peerSyncToken = getPeerSyncToken();
    if (!peerSyncToken || !peerTokenHeader || typeof peerTokenHeader !== 'string') return false;
    
    try {
      const buf1 = Buffer.from(peerSyncToken);
      const buf2 = Buffer.from(peerTokenHeader);
      if (buf1.length !== buf2.length) return false;
      return crypto.timingSafeEqual(buf1, buf2);
    } catch {
      return false;
    }
  };

  const forwardToPeers = (path: string, method: string, body?: any) => {
    if (isTestEnv && peerForwardListenerForTest) {
      try {
        peerForwardListenerForTest(
          path,
          method,
          body !== undefined ? JSON.parse(JSON.stringify(body)) : undefined
        );
      } catch {}
    }
    const peerSyncToken = getPeerSyncToken();
    if (!peerSyncToken || !PEER_TARGETS || PEER_TARGETS.length === 0) {
      return;
    }

    PEER_TARGETS.forEach(async (peerUrl) => {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3500);
        const response = await fetch(`${peerUrl}${path}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            'X-Peer-Token': peerSyncToken || '',
            'X-Sync-Forwarded': 'true',
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (!response.ok) {
          console.error(`[PEER SYNC ERROR] Peer ${peerUrl} rejected ${method} ${path} with status ${response.status}`);
        }
      } catch (err: any) {
        if (err.name === 'AbortError') {
          console.error(`[PEER SYNC ERROR] Peer ${peerUrl} timed out after 3.5s during ${method} ${path}`);
        } else {
          console.error(`[PEER SYNC ERROR] Failed to connect to peer ${peerUrl} for ${method} ${path}:`, err.message || 'Unknown error');
        }
      }
    });
  };

  const forwardToPeersAsync = async (path: string, method: string, body?: any, targetPeers?: string[]): Promise<{ success: boolean; acknowledgedPeers: number; failedPeers: number; errors: string[] }> => {
    const peersToSync = targetPeers || PEER_TARGETS;
    const peerSyncToken = getPeerSyncToken();
    if (!peerSyncToken || !peersToSync || peersToSync.length === 0) {
      return { success: true, acknowledgedPeers: 0, failedPeers: 0, errors: [] };
    }

    const errors: string[] = [];
    let acknowledgedPeers = 0;
    let failedPeers = 0;

    const results = await Promise.allSettled(
      peersToSync.map(async (peerUrl) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4000);
        try {
          const response = await fetch(`${peerUrl}${path}`, {
            method,
            headers: {
              'Content-Type': 'application/json',
              'X-Peer-Token': peerSyncToken || '',
              'X-Sync-Forwarded': 'true',
              'X-Node-Instance-ID': NODE_INSTANCE_ID,
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: controller.signal,
          });
          clearTimeout(timeoutId);

          if (response.ok) {
            const data = await response.json().catch(() => ({}));
            if (data && data.success === true) {
              return peerUrl;
            } else {
              throw new Error(`Peer ${peerUrl} responded with unsuccessful payload: ${JSON.stringify(data)}`);
            }
          } else {
            throw new Error(`Peer ${peerUrl} rejected ${method} ${path} with status ${response.status}`);
          }
        } catch (err: any) {
          clearTimeout(timeoutId);
          throw new Error(`Peer ${peerUrl} sync failed: ${err.message || 'Unknown error'}`);
        }
      })
    );

    for (const res of results) {
      if (res.status === 'fulfilled') {
        acknowledgedPeers++;
      } else {
        failedPeers++;
        errors.push(res.reason?.message || 'Unknown peer error');
      }
    }

    const overallSuccess = failedPeers === 0;
    return { success: overallSuccess, acknowledgedPeers, failedPeers, errors };
  };

  // Settings Endpoints (bKash, Nagad, Rocket numbers, apk link, notices - NEVER returns plaintext PINs)
  app.get('/api/settings', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const safeSettings = sanitizeSettingsForClient(dbMemory.settings);

    res.json({
      settings: safeSettings,
      notice: dbMemory.notice,
    });
  });

  app.post('/api/settings', ownerAuth, async (req, res) => {
    const { settings, notice } = req.body;
    try {
      const committed = await executeNonFinancialMutation(
        ['settings', 'notice'],
        () => {
          const prevSettings = JSON.parse(JSON.stringify(dbMemory.settings || {}));
          if (settings && typeof settings === 'object') {
            const incoming = { ...settings };
            // Preserve existing server PINs unless Owner explicitly provides a non-empty new PIN
            if (!incoming.adminPin || typeof incoming.adminPin !== 'string' || incoming.adminPin.trim().length < 4) {
              incoming.adminPin = prevSettings.adminPin || '7788';
            } else {
              incoming.adminPin = incoming.adminPin.trim();
            }
            if (!incoming.moderatorPin || typeof incoming.moderatorPin !== 'string' || incoming.moderatorPin.trim().length < 4) {
              incoming.moderatorPin = prevSettings.moderatorPin || '1234';
            } else {
              incoming.moderatorPin = incoming.moderatorPin.trim();
            }

            const DUMMY_NUMS = ['01712345678', '01812345678', '019999888775', '01700000000', '01777777777'];
            const paymentNumFields = [
              'bkashNumber',
              'nagadNumber',
              'rocketNumber',
              'upayNumber',
              'tournamentBkashNumber',
              'tournamentNagadNumber',
              'tournamentRocketNumber',
              'tournamentUpayNumber',
              'topupBkashNumber',
              'topupNagadNumber',
              'topupRocketNumber',
              'topupUpayNumber',
            ];
            for (const field of paymentNumFields) {
              if (incoming[field] !== undefined) {
                const trimmed = String(incoming[field] || '').trim();
                if (!trimmed || DUMMY_NUMS.includes(trimmed)) {
                  delete incoming[field];
                } else {
                  incoming[field] = trimmed;
                }
              }
            }

            if (incoming.tournamentBkashNumber && !incoming.bkashNumber) {
              incoming.bkashNumber = incoming.tournamentBkashNumber;
            } else if (incoming.bkashNumber && !incoming.tournamentBkashNumber) {
              incoming.tournamentBkashNumber = incoming.bkashNumber;
            }
            if (incoming.tournamentNagadNumber && !incoming.nagadNumber) {
              incoming.nagadNumber = incoming.tournamentNagadNumber;
            } else if (incoming.nagadNumber && !incoming.tournamentNagadNumber) {
              incoming.tournamentNagadNumber = incoming.nagadNumber;
            }
            if (incoming.tournamentRocketNumber && !incoming.rocketNumber) {
              incoming.rocketNumber = incoming.tournamentRocketNumber;
            } else if (incoming.rocketNumber && !incoming.tournamentRocketNumber) {
              incoming.tournamentRocketNumber = incoming.rocketNumber;
            }
            if (incoming.tournamentUpayNumber && !incoming.upayNumber) {
              incoming.upayNumber = incoming.tournamentUpayNumber;
            } else if (incoming.upayNumber && !incoming.tournamentUpayNumber) {
              incoming.tournamentUpayNumber = incoming.upayNumber;
            }

            if (incoming.apkDownloadUrl !== undefined) {
              incoming.apkDownloadUrl = getCleanApkDownloadUrl(incoming.apkDownloadUrl);
            }
            if (incoming.adminApkDownloadUrl !== undefined) {
              incoming.adminApkDownloadUrl = getCleanApkDownloadUrl(incoming.adminApkDownloadUrl);
            }
            if (incoming.matchDurations !== undefined) {
              incoming.matchDurations = sanitizeMatchDurationsInput(incoming.matchDurations, prevSettings.matchDurations);
            }
            if (incoming.depositMode !== undefined) {
              incoming.depositMode = incoming.depositMode === 'instant' ? 'instant' : 'admin_review';
            }
            delete (incoming as any).mfsWebhookSecret;
            delete (incoming as any).firebaseServiceAccount;
            delete (incoming as any).firebase_service_account;
            delete (incoming as any).serviceAccount;
            delete (incoming as any).vapidPrivateKey;
            if (prevSettings.mfsWebhookSecret) {
              (incoming as any).mfsWebhookSecret = prevSettings.mfsWebhookSecret;
            }
            if (prevSettings.firebaseServiceAccount) {
              (incoming as any).firebaseServiceAccount = prevSettings.firebaseServiceAccount;
            }
            if (incoming.generalSettings !== undefined) {
              if (incoming.generalSettings && typeof incoming.generalSettings === 'object') {
                const g = incoming.generalSettings;
                incoming.generalSettings = {
                  ...(prevSettings.generalSettings || {}),
                  ...(g.siteName !== undefined ? { siteName: String(g.siteName).slice(0, 120) } : {}),
                  ...(g.siteTitle !== undefined ? { siteTitle: String(g.siteTitle).slice(0, 180) } : {}),
                  ...(g.homePageTitle !== undefined ? { homePageTitle: String(g.homePageTitle).slice(0, 180) } : {}),
                  ...(g.paginatePerPage !== undefined ? { paginatePerPage: String(g.paginatePerPage).slice(0, 10) } : {}),
                  ...(g.currencyCode !== undefined ? { currencyCode: String(g.currencyCode).slice(0, 12) } : {}),
                  ...(g.currencySymbol !== undefined ? { currencySymbol: String(g.currencySymbol).slice(0, 8) } : {}),
                  ...(g.logoUrl !== undefined ? { logoUrl: String(g.logoUrl).slice(0, 500) } : {}),
                  ...(g.enablePWA !== undefined ? { enablePWA: Boolean(g.enablePWA) } : {}),
                };
              } else {
                incoming.generalSettings = prevSettings.generalSettings;
              }
            }
            if (incoming.seoSettings !== undefined) {
              if (incoming.seoSettings && typeof incoming.seoSettings === 'object') {
                const s = incoming.seoSettings;
                incoming.seoSettings = {
                  ...(prevSettings.seoSettings || {}),
                  ...(s.description !== undefined ? { description: String(s.description).slice(0, 600) } : {}),
                  ...(Array.isArray(s.keywords)
                    ? { keywords: s.keywords.map((k: any) => String(k).trim()).filter(Boolean).slice(0, 50) }
                    : {}),
                  ...(s.facebookOgImage !== undefined ? { facebookOgImage: String(s.facebookOgImage).slice(0, 500) } : {}),
                  ...(s.twitterOgImage !== undefined ? { twitterOgImage: String(s.twitterOgImage).slice(0, 500) } : {}),
                };
              } else {
                incoming.seoSettings = prevSettings.seoSettings;
              }
            }
            if (incoming.mailSettings !== undefined) {
              if (incoming.mailSettings && typeof incoming.mailSettings === 'object') {
                const m = incoming.mailSettings;
                const prevMail = prevSettings.mailSettings || {};
                const newSmtpPass =
                  typeof m.smtpPassword === 'string' && m.smtpPassword.trim().length > 0
                    ? m.smtpPassword
                    : prevMail.smtpPassword || '';
                incoming.mailSettings = {
                  smtpFromAddress: m.smtpFromAddress !== undefined ? String(m.smtpFromAddress).trim().slice(0, 180) : (prevMail.smtpFromAddress || ''),
                  smtpPort: m.smtpPort !== undefined ? String(m.smtpPort).trim().slice(0, 10) : (prevMail.smtpPort || ''),
                  smtpHostname: m.smtpHostname !== undefined ? String(m.smtpHostname).trim().slice(0, 180) : (prevMail.smtpHostname || ''),
                  smtpUsername: m.smtpUsername !== undefined ? String(m.smtpUsername).trim().slice(0, 180) : (prevMail.smtpUsername || ''),
                  ...(newSmtpPass ? { smtpPassword: newSmtpPass } : {}),
                };
              } else {
                incoming.mailSettings = prevSettings.mailSettings;
              }
            }
            dbMemory.settings = { ...dbMemory.settings, ...incoming };
          }
          if (notice) {
            dbMemory.notice = { ...dbMemory.notice, ...notice };
          }
          return {
            safeSettings: sanitizeSettingsForClient(dbMemory.settings),
            notice: dbMemory.notice,
          };
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      );

      emitSettingsSseEvent(committed.safeSettings, committed.notice);
      if (!isSyncOrigin(req)) {
        forwardToPeers('/api/settings', 'POST', req.body);
      }
      res.json({
        success: true,
        settings: committed.safeSettings,
        notice: committed.notice,
      });
    } catch (err) {
      console.error('[PERSISTENCE ERROR] Failed to persist settings update:', err);
      res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  // CMS Content Endpoints (Menus, Pages, Sliders, Popups)
  app.get('/api/cms', (req, res) => {
    const cms = dbMemory.cms || { menus: [], pages: [], sliders: [], popups: [] };
    return res.json({
      success: true,
      cms: {
        menus: Array.isArray(cms.menus) ? cms.menus : [],
        pages: Array.isArray(cms.pages) ? cms.pages : [],
        sliders: Array.isArray(cms.sliders) ? cms.sliders : [],
        popups: Array.isArray(cms.popups) ? cms.popups : [],
        updatedAt: cms.updatedAt,
      },
    });
  });

  app.post('/api/cms', ownerAuth, async (req, res) => {
    try {
      const payload = req.body?.cms && typeof req.body.cms === 'object' ? req.body.cms : req.body;
      if (!payload || typeof payload !== 'object') {
        return res.status(400).json({ success: false, error: 'Invalid CMS payload' });
      }
      const nextCms = await executeNonFinancialMutation(
        ['cms'],
        () => {
          const prevCms = dbMemory.cms || { menus: [], pages: [], sliders: [], popups: [] };
          const updatedCms = {
            menus: Array.isArray(payload.menus) ? payload.menus : prevCms.menus || [],
            pages: Array.isArray(payload.pages) ? payload.pages : prevCms.pages || [],
            sliders: Array.isArray(payload.sliders) ? payload.sliders : prevCms.sliders || [],
            popups: Array.isArray(payload.popups) ? payload.popups : prevCms.popups || [],
            updatedAt: Date.now(),
          };
          dbMemory.cms = updatedCms;
          return updatedCms;
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      );
      if (!isSyncOrigin(req)) {
        forwardToPeers('/api/cms', 'POST', { cms: nextCms });
      }
      return res.json({ success: true, cms: nextCms });
    } catch (err) {
      console.error('[CMS PERSISTENCE ERROR]:', err);
      return res.status(500).json({ success: false, error: 'Failed to persist CMS content' });
    }
  });

  // Matches Endpoints
  app.get('/api/matches', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    const userTokenHeader = typeof req.headers['x-user-token'] === 'string' ? req.headers['x-user-token'].trim() : null;
    const adminSession = token ? getActiveAdminSession(token) : null;
    const isPeer = isSyncOrigin(req);
    const isAdmin = Boolean(isPeer || adminSession);
    const authUser =
      resolveUserSessionFromToken(userTokenHeader) ||
      resolveUserSessionFromToken(token);
    const safeMatches = (dbMemory.matches || []).map((m: any) =>
      sanitizeMatchForCaller(m, {
        isAdmin,
        userId: authUser ? authUser.userId : null,
        username: authUser ? authUser.username : null,
      })
    );
    res.json(safeMatches);
  });

  const refreshUnfrozenAutoRulesSnapshot = (
    existingMatch: any,
    nextMatch: any,
    snapshotExplicitlyChanged: boolean
  ) => {
    if (!existingMatch || !existingMatch.rulesSnapshot) {
      return nextMatch;
    }

    const prevSnap = existingMatch.rulesSnapshot;
    const isFrozen =
      Boolean(prevSnap.frozen) ||
      existingMatch.status === 'ongoing' ||
      existingMatch.status === 'completed' ||
      existingMatch.status === 'cancelled';

    if (isFrozen) {
      return {
        ...nextMatch,
        rulesSnapshot: JSON.parse(JSON.stringify(prevSnap)),
      };
    }

    if (snapshotExplicitlyChanged) {
      return nextMatch;
    }

    const isExplicitCustom = Boolean((prevSnap as any).isCustomSnapshot) || Number(prevSnap.version || 1) > 1;
    if (isExplicitCustom) {
      return nextMatch;
    }

    const scoringOrPrizeChanged =
      Number(existingMatch.winPrize || 0) !== Number(nextMatch.winPrize || 0) ||
      Number(existingMatch.perKill || 0) !== Number(nextMatch.perKill || 0) ||
      String(existingMatch.category || '') !== String(nextMatch.category || '') ||
      String(existingMatch.entryType || '') !== String(nextMatch.entryType || '') ||
      JSON.stringify(existingMatch.customPositions || null) !== JSON.stringify(nextMatch.customPositions || null);

    if (!scoringOrPrizeChanged) {
      return nextMatch;
    }

    const refreshed = createDefaultRulesSnapshot(nextMatch);
    refreshed.version = Number(prevSnap.version || 1);
    refreshed.frozen = nextMatch.status === 'ongoing' || nextMatch.status === 'completed';
    if (!refreshed.frozen) {
      delete (refreshed as any).frozenAt;
    }
    return {
      ...nextMatch,
      rulesSnapshot: refreshed,
    };
  };

  const ensureDefaultRulesSnapshotIfNew = (existingMatch: any, nextMatch: any) => {
    if (existingMatch || !nextMatch || nextMatch.rulesSnapshot) {
      return nextMatch;
    }
    const snap = createDefaultRulesSnapshot(nextMatch);
    const isFrozen =
      nextMatch.status === 'ongoing' ||
      nextMatch.status === 'completed' ||
      nextMatch.status === 'cancelled';
    snap.frozen = isFrozen;
    if (isFrozen) {
      snap.frozenAt = snap.frozenAt || Date.now();
    } else {
      delete (snap as any).frozenAt;
    }
    return {
      ...nextMatch,
      rulesSnapshot: snap,
    };
  };

  app.post('/api/matches', adminAuth, async (req, res) => {
    const { match, matches } = req.body;
    const releaseLocal = await balanceMutex.lock();
    const lockId = match && match.id ? `match-lock-${match.id}` : 'match-lock-bulk';
    let clusterLock: AcquireClusterLockResult | null = null;
    let heartbeat: LockHeartbeatHandle | null = null;
    let postCommitLifecyclePushPayloads: any[] = [];

    try {
      clusterLock = await acquireClusterLock(lockId, 6000);
      const startWait = Date.now();
      while (!clusterLock.acquired && (Date.now() - startWait < 3000)) {
        await new Promise((resolve) => setTimeout(resolve, 50 + Math.floor(Math.random() * 50)));
        clusterLock = await acquireClusterLock(lockId, 6000);
      }
      if (!clusterLock.acquired) {
        return res.status(503).json({ success: false, error: 'Cluster lock busy for match update' });
      }
      heartbeat = startLockHeartbeat(lockId, 6000, 2000, clusterLock.grantedPeers);

      if (!dbMemory.deletedMatchIds) dbMemory.deletedMatchIds = [];

      const prevMatches = JSON.parse(JSON.stringify(dbMemory.matches || []));
      const prevDeletedMatchIds = [...dbMemory.deletedMatchIds];
      const prevAuditLogs = Array.isArray(dbMemory.tournamentAuditLogs) ? JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs)) : [];
      const prevNotifications = Array.isArray(dbMemory.notifications) ? JSON.parse(JSON.stringify(dbMemory.notifications)) : [];

      if (matches && Array.isArray(matches)) {
        // Unmark any incoming match IDs from deleted list
        const incomingIds = matches.map((m: any) => m?.id).filter(Boolean);
        dbMemory.deletedMatchIds = dbMemory.deletedMatchIds.filter((id) => !incomingIds.includes(id));
        dbMemory.matches = matches
          .map((m: any) => {
            if (!m || typeof m !== 'object') return null;
            const existingMatch = prevMatches.find((em: any) => em && m.id && em.id === m.id) || null;
            const hasExplicitJoinedPlayers = Array.isArray(m.joinedPlayers);
            const preservedJoinedPlayers = hasExplicitJoinedPlayers
              ? m.joinedPlayers
              : (existingMatch && Array.isArray(existingMatch.joinedPlayers)
                  ? JSON.parse(JSON.stringify(existingMatch.joinedPlayers))
                  : undefined);
            const mergedBulkInput = {
              ...m,
              ...(existingMatch && !m.rulesSnapshot && existingMatch.rulesSnapshot
                ? { rulesSnapshot: existingMatch.rulesSnapshot }
                : {}),
              ...(preservedJoinedPlayers !== undefined ? { joinedPlayers: preservedJoinedPlayers } : {}),
            };
            const cleanM = sanitizeMatch(mergedBulkInput);
            if (!cleanM) return null;
            cleanM.joined = Array.isArray(cleanM.joinedPlayers) ? cleanM.joinedPlayers.length : 0;
            const snapshotExplicitlyChanged = Boolean(
              m.rulesSnapshot &&
              JSON.stringify(m.rulesSnapshot) !== JSON.stringify(existingMatch?.rulesSnapshot)
            );
            const refreshedM = refreshUnfrozenAutoRulesSnapshot(existingMatch, cleanM, snapshotExplicitlyChanged);
            return ensureDefaultRulesSnapshotIfNew(existingMatch, refreshedM);
          })
          .filter(Boolean);
      } else if (match && match.id) {
        const existingIdx = (dbMemory.matches || []).findIndex((m) => m.id === match.id);
        const existingMatch = existingIdx >= 0 ? dbMemory.matches[existingIdx] : null;
        const mergedMatchInput = existingMatch
          ? {
              ...existingMatch,
              ...match,
              joinedPlayers: Array.isArray(match.joinedPlayers)
                ? match.joinedPlayers
                : (Array.isArray(existingMatch.joinedPlayers) ? existingMatch.joinedPlayers : []),
            }
          : match;
        const cleanMatch = sanitizeMatch(mergedMatchInput);
        if (!cleanMatch) return res.status(400).json({ error: 'Invalid match data' });
        cleanMatch.joined = Array.isArray(cleanMatch.joinedPlayers) ? cleanMatch.joinedPlayers.length : 0;
        const snapshotExplicitlyChanged = Boolean(
          match.rulesSnapshot &&
          JSON.stringify(match.rulesSnapshot) !== JSON.stringify(existingMatch?.rulesSnapshot)
        );
        const finalCleanMatch = ensureDefaultRulesSnapshotIfNew(
          existingMatch,
          refreshUnfrozenAutoRulesSnapshot(existingMatch, cleanMatch, snapshotExplicitlyChanged)
        );

        // Remove from deleted list if re-added or updated
        dbMemory.deletedMatchIds = dbMemory.deletedMatchIds.filter((id) => id !== finalCleanMatch.id);
        const idx = dbMemory.matches.findIndex((m) => m.id === finalCleanMatch.id);
        if (idx >= 0) {
          dbMemory.matches[idx] = finalCleanMatch;
        } else {
          dbMemory.matches.unshift(finalCleanMatch);
        }
      }

      try {
        heartbeat.checkLeaseOrThrow();
        const lcResult = await processMatchLifecycleTransitions(Date.now(), { skipSave: true, alreadyLocked: true });
        await saveDBAsync();
        postCommitLifecyclePushPayloads = lcResult.pendingPushPayloads || [];
        if (!isSyncOrigin(req)) {
          const forwardPayload =
            matches && Array.isArray(matches)
              ? { matches: dbMemory.matches }
              : match && match.id
              ? { match: dbMemory.matches.find((m) => m.id === match.id) || match }
              : req.body;
          forwardToPeers('/api/matches', 'POST', forwardPayload);
        }
        res.json({ success: true, matches: dbMemory.matches, deletedMatchIds: dbMemory.deletedMatchIds });
      } catch (err: any) {
        dbMemory.matches = prevMatches;
        dbMemory.deletedMatchIds = prevDeletedMatchIds;
        dbMemory.tournamentAuditLogs = prevAuditLogs;
        dbMemory.notifications = prevNotifications;
        console.error('[PERSISTENCE ERROR] Failed to persist match POST mutation:', err);
        const isLeaseErr = err && String(err.message || '').includes('LOCK_LEASE_LOST');
        res.status(isLeaseErr ? 503 : 500).json({ success: false, error: 'Database persistence failed' });
      }
    } finally {
      if (heartbeat) heartbeat.stop();
      if (clusterLock && clusterLock.acquired) {
        await releaseClusterLock(lockId, clusterLock.grantedPeers);
      }
      releaseLocal();
    }

    if (postCommitLifecyclePushPayloads.length > 0 && activeBroadcastPushFn && (!isTestEnv || process.env.ALLOW_TEST_PUSH_DISPATCH === 'true')) {
      for (const payload of postCommitLifecyclePushPayloads) {
        activeBroadcastPushFn(payload).catch(() => {});
      }
    }
  });

  app.put('/api/matches/:id', adminAuth, async (req, res) => {
    const { id } = req.params;
    const updated = req.body;
    if (!updated || typeof updated !== 'object' || Array.isArray(updated)) {
      return res.status(400).json({ error: 'Invalid match data' });
    }

    const releaseLocal = await balanceMutex.lock();
    const lockId = `match-lock-${id}`;
    let clusterLock: AcquireClusterLockResult | null = null;
    let heartbeat: LockHeartbeatHandle | null = null;

    let pendingRoomRevealNotif: any = null;
    let pendingRoomRevealJoinedUserIds: string[] = [];
    let postCommitLifecyclePushPayloads: any[] = [];
    try {
      clusterLock = await acquireClusterLock(lockId, 6000);
      const startWait = Date.now();
      while (!clusterLock.acquired && (Date.now() - startWait < 3000)) {
        await new Promise((resolve) => setTimeout(resolve, 50 + Math.floor(Math.random() * 50)));
        clusterLock = await acquireClusterLock(lockId, 6000);
      }
      if (!clusterLock.acquired) {
        return res.status(503).json({ success: false, error: 'Cluster lock busy for match update' });
      }
      heartbeat = startLockHeartbeat(lockId, 6000, 2000, clusterLock.grantedPeers);

      if (!dbMemory.deletedMatchIds) dbMemory.deletedMatchIds = [];

      const prevMatches = JSON.parse(JSON.stringify(dbMemory.matches || []));
      const prevDeletedMatchIds = [...dbMemory.deletedMatchIds];
      const prevNotifications = Array.isArray(dbMemory.notifications) ? JSON.parse(JSON.stringify(dbMemory.notifications)) : [];
      const prevAuditLogs = Array.isArray(dbMemory.tournamentAuditLogs) ? JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs)) : [];

      const idx = dbMemory.matches.findIndex((m) => m.id === id);
      const existingMatch = idx >= 0 ? dbMemory.matches[idx] : null;
      const mergedInput = existingMatch
        ? {
            ...existingMatch,
            ...updated,
            id,
            joinedPlayers: Array.isArray(updated.joinedPlayers)
              ? updated.joinedPlayers
              : (Array.isArray(existingMatch.joinedPlayers) ? existingMatch.joinedPlayers : []),
          }
        : { ...updated, id };

      const sanitizedUpdated = sanitizeMatch(mergedInput);
      if (!sanitizedUpdated) return res.status(400).json({ error: 'Invalid match data' });
      sanitizedUpdated.joined = Array.isArray(sanitizedUpdated.joinedPlayers) ? sanitizedUpdated.joinedPlayers.length : 0;

      const snapshotExplicitlyChanged = Boolean(
        updated.rulesSnapshot &&
        JSON.stringify(updated.rulesSnapshot) !== JSON.stringify(existingMatch?.rulesSnapshot)
      );
      const finalUpdated = ensureDefaultRulesSnapshotIfNew(
        existingMatch,
        refreshUnfrozenAutoRulesSnapshot(existingMatch, sanitizedUpdated, snapshotExplicitlyChanged)
      );

      dbMemory.deletedMatchIds = dbMemory.deletedMatchIds.filter((dId) => dId !== id);

      if (idx >= 0) {
        dbMemory.matches[idx] = { ...dbMemory.matches[idx], ...finalUpdated };
      } else {
        dbMemory.matches.unshift(finalUpdated);
      }

      let roomRevealNotif: any = null;
      const newRoomId = sanitizedUpdated.roomId ? String(sanitizedUpdated.roomId).trim() : '';
      const oldRoomId = existingMatch?.roomId ? String(existingMatch.roomId).trim() : '';
      if (newRoomId && newRoomId !== oldRoomId) {
        const roomNotifId = `NOTIF-ROOM-${id}-${newRoomId}`;
        roomRevealNotif = {
          id: roomNotifId,
          title: `🔑 রুম আইডি ও পাসওয়ার্ড দেওয়া হয়েছে! (${sanitizedUpdated.title})`,
          message: `"${sanitizedUpdated.title}" ম্যাচের Room ID: ${newRoomId}${sanitizedUpdated.roomPass ? ` | Pass: ${sanitizedUpdated.roomPass}` : ''} দেওয়া হয়েছে! এখনই My Matches থেকে গেমে জয়েন করুন।`,
          timestamp: 'just now',
          read: false,
          category: 'room',
          linkTab: 'my_matches',
          matchId: id,
        };
        if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
        dbMemory.notifications = dbMemory.notifications.filter((n: any) => n && n.id !== roomNotifId);
        dbMemory.notifications.unshift(roomRevealNotif);
        if (dbMemory.notifications.length > 50) {
          dbMemory.notifications = dbMemory.notifications.slice(0, 50);
        }
      }

      try {
        heartbeat.checkLeaseOrThrow();
        const lcResult = await processMatchLifecycleTransitions(Date.now(), { skipSave: true, alreadyLocked: true });
        await saveDBAsync();
        const savedMatch = dbMemory.matches.find((m) => m.id === id) || finalUpdated;
        if (!isSyncOrigin(req)) {
          forwardToPeers(`/api/matches/${id}`, 'PUT', savedMatch);
        }
        pendingRoomRevealNotif = roomRevealNotif;
        if (roomRevealNotif && Array.isArray(savedMatch?.joinedPlayers)) {
          pendingRoomRevealJoinedUserIds = Array.from(
            new Set(
              savedMatch.joinedPlayers
                .map((p: any) => (p && typeof p.userId === 'string' ? p.userId.trim() : ''))
                .filter((uid: string) => Boolean(uid) && !uid.startsWith('legacy:'))
            )
          );
        }
        postCommitLifecyclePushPayloads = lcResult.pendingPushPayloads || [];
        res.json({ success: true, match: savedMatch, matches: dbMemory.matches, notification: roomRevealNotif || undefined });
      } catch (err: any) {
        dbMemory.matches = prevMatches;
        dbMemory.deletedMatchIds = prevDeletedMatchIds;
        dbMemory.notifications = prevNotifications;
        dbMemory.tournamentAuditLogs = prevAuditLogs;
        console.error(`[PERSISTENCE ERROR] Failed to persist match PUT for id ${id}:`, err);
        const isLeaseErr = err && String(err.message || '').includes('LOCK_LEASE_LOST');
        res.status(isLeaseErr ? 503 : 500).json({ success: false, error: 'Database persistence failed' });
      }
    } finally {
      if (heartbeat) heartbeat.stop();
      if (clusterLock && clusterLock.acquired) {
        await releaseClusterLock(lockId, clusterLock.grantedPeers);
      }
      releaseLocal();
    }

    if (postCommitLifecyclePushPayloads.length > 0 && activeBroadcastPushFn && (!isTestEnv || process.env.ALLOW_TEST_PUSH_DISPATCH === 'true')) {
      for (const payload of postCommitLifecyclePushPayloads) {
        activeBroadcastPushFn(payload).catch(() => {});
      }
    }
    if (pendingRoomRevealNotif && pendingRoomRevealJoinedUserIds.length > 0 && (!isTestEnv || process.env.ALLOW_TEST_PUSH_DISPATCH === 'true')) {
      for (const joinedUid of pendingRoomRevealJoinedUserIds) {
        broadcastAllPush({
          title: pendingRoomRevealNotif.title,
          message: pendingRoomRevealNotif.message,
          linkTab: pendingRoomRevealNotif.linkTab,
          category: 'room',
          id: pendingRoomRevealNotif.id,
          userId: joinedUid,
        }).catch(() => {});
      }
    }
  });

  app.delete('/api/matches/:id', ownerAuth, async (req, res) => {
    const { id } = req.params;
    const releaseLocal = await balanceMutex.lock();
    const lockId = `match-lock-${id}`;
    let clusterLock: AcquireClusterLockResult | null = null;
    let heartbeat: LockHeartbeatHandle | null = null;

    try {
      clusterLock = await acquireClusterLock(lockId, 6000);
      const startWait = Date.now();
      while (!clusterLock.acquired && (Date.now() - startWait < 3000)) {
        await new Promise((resolve) => setTimeout(resolve, 50 + Math.floor(Math.random() * 50)));
        clusterLock = await acquireClusterLock(lockId, 6000);
      }
      if (!clusterLock.acquired) {
        return res.status(503).json({ success: false, error: 'Cluster lock busy for match deletion' });
      }
      heartbeat = startLockHeartbeat(lockId, 6000, 2000, clusterLock.grantedPeers);

      if (!dbMemory.deletedMatchIds) dbMemory.deletedMatchIds = [];

      const prevMatches = JSON.parse(JSON.stringify(dbMemory.matches || []));
      const prevDeletedMatchIds = [...dbMemory.deletedMatchIds];

      if (!dbMemory.deletedMatchIds.includes(id)) {
        dbMemory.deletedMatchIds.push(id);
      }
      dbMemory.matches = dbMemory.matches.filter((m) => m.id !== id);

      try {
        heartbeat.checkLeaseOrThrow();
        await saveDBAsync();
        if (!isSyncOrigin(req)) {
          forwardToPeers(`/api/matches/${id}`, 'DELETE');
        }
        res.json({ success: true, matches: dbMemory.matches, deletedMatchIds: dbMemory.deletedMatchIds });
      } catch (err: any) {
        dbMemory.matches = prevMatches;
        dbMemory.deletedMatchIds = prevDeletedMatchIds;
        console.error(`[PERSISTENCE ERROR] Failed to persist match DELETE for id ${id}:`, err);
        const isLeaseErr = err && String(err.message || '').includes('LOCK_LEASE_LOST');
        res.status(isLeaseErr ? 503 : 500).json({ success: false, error: 'Database persistence failed' });
      }
    } finally {
      if (heartbeat) heartbeat.stop();
      if (clusterLock && clusterLock.acquired) {
        await releaseClusterLock(lockId, clusterLock.grantedPeers);
      }
      releaseLocal();
    }
  });

  // Authoritative Server-Side Match Join (Phase 2.1)
  app.post('/api/matches/:id/join', userAuth, async (req, res) => {
    const sessionUser = (req as any).user;
    if (!sessionUser || !sessionUser.userId || !sessionUser.username) {
      return res.status(401).json({ success: false, error: 'অননুমোদিত অ্যাক্সেস। অনুগ্রহ করে পুনরায় লগইন করুন।' });
    }

    const { id } = req.params;
    const { slot, inGameName, inGameUid, entryMode, inGameName2, player2Name, inGameUid2, player2Uid } = req.body || {};
    const isDuo = entryMode === 'Duo' || (typeof inGameName2 === 'string' && inGameName2.trim().length > 0) || (typeof player2Name === 'string' && player2Name.trim().length > 0);

    const cleanIgn = typeof inGameName === 'string' ? inGameName.trim() : '';
    const cleanIgn2 = isDuo ? (typeof inGameName2 === 'string' && inGameName2.trim() ? inGameName2.trim() : typeof player2Name === 'string' && player2Name.trim() ? player2Name.trim() : `${cleanIgn}_Friend`) : '';
    const cleanUid = (typeof inGameUid === 'string' && inGameUid.trim()) 
      ? inGameUid.trim() 
      : (sessionUser.freeFireUid && sessionUser.freeFireUid.trim())
        ? sessionUser.freeFireUid.trim()
        : `UID-${Date.now().toString().slice(-8)}`;
    const cleanUid2 = (typeof inGameUid2 === 'string' && inGameUid2.trim())
      ? inGameUid2.trim()
      : (typeof player2Uid === 'string' && player2Uid.trim())
        ? player2Uid.trim()
        : `UID-${(Date.now() + 1).toString().slice(-8)}`;

    if (!cleanIgn || cleanIgn.length < 2) {
      return res.status(400).json({ success: false, error: 'প্লেয়ার ১-এর ইন-গেম নাম (IGN) কমপক্ষে ২ অক্ষরের হতে হবে।' });
    }
    if (isDuo && (!cleanIgn2 || cleanIgn2.length < 2)) {
      return res.status(400).json({ success: false, error: 'প্লেয়ার ২-এর ইন-গেম নাম (IGN) কমপক্ষে ২ অক্ষরের হতে হবে।' });
    }

    try {
      const result = await executeFinancialMutation(sessionUser.userId, async () => {
        if (!Array.isArray(dbMemory.matches)) {
          dbMemory.matches = [];
        }

        const match = dbMemory.matches.find((m) => m.id === id);
        if (!match) {
          throw { status: 404, message: 'ম্যাচটি খুঁজে পাওয়া যায়নি।' };
        }

        // Check Match status
        if (match.status && match.status !== 'upcoming') {
          throw { status: 400, message: 'এই ম্যাচে জয়েন করার সময় শেষ হয়ে গেছে বা ম্যাচটি চলমান/সমাপ্ত।' };
        }

        if (!Array.isArray(match.joinedPlayers)) {
          match.joinedPlayers = [];
        }

        const totalSlots = Number(match.totalSlots) || 48;
        const requiredSlots = isDuo ? 2 : 1;
        if (match.joinedPlayers.length + requiredSlots > totalSlots) {
          throw { status: 400, message: isDuo ? 'ম্যাচটিতে Duo-এর জন্য পর্যাপ্ত খালি স্লট নেই।' : 'ম্যাচটির সকল স্লট ইতিমধ্যে পূর্ণ হয়ে গেছে।' };
        }

        // Determine Slot 1
        let slotNum = Number(slot);
        const occupied = new Set(match.joinedPlayers.map((p: any) => Number(p.slot)));
        if (!slotNum || isNaN(slotNum) || slotNum < 1 || occupied.has(slotNum) || slotNum > totalSlots) {
          for (let s = 1; s <= totalSlots; s++) {
            if (!occupied.has(s)) {
              slotNum = s;
              break;
            }
          }
        }

        if (occupied.has(slotNum)) {
          throw { status: 409, message: `স্লট #${slotNum} ইতিমধ্যে অন্য খেলোয়াড় বুক করেছেন। অনুগ্রহ করে অন্য স্লট বেছে নিন।` };
        }

        // Concurrency & Deduplication Checks:
        const userAlreadyJoined = match.joinedPlayers.some(
          (p: any) =>
            p.userId === sessionUser.userId ||
            (p.username && p.username.toLowerCase() === sessionUser.username.toLowerCase())
        );
        if (userAlreadyJoined) {
          throw { status: 409, message: 'আপনি ইতিমধ্যে এই ম্যাচে জয়েন করেছেন।' };
        }

        // Server-Side Authoritative Balance Verification
        const baseEntryFee = Number(match.entryFee) || 0;
        const totalEntryFee = isDuo ? (baseEntryFee * 2) : baseEntryFee;
        if (totalEntryFee > 0) {
          const userBalance = calculateUserBalance(sessionUser.userId);
          if (userBalance < totalEntryFee) {
            throw {
              status: 400,
              message: `অপর্যাপ্ত ব্যালেন্স! এই ম্যাচে ${isDuo ? 'ডুও (২ জন)' : 'সলো'} জয়েন ফি ৳${totalEntryFee} প্রয়োজন। আপনার বর্তমান ব্যালেন্স: ৳${userBalance}`,
            };
          }
        }

        // Server-side authoritative player construction
        const newPlayer = {
          slot: slotNum,
          userId: sessionUser.userId,
          username: sessionUser.username,
          ign: cleanIgn,
          uid: cleanUid,
          joinedAt: new Date().toISOString(),
        };
        match.joinedPlayers.push(newPlayer);
        occupied.add(slotNum);

        let newPlayer2: any = null;
        if (isDuo) {
          let slotNum2 = slotNum + 1;
          while (occupied.has(slotNum2) && slotNum2 <= totalSlots) {
            slotNum2++;
          }
          if (slotNum2 > totalSlots || occupied.has(slotNum2)) {
            for (let s = 1; s <= totalSlots; s++) {
              if (!occupied.has(s)) {
                slotNum2 = s;
                break;
              }
            }
          }
          newPlayer2 = {
            slot: slotNum2,
            userId: `${sessionUser.userId}-duo`,
            username: `${sessionUser.username} (Partner)`,
            ign: cleanIgn2,
            uid: cleanUid2,
            joinedAt: new Date().toISOString(),
          };
          match.joinedPlayers.push(newPlayer2);
          occupied.add(slotNum2);
        }

        match.joined = match.joinedPlayers.length;

        // Atomic entry fee deduction: Write a match_entry transaction
        if (totalEntryFee > 0) {
          const entryTxnId = `TXN-JOIN-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
          const entryTxn = {
            id: entryTxnId,
            type: 'match_entry',
            walletModule: 'tournament',
            amount: totalEntryFee,
            userId: sessionUser.userId,
            userPhone: (dbMemory.users || []).find((u) => u.id === sessionUser.userId)?.phone || '',
            userName: sessionUser.username,
            status: 'approved',
            date: new Date().toLocaleString('bn-BD'),
            description: `রেজিস্ট্রেশন ফি (${isDuo ? 'Duo - ২ জন' : 'Solo'}): ${match.title}`,
            orderId: match.id,
          };
          if (!Array.isArray(dbMemory.transactions)) dbMemory.transactions = [];
          dbMemory.transactions.unshift(entryTxn);
        }

        const updatedBalance = updateUserBalanceCache(sessionUser.userId);

        const joinNotifId = `NOTIF-JOIN-${match.id}-${sessionUser.userId}-${slotNum}`;
        const joinNotif = {
          id: joinNotifId,
          userId: sessionUser.userId,
          matchId: match.id,
          title: isDuo ? `🎮 Duo ম্যাচে জয়েন সফল হয়েছে!` : `🎮 ম্যাচে জয়েন সফল হয়েছে! (Slot #${slotNum})`,
          message: isDuo
            ? `আপনি "${match.title}" ম্যাচে Duo হিসেবে সফলভাবে জয়েন করেছেন (Player 1: ${cleanIgn}, Player 2: ${cleanIgn2}, মোট ফি: ৳${totalEntryFee})। সময়: ${match.scheduleTime || 'শীঘ্রই'}।`
            : `আপনি "${match.title}" ম্যাচে সফলভাবে জয়েন করেছেন (IGN: ${cleanIgn}, স্লট #${slotNum}${totalEntryFee > 0 ? `, ফি: ৳${totalEntryFee}` : ', ফ্রি ম্যাচ'})। সময়: ${match.scheduleTime || 'শীঘ্রই'}।`,
          timestamp: 'just now',
          read: false,
          category: 'match',
          linkTab: 'my_matches',
        };
        if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
        dbMemory.notifications = dbMemory.notifications.filter((n: any) => n && n.id !== joinNotifId);
        dbMemory.notifications.unshift(joinNotif);
        if (dbMemory.notifications.length > 50) {
          dbMemory.notifications = dbMemory.notifications.slice(0, 50);
        }

        return { match, newPlayer, joinNotif, balance: updatedBalance };
      }, `match-lock-${id}`);

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/matches/${id}/join`, 'POST', req.body);
      }

      if (result.joinNotif && process.env.NODE_ENV !== 'test') {
        broadcastAllPush({
          title: result.joinNotif.title,
          message: result.joinNotif.message,
          linkTab: result.joinNotif.linkTab,
          id: result.joinNotif.id,
          userId: sessionUser.userId,
        }).catch(() => {});
      }

      return res.status(200).json({
        success: true,
        message: `স্লট #${result.newPlayer?.slot || 1}-এ সফলভাবে জয়েন সম্পন্ন হয়েছে!`,
        match: sanitizeMatchForCaller(result.match, {
          isAdmin: false,
          userId: sessionUser.userId,
          username: sessionUser.username,
        }),
        joinedPlayer: result.newPlayer,
        notification: result.joinNotif,
        balance: result.balance,
      });
    } catch (err: any) {
      if (err && err.status) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      console.error('Match join error:', err);
      return res.status(500).json({ success: false, error: 'সার্ভার ত্রুটি, অনুগ্রহ করে পুনরায় চেষ্টা করুন।' });
    }
  });

  // Authoritative Server-Side Match Leave
  app.post('/api/matches/:id/leave', userAuth, async (req, res) => {
    const sessionUser = (req as any).user;
    if (!sessionUser || !sessionUser.userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const { id } = req.params;

    try {
      const result = await executeFinancialMutation(sessionUser.userId, async () => {
        const match = dbMemory.matches.find((m) => m.id === id);
        if (!match) {
          throw { status: 404, message: 'ম্যাচটি খুঁজে পাওয়া যায়নি।' };
        }

        if (match.status && match.status !== 'upcoming') {
          throw { status: 400, message: 'চলমান বা সমাপ্ত ম্যাচ থেকে লিভ নেওয়া সম্ভব নয়।' };
        }

        // Check if user is in the match
        const playerIndex = (match.joinedPlayers || []).findIndex((p: any) => p.userId === sessionUser.userId);
        if (playerIndex === -1) {
          throw { status: 400, message: 'আপনি এই ম্যাচে জয়েন করেননি।' };
        }

        // Remove player
        match.joinedPlayers.splice(playerIndex, 1);
        match.joined = match.joinedPlayers.length;

        // If entry fee > 0, submit a pending refund request
        const entryFee = Number(match.entryFee) || 0;
        if (entryFee > 0) {
          const refundTxnId = `TXN-REFUND-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
          const refundTxn = {
            id: refundTxnId,
            type: 'deposit',
            walletModule: 'tournament',
            amount: entryFee,
            userId: sessionUser.userId,
            userPhone: (dbMemory.users || []).find((u) => u.id === sessionUser.userId)?.phone || '',
            userName: sessionUser.username,
            status: 'pending', // Pending refund request for admin verification
            date: new Date().toLocaleString('bn-BD'),
            description: `Refund Request for cancelled match: ${match.title}`,
          };
          if (!Array.isArray(dbMemory.transactions)) dbMemory.transactions = [];
          dbMemory.transactions.unshift(refundTxn);
        }

        const leaveNotifId = `NOTIF-LEAVE-${match.id}-${sessionUser.userId}-${Date.now()}`;
        const leaveNotif = {
          id: leaveNotifId,
          userId: sessionUser.userId,
          matchId: match.id,
          title: `⚠️ ম্যাচ রেজিস্ট্রেশন বাতিল করা হয়েছে`,
          message: `আপনি "${match.title}" ম্যাচ থেকে লিভ নিয়েছেন।${entryFee > 0 ? ` এন্ট্রি ফি ৳${entryFee} রিফান্ড রিকোয়েস্ট হিসেবে ওয়ালেটে পেন্ডিং রয়েছে।` : ''}`,
          timestamp: 'just now',
          read: false,
          category: 'match',
          linkTab: 'my_matches',
        };
        if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
        dbMemory.notifications.unshift(leaveNotif);
        if (dbMemory.notifications.length > 50) {
          dbMemory.notifications = dbMemory.notifications.slice(0, 50);
        }

        return { match, leaveNotif };
      }, `match-lock-${id}`);

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/matches/${id}/leave`, 'POST', req.body);
      }

      if (result.leaveNotif && process.env.NODE_ENV !== 'test') {
        broadcastAllPush({
          title: result.leaveNotif.title,
          message: result.leaveNotif.message,
          linkTab: result.leaveNotif.linkTab,
          id: result.leaveNotif.id,
          userId: sessionUser.userId,
        }).catch(() => {});
      }

      return res.json({
        success: true,
        message: 'ম্যাচ রেজিস্ট্রেশন সফলভাবে বাতিল হয়েছে।',
        match: sanitizeMatchForCaller(result.match, {
          isAdmin: false,
          userId: sessionUser.userId,
          username: sessionUser.username,
        }),
        notification: result.leaveNotif,
      });
    } catch (err: any) {
      if (err && err.status) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      console.error('Match leave error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    }
  });

  // ============================================================================
  // TOURNAMENT RESULT ANALYSIS, EVIDENCE UPLOAD & SAFE PRIZE DISTRIBUTION (PHASE 3 & 4)
  // ============================================================================

  // 1. Get Match Rules Snapshot (Strictly Read-Only)
  app.get('/api/matches/:id/rules-snapshot', (req, res) => {
    const { id } = req.params;
    const match = (dbMemory.matches || []).find((m) => m.id === id);
    if (!match) return res.status(404).json({ success: false, error: 'Match not found' });

    const snapshot = match.rulesSnapshot || createDefaultRulesSnapshot(match);
    res.json({ success: true, snapshot });
  });

  // 2. Update Match Rules Snapshot (Admin only)
  app.put('/api/matches/:id/rules-snapshot', adminAuth, async (req, res) => {
    const { id } = req.params;
    const { snapshot } = req.body || {};
    if (!snapshot || typeof snapshot !== 'object') {
      return res.status(400).json({ success: false, error: 'Invalid rules snapshot payload' });
    }

    try {
      const updatedSnapshot = await executeNonFinancialMutation(
        ['matches', 'tournamentAuditLogs'],
        () => {
          const match = (dbMemory.matches || []).find((m) => m.id === id);
          if (!match) {
            throw Object.assign(new Error('Match not found'), { status: 404 });
          }
          if (match.status === 'ongoing' || match.status === 'completed' || match.rulesSnapshot?.frozen) {
            throw Object.assign(
              new Error('টুর্নামেন্ট ইতিমধ্যে শুরু বা সমাপ্ত হয়েছে। রুলস স্ন্যাপশট আর পরিবর্তনযোগ্য নয়।'),
              { status: 400 }
            );
          }

          const newVersion = (match.rulesSnapshot?.version || 1) + 1;
          match.rulesSnapshot = {
            ...snapshot,
            version: newVersion,
            frozen: false,
            isCustomSnapshot: true,
          };

          if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
          dbMemory.tournamentAuditLogs.unshift({
            id: `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            matchId: id,
            action: 'RULES_SNAPSHOT_UPDATED',
            performedBy: (req as any).admin?.username || 'admin',
            timestamp: Date.now(),
            details: { version: newVersion, mode: snapshot.mode, prizePositions: snapshot.prizePositions },
          });

          return match.rulesSnapshot;
        },
        undefined,
        { mutex: balanceMutex }
      );
      return res.json({ success: true, snapshot: updatedSnapshot });
    } catch (persistErr: any) {
      if (typeof persistErr?.status === 'number' && persistErr.status < 500) {
        return res.status(persistErr.status).json({ success: false, error: persistErr.message });
      }
      console.error('[PERSISTENCE ERROR] Failed to persist rules snapshot update:', persistErr);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  // Helper: Run Multi-Evidence AI Verification (Strictly Provisional)
  const runAiAnalysisForSubmission = async (
    match: any,
    submission: any,
    savedFiles: any[],
    effectiveIgn: string,
    effectiveUid: string
  ) => {
    const savedFilesCopy = Array.isArray(savedFiles) ? savedFiles.map((sf) => ({ ...sf })) : [];
    const primaryImage = savedFilesCopy.find((sf) => sf.mimeType.startsWith('image/')) || savedFilesCopy[0];
    if (!primaryImage) return;

    const matchId = String(match?.id || '');
    const submissionId = String(submission?.id || '');
    const submissionRefId = String(submission?.referenceId || submissionId);
    const matchTitleCopy = String(match?.title || matchId);
    const rulesSnapshotCopy = match?.rulesSnapshot ? JSON.parse(JSON.stringify(match.rulesSnapshot)) : undefined;
    const registeredPlayersCopy = Array.isArray(match?.joinedPlayers) ? JSON.parse(JSON.stringify(match.joinedPlayers)) : [];
    const playerClaimCopy = submission?.playerClaim ? JSON.parse(JSON.stringify(submission.playerClaim)) : undefined;

    try {
      const primaryBuf = fs.readFileSync(primaryImage.storagePath);
      const extraImages: Array<{ buffer: Buffer; mimeType: string }> = [];

      for (const sf of savedFilesCopy) {
        if (sf.fileId === primaryImage.fileId) continue;
        try {
          const sfBuf = fs.readFileSync(sf.storagePath);
          if (sf.mimeType.startsWith('image/')) {
            extraImages.push({ buffer: sfBuf, mimeType: sf.mimeType });
          } else if (sf.mimeType.startsWith('video/')) {
            const extraction = await extractFramesFromVideoBuffer(sfBuf);
            for (const fr of (extraction.frames || []).slice(0, 2)) {
              extraImages.push({ buffer: fr, mimeType: 'image/jpeg' });
            }
          }
        } catch {}
      }

      const aiResult = await analyzeTournamentEvidenceWithGemini(
        primaryBuf,
        primaryImage.mimeType,
        effectiveIgn,
        effectiveUid,
        rulesSnapshotCopy,
        {
          matchId,
          extraImages,
          registeredPlayers: registeredPlayersCopy,
          playerClaim: playerClaimCopy,
        }
      );

      const verification = verifyParticipantIdentity(
        effectiveUid,
        effectiveIgn,
        aiResult.extractedUid?.value,
        aiResult.extractedIgn?.value
      );

      if (verification.requiresAdminConfirmation) {
        if (!aiResult.riskFlags.includes('IDENTITY_UNVERIFIED_OR_MISMATCH')) {
          aiResult.riskFlags.push('IDENTITY_UNVERIFIED_OR_MISMATCH');
        }
        aiResult.suggestedStatus = 'NEEDS_ADMIN_REVIEW';
      }

      if (savedFilesCopy.some((sf) => sf.isDuplicateOtherUser)) {
        if (!aiResult.riskFlags.includes('DUPLICATE_EVIDENCE_ACROSS_PLAYERS')) {
          aiResult.riskFlags.push('DUPLICATE_EVIDENCE_ACROSS_PLAYERS');
        }
        aiResult.suggestedStatus = 'NEEDS_ADMIN_REVIEW';
      }

      if (savedFilesCopy.some((sf) => sf.isDuplicateFlag)) {
        if (!aiResult.riskFlags.includes('DUPLICATE_FILE_HASH_DETECTED')) {
          aiResult.riskFlags.push('DUPLICATE_FILE_HASH_DETECTED');
        }
        aiResult.suggestedStatus = 'NEEDS_ADMIN_REVIEW';
      }

      // Strictly keep AI output provisional — NEVER auto-approve or auto-finalize
      if (aiResult.suggestedStatus !== 'PROVISIONAL_RESULT') {
        aiResult.suggestedStatus = 'NEEDS_ADMIN_REVIEW';
      }

      let persistedAiNotif: any = null;
      const releaseAiLock = await balanceMutex.lock();
      try {
        const liveMatch = (dbMemory.matches || []).find((m) => m.id === matchId);
        const liveSubmission = (dbMemory.tournamentSubmissions || []).find((s) => s.id === submissionId && s.matchId === matchId);
        if (!liveMatch || !liveSubmission) {
          return;
        }

        // Preserve any concurrent authoritative admin/player transition (never regress finalized/approved/rejected/disputed)
        if (['ADMIN_APPROVED', 'FINALIZED', 'REJECTED', 'DISPUTED', 'NEEDS_MORE_EVIDENCE'].includes(liveSubmission.status)) {
          return;
        }

        const preMatches = Array.isArray(dbMemory.matches) ? JSON.parse(JSON.stringify(dbMemory.matches)) : [];
        const preSubmissions = Array.isArray(dbMemory.tournamentSubmissions) ? JSON.parse(JSON.stringify(dbMemory.tournamentSubmissions)) : [];
        const preAuditLogs = Array.isArray(dbMemory.tournamentAuditLogs) ? JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs)) : [];
        const preNotifications = Array.isArray(dbMemory.notifications) ? JSON.parse(JSON.stringify(dbMemory.notifications)) : [];

        liveSubmission.verification = verification;
        liveSubmission.aiAnalysis = aiResult;
        liveSubmission.status = aiResult.suggestedStatus;

        if (liveMatch.resultStatus !== 'FINALIZED') {
          liveMatch.resultStatus =
            aiResult.suggestedStatus === 'PROVISIONAL_RESULT'
              ? 'PROVISIONAL_RESULT'
              : 'NEEDS_ADMIN_REVIEW';
        }

        if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
        dbMemory.tournamentAuditLogs.unshift({
          id: `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          matchId,
          action: 'AI_ANALYSIS_COMPLETED',
          performedBy: 'GEMINI_AI_REFEREE',
          timestamp: Date.now(),
          details: {
            submissionId,
            status: aiResult.suggestedStatus,
            confidence: aiResult.overallConfidence,
            riskFlags: aiResult.riskFlags,
            suggestedScore: aiResult.suggestedScore,
            analyzedFileCount: aiResult.analyzedFileCount,
            verification,
          },
        });

        let aiNotif: any = null;
        if (liveSubmission.userId) {
          if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
          const aiNotifId = `NOTIF-AI-DONE-${matchId}-${submissionId}-${Date.now()}`;
          aiNotif = {
            id: aiNotifId,
            userId: liveSubmission.userId,
            matchId,
            title: `🤖 এআই প্রাথমিক যাচাই সম্পন্ন (${liveMatch.title || matchTitleCopy})`,
            message:
              aiResult.suggestedStatus === 'PROVISIONAL_RESULT'
                ? `আপনার জমার প্রাথমিক এআই যাচাই সম্পন্ন হয়েছে (Ref: ${liveSubmission.referenceId || submissionRefId})। এডমিন চূড়ান্ত অনুমোদন দিলে ফলাফল প্রকাশিত হবে।`
                : `আপনার জমাটি (${liveSubmission.referenceId || submissionRefId}) অতিরিক্ত যাচাইয়ের জন্য এডমিন রিভিউতে পাঠানো হয়েছে।`,
            timestamp: 'just now',
            read: false,
            category: 'match',
            linkTab: 'my_matches',
          };
          dbMemory.notifications.unshift(aiNotif);
          if (dbMemory.notifications.length > 50) {
            dbMemory.notifications = dbMemory.notifications.slice(0, 50);
          }
        }

        try {
          await saveDBAsync();
          persistedAiNotif = aiNotif ? { ...aiNotif, targetUserId: liveSubmission.userId } : null;
        } catch (saveErr) {
          dbMemory.matches = preMatches;
          dbMemory.tournamentSubmissions = preSubmissions;
          dbMemory.tournamentAuditLogs = preAuditLogs;
          dbMemory.notifications = preNotifications;
          console.error('[PERSISTENCE ERROR] Failed to persist AI analysis result:', saveErr);
          return;
        }
      } finally {
        releaseAiLock();
      }

      if (persistedAiNotif && activeBroadcastPushFn && (!isTestEnv || process.env.ALLOW_TEST_PUSH_DISPATCH === 'true')) {
        activeBroadcastPushFn({
          id: persistedAiNotif.id,
          title: persistedAiNotif.title,
          message: persistedAiNotif.message,
          linkTab: 'my_matches',
          userId: persistedAiNotif.targetUserId,
        }).catch(() => {});
      }
    } catch (aiErr) {
      console.error('[AI ASYNC ERROR]', aiErr);
      const releaseFallbackLock = await balanceMutex.lock();
      try {
        const liveMatch = (dbMemory.matches || []).find((m) => m.id === matchId);
        const liveSubmission = (dbMemory.tournamentSubmissions || []).find((s) => s.id === submissionId && s.matchId === matchId);
        if (!liveMatch || !liveSubmission) return;
        if (['ADMIN_APPROVED', 'FINALIZED', 'REJECTED', 'DISPUTED', 'NEEDS_MORE_EVIDENCE'].includes(liveSubmission.status)) {
          return;
        }

        const preMatches = Array.isArray(dbMemory.matches) ? JSON.parse(JSON.stringify(dbMemory.matches)) : [];
        const preSubmissions = Array.isArray(dbMemory.tournamentSubmissions) ? JSON.parse(JSON.stringify(dbMemory.tournamentSubmissions)) : [];

        liveSubmission.status = 'NEEDS_ADMIN_REVIEW';
        liveSubmission.verification = verifyParticipantIdentity(effectiveUid, effectiveIgn, null, null);
        if (liveMatch.resultStatus !== 'FINALIZED') {
          liveMatch.resultStatus = 'NEEDS_ADMIN_REVIEW';
        }
        try {
          await saveDBAsync();
        } catch (fallbackSaveErr) {
          dbMemory.matches = preMatches;
          dbMemory.tournamentSubmissions = preSubmissions;
          console.error('[PERSISTENCE ERROR] Failed to persist AI fallback review state:', fallbackSaveErr);
        }
      } finally {
        releaseFallbackLock();
      }
    }
  };

  // 3. User Evidence Upload (Participants only)
  app.post('/api/matches/:id/evidence', userAuth, async (req, res) => {
    const sessionUser = (req as any).user;
    const { id } = req.params;
    const { files, userIgn, userUid, playerClaim, submissionId: existingSubId, isAdditionalEvidence } = req.body || {};

    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ success: false, error: 'কমপক্ষে একটি স্ক্রিনশট বা ভিডিও ফাইল প্রদান করুন।' });
    }
    if (files.length > 5) {
      return res.status(400).json({ success: false, error: 'সর্বোচ্চ ৫টি ফাইল একসাথে আপলোড করা যাবে।' });
    }

    // Fast pre-check before touching disk (re-verified authoritatively inside balanceMutex below)
    const preMatch = (dbMemory.matches || []).find((m) => m.id === id);
    if (!preMatch) return res.status(404).json({ success: false, error: 'Match not found' });
    if (preMatch.status === 'cancelled' || preMatch.matchLifecycleStatus === 'CANCELLED') {
      return res.status(400).json({ success: false, error: 'বাতিলকৃত টুর্নামেন্টে প্রমাণ জমা নেওয়া সম্ভব নয়।' });
    }
    const preIsParticipant = Boolean(
      preMatch.joinedPlayers &&
      preMatch.joinedPlayers.some(
        (p: any) =>
          p.userId === sessionUser.userId ||
          (p.username && p.username.toLowerCase() === sessionUser.username.toLowerCase()) ||
          (sessionUser.freeFireUid && p.uid === sessionUser.freeFireUid)
      )
    );
    if (!preIsParticipant) {
      return res.status(403).json({ success: false, error: 'শুধুমাত্র এই টুর্নামেন্টের নিবন্ধিত খেলোয়াড়রা প্রমাণ আপলোড করতে পারবেন।' });
    }

    const savedFiles: any[] = [];
    const cleanupSavedEvidenceFiles = () => {
      for (const sf of savedFiles) {
        try {
          if (sf && sf.storagePath && fs.existsSync(sf.storagePath)) {
            fs.unlinkSync(sf.storagePath);
          }
        } catch {}
      }
    };

    try {
      for (const f of files) {
        if (!f.base64Data || !f.mimeType) continue;
        const buf = Buffer.from(f.base64Data, 'base64');
        const maxLimit = f.mimeType.startsWith('video/') ? 50 * 1024 * 1024 : 10 * 1024 * 1024;
        if (buf.length > maxLimit) {
          cleanupSavedEvidenceFiles();
          return res.status(400).json({ success: false, error: `ফাইল সাইজ সীমা অতিক্রম করেছে (${f.fileName})।` });
        }

        if (!validateFileSignature(buf, f.mimeType)) {
          cleanupSavedEvidenceFiles();
          return res.status(400).json({ success: false, error: `অবৈধ বা ক্ষতিগ্রস্ত ফাইল ফরম্যাট: ${f.fileName}। শুধুমাত্র আসল স্ক্রিনশট বা এমপি৪ ভিডিও গ্রহণযোগ্য।` });
        }

        const fileHash = calculateBufferSha256(buf);
        const fileId = `ev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
        const ext = f.mimeType === 'image/jpeg' ? '.jpg' : f.mimeType === 'image/png' ? '.png' : f.mimeType === 'image/webp' ? '.webp' : f.mimeType === 'video/mp4' ? '.mp4' : '.webm';
        ensureEvidenceStorageDir();
        const storagePath = path.join(EVIDENCE_STORAGE_DIR, `${fileId}${ext}`);
        fs.writeFileSync(storagePath, buf);

        savedFiles.push({
          fileId,
          originalName: String(f.fileName || 'evidence').replace(/[^a-zA-Z0-9._-]/g, '_'),
          mimeType: f.mimeType,
          sizeBytes: buf.length,
          fileHash,
          uploadedAt: Date.now(),
          storagePath,
          isDuplicateFlag: false,
          isDuplicateOtherUser: false,
        });
      }
    } catch (fileWriteErr) {
      cleanupSavedEvidenceFiles();
      console.error('[EVIDENCE FILE WRITE ERROR]', fileWriteErr);
      return res.status(500).json({ success: false, error: 'ফাইল সংরক্ষণে সমস্যা হয়েছে।' });
    }

    if (savedFiles.length === 0) {
      return res.status(400).json({ success: false, error: 'কোনো বৈধ ফাইল সংরক্ষণ করা যায়নি।' });
    }

    let persistenceSucceeded = false;
    let postCommitPushPayload: any = null;
    let postCommitLifecyclePushPayloads: any[] = [];
    let postCommitAiArgs: { matchCopy: any; subCopy: any; filesCopy: any[]; effectiveIgn: string; effectiveUid: string } | null = null;
    let responsePayload: any = null;

    const releaseLock = await balanceMutex.lock();
    try {
      const match = (dbMemory.matches || []).find((m) => m.id === id);
      if (!match) {
        return res.status(404).json({ success: false, error: 'Match not found' });
      }
      if (match.status === 'cancelled' || match.matchLifecycleStatus === 'CANCELLED') {
        return res.status(400).json({ success: false, error: 'বাতিলকৃত টুর্নামেন্টে প্রমাণ জমা নেওয়া সম্ভব নয়।' });
      }
      const isParticipant = Boolean(
        match.joinedPlayers &&
        match.joinedPlayers.some(
          (p: any) =>
            p.userId === sessionUser.userId ||
            (p.username && p.username.toLowerCase() === sessionUser.username.toLowerCase()) ||
            (sessionUser.freeFireUid && p.uid === sessionUser.freeFireUid)
        )
      );
      if (!isParticipant) {
        return res.status(403).json({ success: false, error: 'শুধুমাত্র এই টুর্নামেন্টের নিবন্ধিত খেলোয়াড়রা প্রমাণ আপলোড করতে পারবেন।' });
      }

      // Evaluate match lifecycle atomically under balanceMutex (alreadyLocked prevents deadlock & ensures rollback covers transitions if evidence save fails)
      const preMatches = Array.isArray(dbMemory.matches) ? JSON.parse(JSON.stringify(dbMemory.matches)) : [];
      const preSubmissions = Array.isArray(dbMemory.tournamentSubmissions) ? JSON.parse(JSON.stringify(dbMemory.tournamentSubmissions)) : [];
      const preAuditLogs = Array.isArray(dbMemory.tournamentAuditLogs) ? JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs)) : [];
      const preNotifications = Array.isArray(dbMemory.notifications) ? JSON.parse(JSON.stringify(dbMemory.notifications)) : [];

      try {
        const lifecycleResult = await processMatchLifecycleTransitions(Date.now(), { skipSave: true, alreadyLocked: true });
        postCommitLifecyclePushPayloads = lifecycleResult.pendingPushPayloads || [];

        const liveMatch = (dbMemory.matches || []).find((m) => m.id === id) || match;
        const existingSubForAdditional =
          existingSubId && isAdditionalEvidence
            ? (dbMemory.tournamentSubmissions || []).find(
                (s: any) => s.id === existingSubId && s.matchId === id && s.userId === sessionUser.userId
              )
            : null;
        const isAdminRequestedAdditional = Boolean(
          existingSubForAdditional &&
            (existingSubForAdditional.status === 'NEEDS_MORE_EVIDENCE' ||
              existingSubForAdditional.status === 'MORE_EVIDENCE_REQUIRED')
        );

        const lifecycle = getMatchLifecycleInfo(liveMatch, dbMemory.settings, Date.now());
        if (!isAdminRequestedAdditional) {
          if (lifecycle.isCompleted || liveMatch.resultStatus === 'FINALIZED' || liveMatch.status === 'completed') {
            dbMemory.matches = preMatches;
            dbMemory.tournamentSubmissions = preSubmissions;
            dbMemory.tournamentAuditLogs = preAuditLogs;
            dbMemory.notifications = preNotifications;
            return res.status(400).json({
              success: false,
              error: 'এই ম্যাচের ফলাফল ইতিমধ্যে চূড়ান্ত করা হয়েছে। নতুন প্রমাণ জমা দেওয়া সম্ভব নয়।',
            });
          }
          if (lifecycle.phase === 'UPCOMING') {
            dbMemory.matches = preMatches;
            dbMemory.tournamentSubmissions = preSubmissions;
            dbMemory.tournamentAuditLogs = preAuditLogs;
            dbMemory.notifications = preNotifications;
            return res.status(400).json({
              success: false,
              error: 'ম্যাচ এখনো শুরু হয়নি। ম্যাচ শুরু ও নির্ধারিত সময় শেষ হলে প্রমাণ জমা দেওয়া যাবে।',
            });
          }
          if (lifecycle.phase === 'STARTED') {
            dbMemory.matches = preMatches;
            dbMemory.tournamentSubmissions = preSubmissions;
            dbMemory.tournamentAuditLogs = preAuditLogs;
            dbMemory.notifications = preNotifications;
            return res.status(400).json({
              success: false,
              error: 'ম্যাচ এখনও চলমান রয়েছে। আনুমানিক সময় শেষ হয়ে Result Submission চালু হলে প্রমাণ জমা দিতে পারবেন।',
            });
          }
          if (lifecycle.phase === 'RESULT_SUBMISSION' && lifecycle.isDeadlineExpired) {
            dbMemory.matches = preMatches;
            dbMemory.tournamentSubmissions = preSubmissions;
            dbMemory.tournamentAuditLogs = preAuditLogs;
            dbMemory.notifications = preNotifications;
            return res.status(400).json({
              success: false,
              error: 'প্রমাণ জমা দেওয়ার নির্ধারিত সময়সীমা (Deadline) শেষ হয়ে গেছে।',
            });
          }
        }

        // Rate-limiting / debounce duplicate taps (3 seconds)
        const recentSub = (dbMemory.tournamentSubmissions || []).find(
          (s: any) => s.matchId === id && s.userId === sessionUser.userId && Date.now() - (s.submittedAt || 0) < 3000
        );
        if (recentSub) {
          dbMemory.matches = preMatches;
          dbMemory.tournamentSubmissions = preSubmissions;
          dbMemory.tournamentAuditLogs = preAuditLogs;
          dbMemory.notifications = preNotifications;
          return res.status(429).json({ success: false, error: 'অনুগ্রহ করে অপেক্ষা করুন, আপনার আগের অনুরোধটি প্রক্রিয়াধীন রয়েছে।' });
        }

        if (!Array.isArray(dbMemory.tournamentSubmissions)) dbMemory.tournamentSubmissions = [];

        // Compute duplicate hash flags against live tournamentSubmissions under lock
        for (const sf of savedFiles) {
          const matchingSubs = dbMemory.tournamentSubmissions.filter((sub: any) =>
            sub.matchId === id && (sub.files || []).some((existingFile: any) => existingFile.fileHash === sf.fileHash)
          );
          sf.isDuplicateOtherUser = matchingSubs.some((sub: any) => sub.userId !== sessionUser.userId);
          sf.isDuplicateFlag = matchingSubs.length > 0;
        }

        if (!liveMatch.rulesSnapshot) {
          liveMatch.rulesSnapshot = createDefaultRulesSnapshot(liveMatch);
        }
        liveMatch.rulesSnapshot.frozen = true;
        liveMatch.rulesSnapshot.frozenAt = liveMatch.rulesSnapshot.frozenAt || Date.now();

        const matchedParticipantRecord = (liveMatch.joinedPlayers || []).find(
          (p: any) =>
            p.userId === sessionUser.userId ||
            (p.username && p.username.toLowerCase() === sessionUser.username.toLowerCase())
        );
        const effectiveIgn = String(userIgn || matchedParticipantRecord?.ign || sessionUser.freeFireIgn || sessionUser.username || '').trim();
        const effectiveUid = String(userUid || matchedParticipantRecord?.uid || sessionUser.freeFireUid || '').trim();

        // Sanitize player claim fields (always marked unverified until AI and Admin review)
        let cleanPlayerClaim: any = undefined;
        if (playerClaim && typeof playerClaim === 'object') {
          cleanPlayerClaim = {
            claimedRank: playerClaim.claimedRank !== undefined && playerClaim.claimedRank !== '' ? Number(playerClaim.claimedRank) : undefined,
            claimedKills: playerClaim.claimedKills !== undefined && playerClaim.claimedKills !== '' ? Number(playerClaim.claimedKills) : undefined,
            claimedOutcome: playerClaim.claimedOutcome ? String(playerClaim.claimedOutcome) : undefined,
            claimedTeamSide: playerClaim.claimedTeamSide ? String(playerClaim.claimedTeamSide) : undefined,
            claimedWinner: playerClaim.claimedWinner !== undefined ? Boolean(playerClaim.claimedWinner) : undefined,
            notes: playerClaim.notes ? String(playerClaim.notes).slice(0, 300) : undefined,
            isClaimUnverified: true,
          };
        }

        if (existingSubForAdditional) {
          const prevSubFiles = Array.isArray(existingSubForAdditional.files) ? [...existingSubForAdditional.files] : [];
          const prevSubHistory = Array.isArray(existingSubForAdditional.history) ? [...existingSubForAdditional.history] : [];

          existingSubForAdditional.files = [...prevSubFiles, ...savedFiles];
          if (cleanPlayerClaim) {
            existingSubForAdditional.playerClaim = { ...(existingSubForAdditional.playerClaim || {}), ...cleanPlayerClaim };
          }
          existingSubForAdditional.updatedAt = Date.now();
          existingSubForAdditional.status = 'AI_ANALYSIS_PENDING';
          existingSubForAdditional.history = [...prevSubHistory, {
            action: 'ADDITIONAL_EVIDENCE_SUBMITTED',
            timestamp: Date.now(),
            fileCount: savedFiles.length,
            notes: cleanPlayerClaim?.notes || 'Additional evidence attached',
          }];

          if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
          dbMemory.tournamentAuditLogs.unshift({
            id: `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            matchId: id,
            action: 'ADDITIONAL_EVIDENCE_SUBMITTED',
            performedBy: sessionUser.username,
            timestamp: Date.now(),
            details: { submissionId: existingSubId, addedFilesCount: savedFiles.length, totalFiles: existingSubForAdditional.files.length },
          });

          await saveDBAsync();
          persistenceSucceeded = true;
          postCommitPushPayload = {
            id: `NOTIF-ADMIN-EVIDENCE-ADD-${id}-${existingSubId}-${Date.now()}`,
            title: `📸 অতিরিক্ত ম্যাচ প্রমাণ জমা হয়েছে (${liveMatch.title})`,
            message: `${effectiveIgn || sessionUser.username} নতুন ${savedFiles.length}টি প্রমাণ ফাইল জমা দিয়েছেন। রিভিউ অপেক্ষমাণ।`,
            linkTab: 'tournament_review',
            category: 'match',
            targetAudience: 'admin',
          };
          postCommitAiArgs = {
            matchCopy: JSON.parse(JSON.stringify(liveMatch)),
            subCopy: JSON.parse(JSON.stringify(existingSubForAdditional)),
            filesCopy: existingSubForAdditional.files.map((sf: any) => ({ ...sf })),
            effectiveIgn,
            effectiveUid,
          };
          responsePayload = {
            success: true,
            submission: existingSubForAdditional,
            referenceId: existingSubForAdditional.referenceId || existingSubForAdditional.id,
            message: 'অতিরিক্ত প্রমাণ সফলভাবে যোগ করা হয়েছে! এআই রেফারি পুনরায় যাচাই করছে...',
          };
        } else {
          const submissionId = `SUB-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const referenceId = `REF-${id.slice(-6).toUpperCase()}-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
          const initialVerification = verifyParticipantIdentity(effectiveUid, effectiveIgn, null, null);

          const newSubmission: any = {
            id: submissionId,
            referenceId,
            matchId: id,
            userId: sessionUser.userId,
            username: sessionUser.username,
            userIgn: effectiveIgn,
            userUid: effectiveUid,
            files: savedFiles,
            submittedAt: Date.now(),
            status: 'AI_ANALYSIS_PENDING',
            verification: initialVerification,
            playerClaim: cleanPlayerClaim,
            history: [
              {
                action: 'INITIAL_SUBMISSION',
                timestamp: Date.now(),
                fileCount: savedFiles.length,
                notes: cleanPlayerClaim?.notes || '',
              },
            ],
          };

          dbMemory.tournamentSubmissions.unshift(newSubmission);

          if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
          dbMemory.tournamentAuditLogs.unshift({
            id: `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            matchId: id,
            action: 'EVIDENCE_SUBMITTED',
            performedBy: sessionUser.username,
            timestamp: Date.now(),
            details: { submissionId, referenceId, fileCount: savedFiles.length, userIgn: effectiveIgn, userUid: effectiveUid, playerClaim: cleanPlayerClaim },
          });

          if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
          const rxNotifId = `NOTIF-EVIDENCE-RX-${id}-${submissionId}`;
          dbMemory.notifications.unshift({
            id: rxNotifId,
            userId: sessionUser.userId,
            matchId: id,
            title: `📥 প্রমাণ গ্রহণ করা হয়েছে (${referenceId})`,
            message: `"${liveMatch.title}" ম্যাচের জন্য আপনার ${savedFiles.length}টি প্রমাণ ফাইল জমা হয়েছে। এআই প্রাথমিক যাচাই শেষে এডমিন রিভিউ করবেন।`,
            timestamp: 'just now',
            read: false,
            category: 'match',
            linkTab: 'my_matches',
          });
          if (dbMemory.notifications.length > 50) {
            dbMemory.notifications = dbMemory.notifications.slice(0, 50);
          }

          await saveDBAsync();
          persistenceSucceeded = true;
          postCommitPushPayload = {
            id: `NOTIF-ADMIN-EVIDENCE-${id}-${submissionId}`,
            title: `📸 নতুন ম্যাচ প্রমাণ জমা হয়েছে (${liveMatch.title})`,
            message: `${effectiveIgn || sessionUser.username} (${referenceId}) ${savedFiles.length}টি প্রমাণ ফাইল জমা দিয়েছেন। রিভিউ অপেক্ষমাণ।`,
            linkTab: 'tournament_review',
            category: 'match',
            targetAudience: 'admin',
          };
          postCommitAiArgs = {
            matchCopy: JSON.parse(JSON.stringify(liveMatch)),
            subCopy: JSON.parse(JSON.stringify(newSubmission)),
            filesCopy: savedFiles.map((sf: any) => ({ ...sf })),
            effectiveIgn,
            effectiveUid,
          };
          responsePayload = { success: true, submission: newSubmission, referenceId };
        }
      } catch (persistErr) {
        dbMemory.matches = preMatches;
        dbMemory.tournamentSubmissions = preSubmissions;
        dbMemory.tournamentAuditLogs = preAuditLogs;
        dbMemory.notifications = preNotifications;
        console.error('[PERSISTENCE ERROR] Failed to persist submitted evidence:', persistErr);
        return res.status(500).json({ success: false, error: 'Database persistence failed' });
      }
    } finally {
      if (!persistenceSucceeded) {
        cleanupSavedEvidenceFiles();
      }
      releaseLock();
    }

    if (persistenceSucceeded && postCommitLifecyclePushPayloads.length > 0 && activeBroadcastPushFn && (!isTestEnv || process.env.ALLOW_TEST_PUSH_DISPATCH === 'true')) {
      for (const payload of postCommitLifecyclePushPayloads) {
        activeBroadcastPushFn(payload).catch(() => {});
      }
    }
    if (persistenceSucceeded && postCommitPushPayload) {
      void dispatchPushWithBoundedWait(postCommitPushPayload);
    }
    if (persistenceSucceeded && postCommitAiArgs) {
      void runAiAnalysisForSubmission(
        postCommitAiArgs.matchCopy,
        postCommitAiArgs.subCopy,
        postCommitAiArgs.filesCopy,
        postCommitAiArgs.effectiveIgn,
        postCommitAiArgs.effectiveUid
      );
    }

    return res.json(responsePayload);
  });

  // 4. Fetch Evidence for Match (User sees own; Admin sees all; enforces token expiry & non-banned)
  app.get('/api/matches/:id/evidence', async (req, res) => {
    const { id } = req.params;
    const authHeader = req.headers.authorization;
    let isAdmin = false;
    let currentUserId: string | null = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token && getActiveAdminSession(token)) {
        isAdmin = true;
      }
      const uSess = resolveUserSessionFromToken(token);
      if (uSess) {
        currentUserId = uSess.userId;
      }
    }

    if (!isAdmin && !currentUserId) {
      return res.status(401).json({ success: false, error: 'অননুমোদিত অ্যাক্সেস।' });
    }

    const allSubmissions = (dbMemory.tournamentSubmissions || []).filter((s) => s.matchId === id);
    const visibleSubmissions = isAdmin
      ? allSubmissions
      : allSubmissions.filter((s) => s.userId === currentUserId);

    res.json({ success: true, submissions: visibleSubmissions });
  });

  // 5. Private Evidence File Access (Hardened with session expiration, ban check, path safety & zero-cache headers)
  app.get('/api/evidence/file/:fileId', (req, res) => {
    const { fileId } = req.params;
    const authHeader = req.headers.authorization;
    let token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (!token && req.query.token) {
      token = String(req.query.token).trim();
    }

    let isAdmin = false;
    let currentUserId: string | null = null;

    if (token) {
      if (getActiveAdminSession(token)) {
        isAdmin = true;
      }
      const uSess = resolveUserSessionFromToken(token);
      if (uSess) {
        currentUserId = uSess.userId;
      }
    }

    if (!isAdmin && !currentUserId) {
      return res.status(401).json({ success: false, error: 'অননুমোদিত অ্যাক্সেস। অনুগ্রহ করে লগইন করুন।' });
    }

    const submission = (dbMemory.tournamentSubmissions || []).find((s) =>
      (s.files || []).some((f: any) => f.fileId === fileId)
    );

    if (!submission) {
      return res.status(404).json({ success: false, error: 'File not found' });
    }

    if (!isAdmin && submission.userId !== currentUserId) {
      return res.status(403).json({ success: false, error: 'অননুমোদিত অ্যাক্সেস।' });
    }

    const file = submission.files.find((f: any) => f.fileId === fileId);
    if (!file || !fs.existsSync(file.storagePath)) {
      return res.status(404).json({ success: false, error: 'Evidence file not found on disk' });
    }

    // Path Traversal Security: Confirm storage path stays within EVIDENCE_STORAGE_DIR
    const resolvedPath = path.resolve(file.storagePath);
    if (!resolvedPath.startsWith(EVIDENCE_STORAGE_DIR)) {
      return res.status(403).json({ success: false, error: 'Invalid file storage path' });
    }

    // Zero-Trust Privacy and Cache-Control Headers
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.sendFile(resolvedPath);
  });

  // 6. Admin Evidence Review Decision
  app.post('/api/matches/:id/evidence/:submissionId/review', adminAuth, async (req, res) => {
    const { id, submissionId } = req.params;
    const { decision, notes, overrideRank, overrideKills, overrideScore } = req.body || {};
    const trimmedNotes = String(notes || '').trim();

    // Invariant: Mandatory reasons for corrections, requesting more evidence, rejection, or disqualification
    const reasonsRequired = [
      'CORRECT',
      'RESULT_CORRECTION_REQUIRED',
      'REQUEST_MORE_EVIDENCE',
      'NEEDS_MORE_EVIDENCE',
      'REJECT',
      'DISQUALIFY_AFTER_MANUAL_REVIEW',
      'DISQUALIFIED_AFTER_REVIEW',
      'CONFIRMED_TOURNAMENT_RULE_VIOLATION',
    ];

    if (reasonsRequired.includes(decision) && !trimmedNotes) {
      return res.status(400).json({
        success: false,
        error: 'ফলাফল সংশোধন, অতিরিক্ত প্রমাণ তলব, বাতিল অথবা ডিসকোয়ালিফাই করার জন্য সুনির্দিষ্ট কারণ (Reason / Notes) প্রদান করা বাধ্যতামূলক।',
      });
    }

    const adminUser = (req as any).admin?.username || 'admin';

    try {
      const { committedSubmission, revNotif } = await executeNonFinancialMutation(
        ['tournamentSubmissions', 'matches', 'tournamentAuditLogs', 'notifications'],
        () => {
          if (!Array.isArray(dbMemory.tournamentSubmissions)) dbMemory.tournamentSubmissions = [];
          const submission = dbMemory.tournamentSubmissions.find((s) => s.id === submissionId && s.matchId === id);
          if (!submission) {
            throw { status: 404, body: { success: false, error: 'Submission not found' } };
          }

          submission.adminReview = {
            reviewedBy: adminUser,
            reviewedAt: Date.now(),
            decision,
            notes: trimmedNotes,
            overrideRank: overrideRank !== undefined && overrideRank !== '' ? Number(overrideRank) : undefined,
            overrideKills: overrideKills !== undefined && overrideKills !== '' ? Number(overrideKills) : undefined,
            overrideScore: overrideScore !== undefined && overrideScore !== '' ? Number(overrideScore) : undefined,
          };

          if (decision === 'APPROVE' || decision === 'CLEARED' || decision === 'CORRECT' || decision === 'RESULT_CORRECTION_REQUIRED') {
            submission.status = 'ADMIN_APPROVED';
          } else if (decision === 'REQUEST_MORE_EVIDENCE' || decision === 'NEEDS_MORE_EVIDENCE') {
            submission.status = 'NEEDS_MORE_EVIDENCE';
          } else if (
            decision === 'REJECT' ||
            decision === 'DISQUALIFY_AFTER_MANUAL_REVIEW' ||
            decision === 'DISQUALIFIED_AFTER_REVIEW' ||
            decision === 'CONFIRMED_TOURNAMENT_RULE_VIOLATION'
          ) {
            submission.status = 'REJECTED';
            if (
              decision === 'DISQUALIFY_AFTER_MANUAL_REVIEW' ||
              decision === 'DISQUALIFIED_AFTER_REVIEW' ||
              decision === 'CONFIRMED_TOURNAMENT_RULE_VIOLATION'
            ) {
              const targetMatch = (dbMemory.matches || []).find((m) => m.id === id);
              if (targetMatch) {
                if (!Array.isArray(targetMatch.disqualifiedPlayers)) targetMatch.disqualifiedPlayers = [];
                const disqKey = String(submission.userId || submission.userUid || submission.userIgn || submission.username).trim().toLowerCase();
                if (!targetMatch.disqualifiedPlayers.some((dq: any) => dq.key === disqKey)) {
                  targetMatch.disqualifiedPlayers.push({
                    key: disqKey,
                    userId: submission.userId,
                    username: submission.username,
                    ign: submission.userIgn,
                    uid: submission.userUid,
                    reason: trimmedNotes || 'Rule Violation / Hack',
                    disqualifiedBy: adminUser,
                    disqualifiedAt: Date.now(),
                  });
                }
              }
            }
          }

          if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
          const auditId = `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          dbMemory.tournamentAuditLogs.unshift({
            id: auditId,
            matchId: id,
            action: 'ADMIN_REVIEW_DECISION',
            performedBy: adminUser,
            timestamp: Date.now(),
            details: { submissionId, decision, notes, overrideRank, overrideKills, overrideScore },
          });

          let createdNotif: any = null;
          if (submission.userId) {
            const reviewMatch = (dbMemory.matches || []).find((m) => m.id === id);
            const reviewTitle = reviewMatch?.title || id;
            if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
            createdNotif = {
              id: `NOTIF-EV-REVIEW-${id}-${submissionId}-${Date.now()}`,
              userId: submission.userId,
              matchId: id,
              title:
                submission.status === 'ADMIN_APPROVED'
                  ? `✅ ফলাফল অনুমোদিত (${reviewTitle})`
                  : submission.status === 'NEEDS_MORE_EVIDENCE'
                  ? `⚠️ অতিরিক্ত প্রমাণ প্রয়োজন (${reviewTitle})`
                  : `❌ প্রমাণ বাতিল হয়েছে (${reviewTitle})`,
              message:
                trimmedNotes ||
                (submission.status === 'ADMIN_APPROVED'
                  ? `"${reviewTitle}" ম্যাচে আপনার জমা দেওয়া প্রমাণ এডমিন অনুমোদন করেছেন।`
                  : `"${reviewTitle}" ম্যাচে আপনার প্রমাণপত্রের স্ট্যাটাস: ${submission.status}`),
              timestamp: 'just now',
              read: false,
              category: 'match',
              linkTab: 'my_matches',
            };
            dbMemory.notifications.unshift(createdNotif);
            if (dbMemory.notifications.length > 50) {
              dbMemory.notifications = dbMemory.notifications.slice(0, 50);
            }
          }

          return {
            committedSubmission: JSON.parse(JSON.stringify(submission)),
            revNotif: createdNotif ? { ...createdNotif } : null,
          };
        },
        undefined,
        { mutex: balanceMutex }
      );

      if (revNotif) {
        void dispatchPushWithBoundedWait({
          id: revNotif.id,
          title: revNotif.title,
          message: revNotif.message,
          linkTab: 'my_matches',
          userId: revNotif.userId,
          targetAudience: 'user',
        });
      }

      return res.json({ success: true, submission: committedSubmission });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      console.error('[PERSISTENCE ERROR] Failed to persist admin evidence review:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  // 7. Participant Evidence Dispute / Appeal
  app.post('/api/matches/:id/evidence/:submissionId/dispute', userAuth, async (req, res) => {
    const sessionUser = (req as any).user;
    const { id, submissionId } = req.params;
    const { reason } = req.body || {};

    try {
      const { committedSubmission, disputeMatchTitle, disputeReason } = await executeNonFinancialMutation(
        ['tournamentSubmissions', 'tournamentAuditLogs'],
        () => {
          if (!Array.isArray(dbMemory.tournamentSubmissions)) dbMemory.tournamentSubmissions = [];
          const submission = dbMemory.tournamentSubmissions.find((s) => s.id === submissionId && s.matchId === id);
          if (!submission) {
            throw { status: 404, body: { success: false, error: 'Submission not found' } };
          }

          if (submission.userId !== sessionUser.userId) {
            throw { status: 403, body: { success: false, error: 'অননুমোদিত অ্যাক্সেস।' } };
          }

          const cleanReason = String(reason || 'ফলাফলে আপত্তি রয়েছে').trim();
          submission.dispute = {
            disputedAt: Date.now(),
            reason: cleanReason,
          };
          submission.status = 'DISPUTED';

          if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
          const auditId = `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          dbMemory.tournamentAuditLogs.unshift({
            id: auditId,
            matchId: id,
            action: 'EVIDENCE_DISPUTED',
            performedBy: sessionUser.username,
            timestamp: Date.now(),
            details: { submissionId, reason },
          });

          const disputeMatch = (dbMemory.matches || []).find((m) => m.id === id);
          return {
            committedSubmission: JSON.parse(JSON.stringify(submission)),
            disputeMatchTitle: disputeMatch?.title || id,
            disputeReason: cleanReason,
          };
        },
        undefined,
        { mutex: balanceMutex }
      );

      await dispatchPushWithBoundedWait({
        id: `NOTIF-ADMIN-DISPUTE-${id}-${submissionId}-${Date.now()}`,
        title: `⚖️ ম্যাচ ফলাফল ডিসপিউট এসেছে (${disputeMatchTitle})`,
        message: `${sessionUser.username} ফলাফলে আপত্তি জানিয়েছেন: ${disputeReason}`,
        linkTab: 'tournament_review',
        category: 'match',
        targetAudience: 'admin',
      });
      return res.json({ success: true, submission: committedSubmission });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      console.error('[PERSISTENCE ERROR] Failed to persist evidence dispute:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  // 8. Finalize Match Results (Admin only)
  app.post('/api/matches/:id/finalize-results', adminAuth, async (req, res) => {
    const { id } = req.params;

    try {
      const committed = await executeNonFinancialMutation(
        ['matches', 'tournamentSubmissions', 'tournamentAuditLogs'],
        () => {
          const match = (dbMemory.matches || []).find((m) => m.id === id);
          if (!match) {
            throw { status: 404, body: { success: false, error: 'Match not found' } };
          }

          if (match.status === 'cancelled') {
            throw { status: 400, body: { success: false, error: 'বাতিলকৃত টুর্নামেন্টের ফলাফল চূড়ান্ত করা যাবে না।' } };
          }

          const submissions = (dbMemory.tournamentSubmissions || []).filter((s) => s.matchId === id);
          const blockingSubmissions = submissions.filter((s) =>
            ['AI_ANALYSIS_PENDING', 'PROVISIONAL_RESULT', 'NEEDS_ADMIN_REVIEW', 'DISPUTED', 'NEEDS_MORE_EVIDENCE'].includes(s.status)
          );
          if (blockingSubmissions.length > 0) {
            throw {
              status: 400,
              body: {
                success: false,
                error: `এখনও ${blockingSubmissions.length}টি প্রমাণপত্র এডমিন অনুমোদন বা রিভিউয়ের অপেক্ষায় রয়েছে। এআই ফলাফল শুধুমাত্র প্রাথমিক (Provisional) — চূড়ান্ত করতে প্রতিটি প্রমাণপত্র আগে Admin Approve বা Reject করুন।`,
              },
            };
          }

          const approvedSubmissions = submissions.filter(
            (s) => s.status === 'ADMIN_APPROVED' || s.status === 'FINALIZED'
          );
          if (approvedSubmissions.length === 0) {
            throw {
              status: 400,
              body: {
                success: false,
                error: 'কোনো এডমিন-অনুমোদিত প্রমাণপত্র পাওয়া যায়নি। ফলাফল চূড়ান্ত করতে কমপক্ষে একটি প্রমাণপত্র অনুমোদন (APPROVE) করুন।',
              },
            };
          }

          if (!match.rulesSnapshot) {
            match.rulesSnapshot = createDefaultRulesSnapshot(match);
          }
          match.rulesSnapshot.frozen = true;
          match.rulesSnapshot.frozenAt = match.rulesSnapshot.frozenAt || Date.now();

          const participantList: any[] = [];
          if (Array.isArray(match.joinedPlayers) && match.joinedPlayers.length > 0) {
            for (const jp of match.joinedPlayers) {
              const sub = approvedSubmissions.find((s) =>
                s.userId === (jp as any).userId ||
                (jp.uid && s.userUid === jp.uid) ||
                (jp.ign && s.userIgn && s.userIgn.toLowerCase() === jp.ign.toLowerCase())
              );
              const rankOverride = sub?.adminReview?.overrideRank;
              const killsOverride = sub?.adminReview?.overrideKills;
              const aiRank = sub?.aiAnalysis?.extractedRank?.value;
              const aiKills = sub?.aiAnalysis?.extractedKills?.value;

              const rank = rankOverride !== undefined ? rankOverride : aiRank ?? 999;
              const kills = killsOverride !== undefined ? killsOverride : aiKills ?? 0;

              participantList.push({
                slot: jp.slot,
                ign: jp.ign || jp.username,
                uid: jp.uid || '',
                appUserId: (jp as any).userId || sub?.userId || `user-${jp.uid || jp.ign}`,
                appUsername: jp.username || sub?.username || jp.ign,
                rank,
                kills,
                isWinner: rank === 1,
                team: jp.slot <= 4 ? 'A' : 'B',
              });
            }
          } else {
            for (let idx = 0; idx < approvedSubmissions.length; idx++) {
              const sub = approvedSubmissions[idx];
              const rank = sub.adminReview?.overrideRank !== undefined ? sub.adminReview.overrideRank : sub.aiAnalysis?.extractedRank?.value ?? (idx + 1);
              const kills = sub.adminReview?.overrideKills !== undefined ? sub.adminReview.overrideKills : sub.aiAnalysis?.extractedKills?.value ?? 0;
              participantList.push({
                slot: idx + 1,
                ign: sub.userIgn || sub.username,
                uid: sub.userUid || '',
                appUserId: sub.userId,
                appUsername: sub.username,
                rank,
                kills,
                isWinner: rank === 1,
                team: (idx + 1) <= 4 ? 'A' : 'B',
              });
            }
          }

          let winningSide: 'A' | 'B' = req.body?.winningTeamSide || 'A';
          if (!req.body?.winningTeamSide) {
            const winnerSlot = participantList.find((p) => p.rank === 1);
            if (winnerSlot && winnerSlot.slot && winnerSlot.slot > 4) {
              winningSide = 'B';
            }
          }

          const disqList = Array.isArray(match.disqualifiedPlayers) ? match.disqualifiedPlayers : [];
          const normStr = (v: any) => String(v || '').trim().toLowerCase();
          for (const p of participantList) {
            const matchedDisq = disqList.find((dq: any) => {
              if (!dq) return false;
              if (dq.userId && p.appUserId && dq.userId === p.appUserId) return true;
              if (dq.uid && p.uid && normStr(dq.uid) && normStr(dq.uid) === normStr(p.uid)) return true;
              if (dq.ign && p.ign && normStr(dq.ign) && normStr(dq.ign) === normStr(p.ign)) return true;
              if (dq.username && p.appUsername && normStr(dq.username) && normStr(dq.username) === normStr(p.appUsername)) return true;
              if (dq.key && ((p.ign && normStr(dq.key) === normStr(p.ign)) || (p.uid && normStr(dq.key) === normStr(p.uid)) || (p.appUsername && normStr(dq.key) === normStr(p.appUsername)))) return true;
              return false;
            });
            if (matchedDisq) {
              p.disqualified = true;
              p.disqualifyReason = matchedDisq.reason || 'Rule Violation / Hack';
            }
          }

          const prizePlan = calculateTournamentPrizes({
            match,
            rules: match.rulesSnapshot,
            winningTeamSide: winningSide,
            participants: participantList,
          });
          match.prizeDistributionPlan = prizePlan;

          match.results = prizePlan.participantAwards.map((pa) => ({
            slot: pa.participantSlot || (pa.participantIndex + 1),
            rank: pa.rank,
            ign: pa.ign,
            uid: pa.uid,
            kills: pa.kills,
            prize: pa.isDisqualified ? 0 : pa.shareTaka,
            userId: pa.appUserId,
            username: pa.appUsername,
            disqualified: pa.isDisqualified || undefined,
            disqualifyReason: pa.disqualifyReason || undefined,
          }));

          match.status = 'completed';
          match.resultStatus = 'FINALIZED';
          match.matchLifecycleStatus = 'FINALIZED';

          for (const sub of approvedSubmissions) {
            sub.status = 'FINALIZED';
          }

          if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
          const auditId = `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          dbMemory.tournamentAuditLogs.unshift({
            id: auditId,
            matchId: id,
            action: 'RESULTS_FINALIZED',
            performedBy: (req as any).admin?.username || 'admin',
            timestamp: Date.now(),
            details: {
              mode: match.rulesSnapshot.mode,
              winningSide,
              finalParticipantCount: match.results.length,
              totalAwardedPoisha: prizePlan.totalAwardedPoisha,
              accountAwardsCount: prizePlan.accountAwards.length,
              results: match.results,
            },
          });

          return {
            results: JSON.parse(JSON.stringify(match.results)),
            match: JSON.parse(JSON.stringify(match)),
            prizePlan: JSON.parse(JSON.stringify(prizePlan)),
          };
        },
        undefined,
        { mutex: balanceMutex }
      );

      return res.json({ success: true, ...committed });
    } catch (err: any) {
      if (err && typeof err.status === 'number' && err.body) {
        return res.status(err.status).json(err.body);
      }
      console.error('[PERSISTENCE ERROR] Failed to persist finalized match results:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  // 9. Safe Idempotent Prize Distribution (Admin only)
  app.post('/api/matches/:id/distribute-prizes', adminAuth, async (req, res) => {
    const { id } = req.params;
    const releaseLock = await balanceMutex.lock();
    const clusterLockId = `prize-distribute-${id}`;
    let clusterLock: AcquireClusterLockResult | null = null;

    // Snapshot pre-mutation state for atomic rollback on persistence failure
    const preTransactions = Array.isArray(dbMemory.transactions) ? JSON.parse(JSON.stringify(dbMemory.transactions)) : [];
    const prePrizeAwards = Array.isArray(dbMemory.prizeAwards) ? JSON.parse(JSON.stringify(dbMemory.prizeAwards)) : [];
    const preMatches = Array.isArray(dbMemory.matches) ? JSON.parse(JSON.stringify(dbMemory.matches)) : [];
    const preUsers = Array.isArray(dbMemory.users) ? JSON.parse(JSON.stringify(dbMemory.users)) : [];
    const preNotifications = Array.isArray(dbMemory.notifications) ? JSON.parse(JSON.stringify(dbMemory.notifications)) : [];
    const preTournamentAuditLogs = Array.isArray(dbMemory.tournamentAuditLogs) ? JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs)) : [];

    try {
      try {
        clusterLock = await acquireClusterLock(clusterLockId, 8000);
      } catch (cLockErr) {
        console.warn('[CLUSTER LOCK NOTICE] Proceeding with process-local mutex:', cLockErr);
      }

      const match = (dbMemory.matches || []).find((m) => m.id === id);
      if (!match) return res.status(404).json({ success: false, error: 'Match not found' });

      if (match.status === 'cancelled') {
        return res.status(400).json({ success: false, error: 'বাতিলকৃত টুর্নামেন্টের প্রাইজ বিতরণ করা যাবে না।' });
      }

      if (match.prizeDistributed) {
        return res.status(400).json({ success: false, error: 'এই ম্যাচের প্রাইজ ইতিমধ্যে বিতরণ সম্পন্ন হয়েছে।' });
      }

      if (!Array.isArray(match.results) || match.results.length === 0) {
        return res.status(400).json({ success: false, error: 'কোনো অনুমোদিত ফলাফল নেই। আগে ফাইনাল রেজাল্ট অনুমোদন করুন।' });
      }

      // Check for open disputes or pending AI analysis before prize distribution
      const matchSubmissions = (dbMemory.tournamentSubmissions || []).filter((s) => s.matchId === id);
      const hasOpenDisputes = matchSubmissions.some((s) => s.status === 'DISPUTED');
      if (hasOpenDisputes) {
        return res.status(400).json({
          success: false,
          error: 'এই টুর্নামেন্টে খেলোয়াড়দের অনিষ্পন্ন আপত্তি (Dispute) রয়েছে। প্রাইজ বিতরণের পূর্বে সকল আপত্তি নিষ্পত্তি করুন।',
        });
      }

      if (match.resultStatus !== 'FINALIZED' && match.matchLifecycleStatus !== 'FINALIZED') {
        return res.status(400).json({
          success: false,
          error: 'আগে ফাইনাল রেজাল্ট অনুমোদন করুন (Finalize Results)। এআই প্রাথমিক ফলাফলের ওপর সরাসরি প্রাইজ দেওয়া যাবে না।',
        });
      }

      const hasPendingAnalysis = matchSubmissions.some(
        (s) =>
          s.status === 'AI_ANALYSIS_PENDING' ||
          s.status === 'NEEDS_ADMIN_REVIEW' ||
          s.status === 'PROVISIONAL_RESULT' ||
          s.status === 'NEEDS_MORE_EVIDENCE'
      );
      if (hasPendingAnalysis) {
        return res.status(400).json({
          success: false,
          error: 'কিছু খেলোয়াড়ের প্রমাণাদি এখনও রিভিউ বা এআই অ্যানালাইসিস পেন্ডিং রয়েছে। আগে এডমিন রিভিউ সম্পন্ন করুন।',
        });
      }

      if (!Array.isArray(dbMemory.transactions)) dbMemory.transactions = [];
      if (!Array.isArray(dbMemory.prizeAwards)) dbMemory.prizeAwards = [];

      const distributedAwards: any[] = [];
      const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const awardVersion = match.rulesSnapshot?.version || 1;

      // Use pre-calculated prize distribution plan, or calculate dynamically if missing
      let accountAwards = match.prizeDistributionPlan?.accountAwards;
      if (!accountAwards || accountAwards.length === 0) {
        const plan = calculateTournamentPrizes({
          match,
          rules: match.rulesSnapshot || createDefaultRulesSnapshot(match),
          participants: (match.results || []).map((r: any) => ({
            slot: r.slot,
            ign: r.ign,
            uid: r.uid,
            appUserId: r.userId || `manual-${r.uid || r.ign}`,
            appUsername: r.username || r.ign,
            rank: r.rank,
            kills: r.kills,
            isWinner: r.rank === 1,
          })),
        });
        accountAwards = plan.accountAwards;
      }

      const disqPlayers = Array.isArray(match.disqualifiedPlayers) ? match.disqualifiedPlayers : [];
      const normKey = (v: any) => String(v || '').trim().toLowerCase();

      for (const accAward of accountAwards) {
        const prizeAmount = Number(accAward.totalPrizeTaka) || 0;
        if (prizeAmount <= 0) continue; // Never pay losing players or zero prize

        const targetUserId = accAward.appUserId;
        // Defense-in-depth: verify account isn't exclusively a disqualified player
        const matchingAwards = (match.prizeDistributionPlan?.participantAwards || []).filter(
          (pa: any) => pa.appUserId === targetUserId
        );
        const allSlotsDisqualified =
          matchingAwards.length > 0 && matchingAwards.every((pa: any) => Boolean(pa.isDisqualified));
        const directlyDisqualified =
          matchingAwards.length === 0 &&
          disqPlayers.some(
            (dq: any) =>
              (dq.userId && dq.userId === targetUserId) ||
              (dq.username && normKey(dq.username) === normKey(accAward.appUsername))
          );
        if (allSlotsDisqualified || directlyDisqualified) continue;

        const awardId = `AWARD-${match.id}-v${awardVersion}-${targetUserId}`;

        const alreadyCredited = dbMemory.transactions.some((t) => t.trxId === awardId);
        if (alreadyCredited) continue;

        const winnerUser = (dbMemory.users || []).find(
          (u) => u.id === targetUserId || (u.username && u.username.toLowerCase() === accAward.appUsername.toLowerCase())
        );

        const prizeTx: any = {
          id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'match_prize',
          status: 'approved',
          amount: prizeAmount,
          userId: targetUserId,
          userName: winnerUser ? winnerUser.username : accAward.appUsername,
          targetUid: (winnerUser ? winnerUser.freeFireUid : '') || '',
          trxId: awardId,
          date: nowIso,
          description: `🏆 ${match.title} টুর্নামেন্ট প্রাইজ (${accAward.breakdown || match.rulesSnapshot?.mode || 'Winner Prize'})`,
        };

        dbMemory.transactions.unshift(prizeTx);

        if (winnerUser) {
          updateUserBalanceCache(winnerUser.id);
          if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
          const prizeNotifId = `NOTIF-PRIZE-${match.id}-${winnerUser.id}`;
          if (!dbMemory.notifications.some((n: any) => n && n.id === prizeNotifId)) {
            dbMemory.notifications.unshift({
              id: prizeNotifId,
              userId: winnerUser.id,
              matchId: match.id,
              title: `🏆 টুর্নামেন্ট প্রাইজ ক্রেডিট হয়েছে! (+৳${prizeAmount})`,
              message: `"${match.title}" ম্যাচে বিজয়ী হওয়ায় আপনার ওয়ালেটে ৳${prizeAmount} যোগ করা হয়েছে।`,
              timestamp: 'just now',
              read: false,
              category: 'wallet',
              linkTab: 'wallet',
            });
            if (dbMemory.notifications.length > 50) {
              dbMemory.notifications = dbMemory.notifications.slice(0, 50);
            }
          }
        }

        const awardRecord = {
          awardId,
          matchId: match.id,
          userId: targetUserId,
          username: winnerUser ? winnerUser.username : accAward.appUsername,
          rank: 1,
          amount: prizeAmount,
          distributedAt: Date.now(),
          status: 'PAID',
          ledgerTrxId: prizeTx.id,
          breakdown: accAward.breakdown,
          participantCount: accAward.participantCount,
        };

        dbMemory.prizeAwards.unshift(awardRecord);
        distributedAwards.push(awardRecord);
      }

      match.prizeDistributed = true;
      match.prizeDistributedAt = Date.now();
      match.matchLifecycleStatus = 'FINALIZED';

      if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
      dbMemory.tournamentAuditLogs.unshift({
        id: `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        matchId: id,
        action: 'PRIZES_DISTRIBUTED',
        performedBy: (req as any).admin?.username || 'admin',
        timestamp: Date.now(),
        details: { awardsCount: distributedAwards.length, totalDistributed: distributedAwards.reduce((acc: number, a: any) => acc + a.amount, 0) },
      });

      await saveDBAsync();
      res.json({ success: true, awards: distributedAwards, match });
    } catch (distErr: any) {
      // Rollback to pre-mutation snapshot on failure
      dbMemory.transactions = preTransactions;
      dbMemory.prizeAwards = prePrizeAwards;
      dbMemory.matches = preMatches;
      dbMemory.users = preUsers;
      dbMemory.notifications = preNotifications;
      dbMemory.tournamentAuditLogs = preTournamentAuditLogs;
      updateAllUserBalanceCaches();
      console.error('[PRIZE DISTRIBUTION CRITICAL ERROR]', distErr);
      res.status(500).json({ success: false, error: 'প্রাইজ বিতরণ ব্যর্থ হয়েছে। কোনো ব্যালেন্স পরিবর্তন হয়নি।' });
    } finally {
      if (clusterLock && clusterLock.acquired) {
        try {
          await releaseClusterLock(clusterLockId, clusterLock.grantedPeers);
        } catch {}
      }
      releaseLock();
    }
  });

  // 10. Audit Logs Viewer (Admin only)
  app.get('/api/admin/tournament-audit-logs', adminAuth, (req, res) => {
    const { matchId } = req.query;
    const logs = (dbMemory.tournamentAuditLogs || []).filter(
      (l) => !matchId || l.matchId === String(matchId)
    );
    res.json({ success: true, logs });
  });

  // 11. Manual / Test Match Lifecycle Trigger (Admin only)
  app.post('/api/admin/process-match-lifecycles', adminAuth, async (req, res) => {
    try {
      const effectiveNow =
        isTestEnv && typeof req.body?.nowMs === 'number' && Number.isFinite(req.body.nowMs)
          ? req.body.nowMs
          : Date.now();
      const includeLegacy = isTestEnv && Boolean(req.body?.includeLegacyZeroPlayerMatches);
      const { pendingPushPayloads: _lifecyclePushes, ...summary } = await processMatchLifecycleTransitions(effectiveNow, {
        includeLegacyZeroPlayerMatches: includeLegacy,
      });
      res.json({ success: true, ...summary, matches: dbMemory.matches });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Lifecycle check failed' });
    }
  });

  // Helper: Build exact refundable roster for a match (reads match_entry transactions first, falls back to entryFee)
  const buildCancelledMatchRefundRoster = (match: any) => {
    const joined = Array.isArray(match?.joinedPlayers) ? match.joinedPlayers : [];
    const baseEntryFee = Number(match?.entryFee) || 0;
    const matchTxns = (dbMemory.transactions || []).filter(
      (t: any) => t && t.type === 'match_entry' && t.orderId === match.id
    );
    const refundsList = Array.isArray(match?.cancelledRefunds) ? match.cancelledRefunds : [];

    // Aggregate per primary account (strip trailing '-duo' slot userId so Duo pays back to the payer once)
    const grouped = new Map<string, {
      userId: string;
      username: string;
      ign: string;
      uid: string;
      slots: number[];
      paidAmount: number;
      alreadyRefunded: boolean;
      refundTrxId?: string;
      refundedAt?: number;
    }>();

    for (const jp of joined) {
      const rawUid = String((jp as any).userId || '').trim();
      const primaryUserId = rawUid.endsWith('-duo') ? rawUid.slice(0, -4) : rawUid;
      const matchedUser =
        (primaryUserId ? (dbMemory.users || []).find((u) => u.id === primaryUserId) : null) ||
        (jp.username
          ? (dbMemory.users || []).find(
              (u) => u.username.toLowerCase() === String(jp.username).replace(/\s*\(Partner\)$/i, '').trim().toLowerCase()
            )
          : null) ||
        (jp.uid
          ? (dbMemory.users || []).find(
              (u) => u.freeFireUid && u.freeFireUid.trim() === String(jp.uid).trim()
            )
          : null);
      const effectiveUserId = matchedUser?.id || primaryUserId || `legacy:${String(jp.username || jp.ign || jp.slot).toLowerCase()}`;
      const existing = grouped.get(effectiveUserId);
      if (existing) {
        existing.slots.push(Number(jp.slot) || 0);
        if (jp.ign && !existing.ign.includes(jp.ign)) {
          existing.ign = `${existing.ign}, ${jp.ign}`;
        }
      } else {
        grouped.set(effectiveUserId, {
          userId: effectiveUserId,
          username: matchedUser?.username || String(jp.username || jp.ign || 'Player').replace(/\s*\(Partner\)$/i, '').trim(),
          ign: String(jp.ign || jp.username || ''),
          uid: String(jp.uid || ''),
          slots: [Number(jp.slot) || 0],
          paidAmount: 0,
          alreadyRefunded: false,
        });
      }
    }

    for (const [uidKey, item] of grouped.entries()) {
      const userEntryTxns = matchTxns.filter(
        (t: any) =>
          (t.userId && t.userId === uidKey) ||
          (t.userName && t.userName.toLowerCase() === item.username.toLowerCase())
      );
      if (userEntryTxns.length > 0) {
        item.paidAmount = userEntryTxns.reduce((acc: number, t: any) => acc + (Number(t.amount) || 0), 0);
      } else {
        item.paidAmount = baseEntryFee * Math.max(1, item.slots.length);
      }

      const refundTrxId = `REFUND-CANCEL-${match.id}-${uidKey}`;
      const existingRefundRecord = refundsList.find((r: any) => r && r.userId === uidKey);
      const existingRefundTxn = (dbMemory.transactions || []).find((t: any) => t && t.trxId === refundTrxId);
      if (existingRefundRecord || existingRefundTxn) {
        item.alreadyRefunded = true;
        item.refundTrxId = existingRefundRecord?.trxId || existingRefundTxn?.trxId || refundTrxId;
        item.refundedAt = existingRefundRecord?.refundedAt;
      }
    }

    return Array.from(grouped.values());
  };

  // Helper: Execute atomic idempotent entry-fee refund for target players of a cancelled match (returns push payloads to send AFTER durable persistence)
  const executeMatchRefunds = (match: any, targetUserIds: string[] | null, adminUser: string, customReason?: string) => {
    const roster = buildCancelledMatchRefundRoster(match);
    if (!Array.isArray(match.cancelledRefunds)) match.cancelledRefunds = [];
    if (!Array.isArray(dbMemory.transactions)) dbMemory.transactions = [];
    if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];

    const targets = targetUserIds
      ? roster.filter((r) => targetUserIds.includes(r.userId))
      : roster;

    const refundedItems: any[] = [];
    const pendingPushPayloads: any[] = [];
    const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);

    for (const player of targets) {
      if (player.alreadyRefunded || player.paidAmount <= 0) continue;
      if (player.userId.startsWith('legacy:')) continue; // No app account id to credit

      const userObj = (dbMemory.users || []).find((u) => u.id === player.userId);
      if (!userObj) continue;

      const refundTrxId = `REFUND-CANCEL-${match.id}-${player.userId}`;
      if (dbMemory.transactions.some((t: any) => t.trxId === refundTrxId)) continue;

      const refundTxn: any = {
        id: `t-ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'deposit',
        status: 'approved',
        amount: player.paidAmount,
        userId: userObj.id,
        userPhone: userObj.phone || '',
        userName: userObj.username,
        targetUid: player.uid || userObj.freeFireUid || '',
        orderId: match.id,
        trxId: refundTrxId,
        date: nowIso,
        description: `🔄 ম্যাচ বাতিল রিফান্ড: ${match.title} (${player.ign || userObj.username})${customReason ? ` - ${customReason}` : ''}`,
      };
      dbMemory.transactions.unshift(refundTxn);
      updateUserBalanceCache(userObj.id);

      const rec = {
        userId: userObj.id,
        username: userObj.username,
        ign: player.ign,
        uid: player.uid,
        amount: player.paidAmount,
        trxId: refundTrxId,
        refundedAt: Date.now(),
        refundedBy: adminUser,
      };
      match.cancelledRefunds.push(rec);
      refundedItems.push(rec);

      const notifId = `NOTIF-REFUND-CANCEL-${match.id}-${userObj.id}`;
      if (!dbMemory.notifications.some((n: any) => n && n.id === notifId)) {
        const notif = {
          id: notifId,
          userId: userObj.id,
          matchId: match.id,
          title: `💰 ম্যাচ বাতিল রিফান্ড সম্পন্ন (+৳${player.paidAmount})`,
          message: `"${match.title}" ম্যাচটি বাতিল হওয়ায় আপনার এন্ট্রি ফি ৳${player.paidAmount} আপনার ওয়ালেটে রিফান্ড দেওয়া হয়েছে।`,
          timestamp: 'just now',
          read: false,
          category: 'wallet',
          linkTab: 'wallet',
        };
        dbMemory.notifications.unshift(notif);
        if (dbMemory.notifications.length > 50) {
          dbMemory.notifications = dbMemory.notifications.slice(0, 50);
        }
        pendingPushPayloads.push({
          id: notif.id,
          title: notif.title,
          message: notif.message,
          linkTab: 'wallet',
          userId: userObj.id,
        });
      }
    }

    return { refundedItems, pendingPushPayloads };
  };

  // 12. Admin: Cancel Match (optionally refund joined paid players immediately)
  app.post('/api/matches/:id/cancel', adminAuth, async (req, res) => {
    const { id } = req.params;
    const { reason, refundImmediately } = req.body || {};
    const adminUser = (req as any).admin?.username || 'admin';
    const cleanReason = String(reason || 'এডমিন কর্তৃক ম্যাচ বাতিল করা হয়েছে').trim();

    const releaseLock = await balanceMutex.lock();
    const clusterLockId = `match-cancel-${id}`;
    let clusterLock: AcquireClusterLockResult | null = null;
    let pendingPushPayloads: any[] = [];
    let persistedCancel = false;
    let responsePayload: any = null;

    const preMatches = JSON.parse(JSON.stringify(dbMemory.matches || []));
    const preTransactions = JSON.parse(JSON.stringify(dbMemory.transactions || []));
    const preNotifications = JSON.parse(JSON.stringify(dbMemory.notifications || []));
    const preUsers = JSON.parse(JSON.stringify(dbMemory.users || []));
    const preAudit = JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs || []));

    try {
      try {
        clusterLock = await acquireClusterLock(clusterLockId, 8000);
      } catch {}

      const match = (dbMemory.matches || []).find((m) => m.id === id);
      if (!match) return res.status(404).json({ success: false, error: 'ম্যাচটি খুঁজে পাওয়া যায়নি।' });

      if (match.prizeDistributed) {
        return res.status(400).json({
          success: false,
          error: 'এই ম্যাচের প্রাইজ ইতিমধ্যে বিতরণ সম্পন্ন হয়েছে; এখন ম্যাচ বাতিল করা যাবে না।',
        });
      }

      match.status = 'cancelled';
      match.matchLifecycleStatus = 'CANCELLED';
      match.cancelledAt = match.cancelledAt || Date.now();
      match.cancelledBy = adminUser;
      match.cancelReason = cleanReason;

      let refundedItems: any[] = [];
      if (refundImmediately) {
        const refundResult = executeMatchRefunds(match, null, adminUser, cleanReason);
        refundedItems = refundResult.refundedItems;
        pendingPushPayloads.push(...refundResult.pendingPushPayloads);
      }

      // Queue cancellation notices to joined players to dispatch ONLY after durable persistence succeeds
      if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
      const roster = buildCancelledMatchRefundRoster(match);
      for (const p of roster) {
        if (p.userId.startsWith('legacy:')) continue;
        const cancelNotifId = `NOTIF-CANCEL-${match.id}-${p.userId}`;
        if (!dbMemory.notifications.some((n: any) => n && n.id === cancelNotifId)) {
          const notif = {
            id: cancelNotifId,
            userId: p.userId,
            matchId: match.id,
            title: `❌ ম্যাচ বাতিল হয়েছে (${match.title})`,
            message: `"${match.title}" ম্যাচটি বাতিল করা হয়েছে। কারণ: ${cleanReason}${
              refundedItems.some((r) => r.userId === p.userId)
                ? ` আপনার এন্ট্রি ফি ৳${p.paidAmount} ওয়ালেটে রিফান্ড করা হয়েছে।`
                : p.paidAmount > 0
                ? ' এডমিন শীঘ্রই এন্ট্রি ফি রিফান্ড করবেন।'
                : ''
            }`,
            timestamp: 'just now',
            read: false,
            category: 'match',
            linkTab: 'results',
          };
          dbMemory.notifications.unshift(notif);
          if (dbMemory.notifications.length > 50) {
            dbMemory.notifications = dbMemory.notifications.slice(0, 50);
          }
          pendingPushPayloads.push({
            id: notif.id,
            title: notif.title,
            message: notif.message,
            linkTab: 'results',
            userId: p.userId,
          });
        }
      }

      if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
      dbMemory.tournamentAuditLogs.unshift({
        id: `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        matchId: id,
        action: 'MATCH_CANCELLED',
        performedBy: adminUser,
        timestamp: Date.now(),
        details: {
          reason: cleanReason,
          refundImmediately: Boolean(refundImmediately),
          refundedCount: refundedItems.length,
          totalRefundedAmount: refundedItems.reduce((acc, r) => acc + (Number(r.amount) || 0), 0),
        },
      });

      await saveDBAsync();
      persistedCancel = true;
      responsePayload = {
        success: true,
        match,
        refundRoster: buildCancelledMatchRefundRoster(match),
        refundedItems,
      };
    } catch (err: any) {
      dbMemory.matches = preMatches;
      dbMemory.transactions = preTransactions;
      dbMemory.notifications = preNotifications;
      dbMemory.users = preUsers;
      dbMemory.tournamentAuditLogs = preAudit;
      updateAllUserBalanceCaches();
      pendingPushPayloads = [];
      console.error('[MATCH CANCEL ERROR]', err);
      return res.status(500).json({ success: false, error: 'ম্যাচ বাতিল করতে সমস্যা হয়েছে।' });
    } finally {
      if (clusterLock && clusterLock.acquired) {
        try { await releaseClusterLock(clusterLockId, clusterLock.grantedPeers); } catch {}
      }
      releaseLock();
    }

    if (persistedCancel) {
      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/matches/${id}/cancel`, 'POST', req.body);
      }
      if (!isTestEnv || process.env.ALLOW_TEST_PUSH_DISPATCH === 'true') {
        for (const payload of pendingPushPayloads) {
          broadcastAllPush(payload).catch(() => {});
        }
      }
      return res.json(responsePayload);
    }
  });

  // 13. Admin: Get Cancelled Match Refund Status & Joined Paid Players
  app.get('/api/matches/:id/refund-status', adminAuth, (req, res) => {
    const { id } = req.params;
    const match = (dbMemory.matches || []).find((m) => m.id === id);
    if (!match) return res.status(404).json({ success: false, error: 'ম্যাচটি খুঁজে পাওয়া যায়নি।' });

    const roster = buildCancelledMatchRefundRoster(match);
    res.json({ success: true, match, roster });
  });

  // 14. Admin: Refund Paid Entry Fees for Cancelled Match (Individual or All)
  app.post('/api/matches/:id/refund-players', adminAuth, async (req, res) => {
    const { id } = req.params;
    const { userIds, refundAll, reason } = req.body || {};
    const adminUser = (req as any).admin?.username || 'admin';

    const releaseLock = await balanceMutex.lock();
    const clusterLockId = `match-refund-${id}`;
    let clusterLock: AcquireClusterLockResult | null = null;
    let pendingPushPayloads: any[] = [];
    let persistedRefund = false;
    let responsePayload: any = null;

    const preMatches = JSON.parse(JSON.stringify(dbMemory.matches || []));
    const preTransactions = JSON.parse(JSON.stringify(dbMemory.transactions || []));
    const preNotifications = JSON.parse(JSON.stringify(dbMemory.notifications || []));
    const preUsers = JSON.parse(JSON.stringify(dbMemory.users || []));
    const preAudit = JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs || []));

    try {
      try {
        clusterLock = await acquireClusterLock(clusterLockId, 8000);
      } catch {}

      const match = (dbMemory.matches || []).find((m) => m.id === id);
      if (!match) return res.status(404).json({ success: false, error: 'ম্যাচটি খুঁজে পাওয়া যায়নি।' });

      if (match.status !== 'cancelled' && match.matchLifecycleStatus !== 'CANCELLED') {
        return res.status(400).json({
          success: false,
          error: 'রিফান্ড দেওয়ার আগে ম্যাচটি বাতিল (Cancelled) করুন।',
        });
      }

      const targetIds = refundAll
        ? null
        : Array.isArray(userIds) && userIds.length > 0
        ? userIds.map((u: any) => String(u))
        : null;

      const refundResult = executeMatchRefunds(match, targetIds, adminUser, reason ? String(reason).trim() : match.cancelReason);
      const refundedItems = refundResult.refundedItems;
      pendingPushPayloads = refundResult.pendingPushPayloads;

      if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
      dbMemory.tournamentAuditLogs.unshift({
        id: `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        matchId: id,
        action: 'CANCELLED_MATCH_REFUNDED',
        performedBy: adminUser,
        timestamp: Date.now(),
        details: {
          refundedCount: refundedItems.length,
          totalRefundedAmount: refundedItems.reduce((acc, r) => acc + (Number(r.amount) || 0), 0),
          userIds: refundedItems.map((r) => r.userId),
        },
      });

      await saveDBAsync();
      persistedRefund = true;
      responsePayload = {
        success: true,
        refundedItems,
        match,
        roster: buildCancelledMatchRefundRoster(match),
      };
    } catch (err: any) {
      dbMemory.matches = preMatches;
      dbMemory.transactions = preTransactions;
      dbMemory.notifications = preNotifications;
      dbMemory.users = preUsers;
      dbMemory.tournamentAuditLogs = preAudit;
      updateAllUserBalanceCaches();
      pendingPushPayloads = [];
      console.error('[MATCH REFUND ERROR]', err);
      return res.status(500).json({ success: false, error: 'রিফান্ড সম্পন্ন করতে ব্যর্থ হয়েছে।' });
    } finally {
      if (clusterLock && clusterLock.acquired) {
        try { await releaseClusterLock(clusterLockId, clusterLock.grantedPeers); } catch {}
      }
      releaseLock();
    }

    if (persistedRefund) {
      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/matches/${id}/refund-players`, 'POST', req.body);
      }
      if (!isTestEnv || process.env.ALLOW_TEST_PUSH_DISPATCH === 'true') {
        for (const payload of pendingPushPayloads) {
          broadcastAllPush(payload).catch(() => {});
        }
      }
      return res.json(responsePayload);
    }
  });

  // 15. Admin: Disqualify / Exclude Player from Prize Money (by IGN, UID, username, or userId)
  app.post('/api/matches/:id/disqualify-player', adminAuth, async (req, res) => {
    const { id } = req.params;
    const { query, userId, username, ign, uid, reason } = req.body || {};
    const adminUser = (req as any).admin?.username || 'admin';

    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      return res.status(400).json({
        success: false,
        error: 'প্রাইজমানি বাতিল / ডিসকোয়ালিফাই করার কারণ লিখুন (যেমন: Hack / Rule Violation)।',
      });
    }

    const q = String(query || ign || uid || username || userId || '').trim();
    if (!q) {
      return res.status(400).json({
        success: false,
        error: 'প্লেয়ারের নাম (IGN), UID বা Username লিখুন।',
      });
    }

    const releaseLock = await balanceMutex.lock();
    let persisted = false;
    let disqEntryResult: any = null;
    let matchResult: any = null;

    try {
      const match = (dbMemory.matches || []).find((m) => m.id === id);
      if (!match) return res.status(404).json({ success: false, error: 'ম্যাচটি খুঁজে পাওয়া যায়নি।' });

      if (match.prizeDistributed) {
        return res.status(400).json({
          success: false,
          error: 'এই ম্যাচের প্রাইজ ইতিমধ্যে বিতরণ সম্পন্ন হয়েছে; এখন ডিসকোয়ালিফাই পরিবর্তন করা যাবে না।',
        });
      }

      const preMatches = JSON.parse(JSON.stringify(dbMemory.matches || []));
      const preSubmissions = JSON.parse(JSON.stringify(dbMemory.tournamentSubmissions || []));
      const preAuditLogs = JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs || []));

      const norm = (v?: any) => String(v || '').trim().toLowerCase();
      const qNorm = norm(q);
      const joined = Array.isArray(match.joinedPlayers) ? match.joinedPlayers : [];

      const matchedJp = joined.find((jp: any) =>
        (userId && jp.userId === userId) ||
        (uid && norm(jp.uid) === norm(uid)) ||
        (ign && norm(jp.ign) === norm(ign)) ||
        (username && norm(jp.username) === norm(username)) ||
        norm(jp.ign) === qNorm ||
        norm(jp.uid) === qNorm ||
        norm(jp.username) === qNorm ||
        norm(jp.userId) === qNorm
      );

      const matchedSub = (dbMemory.tournamentSubmissions || []).find(
        (s: any) =>
          s.matchId === id &&
          ((userId && s.userId === userId) ||
            norm(s.userIgn) === qNorm ||
            norm(s.userUid) === qNorm ||
            norm(s.username) === qNorm)
      );

      const resolvedUserId = userId || matchedJp?.userId || matchedSub?.userId || undefined;
      const resolvedUsername = username || matchedJp?.username || matchedSub?.username || undefined;
      const resolvedIgn = ign || matchedJp?.ign || matchedSub?.userIgn || q;
      const resolvedUid = uid || matchedJp?.uid || matchedSub?.userUid || undefined;
      const disqKey = norm(resolvedUserId || resolvedUid || resolvedIgn || resolvedUsername || q);

      if (!Array.isArray(match.disqualifiedPlayers)) match.disqualifiedPlayers = [];
      const existingIdx = match.disqualifiedPlayers.findIndex((d: any) => d && d.key === disqKey);
      const disqEntry = {
        key: disqKey,
        userId: resolvedUserId,
        username: resolvedUsername,
        ign: resolvedIgn,
        uid: resolvedUid,
        reason: cleanReason,
        disqualifiedBy: adminUser,
        disqualifiedAt: Date.now(),
      };
      if (existingIdx >= 0) {
        match.disqualifiedPlayers[existingIdx] = disqEntry;
      } else {
        match.disqualifiedPlayers.push(disqEntry);
      }

      // Also update any matching submission in this match so finalize-results is never blocked by pending status
      const relatedSubs = (dbMemory.tournamentSubmissions || []).filter(
        (s: any) =>
          s.matchId === id &&
          ((resolvedUserId && s.userId === resolvedUserId) ||
            (resolvedUid && norm(s.userUid) === norm(resolvedUid)) ||
            (resolvedIgn && norm(s.userIgn) === norm(resolvedIgn)) ||
            (resolvedUsername && norm(s.username) === norm(resolvedUsername)))
      );
      for (const sub of relatedSubs) {
        if (sub.status !== 'FINALIZED') {
          sub.status = 'REJECTED';
          sub.adminReview = {
            reviewedBy: adminUser,
            reviewedAt: Date.now(),
            decision: 'DISQUALIFY_AFTER_MANUAL_REVIEW',
            notes: cleanReason,
          };
        }
      }

      // Zero out prize immediately and sync prizeDistributionPlan if results array was already drafted (before prize distribution)
      if (Array.isArray(match.results) && match.results.length > 0) {
        match.results = match.results.map((r: any) => {
          const isTarget =
            (resolvedUserId && r.userId === resolvedUserId) ||
            (resolvedUid && norm(r.uid) === norm(resolvedUid)) ||
            (resolvedIgn && norm(r.ign) === norm(resolvedIgn)) ||
            (resolvedUsername && norm(r.username) === norm(resolvedUsername));
          return isTarget
            ? { ...r, prize: 0, disqualified: true, disqualifyReason: cleanReason }
            : r;
        });
        if (match.rulesSnapshot) {
          const updatedPlan = calculateTournamentPrizes({
            match,
            rules: match.rulesSnapshot,
            participants: match.results.map((r: any, idx: number) => ({
              slot: r.slot || idx + 1,
              ign: r.ign,
              uid: r.uid || '',
              appUserId: r.userId || `manual-${r.uid || r.ign}`,
              appUsername: r.username || r.ign,
              rank: r.rank,
              kills: r.kills,
              isWinner: r.rank === 1,
              team: (r.slot || idx + 1) <= 4 ? 'A' : 'B',
              disqualified: Boolean(r.disqualified),
              disqualifyReason: r.disqualifyReason,
            })),
          });
          match.prizeDistributionPlan = updatedPlan;
          match.results = updatedPlan.participantAwards.map((pa) => ({
            slot: pa.participantSlot || (pa.participantIndex + 1),
            rank: pa.rank,
            ign: pa.ign,
            uid: pa.uid,
            kills: pa.kills,
            prize: pa.isDisqualified ? 0 : pa.shareTaka,
            userId: pa.appUserId,
            username: pa.appUsername,
            disqualified: pa.isDisqualified || undefined,
            disqualifyReason: pa.disqualifyReason || undefined,
          }));
        }
      }

      if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
      dbMemory.tournamentAuditLogs.unshift({
        id: `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        matchId: id,
        action: 'PLAYER_DISQUALIFIED_FROM_PRIZE',
        performedBy: adminUser,
        timestamp: Date.now(),
        details: disqEntry,
      });

      try {
        await saveDBAsync();
        persisted = true;
        disqEntryResult = disqEntry;
        matchResult = match;
      } catch (persistErr) {
        dbMemory.matches = preMatches;
        dbMemory.tournamentSubmissions = preSubmissions;
        dbMemory.tournamentAuditLogs = preAuditLogs;
        console.error('[PERSISTENCE ERROR] Failed to persist player disqualification:', persistErr);
        return res.status(500).json({ success: false, error: 'Database persistence failed' });
      }
    } finally {
      releaseLock();
    }

    if (persisted) {
      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/matches/${id}/disqualify-player`, 'POST', req.body);
      }
      return res.json({ success: true, disqualifiedPlayer: disqEntryResult, match: matchResult });
    }
  });

  // 16. Admin: Remove Disqualification (only before prizes distributed)
  app.delete('/api/matches/:id/disqualify-player/:key', adminAuth, async (req, res) => {
    const { id, key } = req.params;
    const adminUser = (req as any).admin?.username || 'admin';
    const releaseLock = await balanceMutex.lock();
    let persisted = false;
    let matchResult: any = null;

    try {
      const match = (dbMemory.matches || []).find((m) => m.id === id);
      if (!match) return res.status(404).json({ success: false, error: 'ম্যাচটি খুঁজে পাওয়া যায়নি।' });

      if (match.prizeDistributed) {
        return res.status(400).json({
          success: false,
          error: 'প্রাইজ বিতরণ সম্পন্ন হওয়ার পর ডিসকোয়ালিফিকেশন বাতিল করা যাবে না।',
        });
      }

      const preMatches = JSON.parse(JSON.stringify(dbMemory.matches || []));
      const preAuditLogs = JSON.parse(JSON.stringify(dbMemory.tournamentAuditLogs || []));

      const targetKey = decodeURIComponent(key).trim().toLowerCase();
      const removedEntry = (match.disqualifiedPlayers || []).find((d: any) => d && d.key === targetKey);
      if (Array.isArray(match.disqualifiedPlayers)) {
        match.disqualifiedPlayers = match.disqualifiedPlayers.filter((d: any) => d && d.key !== targetKey);
      }

      // Re-sync match.results & prizeDistributionPlan if results were already finalized/drafted
      if (removedEntry && Array.isArray(match.results) && match.results.length > 0) {
        const norm = (v?: any) => String(v || '').trim().toLowerCase();
        match.results = match.results.map((r: any) => {
          const isRestored =
            (removedEntry.userId && r.userId === removedEntry.userId) ||
            (removedEntry.uid && norm(r.uid) === norm(removedEntry.uid)) ||
            (removedEntry.ign && norm(r.ign) === norm(removedEntry.ign)) ||
            (removedEntry.username && norm(r.username) === norm(removedEntry.username));
          return isRestored
            ? { ...r, disqualified: undefined, disqualifyReason: undefined }
            : r;
        });
        if (match.rulesSnapshot) {
          const updatedPlan = calculateTournamentPrizes({
            match,
            rules: match.rulesSnapshot,
            participants: match.results.map((r: any, idx: number) => ({
              slot: r.slot || idx + 1,
              ign: r.ign,
              uid: r.uid || '',
              appUserId: r.userId || `manual-${r.uid || r.ign}`,
              appUsername: r.username || r.ign,
              rank: r.rank,
              kills: r.kills,
              isWinner: r.rank === 1,
              team: (r.slot || idx + 1) <= 4 ? 'A' : 'B',
              disqualified: Boolean(r.disqualified),
              disqualifyReason: r.disqualifyReason,
            })),
          });
          match.prizeDistributionPlan = updatedPlan;
          match.results = updatedPlan.participantAwards.map((pa) => ({
            slot: pa.participantSlot || (pa.participantIndex + 1),
            rank: pa.rank,
            ign: pa.ign,
            uid: pa.uid,
            kills: pa.kills,
            prize: pa.isDisqualified ? 0 : pa.shareTaka,
            userId: pa.appUserId,
            username: pa.appUsername,
            disqualified: pa.isDisqualified || undefined,
            disqualifyReason: pa.disqualifyReason || undefined,
          }));
        }
      }

      if (!Array.isArray(dbMemory.tournamentAuditLogs)) dbMemory.tournamentAuditLogs = [];
      dbMemory.tournamentAuditLogs.unshift({
        id: `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        matchId: id,
        action: 'PLAYER_DISQUALIFICATION_REMOVED',
        performedBy: adminUser,
        timestamp: Date.now(),
        details: { key: targetKey },
      });

      try {
        await saveDBAsync();
        persisted = true;
        matchResult = match;
      } catch (persistErr) {
        dbMemory.matches = preMatches;
        dbMemory.tournamentAuditLogs = preAuditLogs;
        console.error('[PERSISTENCE ERROR] Failed to persist disqualification removal:', persistErr);
        return res.status(500).json({ success: false, error: 'Database persistence failed' });
      }
    } finally {
      releaseLock();
    }

    if (persisted) {
      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/matches/${id}/disqualify-player/${encodeURIComponent(key)}`, 'DELETE');
      }
      return res.json({ success: true, match: matchResult });
    }
  });

  // Transactions Endpoints with Anti-Fraud & Anti-Hacking Validation
  app.get('/api/transactions', ownerAuth, (req, res) => {
    res.json(dbMemory.transactions);
  });

  // Explicit Owner-Only In-Game Credential Retrieval for Order Fulfillment (C2)
  app.get('/api/admin/transactions/:id/credentials', ownerAuth, (req, res) => {
    const { id } = req.params;
    const txn = (dbMemory.transactions || []).find((t: any) => t && (t.id === id || t.orderId === id));
    if (!txn) {
      return res.status(404).json({ success: false, error: 'Transaction not found' });
    }
    return res.json({
      success: true,
      transactionId: txn.id,
      orderId: txn.orderId,
      fulfillmentType: txn.fulfillmentType,
      inGameDetails: txn.inGameDetails || null,
    });
  });

  app.post('/api/transactions', async (req, res) => {
    try {
      const { transaction, transactions } = req.body;

      // Resolve caller authentication: must be admin OR authenticated user session
      const authHeader = req.headers.authorization;
      let isAdmin = isSyncOrigin(req) && isAuthorizedSyncRoute(req);
      let isOwner = isAdmin; // Peer is treated as owner
      let authUser: UserSession | undefined;

      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        if (token) {
          const adminSession = getActiveAdminSession(token);
          if (adminSession) {
            isAdmin = true;
            isOwner = adminSession.role === 'owner';
          } else if (token.startsWith('usr_')) {
            const session = activeUserSessions.get(token);
            if (session && Date.now() <= session.expiresAt) {
              authUser = session;
            }
          }
        }
      }

      if (!isAdmin && !authUser) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized: Authentication required to create or modify transactions.',
        });
      }

      if (isAdmin && !isOwner) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Owner role required for administrative transaction mutations.',
        });
      }

      // Protection for bulk transaction updates (admin only)
      if (transactions && Array.isArray(transactions)) {
        if (!isOwner) {
          return res.status(403).json({
            success: false,
            error: 'Forbidden: Owner or Peer access required for bulk transaction operations.',
          });
        }

        const FAKE_PATTERNS = [
          '123456', '12345678', '000000', '111111', '222222', '333333', '444444',
          '555555', '666666', '777777', '888888', '999999', 'TEST', 'FAKE', 'ASDF',
          'QWER', 'DEMO', 'DUMMY', 'SAMPLE', 'PAYMENT', 'TRXID', 'FREE', '012345',
          '987654', 'ABCD', 'XXXX',
        ];

        const sanitizeTx = (t: any) => {
          if (!t || typeof t !== 'object') return null;
          const amt = Number(t.amount);
          if (isNaN(amt) || amt <= 0 || amt > 50000) return null; // Block invalid/hack amounts

          const cleanSender = String(t.senderNumber || '').replace(/[^\d+]/g, '').slice(0, 15);
          const cleanTrx = String(t.trxId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 30).trim().toUpperCase();

          // Anti-Spam TrxID verification
          if (cleanTrx && t.type === 'deposit') {
            const isSpam =
              FAKE_PATTERNS.some((pat) => cleanTrx.includes(pat)) ||
              /^([A-Z0-9])\1+$/.test(cleanTrx) ||
              /^([A-Z0-9]{2})\1{2,}$/.test(cleanTrx);
            if (isSpam || cleanTrx.length < 5) {
              return null; // Reject fake/spam TrxID
            }
          }

          const idTsMatch = typeof t.id === 'string' ? t.id.match(/(?:^|[-_])(\d{12,13})(?:$|[-_])/) : null;
          const numericCreatedAt =
            typeof t.createdAt === 'number' && Number.isFinite(t.createdAt) && t.createdAt > 0
              ? t.createdAt
              : (idTsMatch ? Number(idTsMatch[1]) : (Date.parse(String(t.date || '')) || Date.now()));
          return {
            ...t,
            walletModule: t.type === 'topup_purchase' ? 'diamond' : (t.walletModule === 'diamond' ? 'diamond' : 'tournament'),
            amount: Math.round(amt),
            senderNumber: cleanSender,
            trxId: cleanTrx || undefined,
            status: t.status || 'pending',
            createdAt: numericCreatedAt,
            updatedAt: typeof t.updatedAt === 'number' && Number.isFinite(t.updatedAt) ? t.updatedAt : numericCreatedAt,
          };
        };

        const sanitized = transactions.map(sanitizeTx).filter(Boolean);
        // Ensure no duplicate TrxIDs exist in list
        const seenTrx = new Set<string>();
        const deduped: any[] = [];
        for (const item of sanitized) {
          if (item.trxId) {
            if (seenTrx.has(item.trxId)) continue;
            seenTrx.add(item.trxId);
          }
          deduped.push(item);
        }

        await executeFinancialMutation('admin-system', async () => {
          dbMemory.transactions = deduped;
        });
        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/transactions', 'POST', req.body);
        }
        return res.json({ success: true, transactions: dbMemory.transactions });
      }

      const FAKE_PATTERNS = [
        '123456', '12345678', '000000', '111111', '222222', '333333', '444444',
        '555555', '666666', '777777', '888888', '999999', 'TEST', 'FAKE', 'ASDF',
        'QWER', 'DEMO', 'DUMMY', 'SAMPLE', 'PAYMENT', 'TRXID', 'FREE', '012345',
        '987654', 'ABCD', 'XXXX',
      ];

      const sanitizeTx = (t: any) => {
        if (!t || typeof t !== 'object') return null;
        const amt = Number(t.amount);
        if (isNaN(amt) || amt <= 0 || amt > 50000) return null; // Block invalid/hack amounts

        const cleanSender = String(t.senderNumber || '').replace(/[^\d+]/g, '').slice(0, 15);
        const cleanTrx = String(t.trxId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 30).trim().toUpperCase();

        // Anti-Spam TrxID verification
        if (cleanTrx && t.type === 'deposit') {
          const isSpam =
            FAKE_PATTERNS.some((pat) => cleanTrx.includes(pat)) ||
            /^([A-Z0-9])\1+$/.test(cleanTrx) ||
            /^([A-Z0-9]{2})\1{2,}$/.test(cleanTrx);
          if (isSpam || cleanTrx.length < 5) {
            return null; // Reject fake/spam TrxID
          }
        }

        const idTsMatch = typeof t.id === 'string' ? t.id.match(/(?:^|[-_])(\d{12,13})(?:$|[-_])/) : null;
        const numericCreatedAt =
          typeof t.createdAt === 'number' && Number.isFinite(t.createdAt) && t.createdAt > 0
            ? t.createdAt
            : (idTsMatch ? Number(idTsMatch[1]) : (Date.parse(String(t.date || '')) || Date.now()));
        const {
          accountPassword: _ap,
          backupCodes: _bc,
          inGameDetails: _igd,
          guestAccessTokenHash: _gth,
          guestAccessExpiresAt: _gte,
          ...safeIncoming
        } = t;
        return {
          ...(isOwner ? t : safeIncoming),
          ...(isOwner && t.accountPassword !== undefined ? { accountPassword: undefined } : {}),
          walletModule: t.type === 'topup_purchase' ? 'diamond' : (t.walletModule === 'diamond' ? 'diamond' : 'tournament'),
          amount: Math.round(amt),
          senderNumber: cleanSender,
          trxId: cleanTrx || undefined,
          status: t.status || 'pending',
          createdAt: numericCreatedAt,
          updatedAt: typeof t.updatedAt === 'number' && Number.isFinite(t.updatedAt) ? t.updatedAt : numericCreatedAt,
        };
      };

      if (transaction) {
        const clean = sanitizeTx(transaction);
        if (!clean) {
          return res.status(400).json({
            success: false,
            error: 'ভুয়া বা অবৈধ Transaction ID (TrxID) সনাক্ত হয়েছে! সঠিক বিকাশ/নগদ/রকেট/উপায় TrxID দিন।',
          });
        }

        if (clean.type === 'deposit' && !isAdmin) {
          const phoneCheck = validateBdSenderPhone(clean.senderNumber);
          if (!phoneCheck.valid) {
            return res.status(400).json({
              success: false,
              error: phoneCheck.reason || 'অনুগ্রহ করে সঠিক ১১ ডিজিটের প্রেরক মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।',
            });
          }
          clean.senderNumber = phoneCheck.normalized;
          const adminReceivingNumbers = getAdminReceivingNumbers();
          if (adminReceivingNumbers.has(phoneCheck.normalized)) {
            return res.status(400).json({
              success: false,
              error: '⚠️ এটি এডমিনের টাকা গ্রহণ করার নম্বর! আপনার নিজের যে নম্বর থেকে টাকা পাঠিয়েছেন সেই প্রেরক নম্বরটি দিন।',
            });
          }

          const trxCheck = validateTrxIdFormat(clean.trxId);
          if (!trxCheck.valid) {
            return res.status(400).json({
              success: false,
              error: trxCheck.reason || 'সঠিক Transaction ID (TrxID) দিন।',
            });
          }
          clean.trxId = trxCheck.cleanTrx;
          clean.canonicalTrxId = trxCheck.canonicalTrx;
        } else if (clean.trxId) {
          clean.canonicalTrxId = canonicalizeTrxId(clean.trxId);
        }

        // If called by regular authenticated user, strictly enforce ownership and pending status
        if (!isAdmin && authUser) {
          // Regular users must NOT be allowed to submit match_entry or match_prize manually!
          if (clean.type === 'match_entry' || clean.type === 'match_prize') {
            return res.status(403).json({ success: false, error: 'Forbidden: Regular users cannot manually create match entries or prizes.' });
          }

          // Ownership validation: regular user cannot submit transaction with someone else's identity
          clean.userId = authUser.userId;
          clean.userName = authUser.username;
          if (clean.type === 'withdraw') {
            clean.walletModule = 'tournament';
          }

          // Security enforcement: client CANNOT self-approve transactions or forge delivered codes
          clean.status = 'pending';
          delete (clean as any).deliveredCode;
          delete (clean as any).isAutoDelivered;
          delete (clean as any).botExecuted;
          delete (clean as any).autoVerifiedBySmsId;
          delete (clean as any).smsVerificationStatus;
          delete (clean as any).smsMismatchReason;

          // Authoritative Balance Verification for Debits (withdrawals, topups)
          if (clean.type === 'withdraw' || clean.type === 'topup_purchase') {
            if (clean.type === 'topup_purchase') {
              const packages = getAuthoritativeTopupPackages();
              const matchedPkg = packages.find(
                (p) =>
                  !p.isArchived &&
                  ((clean.packageId && p.id === clean.packageId) ||
                    (clean.packageName && p.name.toLowerCase() === clean.packageName.toLowerCase()) ||
                    (clean.description && clean.description.toLowerCase().includes(p.name.toLowerCase())))
              );

              if (!matchedPkg) {
                return res.status(400).json({
                  success: false,
                  error: 'অনুগ্রহ করে সঠিক টপ-আপ প্যাকেজ নির্বাচন করুন।',
                });
              }

              if (matchedPkg.isOutOfStock) {
                return res.status(400).json({
                  success: false,
                  error: `দুঃখিত! "${matchedPkg.name}" প্যাকেজটি বর্তমানে আউট অফ স্টক (Out of Stock) আছে।`,
                });
              }
              // Enforce server-authoritative catalog price against client price tampering
              if (clean.amount !== matchedPkg.price) {
                console.warn(`[PRICE_TAMPER_OVERRIDDEN] User ${authUser.userId} sent ৳${clean.amount} for "${matchedPkg.name}". Overriding with authoritative price ৳${matchedPkg.price}.`);
                clean.amount = matchedPkg.price;
              }
              clean.packageId = matchedPkg.id;
              clean.packageName = matchedPkg.name;
            }

            const currentBalance =
              clean.type === 'topup_purchase'
                ? calculateDiamondWalletBalance(authUser.userId)
                : calculateUserBalance(authUser.userId);
            if (currentBalance < clean.amount) {
              return res.status(400).json({
                success: false,
                error: `অপর্যাপ্ত ${clean.type === 'topup_purchase' ? 'ডায়মন্ড ওয়ালেট' : ''} ব্যালেন্স! আপনার বর্তমান ব্যালেন্স: ৳${currentBalance}${clean.type === 'topup_purchase' ? `, প্রয়োজন ৳${clean.amount}` : ''}`,
              });
            }
          }

          // Strict daily limits for withdrawals
          if (clean.type === 'withdraw') {
            if (clean.amount < 100 || clean.amount > 200) {
              return res.status(400).json({ success: false, error: '১ দিনে সর্বনিম্ন ১০০ এবং সর্বোচ্চ ২০০ টাকা উইথড্র দিতে পারবেন!' });
            }

            const nowMs = Date.now();
            const recentWithdrawal = (dbMemory.transactions || []).find((t) =>
              t.userId === authUser!.userId &&
              t.type === 'withdraw' &&
              t.status !== 'rejected' &&
              isWithdrawalWithin24Hours(t, nowMs)
            );

            if (recentWithdrawal) {
              return res.status(400).json({ success: false, error: '১ দিনে ১ বার এর বেশি উইথড্র দেওয়া যাবে না!' });
            }
          }

          // Existing transaction mutation guard:
          const existingIdx = dbMemory.transactions.findIndex((t) => t.id === clean.id);
          if (existingIdx >= 0) {
            const existing = dbMemory.transactions[existingIdx];
            if (existing.userId && existing.userId !== authUser.userId) {
              return res.status(403).json({ success: false, error: 'Forbidden: Cannot modify transactions of another user.' });
            }
            if (existing.status !== 'pending') {
              return res.status(403).json({ success: false, error: 'Forbidden: Cannot alter status of already resolved transaction.' });
            }
            clean.status = 'pending';
          }
        }

        const canonicalCleanTrx = clean.trxId ? canonicalizeTrxId(clean.trxId) : '';
        // Anti-Hacking: Strict Canonical Duplicate TrxID check across ALL transactions (all users, deposit + topup)
        if (canonicalCleanTrx && clean.type === 'deposit') {
          const duplicate = dbMemory.transactions.find(
            (existing) =>
              existing.id !== clean.id &&
              existing.trxId &&
              canonicalizeTrxId(existing.trxId) === canonicalCleanTrx
          );
          if (duplicate) {
            return res.status(409).json({
              success: false,
              error: '⚠️ এই Transaction ID (TrxID) ইতিপূর্বে ব্যবহার করা হয়েছে! একই TrxID দ্বিতীয়বার ব্যবহার করা যাবে না।',
            });
          }

          if (!Array.isArray(dbMemory.mfsSmsRecords)) dbMemory.mfsSmsRecords = [];
          const alreadyMatchedSms = dbMemory.mfsSmsRecords.find(
            (r: any) => r && r.canonicalTrxId === canonicalCleanTrx && r.status === 'matched' && r.matchedTransactionId !== clean.id
          );
          if (alreadyMatchedSms) {
            return res.status(409).json({
              success: false,
              error: '⚠️ এই Transaction ID (TrxID) ইতিপূর্বে আরেকটি ডিপোজিটে ভেরিফাই হয়ে গেছে!',
            });
          }
        }

        const targetUserId = clean.userId || 'admin-system';
        let createdNotif: any = null;
        let updatedUserBalance: number | undefined;
        let updatedDiamondBalance: number | undefined;
        let autoApproved = false;

        await executeFinancialMutation(
          targetUserId,
          async () => {
            // Re-check canonical duplicate inside financial + cluster trx lock to eliminate cross-user race conditions
            if (canonicalCleanTrx && clean.type === 'deposit') {
              const raceDup = dbMemory.transactions.find(
                (existing) =>
                  existing.id !== clean.id &&
                  existing.trxId &&
                  canonicalizeTrxId(existing.trxId) === canonicalCleanTrx
              );
              if (raceDup) {
                const dupErr: any = new Error('⚠️ এই Transaction ID (TrxID) ইতিপূর্বে ব্যবহার করা হয়েছে! একই TrxID দ্বিতীয়বার ব্যবহার করা যাবে না।');
                dupErr.status = 409;
                throw dupErr;
              }
            }

            const activeDepositMode = dbMemory.settings?.depositMode === 'instant' ? 'instant' : 'admin_review';
            if (clean.type === 'deposit' && !isAdmin && canonicalCleanTrx) {
              if (!Array.isArray(dbMemory.mfsSmsRecords)) dbMemory.mfsSmsRecords = [];
              const matchedSms = dbMemory.mfsSmsRecords.find(
                (r: any) => r && r.canonicalTrxId === canonicalCleanTrx && r.status === 'unmatched'
              );

              if (matchedSms) {
                const methodMismatch =
                  String(matchedSms.method || '').toLowerCase() !== String(clean.method || '').toLowerCase();
                const amountMismatch = Math.round(Number(matchedSms.amount)) !== Math.round(Number(clean.amount));
                const smsNormPhone = matchedSms.senderNumber ? normalizeBdPhoneStrict(matchedSms.senderNumber) : '';
                const cleanNormPhone = clean.senderNumber ? normalizeBdPhoneStrict(clean.senderNumber) : '';
                const missingSender = !smsNormPhone || !cleanNormPhone;
                const senderMismatch = Boolean(smsNormPhone && cleanNormPhone && smsNormPhone !== cleanNormPhone);

                if (activeDepositMode === 'instant') {
                  if (methodMismatch) {
                    const err: any = new Error(
                      `⚠️ পেমেন্ট মেথড মিলছে না! এই TrxID-টি ${matchedSms.method} থেকে এসেছে, ${clean.method} থেকে নয়।`
                    );
                    err.status = 400;
                    throw err;
                  }
                  if (amountMismatch) {
                    const err: any = new Error(
                      `⚠️ টাকার পরিমাণ মিলছে না! এই TrxID দিয়ে ৳${matchedSms.amount} পাঠানো হয়েছে, ৳${clean.amount} নয়।`
                    );
                    err.status = 400;
                    throw err;
                  }
                  if (senderMismatch) {
                    const err: any = new Error(
                      `⚠️ প্রেরক মোবাইল নম্বর মিলছে না! আপনি যে নম্বরটি দিয়েছেন (${clean.senderNumber}) সেটি দিয়ে এই TrxID-এর টাকা পাঠানো হয়নি। সঠিক প্রেরক নম্বর দিন।`
                    );
                    err.status = 400;
                    throw err;
                  }
                  if (missingSender) {
                    // Fail closed: never auto-approve when SMS or txn sender phone cannot be verified
                    clean.status = 'pending';
                    clean.smsVerificationStatus = 'mismatch';
                    clean.smsMismatchReason = !smsNormPhone
                      ? 'SMS-এ প্রেরক নম্বর পাওয়া যায়নি (ম্যানুয়াল রিভিউ প্রয়োজন)'
                      : 'ডিপোজিটে প্রেরক নম্বর অনুপস্থিত';
                  } else {
                    // Exact Match in Instant Auto Mode: verify and credit within <1 second!
                    clean.status = 'approved';
                    clean.autoVerifiedBySmsId = matchedSms.id;
                    clean.smsVerificationStatus = 'matched';
                    clean.description = `${clean.walletModule === 'diamond' ? '💎 Diamond Wallet ' : ''}⚡ Auto-Verified Deposit via ${clean.method} (TrxID: ${clean.trxId})`;
                    clean.updatedAt = Date.now();
                    matchedSms.status = 'matched';
                    matchedSms.matchedTransactionId = clean.id;
                    matchedSms.matchedUserId = clean.userId;
                    matchedSms.matchedAt = Date.now();
                    autoApproved = true;
                  }
                } else {
                  // Admin Review mode: never auto-credit, but annotate real SMS match/mismatch hint for Admin
                  if (methodMismatch || amountMismatch || senderMismatch || missingSender) {
                    const reasons: string[] = [];
                    if (methodMismatch) reasons.push(`মেথড অমিল (SMS: ${matchedSms.method})`);
                    if (amountMismatch) reasons.push(`টাকা অমিল (SMS: ৳${matchedSms.amount})`);
                    if (senderMismatch) reasons.push(`প্রেরক নম্বর অমিল (SMS: ${matchedSms.senderNumber})`);
                    else if (missingSender) reasons.push(!smsNormPhone ? 'SMS-এ প্রেরক নম্বর পাওয়া যায়নি' : 'ডিপোজিটে প্রেরক নম্বর অনুপস্থিত');
                    clean.smsVerificationStatus = 'mismatch';
                    clean.smsMismatchReason = reasons.join(' • ');
                  } else {
                    clean.smsVerificationStatus = 'matched';
                    clean.autoVerifiedBySmsId = matchedSms.id;
                  }
                }
              } else if (activeDepositMode === 'instant') {
                clean.smsVerificationStatus = 'awaiting_sms';
                clean.description = `${clean.walletModule === 'diamond' ? '💎 Diamond Wallet ' : ''}Deposit Request via ${clean.method} (TrxID: ${clean.trxId}) - Awaiting Auto SMS Verification`;
              }
            }

            const idx = dbMemory.transactions.findIndex((t) => t.id === clean.id);
            if (!isAdmin && authUser && idx >= 0) {
              const existingLocked = dbMemory.transactions[idx];
              if (existingLocked.userId && existingLocked.userId !== authUser.userId) {
                const err: any = new Error('Forbidden: Cannot modify transactions of another user.');
                err.status = 403;
                throw err;
              }
              if (existingLocked.status !== 'pending') {
                const err: any = new Error('Forbidden: Cannot alter status of already resolved transaction.');
                err.status = 403;
                throw err;
              }
              clean.status = 'pending';
            }

            if (!isAdmin && authUser && (clean.type === 'withdraw' || clean.type === 'topup_purchase')) {
              const prevEntry = idx >= 0 ? dbMemory.transactions[idx] : null;
              const prevPendingDebit =
                prevEntry &&
                prevEntry.type === clean.type &&
                prevEntry.status !== 'rejected' &&
                (clean.type !== 'topup_purchase' || !prevEntry.paymentMethod || prevEntry.paymentMethod === 'wallet')
                  ? (Number(prevEntry.amount) || 0)
                  : 0;
              const authoritativeAvailable =
                (clean.type === 'topup_purchase'
                  ? calculateDiamondWalletBalance(authUser.userId)
                  : calculateUserBalance(authUser.userId)) + prevPendingDebit;
              if (authoritativeAvailable < clean.amount) {
                const err: any = new Error(
                  `অপর্যাপ্ত ${clean.type === 'topup_purchase' ? 'ডায়মন্ড ওয়ালেট' : ''} ব্যালেন্স! আপনার বর্তমান ব্যালেন্স: ৳${authoritativeAvailable}${clean.type === 'topup_purchase' ? `, প্রয়োজন ৳${clean.amount}` : ''}`
                );
                err.status = 400;
                throw err;
              }

              if (clean.type === 'withdraw') {
                const nowMs = Date.now();
                const recentWithdrawal = (dbMemory.transactions || []).find((t) =>
                  t.id !== clean.id &&
                  t.userId === authUser.userId &&
                  t.type === 'withdraw' &&
                  t.status !== 'rejected' &&
                  isWithdrawalWithin24Hours(t, nowMs)
                );
                if (recentWithdrawal) {
                  const err: any = new Error('১ দিনে ১ বার এর বেশি উইথড্র দেওয়া যাবে না!');
                  err.status = 400;
                  throw err;
                }
              }
            }

            const oldStatus = idx >= 0 ? String(dbMemory.transactions[idx].status || '').toLowerCase() : '';
            if (idx >= 0) {
              dbMemory.transactions[idx] = clean;
            } else {
              dbMemory.transactions.unshift(clean);
            }

            if (clean.type === 'deposit' && (clean.status === 'approved' || clean.status === 'completed')) {
              if (oldStatus !== 'approved' && oldStatus !== 'completed') {
                processReferralBonusIfEligible(clean);
              }
            }

            if (clean.userId) {
              updatedUserBalance = updateUserBalanceCache(clean.userId);
              updatedDiamondBalance = updateUserDiamondBalanceCache(clean.userId);
            }

            if (clean.type === 'deposit' || clean.type === 'withdraw') {
              const notifId = `NOTIF-TXN-${clean.id}`;
              const isDiamondWalletTxn = clean.walletModule === 'diamond';
              const walletLabel = isDiamondWalletTxn ? 'ডায়মন্ড ওয়ালেটে' : 'ওয়ালেটে';
              const targetLinkTab = isDiamondWalletTxn ? 'diamond_wallet' : 'wallet';
              if (clean.type === 'deposit' && clean.status === 'pending') {
                createdNotif = {
                  id: notifId,
                  userId: clean.userId,
                  title: isDiamondWalletTxn
                    ? `💎 ৳${clean.amount} ডায়মন্ড অ্যাড মানি রিকোয়েস্ট জমা হয়েছে`
                    : `⏳ ৳${clean.amount} অ্যাড মানি রিকোয়েস্ট জমা হয়েছে`,
                  message:
                    clean.smsVerificationStatus === 'awaiting_sms'
                      ? `আপনার ${clean.method || 'bKash'} (${clean.senderNumber || ''}) থেকে পাঠানো ৳${clean.amount} টাকা অ্যাড মানি রিকোয়েস্ট জমা হয়েছে (TrxID: ${clean.trxId})। পেমেন্ট SMS ম্যাচ হওয়া মাত্রই অটোমেটিক ${walletLabel} যোগ হবে।`
                      : `আপনার ${clean.method || 'bKash'} (${clean.senderNumber || ''}) থেকে পাঠানো ৳${clean.amount} টাকা অ্যাড মানি রিকোয়েস্ট সাবমিট হয়েছে${clean.trxId ? ` (TrxID: ${clean.trxId})` : ''}। এডমিন যাচাই করে অনুমোদন দিলেই ${walletLabel} যোগ হবে।`,
                  timestamp: 'just now',
                  read: false,
                  category: 'deposit',
                  linkTab: targetLinkTab,
                };
              } else if (clean.type === 'deposit' && clean.status === 'approved') {
                createdNotif = {
                  id: notifId,
                  userId: clean.userId,
                  title: autoApproved
                    ? `⚡ অটো ভেরিফায়েড! ${walletLabel} ৳${clean.amount} যোগ হয়েছে`
                    : `${isDiamondWalletTxn ? '💎' : '💰'} ${walletLabel} ৳${clean.amount} টাকা যোগ হয়েছে!`,
                  message: autoApproved
                    ? `আপনার ${clean.method || 'bKash'} (${clean.senderNumber || ''}) পেমেন্ট (TrxID: ${clean.trxId}) স্বয়ংক্রিয়ভাবে যাচাই হয়ে ৳${clean.amount} ${walletLabel} যোগ হয়েছে!`
                    : clean.description || `অ্যাডমিন আপনার ${walletLabel} ৳${clean.amount} টাকা যোগ করেছেন।`,
                  timestamp: 'just now',
                  read: false,
                  category: 'deposit',
                  linkTab: targetLinkTab,
                };
              } else if (clean.type === 'withdraw' && clean.status === 'pending') {
                createdNotif = {
                  id: notifId,
                  userId: clean.userId,
                  title: `⏳ ৳${clean.amount} টাকা উইথড্র রিকোয়েস্ট পেন্ডিং`,
                  message: `আপনার ${clean.method || 'bKash'} (${clean.senderNumber || ''}) নম্বরে ৳${clean.amount} টাকা ক্যাশআউট রিকোয়েস্ট জমা হয়েছে। এডমিন অতি শীঘ্রই টাকা সেন্ড করবেন।`,
                  timestamp: 'just now',
                  read: false,
                  category: 'deposit',
                  linkTab: targetLinkTab,
                };
              } else if (clean.type === 'withdraw' && clean.status === 'approved') {
                createdNotif = {
                  id: notifId,
                  userId: clean.userId,
                  title: `🎁 ${isDiamondWalletTxn ? 'ডায়মন্ড ওয়ালেট' : 'ক্যাশ পেমেন্ট'} / ব্যালেন্স আপডেট (৳${clean.amount})`,
                  message: clean.description || `আপনার একাউন্টে ৳${clean.amount} টাকা লেনদেন সম্পন্ন হয়েছে।`,
                  timestamp: 'just now',
                  read: false,
                  category: 'deposit',
                  linkTab: targetLinkTab,
                };
              }

              if (createdNotif) {
                if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
                dbMemory.notifications = dbMemory.notifications.filter((n: any) => n && n.id !== notifId);
                dbMemory.notifications.unshift(createdNotif);
                if (dbMemory.notifications.length > 50) {
                  dbMemory.notifications = dbMemory.notifications.slice(0, 50);
                }
              }
            }
          },
          canonicalCleanTrx && clean.type === 'deposit' ? `trx-lock-${canonicalCleanTrx}` : undefined
        );
        emitTransactionSseEvent('transaction_created', clean);
        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/transactions', 'POST', req.body);
        }
        if (createdNotif) {
          await dispatchPushWithBoundedWait({
            title: createdNotif.title,
            message: createdNotif.message,
            linkTab: createdNotif.linkTab,
            id: createdNotif.id,
            userId: createdNotif.userId,
            targetAudience: 'user',
          });
        }
        if (!isAdmin && clean.type === 'deposit' && clean.status === 'pending') {
          await dispatchPushWithBoundedWait({
            id: `NOTIF-ADMIN-DEP-${clean.id}`,
            title: `💰 নতুন ডিপোজিট রিকোয়েস্ট (৳${clean.amount})`,
            message: `${clean.userName || 'একজন ইউজার'} ${clean.method || ''} মাধ্যমে ৳${clean.amount} ডিপোজিট রিকোয়েস্ট পাঠিয়েছেন। TrxID: ${clean.trxId || 'N/A'}`,
            linkTab: clean.walletModule === 'diamond' ? 'diamond_deposits' : 'deposits',
            category: 'deposit',
            targetAudience: 'admin',
          });
        } else if (!isAdmin && clean.type === 'withdraw' && clean.status === 'pending') {
          await dispatchPushWithBoundedWait({
            id: `NOTIF-ADMIN-WD-${clean.id}`,
            title: `💸 নতুন উইথড্র রিকোয়েস্ট (৳${clean.amount})`,
            message: `${clean.userName || 'একজন ইউজার'} ${clean.method || ''} (${clean.receiverNumber || ''}) নম্বরে ৳${clean.amount} উইথড্র রিকোয়েস্ট করেছেন।`,
            linkTab: 'deposits',
            category: 'deposit',
            targetAudience: 'admin',
          });
        }
        return res.json({
          success: true,
          autoApproved,
          transaction: isOwner ? clean : sanitizeTransactionForUser(clean),
          ...(isOwner ? { transactions: dbMemory.transactions } : {}),
          ...(updatedUserBalance !== undefined ? { balance: updatedUserBalance } : {}),
          ...(updatedDiamondBalance !== undefined ? { diamondBalance: updatedDiamondBalance } : {}),
          notification: createdNotif || undefined,
        });
      }

      return res.status(400).json({ success: false, error: 'Missing transaction or transactions payload.' });
    } catch (err: any) {
      console.error('Transaction handling error:', err);
      const status = err && typeof err.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: err?.status ? err.message : 'Internal server error' });
    }
  });

  app.put('/api/transactions/:id', ownerAuth, async (req, res) => {
    try {
      const { id } = req.params;
      const { status, deliveredCode } = req.body;

      const ALLOWED_STATUSES = ['pending', 'approved', 'rejected', 'completed', 'cancelled'];
      let normalizedInputStatus: string | undefined;
      if (status !== undefined) {
        normalizedInputStatus = String(status).trim().toLowerCase();
        if (!ALLOWED_STATUSES.includes(normalizedInputStatus)) {
          return res.status(400).json({ error: `Invalid transaction status: ${status}` });
        }
      }

      const txn = dbMemory.transactions.find((t) => t.id === id);
      if (!txn) {
        return res.status(404).json({ error: 'Transaction not found' });
      }

      const targetUserId = txn.userId || 'admin-system';
      let statusNotif: any = null;
      let updatedUserBalance: number | undefined;
      let updatedDiamondBalance: number | undefined;

      const updatedTransaction = await executeFinancialMutation(targetUserId, async () => {
        const idx = dbMemory.transactions.findIndex((t) => t.id === id);
        if (idx === -1) {
          const notFoundErr: any = new Error('Transaction not found');
          notFoundErr.status = 404;
          throw notFoundErr;
        }
        const current = dbMemory.transactions[idx];
        const oldStatus = String(current.status || '').toLowerCase();
        if (normalizedInputStatus) {
          current.status = normalizedInputStatus as any;
        }
        if (typeof deliveredCode === 'string' && deliveredCode.trim().length > 0) {
          current.deliveredCode = deliveredCode.trim();
        }
        const nowTs = Date.now();
        if (!current.createdAt) {
          const idTsMatch = typeof current.id === 'string' ? current.id.match(/(?:^|[-_])(\d{12,13})(?:$|[-_])/) : null;
          current.createdAt = (idTsMatch ? Number(idTsMatch[1]) : 0) || Date.parse(String(current.date || '')) || nowTs;
        }
        current.updatedAt = nowTs;

        if (current.userId) {
          updatedUserBalance = updateUserBalanceCache(current.userId);
          updatedDiamondBalance = updateUserDiamondBalanceCache(current.userId);
        }

        const normStatus = String(normalizedInputStatus || current.status || '').toLowerCase();
        const statusChanged = oldStatus !== normStatus;
        const notifId = `NOTIF-TXN-${id}-${normStatus}`;
        const isDiamondWalletTxn = current.walletModule === 'diamond';
        const walletLabel = isDiamondWalletTxn ? 'ডায়মন্ড ওয়ালেটে' : 'ওয়ালেটে';
        const targetLinkTab = isDiamondWalletTxn ? 'diamond_wallet' : 'wallet';

        if (statusChanged && (normStatus === 'approved' || normStatus === 'completed')) {
          if (current.type === 'deposit' && current.trxId) {
            const cTrx = canonicalizeTrxId(current.trxId);
            if (Array.isArray(dbMemory.mfsSmsRecords) && cTrx) {
              const smsRec = dbMemory.mfsSmsRecords.find(
                (r: any) => r && r.canonicalTrxId === cTrx && r.status === 'unmatched'
              );
              if (smsRec) {
                smsRec.status = 'matched';
                smsRec.matchedTransactionId = current.id;
                smsRec.matchedUserId = current.userId;
                smsRec.matchedAt = Date.now();
              }
            }
          }
          if (current.type === 'deposit') {
            if (oldStatus !== 'approved' && oldStatus !== 'completed') {
              processReferralBonusIfEligible(current);
              if (current.userId) {
                updatedUserBalance = updateUserBalanceCache(current.userId);
                updatedDiamondBalance = updateUserDiamondBalanceCache(current.userId);
              }
            }
            statusNotif = {
              id: notifId,
              userId: current.userId,
              title: isDiamondWalletTxn
                ? `💎 ডায়মন্ড অ্যাড মানি সফল হয়েছে! (+৳${current.amount} ${current.method || 'bKash'})`
                : `💰 অ্যাড মানি সফল হয়েছে! (+৳${current.amount} ${current.method || 'bKash'})`,
              message: isDiamondWalletTxn
                ? `আপনার ৳${current.amount} টাকা ডায়মন্ড শপ ডিপোজিট ভেরিফাই করা হয়েছে এবং ডায়মন্ড ওয়ালেটে যোগ হয়েছে। এখনই শপ থেকে ডায়মন্ড কিনুন!`
                : `আপনার ৳${current.amount} টাকা ডিপোজিট ভেরিফাই করা হয়েছে এবং ওয়ালেটে যোগ হয়েছে। এখনই টুর্নামেন্টে জয়েন করুন!`,
              timestamp: 'just now',
              read: false,
              category: 'deposit',
              linkTab: targetLinkTab,
            };
          } else if (current.type === 'withdraw') {
            statusNotif = {
              id: notifId,
              userId: current.userId,
              title: `🎉 উইথড্র পরিশোধ করা হয়েছে! (৳${current.amount} ${current.method || 'bKash'})`,
              message: `আপনার ৳${current.amount} টাকা উইথড্র সফলভাবে পরিশোধ করা হয়েছে। ${current.method || 'bKash'} (${current.senderNumber || ''}) চেক করুন!`,
              timestamp: 'just now',
              read: false,
              category: 'deposit',
              linkTab: targetLinkTab,
            };
          } else if (current.type === 'topup_purchase') {
            statusNotif = {
              id: notifId,
              userId: current.userId,
              title: `💎 ডায়মন্ড টপ-আপ সম্পন্ন হয়েছে! (${current.packageName || 'Top-Up'})`,
              message: `আপনার ${current.packageName || 'ডায়মন্ড'} অর্ডারটি (ID: ${current.targetUid || current.orderId || 'N/A'}) সফলভাবে ডেলিভারি করা হয়েছে! শপ অর্ডার হিস্টোরি চেক করুন।`,
              timestamp: 'just now',
              read: false,
              category: 'shop',
              linkTab: 'shop',
              openOrders: true,
            };
          }
        } else if (statusChanged && (normStatus === 'rejected' || normStatus === 'cancelled')) {
          if (current.type === 'deposit') {
            statusNotif = {
              id: notifId,
              userId: current.userId,
              title: `❌ ${isDiamondWalletTxn ? 'ডায়মন্ড ' : ''}অ্যাড মানি রিকোয়েস্ট বাতিল হয়েছে (৳${current.amount})`,
              message: `আপনার ৳${current.amount} টাকা (${current.method || 'bKash'}${current.trxId ? `, TrxID: ${current.trxId}` : ''}) ডিপোজিট রিকোয়েস্ট বাতিল করা হয়েছে।`,
              timestamp: 'just now',
              read: false,
              category: 'deposit',
              linkTab: targetLinkTab,
            };
          } else if (current.type === 'withdraw') {
            statusNotif = {
              id: notifId,
              userId: current.userId,
              title: `↩️ উইথড্র বাতিল ও ব্যালেন্স রিফান্ড (৳${current.amount})`,
              message: `আপনার ৳${current.amount} টাকা উইথড্র রিকোয়েস্ট বাতিল করা হয়েছে এবং টাকা আপনার ${walletLabel} রিফান্ড করা হয়েছে।`,
              timestamp: 'just now',
              read: false,
              category: 'deposit',
              linkTab: targetLinkTab,
            };
          } else if (current.type === 'topup_purchase') {
            const isWalletOrder = !current.paymentMethod || String(current.paymentMethod).toLowerCase() === 'wallet';
            statusNotif = {
              id: notifId,
              userId: current.userId,
              title: isWalletOrder
                ? `↩️ টপ-আপ অর্ডার বাতিল ও রিফান্ড (${current.packageName || 'Top-Up'})`
                : `❌ টপ-আপ অর্ডার বাতিল (${current.packageName || 'Top-Up'})`,
              message: isWalletOrder
                ? `আপনার ${current.packageName || 'ডায়মন্ড'} অর্ডারটি বাতিল করা হয়েছে এবং ৳${current.amount} আপনার ডায়মন্ড ওয়ালেটে রিফান্ড হয়েছে।`
                : `আপনার ${current.packageName || 'ডায়মন্ড'} অর্ডারটি (${current.method || 'Send Money'}${current.trxId ? `, TrxID: ${current.trxId}` : ''}) পেমেন্ট যাচাই না হওয়ায় বাতিল করা হয়েছে।`,
              timestamp: 'just now',
              read: false,
              category: 'shop',
              linkTab: 'shop',
              openOrders: true,
            };
          }
        }

        if (statusNotif) {
          if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
          dbMemory.notifications = dbMemory.notifications.filter((n: any) => n && n.id !== notifId);
          dbMemory.notifications.unshift(statusNotif);
          if (dbMemory.notifications.length > 50) {
            dbMemory.notifications = dbMemory.notifications.slice(0, 50);
          }
        }

        return current;
      });

      emitTransactionSseEvent('transaction_updated', updatedTransaction);

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/transactions/${id}`, 'PUT', req.body);
      }
      if (statusNotif && process.env.NODE_ENV !== 'test') {
        broadcastAllPush({
          title: statusNotif.title,
          message: statusNotif.message,
          linkTab: statusNotif.linkTab,
          openOrders: Boolean(statusNotif.openOrders),
          category: statusNotif.category,
          id: statusNotif.id,
          userId: statusNotif.userId,
        }).catch(() => {});
      }
      return res.json({
        success: true,
        transaction: updatedTransaction,
        ...(updatedUserBalance !== undefined ? { balance: updatedUserBalance } : {}),
        ...(updatedDiamondBalance !== undefined ? { diamondBalance: updatedDiamondBalance } : {}),
        notification: statusNotif || undefined,
      });
    } catch (err: any) {
      if (err && err.status === 404) {
        return res.status(404).json({ error: 'Transaction not found' });
      }
      console.error('Transaction PUT error:', err);
      const statusCode = err && typeof err.status === 'number' ? err.status : 500;
      return res.status(statusCode).json({ error: err?.status ? err.message : 'Internal server error' });
    }
  });

  const ensureMfsWebhookSecret = async (): Promise<string> => {
    if (dbMemory.settings?.mfsWebhookSecret && String(dbMemory.settings.mfsWebhookSecret).trim().length >= 16) {
      return String(dbMemory.settings.mfsWebhookSecret);
    }
    try {
      return await executeNonFinancialMutation(
        ['settings'],
        () => {
          if (!dbMemory.settings) (dbMemory as any).settings = {};
          if (dbMemory.settings.mfsWebhookSecret && String(dbMemory.settings.mfsWebhookSecret).trim().length >= 16) {
            throw { status: 200, secret: String(dbMemory.settings.mfsWebhookSecret) };
          }
          dbMemory.settings.mfsWebhookSecret = `mfs_wh_${crypto.randomBytes(18).toString('hex')}`;
          return String(dbMemory.settings.mfsWebhookSecret);
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      );
    } catch (err: any) {
      if (err && err.status === 200 && err.secret) {
        return err.secret;
      }
      throw err;
    }
  };

  const verifyWebhookSecret = (provided: string, expected: string): boolean => {
    if (!provided || !expected) return false;
    try {
      const a = Buffer.from(provided);
      const b = Buffer.from(expected);
      if (a.length !== b.length) return false;
      return crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  };

  const mfsWebhookRateBuckets = new Map<string, { count: number; resetAt: number }>();

  // Real MFS SMS Webhook Receiver (for bKash / Nagad / Rocket / Upay Send Money SMS auto-verification)
  app.post('/api/mfs/sms-webhook', async (req, res) => {
    try {
      const isClusterSync = isSyncOrigin(req) && isAuthorizedSyncRoute(req);
      if (!isClusterSync) {
        const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown');
        const nowMs = Date.now();
        let bucket = mfsWebhookRateBuckets.get(clientIp);
        if (!bucket || nowMs >= bucket.resetAt) {
          bucket = { count: 0, resetAt: nowMs + 10_000 };
          mfsWebhookRateBuckets.set(clientIp, bucket);
        }
        bucket.count += 1;
        if (bucket.count > 25) {
          return res.status(429).json({
            success: false,
            error: 'Too many webhook requests. Please slow down.',
          });
        }
      }

      const authHeader = req.headers.authorization;
      let isAuthorized = isClusterSync;
      if (!isAuthorized && authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        const adminSession = getActiveAdminSession(token);
        if (adminSession && adminSession.role === 'owner') {
          isAuthorized = true;
        }
      }

      if (!isAuthorized) {
        // Security: accept webhook secret ONLY via X-Webhook-Secret header (never URL query params or request body)
        const providedSecret = String(req.headers['x-webhook-secret'] || '').trim();
        const configuredSecret = String(
          dbMemory.settings?.mfsWebhookSecret || process.env.MFS_WEBHOOK_SECRET || ''
        ).trim();
        if (!configuredSecret || !verifyWebhookSecret(providedSecret, configuredSecret)) {
          return res.status(401).json({
            success: false,
            error: 'Unauthorized: Valid X-Webhook-Secret header or Owner session required.',
          });
        }
      }

      const parsed = parseMfsSmsPayload(req.body || {});
      if (!parsed.valid || !parsed.method || !parsed.amount || !parsed.canonicalTrxId || !parsed.trxId) {
        return res.status(400).json({
          success: false,
          isOutgoing: Boolean(parsed.isOutgoing),
          error: parsed.reason || 'SMS পার্স করা যায়নি।',
        });
      }

      const sourceDevice = String(req.body?.device || req.body?.sourceDevice || req.headers['x-device-id'] || 'SMS Forwarder').slice(0, 60);
      let record: any = null;
      let matchedTxn: any = null;
      let matchedUserBalance: number | undefined;
      let matchedUserDiamondBalance: number | undefined;
      let matchedNotif: any = null;
      let isDuplicateSms = false;

      const mutationUserId = (() => {
        const pendingMatch = (dbMemory.transactions || []).find(
          (t: any) =>
            t &&
            t.type === 'deposit' &&
            t.status === 'pending' &&
            t.trxId &&
            canonicalizeTrxId(t.trxId) === parsed.canonicalTrxId
        );
        return pendingMatch?.userId || 'admin-system';
      })();

      await executeFinancialMutation(
        mutationUserId,
        async () => {
          if (!Array.isArray(dbMemory.mfsSmsRecords)) dbMemory.mfsSmsRecords = [];

          const existingSms = dbMemory.mfsSmsRecords.find(
            (r: any) => r && r.canonicalTrxId === parsed.canonicalTrxId
          );
          if (existingSms) {
            record = existingSms;
            isDuplicateSms = true;
            return;
          }

          // Check if TrxID was already consumed by an approved transaction
          const alreadyApprovedTxn = (dbMemory.transactions || []).find(
            (t: any) =>
              t &&
              t.trxId &&
              canonicalizeTrxId(t.trxId) === parsed.canonicalTrxId &&
              (t.status === 'approved' || t.status === 'completed')
          );

          record = {
            id: `SMS-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
            method: parsed.method,
            amount: parsed.amount,
            trxId: parsed.trxId,
            canonicalTrxId: parsed.canonicalTrxId,
            senderNumber: parsed.senderNumber,
            rawMessage: parsed.rawMessage.slice(0, 500),
            receivedAt: Date.now(),
            sourceDevice,
            status: alreadyApprovedTxn ? 'matched' : 'unmatched',
            ...(alreadyApprovedTxn
              ? {
                  matchedTransactionId: alreadyApprovedTxn.id,
                  matchedUserId: alreadyApprovedTxn.userId,
                  matchedAt: Date.now(),
                }
              : {}),
          };

          dbMemory.mfsSmsRecords.unshift(record);
          if (dbMemory.mfsSmsRecords.length > 500) {
            dbMemory.mfsSmsRecords = dbMemory.mfsSmsRecords.slice(0, 500);
          }

          // Retroactive Auto-Match for pending deposits waiting in Instant Auto mode
          if (!alreadyApprovedTxn && dbMemory.settings?.depositMode === 'instant') {
            const pendingDeposit = (dbMemory.transactions || []).find(
              (t: any) =>
                t &&
                t.type === 'deposit' &&
                t.status === 'pending' &&
                t.trxId &&
                canonicalizeTrxId(t.trxId) === parsed.canonicalTrxId
            );

            if (pendingDeposit) {
              const methodMismatch =
                String(pendingDeposit.method || '').toLowerCase() !== parsed.method!.toLowerCase();
              const amountMismatch = Math.round(Number(pendingDeposit.amount)) !== Math.round(parsed.amount!);
              const smsNormPhone = parsed.senderNumber ? normalizeBdPhoneStrict(parsed.senderNumber) : '';
              const txnNormPhone = pendingDeposit.senderNumber
                ? normalizeBdPhoneStrict(pendingDeposit.senderNumber)
                : '';
              const missingSender = !smsNormPhone || !txnNormPhone;
              const senderMismatch = Boolean(smsNormPhone && txnNormPhone && smsNormPhone !== txnNormPhone);

              if (methodMismatch || amountMismatch || senderMismatch || missingSender) {
                const reasons: string[] = [];
                if (methodMismatch) reasons.push(`মেথড অমিল (SMS: ${parsed.method})`);
                if (amountMismatch) reasons.push(`টাকা অমিল (SMS: ৳${parsed.amount})`);
                if (senderMismatch) reasons.push(`প্রেরক নম্বর অমিল (SMS: ${parsed.senderNumber})`);
                else if (missingSender) reasons.push(!smsNormPhone ? 'SMS-এ প্রেরক নম্বর পাওয়া যায়নি' : 'ডিপোজিটে প্রেরক নম্বর পাওয়া যায়নি');
                pendingDeposit.smsVerificationStatus = 'mismatch';
                pendingDeposit.smsMismatchReason = reasons.join(' • ');
                pendingDeposit.updatedAt = Date.now();
                matchedTxn = pendingDeposit;
              } else {
                pendingDeposit.status = 'approved';
                pendingDeposit.autoVerifiedBySmsId = record.id;
                pendingDeposit.smsVerificationStatus = 'matched';
                pendingDeposit.description = `${pendingDeposit.walletModule === 'diamond' ? '💎 Diamond Wallet ' : ''}⚡ Auto-Verified Deposit via ${pendingDeposit.method} (TrxID: ${pendingDeposit.trxId})`;
                pendingDeposit.updatedAt = Date.now();

                record.status = 'matched';
                record.matchedTransactionId = pendingDeposit.id;
                record.matchedUserId = pendingDeposit.userId;
                record.matchedAt = Date.now();

                processReferralBonusIfEligible(pendingDeposit);
                if (pendingDeposit.userId) {
                  matchedUserBalance = updateUserBalanceCache(pendingDeposit.userId);
                  matchedUserDiamondBalance = updateUserDiamondBalanceCache(pendingDeposit.userId);
                }

                const isDiamondDep = pendingDeposit.walletModule === 'diamond';
                const depWalletLabel = isDiamondDep ? 'ডায়মন্ড ওয়ালেটে' : 'ওয়ালেটে';
                const notifId = `NOTIF-TXN-${pendingDeposit.id}-approved`;
                matchedNotif = {
                  id: notifId,
                  userId: pendingDeposit.userId,
                  title: `⚡ অটো ভেরিফায়েড! ${depWalletLabel} ৳${pendingDeposit.amount} যোগ হয়েছে`,
                  message: `আপনার ${pendingDeposit.method || 'bKash'} (${pendingDeposit.senderNumber || ''}) পেমেন্ট (TrxID: ${pendingDeposit.trxId}) স্বয়ংক্রিয়ভাবে যাচাই হয়ে ৳${pendingDeposit.amount} ${depWalletLabel} যোগ হয়েছে!`,
                  timestamp: 'just now',
                  read: false,
                  category: 'deposit',
                  linkTab: isDiamondDep ? 'diamond_wallet' : 'wallet',
                };
                if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
                dbMemory.notifications = dbMemory.notifications.filter((n: any) => n && n.id !== notifId);
                dbMemory.notifications.unshift(matchedNotif);
                if (dbMemory.notifications.length > 50) {
                  dbMemory.notifications = dbMemory.notifications.slice(0, 50);
                }
                matchedTxn = pendingDeposit;
              }
            }
          }
        },
        `trx-lock-${parsed.canonicalTrxId}`
      );

      if (matchedTxn) {
        emitTransactionSseEvent('transaction_updated', matchedTxn);
      }
      if (matchedNotif && process.env.NODE_ENV !== 'test') {
        broadcastAllPush({
          title: matchedNotif.title,
          message: matchedNotif.message,
          linkTab: matchedNotif.linkTab,
          id: matchedNotif.id,
          userId: matchedNotif.userId,
        }).catch(() => {});
      }

      return res.json({
        success: true,
        duplicate: isDuplicateSms,
        record,
        autoMatchedTransaction: matchedTxn && matchedTxn.status === 'approved' ? matchedTxn : undefined,
        mismatchDetected: matchedTxn && matchedTxn.smsVerificationStatus === 'mismatch' ? matchedTxn.smsMismatchReason : undefined,
        ...(matchedUserBalance !== undefined ? { balance: matchedUserBalance } : {}),
        ...(matchedUserDiamondBalance !== undefined ? { diamondBalance: matchedUserDiamondBalance } : {}),
      });
    } catch (err: any) {
      console.error('MFS SMS webhook error:', err);
      const statusCode = err && typeof err.status === 'number' ? err.status : 500;
      return res.status(statusCode).json({ success: false, error: err?.status ? err.message : 'Internal server error' });
    }
  });

  app.get('/api/admin/mfs-sms', ownerAuth, async (req, res) => {
    try {
      const secret = await ensureMfsWebhookSecret();
      res.json({
        success: true,
        webhookPath: '/api/mfs/sms-webhook',
        webhookSecret: secret,
        depositMode: dbMemory.settings?.depositMode === 'instant' ? 'instant' : 'admin_review',
        records: (dbMemory.mfsSmsRecords || []).slice(0, 100),
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: 'Failed to load MFS SMS records' });
    }
  });

  app.post('/api/admin/mfs-sms/rotate-secret', ownerAuth, async (req, res) => {
    try {
      const nextSecret = `mfs_wh_${crypto.randomBytes(18).toString('hex')}`;
      await executeNonFinancialMutation(
        ['settings'],
        () => {
          if (!dbMemory.settings) (dbMemory as any).settings = {};
          dbMemory.settings.mfsWebhookSecret = nextSecret;
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      );
      return res.json({ success: true, webhookSecret: nextSecret });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'Failed to rotate webhook secret' });
    }
  });

  // VAPID Web Push Setup loaded strictly from environment configuration (zero committed secrets)
  const vapidPublicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const vapidPrivateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const vapidSubject = (process.env.VAPID_SUBJECT || 'mailto:admin@bdesportsms.com').trim();
  let webPushConfigured = false;

  if (vapidPublicKey && vapidPrivateKey) {
    try {
      webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
      webPushConfigured = true;
    } catch (err: any) {
      console.warn('[PUSH] Invalid VAPID environment configuration; Web Push disabled:', err?.message || 'Setup failed');
    }
  } else if (process.env.NODE_ENV !== 'test') {
    console.warn('[PUSH] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not configured in environment; Web Push disabled.');
  }

  function isRequestFromAdminContext(req: express.Request): boolean {
    const body = req.body || {};
    const audience = String(body.audience || '').trim().toLowerCase();
    const appPkg = String(body.appPackage || req.headers['x-app-package'] || '').trim().toLowerCase();
    const platform = String(body.platform || '').trim().toLowerCase();
    const referer = String(req.headers.referer || '').trim().toLowerCase();

    if (
      audience === 'admin' ||
      appPkg === 'com.bdesportsms.admin' ||
      platform.includes('admin') ||
      referer.includes('/admin') ||
      referer.includes('panel=admin')
    ) {
      return true;
    }

    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    if (token && getActiveAdminSession(token)) {
      return true;
    }
    return false;
  }

  function isEligibleUserPushSub(sub: any): boolean {
    if (!sub || typeof sub.endpoint !== 'string' || !sub.endpoint.trim()) return false;
    const audience = String(sub.audience || '').toLowerCase();
    const appPkg = String(sub.appPackage || '').toLowerCase();
    if (audience === 'admin' || appPkg === 'com.bdesportsms.admin' || sub.adminAuthorized === true) return false;
    return true;
  }

  function isEligibleAdminPushSub(sub: any): boolean {
    if (!sub || typeof sub.endpoint !== 'string' || !sub.endpoint.trim()) return false;
    const audience = String(sub.audience || '').toLowerCase();
    const appPkg = String(sub.appPackage || '').toLowerCase();
    return audience === 'admin' && appPkg === 'com.bdesportsms.admin' && sub.adminAuthorized === true;
  }

  function isValidServerFcmTokenString(token: unknown): token is string {
    if (!token || typeof token !== 'string') return false;
    const trimmed = token.trim();
    if (trimmed.length < 15 || trimmed.length > 4096) return false;
    if (
      trimmed.startsWith('{') ||
      trimmed.startsWith('[') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('usr_') ||
      trimmed.startsWith('adm_') ||
      /\s/.test(trimmed)
    ) {
      return false;
    }
    return true;
  }

  function isEligibleUserFcmToken(t: any): boolean {
    if (!t || !isValidServerFcmTokenString(t.token)) return false;
    const audience = String(t.audience || '').toLowerCase();
    const appPkg = String(t.appPackage || '').toLowerCase();
    const platform = String(t.platform || '').toLowerCase();
    const userId = String(t.userId || '').toLowerCase();
    if (
      audience === 'admin' ||
      appPkg === 'com.bdesportsms.admin' ||
      platform.includes('admin') ||
      userId.startsWith('adm_') ||
      userId.startsWith('admin_')
    ) {
      return false;
    }
    return true;
  }

  function isEligibleAdminFcmToken(t: any): boolean {
    if (!t || !isValidServerFcmTokenString(t.token)) return false;
    const audience = String(t.audience || '').toLowerCase();
    const appPkg = String(t.appPackage || '').toLowerCase();
    return audience === 'admin' && appPkg === 'com.bdesportsms.admin';
  }

  interface FirebaseServiceAccountCredentials {
    project_id?: string;
    client_email: string;
    private_key: string;
    token_uri?: string;
  }

  function parseFirebaseServiceAccount(): FirebaseServiceAccountCredentials | null {
    let rawEnv = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
    if (!rawEnv) {
      const candidatePaths = [
        path.join(process.cwd(), 'firebase-service-account.json'),
        path.join(process.cwd(), 'serviceAccountKey.json'),
      ];
      for (const p of candidatePaths) {
        if (fs.existsSync(p)) {
          try {
            rawEnv = fs.readFileSync(p, 'utf8').trim();
            if (rawEnv) break;
          } catch {}
        }
      }
    }
    if (!rawEnv && (dbMemory as any)?.settings?.firebaseServiceAccount) {
      rawEnv = String((dbMemory as any).settings.firebaseServiceAccount).trim();
    }
    if (rawEnv) {
      try {
        const jsonStr = rawEnv.startsWith('{')
          ? rawEnv
          : Buffer.from(rawEnv, 'base64').toString('utf8');
        const parsed = JSON.parse(jsonStr);
        if (
          parsed &&
          typeof parsed.client_email === 'string' &&
          parsed.client_email.includes('@') &&
          typeof parsed.private_key === 'string' &&
          parsed.private_key.includes('PRIVATE KEY')
        ) {
          return {
            project_id: typeof parsed.project_id === 'string' && parsed.project_id.trim() ? parsed.project_id.trim() : 'bd-esports-ms-79957',
            client_email: parsed.client_email.trim(),
            private_key: parsed.private_key.replace(/\\n/g, '\n'),
            token_uri: typeof parsed.token_uri === 'string' && parsed.token_uri.startsWith('https://')
              ? parsed.token_uri.trim()
              : 'https://oauth2.googleapis.com/token',
          };
        }
      } catch {
        // Never log raw secret content on parse failure
      }
    }

    const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
    const privateKeyRaw = (process.env.FIREBASE_PRIVATE_KEY || '').trim();
    if (clientEmail && clientEmail.includes('@') && privateKeyRaw && privateKeyRaw.includes('PRIVATE KEY')) {
      return {
        project_id: (process.env.FCM_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || '').trim() || 'bd-esports-ms-79957',
        client_email: clientEmail,
        private_key: privateKeyRaw.replace(/\\n/g, '\n'),
        token_uri: 'https://oauth2.googleapis.com/token',
      };
    }
    return null;
  }

  let cachedFcmOAuth2Token: { accessToken: string; expiresAt: number } | null = null;

  async function getFirebaseOAuth2AccessToken(): Promise<string | null> {
    if (cachedFcmOAuth2Token && cachedFcmOAuth2Token.expiresAt > Date.now() + 60_000) {
      return cachedFcmOAuth2Token.accessToken;
    }

    const sa = parseFirebaseServiceAccount();
    if (!sa) return null;

    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
      const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payloadB64 = Buffer.from(
        JSON.stringify({
          iss: sa.client_email,
          scope: 'https://www.googleapis.com/auth/firebase.messaging',
          aud: tokenUri,
          iat: nowSec,
          exp: nowSec + 3600,
        })
      ).toString('base64url');

      const unsignedJwt = `${headerB64}.${payloadB64}`;
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(unsignedJwt);
      signer.end();
      const signatureB64 = signer.sign(sa.private_key, 'base64url');
      const assertion = `${unsignedJwt}.${signatureB64}`;

      const res = await fetch(tokenUri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(assertion)}`,
      });

      if (!res.ok) return null;
      const data: any = await res.json().catch(() => null);
      if (data && typeof data.access_token === 'string' && data.access_token.trim()) {
        const expiresInSec = typeof data.expires_in === 'number' && data.expires_in > 300 ? data.expires_in : 3600;
        cachedFcmOAuth2Token = {
          accessToken: data.access_token.trim(),
          expiresAt: Date.now() + (expiresInSec - 300) * 1000,
        };
        return cachedFcmOAuth2Token.accessToken;
      }
    } catch {
      // Never log private key or assertion details
    }
    return null;
  }

  async function broadcastWebPush(notifPayload: { title: string; message: string; linkTab?: string; openOrders?: boolean; category?: string; id?: string; image?: string; userId?: string; targetAudience?: 'user' | 'admin' }) {
    if (!webPushConfigured) return;

    const targetAudience = notifPayload.targetAudience === 'admin' ? 'admin' : 'user';
    let subs: any[] = [];
    const releaseReadLock = await pushRegistryLock.lock();
    try {
      const rawSubs: any[] = (dbMemory as any).pushSubscriptions || [];
      if (rawSubs.length === 0) return;

      const audienceFiltered = targetAudience === 'admin'
        ? rawSubs.filter((s) => isEligibleAdminPushSub(s))
        : rawSubs.filter((s) => isEligibleUserPushSub(s));

      let eligibleSubs = audienceFiltered;
      if (targetAudience === 'user' && notifPayload.userId) {
        const userMatched = audienceFiltered.filter((s) => s && s.userId === notifPayload.userId);
        if (userMatched.length > 0) {
          eligibleSubs = userMatched;
        } else if (notifPayload.category === 'room') {
          eligibleSubs = [];
        } else {
          eligibleSubs = audienceFiltered.filter((s) => s && !s.userId);
        }
      }

      if (eligibleSubs.length === 0) return;

      // Deduplicate subscriptions by endpoint and shallow-clone entries for unlocked network I/O
      const uniqueMap = new Map<string, any>();
      eligibleSubs.forEach((s) => {
        if (s && s.endpoint) uniqueMap.set(s.endpoint, { ...s });
      });
      subs = Array.from(uniqueMap.values());
    } finally {
      releaseReadLock();
    }

    if (subs.length === 0) return;

    const targetAppPackage = targetAudience === 'admin' ? 'com.bdesportsms.admin' : 'com.bdesportsms.bdesportsms';
    const openOrders = targetAudience === 'user' && isShopOrderNotification(notifPayload);
    const targetLinkTab = targetAudience === 'admin'
      ? (notifPayload.linkTab || 'deposits')
      : (notifPayload.linkTab === 'shop_orders' ? 'shop' : (notifPayload.linkTab || 'play'));
    const targetUrl = targetAudience === 'admin'
      ? `/admin?adminTab=${encodeURIComponent(targetLinkTab)}`
      : (openOrders ? '/?tab=shop&open_orders=1' : `/?tab=${targetLinkTab}`);
    const notifId = notifPayload.id || `notif-${Date.now()}`;
    const notifTag = notifId.startsWith('notif-') ? notifId : `notif-${notifId}`;
    const explicitCustomImage =
      notifPayload.image && !notifPayload.image.includes('bdesports_icon') && !notifPayload.image.includes('badge.png')
        ? notifPayload.image
        : undefined;

    const payloadStr = JSON.stringify({
      title: notifPayload.title,
      message: notifPayload.message,
      body: notifPayload.message,
      icon: '/bdesports_icon.png',
      badge: '/badge.png',
      ...(explicitCustomImage ? { image: explicitCustomImage } : {}),
      linkTab: targetLinkTab,
      openOrders,
      category: notifPayload.category || (openOrders ? 'shop' : undefined),
      url: targetUrl,
      id: notifId,
      tag: notifTag,
      audience: targetAudience,
      appPackage: targetAppPackage,
      allowInAdmin: targetAudience === 'admin',
      openInApp: true,
    });

    const deadEndpoints = new Set<string>();

    // Send to eligible push endpoints in parallel with high urgency (instant delivery) and 4s timeout
    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          const pushPromise = webpush.sendNotification(sub, payloadStr, {
            urgency: 'high',
            TTL: 86400,
          });
          const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Push timeout')), 4000)
          );
          await Promise.race([pushPromise, timeoutPromise]);
        } catch (err: any) {
          // If subscription expired or was cancelled by user, queue for deletion
          if (err?.statusCode === 404 || err?.statusCode === 410 || err?.statusCode === 400) {
            deadEndpoints.add(sub.endpoint);
          }
        }
      })
    );

    // Prune dead subscriptions against live array under pushRegistryLock
    if (deadEndpoints.size > 0) {
      const releasePruneLock = await pushRegistryLock.lock();
      try {
        const liveSubs: any[] = (dbMemory as any).pushSubscriptions || [];
        const activeSubs = liveSubs.filter((s) => s && s.endpoint && !deadEndpoints.has(s.endpoint));
        if (activeSubs.length !== liveSubs.length) {
          const prevSubs = JSON.parse(JSON.stringify(liveSubs));
          (dbMemory as any).pushSubscriptions = activeSubs;
          try {
            await saveDBAsync();
          } catch (err) {
            (dbMemory as any).pushSubscriptions = prevSubs;
            console.error('[PERSISTENCE ERROR] Failed to persist pruned push subscriptions:', err);
          }
        }
      } finally {
        releasePruneLock();
      }
    }
  }

  // Native Android FCM Push Dispatcher (HTTP v1 OAuth2 / Server Config — Strictly Audience- & Token-Isolated; Never uses shared topic 'all')
  async function broadcastFcmPush(notifPayload: { title: string; message: string; linkTab?: string; openOrders?: boolean; category?: string; id?: string; image?: string; userId?: string; targetAudience?: 'user' | 'admin' }) {
    const sa = parseFirebaseServiceAccount();
    const fcmProjectId = sa?.project_id || (process.env.FCM_PROJECT_ID && process.env.FCM_PROJECT_ID !== 'bd-esports-ms' ? process.env.FCM_PROJECT_ID : 'bd-esports-ms-79957');
    const fcmAccessToken = (await getFirebaseOAuth2AccessToken()) || process.env.FCM_ACCESS_TOKEN;
    const fcmServerKey = process.env.FCM_SERVER_KEY;

    // If no server credential is configured in environment, safely skip without error
    if (!fcmAccessToken && !fcmServerKey) {
      return;
    }

    const targetAudience = notifPayload.targetAudience === 'admin' ? 'admin' : 'user';
    let tokens: any[] = [];
    const releaseReadLock = await pushRegistryLock.lock();
    try {
      const rawTokens: any[] = (dbMemory as any).fcmTokens || [];
      const audienceFiltered = targetAudience === 'admin'
        ? rawTokens.filter((t) => isEligibleAdminFcmToken(t))
        : rawTokens.filter((t) => isEligibleUserFcmToken(t));

      // Filter by target userId if specified for User App notifications
      const targetTokens = (targetAudience === 'user' && notifPayload.userId)
        ? audienceFiltered.filter((t) => t && t.userId === notifPayload.userId)
        : audienceFiltered;

      // Deduplicate tokens and shallow-clone for unlocked HTTP calls
      const uniqueMap = new Map<string, any>();
      targetTokens.forEach((t) => {
        if (t && t.token && typeof t.token === 'string') uniqueMap.set(t.token, { ...t });
      });
      tokens = Array.from(uniqueMap.values());
    } finally {
      releaseReadLock();
    }

    // Never fall back to shared generic topic 'all' (prevents User broadcasts from leaking to Admin APK)
    if (tokens.length === 0) return;

    const deadTokens = new Set<string>();
    const prodOrigin = 'https://bd-esports-ms-free-fire-tournament.ai.studio';
    const fullIconUrl = `${prodOrigin}/bdesports_icon.png`;
    const fullBadgeUrl = `${prodOrigin}/badge.png`;
    const androidDrawableIcon = (process.env.FCM_ANDROID_ICON_RESOURCE || '').trim();
    const targetAppPackage = targetAudience === 'admin' ? 'com.bdesportsms.admin' : 'com.bdesportsms.bdesportsms';
    const openOrders = targetAudience === 'user' && isShopOrderNotification(notifPayload);
    const targetLinkTab = targetAudience === 'admin'
      ? (notifPayload.linkTab || 'deposits')
      : (notifPayload.linkTab === 'shop_orders' ? 'shop' : (notifPayload.linkTab || 'play'));
    const inAppRelativePath = targetAudience === 'admin'
      ? `/admin?adminTab=${encodeURIComponent(targetLinkTab)}`
      : (openOrders ? '/?tab=shop&open_orders=1' : `/?tab=${targetLinkTab}`);
    const notifId = notifPayload.id || `notif-${Date.now()}`;
    const notifTag = notifId.startsWith('notif-') ? notifId : `notif-${notifId}`;

    const explicitCustomImage =
      notifPayload.image && !notifPayload.image.includes('bdesports_icon') && !notifPayload.image.includes('badge.png')
        ? notifPayload.image.startsWith('http')
          ? notifPayload.image
          : `${prodOrigin}${notifPayload.image}`
        : undefined;

    // Omitting click_action on android.notification lets Android launch the specific targetAppPackage cleanly.
    const androidNotificationConfig: Record<string, any> = {
      color: '#f59e0b',
      sound: 'default',
      tag: notifTag,
      channel_id: 'default',
      notification_priority: 'PRIORITY_MAX',
      visibility: 'PUBLIC',
      default_sound: true,
      default_vibrate_timings: true,
      ...(explicitCustomImage ? { image: explicitCustomImage } : {}),
    };
    if (androidDrawableIcon) {
      androidNotificationConfig.icon = androidDrawableIcon;
    }

    const commonDataPayload = {
      id: notifId,
      tag: notifTag,
      title: notifPayload.title,
      body: notifPayload.message,
      message: notifPayload.message,
      linkTab: targetLinkTab,
      targetTab: targetLinkTab,
      openOrders: openOrders ? 'true' : 'false',
      category: notifPayload.category || (openOrders ? 'shop' : 'general'),
      click_action: inAppRelativePath,
      inAppPath: inAppRelativePath,
      channel_id: 'default',
      icon: fullIconUrl,
      badge: fullBadgeUrl,
      audience: targetAudience,
      appPackage: targetAppPackage,
      openInApp: 'true',
      externalBrowser: 'false',
    };

    const fcmBaseUrl = (process.env.FCM_HTTP_V1_ENDPOINT || `https://fcm.googleapis.com/v1/projects/${fcmProjectId}/messages:send`).trim();

    // Dispatch strictly to individual verified device tokens for targetAudience & targetAppPackage
    await Promise.allSettled(
      tokens.map(async (tokenObj) => {
        try {
          const payload = {
            message: {
              token: tokenObj.token,
              notification: {
                title: notifPayload.title,
                body: notifPayload.message,
                ...(explicitCustomImage ? { image: explicitCustomImage } : {}),
              },
              data: commonDataPayload,
              android: {
                priority: 'high',
                restricted_package_name: targetAppPackage,
                notification: androidNotificationConfig,
              },
            },
          };

          if (fcmAccessToken && fcmProjectId) {
            const res = await fetch(fcmBaseUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${fcmAccessToken}`,
              },
              body: JSON.stringify(payload),
            });
            if (!res.ok) {
              const errBody: any = await res.json().catch(() => ({}));
              const errStatus = String(errBody?.error?.status || '').toUpperCase();
              const errMsg = String(errBody?.error?.message || '').toUpperCase();
              const detailsCodes = Array.isArray(errBody?.error?.details)
                ? errBody.error.details.map((d: any) => String(d?.errorCode || '').toUpperCase())
                : [];
              const isInvalidOrUnregistered =
                res.status === 404 ||
                res.status === 410 ||
                detailsCodes.includes('UNREGISTERED') ||
                detailsCodes.includes('SENDER_ID_MISMATCH') ||
                errStatus === 'UNREGISTERED' ||
                errStatus === 'NOT_FOUND' ||
                (res.status === 400 && (
                  detailsCodes.includes('INVALID_ARGUMENT') ||
                  errMsg.includes('REGISTRATION TOKEN') ||
                  errMsg.includes('NOT A VALID FCM')
                ));
              if (isInvalidOrUnregistered) {
                deadTokens.add(tokenObj.token);
              }
            }
          } else if (fcmServerKey) {
            const legacyNotification: Record<string, any> = {
              title: notifPayload.title,
              body: notifPayload.message,
              color: '#f59e0b',
              sound: 'default',
              tag: notifTag,
            };
            if (androidDrawableIcon) {
              legacyNotification.icon = androidDrawableIcon;
            }
            const res = await fetch('https://fcm.googleapis.com/fcm/send', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `key=${fcmServerKey}`,
              },
              body: JSON.stringify({
                to: tokenObj.token,
                priority: 'high',
                restricted_package_name: targetAppPackage,
                notification: legacyNotification,
                data: commonDataPayload,
              }),
            });
            if (res.status === 400 || res.status === 404 || res.status === 410) {
              deadTokens.add(tokenObj.token);
            }
          }
        } catch (err) {
          console.warn('[FCM] Dispatch attempt warning for token');
        }
      })
    );

    // Prune invalid/unregistered tokens against live array under pushRegistryLock
    if (deadTokens.size > 0) {
      const releasePruneLock = await pushRegistryLock.lock();
      try {
        const liveTokens: any[] = (dbMemory as any).fcmTokens || [];
        const remaining = liveTokens.filter((t: any) => !deadTokens.has(t.token));
        if (remaining.length !== liveTokens.length) {
          const prevTokens = JSON.parse(JSON.stringify(liveTokens));
          (dbMemory as any).fcmTokens = remaining;
          try {
            await saveDBAsync();
          } catch (err) {
            (dbMemory as any).fcmTokens = prevTokens;
            console.error('[PERSISTENCE ERROR] Failed to persist pruned FCM tokens (rolled back):', err);
          }
        }
      } finally {
        releasePruneLock();
      }
    }
  }

  // Combined Broadcast (Web Push + Native FCM — Strictly Audience-Isolated)
  async function broadcastAllPush(notifPayload: { title: string; message: string; linkTab?: string; openOrders?: boolean; category?: string; id?: string; image?: string; userId?: string; targetAudience?: 'user' | 'admin' }) {
    const payloadWithAudience = { ...notifPayload, targetAudience: notifPayload.targetAudience === 'admin' ? ('admin' as const) : ('user' as const) };
    if (pushDispatchListenerForTest) {
      try {
        pushDispatchListenerForTest(payloadWithAudience);
      } catch {}
    }
    await Promise.allSettled([
      broadcastWebPush(payloadWithAudience).catch((err) => console.warn('Web Push broadcast error:', err)),
      broadcastFcmPush(payloadWithAudience).catch((err) => console.warn('FCM broadcast error:', err)),
    ]);
  }
  activeBroadcastPushFn = broadcastAllPush;

  async function dispatchPushWithBoundedWait(notifPayload: { title: string; message: string; linkTab?: string; openOrders?: boolean; category?: string; id?: string; image?: string; userId?: string; targetAudience?: 'user' | 'admin' }) {
    const payloadWithAudience = { ...notifPayload, targetAudience: notifPayload.targetAudience === 'admin' ? ('admin' as const) : ('user' as const) };
    if (isTestEnv && process.env.ALLOW_TEST_PUSH_DISPATCH !== 'true') {
      if (pushDispatchListenerForTest) {
        try {
          pushDispatchListenerForTest(payloadWithAudience);
        } catch {}
      }
      return;
    }
    await Promise.race([
      broadcastAllPush(payloadWithAudience).catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  }

  // FCM Device Token Registration Endpoints (Strictly Authenticated Admin vs User/Guest Native Device Tokens)
  app.post('/api/fcm/token', async (req, res) => {
    const { token, platform, audience, appPackage } = req.body || {};
    if (!isValidServerFcmTokenString(token)) {
      return res.status(400).json({ success: false, error: 'Invalid or missing native FCM token' });
    }

    const cleanToken = token.trim();
    const cleanPlatform = typeof platform === 'string' && platform.trim() ? platform.trim().slice(0, 50) : 'android-webintoapp';
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1]?.trim() : null;
    const adminSession = bearerToken ? getActiveAdminSession(bearerToken) : null;
    const userSession = !adminSession && bearerToken ? resolveUserSessionFromToken(bearerToken) : null;
    const peerOrigin = isSyncOrigin(req);

    const requestedAudience = String(audience || '').trim().toLowerCase();
    const requestedPkg = String(appPackage || req.headers['x-app-package'] || '').trim().toLowerCase();
    const referer = String(req.headers.referer || '').trim().toLowerCase();
    const isAdminIntent =
      requestedAudience === 'admin' ||
      requestedPkg === 'com.bdesportsms.admin' ||
      cleanPlatform.toLowerCase().includes('admin') ||
      referer.includes('/admin') ||
      referer.includes('panel=admin') ||
      Boolean(adminSession);

    let forwardPayload: any = null;
    let responsePayload: any = null;
    const releaseLock = await pushRegistryLock.lock();
    try {
      if (!Array.isArray((dbMemory as any).fcmTokens)) {
        (dbMemory as any).fcmTokens = [];
      }

      const tokens: any[] = (dbMemory as any).fcmTokens;
      const existingIndex = tokens.findIndex((t: any) => t && t.token === cleanToken);
      const existingToken = existingIndex >= 0 ? tokens[existingIndex] : null;
      const now = Date.now();

      if (isAdminIntent) {
        // Strictly require verified Admin session (or authorized cluster peer sync)
        if (!adminSession && !(peerOrigin && requestedAudience === 'admin')) {
          const statusCode = bearerToken ? 403 : 401;
          return res.status(statusCode).json({
            success: false,
            error: 'Forbidden: Valid Admin authentication required to register Admin notification tokens',
          });
        }

        const adminRole = adminSession?.role || (typeof req.body?.adminRole === 'string' ? req.body.adminRole : 'owner');
        const adminSessionHash = bearerToken
          ? crypto.createHash('sha256').update(bearerToken).digest('hex').slice(0, 24)
          : (typeof req.body?.adminSessionHash === 'string' ? req.body.adminSessionHash : undefined);
        const adminUserId = peerOrigin && typeof req.body?.userId === 'string'
          ? req.body.userId
          : `admin_${adminRole}`;

        const prevTokens = JSON.parse(JSON.stringify(tokens));
        const tokenEntry: Record<string, any> = {
          token: cleanToken,
          userId: adminUserId,
          adminRole,
          ...(adminSessionHash ? { adminSessionHash } : {}),
          platform: cleanPlatform,
          appPackage: 'com.bdesportsms.admin',
          audience: 'admin',
          updatedAt: now,
        };

        if (existingIndex >= 0) {
          tokens[existingIndex] = tokenEntry;
        } else {
          tokens.push(tokenEntry);
        }

        (dbMemory as any).fcmTokens = tokens;
        try {
          await saveDBAsync();
          if (!peerOrigin) {
            forwardPayload = {
              token: cleanToken,
              userId: adminUserId,
              adminRole,
              adminSessionHash,
              platform: cleanPlatform,
              appPackage: 'com.bdesportsms.admin',
              audience: 'admin',
            };
          }
          responsePayload = {
            success: true,
            audience: 'admin',
            appPackage: 'com.bdesportsms.admin',
            count: tokens.filter(isEligibleAdminFcmToken).length,
          };
        } catch (err) {
          (dbMemory as any).fcmTokens = prevTokens;
          console.error('[PERSISTENCE ERROR] Failed to save Admin FCM token:', err);
          return res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      } else {
        // User / Guest registration path — cannot overwrite an Admin token or an authenticated user's token when unauthenticated
        if (existingToken) {
          if (
            existingToken.audience === 'admin' ||
            existingToken.appPackage === 'com.bdesportsms.admin'
          ) {
            return res.status(403).json({
              success: false,
              error: 'Forbidden: Cannot overwrite an Admin notification token from a User session',
            });
          }
          if (
            !peerOrigin &&
            !userSession &&
            existingToken.userId &&
            existingToken.userId !== 'guest'
          ) {
            return res.status(403).json({
              success: false,
              error: 'Forbidden: Unauthenticated request cannot overwrite an authenticated user device token',
            });
          }
        }

        let userId = 'guest';
        if (userSession && userSession.userId) {
          userId = userSession.userId;
        } else if (peerOrigin && typeof req.body?.userId === 'string') {
          userId = req.body.userId;
        }

        const prevTokens = JSON.parse(JSON.stringify(tokens));
        const tokenEntry = {
          token: cleanToken,
          userId,
          platform: cleanPlatform,
          appPackage: 'com.bdesportsms.bdesportsms',
          audience: 'user',
          updatedAt: now,
        };

        if (existingIndex >= 0) {
          tokens[existingIndex] = tokenEntry;
        } else {
          tokens.push(tokenEntry);
        }

        (dbMemory as any).fcmTokens = tokens;
        try {
          await saveDBAsync();
          if (!peerOrigin) {
            forwardPayload = {
              token: cleanToken,
              userId,
              platform: cleanPlatform,
              appPackage: 'com.bdesportsms.bdesportsms',
              audience: 'user',
            };
          }
          responsePayload = {
            success: true,
            audience: 'user',
            appPackage: 'com.bdesportsms.bdesportsms',
            count: tokens.filter(isEligibleUserFcmToken).length,
          };
        } catch (err) {
          (dbMemory as any).fcmTokens = prevTokens;
          console.error('[PERSISTENCE ERROR] Failed to save FCM token:', err);
          return res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      }
    } finally {
      releaseLock();
    }

    if (forwardPayload) {
      forwardToPeers('/api/fcm/token', 'POST', forwardPayload);
    }
    return res.json(responsePayload);
  });

  app.delete('/api/fcm/token', async (req, res) => {
    const token = req.body?.token || (typeof req.query?.token === 'string' ? req.query.token : undefined);
    if (!token || typeof token !== 'string') {
      return res.status(400).json({ success: false, error: 'FCM token string required' });
    }

    const cleanToken = token.trim();
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1]?.trim() : null;
    const adminSession = bearerToken ? getActiveAdminSession(bearerToken) : null;
    const userSession = !adminSession && bearerToken ? resolveUserSessionFromToken(bearerToken) : null;
    const peerOrigin = isSyncOrigin(req);

    let removedAndForwarded = false;
    const releaseLock = await pushRegistryLock.lock();
    try {
      if (!Array.isArray((dbMemory as any).fcmTokens)) {
        (dbMemory as any).fcmTokens = [];
        return res.json({ success: true });
      }

      const tokens: any[] = (dbMemory as any).fcmTokens;
      const target = tokens.find((t: any) => t && t.token === cleanToken);

      if (target && !peerOrigin) {
        if (target.audience === 'admin' || target.appPackage === 'com.bdesportsms.admin') {
          if (!adminSession) {
            return res.status(bearerToken ? 403 : 401).json({
              success: false,
              error: 'Forbidden: Valid Admin authentication required to remove Admin notification token',
            });
          }
        } else if (target.userId && target.userId !== 'guest') {
          if (!adminSession && (!userSession || userSession.userId !== target.userId)) {
            return res.status(userSession || bearerToken ? 403 : 401).json({
              success: false,
              error: 'Forbidden: Cannot remove token belonging to another user',
            });
          }
        }
      }

      if (target) {
        const prevTokens = JSON.parse(JSON.stringify(tokens));
        (dbMemory as any).fcmTokens = tokens.filter((t: any) => t && t.token !== cleanToken);
        try {
          await saveDBAsync();
          if (!peerOrigin) {
            removedAndForwarded = true;
          }
        } catch (err) {
          (dbMemory as any).fcmTokens = prevTokens;
          console.error('[PERSISTENCE ERROR] Failed to persist FCM token removal:', err);
          return res.status(500).json({ success: false, error: 'Database persistence failed' });
        }
      }
    } finally {
      releaseLock();
    }

    if (removedAndForwarded) {
      forwardToPeers(`/api/fcm/token?token=${encodeURIComponent(cleanToken)}`, 'DELETE', { token: cleanToken });
    }
    return res.json({ success: true });
  });

  app.get('/api/fcm/status', adminAuth, (req, res) => {
    const allTokens = (dbMemory as any).fcmTokens || [];
    const tokens = allTokens.filter(isEligibleUserFcmToken);
    const adminTokens = allTokens.filter(isEligibleAdminFcmToken);
    const sa = parseFirebaseServiceAccount();
    const hasServiceAccount = Boolean(sa);
    const hasCredentials = Boolean(
      hasServiceAccount ||
      process.env.FCM_ACCESS_TOKEN ||
      process.env.FCM_SERVER_KEY
    );
    res.json({
      count: tokens.length,
      adminCount: adminTokens.length,
      configured: hasCredentials,
      projectId: sa?.project_id || (process.env.FCM_PROJECT_ID && process.env.FCM_PROJECT_ID !== 'bd-esports-ms' ? process.env.FCM_PROJECT_ID : 'bd-esports-ms-79957'),
    });
  });

  app.get('/api/push/vapid-public-key', (req, res) => {
    res.json({ configured: webPushConfigured, publicKey: webPushConfigured ? vapidPublicKey : '' });
  });

  app.get('/api/push/status', (req, res) => {
    const allSubs = (dbMemory as any).pushSubscriptions || [];
    const subs = allSubs.filter(isEligibleUserPushSub);
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1]?.trim() : null;
    const adminSession = token ? getActiveAdminSession(token) : null;
    if (adminSession) {
      const adminSubs = allSubs.filter(isEligibleAdminPushSub);
      return res.json({ count: subs.length, adminCount: adminSubs.length });
    }
    res.json({ count: subs.length });
  });

  // AI Customer Support Bot API (BD ESPORTS MS Help Desk)
  app.post('/api/support/ai-chat', async (req, res) => {
    const { query } = req.body || {};
    if (!query || typeof query !== 'string' || !query.trim()) {
      return res.status(400).json({ success: false, error: 'Query is required' });
    }

    const cleanQuery = query.trim().slice(0, 500);
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey || !apiKey.trim()) {
      return res.json({ fallback: true });
    }

    try {
      const ai = new GoogleGenAI();
      const systemPrompt = `You are the official 24/7 AI Customer Support Bot for 'BD ESPORTS MS', a premier Bangladesh Free Fire tournament & diamond top-up platform.
Answer politely, accurately, and concisely in Bengali (বাংলা).

Key platform operational guidelines:
1. Room ID & Password: Given in 'My Matches' tab 10 to 15 minutes before the match start time. Players must copy it and join the custom room in Free Fire in their assigned slot.
2. Deposit: User sends money via bKash, Nagad, or Rocket to the official admin number shown in Wallet, then submits the TrxID. Balance is usually credited in 5-10 minutes.
3. Withdraw: Minimum withdrawal is 50 BDT from Wallet > Withdraw. Processed within 10-30 minutes.
4. Matches: Players join with their exact Free Fire In-Game Name (IGN). Must enter custom room on time and sit in designated slot.
5. Diamond Topup: Instant automated delivery to Free Fire Player ID (UID) in 1-5 minutes.
6. Hackers: Strictly zero-tolerance. Screenshot or video proof required, submit in My Matches or report to admin.

CRITICAL ESCALATION RULE:
If the user's issue cannot be resolved by standard self-service advice and genuinely requires Owner/Admin manual action (e.g.:
- Deposit balance not received after 10+ minutes with valid TrxID
- Wrong TrxID entered or payment disputed
- Diamond topup not received after 10+ minutes or wrong UID entered
- Account locked / banned requiring manual unban review
- Missing match prize money or result dispute
- User explicitly asking to speak with Owner or Admin),
then you MUST set "needsAdminContact": true in your JSON output, and provide "adminActionLabel" (e.g. "অ্যাডমিনের সাথে WhatsApp-এ কথা বলুন") and a prefilled message for WhatsApp.

Respond strictly in JSON format:
{
  "reply": "Clear, helpful explanation in Bengali",
  "needsAdminContact": boolean,
  "adminActionLabel": "Action button label in Bengali if needsAdminContact is true",
  "prefilledWhatsAppText": "Prefilled message to admin on WhatsApp if needsAdminContact is true",
  "category": "room" | "deposit" | "withdraw" | "match_join" | "prize" | "topup" | "hacker" | "account" | "rules" | "general"
}`;

      const aiResponse = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: [
          { text: systemPrompt },
          { text: `User Question: "${cleanQuery}"` }
        ],
        config: {
          responseMimeType: 'application/json',
        }
      });

      const responseText = aiResponse.text;
      if (responseText) {
        try {
          const parsed = JSON.parse(responseText);
          return res.json({
            success: true,
            reply: parsed.reply,
            needsAdminContact: Boolean(parsed.needsAdminContact),
            adminActionLabel: parsed.adminActionLabel || 'অ্যাডমিনের সাথে WhatsApp-এ কথা বলুন',
            prefilledWhatsAppText: parsed.prefilledWhatsAppText || `আসসালামু আলাইকুম অ্যাডমিন, আমার সহায়তা প্রয়োজন: "${cleanQuery.slice(0, 80)}"`,
            category: parsed.category || 'general'
          });
        } catch {
          return res.json({
            success: true,
            reply: responseText,
            needsAdminContact: false,
            category: 'general'
          });
        }
      }

      return res.json({ fallback: true });
    } catch (err: any) {
      console.warn('[AI Support] Gemini call error:', err?.message || err);
      return res.json({ fallback: true });
    }
  });

  app.get('/api/push/scheduled', adminAuth, (req, res) => {
    res.json((dbMemory as any).scheduledNotifications || []);
  });

  app.post('/api/push/scheduled', adminAuth, async (req, res) => {
    const { notification } = req.body || {};
    try {
      const count = await executeNonFinancialMutation(
        ['scheduledNotifications'],
        () => {
          if (!(dbMemory as any).scheduledNotifications) (dbMemory as any).scheduledNotifications = [];
          if (notification && notification.id) {
            (dbMemory as any).scheduledNotifications.push(notification);
          }
          return ((dbMemory as any).scheduledNotifications || []).length;
        },
        undefined,
        { mutex: scheduledNotifLock, skipSave: !(notification && notification.id) }
      );
      return res.json({ success: true, count });
    } catch (err) {
      console.error('[PERSISTENCE ERROR] Failed to persist scheduled notification:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  app.delete('/api/push/scheduled/:id', adminAuth, async (req, res) => {
    const { id } = req.params;
    try {
      const count = await executeNonFinancialMutation(
        ['scheduledNotifications'],
        () => {
          if (Array.isArray((dbMemory as any).scheduledNotifications)) {
            (dbMemory as any).scheduledNotifications = (dbMemory as any).scheduledNotifications.filter((n: any) => n.id !== id);
          }
          return ((dbMemory as any).scheduledNotifications || []).length;
        },
        undefined,
        { mutex: scheduledNotifLock, skipSave: !Array.isArray((dbMemory as any).scheduledNotifications) }
      );
      return res.json({ success: true, count });
    } catch (err) {
      console.error('[PERSISTENCE ERROR] Failed to persist scheduled notification deletion:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  app.delete('/api/push/scheduled', adminAuth, async (req, res) => {
    try {
      await executeNonFinancialMutation(
        ['scheduledNotifications'],
        () => {
          (dbMemory as any).scheduledNotifications = [];
        },
        undefined,
        { mutex: scheduledNotifLock }
      );
      return res.json({ success: true, count: 0 });
    } catch (err) {
      console.error('[PERSISTENCE ERROR] Failed to persist scheduled notifications clear-all:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  app.post('/api/push/test', adminAuth, (req, res) => {
    if (!webPushConfigured) {
      return res.status(503).json({ success: false, error: 'Web Push VAPID keys are not configured in server environment.' });
    }
    const { subscription, audience } = req.body || {};
    if (!subscription) return res.status(400).json({ error: 'Missing subscription' });
    const targetAudience = audience === 'admin' ? 'admin' : 'user';

    const payload = JSON.stringify({
      title: 'BD ESPORTS MS - TEST 🚀',
      message: 'আপনার ফোনে পুশ নোটিফিকেশন সিস্টেম সফলভাবে কাজ করছে!',
      body: 'আপনার ফোনে পুশ নোটিফিকেশন সিস্টেম সফলভাবে কাজ করছে!',
      icon: '/bdesports_icon.png',
      badge: '/badge.png',
      timestamp: new Date().toLocaleTimeString('bn-BD'),
      id: `test-${Date.now()}`,
      linkTab: targetAudience === 'admin' ? 'push_notifications' : 'play',
      url: targetAudience === 'admin' ? '/admin?adminTab=push_notifications' : '/?tab=play',
      audience: targetAudience,
      appPackage: targetAudience === 'admin' ? 'com.bdesportsms.admin' : 'com.bdesportsms.bdesportsms',
      allowInAdmin: true,
    });

    webpush.sendNotification(subscription, payload, { urgency: 'high', TTL: 86400 })
      .then(() => res.json({ success: true }))
      .catch((err) => {
        console.error('Push test failed:', err);
        res.status(500).json({ success: false, error: err.message });
      });
  });

  app.post('/api/push/subscribe', async (req, res) => {
    const { subscription, audience, appPackage } = req.body || {};

    const authHeader = req.headers.authorization;
    const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1]?.trim() : null;
    const adminSession = bearerToken ? getActiveAdminSession(bearerToken) : null;
    const authUser = !adminSession && bearerToken ? resolveUserSessionFromToken(bearerToken) : null;
    const peerOrigin = isSyncOrigin(req);

    const reqAudience = String(audience || '').trim().toLowerCase();
    const reqPkg = String(appPackage || req.headers['x-app-package'] || '').trim().toLowerCase();
    const referer = String(req.headers.referer || '').trim().toLowerCase();
    const isAdminIntent =
      reqAudience === 'admin' ||
      reqPkg === 'com.bdesportsms.admin' ||
      referer.includes('/admin') ||
      referer.includes('panel=admin') ||
      Boolean(adminSession);

    let forwardPayload: any = null;
    let responsePayload: any = null;
    const releaseLock = await pushRegistryLock.lock();
    try {
      if (!(dbMemory as any).pushSubscriptions) (dbMemory as any).pushSubscriptions = [];

      if (isAdminIntent) {
        if (!adminSession && !(peerOrigin && reqAudience === 'admin')) {
          const statusCode = bearerToken ? 403 : 401;
          return res.status(statusCode).json({
            success: false,
            excludedAdmin: true,
            error: 'Forbidden: Valid Admin authentication required for Admin Web Push subscription',
            count: ((dbMemory as any).pushSubscriptions || []).filter(isEligibleUserPushSub).length,
          });
        }

        if (subscription && subscription.endpoint) {
          const adminSessionHash = bearerToken
            ? crypto.createHash('sha256').update(bearerToken).digest('hex').slice(0, 24)
            : (typeof req.body?.adminSessionHash === 'string' ? req.body.adminSessionHash : undefined);
          const taggedSub: Record<string, any> = {
            ...subscription,
            audience: 'admin',
            appPackage: 'com.bdesportsms.admin',
            adminAuthorized: true,
            adminRole: adminSession?.role || 'owner',
            ...(adminSessionHash ? { adminSessionHash } : {}),
          };
          const subsList: any[] = (dbMemory as any).pushSubscriptions;
          const existingIdx = subsList.findIndex((s: any) => s && s.endpoint === subscription.endpoint);
          const prevSubs = JSON.parse(JSON.stringify(subsList));
          if (existingIdx === -1) {
            subsList.push(taggedSub);
          } else {
            subsList[existingIdx] = { ...subsList[existingIdx], ...taggedSub };
          }
          try {
            await saveDBAsync();
          } catch (err) {
            (dbMemory as any).pushSubscriptions = prevSubs;
            console.error('[PERSISTENCE ERROR] Failed to persist Admin push subscription:', err);
            return res.status(500).json({ success: false, error: 'Database persistence failed' });
          }
          if (!peerOrigin) {
            forwardPayload = {
              ...req.body,
              audience: 'admin',
              appPackage: 'com.bdesportsms.admin',
              adminSessionHash,
            };
          }
        }
        responsePayload = {
          success: true,
          audience: 'admin',
          appPackage: 'com.bdesportsms.admin',
          count: ((dbMemory as any).pushSubscriptions || []).filter(isEligibleAdminPushSub).length,
        };
      } else {
        if (subscription && subscription.endpoint) {
          const resolvedUserId = authUser?.userId || (peerOrigin && typeof req.body?.userId === 'string' ? req.body.userId : undefined);
          const existingSubs: any[] = (dbMemory as any).pushSubscriptions;
          const existingIdx = existingSubs.findIndex((s: any) => s && s.endpoint === subscription.endpoint);
          const existingSub = existingIdx >= 0 ? existingSubs[existingIdx] : null;

          if (existingSub) {
            if (existingSub.audience === 'admin' || existingSub.appPackage === 'com.bdesportsms.admin') {
              return res.status(403).json({
                success: false,
                error: 'Forbidden: Cannot overwrite Admin Web Push subscription from User context',
              });
            }
            if (!peerOrigin && !authUser && existingSub.userId && existingSub.userId !== 'guest') {
              return res.status(403).json({
                success: false,
                error: 'Forbidden: Unauthenticated request cannot overwrite an authenticated user Web Push subscription',
              });
            }
          }

          const taggedSub: Record<string, any> = {
            ...subscription,
            audience: 'user',
            appPackage: 'com.bdesportsms.bdesportsms',
          };
          if (resolvedUserId) {
            taggedSub.userId = resolvedUserId;
          }

          if (existingIdx === -1) {
            const prevSubs = JSON.parse(JSON.stringify(existingSubs));
            existingSubs.push(taggedSub);
            try {
              await saveDBAsync();
            } catch (err) {
              (dbMemory as any).pushSubscriptions = prevSubs;
              console.error('[PERSISTENCE ERROR] Failed to persist push subscription:', err);
              return res.status(500).json({ success: false, error: 'Database persistence failed' });
            }
          } else if (
            (resolvedUserId && existingSubs[existingIdx].userId !== resolvedUserId) ||
            existingSubs[existingIdx].audience !== 'user'
          ) {
            const prevSubs = JSON.parse(JSON.stringify(existingSubs));
            existingSubs[existingIdx] = {
              ...existingSubs[existingIdx],
              ...taggedSub,
            };
            try {
              await saveDBAsync();
            } catch (err) {
              (dbMemory as any).pushSubscriptions = prevSubs;
              return res.status(500).json({ success: false, error: 'Database persistence failed' });
            }
          }
          if (!peerOrigin) {
            forwardPayload = { ...req.body, userId: resolvedUserId };
          }
        }
        responsePayload = { success: true, count: ((dbMemory as any).pushSubscriptions || []).filter(isEligibleUserPushSub).length };
      }
    } finally {
      releaseLock();
    }

    if (forwardPayload) {
      forwardToPeers('/api/push/subscribe', 'POST', forwardPayload);
    }
    return res.json(responsePayload);
  });

  app.post('/api/push/unsubscribe', async (req, res) => {
    const endpoint = req.body?.endpoint || req.body?.subscription?.endpoint;
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1]?.trim() : null;
    const adminSession = bearerToken ? getActiveAdminSession(bearerToken) : null;
    const authUser = !adminSession && bearerToken ? resolveUserSessionFromToken(bearerToken) : null;
    const peerOrigin = isSyncOrigin(req);

    let unsubForwarded = false;
    let countResult = 0;
    const releaseLock = await pushRegistryLock.lock();
    try {
      if (endpoint && Array.isArray((dbMemory as any).pushSubscriptions)) {
        const existingSubs: any[] = (dbMemory as any).pushSubscriptions;
        const targetSub = existingSubs.find((s: any) => s && s.endpoint === endpoint);
        if (targetSub && !peerOrigin) {
          if (targetSub.audience === 'admin' || targetSub.appPackage === 'com.bdesportsms.admin') {
            if (!adminSession) {
              return res.status(bearerToken ? 403 : 401).json({
                success: false,
                error: 'Forbidden: Valid Admin authentication required to remove Admin Web Push subscription',
              });
            }
          } else if (targetSub.userId && targetSub.userId !== 'guest') {
            if (!adminSession && (!authUser || authUser.userId !== targetSub.userId)) {
              return res.status(authUser || bearerToken ? 403 : 401).json({
                success: false,
                error: 'Forbidden: Cannot remove subscription belonging to another user',
              });
            }
          }
        }
        if (targetSub) {
          const prevSubs = JSON.parse(JSON.stringify(existingSubs));
          (dbMemory as any).pushSubscriptions = existingSubs.filter((s: any) => s && s.endpoint !== endpoint);
          try {
            await saveDBAsync();
            if (!peerOrigin) {
              unsubForwarded = true;
            }
          } catch (err) {
            (dbMemory as any).pushSubscriptions = prevSubs;
            return res.status(500).json({ success: false, error: 'Database persistence failed' });
          }
        }
      }
      countResult = ((dbMemory as any).pushSubscriptions || []).filter(isEligibleUserPushSub).length;
    } finally {
      releaseLock();
    }

    if (unsubForwarded) {
      forwardToPeers('/api/push/unsubscribe', 'POST', { endpoint });
    }
    return res.json({ success: true, count: countResult });
  });

  // Notifications Endpoints (Enforces userId & Admin audience isolation & strips any voucher secrets/PINs)
  app.get('/api/notifications', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    const adminSession = token ? getActiveAdminSession(token) : null;
    const isPeer = isSyncOrigin(req);
    const isOwner = Boolean(isPeer || (adminSession && adminSession.role === 'owner'));
    const isAdmin = Boolean(isOwner || adminSession);
    const authUser = !adminSession ? resolveUserSessionFromToken(token) : null;

    const deletedNotifIds = dbMemory.deletedNotificationIds || [];
    const active = filterAndSanitizeNotificationsForCaller(
      dbMemory.notifications || [],
      deletedNotifIds,
      {
        isOwner,
        isAdmin,
        userId: authUser ? authUser.userId : null,
        username: authUser ? authUser.username : null,
      }
    );
    res.json(active);
  });

  app.post('/api/notifications', adminAuth, async (req, res) => {
    const rawNotification = req.body?.notification;
    if (rawNotification && rawNotification.id) {
      const targetAudience: 'user' | 'admin' =
        rawNotification.targetAudience === 'admin' ||
        rawNotification.audience === 'admin' ||
        rawNotification.adminOnly === true
          ? 'admin'
          : 'user';
      const notification = {
        ...rawNotification,
        audience: targetAudience,
        title: sanitizeNotificationMessageServer(rawNotification.title),
        message: sanitizeNotificationMessageServer(rawNotification.message),
      };

      let filteredList: any[] = [];
      try {
        filteredList = await executeNonFinancialMutation(
          ['notifications', 'deletedNotificationIds'],
          () => {
            if (!dbMemory.deletedNotificationIds) dbMemory.deletedNotificationIds = [];
            if (!dbMemory.notifications) dbMemory.notifications = [];

            // If newly re-broadcasted, remove from deleted list
            dbMemory.deletedNotificationIds = dbMemory.deletedNotificationIds.filter((dId: string) => dId !== notification.id);
            // Deduplicate by ID
            dbMemory.notifications = dbMemory.notifications.filter((n: any) => n.id !== notification.id);
            dbMemory.notifications.unshift(notification);
            // Keep max 50 notifications
            if (dbMemory.notifications.length > 50) {
              dbMemory.notifications = dbMemory.notifications.slice(0, 50);
            }
            return filterAndSanitizeNotificationsForCaller(
              dbMemory.notifications || [],
              dbMemory.deletedNotificationIds || [],
              { isOwner: true, isAdmin: true, userId: null }
            );
          },
          undefined,
          { mutex: balanceMutex }
        );
      } catch (err) {
        console.error('[PERSISTENCE ERROR] Failed to persist notification POST:', err);
        return res.status(500).json({ success: false, error: 'Database persistence failed' });
      }

      if (!isSyncOrigin(req)) {
        forwardToPeers('/api/notifications', 'POST', { notification });
      }
      // Broadcast to isolated audience channels (Web Push subscribers + Native FCM Android devices)
      await dispatchPushWithBoundedWait({
        title: notification.title,
        message: notification.message,
        linkTab: notification.linkTab,
        id: notification.id,
        targetAudience,
      });
      return res.json({ success: true, notifications: filteredList });
    }

    const deletedNotifIds = dbMemory.deletedNotificationIds || [];
    return res.json({
      success: true,
      notifications: filterAndSanitizeNotificationsForCaller(
        dbMemory.notifications || [],
        deletedNotifIds,
        { isOwner: true, isAdmin: true, userId: null }
      ),
    });
  });

  app.post('/api/notifications/clear', adminAuth, async (req, res) => {
    try {
      const deletedNotificationIds = await executeNonFinancialMutation(
        ['notifications', 'deletedNotificationIds'],
        () => {
          if (!dbMemory.deletedNotificationIds) dbMemory.deletedNotificationIds = [];
          const currentIds = (dbMemory.notifications || []).map((n: any) => n?.id).filter(Boolean);
          dbMemory.deletedNotificationIds = Array.from(new Set([...dbMemory.deletedNotificationIds, ...currentIds]));
          dbMemory.notifications = [];
          return dbMemory.deletedNotificationIds;
        },
        undefined,
        { mutex: balanceMutex }
      );
      if (!isSyncOrigin(req)) {
        forwardToPeers('/api/notifications/clear', 'POST', {});
      }
      return res.json({ success: true, notifications: [], deletedNotificationIds });
    } catch (err) {
      console.error('[PERSISTENCE ERROR] Failed to persist notifications clear:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  app.delete('/api/notifications', adminAuth, async (req, res) => {
    try {
      const deletedNotificationIds = await executeNonFinancialMutation(
        ['notifications', 'deletedNotificationIds'],
        () => {
          if (!dbMemory.deletedNotificationIds) dbMemory.deletedNotificationIds = [];
          const currentIds = (dbMemory.notifications || []).map((n: any) => n?.id).filter(Boolean);
          dbMemory.deletedNotificationIds = Array.from(new Set([...dbMemory.deletedNotificationIds, ...currentIds]));
          dbMemory.notifications = [];
          return dbMemory.deletedNotificationIds;
        },
        undefined,
        { mutex: balanceMutex }
      );
      if (!isSyncOrigin(req)) {
        forwardToPeers('/api/notifications', 'DELETE');
      }
      return res.json({ success: true, notifications: [], deletedNotificationIds });
    } catch (err) {
      console.error('[PERSISTENCE ERROR] Failed to persist notifications DELETE:', err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  app.delete('/api/notifications/:id', adminAuth, async (req, res) => {
    const { id } = req.params;
    try {
      const result = await executeNonFinancialMutation(
        ['notifications', 'deletedNotificationIds'],
        () => {
          if (!dbMemory.deletedNotificationIds) dbMemory.deletedNotificationIds = [];
          if (id && !dbMemory.deletedNotificationIds.includes(id)) {
            dbMemory.deletedNotificationIds.push(id);
          }
          dbMemory.notifications = (dbMemory.notifications || []).filter((n: any) => n.id !== id);
          return {
            notifications: dbMemory.notifications,
            deletedNotificationIds: dbMemory.deletedNotificationIds,
          };
        },
        undefined,
        { mutex: balanceMutex }
      );
      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/notifications/${id}`, 'DELETE');
      }
      return res.json({ success: true, notifications: result.notifications, deletedNotificationIds: result.deletedNotificationIds });
    } catch (err) {
      console.error(`[PERSISTENCE ERROR] Failed to persist notification DELETE for id ${id}:`, err);
      return res.status(500).json({ success: false, error: 'Database persistence failed' });
    }
  });

  // Dedicated Cluster Distributed Lock Endpoint (Step 46A)
  app.post('/api/internal/cluster-lock', ownerAuth, (req, res) => {
    const { lockId, holderId, ttlMs } = req.body || {};

    if (!lockId || typeof lockId !== 'string' || lockId.trim().length === 0 || lockId.length > 128 ||
        !holderId || typeof holderId !== 'string' || holderId.trim().length === 0 || holderId.length > 128 ||
        typeof ttlMs !== 'number' || ttlMs <= 0 || ttlMs > 60000) {
      return res.status(400).json({ acquired: false, error: 'Invalid lock parameters' });
    }

    const requestorInstanceId = req.headers['x-node-instance-id'];
    if (requestorInstanceId === NODE_INSTANCE_ID || holderId === NODE_INSTANCE_ID) {
      activeClusterLocks[lockId] = {
        holderId,
        acquiredAt: Date.now(),
        expiresAt: Date.now() + ttlMs,
      };
      return res.json({ acquired: true, holderId });
    }

    const now = Date.now();
    const existingLock = activeClusterLocks[lockId];

    if (existingLock && existingLock.expiresAt > now && existingLock.holderId !== holderId) {
      return res.status(409).json({ acquired: false, error: 'Lock held by another node', holderId: existingLock.holderId });
    }

    activeClusterLocks[lockId] = {
      holderId,
      acquiredAt: now,
      expiresAt: now + ttlMs,
    };

    return res.json({ acquired: true, holderId });
  });

  app.post('/api/internal/cluster-unlock', ownerAuth, (req, res) => {
    const { lockId, holderId } = req.body || {};

    if (!lockId || typeof lockId !== 'string' || !holderId || typeof holderId !== 'string') {
      return res.status(400).json({ success: false, error: 'Invalid unlock parameters' });
    }

    const existingLock = activeClusterLocks[lockId];
    // Strict ownership verification: Non-owner unlock request cannot delete another node's active lock
    if (existingLock && existingLock.holderId === holderId) {
      delete activeClusterLocks[lockId];
    }

    return res.json({ success: true });
  });

  app.post('/api/internal/cluster-lock-renew', ownerAuth, (req, res) => {
    const { lockId, holderId, extensionMs } = req.body || {};

    if (!lockId || typeof lockId !== 'string' ||
        !holderId || typeof holderId !== 'string' ||
        typeof extensionMs !== 'number' || extensionMs <= 0 || extensionMs > 60000) {
      return res.status(400).json({ renewed: false, error: 'Invalid renewal parameters' });
    }

    const existingLock = activeClusterLocks[lockId];
    const now = Date.now();

    // Ownership & Expiry check: Only renew if the lock exists, is held by requestor, AND has not expired
    if (!existingLock || existingLock.holderId !== holderId || existingLock.expiresAt <= now) {
      return res.status(409).json({ renewed: false, error: 'Lock not held by requestor or already expired' });
    }

    existingLock.expiresAt = now + extensionMs;

    return res.json({ renewed: true, holderId, expiresAt: existingLock.expiresAt });
  });

  // Auto-Bot Engine & Topup Gateway API
  app.post('/api/bot/auto-topup', ownerAuth, async (req, res) => {
    const { orderId, playerUid, packageCategory, apiProvider } = req.body || {};

    if (!orderId || typeof orderId !== 'string' || !orderId.trim()) {
      return res.status(400).json({ success: false, error: 'Missing or invalid orderId.' });
    }
    const cleanOrderId = orderId.trim();

    // Canonical lock order: balanceMutex -> redemptionLock (matches /api/topup/order)
    const releaseBalance = await balanceMutex.lock();
    const releaseLocal = await redemptionLock.lock();

    try {
      // Find transaction
      const txIndex = dbMemory.transactions.findIndex(
        (t) => (t.orderId && t.orderId === cleanOrderId) || t.id === cleanOrderId
      );

      if (txIndex === -1) {
        return res.status(404).json({ success: false, error: 'Transaction not found' });
      }

      const transaction = dbMemory.transactions[txIndex];

      // Strictly block non-voucher orders (DIRECT_UID_TOPUP / INGAME_ACCOUNT / UNKNOWN) from auto-claiming voucher vault
      const allCatalogPackages = getAuthoritativeTopupPackages();
      const allCatalogCategories = getAuthoritativeTopupCategories();
      const orderPkg = transaction.packageId
        ? allCatalogPackages.find((p) => p.id === transaction.packageId)
        : undefined;
      const resolvedCatId = transaction.categoryId || orderPkg?.categoryId;
      const resolvedCat = resolvedCatId ? allCatalogCategories.find((c) => c.id === resolvedCatId) : undefined;
      const orderFulfillmentType =
        transaction.fulfillmentType ||
        orderPkg?.fulfillmentType ||
        resolveTopupFulfillmentType(resolvedCatId, resolvedCat);

      if (!orderFulfillmentType || orderFulfillmentType !== 'VOUCHER_CODE') {
        return res.status(400).json({
          success: false,
          error: `Blocked: /api/bot/auto-topup only supports VOUCHER_CODE orders (resolved: ${orderFulfillmentType || 'UNKNOWN'}). Direct UID / In-Game orders cannot claim voucher vault stock.`,
        });
      }

      const normTxStatus = String(transaction.status || 'pending').trim().toLowerCase();
      if (normTxStatus === 'rejected' || normTxStatus === 'cancelled') {
        return res.status(409).json({
          success: false,
          error: 'Order is already rejected or cancelled and cannot be auto-delivered.',
        });
      }

      // IDEMPOTENCY: Prevent already fulfilled/approved/completed orders from claiming another voucher
      if (normTxStatus === 'approved' || normTxStatus === 'completed') {
        if (typeof transaction.deliveredCode === 'string' && transaction.deliveredCode.trim().length > 0) {
          return res.json({
            success: true,
            idempotent: true,
            alreadyFulfilled: true,
            message: '⚡ এই অর্ডারটি ইতিমধ্যেই সফলভাবে সম্পন্ন হয়েছে!',
            deliveredCode: transaction.deliveredCode,
            playerUid: transaction.playerUid || transaction.targetUid || playerUid || 'VOUCHER',
            status: transaction.status,
            timestamp: transaction.botExecutionTime || new Date(transaction.updatedAt || Date.now()).toISOString(),
            provider: transaction.botProvider || 'BD_ESPORTS_AUTO_BOT_v2',
            transaction,
          });
        }
        return res.status(409).json({
          success: false,
          error: 'Order is already approved/completed without a bot voucher delivery and cannot claim another voucher.',
        });
      }

      // Acquire Cluster-Wide Distributed Lock before voucher selection using Majority Quorum!
      const clusterLockResult = await acquireClusterLock('voucher-redemption', 5000);
      if (!clusterLockResult.acquired) {
        return res.status(503).json({
          success: false,
          error: 'Cluster lock busy: Another node is processing a voucher redemption or quorum unavailable. Please retry.'
        });
      }
      const acquiredLockInstanceAt = activeClusterLocks['voucher-redemption']?.acquiredAt;

      // Start lock heartbeat to continuously renew TTL while redemption critical section executes
      const lockHeartbeat = startLockHeartbeat('voucher-redemption', 5000, 2000, clusterLockResult.grantedPeers);

      const verifyClusterLockOwnership = (): boolean => {
        if (lockHeartbeat.hasLostLease() || !isClusterLockValid('voucher-redemption')) {
          return false;
        }
        const currentLock = activeClusterLocks['voucher-redemption'];
        if (!currentLock || currentLock.holderId !== NODE_INSTANCE_ID) {
          return false;
        }
        if (acquiredLockInstanceAt !== undefined && currentLock.acquiredAt !== acquiredLockInstanceAt) {
          return false;
        }
        return true;
      };

      try {
        // Lease validation check 1: Initial verification
        lockHeartbeat.checkLeaseOrThrow();

        // Re-locate and re-check transaction status inside cluster lock
        const lockedTxIdx = dbMemory.transactions.findIndex(
          (t) => (t.orderId && t.orderId === cleanOrderId) || t.id === cleanOrderId
        );
        if (lockedTxIdx === -1) {
          return res.status(404).json({ success: false, error: 'Transaction not found' });
        }
        const lockedTx = dbMemory.transactions[lockedTxIdx];
        const lockedNormStatus = String(lockedTx.status || 'pending').trim().toLowerCase();

        if (lockedNormStatus === 'rejected' || lockedNormStatus === 'cancelled') {
          return res.status(409).json({
            success: false,
            error: 'Order is already rejected or cancelled and cannot be auto-delivered.',
          });
        }
        if (lockedNormStatus === 'approved' || lockedNormStatus === 'completed') {
          if (typeof lockedTx.deliveredCode === 'string' && lockedTx.deliveredCode.trim().length > 0) {
            return res.json({
              success: true,
              idempotent: true,
              alreadyFulfilled: true,
              message: '⚡ এই অর্ডারটি ইতিমধ্যেই সফলভাবে সম্পন্ন হয়েছে!',
              deliveredCode: lockedTx.deliveredCode,
              playerUid: lockedTx.playerUid || lockedTx.targetUid || playerUid || 'VOUCHER',
              status: lockedTx.status,
              timestamp: lockedTx.botExecutionTime || new Date(lockedTx.updatedAt || Date.now()).toISOString(),
              provider: lockedTx.botProvider || 'BD_ESPORTS_AUTO_BOT_v2',
              transaction: lockedTx,
            });
          }
          return res.status(409).json({
            success: false,
            error: 'Order is already approved/completed without a bot voucher delivery and cannot claim another voucher.',
          });
        }

        // Deep-snapshot original states for complete rollback
        const preTransactionsSnapshot = Array.isArray(dbMemory.transactions) ? JSON.parse(JSON.stringify(dbMemory.transactions)) : [];
        const preVouchersSnapshot = Array.isArray(dbMemory.vouchers) ? JSON.parse(JSON.stringify(dbMemory.vouchers)) : [];
        const preNotificationsSnapshot = Array.isArray(dbMemory.notifications) ? JSON.parse(JSON.stringify(dbMemory.notifications)) : [];

        const resolvedTargetRef =
          (typeof playerUid === 'string' && playerUid.trim()) ||
          lockedTx.targetUid ||
          lockedTx.userId ||
          'VOUCHER';
        const canonicalOrderId = lockedTx.orderId || lockedTx.id;
        const claimedVouchers: Array<{ id: string; code: string; pin?: string }> = [];
        let deliveredVoucher = '';
        let selectionCostInfo = '';
        let selectionRequiredCount = 0;

        // Lease validation check 2: Before voucher selection
        lockHeartbeat.checkLeaseOrThrow();

        // Server-authoritative single atomic selection from vault (never trust client-supplied voucherCode)
        if (Array.isArray(dbMemory.vouchers) && dbMemory.vouchers.length > 0) {
          const selection = selectAuthoritativeVouchersFromVault(
            lockedTx.packageName || orderPkg?.name || packageCategory || '',
            lockedTx.packageId || orderPkg?.id,
            dbMemory.vouchers,
            {
              fulfillmentType: 'VOUCHER_CODE',
              voucherDenomination: orderPkg?.voucherDenomination,
            }
          );
          if (selection.hasFullStock && selection.selectedVouchers.length > 0) {
            const usedDateStr = new Date().toLocaleString();
            const claimedParts: string[] = [];
            for (const selV of selection.selectedVouchers) {
              const idx = dbMemory.vouchers.findIndex((v) => v.id === selV.id);
              if (idx !== -1 && !dbMemory.vouchers[idx].isUsed) {
                const avail = dbMemory.vouchers[idx];
                avail.isUsed = true;
                avail.usedForOrderId = canonicalOrderId;
                avail.usedDate = usedDateStr;
                avail.usedForUid = resolvedTargetRef;
                claimedVouchers.push({
                  id: avail.id,
                  code: avail.code,
                  ...(avail.pin ? { pin: avail.pin } : {}),
                });
                claimedParts.push(avail.pin ? `${avail.code}\nPIN : ${avail.pin}` : avail.code);
              }
            }
            if (claimedParts.length === selection.selectedVouchers.length) {
              deliveredVoucher = claimedParts.join('\n');
              selectionCostInfo = selection.costInfo;
              selectionRequiredCount = selection.requiredCount;
            } else {
              // Partial claim safeguard: revert vouchers if full required quantity could not be claimed
              dbMemory.vouchers = preVouchersSnapshot;
              claimedVouchers.length = 0;
            }
          }
        }

        // Check if we actually claimed authoritative voucher(s)
        if (!deliveredVoucher || claimedVouchers.length === 0) {
          return res.status(400).json({
            success: false,
            error: 'No matching UniPin / voucher codes available in vault for auto-redemption.'
          });
        }

        // Finalize transaction update with canonical approved status
        lockedTx.status = 'approved';
        lockedTx.isAutoDelivered = true;
        lockedTx.deliveredCode = deliveredVoucher;
        if (selectionCostInfo) lockedTx.voucherCostInfo = selectionCostInfo;
        lockedTx.deliveredVoucherCount = claimedVouchers.length;
        lockedTx.requiredVoucherCount = selectionRequiredCount || claimedVouchers.length;
        lockedTx.botExecuted = true;
        lockedTx.botExecutionTime = new Date().toISOString();
        lockedTx.botProvider = (typeof apiProvider === 'string' && apiProvider.trim()) || 'BD_ESPORTS_AUTO_BOT_v2';
        lockedTx.updatedAt = Date.now();

        // Add delivery notification scoped to transaction owner (without exposing voucher PIN)
        if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
        dbMemory.notifications.unshift({
          id: `notif-bot-${Date.now()}`,
          userId: lockedTx.userId || undefined,
          title: `⚡ ভাউচার ডেলিভারি সফল হয়েছে! (${lockedTx.packageName || packageCategory || 'Voucher'})`,
          message: `আপনার অর্ডার #${canonicalOrderId}-এর ভাউচার কোড সফলভাবে প্রসেস করা হয়েছে। My Orders থেকে সংগ্রহ করুন।`,
          timestamp: 'Just now',
          read: false,
          category: 'shop',
          linkTab: 'shop',
        });
        if (dbMemory.notifications.length > 50) {
          dbMemory.notifications = dbMemory.notifications.slice(0, 50);
        }

        let initialSaveSucceeded = false;

        try {
          // Lease validation check 3: Immediately before committing persistence (inside rollback try block)
          lockHeartbeat.checkLeaseOrThrow();

          await saveDBAsync();
          initialSaveSucceeded = true;

          // Lease validation check 4: Immediately before broadcasting replication
          lockHeartbeat.checkLeaseOrThrow();

          // Broadcast exact committed result to participating lock peers AND AWAIT ACKNOWLEDGEMENT BEFORE LOCK RELEASE
          const syncEvent = {
            eventId: `sync-evt-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
            version: '1.0',
            orderId: canonicalOrderId,
            voucherId: claimedVouchers[0].id,
            voucherIds: claimedVouchers.map((v) => v.id),
            playerUid: resolvedTargetRef,
            deliveredCode: deliveredVoucher,
            status: 'approved',
            timestamp: lockedTx.botExecutionTime,
          };

          const syncResult = await forwardToPeersAsync('/api/internal/redemption-result-sync', 'POST', syncEvent, clusterLockResult.grantedPeers);

          if (!syncResult.success) {
            console.error('[PEER REPLICATION ERROR] Result sync failed on participating peers:', syncResult.errors);

            // Verify distributed lock ownership immediately before any compensating rollback persistence
            if (!verifyClusterLockOwnership()) {
              console.error('[CLUSTER_LOCK_LEASE_LOST] Cluster lock lost during peer replication after initial persistence. Skipping stale rollback persistence to prevent overwriting newer committed data.');
              if (!res.headersSent) {
                return res.status(503).json({
                  success: false,
                  error: 'Distributed lock lease lost during peer replication after initial persistence. Stale rollback aborted to prevent overwriting newer committed data; manual reconciliation required.',
                  peerErrors: syncResult.errors,
                });
              }
              return;
            }

            // Full deep rollback only while lock ownership is verified
            dbMemory.transactions = preTransactionsSnapshot;
            dbMemory.vouchers = preVouchersSnapshot;
            dbMemory.notifications = preNotificationsSnapshot;

            if (!verifyClusterLockOwnership()) {
              console.error('[CLUSTER_LOCK_LEASE_LOST] Cluster lock ownership could not be confirmed immediately before rollback saveDBAsync().');
              if (!res.headersSent) {
                return res.status(503).json({
                  success: false,
                  error: 'Distributed lock lease lost immediately before rollback persistence. Aborting rollback persistence.',
                  peerErrors: syncResult.errors,
                });
              }
              return;
            }

            // PERSIST REVERTED STATE TO DISK (ATOMIC ROLLBACK WHILE LOCK OWNERSHIP IS VERIFIED)
            let rollbackPersisted = false;
            try {
              await saveDBAsync();
              rollbackPersisted = true;
            } catch (rollbackSaveErr) {
              console.error('[CRITICAL PERSISTENCE ERROR] Failed to persist rollback state to disk:', rollbackSaveErr);
            }

            if (!res.headersSent) {
              return res.status(500).json({
                success: false,
                error: rollbackPersisted
                  ? 'Peer result replication failed. Redemption rolled back safely on RAM and Disk.'
                  : 'Peer result replication failed and rollback persistence failed; manual reconciliation required.',
                peerErrors: syncResult.errors,
              });
            }
            return;
          }

          emitTransactionSseEvent('transaction_updated', lockedTx);

          res.json({
            success: true,
            message: '⚡ অটো-বট টপ-আপ সফলভাবে সম্পন্ন হয়েছে!',
            deliveredCode: deliveredVoucher,
            playerUid: resolvedTargetRef,
            status: 'approved',
            timestamp: lockedTx.botExecutionTime,
            provider: lockedTx.botProvider,
            transaction: lockedTx,
            claimedVoucherIds: claimedVouchers.map((v) => v.id),
            vouchers: normalizeVouchersVault(dbMemory.vouchers || []),
          });
        } catch (saveErr: any) {
          console.error('[PERSISTENCE/LEASE ERROR] Auto-topup failed during execution:', saveErr);

          const isLeaseError =
            Boolean(saveErr && (saveErr.message || '').includes('LOCK_LEASE_LOST')) ||
            !verifyClusterLockOwnership();

          if (initialSaveSucceeded) {
            // NEVER restore or persist stale pre-mutation snapshots if cluster lock lease was lost or ownership cannot be confirmed
            if (isLeaseError || !verifyClusterLockOwnership()) {
              console.error('[CLUSTER_LOCK_LEASE_LOST] Refusing to persist stale pre-mutation snapshot after LOCK_LEASE_LOST/unconfirmed lock ownership following initial persistence.');
              if (!res.headersSent) {
                return res.status(503).json({
                  success: false,
                  error: 'Distributed lock lease lost after initial persistence: Stale rollback aborted to prevent overwriting newer committed data.',
                });
              }
              return;
            }

            // Lock ownership strictly verified immediately before rollback persistence
            dbMemory.transactions = preTransactionsSnapshot;
            dbMemory.vouchers = preVouchersSnapshot;
            dbMemory.notifications = preNotificationsSnapshot;

            try {
              await saveDBAsync();
            } catch (rollbackSaveErr) {
              console.error('[CRITICAL PERSISTENCE ERROR] Failed to persist rollback state to disk:', rollbackSaveErr);
            }
          } else {
            // Initial save never committed; safely restore in-memory snapshot without calling saveDBAsync()
            dbMemory.transactions = preTransactionsSnapshot;
            dbMemory.vouchers = preVouchersSnapshot;
            dbMemory.notifications = preNotificationsSnapshot;
          }

          if (!res.headersSent) {
            res.status(isLeaseError ? 503 : 500).json({
              success: false,
              error: isLeaseError
                ? 'Distributed lock lease lost: Execution exceeded lease validity without quorum renewal. Failed closed without stale disk rollback.'
                : 'Database persistence failed during redemption.'
            });
          }
        }
      } catch (innerErr: any) {
        if (!res.headersSent) {
          const isLeaseError = innerErr && (innerErr.message || '').includes('LOCK_LEASE_LOST');
          res.status(isLeaseError ? 503 : 500).json({
            success: false,
            error: isLeaseError
              ? 'Distributed lock lease lost: Execution exceeded lease validity without quorum renewal. Transaction rolled back safely to prevent split-brain double-redemption.'
              : 'Internal error during redemption critical section.'
          });
        }
      } finally {
        lockHeartbeat.stop();
        await releaseClusterLock('voucher-redemption', clusterLockResult.grantedPeers);
      }
    } catch (err) {
      console.error('[AUTO-TOPUP ERROR]:', err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Internal server error during redemption.' });
      }
    } finally {
      releaseLocal();
      releaseBalance();
    }
  });

  // Dedicated Result-Only Redemption Sync Receiver (Step 45)
  app.post('/api/internal/redemption-result-sync', ownerAuth, async (req, res) => {
    if (!req.body || typeof req.body !== 'object') {
      return res.status(400).json({ success: false, error: 'Invalid payload format' });
    }

    const { eventId, version, orderId, voucherId, voucherIds, playerUid, deliveredCode, status: syncTargetStatus, timestamp } = req.body;

    // Strict Schema Validation
    if (
      !eventId || typeof eventId !== 'string' || eventId.trim().length === 0 || eventId.length > 128 ||
      (version !== '1.0' && version !== 1) ||
      !orderId || typeof orderId !== 'string' || orderId.trim().length === 0 || orderId.length > 128 ||
      !voucherId || typeof voucherId !== 'string' || voucherId.trim().length === 0 || voucherId.length > 128 ||
      !playerUid || typeof playerUid !== 'string' || playerUid.trim().length === 0 || playerUid.length > 128 ||
      !deliveredCode || typeof deliveredCode !== 'string' || deliveredCode.trim().length === 0 || deliveredCode.length > 512 ||
      !timestamp || typeof timestamp !== 'string' || timestamp.trim().length === 0 || timestamp.length > 128
    ) {
      return res.status(400).json({ success: false, error: 'Malformed or incomplete sync event payload' });
    }

    const targetVoucherIds: string[] = Array.isArray(voucherIds) && voucherIds.length > 0
      ? voucherIds.filter((x: any): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 128)
      : [voucherId];
    if (targetVoucherIds.length === 0) {
      return res.status(400).json({ success: false, error: 'Malformed voucherIds in sync event payload' });
    }

    const formatVoucherDisplay = (v: any): string =>
      v && v.pin ? `${v.code}\nPIN : ${v.pin}` : String(v?.code || '');

    // Canonical lock order: balanceMutex -> redemptionLock
    const releaseBalance = await balanceMutex.lock();
    const release = await redemptionLock.lock();

    try {
      if (!dbMemory.processedSyncEventIds) {
        dbMemory.processedSyncEventIds = [];
      }

      // Idempotency Check 1: Event ID already processed
      if (dbMemory.processedSyncEventIds.includes(eventId)) {
        return res.json({
          success: true,
          message: 'Event already processed (idempotent)',
          eventId,
        });
      }

      // Find transaction
      const txIndex = dbMemory.transactions.findIndex(
        (t) => (t.orderId && t.orderId === orderId) || t.id === orderId
      );

      if (txIndex === -1) {
        return res.status(404).json({ success: false, error: 'Transaction not found for sync event' });
      }

      const transaction = dbMemory.transactions[txIndex];
      const normTxStatus = String(transaction.status || 'pending').trim().toLowerCase();

      if (normTxStatus === 'rejected' || normTxStatus === 'cancelled') {
        return res.status(409).json({
          success: false,
          error: 'Conflict: Transaction is already rejected or cancelled',
        });
      }

      // Idempotency Check 2: Transaction already approved/completed
      if (normTxStatus === 'approved' || normTxStatus === 'completed') {
        if (transaction.deliveredCode === deliveredCode) {
          if (!dbMemory.processedSyncEventIds.includes(eventId)) {
            const prevProcessedIds = [...dbMemory.processedSyncEventIds];
            dbMemory.processedSyncEventIds.push(eventId);
            try {
              await saveDBAsync();
            } catch (saveErr) {
              dbMemory.processedSyncEventIds = prevProcessedIds;
              return res.status(500).json({ success: false, error: 'Database persistence failed during sync' });
            }
          }
          return res.json({
            success: true,
            message: 'Order already completed with identical result',
            eventId,
          });
        } else {
          return res.status(409).json({
            success: false,
            error: 'Conflict: Transaction already completed with a different delivered code',
          });
        }
      }

      // Find exact voucher(s) specified in sync event by database ID first (fallback to code)
      const matchedVouchers: any[] = [];
      const seenIndices = new Set<number>();
      for (const vid of targetVoucherIds) {
        let vIdx = Array.isArray(dbMemory.vouchers)
          ? dbMemory.vouchers.findIndex((v) => v.id === vid)
          : -1;
        if (vIdx === -1 && Array.isArray(dbMemory.vouchers)) {
          vIdx = dbMemory.vouchers.findIndex((v) => v.code === vid);
        }
        if (vIdx === -1) {
          return res.status(404).json({ success: false, error: 'Voucher specified in sync event not found' });
        }
        if (!seenIndices.has(vIdx)) {
          seenIndices.add(vIdx);
          matchedVouchers.push(dbMemory.vouchers[vIdx]);
        }
      }

      // Check if any matched voucher is already used for another order or mismatched code/PIN
      for (const voucher of matchedVouchers) {
        if (voucher.isUsed) {
          const expectedDisplay = formatVoucherDisplay(voucher);
          const matchesSingle = expectedDisplay === deliveredCode || voucher.code === deliveredCode;
          const matchesMulti =
            matchedVouchers.length > 1 &&
            Boolean(expectedDisplay) &&
            deliveredCode.split('\n').some((part) => part === voucher.code) &&
            deliveredCode.includes(expectedDisplay);
          if (voucher.usedForOrderId === orderId && (matchesSingle || matchesMulti)) {
            // Consistent idempotent voucher state for the same order
          } else {
            return res.status(409).json({
              success: false,
              error: 'Conflict: Voucher specified in sync event is already used for another order or code mismatch',
            });
          }
        }
      }

      // Deep snapshots for complete rollback
      const preTransactionsSnapshot = Array.isArray(dbMemory.transactions) ? JSON.parse(JSON.stringify(dbMemory.transactions)) : [];
      const preVouchersSnapshot = Array.isArray(dbMemory.vouchers) ? JSON.parse(JSON.stringify(dbMemory.vouchers)) : [];
      const preNotificationsSnapshot = Array.isArray(dbMemory.notifications) ? JSON.parse(JSON.stringify(dbMemory.notifications)) : [];
      const processedEventIdsBefore = [...dbMemory.processedSyncEventIds];

      // Apply EXACT committed result from event (NO voucher searching)
      for (const voucher of matchedVouchers) {
        voucher.isUsed = true;
        voucher.usedForOrderId = orderId;
        voucher.usedDate = timestamp;
        voucher.usedForUid = playerUid;
      }

      const resolvedStatus =
        typeof syncTargetStatus === 'string' && syncTargetStatus.trim().toLowerCase() === 'approved'
          ? 'approved'
          : 'Completed';
      transaction.status = resolvedStatus;
      if (resolvedStatus === 'approved') {
        transaction.isAutoDelivered = true;
      }
      transaction.deliveredCode = deliveredCode;
      transaction.botExecuted = true;
      transaction.botExecutionTime = timestamp;
      transaction.botProvider = 'BD_ESPORTS_AUTO_BOT_SYNC_v1';
      transaction.updatedAt = Date.now();

      if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
      dbMemory.notifications.unshift({
        id: `notif-sync-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        userId: transaction.userId || undefined,
        title: `⚡ অটো-বট ভাউচার ডেলিভারি সিঙ্ক সম্পন্ন!`,
        message: `আপনার অর্ডার #${orderId}-এর ভাউচার ডেলিভারি সফলভাবে সিঙ্ক করা হয়েছে।`,
        timestamp: 'Just now',
        read: false,
        category: 'shop',
        linkTab: 'shop',
      });
      if (dbMemory.notifications.length > 50) {
        dbMemory.notifications = dbMemory.notifications.slice(0, 50);
      }

      dbMemory.processedSyncEventIds.push(eventId);

      try {
        await saveDBAsync();

        res.json({
          success: true,
          message: 'Redemption result synced successfully',
          eventId,
        });
      } catch (saveErr) {
        console.error('[PERSISTENCE ERROR] Failed to persist redemption result sync');

        dbMemory.transactions = preTransactionsSnapshot;
        dbMemory.vouchers = preVouchersSnapshot;
        dbMemory.notifications = preNotificationsSnapshot;
        dbMemory.processedSyncEventIds = processedEventIdsBefore;

        if (!res.headersSent) {
          res.status(500).json({ success: false, error: 'Database persistence failed during sync' });
        }
      }
    } catch (err) {
      console.error('[SYNC RECEIVER ERROR] Error handling redemption result sync');
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Internal server error during sync' });
      }
    } finally {
      release();
      releaseBalance();
    }
  });

  // Vouchers Vault Endpoints (Admin Protected Only - Phase 2.2)
  app.get('/api/vouchers', ownerAuth, async (req, res) => {
    const release = await redemptionLock.lock();
    let list: any[];
    try {
      list = Array.isArray(dbMemory.vouchers) ? normalizeVouchersVault(dbMemory.vouchers) : [];
    } finally {
      release();
    }
    res.json(list);
  });

  app.post('/api/vouchers', ownerAuth, async (req, res) => {
    // Canonical lock order: balanceMutex -> redemptionLock (coordinates with executeFinancialMutation on vouchers slice)
    const releaseBalance = await balanceMutex.lock();
    const releaseRedemption = await redemptionLock.lock();
    let committedVouchers: any[] | null = null;
    try {
      const { voucher, vouchers: bulkVouchers } = req.body;

      // Deep-snapshot original state inside locks so normalizeVouchersVault() cloning never breaks single-voucher or bulk rollback
      const originalVouchersSnapshot = Array.isArray(dbMemory.vouchers)
        ? JSON.parse(JSON.stringify(dbMemory.vouchers))
        : [];
      const isBulk = bulkVouchers && Array.isArray(bulkVouchers);

      if (isBulk) {
        dbMemory.vouchers = normalizeVouchersVault(bulkVouchers);
      } else if (voucher) {
        if (!dbMemory.vouchers) dbMemory.vouchers = [];
        const idx = dbMemory.vouchers.findIndex((v) => v.id === voucher.id);
        if (idx >= 0) {
          dbMemory.vouchers[idx] = voucher;
        } else {
          dbMemory.vouchers.unshift(voucher);
        }
        dbMemory.vouchers = normalizeVouchersVault(dbMemory.vouchers);
      }

      try {
        await saveDBAsync();
        committedVouchers = JSON.parse(JSON.stringify(dbMemory.vouchers || []));
      } catch (err) {
        console.error('[PERSISTENCE ERROR] Failed to persist vouchers POST mutation:', err);
        dbMemory.vouchers = originalVouchersSnapshot;
        return res.status(500).json({ error: 'Failed to persist vouchers' });
      }
    } finally {
      releaseRedemption();
      releaseBalance();
    }

    if (!isSyncOrigin(req)) {
      forwardToPeers('/api/vouchers', 'POST', req.body);
    }
    return res.json({ success: true, vouchers: committedVouchers });
  });

  app.delete('/api/vouchers/:id', ownerAuth, async (req, res) => {
    // Canonical lock order: balanceMutex -> redemptionLock
    const releaseBalance = await balanceMutex.lock();
    const releaseRedemption = await redemptionLock.lock();
    let committedVouchers: any[] | null = null;
    const { id } = req.params;
    try {
      if (!dbMemory.vouchers) {
        return res.json({ success: true, vouchers: [] });
      }

      const voucherIndex = dbMemory.vouchers.findIndex((v) => v.id === id);
      if (voucherIndex === -1) {
        return res.json({ success: true, vouchers: dbMemory.vouchers });
      }

      const originalVouchersSnapshot = JSON.parse(JSON.stringify(dbMemory.vouchers));
      dbMemory.vouchers = dbMemory.vouchers.filter((v) => v.id !== id);

      try {
        await saveDBAsync();
        committedVouchers = JSON.parse(JSON.stringify(dbMemory.vouchers));
      } catch (err) {
        console.error(`[PERSISTENCE ERROR] Failed to persist voucher deletion for id ${id}:`, err);
        dbMemory.vouchers = originalVouchersSnapshot;
        return res.status(500).json({ error: 'Failed to persist voucher deletion' });
      }
    } finally {
      releaseRedemption();
      releaseBalance();
    }

    if (!isSyncOrigin(req)) {
      forwardToPeers(`/api/vouchers/${id}`, 'DELETE');
    }
    return res.json({ success: true, vouchers: committedVouchers });
  });

  const packageMutationLock = new SimpleMutex();

  // Top-Up Packages & Dynamic Pricing Endpoints (Server-Authoritative Catalog)
  app.get('/api/topup/packages', async (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    const isAdminRequest = Boolean(token && getActiveAdminSession(token));
    const includeArchived = isAdminRequest && (req.query.all === 'true' || req.query.admin === 'true');

    // Serialize read barrier against packageMutationLock so uncommitted price mutations are never observed
    const releasePkgRead = await packageMutationLock.lock();
    let allServerPackages: TopupPackageRecord[];
    try {
      allServerPackages = JSON.parse(JSON.stringify(getAuthoritativeTopupPackages()));
    } finally {
      releasePkgRead();
    }

    const allCategories = getAuthoritativeTopupCategories();
    const archivedIds = allServerPackages.filter((pkg) => pkg.isArchived).map((pkg) => pkg.id);
    const rawPackages = allServerPackages.filter((pkg) => {
      if (includeArchived) return true;
      if (pkg.isArchived) return false;
      if (pkg.isActive === false || pkg.isConfigured === false) return false;
      if (!Number.isFinite(Number(pkg.price)) || Number(pkg.price) <= 0) return false;
      return true;
    });

    // Acquire redemptionLock strictly after releasing packageMutationLock so uncommitted voucher reads/rollbacks are never exposed
    const releaseVoucherRead = await redemptionLock.lock();
    let vouchers: any[];
    try {
      vouchers = Array.isArray(dbMemory.vouchers) ? dbMemory.vouchers.map((v) => ({ ...v })) : [];
    } finally {
      releaseVoucherRead();
    }
    const enriched = rawPackages.map((pkg) => {
      const catRecord = pkg.categoryId ? allCategories.find((c) => c.id === pkg.categoryId) : undefined;
      const fulfillmentType =
        resolveTopupFulfillmentType(pkg.categoryId, catRecord) || pkg.fulfillmentType || 'DIRECT_UID_TOPUP';
      const isConfigured = pkg.isConfigured !== undefined ? Boolean(pkg.isConfigured) : Number(pkg.price) > 0;
      const isActive = pkg.isActive !== undefined ? Boolean(pkg.isActive) : Number(pkg.price) > 0;

      let inStockCount = pkg.isOutOfStock ? 0 : 999;
      let dynamicOutOfStock = pkg.isOutOfStock === true || !isConfigured || !isActive || Number(pkg.price) <= 0;

      // Strictly decouple Direct UID / In-Game stock from Voucher Vault; ONLY VOUCHER_CODE checks vault stock
      if (fulfillmentType === 'VOUCHER_CODE') {
        const selection = selectAuthoritativeVouchersFromVault(pkg.name, pkg.id, vouchers, {
          fulfillmentType: 'VOUCHER_CODE',
          voucherDenomination: pkg.voucherDenomination,
        });
        inStockCount = vouchers.filter(
          (v) =>
            !v.isUsed &&
            isVoucherMatchingOption(v.packageCategory || '', pkg.name, pkg.id, pkg.voucherDenomination)
        ).length;
        if (!selection.hasFullStock) {
          dynamicOutOfStock = true;
        }
      }

      return {
        ...pkg,
        fulfillmentType,
        isConfigured,
        isActive,
        inStockCount,
        isOutOfStock: dynamicOutOfStock,
      };
    });

    res.json({
      success: true,
      packages: enriched,
      archivedIds,
    });
  });

  // Server-Authoritative Top-Up Order & Strict 3-Way Fulfillment (Step 72 + Phase 17A)
  app.post('/api/topup/order', async (req, res) => {
    try {
      // Authenticate session: prefer userAuth token (Bearer or X-User-Token) before falling back to adminAuth session
      const authHeader = req.headers.authorization;
      const userTokenHeader = typeof req.headers['x-user-token'] === 'string' ? req.headers['x-user-token'].trim() : null;
      let userId: string | null = null;
      let username: string | null = null;

      if (userTokenHeader) {
        const uSession = resolveUserSessionFromToken(userTokenHeader);
        if (uSession) {
          userId = uSession.userId;
          username = uSession.username;
        }
      }

      if (!userId && authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        if (token) {
          if (token.startsWith('usr_')) {
            const uSession = resolveUserSessionFromToken(token);
            if (uSession) {
              userId = uSession.userId;
              username = uSession.username;
            }
          } else {
            const adminSession = getActiveAdminSession(token);
            if (adminSession) {
              userId = (req.body && req.body.userId) || 'admin';
              username = (req.body && req.body.username) || 'admin';
            }
          }
        }
      }

      let isGuestOrder = false;
      if (!userId) {
        const rawMethod = String(req.body?.paymentMethod || 'wallet').toLowerCase();
        if (['bkash', 'nagad', 'rocket', 'upay'].includes(rawMethod)) {
          isGuestOrder = true;
          userId = `usr_direct_${crypto.randomBytes(8).toString('hex')}`;
          username = (req.body && req.body.username) || (req.body?.senderNumber ? `Customer (${req.body.senderNumber})` : 'Customer');
        } else {
          return res.status(401).json({
            success: false,
            error: 'অননুমোদিত অ্যাক্সেস। অনুগ্রহ করে প্রথমে লগইন করুন।',
          });
        }
      }

      const {
        packageId,
        playerUid,
        accountType,
        accountNumber,
        accountPassword,
        backupCodes,
        paymentMethod = 'wallet',
        senderNumber,
        trxId,
        idempotencyKey,
      } = req.body || {};

      // 1. IDEMPOTENCY CHECK: If request with this idempotencyKey already succeeded, return original result
      if (idempotencyKey && typeof idempotencyKey === 'string' && idempotencyKey.trim().length > 0) {
        const cleanKey = idempotencyKey.trim();
        const existingTxn = (dbMemory.transactions || []).find(
          (t: any) => t.userId === userId && (t.idempotencyKey === cleanKey || t.orderId === cleanKey)
        );
        if (existingTxn) {
          const dBal = calculateDiamondWalletBalance(userId);
          return res.json({
            success: true,
            orderId: existingTxn.orderId,
            transaction: sanitizeTransactionForUser(existingTxn),
            deliveredCode: existingTxn.deliveredCode,
            isAutoDelivered: existingTxn.isAutoDelivered,
            newBalance: dBal,
            newDiamondBalance: dBal,
            balance: calculateUserBalance(userId),
            isDuplicateRetry: true,
          });
        }
      }

      if (!packageId || typeof packageId !== 'string') {
        return res.status(400).json({ success: false, error: 'অনুগ্রহ করে সঠিক প্যাকেজ নির্বাচন করুন।' });
      }

      // Read committed package snapshot under packageMutationLock and release immediately BEFORE executeFinancialMutation (zero lock nesting)
      const pkg = await (async (): Promise<TopupPackageRecord | null> => {
        const releasePkgLock = await packageMutationLock.lock();
        try {
          const allPackages = getAuthoritativeTopupPackages();
          const found = allPackages.find((p) => p.id === packageId);
          return found ? JSON.parse(JSON.stringify(found)) : null;
        } finally {
          releasePkgLock();
        }
      })();
      if (!pkg) {
        return res.status(404).json({ success: false, error: 'প্যাকেজটি পাওয়া যায়নি।' });
      }
      if (pkg.isArchived) {
        return res.status(400).json({ success: false, error: 'এই প্যাকেজটি বর্তমানে উপলব্ধ নয় (Archived)।' });
      }
      if (pkg.isActive === false || pkg.isConfigured === false || !Number.isFinite(Number(pkg.price)) || Number(pkg.price) <= 0) {
        return res.status(400).json({
          success: false,
          error: 'এই প্যাকেজটি এখনো এডমিন কর্তৃক কনফিগার/চালু করা হয়নি।',
        });
      }
      if (pkg.isOutOfStock) {
        return res.status(400).json({ success: false, error: 'এই প্যাকেজটি বর্তমানে স্টক আউট রয়েছে।' });
      }

      // Server-authoritative fulfillment classification (NEVER trust client categoryId / fulfillmentType / price)
      const allCategories = getAuthoritativeTopupCategories();
      const catRecord = pkg.categoryId ? allCategories.find((c) => c.id === pkg.categoryId) : undefined;
      const fulfillmentType = resolveTopupFulfillmentType(pkg.categoryId, catRecord);
      if (!fulfillmentType) {
        return res.status(400).json({
          success: false,
          error: 'প্যাকেজটির ডেলিভারি ক্যাটাগরি অনুপস্থিত বা অবৈধ (Missing/Unknown categoryId)।',
        });
      }

      const authoritativePrice = Math.round(Number(pkg.price));

      if (fulfillmentType === 'INGAME_ACCOUNT') {
        if (!accountNumber || typeof accountNumber !== 'string' || accountNumber.trim().length === 0 ||
            !accountPassword || typeof accountPassword !== 'string' || accountPassword.trim().length === 0 ||
            !backupCodes || typeof backupCodes !== 'string' || backupCodes.trim().length === 0) {
          return res.status(400).json({
            success: false,
            error: 'ইনগেম অর্ডারের জন্য একাউন্ট নাম্বার, পাসওয়ার্ড এবং ব্যাকআপ কোড আবশ্যক।',
          });
        }
      } else if (fulfillmentType === 'DIRECT_UID_TOPUP') {
        const cleanUidInput = typeof playerUid === 'string' ? playerUid.trim() : '';
        if (!cleanUidInput || cleanUidInput.length < 5 || !/^\d{5,15}$/.test(cleanUidInput)) {
          return res.status(400).json({
            success: false,
            error: 'অনুগ্রহ করে সঠিক Free Fire Player ID (UID) দিন (কমপক্ষে ৫ সংখ্যা)।',
          });
        }
      }

      const cleanTarget =
        fulfillmentType === 'VOUCHER_CODE'
          ? (typeof playerUid === 'string' && playerUid.trim() ? playerUid.trim() : `VOUCHER:${username || 'USER'}`)
          : (playerUid || accountNumber || '').trim();

      if (paymentMethod === 'wallet') {
        const isVoucherOrder = fulfillmentType === 'VOUCHER_CODE';

        const orderResult = await executeFinancialMutation(userId, async () => {
          // Re-check idempotency inside user balance lock
          if (idempotencyKey && typeof idempotencyKey === 'string') {
            const cleanKey = idempotencyKey.trim();
            const existingTxn = (dbMemory.transactions || []).find(
              (t: any) => t.userId === userId && (t.idempotencyKey === cleanKey || t.orderId === cleanKey)
            );
            if (existingTxn) {
              const dBal = calculateDiamondWalletBalance(userId);
              return {
                success: true,
                orderId: existingTxn.orderId,
                transaction: sanitizeTransactionForUser(existingTxn),
                deliveredCode: existingTxn.deliveredCode,
                isAutoDelivered: existingTxn.isAutoDelivered,
                newBalance: dBal,
                newDiamondBalance: dBal,
                balance: calculateUserBalance(userId),
                isDuplicateRetry: true,
              };
            }
          }

          // Re-verify authoritative Diamond Shop balance inside financial lock (never debit Tournament balance)
          const currentBalance = calculateDiamondWalletBalance(userId);
          if (currentBalance < authoritativePrice) {
            const err: any = new Error('INSUFFICIENT_BALANCE');
            err.currentBalance = currentBalance;
            err.requiredPrice = authoritativePrice;
            throw err;
          }

          let deliveredVoucherCode: string | undefined = undefined;
          let deliveredVoucherCodes: string[] = [];
          let costInfoStr: string | undefined = undefined;
          let isAutoDelivered = false;
          let requiredVoucherCount = 0;
          const orderId = `MS-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
          const txnId = `TXN-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

          if (isVoucherOrder) {
            const selection = selectAuthoritativeVouchersFromVault(
              pkg.name,
              pkg.id,
              Array.isArray(dbMemory.vouchers) ? dbMemory.vouchers : [],
              {
                fulfillmentType: 'VOUCHER_CODE',
                voucherDenomination: pkg.voucherDenomination,
              }
            );
            requiredVoucherCount = selection.requiredCount;

            if (!selection.hasFullStock || selection.requiredCount <= 0 || selection.selectedVouchers.length !== selection.requiredCount) {
              const stockErr: any = new Error('দুঃখিত, এই UniPin / ভাউচার প্যাকেজটির পর্যাপ্ত স্টক বর্তমানে ভল্টে নেই।');
              stockErr.status = 400;
              throw stockErr;
            }

            const usedDateStr = new Date().toLocaleString();
            for (const selV of selection.selectedVouchers) {
              const matchedV = dbMemory.vouchers.find((v) => v.id === selV.id);
              if (matchedV && !matchedV.isUsed) {
                matchedV.isUsed = true;
                matchedV.usedForUid = cleanTarget;
                matchedV.usedDate = usedDateStr;
                matchedV.usedForOrderId = orderId;
                deliveredVoucherCodes.push(
                  matchedV.pin ? `${matchedV.code}\nPIN : ${matchedV.pin}` : matchedV.code
                );
              }
            }
            if (deliveredVoucherCodes.length !== selection.requiredCount) {
              const raceErr: any = new Error('দুঃখিত, এই ভাউচারটি এই মুহূর্তে স্টক আউট হয়ে গেছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
              raceErr.status = 400;
              throw raceErr;
            }
            deliveredVoucherCode = deliveredVoucherCodes.join('\n');
            costInfoStr = selection.costInfo;
            isAutoDelivered = true;
          }

          const orderStatus = isAutoDelivered ? 'approved' : 'pending';
          const nowTs = Date.now();

          const newTxn: any = {
            id: txnId,
            userId: userId,
            type: 'topup_purchase',
            walletModule: 'diamond',
            paymentMethod: 'wallet',
            amount: authoritativePrice,
            categoryId: pkg.categoryId,
            fulfillmentType,
            ...(pkg.quantityMultiplier ? { quantityMultiplier: pkg.quantityMultiplier } : {}),
            packageId: pkg.id,
            packageName: pkg.name,
            orderId: orderId,
            idempotencyKey: (idempotencyKey && String(idempotencyKey).trim()) || orderId,
            targetUid: cleanTarget,
            status: orderStatus,
            date: new Date(nowTs).toLocaleString(),
            createdAt: nowTs,
            updatedAt: nowTs,
            description:
              fulfillmentType === 'VOUCHER_CODE'
                ? `Voucher Order: ${pkg.name} (${orderId})`
                : fulfillmentType === 'INGAME_ACCOUNT'
                ? `In-Game Top-up: ${pkg.name} for ${accountType || 'Ingame'}: ${cleanTarget}`
                : `Diamond Top-up: ${pkg.name} for UID: ${cleanTarget}`,
            deliveredCode: deliveredVoucherCode,
            deliveredVoucherCount: deliveredVoucherCodes.length,
            requiredVoucherCount: requiredVoucherCount,
            isAutoDelivered: isAutoDelivered,
            voucherCostInfo: costInfoStr,
            inGameDetails: fulfillmentType === 'INGAME_ACCOUNT' ? {
              accountType: accountType || 'Facebook',
              accountNumber: String(accountNumber).trim(),
              backupCodes: String(backupCodes).trim(),
            } : undefined,
          };

          if (!Array.isArray(dbMemory.transactions)) dbMemory.transactions = [];
          dbMemory.transactions.unshift(newTxn);

          const updatedDiamondBal = updateUserDiamondBalanceCache(userId);
          const updatedTourBal = updateUserBalanceCache(userId);

          if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
          const orderNotif = {
            id: `NOTIF-ORDER-${orderId}`,
            userId: userId,
            title: isAutoDelivered
              ? `🎫 ${pkg.name} ভাউচার ডেলিভারি সফল হয়েছে!`
              : `⏳ ${pkg.name} অর্ডার জমা হয়েছে! (ID: ${orderId})`,
            message: isAutoDelivered
              ? `আপনার ${pkg.name} ভাউচার কোড সফলভাবে ভল্ট থেকে ডেলিভার্ড হয়েছে! আপনার অর্ডার হিস্টোরি থেকে কোডটি সংগ্রহ করুন।`
              : `আপনার ${pkg.name} অর্ডারটি পেন্ডিং রয়েছে। এডমিন অতি শীঘ্রই প্রসেস করবেন।`,
            timestamp: 'just now',
            read: false,
            category: 'shop',
            linkTab: 'shop',
            openOrders: true,
          };
          dbMemory.notifications.unshift(orderNotif);

          return {
            success: true,
            orderId,
            transaction: newTxn,
            notification: orderNotif,
            deliveredCode: deliveredVoucherCode,
            deliveredVoucherCodes: deliveredVoucherCodes.length > 0 ? deliveredVoucherCodes : undefined,
            requiredVoucherCount,
            deliveredVoucherCount: deliveredVoucherCodes.length,
            isAutoDelivered,
            newBalance: updatedDiamondBal,
            newDiamondBalance: updatedDiamondBal,
            balance: updatedTourBal,
          };
        }, isVoucherOrder ? 'voucher-redemption' : undefined, isVoucherOrder ? redemptionLock : undefined);

        if ((orderResult as any)?.transaction && !(orderResult as any)?.isDuplicateRetry) {
          emitTransactionSseEvent('transaction_created', (orderResult as any).transaction);
        }

        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/topup/order', 'POST', req.body);
        }

        if ((orderResult as any)?.notification) {
          const notif = (orderResult as any).notification;
          await dispatchPushWithBoundedWait({
            title: notif.title,
            message: notif.message,
            linkTab: notif.linkTab,
            openOrders: true,
            category: 'shop',
            id: notif.id,
            userId: userId,
            targetAudience: 'user',
          });
        }
        if ((orderResult as any)?.transaction?.status === 'pending' && !(orderResult as any)?.isDuplicateRetry) {
          await dispatchPushWithBoundedWait({
            id: `NOTIF-ADMIN-TOPUP-${(orderResult as any).orderId || (orderResult as any).transaction.orderId || Date.now()}`,
            title: `💎 নতুন পেন্ডিং টপ-আপ অর্ডার (৳${authoritativePrice})`,
            message: `${username || 'User'} ${pkg.name} অর্ডার করেছেন (Target: ${cleanTarget})। ম্যানুয়াল ডেলিভারি প্রয়োজন।`,
            linkTab: 'topup_orders',
            category: 'shop',
            targetAudience: 'admin',
          });
        }

        const safeOrderResult =
          orderResult && typeof orderResult === 'object' && (orderResult as any).transaction
            ? { ...(orderResult as any), transaction: sanitizeTransactionForUser((orderResult as any).transaction) }
            : orderResult;
        return res.json(safeOrderResult);
      } else {
        // Direct Send Money Payment (bKash, Nagad, Rocket, Upay)
        const senderPhoneCheck = validateBdSenderPhone(senderNumber);
        if (!senderPhoneCheck.valid) {
          return res.status(400).json({
            success: false,
            error: senderPhoneCheck.reason || 'অনুগ্রহ করে সঠিক ১১ ডিজিটের প্রেরক মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।',
          });
        }
        const cleanSender = senderPhoneCheck.normalized;

        const adminReceivingNumbers = getAdminReceivingNumbers();
        if (adminReceivingNumbers.has(cleanSender)) {
          return res.status(400).json({
            success: false,
            error: '⚠️ এটি এডমিনের টাকা গ্রহণ করার নম্বর! এখানে আপনার নিজের যে নম্বর থেকে টাকা পাঠিয়েছেন সেই নম্বরটি দিন।',
          });
        }

        const trxCheck = validateTrxIdFormat(trxId);
        if (!trxCheck.valid) {
          return res.status(400).json({
            success: false,
            error: trxCheck.reason || 'অনুগ্রহ করে সঠিক Transaction ID (TrxID) দিন।',
          });
        }
        const cleanTrx = trxCheck.cleanTrx;
        const canonicalCleanTrx = trxCheck.canonicalTrx;

        // Canonical duplicate TrxID verification across all transactions (all users, deposit + topup)
        const duplicate = (dbMemory.transactions || []).find(
          (t: any) => t.trxId && canonicalizeTrxId(t.trxId) === canonicalCleanTrx
        );
        if (duplicate) {
          return res.status(409).json({
            success: false,
            error: '⚠️ এই Transaction ID (TrxID) ইতিপূর্বে ব্যবহার করা হয়েছে! ভুয়া ট্রানজেকশন গ্রহণ করা হবে না।',
          });
        }

        const orderId = `MS-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
        const txnId = `TXN-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const lowerMethod = String(paymentMethod).toLowerCase();
        const normalizedMethod = (['bkash', 'nagad', 'rocket', 'upay'].includes(lowerMethod)
          ? lowerMethod.charAt(0).toUpperCase() + lowerMethod.slice(1)
          : 'bKash') as 'bKash' | 'Nagad' | 'Rocket' | 'Upay';

        const nowTs = Date.now();
        const guestAccessToken = isGuestOrder ? `gst_${crypto.randomBytes(32).toString('hex')}` : undefined;
        const guestAccessExpiresAt = isGuestOrder ? nowTs + GUEST_ORDER_TOKEN_TTL_MS : undefined;
        const newTxn: any = {
          id: txnId,
          userId: userId,
          userName: username || 'User',
          type: 'topup_purchase',
          walletModule: 'diamond',
          amount: authoritativePrice,
          categoryId: pkg.categoryId,
          fulfillmentType,
          ...(pkg.quantityMultiplier ? { quantityMultiplier: pkg.quantityMultiplier } : {}),
          packageId: pkg.id,
          packageName: pkg.name,
          orderId: orderId,
          idempotencyKey: (idempotencyKey && String(idempotencyKey).trim()) || orderId,
          targetUid: cleanTarget,
          status: 'pending', // Strictly pending! Not paid or delivered until admin verification
          method: normalizedMethod,
          paymentMethod: lowerMethod,
          senderNumber: cleanSender,
          trxId: cleanTrx,
          date: new Date(nowTs).toLocaleString(),
          createdAt: nowTs,
          updatedAt: nowTs,
          description:
            fulfillmentType === 'VOUCHER_CODE'
              ? `Voucher Order: ${pkg.name} via ${normalizedMethod} Send Money (TrxID: ${cleanTrx})`
              : fulfillmentType === 'INGAME_ACCOUNT'
              ? `In-Game Top-up: ${pkg.name} via ${normalizedMethod} Send Money (TrxID: ${cleanTrx}) for ${accountType || 'Ingame'}: ${cleanTarget}`
              : `Diamond Top-up: ${pkg.name} via ${normalizedMethod} Send Money (TrxID: ${cleanTrx}) for UID: ${cleanTarget}`,
          deliveredCode: undefined,
          isAutoDelivered: false,
          ...(guestAccessToken
            ? {
                guestAccessTokenHash: hashGuestOrderToken(guestAccessToken),
                guestAccessExpiresAt,
              }
            : {}),
          inGameDetails: fulfillmentType === 'INGAME_ACCOUNT' ? {
            accountType: accountType || 'Facebook',
            accountNumber: String(accountNumber).trim(),
            backupCodes: String(backupCodes).trim(),
          } : undefined,
        };

        let createdNotif: any = null;

        await executeFinancialMutation(
          userId,
          async () => {
            if (!Array.isArray(dbMemory.transactions)) dbMemory.transactions = [];
            const raceDup = dbMemory.transactions.find(
              (t: any) => t.trxId && canonicalizeTrxId(t.trxId) === canonicalCleanTrx
            );
            if (raceDup) {
              const dupErr: any = new Error(
                '⚠️ এই Transaction ID (TrxID) ইতিপূর্বে ব্যবহার করা হয়েছে! ভুয়া ট্রানজেকশন গ্রহণ করা হবে না।'
              );
              dupErr.status = 409;
              throw dupErr;
            }
            dbMemory.transactions.unshift(newTxn);

            if (!Array.isArray(dbMemory.notifications)) dbMemory.notifications = [];
            createdNotif = {
              id: `NOTIF-ORDER-${orderId}`,
              userId: userId,
              title: `⏳ ${pkg.name} অর্ডার ও পেমেন্ট জমা হয়েছে! (ID: ${orderId})`,
              message: `আপনার ${normalizedMethod} (${cleanSender}) থেকে পাঠানো ৳${authoritativePrice} টাকা (TrxID: ${cleanTrx}) পেমেন্ট সহ ${pkg.name} অর্ডারটি সফলভাবে জমা হয়েছে। এডমিন পেমেন্ট ভেরিফাই করে ডেলিভারি প্রদান করবেন।`,
              timestamp: 'just now',
              read: false,
              category: 'shop',
              linkTab: 'shop',
              openOrders: true,
            };
            dbMemory.notifications.unshift(createdNotif);
            if (dbMemory.notifications.length > 50) {
              dbMemory.notifications = dbMemory.notifications.slice(0, 50);
            }
          },
          `trx-lock-${canonicalCleanTrx}`
        );

        emitTransactionSseEvent('transaction_created', newTxn);

        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/topup/order', 'POST', req.body);
        }

        if (createdNotif) {
          await dispatchPushWithBoundedWait({
            title: createdNotif.title,
            message: createdNotif.message,
            linkTab: 'shop',
            openOrders: true,
            category: 'shop',
            id: createdNotif.id,
            userId: userId,
            targetAudience: 'user',
          });
        }
        await dispatchPushWithBoundedWait({
          id: `NOTIF-ADMIN-TOPUP-${orderId}`,
          title: `💎 নতুন Send Money টপ-আপ অর্ডার (৳${authoritativePrice})`,
          message: `${username || 'User'} ${normalizedMethod} দিয়ে ${pkg.name} অর্ডার করেছেন (TrxID: ${cleanTrx})। ভেরিফাই করে ডেলিভারি দিন।`,
          linkTab: fulfillmentType === 'VOUCHER_CODE' ? 'voucher_orders' : 'topup_orders',
          category: 'shop',
          targetAudience: 'admin',
        });

        const safeResponseTxn = sanitizeTransactionForUser(newTxn);
        return res.json({
          success: true,
          orderId: orderId,
          status: 'pending',
          transaction: safeResponseTxn,
          ...(guestAccessToken ? { guestAccessToken, guestAccessExpiresAt } : {}),
          isAutoDelivered: false,
          message: 'আপনার পেমেন্ট ও অর্ডার সফলভাবে জমা হয়েছে! এডমিন TrxID যাচাই করে ডেলিভারি প্রদান করবেন।',
        });
      }
    } catch (err: any) {
      if (err && typeof err.status === 'number') {
        return res.status(err.status).json({
          success: false,
          error: err.message || 'অনুরোধ প্রসেস করা যায়নি।',
        });
      }
      if (err && err.message === 'INSUFFICIENT_BALANCE') {
        return res.status(400).json({
          success: false,
          error: `আপনার ডায়মন্ড ওয়ালেট ব্যালেন্স অপর্যাপ্ত (বর্তমান ব্যালেন্স: ৳${err.currentBalance || 0}, প্রয়োজন: ৳${err.requiredPrice || 0})।`,
        });
      }
      console.error('[TOPUP ORDER ERROR]:', err);
      return res.status(500).json({ success: false, error: 'টপ-আপ অর্ডার প্রসেস করতে সার্ভার ত্রুটি হয়েছে।' });
    }
  });

  app.put('/api/topup/packages/:id', ownerAuth, async (req, res) => {
    const release = await packageMutationLock.lock();
    const hadPrePackages = Array.isArray(dbMemory.topupPackages);
    const prePackages = hadPrePackages
      ? JSON.parse(JSON.stringify(dbMemory.topupPackages))
      : dbMemory.topupPackages;
    let assignedNewState = false;

    try {
      const { id } = req.params;
      const { price, buyRate, name, isOutOfStock, badge, isActive, isConfigured, voucherDenomination } = req.body || {};

      const workingPackages: TopupPackageRecord[] =
        Array.isArray(dbMemory.topupPackages) && dbMemory.topupPackages.length > 0
          ? JSON.parse(JSON.stringify(dbMemory.topupPackages))
          : JSON.parse(JSON.stringify(defaultTopupPackages));

      const idx = workingPackages.findIndex((p: any) => p.id === id);
      if (idx === -1) {
        return res.status(404).json({ success: false, error: 'Top-up package not found.' });
      }

      const pkg = workingPackages[idx];
      const wasUnconfigured = pkg.isConfigured === false || Number(pkg.price) <= 0;

      if (price !== undefined) {
        const numPrice = Number(price);
        if (isActive === false && Number.isFinite(numPrice) && numPrice === 0) {
          pkg.price = 0;
          pkg.isConfigured = false;
          pkg.isActive = false;
          pkg.isOutOfStock = true;
        } else {
          if (!Number.isFinite(numPrice) || numPrice <= 0 || numPrice > 50000) {
            return res.status(400).json({ success: false, error: 'Invalid price. Price must be between ৳1 and ৳50,000.' });
          }
          pkg.price = Math.round(numPrice);
          pkg.isConfigured = typeof isConfigured === 'boolean' ? isConfigured : true;
          if (typeof isActive === 'boolean') {
            pkg.isActive = isActive;
          } else if (wasUnconfigured) {
            pkg.isActive = true;
          }
        }
      } else {
        if (typeof isConfigured === 'boolean') {
          pkg.isConfigured = isConfigured;
        }
        if (typeof isActive === 'boolean') {
          if (isActive && (!Number.isFinite(Number(pkg.price)) || Number(pkg.price) <= 0)) {
            return res.status(400).json({ success: false, error: 'Cannot activate package with ৳0 price. Please set a valid price first.' });
          }
          pkg.isActive = isActive;
        }
      }

      if (buyRate !== undefined) {
        const numBuyRate = Number(buyRate);
        if (!Number.isNaN(numBuyRate) && numBuyRate >= 0) {
          pkg.buyRate = Math.round(numBuyRate);
        }
      }

      if (typeof name === 'string' && name.trim().length >= 2) {
        pkg.name = name.trim();
      }

      if (typeof isOutOfStock === 'boolean' && !(isActive === false && Number(pkg.price) === 0)) {
        pkg.isOutOfStock = isOutOfStock;
      }

      if (typeof badge === 'string') {
        pkg.badge = badge.trim();
      }

      if (typeof voucherDenomination === 'string') {
        pkg.voucherDenomination = voucherDenomination.trim() || undefined;
      }

      // Preserve server-authoritative fulfillmentType (never allow client override on built-in categories)
      const allCategories = getAuthoritativeTopupCategories();
      const catRecord = pkg.categoryId ? allCategories.find((c) => c.id === pkg.categoryId) : undefined;
      const authoritativeFulfillment = resolveTopupFulfillmentType(pkg.categoryId, catRecord);
      if (authoritativeFulfillment) {
        pkg.fulfillmentType = authoritativeFulfillment;
      }

      pkg.updatedAt = new Date().toISOString();
      const adminSession = (req as any).admin;
      if (adminSession && adminSession.role) {
        pkg.updatedBy = adminSession.role;
      }

      dbMemory.topupPackages = workingPackages;
      assignedNewState = true;

      await saveDBAsync();

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/topup/packages/${id}`, 'PUT', req.body);
      }

      return res.json({
        success: true,
        message: `Package "${pkg.name}" updated successfully.`,
        package: pkg,
        packages: dbMemory.topupPackages,
      });
    } catch (err: any) {
      if (assignedNewState) {
        dbMemory.topupPackages = prePackages;
      }
      console.error('[PACKAGE_MUTATION_ROLLBACK] Rolled back package update due to error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
      release();
    }
  });

  app.post('/api/topup/packages', ownerAuth, async (req, res) => {
    const release = await packageMutationLock.lock();
    const hadPrePackages = Array.isArray(dbMemory.topupPackages);
    const prePackages = hadPrePackages
      ? JSON.parse(JSON.stringify(dbMemory.topupPackages))
      : dbMemory.topupPackages;
    let assignedNewState = false;

    try {
      const { package: newPkg, packages: bulkPackages } = req.body || {};

      if (bulkPackages && Array.isArray(bulkPackages)) {
        const workingBulk: TopupPackageRecord[] = JSON.parse(JSON.stringify(bulkPackages));
        const seenIds = new Set<string>();
        for (let i = 0; i < workingBulk.length; i++) {
          const item: any = workingBulk[i];
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            return res.status(400).json({
              success: false,
              error: `Invalid package entry at index ${i}.`,
            });
          }
          const pkgId = typeof item.id === 'string' ? item.id.trim() : '';
          if (!pkgId) {
            return res.status(400).json({
              success: false,
              error: `Invalid or missing package id at index ${i}.`,
            });
          }
          if (seenIds.has(pkgId)) {
            return res.status(400).json({
              success: false,
              error: `Duplicate package id "${pkgId}" at index ${i}.`,
            });
          }
          seenIds.add(pkgId);
          item.id = pkgId;

          const pkgName = typeof item.name === 'string' ? item.name.trim() : '';
          if (pkgName.length < 2) {
            return res.status(400).json({
              success: false,
              error: `Invalid name for package "${pkgId}". Name must be at least 2 characters.`,
            });
          }
          item.name = pkgName;

          const numPrice = Number(item.price);
          if (!Number.isFinite(numPrice) || numPrice <= 0 || numPrice > 50000) {
            return res.status(400).json({
              success: false,
              error: `Invalid price for package "${item.id || item.name || i}". Price must be between ৳1 and ৳50,000.`,
            });
          }
          item.price = Math.round(numPrice);
          if (item.buyRate !== undefined && item.buyRate !== null && item.buyRate !== '') {
            const numBuyRate = Number(item.buyRate);
            if (!Number.isFinite(numBuyRate) || numBuyRate < 0 || numBuyRate > 50000) {
              return res.status(400).json({
                success: false,
                error: `Invalid buyRate for package "${item.id || item.name || i}".`,
              });
            }
            item.buyRate = Math.round(numBuyRate);
          }
        }
        dbMemory.topupPackages = workingBulk;
        assignedNewState = true;
        await saveDBAsync();
        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/topup/packages', 'POST', { packages: dbMemory.topupPackages });
        }
        return res.json({ success: true, packages: dbMemory.topupPackages });
      }

      if (newPkg && typeof newPkg === 'object') {
        if (newPkg.id !== undefined && newPkg.id !== null) {
          if (typeof newPkg.id !== 'string' || newPkg.id.trim().length === 0) {
            return res.status(400).json({ success: false, error: 'Invalid package id.' });
          }
        }
        if (newPkg.name !== undefined && newPkg.name !== null) {
          if (typeof newPkg.name !== 'string' || newPkg.name.trim().length < 2) {
            return res.status(400).json({ success: false, error: 'Invalid package name. Name must be at least 2 characters.' });
          }
        }
        const id = newPkg.id ? String(newPkg.id).trim() : `pkg_${Date.now()}`;
        const price = Number(newPkg.price);
        if (isNaN(price) || price <= 0 || price > 50000) {
          return res.status(400).json({ success: false, error: 'Invalid package price.' });
        }
        const catId = String(newPkg.categoryId || 'idcode_bd').trim();
        const allCategories = getAuthoritativeTopupCategories();
        const catRecord = allCategories.find((c) => c.id === catId);
        const authoritativeFulfillment =
          resolveTopupFulfillmentType(catId, catRecord) ||
          (newPkg.fulfillmentType === 'INGAME_ACCOUNT' || newPkg.fulfillmentType === 'VOUCHER_CODE'
            ? newPkg.fulfillmentType
            : 'DIRECT_UID_TOPUP');
        const created: TopupPackageRecord = {
          id,
          categoryId: catId,
          categoryTitle: String(newPkg.categoryTitle || catRecord?.title || 'Topup').trim(),
          ...(newPkg.productId ? { productId: String(newPkg.productId).trim() } : {}),
          ...(newPkg.productTitle ? { productTitle: String(newPkg.productTitle).trim() } : {}),
          name: String(newPkg.name || `${price} Diamond`).trim(),
          diamondAmount: Number(newPkg.diamondAmount) || 0,
          price: Math.round(price),
          buyRate: Number(newPkg.buyRate) || undefined,
          isOutOfStock: !!newPkg.isOutOfStock,
          isArchived: Boolean(newPkg.isArchived),
          fulfillmentType: authoritativeFulfillment,
          isConfigured: newPkg.isConfigured !== undefined ? Boolean(newPkg.isConfigured) : true,
          isActive: newPkg.isActive !== undefined ? Boolean(newPkg.isActive) : true,
          ...(typeof newPkg.voucherDenomination === 'string' && newPkg.voucherDenomination.trim()
            ? { voucherDenomination: newPkg.voucherDenomination.trim() }
            : {}),
          badge: newPkg.badge ? String(newPkg.badge).trim() : undefined,
          updatedAt: new Date().toISOString(),
        };

        const workingPackages: TopupPackageRecord[] =
          Array.isArray(dbMemory.topupPackages) && dbMemory.topupPackages.length > 0
            ? JSON.parse(JSON.stringify(dbMemory.topupPackages))
            : JSON.parse(JSON.stringify(defaultTopupPackages));

        const existingIdx = workingPackages.findIndex((p: any) => p.id === id);
        if (existingIdx >= 0) {
          workingPackages[existingIdx] = created;
        } else {
          workingPackages.push(created);
        }

        dbMemory.topupPackages = workingPackages;
        assignedNewState = true;

        await saveDBAsync();

        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/topup/packages', 'POST', req.body);
        }

        return res.json({ success: true, package: created, packages: dbMemory.topupPackages });
      }

      return res.status(400).json({ success: false, error: 'Missing package payload.' });
    } catch (err: any) {
      if (assignedNewState) {
        dbMemory.topupPackages = prePackages;
      }
      console.error('[PACKAGE_MUTATION_ROLLBACK] Rolled back package creation/update due to error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
      release();
    }
  });

  app.delete('/api/topup/packages/:id', ownerAuth, async (req, res) => {
    const release = await packageMutationLock.lock();
    const hadPrePackages = Array.isArray(dbMemory.topupPackages);
    const prePackages = hadPrePackages
      ? JSON.parse(JSON.stringify(dbMemory.topupPackages))
      : dbMemory.topupPackages;
    let assignedNewState = false;

    try {
      const { id } = req.params;
      const workingPackages: TopupPackageRecord[] =
        Array.isArray(dbMemory.topupPackages) && dbMemory.topupPackages.length > 0
          ? JSON.parse(JSON.stringify(dbMemory.topupPackages))
          : JSON.parse(JSON.stringify(defaultTopupPackages));

      const idx = workingPackages.findIndex((p: any) => p.id === id);
      if (idx === -1) {
        return res.status(404).json({ success: false, error: 'Top-up package not found.' });
      }

      const targetPkg = workingPackages[idx];
      const isDefaultBuiltIn = defaultTopupPackages.some((d) => d.id === id);
      const referencedByOrders = (dbMemory.transactions || []).some(
        (t: any) =>
          t &&
          t.type === 'topup_purchase' &&
          (t.packageId === id ||
            (t.packageName &&
              String(t.packageName).trim().toLowerCase() === String(targetPkg.name || '').trim().toLowerCase()))
      );

      let archived = false;
      const adminSession = (req as any).admin;
      if (isDefaultBuiltIn || referencedByOrders) {
        archived = true;
        targetPkg.isArchived = true;
        targetPkg.updatedAt = new Date().toISOString();
        if (adminSession?.role) {
          targetPkg.updatedBy = adminSession.role;
        }
      } else {
        workingPackages.splice(idx, 1);
      }

      dbMemory.topupPackages = workingPackages;
      assignedNewState = true;

      await saveDBAsync();

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/topup/packages/${encodeURIComponent(id)}`, 'DELETE', {});
      }

      return res.json({
        success: true,
        archived,
        deletedId: id,
        packages: dbMemory.topupPackages,
      });
    } catch (err: any) {
      if (assignedNewState) {
        dbMemory.topupPackages = prePackages;
      }
      console.error('[PACKAGE_DELETE_ROLLBACK] Rolled back package delete due to error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
      release();
    }
  });

  const categoryMutationLock = new SimpleMutex();

  // Top-Up Categories Endpoints (Server-Authoritative Catalog Foundation - Step 73)
  app.get('/api/topup/categories', (req, res) => {
    try {
      const showAll = req.query.all === 'true' || req.query.admin === 'true';
      const categories = getAuthoritativeTopupCategories();
      const filtered = showAll ? categories : categories.filter((c) => c.status !== false);
      return res.json({
        success: true,
        categories: filtered,
      });
    } catch (err: any) {
      console.error('Error fetching topup categories:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    }
  });

  app.post('/api/topup/categories', ownerAuth, async (req, res) => {
    const release = await categoryMutationLock.lock();
    const preCategories = Array.isArray(dbMemory.topupCategories) && dbMemory.topupCategories.length > 0
      ? JSON.parse(JSON.stringify(dbMemory.topupCategories))
      : JSON.parse(JSON.stringify(defaultTopupCategories));

    try {
      const { category: newCat, categories: bulkCategories } = req.body || {};

      if (!Array.isArray(dbMemory.topupCategories) || dbMemory.topupCategories.length === 0) {
        dbMemory.topupCategories = JSON.parse(JSON.stringify(defaultTopupCategories));
      }

      if (bulkCategories && Array.isArray(bulkCategories)) {
        const sanitizedBulk: TopupCategoryRecord[] = bulkCategories.map((c: any, index: number) => ({
          id: String(c.id || `cat_${Date.now()}_${index}`).trim().slice(0, 64),
          title: String(c.title || 'Untitled Category').trim().slice(0, 64),
          bengaliTitle: c.bengaliTitle ? String(c.bengaliTitle).trim().slice(0, 64) : undefined,
          categoryTag: c.categoryTag ? String(c.categoryTag).trim().slice(0, 32) : 'Ai ডেলিভারি',
          serverTag: c.serverTag ? String(c.serverTag).trim().slice(0, 32) : undefined,
          iconType: c.iconType ? String(c.iconType).trim().slice(0, 32) : 'idcode',
          type: c.type === 'ingame' ? 'ingame' : 'uid',
          badgeColor: c.badgeColor ? String(c.badgeColor).trim().slice(0, 32) : undefined,
          subtitle: c.subtitle ? String(c.subtitle).trim().slice(0, 128) : undefined,
          slot: typeof c.slot === 'number' && !isNaN(c.slot) && Number.isFinite(c.slot) ? c.slot : index + 1,
          status: c.status !== false,
          updatedAt: new Date().toISOString(),
        }));

        dbMemory.topupCategories = sanitizedBulk;
        await saveDBAsync();
        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/topup/categories', 'POST', req.body);
        }
        return res.json({ success: true, categories: getAuthoritativeTopupCategories() });
      }

      if (newCat && typeof newCat === 'object') {
        const rawId = newCat.id ? String(newCat.id).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : `cat_${Date.now()}`;
        const id = rawId || `cat_${Date.now()}`;
        const title = typeof newCat.title === 'string' ? newCat.title.trim().slice(0, 64) : '';
        if (!title || title.length < 2) {
          return res.status(400).json({ success: false, error: 'Category title must be at least 2 characters.' });
        }

        const slot = typeof newCat.slot === 'number' && !isNaN(newCat.slot) && Number.isFinite(newCat.slot)
          ? newCat.slot
          : (dbMemory.topupCategories.length + 1);

        const created: TopupCategoryRecord = {
          id,
          title,
          bengaliTitle: newCat.bengaliTitle ? String(newCat.bengaliTitle).trim().slice(0, 64) : undefined,
          categoryTag: newCat.categoryTag ? String(newCat.categoryTag).trim().slice(0, 32) : 'Ai ডেলিভারি',
          serverTag: newCat.serverTag ? String(newCat.serverTag).trim().slice(0, 32) : undefined,
          iconType: newCat.iconType ? String(newCat.iconType).trim().slice(0, 32) : 'idcode',
          type: newCat.type === 'ingame' ? 'ingame' : 'uid',
          badgeColor: newCat.badgeColor ? String(newCat.badgeColor).trim().slice(0, 32) : undefined,
          subtitle: newCat.subtitle ? String(newCat.subtitle).trim().slice(0, 128) : undefined,
          slot,
          status: newCat.status !== false,
          updatedAt: new Date().toISOString(),
        };

        const existingIdx = dbMemory.topupCategories.findIndex((c: any) => c.id === id);
        if (existingIdx >= 0) {
          dbMemory.topupCategories[existingIdx] = created;
        } else {
          dbMemory.topupCategories.push(created);
        }

        await saveDBAsync();

        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/topup/categories', 'POST', req.body);
        }

        return res.json({ success: true, category: created, categories: getAuthoritativeTopupCategories() });
      }

      return res.status(400).json({ success: false, error: 'Missing category payload.' });
    } catch (err: any) {
      dbMemory.topupCategories = preCategories;
      console.error('[CATEGORY_MUTATION_ROLLBACK] Rolled back category creation due to error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
      release();
    }
  });

  app.put('/api/topup/categories/:id', ownerAuth, async (req, res) => {
    const release = await categoryMutationLock.lock();
    const preCategories = Array.isArray(dbMemory.topupCategories) && dbMemory.topupCategories.length > 0
      ? JSON.parse(JSON.stringify(dbMemory.topupCategories))
      : JSON.parse(JSON.stringify(defaultTopupCategories));

    try {
      const { id } = req.params;
      const { title, bengaliTitle, categoryTag, serverTag, iconType, type, badgeColor, subtitle, slot, status } = req.body || {};

      if (!Array.isArray(dbMemory.topupCategories) || dbMemory.topupCategories.length === 0) {
        dbMemory.topupCategories = JSON.parse(JSON.stringify(defaultTopupCategories));
      }

      const idx = dbMemory.topupCategories.findIndex((c: any) => c.id === id);
      if (idx === -1) {
        return res.status(404).json({ success: false, error: 'Top-up category not found.' });
      }

      const category = dbMemory.topupCategories[idx];

      if (typeof title === 'string' && title.trim().length >= 2) {
        category.title = title.trim().slice(0, 64);
      }
      if (typeof bengaliTitle === 'string') {
        category.bengaliTitle = bengaliTitle.trim().slice(0, 64);
      }
      if (typeof categoryTag === 'string') {
        category.categoryTag = categoryTag.trim().slice(0, 32);
      }
      if (typeof serverTag === 'string') {
        category.serverTag = serverTag.trim().slice(0, 32);
      }
      if (typeof iconType === 'string') {
        category.iconType = iconType.trim().slice(0, 32);
      }
      if (type === 'uid' || type === 'ingame') {
        category.type = type;
      }
      if (typeof badgeColor === 'string') {
        category.badgeColor = badgeColor.trim().slice(0, 32);
      }
      if (typeof subtitle === 'string') {
        category.subtitle = subtitle.trim().slice(0, 128);
      }
      if (typeof slot === 'number' && !isNaN(slot) && Number.isFinite(slot)) {
        category.slot = slot;
      }
      if (typeof status === 'boolean') {
        category.status = status;
      }

      category.updatedAt = new Date().toISOString();
      const adminSession = (req as any).admin;
      if (adminSession && adminSession.role) {
        category.updatedBy = adminSession.role;
      }

      await saveDBAsync();

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/topup/categories/${encodeURIComponent(id)}`, 'PUT', req.body);
      }

      return res.json({
        success: true,
        message: `Category "${category.title}" updated successfully.`,
        category,
        categories: getAuthoritativeTopupCategories(),
      });
    } catch (err: any) {
      dbMemory.topupCategories = preCategories;
      console.error('[CATEGORY_MUTATION_ROLLBACK] Rolled back category update due to error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
      release();
    }
  });

  app.delete('/api/topup/categories/:id', ownerAuth, async (req, res) => {
    const release = await categoryMutationLock.lock();
    const preCategories = Array.isArray(dbMemory.topupCategories) && dbMemory.topupCategories.length > 0
      ? JSON.parse(JSON.stringify(dbMemory.topupCategories))
      : JSON.parse(JSON.stringify(defaultTopupCategories));

    try {
      const { id } = req.params;

      if (!Array.isArray(dbMemory.topupCategories) || dbMemory.topupCategories.length === 0) {
        dbMemory.topupCategories = JSON.parse(JSON.stringify(defaultTopupCategories));
      }

      const idx = dbMemory.topupCategories.findIndex((c: any) => c.id === id);
      if (idx === -1) {
        return res.status(404).json({ success: false, error: 'Top-up category not found.' });
      }

      const removed = dbMemory.topupCategories.splice(idx, 1)[0];
      await saveDBAsync();

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/topup/categories/${encodeURIComponent(id)}`, 'DELETE');
      }

      return res.json({
        success: true,
        message: `Category "${removed.title}" deleted successfully.`,
        categories: getAuthoritativeTopupCategories(),
      });
    } catch (err: any) {
      dbMemory.topupCategories = preCategories;
      console.error('[CATEGORY_MUTATION_ROLLBACK] Rolled back category deletion due to error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
      release();
    }
  });

  const productMutationLock = new SimpleMutex();

  // Top-Up Products Endpoints (Server-Authoritative Catalog Foundation - Step 74)
  app.get('/api/topup/products', (req, res) => {
    try {
      const showAll = req.query.all === 'true' || req.query.admin === 'true';
      const catId = req.query.categoryId as string;
      let products = getAuthoritativeTopupProducts();

      if (catId) {
        products = products.filter(p => p.categoryId === catId);
      }

      const filtered = showAll ? products : products.filter((p) => p.status !== false);
      
      // Enrich with variationsCount
      const enriched = filtered.map(p => {
        const count = Array.isArray(dbMemory.topupPackages) 
          ? dbMemory.topupPackages.filter((pkg: any) => pkg.productId === p.id).length 
          : 0;
        return { ...p, variationsCount: count };
      });

      return res.json({
        success: true,
        products: enriched,
      });
    } catch (err: any) {
      console.error('Error fetching topup products:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    }
  });

  app.post('/api/topup/products', ownerAuth, async (req, res) => {
    const release = await productMutationLock.lock();
    const preProducts = Array.isArray(dbMemory.topupProducts) && dbMemory.topupProducts.length > 0
      ? JSON.parse(JSON.stringify(dbMemory.topupProducts))
      : JSON.parse(JSON.stringify(defaultTopupProducts));

    try {
      const { product: newProd, products: bulkProducts } = req.body || {};

      if (!Array.isArray(dbMemory.topupProducts) || dbMemory.topupProducts.length === 0) {
        dbMemory.topupProducts = JSON.parse(JSON.stringify(defaultTopupProducts));
      }

      if (bulkProducts && Array.isArray(bulkProducts)) {
        const sanitizedBulk: TopupProductRecord[] = bulkProducts.map((p: any, index: number) => ({
          id: String(p.id || `prod_${Date.now()}_${index}`).trim().slice(0, 64),
          categoryId: String(p.categoryId || 'idcode_bd').trim().slice(0, 64),
          title: String(p.title || 'Untitled Product').trim().slice(0, 64),
          type: ['Topup', 'In Game', 'Voucher', 'Subscription'].includes(p.type) ? p.type : 'Topup',
          slot: typeof p.slot === 'number' && !isNaN(p.slot) && Number.isFinite(p.slot) ? p.slot : index + 1,
          status: p.status !== false,
          image: p.image ? String(p.image).trim().slice(0, 512) : undefined,
          updatedAt: new Date().toISOString(),
        }));

        dbMemory.topupProducts = sanitizedBulk;
        await saveDBAsync();
        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/topup/products', 'POST', req.body);
        }
        return res.json({ success: true, products: getAuthoritativeTopupProducts() });
      }

      if (newProd && typeof newProd === 'object') {
        const id = newProd.id ? String(newProd.id).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : `prod_${Date.now()}`;
        const title = typeof newProd.title === 'string' ? newProd.title.trim().slice(0, 64) : '';
        if (!title || title.length < 2) {
          return res.status(400).json({ success: false, error: 'Product title must be at least 2 characters.' });
        }

        const slot = typeof newProd.slot === 'number' && !isNaN(newProd.slot) && Number.isFinite(newProd.slot)
          ? newProd.slot
          : (dbMemory.topupProducts.length + 1);

        const created: TopupProductRecord = {
          id,
          categoryId: String(newProd.categoryId || 'idcode_bd').trim().slice(0, 64),
          title,
          type: ['Topup', 'In Game', 'Voucher', 'Subscription'].includes(newProd.type) ? newProd.type : 'Topup',
          slot,
          status: newProd.status !== false,
          image: newProd.image ? String(newProd.image).trim().slice(0, 512) : undefined,
          updatedAt: new Date().toISOString(),
        };

        const existingIdx = dbMemory.topupProducts.findIndex((p: any) => p.id === id);
        if (existingIdx >= 0) {
          dbMemory.topupProducts[existingIdx] = created;
        } else {
          dbMemory.topupProducts.push(created);
        }

        await saveDBAsync();

        if (!isSyncOrigin(req)) {
          forwardToPeers('/api/topup/products', 'POST', req.body);
        }

        return res.json({ success: true, product: created, products: getAuthoritativeTopupProducts() });
      }

      return res.status(400).json({ success: false, error: 'Missing product payload.' });
    } catch (err: any) {
      dbMemory.topupProducts = preProducts;
      console.error('[PRODUCT_MUTATION_ROLLBACK] Rolled back product creation due to error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
      release();
    }
  });

  app.put('/api/topup/products/:id', ownerAuth, async (req, res) => {
    const release = await productMutationLock.lock();
    const preProducts = Array.isArray(dbMemory.topupProducts) && dbMemory.topupProducts.length > 0
      ? JSON.parse(JSON.stringify(dbMemory.topupProducts))
      : JSON.parse(JSON.stringify(defaultTopupProducts));

    try {
      const { id } = req.params;
      const { categoryId, title, type, slot, status, image } = req.body || {};

      if (!Array.isArray(dbMemory.topupProducts) || dbMemory.topupProducts.length === 0) {
        dbMemory.topupProducts = JSON.parse(JSON.stringify(defaultTopupProducts));
      }

      const idx = dbMemory.topupProducts.findIndex((p: any) => p.id === id);
      if (idx === -1) {
        return res.status(404).json({ success: false, error: 'Top-up product not found.' });
      }

      const product = dbMemory.topupProducts[idx];

      if (categoryId) product.categoryId = String(categoryId).trim().slice(0, 64);
      if (typeof title === 'string' && title.trim().length >= 2) product.title = title.trim().slice(0, 64);
      if (type && ['Topup', 'In Game', 'Voucher', 'Subscription'].includes(type)) product.type = type;
      if (typeof slot === 'number' && !isNaN(slot) && Number.isFinite(slot)) product.slot = slot;
      if (typeof status === 'boolean') product.status = status;
      if (image !== undefined) product.image = image ? String(image).trim().slice(0, 512) : undefined;

      product.updatedAt = new Date().toISOString();
      const adminSession = (req as any).admin;
      if (adminSession && adminSession.role) {
        product.updatedBy = adminSession.role;
      }

      await saveDBAsync();

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/topup/products/${encodeURIComponent(id)}`, 'PUT', req.body);
      }

      return res.json({
        success: true,
        message: `Product "${product.title}" updated successfully.`,
        product,
        products: getAuthoritativeTopupProducts(),
      });
    } catch (err: any) {
      dbMemory.topupProducts = preProducts;
      console.error('[PRODUCT_MUTATION_ROLLBACK] Rolled back product update due to error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
      release();
    }
  });

  app.delete('/api/topup/products/:id', ownerAuth, async (req, res) => {
    const release = await productMutationLock.lock();
    const preProducts = Array.isArray(dbMemory.topupProducts) && dbMemory.topupProducts.length > 0
      ? JSON.parse(JSON.stringify(dbMemory.topupProducts))
      : JSON.parse(JSON.stringify(defaultTopupProducts));

    try {
      const { id } = req.params;

      if (!Array.isArray(dbMemory.topupProducts) || dbMemory.topupProducts.length === 0) {
        dbMemory.topupProducts = JSON.parse(JSON.stringify(defaultTopupProducts));
      }

      const idx = dbMemory.topupProducts.findIndex((p: any) => p.id === id);
      if (idx === -1) {
        return res.status(404).json({ success: false, error: 'Top-up product not found.' });
      }

      const removed = dbMemory.topupProducts.splice(idx, 1)[0];
      await saveDBAsync();

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/topup/products/${encodeURIComponent(id)}`, 'DELETE');
      }

      return res.json({
        success: true,
        message: `Product "${removed.title}" deleted successfully.`,
        products: getAuthoritativeTopupProducts(),
      });
    } catch (err: any) {
      dbMemory.topupProducts = preProducts;
      console.error('[PRODUCT_MUTATION_ROLLBACK] Rolled back product deletion due to error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
      release();
    }
  });

  // Banners & Video Slider Endpoints
  app.get('/api/banners', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(dbMemory.banners || defaultData.banners);
  });

  app.post('/api/banners', ownerAuth, async (req, res) => {
    const { banner, banners } = req.body;
    const isBulk = Boolean(banners && Array.isArray(banners));
    const isSingle = Boolean(!isBulk && banner);

    try {
      const committedBanners = await executeNonFinancialMutation(
        ['banners'],
        () => {
          if (!dbMemory.banners) dbMemory.banners = [];
          if (isBulk) {
            dbMemory.banners = banners;
          } else if (isSingle) {
            const idx = dbMemory.banners.findIndex((b) => b && b.id === banner.id);
            if (idx >= 0) {
              dbMemory.banners[idx] = banner;
            } else {
              dbMemory.banners.unshift(banner);
            }
          }
          return JSON.parse(JSON.stringify(dbMemory.banners));
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      );

      if (!isSyncOrigin(req)) {
        forwardToPeers('/api/banners', 'POST', req.body);
      }

      if (!res.headersSent) {
        res.json({ success: true, banners: committedBanners });
      }
    } catch (err) {
      console.error('[PERSISTENCE ERROR] Failed to persist banners POST mutation:', err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Database persistence failed' });
      }
    }
  });

  app.put('/api/banners/:id', ownerAuth, async (req, res) => {
    const { id } = req.params;
    const updated = req.body;

    try {
      const appliedBanner = await executeNonFinancialMutation(
        ['banners'],
        () => {
          if (!dbMemory.banners) dbMemory.banners = [...defaultData.banners];
          const idx = dbMemory.banners.findIndex((b) => b.id === id);
          const isUpdate = idx >= 0;
          const nextBanner = isUpdate
            ? { ...dbMemory.banners[idx], ...updated }
            : (updated && typeof updated === 'object' && !updated.id ? { ...updated, id } : updated);

          if (isUpdate) {
            dbMemory.banners[idx] = nextBanner;
          } else {
            dbMemory.banners.unshift(nextBanner);
          }
          return JSON.parse(JSON.stringify(nextBanner));
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      );

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/banners/${id}`, 'PUT', updated);
      }

      if (!res.headersSent) {
        res.json({ success: true, banner: appliedBanner });
      }
    } catch (err) {
      console.error(`[PERSISTENCE ERROR] Failed to persist banner update for id ${id}:`, err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Database persistence failed' });
      }
    }
  });

  app.delete('/api/banners/:id', ownerAuth, async (req, res) => {
    const { id } = req.params;

    try {
      const committedBanners = await executeNonFinancialMutation(
        ['banners'],
        () => {
          if (!dbMemory.banners) {
            throw { status: 200, body: { success: true, banners: [] } };
          }
          const bannerIndex = dbMemory.banners.findIndex((b) => b.id === id);
          if (bannerIndex === -1) {
            throw { status: 200, body: { success: true, banners: JSON.parse(JSON.stringify(dbMemory.banners)) } };
          }
          dbMemory.banners = dbMemory.banners.filter((b) => b.id !== id);
          return JSON.parse(JSON.stringify(dbMemory.banners));
        },
        undefined,
        { mutex: nonFinancialMutationLock }
      );

      if (!isSyncOrigin(req)) {
        forwardToPeers(`/api/banners/${id}`, 'DELETE');
      }

      if (!res.headersSent) {
        res.json({ success: true, banners: committedBanners });
      }
    } catch (err: any) {
      if (err && err.status === 200 && err.body) {
        return res.json(err.body);
      }
      console.error(`[PERSISTENCE ERROR] Failed to persist banner deletion for id ${id}:`, err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Database persistence failed' });
      }
    }
  });

  // Explicit PWA Manifest, Service Worker & Offline Routes with correct headers
  app.get('/offline.html', (req, res) => {
    const filePath = path.join(process.cwd(), 'public', 'offline.html');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (fs.existsSync(filePath)) {
      res.sendFile(filePath, (err) => {
        if (err && !res.headersSent) res.status(503).send('Offline');
      });
    } else {
      res.status(503).send('Offline');
    }
  });

  // Serve static public assets directly with proper MIME types
  app.use(express.static(path.join(process.cwd(), 'public')));

  // Vite middleware for dev / static build for production
  // Production vs Development serving logic
  const distPath = path.join(process.cwd(), 'dist');
  const distIndexExists = fs.existsSync(path.join(distPath, 'index.html'));
  const isRunningFromBundle = Boolean(process.argv[1] && (process.argv[1].endsWith('server.js') || process.argv[1].includes('dist/')));
  const isCloudRun = Boolean(process.env.K_SERVICE || process.env.K_REVISION);
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    isRunningFromBundle ||
    (isCloudRun && process.env.NODE_ENV !== 'development' && distIndexExists);

  const getGracefulLoadingHtml = () => `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>BD ESPORTS MS</title>
  <meta http-equiv="refresh" content="2">
  <style>
    body { background-color: #020617; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
    .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 16px; padding: 32px 24px; text-align: center; max-width: 400px; width: 100%; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5); }
    .spinner { width: 40px; height: 40px; border: 3px solid #334155; border-top-color: #f59e0b; border-radius: 50%; animation: spin 1s linear infinite; margin: 0 auto 20px; }
    @keyframes spin { to { transform: rotate(360deg); } }
    h2 { margin: 0 0 10px; font-size: 20px; color: #f8fafc; font-weight: 700; }
    p { margin: 0; font-size: 14px; color: #94a3b8; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <div class="spinner"></div>
    <h2>অ্যাপ্লিকেশন প্রস্তুত হচ্ছে...</h2>
    <p>অনুগ্রহ করে ২ সেকেন্ড অপেক্ষা করুন। পেইজটি স্বয়ংক্রিয়ভাবে লোড হবে।</p>
  </div>
</body>
</html>`;

  const transformHtmlForAdmin = (html: string) => {
    return html
      .replace(/<link\s+rel=["']manifest["']\s+href=["']\/manifest\.json["']\s*\/?>/i, '<link rel="manifest" href="/admin.webmanifest" />')
      .replace(/<link\s+rel=["']serviceworker["']\s+href=["']\/sw\.js["']\s*\/?>/i, '<link rel="serviceworker" href="/admin-sw.js" />')
      .replace(/<link\s+rel=["']icon["']\s+type=["']image\/png["']\s+href=["']\/bdesports_icon_clean\.png["']\s*\/?>/i, '<link rel="icon" type="image/png" href="/admin-icon-192.png" />')
      .replace(/<link\s+rel=["']apple-touch-icon["']\s+href=["']\/bdesports_icon_clean\.png["']\s*\/?>/i, '<link rel="apple-touch-icon" href="/admin-icon-192.png" />')
      .replace(/<title>[^<]*<\/title>/i, '<title>BD Admin Panel - Controller</title>')
      .replace(/<meta\s+name=["']apple-mobile-web-app-title["']\s+content=["'][^"']*["']\s*\/?>/i, '<meta name="apple-mobile-web-app-title" content="BD Admin" />')
      .replace(/<meta\s+name=["']application-name["']\s+content=["'][^"']*["']\s*\/?>/i, '<meta name="application-name" content="BD Admin Panel" />')
      .replace(/<meta\s+name=["']theme-color["']\s+content=["'][^"']*["']\s*\/?>/i, '<meta name="theme-color" content="#0f172a" />');
  };

  const safeServeIndexHtml = (res: express.Response, isAdmin: boolean = false) => {
    const distIndexPath = path.join(distPath, 'index.html');
    const rootIndexPath = path.join(process.cwd(), 'index.html');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    // Never serve uncompiled root index.html (/src/main.tsx) when Vite middleware is inactive
    const targetPath = isProduction
      ? (fs.existsSync(distIndexPath) ? distIndexPath : null)
      : (fs.existsSync(distIndexPath) ? distIndexPath : (fs.existsSync(rootIndexPath) ? rootIndexPath : null));

    if (!targetPath) {
      return res.status(503).send(getGracefulLoadingHtml());
    }

    if (isAdmin) {
      try {
        let html = fs.readFileSync(targetPath, 'utf8');
        html = transformHtmlForAdmin(html);
        return res.send(html);
      } catch (err) {
        console.error('Error serving admin-transformed index.html:', err);
      }
    }

    res.sendFile(targetPath, (err) => {
      if (err && !res.headersSent) {
        res.status(503).send(getGracefulLoadingHtml());
      }
    });
  };

  const safeServeAdminHtml = (res: express.Response) => {
    const distAdminPath = path.join(distPath, 'admin', 'index.html');
    if (fs.existsSync(distAdminPath)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      return res.sendFile(distAdminPath, (err) => {
        if (err && !res.headersSent) {
          safeServeIndexHtml(res, true);
        }
      });
    }
    return safeServeIndexHtml(res, true);
  };

  // Static assets route: serve exact assets from dist/assets with immutable cache.
  // Missing hashed assets must return 404 - never alias or substitute different chunk versions.
  app.get('/assets/:filename', (req, res) => {
    const filename = req.params.filename || '';
    const assetsDir = path.join(distPath, 'assets');
    const exactPath = path.join(assetsDir, filename);
    if (fs.existsSync(exactPath)) {
      if (filename.endsWith('.js')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      } else if (filename.endsWith('.css')) {
        res.setHeader('Content-Type', 'text/css; charset=utf-8');
      }
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.sendFile(exactPath, (err) => {
        if (err && !res.headersSent) {
          res.status(404).end();
        }
      });
    }
    // Missing hashed asset: return proper 404 without falling through to index.html
    return res.status(404).end();
  });

  if (isProduction) {
    console.log(`📦 Serving production build from: ${distPath}`);
    // Explicit /admin and /admin/* route handler serving dedicated Admin Web App bundle
    app.get(['/admin', '/admin/*'], (req, res, next) => {
      if (req.path.startsWith('/api/') || /\.(js|css|map|png|jpg|jpeg|svg|webp|gif|ico|woff2|ttf|apk)$/i.test(req.path)) {
        return next();
      }
      safeServeAdminHtml(res);
    });
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath, {
        etag: true,
        lastModified: true,
        maxAge: '1d',
        setHeaders: (res, filepath) => {
          if (filepath.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filepath.match(/\.(png|jpg|jpeg|svg|webp|gif|ico|woff2|ttf|apk)$/i)) {
            res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
          } else {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          }
        },
      }));
    }
    app.get('*', (req, res, next) => {
      // Don't intercept API routes or missing static asset files
      if (req.path.startsWith('/api/')) return next();
      if (/\.(js|css|map|png|jpg|jpeg|svg|webp|gif|ico|woff2|ttf|apk)$/i.test(req.path)) {
        return res.status(404).end();
      }
      
      safeServeIndexHtml(res);
    });
  } else if (!isTestEnv) {
    console.log('🛠️ Starting Vite in development mode...');
    app.use((req, res, next) => {
      // Cache static media & Vite pre-bundled vendor deps; keep source/HTML uncached
      if (req.path.match(/\.(png|jpg|jpeg|svg|webp|gif|ico|woff2|ttf)$/i)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else if (
        !req.path.startsWith('/api/') &&
        !req.path.startsWith('/node_modules/.vite/') &&
        !req.path.startsWith('/@')
      ) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
      next();
    });
    const vite = await createViteServer({
      server: { 
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.get(['/admin', '/admin/*'], async (req, res, next) => {
      if (req.path.startsWith('/api/') || /\.(js|css|map|png|jpg|jpeg|svg|webp|gif|ico|woff2|ttf|apk)$/i.test(req.path)) {
        return next();
      }
      try {
        const adminIndexPath = path.join(process.cwd(), 'admin', 'index.html');
        if (fs.existsSync(adminIndexPath)) {
          let html = fs.readFileSync(adminIndexPath, 'utf8');
          html = await vite.transformIndexHtml(req.originalUrl, html);
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
          return res.send(html);
        }
      } catch (e) {
        console.error('Dev mode error transforming admin HTML:', e);
      }
      safeServeAdminHtml(res);
    });
    app.use(vite.middlewares);
  }

  // Match Completion & Result Submission Lifecycle Scheduler + Startup Recovery
  await processMatchLifecycleTransitions(Date.now()).catch((err) => {
    console.warn('[Match Lifecycle Boot Recovery Error]:', err);
  });

  let matchLifecycleInterval: NodeJS.Timeout | undefined;
  if (process.env.NODE_ENV !== 'test') {
    matchLifecycleInterval = setInterval(() => {
      processMatchLifecycleTransitions(Date.now()).catch((err) => {
        console.warn('[Match Lifecycle Loop Error]:', err);
      });
    }, 5000);
    matchLifecycleInterval.unref();
  }

  // Server-side Auto-Push Engine (Background Task)
  // This ensures auto-repeat notifications are delivered even if no admin is online.
  let lastAutoPushTime = Date.now();
  let notificationInterval: NodeJS.Timeout | undefined;
  if (process.env.NODE_ENV !== 'test') {
    notificationInterval = setInterval(async () => {
    try {
      // 1. Handle Auto-Repeat Push (serialized on balanceMutex, push sent ONLY after saveDBAsync succeeds & lock released)
      let pendingAutoPushPayload: any = null;
      {
        const releaseNotifLock = await balanceMutex.lock();
        try {
          const config = dbMemory.settings?.autoPushConfig;
          if (config && config.enabled) {
            const intervalMs = (config.intervalMinutes || 60) * 60 * 1000;
            const now = Date.now();
            if (now - lastAutoPushTime >= intervalMs) {
              const prevAutoPushTime = lastAutoPushTime;
              lastAutoPushTime = now;
              console.log('🤖 Auto-Push Engine: Broadcasting scheduled repeat notification...');
              const notifId = `auto-push-${Date.now()}`;
              const newNotif = {
                id: notifId,
                title: config.title || 'BD ESPORTS MS',
                message: config.message || 'নতুন আপডেট মেসেজ এসেছে!',
                timestamp: new Date().toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' }),
                read: false,
                category: config.category || 'system',
                linkTab: config.linkTab || 'play'
              };
              if (!dbMemory.notifications) dbMemory.notifications = [];
              const prevNotifications = JSON.parse(JSON.stringify(dbMemory.notifications));
              dbMemory.notifications.unshift(newNotif);
              if (dbMemory.notifications.length > 50) dbMemory.notifications = dbMemory.notifications.slice(0, 50);
              try {
                await saveDBAsync();
                pendingAutoPushPayload = {
                  title: newNotif.title,
                  message: newNotif.message,
                  linkTab: newNotif.linkTab,
                  id: newNotif.id
                };
              } catch (saveErr) {
                lastAutoPushTime = prevAutoPushTime;
                dbMemory.notifications = prevNotifications;
                console.warn('Auto-Push persistence failed (rolled back):', saveErr);
              }
            }
          }
        } finally {
          releaseNotifLock();
        }
      }
      if (pendingAutoPushPayload) {
        broadcastAllPush(pendingAutoPushPayload).catch(err => console.warn('Auto-Push broadcast failed:', err));
      }

      // 2. Handle Scheduled One-Shot Push & Prune (canonical lock order: balanceMutex -> scheduledNotifLock)
      const pendingScheduledPushPayloads: any[] = [];
      {
        const releaseBalLock = await balanceMutex.lock();
        try {
          const releaseSchedLock = await scheduledNotifLock.lock();
          try {
            const now = Date.now();
            const scheduled: any[] = Array.isArray((dbMemory as any).scheduledNotifications)
              ? (dbMemory as any).scheduledNotifications
              : [];
            const toSend = scheduled.filter((n: any) => n && n.scheduledTime <= now && n.status === 'pending');
            if (toSend.length > 0) {
              const prevScheduled = JSON.parse(JSON.stringify(scheduled));
              const prevNotifications = JSON.parse(JSON.stringify(dbMemory.notifications || []));
              if (!dbMemory.notifications) dbMemory.notifications = [];

              for (const notif of toSend) {
                console.log(`⏰ Scheduled Push Engine: Sending scheduled notification "${notif.title}"...`);
                notif.status = 'sent';
                const historyNotif = {
                  id: notif.id,
                  title: notif.title,
                  message: notif.message,
                  timestamp: 'Just now',
                  read: false,
                  category: notif.category || 'system',
                  linkTab: notif.linkTab || 'play'
                };
                dbMemory.notifications.unshift(historyNotif);
                if (dbMemory.notifications.length > 50) {
                  dbMemory.notifications = dbMemory.notifications.slice(0, 50);
                }
                pendingScheduledPushPayloads.push({
                  title: notif.title,
                  message: notif.message,
                  linkTab: notif.linkTab,
                  id: notif.id
                });
              }

              // Prune sent/old scheduled notifications atomically with status updates (keep pending + last 10 sent)
              const pending = scheduled.filter((n: any) => n && n.status === 'pending');
              const sent = scheduled.filter((n: any) => n && n.status === 'sent').slice(0, 10);
              (dbMemory as any).scheduledNotifications = [...pending, ...sent];

              try {
                await saveDBAsync();
              } catch (saveErr) {
                (dbMemory as any).scheduledNotifications = prevScheduled;
                dbMemory.notifications = prevNotifications;
                pendingScheduledPushPayloads.length = 0;
                console.warn('Scheduled Push persistence failed (rolled back):', saveErr);
              }
            }
          } finally {
            releaseSchedLock();
          }
        } finally {
          releaseBalLock();
        }
      }
      for (const schedPayload of pendingScheduledPushPayloads) {
        broadcastAllPush(schedPayload).catch(err => console.warn('Scheduled Push broadcast failed:', err));
      }

    } catch (err) {
      console.warn('Notification Engine Loop Error:', err);
    }
  }, 30000); // Check every 30 seconds for better precision
  notificationInterval.unref();
  }
  // Auto-prune heavy screen recordings and temporary video attachments to protect disk space & Cloud Run 250MB publishing limit
  const autoCleanMedia = () => {
    try {
      const candidates = [
        path.join(process.cwd(), 'public/assets/aistudio'),
        path.join(process.cwd(), 'dist/assets/aistudio'),
      ];
      for (const dir of candidates) {
        if (fs.existsSync(dir)) {
          const files = fs.readdirSync(dir);
          for (const file of files) {
            if (/\.(mp4|mov|avi|webm|mkv)$/i.test(file) || file.startsWith('Screen_Recording_')) {
              try { fs.unlinkSync(path.join(dir, file)); } catch {}
            }
          }
        }
      }
    } catch {}
  };
  autoCleanMedia();

  return new Promise<import('http').Server>((resolve, reject) => {
    let listenAttempts = 0;
    const attemptListen = () => {
      server.listen(PORT, HOST, () => {
        const boundPort = (server.address() as any)?.port || PORT;
        console.log(`🚀 BD Esports Server running at http://${HOST}:${boundPort}`);
        resolve(server);
      });
    };

    server.once('error', (err: any) => {
      if (err.code === 'EADDRINUSE' && listenAttempts < 5) {
        listenAttempts++;
        console.warn(`[PORT CONFLICT] Port ${PORT} currently in use. Retrying in 1s (attempt ${listenAttempts}/5)...`);
        setTimeout(() => {
          attemptListen();
        }, 1000);
      } else {
        console.error('Server listen error:', err);
        reject(err);
      }
    });

    attemptListen();

    // Graceful shutdown handling: block new HTTP mutations, close enqueue, drain active runtime/queue, and stop lock heartbeats
    let shutdownPromise: Promise<void> | null = null;
    const gracefulShutdown = async (signal: string = 'SIGTERM', options?: { exitProcess?: boolean }): Promise<void> => {
      const shouldExit = options?.exitProcess ?? (process.env.NODE_ENV !== 'test');
      if (isShuttingDown) {
        console.log(`[SHUTDOWN] Shutdown already in progress (${signal}). Awaiting completion...`);
        if (shutdownPromise) {
          return shutdownPromise;
        }
        return;
      }
      isShuttingDown = true;
      globalIsShuttingDown = true;
      console.log(`[SHUTDOWN] Received ${signal}. Initiating graceful shutdown...`);

      shutdownPromise = (async () => {
        if (notificationInterval) {
          clearInterval(notificationInterval);
          notificationInterval = undefined;
        }
        if (matchLifecycleInterval) {
          clearInterval(matchLifecycleInterval);
          matchLifecycleInterval = undefined;
        }
        clearInterval(sseHeartbeatInterval);
        for (const client of Array.from(transactionSseClients)) {
          try {
            if (!client.res.writableEnded && !client.res.destroyed) {
              client.res.end();
            }
          } catch {}
          transactionSseClients.delete(client);
        }
        activeBroadcastPushFn = null;

        const closeHttpServer = () =>
          new Promise<void>((resolveClose) => {
            if (!server.listening) {
              return resolveClose();
            }
            server.close(() => {
              console.log('[SHUTDOWN] HTTP server closed. No longer accepting new connections.');
              resolveClose();
            });
          });

        // Fallback safety timeout to prevent indefinite hangs
        const forceExitTimeout = setTimeout(() => {
          console.error('[SHUTDOWN] Force exiting: persistence queue drain timed out after 10s.');
          stopAllLockHeartbeats();
          if (shouldExit) {
            process.exit(1);
          }
        }, 10000);
        forceExitTimeout.unref();

        try {
          console.log('[SHUTDOWN] Closing enqueue, draining, and shutting down persistence runtime/queue...');
          clearAuthMetadataFlushTimer();
          if (hasPendingAuthMetadataPersist()) {
            await flushPendingAuthMetadata();
          }
          if (activeProductionRuntime !== null) {
            await activeProductionRuntime.shutdown();
          }
          if (activeIsolatedRuntime !== null) {
            await activeIsolatedRuntime.shutdown();
          }
          if (!persistenceQueue.isIdle()) {
            await persistenceQueue.drainAndClose();
          } else if (activeProductionRuntime === null && activeIsolatedRuntime === null) {
            await persistenceQueue.drainAndClose();
          }
          stopAllLockHeartbeats();
          console.log('[SHUTDOWN] Persistence drained and lock heartbeats stopped successfully.');
          clearTimeout(forceExitTimeout);
          await closeHttpServer();
          if (shouldExit) {
            process.exit(0);
          }
        } catch (err) {
          stopAllLockHeartbeats();
          console.error('[SHUTDOWN] Error during persistence drain:', err);
          clearTimeout(forceExitTimeout);
          await closeHttpServer();
          if (shouldExit) {
            process.exit(1);
          }
          throw err;
        }
      })();

      return shutdownPromise;
    };

    activeServerShutdownHandler = gracefulShutdown;
    (server as any).gracefulShutdown = gracefulShutdown;
    (server as any).isShuttingDown = () => isShuttingDown || globalIsShuttingDown;

    server.on('close', () => {
      clearAuthMetadataFlushTimer();
      authMetadataRetryAttempt = 0;
      if (activeServerShutdownHandler === gracefulShutdown) {
        activeServerShutdownHandler = null;
      }
      globalIsShuttingDown = false;
    });

    process.on('unhandledRejection', (reason) => {
      console.warn('[REJECTION SHIELD] Non-fatal unhandled promise rejection caught:', reason);
    });
    process.on('uncaughtException', (err) => {
      console.warn('[EXCEPTION SHIELD] Non-fatal uncaught exception caught:', err);
    });

    process.on('SIGTERM', () => {
      gracefulShutdown('SIGTERM');
    });
    process.on('SIGINT', () => {
      gracefulShutdown('SIGINT');
    });
  });
}

if (!isTestEnv) {
  startServer().catch((err) => {
    console.error('Fatal error starting BD Esports server:', err);
    process.exit(1);
  });
}
