import { Match, MatchDurationSettings, MatchLifecycleStatus } from '../types';

export type MatchDurationSettingsContainer = {
  matchDurations?: Partial<MatchDurationSettings> | null;
};

export const DEFAULT_MATCH_DURATION_SETTINGS: MatchDurationSettings = {
  brDefaultMinutes: 20,
  csDefaultMinutes: 12,
  loneWolfDefaultMinutes: 8,
  brMapOverrides: {},
  csFormatOverrides: {},
  loneWolfFormatOverrides: {},
  evidenceDeadlineMinutes: 30,
};

/**
 * Parses match scheduleTime string into a JavaScript Date object.
 * Robust against any string variation (e.g. "2026-09-10at 09:00 PM", "2026-09-10 21:00", "Today at 09:00 PM", Bengali digits)
 */
export function parseScheduleTime(timeStr?: string): Date | null {
  if (!timeStr || typeof timeStr !== 'string') return null;

  // 1. Convert Bengali numerals to English numerals
  const bengaliToEnglishMap: { [key: string]: string } = {
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9'
  };
  const str = timeStr.replace(/[০-৯]/g, (m) => bengaliToEnglishMap[m] || m).trim();

  // 2. Direct JavaScript Date parse check
  const directDate = new Date(str);
  if (!isNaN(directDate.getTime())) {
    return directDate;
  }

  // 3. Normalize keywords like "at", "@", extra spaces
  // e.g. "2026-09-10at 09:00 PM" -> "2026-09-10 09:00 PM"
  const cleanStr = str
    .replace(/at[:\s]*/gi, ' ')
    .replace(/@/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanDirect = new Date(cleanStr);
  if (!isNaN(cleanDirect.getTime())) {
    return cleanDirect;
  }

  // 4. Handle ISO format: YYYY-MM-DD HH:MM AM/PM or YYYY-MM-DD HH:MM
  const isoMatch = cleanStr.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (isoMatch) {
    const [, y, m, d, hStr, minStr, secStr, ampm] = isoMatch;
    let hours = parseInt(hStr, 10);
    const mins = parseInt(minStr, 10);
    const secs = secStr ? parseInt(secStr, 10) : 0;
    if (ampm) {
      const isPm = ampm.toUpperCase() === 'PM';
      if (isPm && hours < 12) hours += 12;
      if (!isPm && hours === 12) hours = 0;
    }
    const dt = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10), hours, mins, secs);
    if (!isNaN(dt.getTime())) return dt;
  }

  // 5. Handle DD-MM-YYYY or DD/MM/YYYY hh:mm AM/PM
  const dmyMatch = cleanStr.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (dmyMatch) {
    const [, d, m, y, hStr, minStr, secStr, ampm] = dmyMatch;
    let hours = parseInt(hStr, 10);
    const mins = parseInt(minStr, 10);
    const secs = secStr ? parseInt(secStr, 10) : 0;
    if (ampm) {
      const isPm = ampm.toUpperCase() === 'PM';
      if (isPm && hours < 12) hours += 12;
      if (!isPm && hours === 12) hours = 0;
    }
    const dt = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10), hours, mins, secs);
    if (!isNaN(dt.getTime())) return dt;
  }

  // 6. Handle "Today hh:mm AM/PM" or "Tomorrow hh:mm AM/PM"
  const relativeMatch = cleanStr.match(/^(Today|Tomorrow)\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (relativeMatch) {
    const [, relWord, hStr, minStr, secStr, ampm] = relativeMatch;
    let hours = parseInt(hStr, 10);
    const mins = parseInt(minStr, 10);
    const secs = secStr ? parseInt(secStr, 10) : 0;
    if (ampm) {
      const isPm = ampm.toUpperCase() === 'PM';
      if (isPm && hours < 12) hours += 12;
      if (!isPm && hours === 12) hours = 0;
    }
    const dt = new Date();
    if (relWord.toLowerCase() === 'tomorrow') {
      dt.setDate(dt.getDate() + 1);
    }
    dt.setHours(hours, mins, secs, 0);
    if (!isNaN(dt.getTime())) return dt;
  }

  // 7. Extract numeric tokens (YYYY, MM, DD, HH, MM)
  const numbers = cleanStr.match(/\d+/g);
  if (numbers && numbers.length >= 3) {
    if (numbers[0].length === 4) {
      const y = parseInt(numbers[0], 10);
      const m = parseInt(numbers[1], 10) - 1;
      const d = parseInt(numbers[2], 10);
      let h = numbers[3] ? parseInt(numbers[3], 10) : 0;
      const min = numbers[4] ? parseInt(numbers[4], 10) : 0;
      if (/PM/i.test(cleanStr) && h < 12) h += 12;
      if (/AM/i.test(cleanStr) && h === 12) h = 0;
      const dt = new Date(y, m, d, h, min, 0);
      if (!isNaN(dt.getTime())) return dt;
    }
  }

  return null;
}

