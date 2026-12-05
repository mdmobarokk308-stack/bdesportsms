import React, { useState, useMemo } from 'react';
import { Trophy, Swords, Youtube, Eye, Medal, Flame, CheckCircle, ChevronDown, ChevronUp, Crown } from 'lucide-react';
import { Match, Transaction } from '../types';
import { getTournamentImage } from '../data/categoryImages';

interface ResultsScreenProps {
  matches: Match[];
  transactions?: Transaction[];
  onOpenLiveStream?: (url: string) => void;
}

interface TopWinnerEntry {
  key: string;
  displayName: string;
  userId?: string;
  totalEarnings: number;
  matchesWonCount: number;
}

type ResultCategoryFilter =
  | 'All'
  | 'Lone Wolf'
  | 'Clash Squad'
  | 'Battle Royale'
  | 'CS 2v2'
  | 'Free Match';

const RESULT_FILTER_TABS: { id: ResultCategoryFilter; label: string }[] = [
  { id: 'All', label: 'All Matches' },
  { id: 'Lone Wolf', label: 'Lone Wolf' },
  { id: 'Clash Squad', label: 'Clash Squad' },
  { id: 'Battle Royale', label: 'Battle Royale' },
  { id: 'CS 2v2', label: 'CS 2v2' },
  { id: 'Free Match', label: 'Free Match' },
];

const matchesCategoryFilter = (m: Match, filter: ResultCategoryFilter): boolean => {
  if (filter === 'All') return true;
  const cat = (m.category || '').toLowerCase();
  const label = (m.categoryLabel || '').toLowerCase();

  if (filter === 'Lone Wolf') {
    return (
      cat === 'lone_wolf' ||
      cat === 'lone_wolf_1v1' ||
      cat === 'lw_head_host' ||
      label.includes('lone wolf') ||
      label.includes('lw')
    );
  }
  if (filter === 'Clash Squad') {
    return (
      cat === 'clash_squad' ||
      cat === 'cs_2v2' ||
      label.includes('clash squad') ||
      label.includes('cs')
    );
  }
  if (filter === 'Battle Royale') {
    return (
      cat === 'br_match' ||
      cat === 'br_solo' ||
      cat === 'br_pro_league' ||
      cat === 'br_survival' ||
      cat === 'battle_royale' ||
      cat === 'slayer_mode' ||
      label.includes('fullmap') ||
      label.includes('battle royale') ||
      label.includes('br ')
    );
  }
  if (filter === 'CS 2v2') {
    return cat === 'cs_2v2' || label.includes('2v2') || label.includes('1v1');
  }
  if (filter === 'Free Match') {
    return (
      cat === 'free_match' ||
      cat === 'lost_to_win' ||
      cat === 'extreme_tour' ||
      m.entryFee === 0 ||
      label.includes('free')
    );
  }
  return true;
};

