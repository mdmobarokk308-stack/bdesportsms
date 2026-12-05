export interface User {
  id: string;
  username: string;
  email: string;
  phone: string;
  balance: number;
  diamondBalance?: number;
  matchesJoined: number;
  totalWon: number;
  freeFireUid: string;
  freeFireIgn: string;
  avatar: string;
  notificationsEnabled?: boolean;
  authProvider?: 'password' | 'google';
  googleId?: string;
  passwordHash?: string;
  salt?: string;
  isGuest?: boolean;
  referredBy?: string;
  referrerId?: string;
  referralRewardPaid?: boolean;
  referralFirstDepositProcessed?: boolean;
}

export type MatchCategoryKey =
  | 'br_match'
  | 'br_solo'
  | 'br_pro_league'
  | 'br_survival'
  | 'lone_wolf'
  | 'lw_head_host'
  | 'clash_squad'
  | 'cs_2v2'
  | 'lone_wolf_1v1'
  | 'lost_to_win'
  | 'extreme_tour'
  | 'free_match';

export interface MatchCategory {
  id: MatchCategoryKey;
  title: string;
  subtitle: string;
  image: string;
  matchCount: number;
  tag?: string;
}

export interface PlayerSlot {
  slot: number;
  userId?: string;
  username: string;
  ign: string;
  uid: string;
  avatar?: string;
}

export interface MatchResultItem {
  rank: number;
  ign: string;
  kills: number;
  prize: number;
  uid: string;
  slot: number;
  userId?: string;
  username?: string;
  disqualified?: boolean;
  disqualifyReason?: string;
}

export interface MatchDisqualifiedPlayer {
  key: string;
  userId?: string;
  username?: string;
  ign?: string;
  uid?: string;
  reason: string;
  disqualifiedBy?: string;
  disqualifiedAt: number;
}

export interface MatchCancelledRefundRecord {
  userId: string;
  username?: string;
  ign?: string;
  uid?: string;
  amount: number;
  trxId: string;
  refundedAt: number;
  refundedBy?: string;
}

export interface PositionPrize {
  position: number;
  label: string;
  prize: number;
}

export type MatchLifecycleStatus =
  | 'UPCOMING'
  | 'STARTED'
  | 'RESULT_SUBMISSION'
  | 'AI_ANALYSIS_PENDING'
  | 'PROVISIONAL_RESULT'
  | 'NEEDS_ADMIN_REVIEW'
  | 'ADMIN_APPROVED'
  | 'FINALIZED'
  | 'CANCELLED';

export interface Match {
  id: string;
  title: string;
  category: MatchCategoryKey;
  categoryLabel: string;
  entryType: 'Solo' | 'Duo' | 'Squad';
  scheduleTime: string;
  winPrize: number;
  entryFee: number;
  perKill: number;
  map: 'Bermuda' | 'Purgatory' | 'Kalahari' | 'Alpine' | 'Nexterra';
  version: 'MOBILE' | 'PC & MOBILE';
  totalSlots: number;
  joinedPlayers: PlayerSlot[];
  status: 'upcoming' | 'ongoing' | 'completed' | 'cancelled';
  matchLifecycleStatus?: MatchLifecycleStatus;
  actualStartedAt?: number;
  lockedDurationMinutes?: number;
  estimatedEndAt?: number;
  durationSourceLabel?: string;
  durationOverrideMinutes?: number;
  resultSubmissionOpenedAt?: number;
  evidenceDeadlineMinutes?: number;
  evidenceDeadlineAt?: number;
  resultSubmissionNotifiedAt?: number;
  roomId?: string;
  roomPass?: string;
  youtubeLiveUrl?: string;
  results?: MatchResultItem[];
  customPositions?: PositionPrize[];
  prizeNote?: string;
  totalPrizePool?: number;
  createdAt?: number;
  publishMode?: 'manual' | 'auto';
  publishAt?: number;
  customRules?: string;
  rulesSnapshot?: TournamentRulesSnapshot;
  prizeDistributed?: boolean;
  prizeDistributedAt?: number;
  resultStatus?: EvidenceStatus;
  prizeDistributionPlan?: TournamentPrizeDistributionPlan;
  cancelledAt?: number;
  cancelledBy?: string;
  cancelReason?: string;
  cancelledRefunds?: MatchCancelledRefundRecord[];
  disqualifiedPlayers?: MatchDisqualifiedPlayer[];
}

export type TopupFulfillmentType = 'DIRECT_UID_TOPUP' | 'INGAME_ACCOUNT' | 'VOUCHER_CODE';