export interface MatchBannerStatus {
  label: string;
  isStarted: boolean;
  isCompleted: boolean;
  bgClass: string;
}

export function detectMatchModeAndFormat(match: Match): {
  mode: 'BR' | 'CS' | 'LONE_WOLF';
  format: '1v1' | '2v2' | '4v4' | 'Solo' | 'Duo' | 'Squad';
} {
  const snapshotMode = match.rulesSnapshot?.mode;
  const cat = String(match.category || '').toLowerCase();
  const title = String(match.title || '').toLowerCase();
  const entry = String(match.entryType || 'Solo');

  let mode: 'BR' | 'CS' | 'LONE_WOLF' = 'BR';
  if (snapshotMode === 'LONE_WOLF' || cat.includes('lone_wolf') || cat.includes('lw_') || title.includes('lone wolf')) {
    mode = 'LONE_WOLF';
  } else if (snapshotMode === 'CS' || cat.includes('clash_squad') || cat === 'cs_2v2' || title.includes('clash squad') || title.includes('cs ')) {
    mode = 'CS';
  } else {
    mode = 'BR';
  }

  let format: '1v1' | '2v2' | '4v4' | 'Solo' | 'Duo' | 'Squad' = entry as any;
  if (mode === 'LONE_WOLF' || mode === 'CS') {
    if (match.rulesSnapshot?.format === '1v1' || match.rulesSnapshot?.format === '2v2' || match.rulesSnapshot?.format === '4v4') {
      format = match.rulesSnapshot.format;
    } else if (cat === 'cs_2v2' || entry === 'Duo' || match.totalSlots === 4 || title.includes('2v2') || title.includes('2vs2')) {
      format = '2v2';
    } else if (entry === 'Squad' || match.totalSlots === 8 || title.includes('4v4') || title.includes('4vs4')) {
      format = '4v4';
    } else if (entry === 'Solo' || match.totalSlots === 2 || title.includes('1v1') || title.includes('1vs1')) {
      format = '1v1';
    }
  }

  return { mode, format };
}

export interface ResolvedMatchDuration {
  mode: 'BR' | 'CS' | 'LONE_WOLF';
  format: string;
  durationMinutes: number;
  evidenceDeadlineMinutes: number;
  sourceLabel: string;
  isSnapshotLocked: boolean;
}

