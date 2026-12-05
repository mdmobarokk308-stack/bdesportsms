import React, { useState, useEffect } from 'react';
import {
  ChevronLeft,
  Swords,
  ShieldAlert,
  Key,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Clock,
  Sparkles,
  BookOpen,
  Upload,
} from 'lucide-react';
import { Match, User, AppSettings } from '../types';
import { TOURNAMENT_RULES } from '../data/mockData';
import { getMatchNumberTag, getMatchLifecycleInfo, formatCountdownMs } from '../utils/matchUtils';
import { RoomDetailsModal } from './RoomDetailsModal';
import { TournamentEvidenceModal } from './TournamentEvidenceModal';
import { getEffectiveRulesForMatch } from '../data/tournamentRulesData';

interface MatchDetailsScreenProps {
  match: Match;
  user: User;
  allMatches?: Match[];
  settings?: AppSettings;
  onBack: () => void;
  onJoinMatch: (match: Match) => void;
  onViewPrizePool?: (match: Match) => void;
  onOpenRules?: (match?: Match) => void;
  onRefresh?: () => Promise<void> | void;
}

export const MatchDetailsScreen: React.FC<MatchDetailsScreenProps> = ({
  match,
  user,
  allMatches,
  settings,
  onBack,
  onJoinMatch,
  onOpenRules,
  onRefresh,
}) => {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showRoomModal, setShowRoomModal] = useState(false);
  const [showEvidenceModal, setShowEvidenceModal] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Always read latest match object from allMatches if available so Refresh updates Room ID live
  const currentMatch =
    (allMatches && allMatches.find((m) => m.id === match.id)) || match;

  const lifecycle = getMatchLifecycleInfo(currentMatch, settings, now);

  const effectiveRulesInfo = getEffectiveRulesForMatch(currentMatch, settings);
  const isRulesUnconfigured = Boolean(effectiveRulesInfo.isPlaceholder);
  const ruleLines = isRulesUnconfigured
    ? []
    : effectiveRulesInfo.rules
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

  const handleRefreshDetails = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      if (onRefresh) {
        await onRefresh();
      }
    } finally {
      setTimeout(() => setIsRefreshing(false), 500);
    }
  };

  // Push browser history state so hardware back button returns to match list
  useEffect(() => {
    window.history.pushState({ screen: 'match_details', matchId: currentMatch.id }, '');

    const handlePopState = () => {
      onBack();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [currentMatch.id, onBack]);

  const isUserJoined =
    currentMatch.joinedPlayers?.some(
      (p) =>
        (p.userId && user.id && p.userId === user.id) ||
        (p.username && user.username && p.username === user.username) ||
        (p.uid && user.freeFireUid && p.uid === user.freeFireUid)
    ) || false;
  const userJoinedInfo = currentMatch.joinedPlayers?.find(
    (p) =>
      (p.userId && user.id && p.userId === user.id) ||
      (p.username && user.username && p.username === user.username) ||
      (p.uid && user.freeFireUid && p.uid === user.freeFireUid)
  );
  const isFull = (currentMatch.joinedPlayers?.length || 0) >= currentMatch.totalSlots;
  const matchTagNumber = getMatchNumberTag(currentMatch, allMatches || []);

  return (
    <div className="w-full bg-white dark:bg-[#0b0f19] min-h-screen pb-28 text-slate-900 dark:text-slate-100 select-none flex flex-col">
      {/* Top Header Bar matching Video 2 (`< Details Page`) */}
      <div className="bg-white dark:bg-slate-900/95 dark:border-slate-800 backdrop-blur-md border-b border-slate-200 sticky top-0 z-40 px-3 py-3 flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-extrabold hover:text-cyan-600 dark:hover:text-cyan-400 transition cursor-pointer"
        >
          <ChevronLeft className="w-7 h-7 stroke-[2.8]" />
          <span className="text-xl font-extrabold tracking-tight">Details Page</span>
        </button>

        <button
          type="button"
          onClick={handleRefreshDetails}
          className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-[#0284c7] dark:text-cyan-400 transition cursor-pointer active:scale-90"
          title="Refresh"
        >
          <RotateCcw className={`w-5 h-5 stroke-[2.4] ${isRefreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="p-4 max-w-md mx-auto w-full space-y-5 flex-1">
        {/* Match Title & Attribute Pills matching Video 2 (00:14) */}
        <div className="space-y-3">
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-950 dark:text-white leading-snug">
            {currentMatch.title}
          </h2>

          {/* Row 1 & 2 & 3 Gray Pill Tags matching Video 2 */}
          <div className="flex flex-wrap gap-2">
            <div className="bg-[#f3f4f6] dark:bg-slate-800/80 rounded-lg px-3.5 py-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <span>Type: </span>
              <span className="font-bold text-slate-950 dark:text-white">{currentMatch.entryType || 'Solo'}</span>
            </div>

            <div className="bg-[#f3f4f6] dark:bg-slate-800/80 rounded-lg px-3.5 py-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <span>Version: </span>
              <span className="font-bold text-slate-950 dark:text-white">{currentMatch.version || 'TPP'}</span>
            </div>

            <div className="bg-[#f3f4f6] dark:bg-slate-800/80 rounded-lg px-3.5 py-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <span>Map: </span>
              <span className="font-bold text-slate-950 dark:text-white">{currentMatch.map || 'Bermuda'}</span>
            </div>

            <div className="bg-[#f3f4f6] dark:bg-slate-800/80 rounded-lg px-3.5 py-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <span>Match Type: </span>
              <span className="font-bold text-slate-950 dark:text-white">
                {currentMatch.entryFee > 0 ? 'Paid' : 'Free'}
              </span>
            </div>

            <div className="bg-[#f3f4f6] dark:bg-slate-800/80 rounded-lg px-3.5 py-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <span>Entry Fee: </span>
              <span className="font-bold text-slate-950 dark:text-white">
                {Number(currentMatch.entryFee) || 0} TK
              </span>
            </div>

            <div className="bg-[#f3f4f6] dark:bg-slate-800/80 rounded-lg px-3.5 py-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <span>Match Schedule: </span>
              <span className="font-bold text-slate-950 dark:text-white">
                {currentMatch.scheduleTime || 'Today at 08:00 PM'}
              </span>
            </div>
          </div>
        </div>

        {/* Prize Details Section matching Video 2 (00:14) */}
        <div className="space-y-2.5">
          <h3 className="text-xl font-extrabold text-slate-950 dark:text-white">Prize Details</h3>

          <div className="flex flex-wrap gap-2.5">
            <div className="bg-[#f3f4f6] dark:bg-slate-800/80 rounded-lg px-4 py-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <span>Winning Prize: </span>
              <span className="font-bold text-slate-950 dark:text-white">
                {Number(currentMatch.totalPrizePool) || Number(currentMatch.winPrize) || 0} TK
              </span>
            </div>

            <div className="bg-[#f3f4f6] dark:bg-slate-800/80 rounded-lg px-4 py-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <span>Per Kill: </span>
              <span className="font-bold text-slate-950 dark:text-white">
                {Number(currentMatch.perKill) || 0} TK
              </span>
            </div>
          </div>
        </div>

        {/* Orange Room Notice Banner matching Video 2 (00:14) */}
        <div
          onClick={() => setShowRoomModal(true)}
          className="bg-[#ef8e19] hover:bg-[#d97706] text-white rounded-lg px-3.5 py-2.5 text-xs sm:text-sm font-medium leading-snug shadow-xs cursor-pointer transition flex items-center justify-between gap-2"
        >
          <span>
            Room details will be shared before 5-10 minutes of match start time.
          </span>
          <Key className="w-4 h-4 shrink-0 text-white/90" />
        </div>

        {/* Live Match Lifecycle & Estimated Gameplay Duration Card */}
        {(lifecycle.phase === 'STARTED' || lifecycle.isResultSubmissionOpen) && (
          <div
            className={`rounded-2xl p-3.5 border space-y-2 ${
              lifecycle.isResultSubmissionOpen
                ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-700/70'
                : 'bg-rose-50 dark:bg-rose-950/35 border-rose-300 dark:border-rose-700/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-black font-['Rajdhani',sans-serif] uppercase tracking-wider flex items-center gap-1.5 ${
                  lifecycle.isResultSubmissionOpen
                    ? 'text-emerald-800 dark:text-emerald-300'
                    : 'text-rose-800 dark:text-rose-300'
                }`}
              >
                <Clock className="w-4 h-4 shrink-0" />
                {lifecycle.isResultSubmissionOpen
                  ? '📤 Result Submission Open'
                  : '🚨 Match Started — Estimated Gameplay Timer'}
              </span>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-900 text-amber-300">
                {lifecycle.resolvedDuration.durationMinutes}m ({lifecycle.resolvedDuration.sourceLabel})
              </span>
            </div>

            {lifecycle.phase === 'STARTED' && (
              <div className="font-bengali text-xs text-rose-900 dark:text-rose-200 space-y-0.5">
                <p className="font-bold">
                  ⏱️ ম্যাচ শেষ হতে আনুমানিক সময় বাকি:{' '}
                  <span className="font-mono text-sm text-rose-700 dark:text-rose-300">
                    {lifecycle.estimatedEndAt && lifecycle.remainingGameplayMs > 0
                      ? formatCountdownMs(lifecycle.remainingGameplayMs)
                      : 'সময় গণনা হচ্ছে...'}
                  </span>
                </p>
                <p className="text-[11px] opacity-85">
                  ম্যাচটির আনুমানিক গেমপ্লে সময়কাল শেষ হলে স্বয়ংক্রিয়ভাবে Result Submission চালু হবে।
                </p>
              </div>
            )}

            {lifecycle.isResultSubmissionOpen && (
              <div className="space-y-2 font-bengali text-xs text-emerald-950 dark:text-emerald-200">
                <div className="flex items-center justify-between gap-2">
                  <span>
                    {lifecycle.isDeadlineExpired
                      ? '⏳ প্রমাণ জমা দেওয়ার নির্ধারিত সময় শেষ হয়েছে (এডমিন রিভিউ চলমান)।'
                      : 'ম্যাচের নির্ধারিত সময় শেষ হয়েছে। অংশগ্রহণকারী খেলোয়াড়রা প্রমাণ জমা দিন।'}
                  </span>
                  {lifecycle.evidenceDeadlineAt && !lifecycle.isDeadlineExpired && (
                    <span className="font-mono font-bold text-amber-700 dark:text-amber-300 shrink-0">
                      ⏳ {formatCountdownMs(lifecycle.remainingDeadlineMs)}
                    </span>
                  )}
                </div>

                {isUserJoined && !lifecycle.isDeadlineExpired && (
                  <button
                    type="button"
                    onClick={() => setShowEvidenceModal(true)}
                    className="w-full py-2.5 px-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs font-['Rajdhani',sans-serif] uppercase tracking-wider rounded-xl flex items-center justify-center gap-2 shadow cursor-pointer transition"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Submit Match Result (স্ক্রিনশট ও ভিডিও জমা দিন)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Match Instructions and Rules */}
        <div id="tournament-rules-section" className="space-y-3.5 pt-1">
          <div className="border-b border-slate-300 dark:border-slate-800 pb-2 flex items-center justify-between">
            <h3 className="text-base sm:text-lg font-extrabold text-slate-950 dark:text-white font-['Rajdhani',sans-serif]">
              Match Instructions & Rules
            </h3>
            {isRulesUnconfigured ? (
              <span className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 text-[11px] font-bold font-rajdhani">
                রুলস সেট করা হয়নি
              </span>
            ) : effectiveRulesInfo.isMatchCustom ? (
              <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-bold font-rajdhani flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-emerald-600" />
                <span>ম্যাচ স্পেশাল রুলস</span>
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold font-rajdhani">
                {effectiveRulesInfo.categoryKey} Rules
              </span>
            )}
          </div>

          {isRulesUnconfigured ? (
            <div
              data-testid="unconfigured-rules-notice"
              className="p-4 bg-amber-50/90 dark:bg-amber-950/35 border border-amber-300/80 dark:border-amber-800/70 rounded-2xl flex items-start gap-3 text-amber-950 dark:text-amber-200 font-bengali text-xs sm:text-sm leading-relaxed"
            >
              <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">
                  এই ম্যাচ ({effectiveRulesInfo.categoryKey}) এর অফিসিয়াল টুর্নামেন্ট রুলস এখনো অ্যাডমিন কর্তৃক কনফিগার করা হয়নি।
                </p>
                <p className="text-[11px] sm:text-xs opacity-90">
                  অ্যাডমিন প্যানেল থেকে রুলস সেট করা হলে এখানে বিস্তারিত নিয়মাবলী প্রদর্শিত হবে।
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 text-xs sm:text-sm text-slate-900 font-bengali leading-relaxed">
              {ruleLines.map((line, idx) => {
                const isWarn = line.startsWith('⚠️') || line.startsWith('🔴');
                const isForbid = line.startsWith('🚫') || line.startsWith('⛔') || line.startsWith('❌');
                const isOk = line.startsWith('✅') || line.startsWith('✔️');
                const isHighlight = line.includes('NORMAL') || line.includes('শর্তসমূহ') || line.includes('BD ESPORTS MS') || line.includes('উইথড্র লিমিট');

                if (isForbid) {
                  return (
                    <div
                      key={idx}
                      className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200/90 dark:border-rose-900/60 rounded-2xl flex items-start gap-2.5 text-rose-950 dark:text-rose-200 font-medium"
                    >
                      <span className="text-base shrink-0 mt-0.5">🚫</span>
                      <div className="flex-1 leading-relaxed">
                        {line.replace(/^[🚫⛔❌]\s*/, '')}
                      </div>
                    </div>
                  );
                }

                if (isWarn) {
                  return (
                    <div
                      key={idx}
                      className="p-3 bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-2xl flex items-start gap-2.5 text-amber-950 dark:text-amber-200 font-medium"
                    >
                      <span className="text-base shrink-0 mt-0.5">⚠️</span>
                      <div className="flex-1 leading-relaxed">
                        {line.replace(/^[⚠️🔴]\s*/, '')}
                      </div>
                    </div>
                  );
                }

                if (isOk) {
                  return (
                    <div
                      key={idx}
                      className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-2xl flex items-start gap-2.5 text-emerald-950 dark:text-emerald-200 font-medium"
                    >
                      <span className="text-base shrink-0 mt-0.5">✅</span>
                      <div className="flex-1 leading-relaxed">
                        {line.replace(/^[✅✔️]\s*/, '')}
                      </div>
                    </div>
                  );
                }

                if (isHighlight) {
                  return (
                    <div
                      key={idx}
                      className="p-3 bg-slate-900 text-white rounded-2xl text-xs sm:text-sm font-bold font-rajdhani border border-slate-800"
                    >
                      {line}
                    </div>
                  );
                }

                return (
                  <p key={idx} className="text-slate-800 dark:text-slate-300 leading-relaxed font-normal">
                    {line}
                  </p>
                );
              })}
            </div>
          )}

          {/* Conflict Resolution Steps Box */}
          <div className="bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/90 dark:border-amber-900/60 rounded-2xl p-3.5 space-y-2 mt-3">
            <div className="flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <h4 className="text-xs font-black text-amber-950 dark:text-amber-300 font-['Rajdhani',sans-serif] uppercase tracking-wide">
                Tournament Rules & Conflict Resolution ({currentMatch.categoryLabel || currentMatch.entryType})
              </h4>
            </div>
            <ol className="space-y-1.5 text-[11px] text-amber-950 dark:text-amber-200 font-bengali">
              <li>
                <strong>১. প্রমাণ সংগ্রহ (Evidence):</strong> কোনো প্লেয়ার নিয়ম ভঙ্গ করলে বা কিল/রেজাল্ট নিয়ে কনফিউশন থাকলে ম্যাচ শেষের স্কোরবোর্ড স্ক্রিনশট বা স্ক্রিন রেকর্ডিং সংরক্ষণ করুন।
              </li>
              <li>
                <strong>২. রিপোর্ট জমা (Report within 15 Mins):</strong> ম্যাচ শেষ হওয়ার ১৫ মিনিটের মধ্যে ম্যাচ কোড ({matchTagNumber}), আপনার গেম UID এবং প্রমাণসহ অফিশিয়াল টেলিগ্রাম সাপোর্টে জানান।
              </li>
              <li>
                <strong>৩. চূড়ান্ত সিদ্ধান্ত (Final Verdict):</strong> রুম হোস্ট ও অ্যাডমিন টিম কাস্টম রুম লগ যাচাই করে ৫–২০ মিনিটের মধ্যে প্রাইজমানি বা রিফান্ড নিষ্পত্তি করবেন। অ্যাডমিনের সিদ্ধান্তই চূড়ান্ত।
              </li>
            </ol>
          </div>

          {onOpenRules && (
            <button
              type="button"
              onClick={() => onOpenRules(currentMatch)}
              className="w-full py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold font-rajdhani flex items-center justify-center gap-2 cursor-pointer transition shadow-md"
            >
              <BookOpen className="w-4 h-4 text-amber-400" />
              <span>সম্পূর্ণ টুর্নামেন্ট রুলস শীট দেখুন (View Full Rules Sheet)</span>
            </button>
          )}
        </div>

        {/* Registered Participants Section matching Video 2 (00:18 - 00:19) */}
        <div className="pt-2">
          <div className="border-b border-slate-300 dark:border-slate-800 pb-2 text-center">
            <h3 className="text-base sm:text-lg font-serif italic font-bold text-slate-900 dark:text-white">
              Registered Participants
            </h3>
          </div>

          {(currentMatch.joinedPlayers?.length || 0) === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 font-bengali text-center py-6 border-b border-slate-200 dark:border-slate-800">
              এখনো কোনো প্লেয়ার জয়েন করেননি। প্রথম প্লেয়ার হিসেবে জয়েন করুন!
            </p>
          ) : (
            <div className="divide-y divide-slate-300 dark:divide-slate-800">
              {currentMatch.joinedPlayers?.map((player, idx) => (
                <div
                  key={player.username || idx}
                  className="py-3 px-1 flex items-center justify-between text-sm font-extrabold text-slate-950 dark:text-slate-100"
                >
                  <span>
                    {idx + 1} {player.ign}
                  </span>
                  {player.slot && (
                    <span className="text-xs font-mono text-slate-400 font-normal">
                      #{player.slot}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Sticky Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-white dark:bg-slate-900/95 dark:border-slate-800 backdrop-blur-md border-t border-slate-200 p-3 shadow-lg max-w-md mx-auto">
        {(() => {
          const isPendingAuto = Boolean(
            currentMatch.publishMode === 'auto' &&
              currentMatch.publishAt &&
              Date.now() < currentMatch.publishAt
          );
          if (isUserJoined) {
            return (
              <button
                type="button"
                onClick={() => setShowRoomModal(true)}
                className="w-full py-3.5 px-4 bg-[#0088cc] hover:bg-[#0284c7] text-white font-black font-['Rajdhani',sans-serif] text-base rounded-2xl shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-5 h-5" />
                <span>
                  JOINED (SLOT #{userJoinedInfo?.slot}) — VIEW ROOM DETAILS
                </span>
              </button>
            );
          }
          if (isPendingAuto) {
            const hoursLeft = Math.max(
              1,
              Math.ceil((currentMatch.publishAt! - Date.now()) / (1000 * 60 * 60))
            );
            return (
              <button
                type="button"
                disabled
                className="w-full py-3.5 px-4 bg-amber-700/90 text-amber-100 font-black font-['Rajdhani',sans-serif] text-base rounded-2xl cursor-not-allowed flex items-center justify-center gap-2 shadow-md"
              >
                <Clock className="w-5 h-5 text-amber-300" />
                <span>JOINING OPENS IN {hoursLeft} HOURS</span>
              </button>
            );
          }
          if (isFull) {
            return (
              <button
                type="button"
                disabled
                className="w-full py-3.5 px-4 bg-[#ef5350] text-white font-black font-['Rajdhani',sans-serif] text-base rounded-2xl cursor-not-allowed flex items-center justify-center gap-2"
              >
                <span>MATCH FULL</span>
              </button>
            );
          }
          return (
            <button
              type="button"
              onClick={() => onJoinMatch(currentMatch)}
              className="w-full py-3.5 px-4 bg-gradient-to-r from-blue-900 via-indigo-900 to-blue-900 hover:from-blue-800 hover:to-indigo-800 text-white font-black font-['Rajdhani',sans-serif] text-base rounded-2xl shadow-lg flex items-center justify-center gap-2 cursor-pointer active:scale-98 transition"
            >
              <Swords className="w-5 h-5 text-amber-400" />
              <span>
                JOIN MATCH NOW ({currentMatch.entryFee > 0 ? `${currentMatch.entryFee} TK` : 'FREE'})
              </span>
            </button>
          );
        })()}
      </div>

      {showRoomModal && (
        <RoomDetailsModal
          match={currentMatch}
          user={user}
          onClose={() => setShowRoomModal(false)}
          onRefresh={onRefresh}
        />
      )}

      {showEvidenceModal && (
        <TournamentEvidenceModal
          isOpen={showEvidenceModal}
          onClose={() => setShowEvidenceModal(false)}
          match={currentMatch}
          user={user}
          settings={settings}
          onEvidenceSubmitted={onRefresh}
        />
      )}
    </div>
  );
};