export interface Transaction {
  id: string;
  type: 'deposit' | 'withdraw' | 'match_entry' | 'match_prize' | 'topup_purchase';
  method?: 'bKash' | 'Nagad' | 'Rocket' | 'Upay';
  amount: number;
  senderNumber?: string;
  trxId?: string;
  userId?: string;
  userPhone?: string;
  userName?: string;
  targetUid?: string;
  categoryId?: string;
  fulfillmentType?: TopupFulfillmentType;
  quantityMultiplier?: number;
  packageId?: string;
  packageName?: string;
  orderId?: string;
  accountDetails?: string;
  paymentMethod?: string;
  walletModule?: 'tournament' | 'diamond';
  status: 'pending' | 'approved' | 'rejected';
  date: string;
  createdAt?: number;
  updatedAt?: number;
  description: string;
  deliveredCode?: string;
  voucherCostInfo?: string;
  isAutoDelivered?: boolean;
  isFraudRevoked?: boolean;
  referredUserId?: string;
  canonicalTrxId?: string;
  autoVerifiedBySmsId?: string;
  smsVerificationStatus?: 'matched' | 'awaiting_sms' | 'mismatch';
  smsMismatchReason?: string;
}

export interface MfsSmsRecord {
  id: string;
  method: 'bKash' | 'Nagad' | 'Rocket' | 'Upay';
  amount: number;
  trxId: string;
  canonicalTrxId: string;
  senderNumber?: string;
  rawMessage: string;
  receivedAt: number;
  sourceDevice?: string;
  status: 'unmatched' | 'matched' | 'ignored';
  matchedTransactionId?: string;
  matchedUserId?: string;
  matchedAt?: number;
}

export interface TopupPackage {
  id: string;
  name: string;
  amount: string;
  price: number;
  originalPrice?: number;
  category: 'diamond' | 'special' | 'membership';
  categoryId?: string;
  productId?: string;
  fulfillmentType?: TopupFulfillmentType;
  quantityMultiplier?: number;
  isConfigured?: boolean;
  isActive?: boolean;
  voucherDenomination?: string;
  type?: string;
  icon: string;
  badge?: string;
  isOutOfStock?: boolean;
  isArchived?: boolean;
}

export interface TopPlayer {
  rank: number;
  username: string;
  ign: string;
  totalEarnings: number;
  matchesWon: number;
  kills: number;
  avatar: string;
}

export interface AppNotice {
  enabled: boolean;
  title: string;
  content: string[];
}

export interface AutoPushNotificationConfig {
  enabled: boolean;
  title: string;
  message: string;
  intervalMinutes: number; // e.g. 60 (1 hour), 30, 120, etc.
  category?: 'match' | 'deposit' | 'system' | 'room' | 'offer';
  linkTab?: TabType;
  lastUpdated?: string;
}

export type AdminRole = 'owner' | 'moderator';

export interface MatchDurationSettings {
  brDefaultMinutes: number;
  csDefaultMinutes: number;
  loneWolfDefaultMinutes: number;
  brMapOverrides?: Record<string, number>;
  csFormatOverrides?: Record<string, number>;
  loneWolfFormatOverrides?: Record<string, number>;
  evidenceDeadlineMinutes: number;
}

export interface AppSettings {
  bkashNumber: string;
  nagadNumber: string;
  rocketNumber: string;
  upayNumber?: string;
  telegramLink: string;
  messengerLink?: string;
  apkDownloadUrl: string;
  adminApkDownloadUrl?: string;
  noticeText: string;
  adminPin: string;
  moderatorPin?: string;
  matchPublishMode?: 'manual' | 'auto';
  depositMode?: 'instant' | 'admin_review';
  autoPushConfig?: AutoPushNotificationConfig;
  matchDurations?: MatchDurationSettings;
  tournamentImages?: Record<string, string>;
  topupImages?: Record<string, string>;
  customRulesByCategory?: Record<string, string>;
  customRulesByMatch?: Record<string, string>;
  emailAddress?: string;
  socialSettings?: any;
  // Distinct Tournament Support Links
  tournamentTelegramLink?: string;
  tournamentMessengerLink?: string;
  tournamentWhatsappLink?: string;
  tournamentWhatsappNumber?: string;
  // Distinct Diamond Topup Support Links
  topupWhatsappLink?: string;
  topupMessengerLink?: string;
  topupTelegramLink?: string;
  // Distinct Tournament Payment Numbers
  tournamentBkashNumber?: string;
  tournamentNagadNumber?: string;
  tournamentRocketNumber?: string;
  tournamentUpayNumber?: string;
  // Distinct Diamond Topup Payment Numbers
  topupBkashNumber?: string;
  topupNagadNumber?: string;
  topupRocketNumber?: string;
  topupUpayNumber?: string;
  generalSettings?: {
    siteName?: string;
    siteTitle?: string;
    homePageTitle?: string;
    paginatePerPage?: string;
    currencyCode?: string;
    currencySymbol?: string;
    logoUrl?: string;
    enablePWA?: boolean;
  };
  seoSettings?: {
    description?: string;
    keywords?: string[];
    facebookOgImage?: string;
    twitterOgImage?: string;
  };
  mailSettings?: {
    smtpFromAddress?: string;
    smtpPort?: string;
    smtpHostname?: string;
    smtpUsername?: string;
    smtpPassword?: string;
    hasSmtpPassword?: boolean;
  };
}