export function resolveMatchDurationConfig(
  match: Match,
  settings?: MatchDurationSettingsContainer | null
): ResolvedMatchDuration {
  const { mode, format } = detectMatchModeAndFormat(match);
  const cfg: MatchDurationSettings = {
    ...DEFAULT_MATCH_DURATION_SETTINGS,
    ...(settings?.matchDurations || {}),
  };

  const clampMin = (v: any, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 1 && n <= 240 ? Math.round(n) : fallback;
  };

  const defaultEvidenceDeadline = clampMin(cfg.evidenceDeadlineMinutes, 30);

  // Respect immutable snapshot once match has started and locked its duration
  if (
    typeof match.lockedDurationMinutes === 'number' &&
    Number.isFinite(match.lockedDurationMinutes) &&
    match.lockedDurationMinutes > 0 &&
    match.actualStartedAt
  ) {
    return {
      mode,
      format,
      durationMinutes: match.lockedDurationMinutes,
      evidenceDeadlineMinutes: clampMin(match.evidenceDeadlineMinutes, defaultEvidenceDeadline),
      sourceLabel: match.durationSourceLabel || `${mode} (${format}) Locked`,
      isSnapshotLocked: true,
    };
  }

  // Per-match override if explicitly configured before start
  if (typeof match.durationOverrideMinutes === 'number' && match.durationOverrideMinutes >= 1) {
    return {
      mode,
      format,
      durationMinutes: clampMin(match.durationOverrideMinutes, 15),
      evidenceDeadlineMinutes: clampMin(match.evidenceDeadlineMinutes, defaultEvidenceDeadline),
      sourceLabel: `${mode} Match Override`,
      isSnapshotLocked: false,
    };
  }

  if (mode === 'BR') {
    const mapName = String(match.map || 'Bermuda');
    const mapOverride = cfg.brMapOverrides?.[mapName];
    if (mapOverride !== undefined && Number(mapOverride) >= 1) {
      return {
        mode,
        format,
        durationMinutes: clampMin(mapOverride, cfg.brDefaultMinutes),
        evidenceDeadlineMinutes: defaultEvidenceDeadline,
        sourceLabel: `BR • ${mapName} Override`,
        isSnapshotLocked: false,
      };
    }
    return {
      mode,
      format,
      durationMinutes: clampMin(cfg.brDefaultMinutes, 20),
      evidenceDeadlineMinutes: defaultEvidenceDeadline,
      sourceLabel: 'BR Default',
      isSnapshotLocked: false,
    };
  }

  if (mode === 'CS') {
    const fmtOverride = cfg.csFormatOverrides?.[format];
    if (fmtOverride !== undefined && Number(fmtOverride) >= 1) {
      return {
        mode,
        format,
        durationMinutes: clampMin(fmtOverride, cfg.csDefaultMinutes),
        evidenceDeadlineMinutes: defaultEvidenceDeadline,
        sourceLabel: `Clash Squad • ${format} Override`,
        isSnapshotLocked: false,
      };
    }
    return {
      mode,
      format,
      durationMinutes: clampMin(cfg.csDefaultMinutes, 12),
      evidenceDeadlineMinutes: defaultEvidenceDeadline,
      sourceLabel: 'Clash Squad Default',
      isSnapshotLocked: false,
    };
  }

  const lwOverride = cfg.loneWolfFormatOverrides?.[format];
  if (lwOverride !== undefined && Number(lwOverride) >= 1) {
    return {
      mode,
      format,
      durationMinutes: clampMin(lwOverride, cfg.loneWolfDefaultMinutes),
      evidenceDeadlineMinutes: defaultEvidenceDeadline,
      sourceLabel: `Lone Wolf • ${format} Override`,
      isSnapshotLocked: false,
    };
  }
  return {
    mode,
    format,
    durationMinutes: clampMin(cfg.loneWolfDefaultMinutes, 8),
    evidenceDeadlineMinutes: defaultEvidenceDeadline,
    sourceLabel: 'Lone Wolf Default',
    isSnapshotLocked: false,
  };
}