export const ResultsScreen: React.FC<ResultsScreenProps> = ({
  matches,
  transactions = [],
  onOpenLiveStream,
}) => {
  const [selectedFilter, setSelectedFilter] = useState<ResultCategoryFilter>('All');
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>('m-901');

  // Calculate Top Winners from approved 'match_prize' transactions
  const topWinners = useMemo<TopWinnerEntry[]>(() => {
    const map = new Map<string, TopWinnerEntry>();

    (transactions || []).forEach((t) => {
      if (!t || t.type !== 'match_prize' || t.status !== 'approved') return;
      const amount = Number(t.amount) || 0;
      if (amount <= 0) return;

      const rawKey = (t.userId || t.userName || t.targetUid || t.userPhone || '').trim();
      const key = rawKey ? rawKey.toLowerCase() : `anon-${t.id}`;
      const displayName = (t.userName || t.targetUid || t.userId || 'Player').trim();

      const existing = map.get(key);
      if (existing) {
        existing.totalEarnings += amount;
        existing.matchesWonCount += 1;
        if (existing.displayName === 'Player' && displayName !== 'Player') {
          existing.displayName = displayName;
        }
      } else {
        map.set(key, {
          key,
          displayName,
          userId: t.userId,
          totalEarnings: amount,
          matchesWonCount: 1,
        });
      }
    });

    return Array.from(map.values())
      .sort((a, b) => b.totalEarnings - a.totalEarnings || b.matchesWonCount - a.matchesWonCount)
      .slice(0, 10);
  }, [transactions]);

  // Filter matches based on selected category filter button
  const filteredMatches = useMemo(
    () => (matches || []).filter((m) => matchesCategoryFilter(m, selectedFilter)),
    [matches, selectedFilter]
  );

  return (
    <div className="w-full bg-[#f8fafc] dark:bg-[#0b0f19] min-h-full pb-8 text-slate-800 dark:text-slate-100">
      {/* Top Header "Result" matching Screenshot 5 */}
      <div className="text-center pt-5 pb-3">
        <h1 className="text-3xl font-extrabold uppercase font-rajdhani tracking-wide text-slate-900 dark:text-white">
          Result
        </h1>
      </div>

      {/* Top Winners Section (Calculated from approved 'match_prize' transactions) */}
      <div className="px-3 mb-4 max-w-md mx-auto" id="top-winners-section">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-amber-300/80 dark:border-amber-700/60 shadow-sm overflow-hidden">
          <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 px-4 py-3 flex items-center justify-between border-b border-amber-500/30">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-amber-400/20 border border-amber-400/40 flex items-center justify-center">
                <Crown className="w-4 h-4 text-amber-400" />
              </div>
              <div>
                <h2 className="font-orbitron font-extrabold text-xs sm:text-sm uppercase tracking-wider text-white">
                  Top Winners
                </h2>
                <p className="text-[10px] text-amber-300/90 font-rajdhani font-semibold">
                  Highest Match Prize Earnings
                </p>
              </div>
            </div>
            <span className="text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
              {topWinners.length} Ranked
            </span>
          </div>

          <div className="p-3">
            {topWinners.length === 0 ? (
              <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                <Trophy className="w-8 h-8 text-amber-400/60 mx-auto mb-1.5" />
                <p className="font-rajdhani font-bold text-sm text-slate-700 dark:text-slate-300">
                  No match prize winners recorded yet
                </p>
                <p className="text-[11px] text-slate-400 dark:text-slate-500 font-bengali mt-0.5">
                  ম্যাচ প্রাইজ অনুমোদিত হলে সর্বোচ্চ বিজয়ীদের তালিকা এখানে দেখা যাবে
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {topWinners.map((winner, index) => {
                  const rank = index + 1;
                  return (
                    <div
                      key={winner.key}
                      className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs transition ${
                        rank === 1
                          ? 'bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 shadow-2xs'
                          : rank === 2
                          ? 'bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700'
                          : rank === 3
                          ? 'bg-orange-50/70 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800/60'
                          : 'bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-black font-mono shrink-0 ${
                            rank === 1
                              ? 'bg-amber-500 text-white shadow-xs'
                              : rank === 2
                              ? 'bg-slate-600 text-white'
                              : rank === 3
                              ? 'bg-amber-700 text-white'
                              : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          #{rank}
                        </span>
                        <div className="min-w-0">
                          <p className="font-mono font-bold text-slate-900 dark:text-white truncate">
                            {winner.displayName}
                          </p>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 font-rajdhani font-semibold">
                            {winner.matchesWonCount} {winner.matchesWonCount === 1 ? 'Match Prize' : 'Match Prizes'}
                          </span>
                        </div>
                      </div>

                      <div className="text-right shrink-0 ml-2">
                        <span className="inline-block font-mono font-extrabold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 px-2.5 py-0.5 rounded-lg text-xs">
                          ৳{winner.totalEarnings} TK
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Category Filter Buttons */}
      <div className="px-3 pb-3 max-w-md mx-auto">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {RESULT_FILTER_TABS.map((tab) => {
            const isActive = selectedFilter === tab.id;
            const count = (matches || []).filter((m) => matchesCategoryFilter(m, tab.id)).length;
            return (
              <button
                key={tab.id}
                type="button"
                id={`filter-tab-${tab.id.replace(/\s+/g, '-').toLowerCase()}`}
                onClick={() => setSelectedFilter(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-rajdhani font-bold tracking-wide whitespace-nowrap transition-all duration-200 border cursor-pointer flex items-center gap-1.5 shrink-0 ${
                  isActive
                    ? 'bg-[#fcd34d] border-amber-400 text-slate-900 font-extrabold shadow-xs'
                    : 'bg-white dark:bg-slate-800 border-slate-300/90 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-full ${
                    isActive
                      ? 'bg-slate-900/15 text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Match Cards List matching Screenshot 5 */}
      <div className="px-3 space-y-4 max-w-md mx-auto">
        {filteredMatches.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
            <Trophy className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="font-rajdhani font-bold text-lg text-slate-700 dark:text-slate-200">
              {selectedFilter === 'All'
                ? 'No match results found yet'
                : `No ${selectedFilter} matches found`}
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">Check back once today's matches conclude!</p>
          </div>
        ) : (
          filteredMatches.map((match) => {
            const isExpanded = expandedMatchId === match.id;
            const hasResults = match.results && match.results.length > 0;

            return (
              <div
                key={match.id}
                id={`result-card-${match.id}`}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-300/80 dark:border-slate-800 shadow-sm overflow-hidden hover:shadow-md transition-shadow"
              >
                <div className="p-4">
                  {/* Top Match Header: Image Thumbnail + Title + Red Time matching Screenshot 5 */}
                  <div className="flex items-start gap-3">
                    {/* Free fire mini thumbnail */}
                    <div className="w-20 h-12 rounded-lg bg-slate-900 overflow-hidden shrink-0 border border-slate-200 dark:border-slate-700 relative">
                      <img
                        src={getTournamentImage(match.category)}
                        alt="Free Fire"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = getTournamentImage('br_match');
                        }}
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent flex items-end p-0.5">
                        <span className="text-[7px] text-white font-orbitron font-bold uppercase">
                          FREE FIRE
                        </span>
                      </div>
                    </div>

                    {/* Title and Date */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-rajdhani text-base sm:text-lg font-black text-slate-900 dark:text-white leading-tight truncate uppercase">
                          {match.title}
                        </h3>
                        {(match.status === 'cancelled' || match.matchLifecycleStatus === 'CANCELLED') && (
                          <span className="shrink-0 text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-rose-600 text-white border border-rose-400/50 shadow-2xs">
                            ❌ বাতিল (Cancelled)
                          </span>
                        )}
                      </div>
                      {/* Red date text matching Screenshot 5 */}
                      <p className="text-sm font-rajdhani font-bold text-[#ef4444] mt-0.5 tracking-tight">
                        {match.scheduleTime}
                      </p>
                    </div>
                  </div>

                  {/* 3x2 Grid Specs matching Screenshot 5 */}
                  <div className="grid grid-cols-3 gap-y-3 gap-x-2 text-center mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                    {/* WIN PRIZE */}
                    <div>
                      <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 font-rajdhani tracking-wider uppercase">
                        WIN PRIZE
                      </span>
                      <span className="font-rajdhani text-base sm:text-lg font-black text-slate-900 dark:text-white">
                        {match.winPrize} TK
                      </span>
                    </div>

                    {/* ENTRY TYPE */}
                    <div>
                      <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 font-rajdhani tracking-wider uppercase">
                        ENTRY TYPE
                      </span>
                      <span className="font-rajdhani text-base sm:text-lg font-black text-slate-900 dark:text-white">
                        {match.entryType}
                      </span>
                    </div>

                    {/* ENTRY FEE */}
                    <div>
                      <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 font-rajdhani tracking-wider uppercase">
                        ENTRY FEE
                      </span>
                      <span className="font-rajdhani text-base sm:text-lg font-black text-slate-900 dark:text-white">
                        {match.entryFee === 0 ? 'Free' : match.entryFee}
                      </span>
                    </div>

                    {/* PER KILL */}
                    <div>
                      <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 font-rajdhani tracking-wider uppercase">
                        PER KILL
                      </span>
                      <span className="font-rajdhani text-base sm:text-lg font-black text-slate-900 dark:text-white">
                        {match.perKill}
                      </span>
                    </div>

                    {/* MAP */}
                    <div>
                      <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 font-rajdhani tracking-wider uppercase">
                        MAP
                      </span>
                      <span className="font-rajdhani text-base sm:text-lg font-black text-slate-900 dark:text-white">
                        {match.map}
                      </span>
                    </div>

                    {/* VERSION */}
                    <div>
                      <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 font-rajdhani tracking-wider uppercase">
                        VERSION
                      </span>
                      <span className="font-rajdhani text-base sm:text-lg font-black text-slate-900 dark:text-white">
                        {match.version}
                      </span>
                    </div>
                  </div>

                  {/* Actions / Winner Breakdown Toggle */}
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    {match.status === 'cancelled' || match.matchLifecycleStatus === 'CANCELLED' ? (
                      <div className="flex-1 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3 py-2 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-xs font-extrabold text-rose-700 dark:text-rose-300 font-bengali">
                            ❌ এই ম্যাচটি বাতিল হয়েছে
                          </span>
                          {(match.cancelledRefunds && match.cancelledRefunds.length > 0) ? (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-300/60 font-bengali">
                              💰 এন্ট্রি ফি রিফান্ড সম্পন্ন ({match.cancelledRefunds.length} জন)
                            </span>
                          ) : (match.joinedPlayers?.length || 0) > 0 && match.entryFee > 0 ? (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300/60 font-bengali">
                              ⏳ এডমিন রিফান্ড প্রক্রিয়াধীন
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bengali">
                              ফ্রি / কোনো পেইড প্লেয়ার ছিল না
                            </span>
                          )}
                        </div>
                        {match.cancelReason && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-300/90 font-bengali">
                            কারণ: {match.cancelReason}
                          </p>
                        )}
                      </div>
                    ) : hasResults ? (
                      <button
                        onClick={() => setExpandedMatchId(isExpanded ? null : match.id)}
                        className="flex-1 py-2 px-3 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/40 border border-amber-200 dark:border-amber-800/60 rounded-xl text-amber-800 dark:text-amber-300 font-bold text-xs font-rajdhani flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <Trophy className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        <span>{isExpanded ? 'Hide Winners' : 'View Winners & Kills'}</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400 dark:text-slate-500 italic">Results processing...</span>
                    )}

                    {match.youtubeLiveUrl && (
                      <a
                        href={match.youtubeLiveUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="py-2 px-3 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-900/40 border border-red-200 dark:border-red-800/60 rounded-xl text-red-700 dark:text-red-300 font-bold text-xs font-rajdhani flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Youtube className="w-4 h-4 text-red-600 dark:text-red-400" />
                        <span>Watch Replay</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* Winner Breakdown Drawer */}
                {isExpanded && hasResults && (
                  <div className="bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-slate-800 p-3.5 animate-in slide-in-from-top-2 duration-200">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 font-orbitron flex items-center gap-1.5">
                        <Medal className="w-4 h-4 text-amber-500" />
                        Match Leaderboard & Payouts
                      </h4>
                      <span className="text-[10px] bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold px-2 py-0.5 rounded-full border border-emerald-300/40">
                        Verified
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {match.results?.map((res, rIdx) => (
                        <div
                          key={`${res.slot || rIdx}-${res.ign}`}
                          className={`flex items-center justify-between p-2 rounded-xl text-xs ${
                            res.disqualified
                              ? 'bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800/60'
                              : res.rank === 1
                              ? 'bg-amber-100/80 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 font-bold'
                              : res.rank === 2
                              ? 'bg-slate-200/80 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 font-semibold'
                              : res.rank === 3
                              ? 'bg-orange-100/60 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800/60'
                              : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                                res.disqualified
                                  ? 'bg-rose-600 text-white'
                                  : res.rank === 1
                                  ? 'bg-amber-500 text-white'
                                  : res.rank === 2
                                  ? 'bg-slate-600 text-white'
                                  : res.rank === 3
                                  ? 'bg-amber-700 text-white'
                                  : 'bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {res.disqualified ? '🚫' : `#${res.rank}`}
                            </span>
                            <div className="min-w-0">
                              <span className={`font-mono font-bold block truncate ${res.disqualified ? 'line-through text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-white'}`}>
                                {res.ign}
                              </span>
                              {res.disqualified && (
                                <span className="text-[10px] text-rose-600 dark:text-rose-400 font-bengali block">
                                  ডিসকোয়ালিফাইড ({res.disqualifyReason || 'Rule Violation'})
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-slate-600 dark:text-slate-300">
                              <span className="text-red-500 font-bold">{res.kills}</span> Kills
                            </span>
                            {res.disqualified ? (
                              <span className="text-rose-700 dark:text-rose-300 font-extrabold bg-rose-100 dark:bg-rose-950/60 px-2 py-0.5 rounded-md border border-rose-300/60 font-mono">
                                ৳0 (বাতিল)
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-extrabold bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 font-mono">
                                +{res.prize} TK
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