export interface BannerSlide {
  id: string;
  title: string;
  subtitle: string;
  tag?: string;
  type: 'image' | 'video' | 'custom';
  mediaUrl?: string; // Image URL or Video URL
  videoEmbedUrl?: string; // YouTube embed URL
  bgGradient?: string;
  actionType: 'external_link' | 'telegram' | 'shop' | 'category' | 'wallet' | 'none';
  actionUrl?: string;
  actionCategory?: MatchCategoryKey;
  actionText?: string;
  active: boolean;
  order: number;
}

export interface VoucherVaultItem {
  id: string;
  code: string; // e.g. UPBD-XXXX-XXXX / Serial
  pin?: string; // e.g. 2361-6777-1977-3176 / Password / Secret
  serial?: string;
  packageCategory: string; // e.g. '25 Diamond', '115 Diamonds', '240 Diamonds', 'Weekly Pass', 'Monthly Pass', 'General Voucher'
  addedDate: string;
  addedAt?: string;
  isUsed: boolean;
  usedForUid?: string;
  usedForOrderId?: string;
  usedDate?: string;
  note?: string;
}

export interface CmsMenuItem {
  id: string;
  name: string;
  link: string;
  type: 'User' | 'Both' | 'Guest';
  deviceType: 'both' | 'mobile' | 'desktop';
  status: boolean;
}

export interface CmsPageItem {
  id: string;
  title: string;
  slug: string;
  content: string;
  status: boolean;
}

export interface CmsSliderItem {
  id: string;
  url: string;
  image: string;
  status?: boolean;
}

export interface CmsPopupItem {
  id: string;
  url: string;
  buttonName: string;
  type: string;
  status: boolean;
  content?: string;
  image?: string;
}

export interface CmsContent {
  menus: CmsMenuItem[];
  pages: CmsPageItem[];
  sliders: CmsSliderItem[];
  popups: CmsPopupItem[];
  updatedAt?: number | string;
}

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  category?: 'match' | 'deposit' | 'system' | 'room' | 'offer' | 'shop';
  linkTab?: TabType | 'wallet' | 'diamond_wallet';
  userId?: string;
  matchId?: string;
}

export interface ScheduledNotification {
  id: string;
  title: string;
  message: string;
  category: 'match' | 'deposit' | 'system' | 'room' | 'offer';
  linkTab: TabType;
  scheduledTime: number; // timestamp in ms
  scheduledTimeString: string;
  status: 'pending' | 'sent' | 'cancelled';
  createdAt: number;
}

export type TabType = 'shop' | 'play' | 'my_matches' | 'results' | 'profile';