export function formatCountdownMs(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalSeconds = Math.ceil(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mStr = String(minutes).padStart(2, '0');
  const sStr = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mStr}:${sStr}`;
  }
  return `${mStr}:${sStr}`;
}

export interface MatchLifecycleInfo {
  phase: MatchLifecycleStatus;
  isUpcoming: boolean;
  isStarted: boolean;
  isResultSubmissionOpen: boolean;
  isCompleted: boolean;
  isCancelled: boolean;
  estimatedEndAt: number | null;
  evidenceDeadlineAt: number | null;
  remainingGameplayMs: number;
  remainingDeadlineMs: number;
  isDeadlineExpired: boolean;
  resolvedDuration: ResolvedMatchDuration;
}

export function getMatchLifecycleInfo(
  match: Match,
  settings?: MatchDurationSettingsContainer | null,
  now: number = Date.now()
): MatchLifecycleInfo {
  const resolvedDuration = resolveMatchDurationConfig(match, settings);

  if (match.status === 'cancelled' || match.matchLifecycleStatus === 'CANCELLED') {
    return {
      phase: 'CANCELLED',
      isUpcoming: false,
      isStarted: false,
      isResultSubmissionOpen: false,
      isCompleted: false,
      isCancelled: true,
      estimatedEndAt: null,
      evidenceDeadlineAt: null,
      remainingGameplayMs: 0,
      remainingDeadlineMs: 0,
      isDeadlineExpired: true,
      resolvedDuration,
    };
  }

  if (
    match.status === 'completed' ||
    (match as any).isCompleted ||
    match.resultStatus === 'FINALIZED' ||
    match.matchLifecycleStatus === 'FINALIZED'
  ) {
    return {
      phase: 'FINALIZED',
      isUpcoming: false,
      isStarted: false,
      isResultSubmissionOpen: false,
      isCompleted: true,
      isCancelled: false,
      estimatedEndAt: match.estimatedEndAt || null,
      evidenceDeadlineAt: match.evidenceDeadlineAt || null,
      remainingGameplayMs: 0,
      remainingDeadlineMs: 0,
      isDeadlineExpired: false,
      resolvedDuration,
    };
  }

  const parsedDate = parseScheduleTime(match.scheduleTime);
  const scheduleMs = parsedDate ? parsedDate.getTime() : null;
  const isTimeReached = scheduleMs !== null && now >= scheduleMs;
  const isFutureScheduled = scheduleMs !== null && now < scheduleMs;
  const isExplicitStarted =
    (match as any).status === 'started' ||
    Boolean((match as any).isStarted) ||
    match.matchLifecycleStatus === 'STARTED' ||
    match.matchLifecycleStatus === 'RESULT_SUBMISSION' ||
    Boolean(match.actualStartedAt) ||
    (match.status === 'ongoing' && !isFutureScheduled);

  const startedAt =
    match.actualStartedAt ||
    (isExplicitStarted && scheduleMs !== null && now >= scheduleMs ? scheduleMs : null);
  const estimatedEndAt =
    typeof match.estimatedEndAt === 'number' && match.estimatedEndAt > 0
      ? match.estimatedEndAt
      : startedAt
      ? startedAt + resolvedDuration.durationMinutes * 60_000
      : null;

  const isDurationElapsed = estimatedEndAt !== null && now >= estimatedEndAt;
  const isResultSubmissionOpen =
    match.matchLifecycleStatus === 'RESULT_SUBMISSION' ||
    Boolean(match.resultSubmissionOpenedAt) ||
    ((isExplicitStarted || isTimeReached) && isDurationElapsed);

  const evidenceDeadlineAt =
    typeof match.evidenceDeadlineAt === 'number' && match.evidenceDeadlineAt > 0
      ? match.evidenceDeadlineAt
      : isResultSubmissionOpen && (match.resultSubmissionOpenedAt || estimatedEndAt)
      ? (match.resultSubmissionOpenedAt || estimatedEndAt!) + resolvedDuration.evidenceDeadlineMinutes * 60_000
      : null;

  const remainingGameplayMs = estimatedEndAt ? Math.max(0, estimatedEndAt - now) : 0;
  const remainingDeadlineMs = evidenceDeadlineAt ? Math.max(0, evidenceDeadlineAt - now) : 0;
  const isDeadlineExpired = Boolean(evidenceDeadlineAt && now > evidenceDeadlineAt);

  if (isResultSubmissionOpen) {
    return {
      phase: 'RESULT_SUBMISSION',
      isUpcoming: false,
      isStarted: true,
      isResultSubmissionOpen: true,
      isCompleted: false,
      isCancelled: false,
      estimatedEndAt,
      evidenceDeadlineAt,
      remainingGameplayMs: 0,
      remainingDeadlineMs,
      isDeadlineExpired,
      resolvedDuration,
    };
  }

  if (isExplicitStarted || isTimeReached) {
    return {
      phase: 'STARTED',
      isUpcoming: false,
      isStarted: true,
      isResultSubmissionOpen: false,
      isCompleted: false,
      isCancelled: false,
      estimatedEndAt,
      evidenceDeadlineAt: null,
      remainingGameplayMs,
      remainingDeadlineMs: 0,
      isDeadlineExpired: false,
      resolvedDuration,
    };
  }

  return {
    phase: 'UPCOMING',
    isUpcoming: true,
    isStarted: false,
    isResultSubmissionOpen: false,
    isCompleted: false,
    isCancelled: false,
    estimatedEndAt: null,
    evidenceDeadlineAt: null,
    remainingGameplayMs: 0,
    remainingDeadlineMs: 0,
    isDeadlineExpired: false,
    resolvedDuration,
  };
}

/**
 * Determines whether a match has started, is upcoming, in result submission, or completed based on time & status.
 */
export function getMatchBannerStatus(
  match: Match,
  now: number = Date.now(),
  settings?: MatchDurationSettingsContainer | null
): MatchBannerStatus {
  if (!match) {
    return { label: 'STARTS IN - Soon', isStarted: false, isCompleted: false, bgClass: 'bg-[#2e7d32] text-white font-black' };
  }

  const lifecycle = getMatchLifecycleInfo(match, settings, now);

  if (lifecycle.isCancelled) {
    return {
      label: '❌ MATCH CANCELLED (ম্যাচ বাতিল)',
      isStarted: false,
      isCompleted: true,
      bgClass: 'bg-rose-800 text-rose-100 font-bold',
    };
  }

  // Check explicit completion
  if (lifecycle.isCompleted) {
    return {
      label: '🏁 MATCH COMPLETED (ম্যাচ সমাপ্ত)',
      isStarted: false,
      isCompleted: true,
      bgClass: 'bg-slate-700 text-slate-200 font-bold',
    };
  }

  // Result Submission Open phase
  if (lifecycle.isResultSubmissionOpen) {
    return {
      label: lifecycle.isDeadlineExpired
        ? '⏳ RESULT SUBMISSION CLOSED (এডমিন রিভিউ চলমান)'
        : `📤 RESULT SUBMISSION OPEN${lifecycle.remainingDeadlineMs > 0 ? ` • ${formatCountdownMs(lifecycle.remainingDeadlineMs)}` : ''}`,
      isStarted: true,
      isCompleted: false,
      bgClass: 'bg-gradient-to-r from-amber-600 via-orange-600 to-amber-600 text-white font-black shadow-md',
    };
  }

  // Match Started phase (preserve existing MATCH STARTED badge + show estimated remaining duration when active)
  if (lifecycle.isStarted) {
    const timerSuffix =
      lifecycle.estimatedEndAt && lifecycle.remainingGameplayMs > 0
        ? ` • আনুমানিক শেষ ${formatCountdownMs(lifecycle.remainingGameplayMs)}`
        : ' (ম্যাচ শুরু হয়ে গেছে)';
    return {
      label: `🚨 MATCH STARTED${timerSuffix}`,
      isStarted: true,
      isCompleted: false,
      bgClass: 'bg-gradient-to-r from-red-600 via-rose-600 to-red-600 text-white font-black animate-pulse shadow-md',
    };
  }

  // Room created but not started yet
  if (match.roomId) {
    return {
      label: '🔑 Room Created - Join Now',
      isStarted: false,
      isCompleted: false,
      bgClass: 'bg-[#2e7d32] text-white font-black',
    };
  }

  // Parse schedule date for upcoming countdown
  const parsedDate = parseScheduleTime(match.scheduleTime);
  const matchStartTime = parsedDate ? parsedDate.getTime() : null;

  if (matchStartTime !== null && now < matchStartTime) {
    const diffMs = matchStartTime - now;
    const totalSeconds = Math.floor(diffMs / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const dStr = String(days).padStart(2, '0');
    const hStr = String(hours).padStart(2, '0');
    const mStr = String(minutes).padStart(2, '0');
    const sStr = String(seconds).padStart(2, '0');

    let timeText = `${mStr}M ${sStr}S`;
    if (days > 0) {
      timeText = `${dStr}D ${hStr}H ${mStr}M ${sStr}S`;
    } else if (hours > 0) {
      timeText = `${hStr}H ${mStr}M ${sStr}S`;
    }

    return {
      label: `⏳ STARTS IN - ${timeText}`,
      isStarted: false,
      isCompleted: false,
      bgClass: 'bg-gradient-to-r from-emerald-700 via-teal-700 to-emerald-800 text-white font-black shadow-sm tracking-wide',
    };
  }

  // Default fallback if time is unparseable or far in future
  return {
    label: `STARTS IN - ${match.scheduleTime || 'Soon'}`,
    isStarted: false,
    isCompleted: false,
    bgClass: 'bg-[#2e7d32] text-white font-black',
  };
}
