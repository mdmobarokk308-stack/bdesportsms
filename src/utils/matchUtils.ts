import { Match } from '../types';
import { MATCH_CATEGORIES } from '../data/mockData';

export {
  DEFAULT_MATCH_DURATION_SETTINGS,
  parseScheduleTime,
  detectMatchModeAndFormat,
  resolveMatchDurationConfig,
  formatCountdownMs,
  getMatchLifecycleInfo,
  getMatchBannerStatus,
} from './matchLifecycle';
export type {
  MatchBannerStatus,
  ResolvedMatchDuration,
  MatchLifecycleInfo,
} from './matchLifecycle';

/**
 * Returns a globally ordered array of matches sorted by Category sequence (matching MATCH_CATEGORIES order)
 * and then by schedule time / creation time within each category.
 */
export function getGloballyOrderedMatches(matches: Match[]): Match[] {
  if (!matches || !Array.isArray(matches) || matches.length === 0) return [];

  const categoryOrderMap = new Map<string, number>();
  MATCH_CATEGORIES.forEach((cat, index) => {
    categoryOrderMap.set(cat.id, index);
  });

  const getCategoryOrder = (catKey: string): number => {
    if (categoryOrderMap.has(catKey)) return categoryOrderMap.get(catKey)!;
    if (catKey === 'br_duo') return categoryOrderMap.get('br_match') ?? 0;
    return 999;
  };

  // Clone matches array to avoid mutating original
  return [...matches].sort((a, b) => {
    const catA = getCategoryOrder(a.category);
    const catB = getCategoryOrder(b.category);

    if (catA !== catB) {
      return catA - catB;
    }

    // Secondary sort: createdAt or scheduleTime or id
    const timeA = a.createdAt || (a.scheduleTime ? new Date(a.scheduleTime).getTime() : 0) || 0;
    const timeB = b.createdAt || (b.scheduleTime ? new Date(b.scheduleTime).getTime() : 0) || 0;

    if (timeA !== timeB && !isNaN(timeA) && !isNaN(timeB)) {
      return timeA - timeB;
    }

    return (a.id || '').localeCompare(b.id || '');
  });
}

/**
 * Calculates a clean sequential match tag like "#1", "#2", "#3"...
 * based on the global match ordering across all categories.
 */
export function getMatchNumberTag(match: Match, allMatches: Match[]): string {
  if (!match) return '#1';

  // If match has an explicit custom matchNo, use it
  if ((match as any).matchNo) {
    return `#${(match as any).matchNo}`;
  }

  if (!allMatches || allMatches.length === 0) {
    return '#1';
  }

  const ordered = getGloballyOrderedMatches(allMatches);
  const index = ordered.findIndex((m) => m.id === match.id);

  if (index >= 0) {
    return `#${index + 1}`;
  }

  // Fallback
  return '#1';
}