export interface TopupCategory {
  id: string;
  title: string;
  bengaliTitle?: string;
  categoryTag?: string;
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

export type TournamentMode = 'BR' | 'CS' | 'LONE_WOLF' | 'OTHER';

export interface BRScoringConfig {
  placementPoints: Record<number, number>;
  perKillPoints: number;
  tieBreaker: 'kills' | 'placement' | 'damage';
}

export interface CSScoringConfig {
  roundsToWin: number;
  bestOf: number;
  roundDifferentialTieBreaker: boolean;
}

export interface LoneWolfScoringConfig {
  roundsToWin: number;
  tieBreaker: 'headshot_count' | 'round_differential';
}

export interface TournamentRulesSnapshot {
  version: number;
  mode: TournamentMode;
  format: 'Solo' | 'Duo' | 'Squad' | '4v4' | '1v1' | '2v2';
  brScoring?: BRScoringConfig;
  csScoring?: CSScoringConfig;
  loneWolfScoring?: LoneWolfScoringConfig;
  prizePositions: PositionPrize[];
  totalPrizeBudget: number;
  requireScreenshot: boolean;
  requireVideoForLowLevel: boolean;
  minLevelRequired: number;
  frozen: boolean;
  frozenAt?: number;
  isCustomSnapshot?: boolean;
}

export type EvidenceStatus =
  | 'UPLOADING'
  | 'SUBMITTED'
  | 'AI_ANALYSIS_PENDING'
  | 'AI_CHECKING'
  | 'AI_ANALYZED'
  | 'PROVISIONAL_RESULT'
  | 'NEEDS_ADMIN_REVIEW'
  | 'NEEDS_MORE_EVIDENCE'
  | 'MORE_EVIDENCE_REQUIRED'
  | 'ADMIN_APPROVED'
  | 'APPROVED'
  | 'FINALIZED'
  | 'REJECTED'
  | 'DISPUTED';

export interface PlayerClaim {
  claimedRank?: number;
  claimedKills?: number;
  claimedOutcome?: 'WIN' | 'LOSS' | 'BOOYAH' | 'DEFEAT' | 'ELIMINATED';
  claimedTeamSide?: 'A' | 'B';
  claimedWinner?: boolean;
  notes?: string;
  isClaimUnverified: boolean;
}

export interface EvidenceFile {
  fileId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  fileHash: string;
  uploadedAt: number;
  storagePath: string;
}

export interface AiExtractedField<T = any> {
  value: T;
  confidence: number;
  isDirectlyVisible: boolean;
}

export interface AiAnalysisResult {
  modelName: string;
  analyzedAt: number;
  rawText?: string;
  extractedIgn?: AiExtractedField<string>;
  extractedUid?: AiExtractedField<string>;
  extractedMatchId?: AiExtractedField<string>;
  extractedRank?: AiExtractedField<number>;
  extractedKills?: AiExtractedField<number>;
  extractedScore?: AiExtractedField<string>;
  matchOutcome?: AiExtractedField<'BOOYAH' | 'VICTORY' | 'DEFEAT' | 'ELIMINATED'>;
  winningTeamName?: AiExtractedField<string>;
  overallConfidence: number;
  ambiguities: string[];
  riskFlags: string[];
  suggestedScore: number;
  explanation: string;
  suggestedStatus: 'PROVISIONAL_RESULT' | 'NEEDS_ADMIN_REVIEW';
  sampledFramesCount?: number;
  analyzedFileCount?: number;
  frameTimestamps?: string[];
  scoreboardVisible?: boolean;
}

export type VerificationStatus =
  | 'UID_MATCH'
  | 'UID_MISMATCH'
  | 'NAME_MATCH'
  | 'NAME_MISMATCH'
  | 'NOT_VISIBLE'
  | 'INSUFFICIENT_EVIDENCE';

export interface IdentityVerificationResult {
  uidStatus: VerificationStatus;
  nameStatus: VerificationStatus;
  isOwnershipConfirmed: boolean;
  requiresAdminConfirmation: boolean;
  details: string;
}

export interface TournamentEvidenceSubmission {
  id: string;
  referenceId?: string;
  matchId: string;
  userId: string;
  username: string;
  userIgn: string;
  userUid: string;
  files: EvidenceFile[];
  submittedAt: number;
  updatedAt?: number;
  status: EvidenceStatus;
  playerClaim?: PlayerClaim;
  aiAnalysis?: AiAnalysisResult;
  verification?: IdentityVerificationResult;
  adminReview?: {
    reviewedBy: string;
    reviewedAt: number;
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
  };
  dispute?: {
    disputedAt: number;
    reason: string;
    resolution?: string;
    resolvedAt?: number;
  };
}

export interface ParticipantAwardItem {
  participantIndex: number;
  participantSlot?: number;
  ign: string;
  uid: string;
  appUserId: string;
  appUsername: string;
  rank: number;
  kills: number;
  sharePoisha: number;
  shareTaka: number;
  isWinningTeam: boolean;
  isDisqualified?: boolean;
  disqualifyReason?: string;
  notes?: string;
}

export interface AccountAggregatedPrize {
  appUserId: string;
  appUsername: string;
  participantCount: number;
  participantSlots: number[];
  totalPrizePoisha: number;
  totalPrizeTaka: number;
  breakdown: string;
}

export interface TournamentPrizeDistributionPlan {
  mode: TournamentMode;
  totalConfiguredPrizePoisha: number;
  totalAwardedPoisha: number;
  participantAwards: ParticipantAwardItem[];
  accountAwards: AccountAggregatedPrize[];
  discrepancyPoisha: number;
  explanation: string;
}

export interface PrizeAwardRecord {
  awardId: string;
  matchId: string;
  userId: string;
  username: string;
  rank: number;
  amount: number;
  distributedAt: number;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'PROCESSING' | 'PAID' | 'FAILED' | 'RECONCILIATION_REQUIRED';
  ledgerTrxId?: string;
  notes?: string;
}

export interface TournamentAuditLog {
  id: string;
  matchId: string;
  action: string;
  performedBy: string;
  timestamp: number;
  details: Record<string, any>;
  previousState?: any;
  newState?: any;
}



