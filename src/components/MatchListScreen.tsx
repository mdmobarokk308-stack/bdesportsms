import React, { useState, useEffect } from 'react';
import { ChevronLeft, RotateCcw, Swords, Key, Trophy, ArrowLeft } from 'lucide-react';
import { Match, MatchCategoryKey, User, AppSettings } from '../types';
import { MATCH_CATEGORIES } from '../data/mockData';
import { getTournamentImage } from '../data/categoryImages';
import { PrizePoolModal } from './PrizePoolModal';
import { RoomDetailsModal } from './RoomDetailsModal';
import { isCategoryMatch } from '../api';
import { getMatchNumberTag, getMatchBannerStatus } from '../utils/matchUtils';

interface MatchListScreenProps {
  categoryId: MatchCategoryKey;
  matches: Match[];
  user: User;
  settings?: AppSettings;
  onBack: () => void;
  onJoinMatch: (match: Match) => void;
  onViewRoomDetails: (match: Match) => void;
  onSelectMatchDetails?: (match: Match) => void;
  onSelectCategory?: (categoryId: MatchCategoryKey) => void;
  onRefresh?: () => Promise<void> | void;
}

export const MatchListScreen: React.FC<MatchListScreenProps> = ({
  categoryId,
  matches,
  user,
  settings,
  onBack,
  onJoinMatch,
  onSelectMatchDetails,
  onRefresh,
}) => {
  const [activeCategoryId, setActiveCategoryId] = useState<MatchCategoryKey>(categoryId);
  const [selectedPrizeMatchId, setSelectedPrizeMatchId] = useState<string | null>(null);
  const [selectedRoomMatchId, setSelectedRoomMatchId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    setActiveCategoryId(categoryId);
  }, [categoryId]);

  // Live timer tick every second for real-time countdown & match start status
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Push history state to support hardware / Android back button
  useEffect(() => {
    window.history.pushState({ screen: 'match_list', categoryId: activeCategoryId }, '');

    const handlePopState = () => {
      onBack();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [activeCategoryId, onBack]);

  const categoryInfo = MATCH_CATEGORIES.find((c) => c.id === activeCategoryId) || {
    id: activeCategoryId,
    title: 'Lone Wolf',
    subtitle: 'Tournament Matches',
    matchCount: matches.length,
    image: '',
  };

  const categoryMatches = matches.filter((m) => isCategoryMatch(m.category, activeCategoryId));

  const handleRefreshClick = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      if (onRefresh) {
        await onRefresh();
      }
    } finally {
      setTimeout(() => {
        setIsRefreshing(false);
      }, 600);
    }
  };

  // Determine display title
  const displayTitle =
    activeCategoryId === 'lone_wolf'
      ? 'Lone Wolf'
      : activeCategoryId === 'lw_head_host'
      ? 'Lone Wolf Headshot'
      : activeCategoryId === 'br_match'
      ? 'BR MATCH'
      : activeCategoryId === 'cs_2v2'
      ? 'CS 2 VS 2'
      : activeCategoryId === 'clash_squad'
      ? 'Clash Squad'
      : categoryInfo.title;

  const activePrizeMatch = selectedPrizeMatchId
    ? matches.find((m) => m.id === selectedPrizeMatchId) || null
    : null;
  const activeRoomMatch = selectedRoomMatchId
    ? matches.find((m) => m.id === selectedRoomMatchId) || null
    : null;

  return (
    <div className="w-full bg-[#f1f5f9] dark:bg-[#0b0f19] min-h-screen pb-20 text-slate-900 dark:text-slate-100 select-none">
      {/* Top Header Bar matching Screenshot with prominent back action */}
      <div className="bg-white dark:bg-slate-900/95 dark:border-slate-800 backdrop-blur-md border-b border-slate-200 sticky top-0 z-40 px-3 py-2.5 flex items-center justify-between shadow-xs">
        <button
          type="button"
          onClick={onBack}
          aria-label="Go back to tournaments"
          className="w-10 h-10 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 text-slate-900 dark:text-slate-100 flex items-center justify-center transition cursor-pointer active:scale-90 shrink-0"
        >
          <ChevronLeft className="w-7 h-7 stroke-[2.8] text-slate-900 dark:text-slate-100" />
        </button>

        <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white font-['Rajdhani',sans-serif] tracking-tight truncate px-2 flex-1 text-left ml-1">
          {displayTitle}
        </h1>

        <button
          type="button"
          onClick={handleRefreshClick}
          className={`w-10 h-10 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 text-[#0284c7] dark:text-cyan-400 flex items-center justify-center transition cursor-pointer active:scale-90 shrink-0 ${
            isRefreshing ? 'animate-spin' : ''
          }`}
          title="Refresh matches"
        >
          <RotateCcw className="w-5 h-5 stroke-[2.5]" />
        </button>
      </div>

      {/* Match Cards List */}
      <div className="p-3.5 space-y-4 max-w-md mx-auto">
        {categoryMatches.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 text-center border border-slate-200/90 dark:border-slate-800 text-slate-500 dark:text-slate-400 shadow-sm mt-4 space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/60 flex items-center justify-center mx-auto mb-1">
              <Swords className="w-8 h-8 text-amber-500 dark:text-amber-400" />
            </div>
            <p className="font-black text-lg text-slate-800 dark:text-slate-100 font-['Rajdhani',sans-serif]">
              বর্তমানে কোনো ম্যাচ চালু নেই
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-bengali leading-relaxed">
              এডমিন এই ক্যাটাগরিতে নতুন টুর্নামেন্ট বা ম্যাচ অ্যাড করলে সাথে সাথে এখানে দেখতে পাবেন।
            </p>

            {/* In-Card Direct Back Button */}
            <div className="pt-2">
              <button
                type="button"
                onClick={onBack}
                className="w-full py-3 px-4 bg-gradient-to-r from-cyan-600 via-blue-600 to-cyan-600 hover:from-cyan-500 hover:to-blue-500 text-white font-bold font-rajdhani text-sm rounded-2xl shadow-md flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 stroke-[2.5]" />
                <span>← টুর্নামেন্ট পেজে ফিরে যান (Back)</span>
              </button>
            </div>
          </div>
        ) : (
          categoryMatches.map((match) => {
            const isUserJoined =
              match.joinedPlayers?.some(
                (p) =>
                  (p.username && user.username && p.username === user.username) ||
                  (p.uid && user.freeFireUid && p.uid === user.freeFireUid)
              ) || false;
            const joinedCount = match.joinedPlayers?.length || 0;
            const totalSlots = Math.max(1, Number(match.totalSlots) || 48);
            const isFull = joinedCount >= totalSlots;
            const spotsLeft = Math.max(0, totalSlots - joinedCount);
            const fillPercent = Math.min(100, Math.round((joinedCount / totalSlots) * 100));
            const matchNumber = getMatchNumberTag(match, matches);
            const matchThumbnail = getTournamentImage(match.category) || categoryInfo.image;

            return (
              <div
                key={match.id}
                id={`match-card-${match.id}`}
                className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 shadow-sm overflow-hidden transition-all relative"
              >
                {/* Top-Right Purple Badge (#71617) matching Screenshot */}
                <div className="absolute top-0 right-0 bg-[#5c5c99] text-white px-4 py-1.5 rounded-bl-2xl font-extrabold text-sm tracking-wide shadow-xs">
                  {matchNumber}
                </div>

                <div className="p-4 pt-4">
                  {/* Top: Thumbnail + Title + Date & Time (Clicking opens Match Details Page) */}
                  <div
                    onClick={() => onSelectMatchDetails?.(match)}
                    className="flex items-start gap-3.5 pr-16 cursor-pointer group"
                  >
                    <div className="w-16 h-16 rounded-2xl overflow-hidden shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-900 shadow-xs group-hover:scale-105 transition-transform">
                      <img
                        src={matchThumbnail}
                        alt="Free Fire"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = categoryInfo.image || getTournamentImage('br_match');
                        }}
                        className="w-full h-full object-cover"
                      />
                    </div>

                    <div className="flex-1 min-w-0">
                      <h2 className="text-base sm:text-lg font-extrabold text-slate-950 dark:text-white leading-snug tracking-tight group-hover:text-cyan-700 dark:group-hover:text-cyan-400 transition-colors">
                        {match.title}
                      </h2>
                      <p className="text-xs sm:text-sm font-medium text-[#ea580c] dark:text-orange-400 mt-1 tracking-tight">
                        {match.scheduleTime || '2026-10-02 at 07:00 PM'}
                      </p>
                    </div>
                  </div>

                  {/* 3 Rounded Boxes Row matching Screenshot: WIN PRIZE | PER KILL | ENTRY FEE */}
                  <div
                    onClick={() => onSelectMatchDetails?.(match)}
                    className="grid grid-cols-3 gap-2.5 mt-4 text-left cursor-pointer"
                  >
                    {/* WIN PRIZE */}
                    <div className="bg-white dark:bg-slate-800/80 rounded-2xl p-3 border border-slate-200/80 dark:border-slate-700/80 shadow-xs">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase block leading-tight">
                        WIN PRIZE
                      </span>
                      <span className="text-base sm:text-lg font-extrabold text-slate-950 dark:text-white mt-1 block leading-tight">
                        {match.totalPrizePool && match.totalPrizePool > 0
                          ? match.totalPrizePool
                          : match.winPrize}{' '}
                        TK
                      </span>
                    </div>

                    {/* PER KILL */}
                    <div className="bg-white dark:bg-slate-800/80 rounded-2xl p-3 border border-slate-200/80 dark:border-slate-700/80 shadow-xs">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase block leading-tight">
                        PER KILL
                      </span>
                      <span className="text-base sm:text-lg font-extrabold text-slate-950 dark:text-white mt-1 block leading-tight">
                        {match.perKill} TK
                      </span>
                    </div>

                    {/* ENTRY FEE */}
                    <div className="bg-white dark:bg-slate-800/80 rounded-2xl p-3 border border-slate-200/80 dark:border-slate-700/80 shadow-xs">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase block leading-tight">
                        ENTRY FEE
                      </span>
                      <span className="text-base sm:text-lg font-extrabold text-slate-950 dark:text-white mt-1 block leading-tight">
                        {match.entryFee === 0 ? 'FREE' : `${match.entryFee} TK`}
                      </span>
                    </div>
                  </div>

                  {/* Subline: Solo | Bermuda | MOBILE */}
                  <div
                    onClick={() => onSelectMatchDetails?.(match)}
                    className="grid grid-cols-3 text-center text-slate-600 dark:text-slate-400 text-xs sm:text-sm font-normal mt-4 px-1 cursor-pointer"
                  >
                    <span>{match.entryType || 'Solo'}</span>
                    <span>{match.map || 'Bermuda'}</span>
                    <span className="uppercase">{match.version || 'MOBILE'}</span>
                  </div>

                  {/* Progress Bar + Spots Left + Action Button (Joined / Match Full / Join Match) */}
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      {/* Orange Progress Bar matching Screenshot 2 */}
                      <div className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden mb-1.5">
                        <div
                          className="h-full bg-[#f97316] rounded-full transition-all duration-300"
                          style={{ width: `${fillPercent}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400 leading-tight">
                          Only {spotsLeft} spots are left
                        </span>
                        <span className="text-xs sm:text-sm font-extrabold text-slate-950 dark:text-white font-mono ml-2">
                          {joinedCount}/{totalSlots}
                        </span>
                      </div>
                    </div>

                    {/* Action Button matching Screenshot 2 & Video 2 */}
                    <div className="shrink-0">
                      {(() => {
                        const isPendingAuto = Boolean(
                          match.publishMode === 'auto' && match.publishAt && Date.now() < match.publishAt
                        );
                        if (isUserJoined) {
                          return (
                            <button
                              type="button"
                              onClick={() => setSelectedRoomMatchId(match.id)}
                              className="px-6 py-2 bg-[#0088cc] hover:bg-[#0284c7] text-white font-bold text-sm sm:text-base rounded-full transition cursor-pointer shadow-xs active:scale-95"
                            >
                              Joined
                            </button>
                          );
                        }
                        if (isPendingAuto) {
                          const hoursLeft = Math.max(
                            1,
                            Math.ceil((match.publishAt! - Date.now()) / (1000 * 60 * 60))
                          );
                          return (
                            <button
                              type="button"
                              disabled
                              className="px-4 py-2 bg-amber-700/80 text-amber-100 font-bold text-xs rounded-full cursor-not-allowed shadow-xs opacity-95"
                            >
                              Opens in {hoursLeft}h
                            </button>
                          );
                        }
                        if (isFull) {
                          return (
                            <button
                              type="button"
                              disabled
                              className="px-5 py-2 bg-[#ef5350] text-white font-bold text-sm sm:text-base rounded-full cursor-not-allowed shadow-xs"
                            >
                              Match Full
                            </button>
                          );
                        }
                        return (
                          <button
                            type="button"
                            onClick={() => onJoinMatch(match)}
                            className="px-5 py-2 bg-[#1e3a8a] hover:bg-[#1e40af] text-white font-bold text-sm sm:text-base rounded-full transition cursor-pointer shadow-xs active:scale-95"
                          >
                            Join Match
                          </button>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Buttons Row: 🔑 Room Details & 🏆 Prize Pool matching Screenshot 2 & Video 2 */}
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedRoomMatchId(match.id)}
                      className="py-2.5 px-3 bg-[#f1f5f9] dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 border border-slate-300/90 dark:border-slate-700 rounded-2xl text-[#3b5998] dark:text-cyan-400 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer active:scale-98"
                    >
                      <Key className="w-4 h-4 text-[#3b5998] dark:text-cyan-400" />
                      <span>Room Details</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedPrizeMatchId(match.id)}
                      className="py-2.5 px-3 bg-[#f1f5f9] dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 border border-slate-300/90 dark:border-slate-700 rounded-2xl text-[#3b5998] dark:text-cyan-400 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer active:scale-98"
                    >
                      <Trophy className="w-4 h-4 text-[#3b5998] dark:text-cyan-400" />
                      <span>Prize Pool</span>
                    </button>
                  </div>
                </div>

                {/* Dynamic Bottom Banner: Realtime Countdown / Match Started / Room Created */}
                {(() => {
                  const banner = getMatchBannerStatus(match, now, settings);
                  return (
                    <div
                      onClick={() => onSelectMatchDetails?.(match)}
                      className={`${banner.bgClass} py-2.5 px-4 text-center text-sm tracking-wide shadow-inner flex items-center justify-center gap-1.5 font-['Rajdhani',sans-serif] cursor-pointer`}
                    >
                      <span>{banner.label}</span>
                    </div>
                  );
                })()}
              </div>
            );
          })
        )}

        {/* Bottom Toast Notice */}
        <div className="py-2 flex justify-center">
          <div className="bg-slate-700/90 text-white px-4 py-2 rounded-xl shadow-lg border border-slate-600 text-xs flex items-center gap-2 font-['Rajdhani',sans-serif]">
            <span className="w-4 h-4 rounded-full bg-red-600 text-[8px] font-bold flex items-center justify-center">
              FF
            </span>
            <span className="text-sm font-bold tracking-wide">No More Matches to load</span>
          </div>
        </div>
      </div>

      {/* Room Details Popup Modal matching Video 2 & Screenshots 1, 3 */}
      {activeRoomMatch && (
        <RoomDetailsModal
          match={activeRoomMatch}
          user={user}
          onClose={() => setSelectedRoomMatchId(null)}
          onRefresh={onRefresh}
        />
      )}

      {/* Prize Details Modal Popup matching Video 2 */}
      {activePrizeMatch && (
        <PrizePoolModal
          match={activePrizeMatch}
          onClose={() => setSelectedPrizeMatchId(null)}
        />
      )}
    </div>
  );
};

