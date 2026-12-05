import React, { useState, useEffect, useCallback } from 'react';
import {
  Copy,
  Check,
  Swords,
  Key,
  Clock,
  XCircle,
  Sparkles,
  Upload,
  FileImage,
  FileVideo,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { Match, User, AppSettings, TournamentEvidenceSubmission } from '../types';
import { TournamentEvidenceModal } from './TournamentEvidenceModal';
import { fetchMatchEvidence } from '../api';
import { getMatchLifecycleInfo, formatCountdownMs } from '../utils/matchUtils';

interface MyMatchesScreenProps {
  matches: Match[];
  user: User;
  settings?: AppSettings;
  onBrowseMatches: () => void;
  onLeaveMatch?: (matchId: string) => void;
  onRefresh?: () => Promise<void> | void;
}

export const MyMatchesScreen: React.FC<MyMatchesScreenProps> = ({
  matches,
  user,
  settings,
  onBrowseMatches,
  onLeaveMatch,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<'upcoming' | 'completed'>('upcoming');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [evidenceModalMatch, setEvidenceModalMatch] = useState<Match | null>(null);
  const [evidenceFilter, setEvidenceFilter] = useState<'image' | 'video' | null>(null);
  const [now, setNow] = useState(Date.now());
  const [mySubmissionsByMatch, setMySubmissionsByMatch] = useState<
    Record<string, TournamentEvidenceSubmission[]>
  >({});

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const isParticipantInMatch = useCallback(
    (m: Match) =>
      Boolean(
        (m.joinedPlayers &&
          m.joinedPlayers.some(
            (p) =>
              (p.userId && user.id && p.userId === user.id) ||
              (p.username && user.username && p.username === user.username) ||
              (p.uid && user.freeFireUid && p.uid === user.freeFireUid)
          )) ||
          (m.results &&
            m.results.some(
              (r) =>
                (user.freeFireIgn && r.ign === user.freeFireIgn) ||
                (user.freeFireUid && r.uid === user.freeFireUid)
            ))
      ),
    [user.id, user.username, user.freeFireIgn, user.freeFireUid]
  );

  // Filter matches user has joined
  const myMatches = matches.filter(isParticipantInMatch);

  const upcomingMatches = myMatches.filter((m) => {
    const lc = getMatchLifecycleInfo(m, settings, now);
    return !lc.isCompleted;
  });
  const completedMatches = myMatches.filter((m) => {
    const lc = getMatchLifecycleInfo(m, settings, now);
    return lc.isCompleted;
  });

  const loadSubmissionsForMatches = useCallback(async () => {
    const relevantIds = myMatches
      .filter((m) => {
        const lc = getMatchLifecycleInfo(m, settings, Date.now());
        return lc.isStarted || lc.isResultSubmissionOpen || lc.isCompleted;
      })
      .map((m) => m.id);

    if (relevantIds.length === 0) return;

    const entries = await Promise.all(
      relevantIds.map(async (matchId) => {
        const res = await fetchMatchEvidence(matchId);
        return [matchId, res.success && Array.isArray(res.submissions) ? res.submissions : []] as const;
      })
    );

    setMySubmissionsByMatch((prev) => {
      const next = { ...prev };
      for (const [id, subs] of entries) {
        next[id] = subs;
      }
      return next;
    });
  }, [myMatches.map((m) => `${m.id}:${m.matchLifecycleStatus || m.status}`).join(','), settings]);

  useEffect(() => {
    loadSubmissionsForMatches();
  }, [loadSubmissionsForMatches]);

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(label);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const openEvidenceModal = (match: Match, filter: 'image' | 'video' | null = null) => {
    setEvidenceFilter(filter);
    setEvidenceModalMatch(match);
  };

  const getSubmissionStatusLabel = (status: TournamentEvidenceSubmission['status']) => {
    switch (status) {
      case 'ADMIN_APPROVED':
      case 'APPROVED':
        return { label: 'Admin Approved', cls: 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 border-emerald-500/40' };
      case 'FINALIZED':
        return { label: 'Finalized', cls: 'bg-purple-500/20 text-purple-600 dark:text-purple-300 border-purple-500/40' };
      case 'NEEDS_MORE_EVIDENCE':
      case 'MORE_EVIDENCE_REQUIRED':
        return { label: 'More Evidence Required', cls: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40' };
      case 'NEEDS_ADMIN_REVIEW':
        return { label: 'Pending Admin Review', cls: 'bg-blue-500/20 text-blue-700 dark:text-blue-300 border-blue-500/40' };
      case 'PROVISIONAL_RESULT':
        return { label: 'AI Provisional (Awaiting Admin)', cls: 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border-indigo-500/40' };
      case 'REJECTED':
        return { label: 'Rejected', cls: 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/40' };
      case 'DISPUTED':
        return { label: 'Disputed', cls: 'bg-purple-500/20 text-purple-700 dark:text-purple-300 border-purple-500/40' };
      default:
        return { label: 'AI Checking...', cls: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40' };
    }
  };

  const displayedList = activeTab === 'upcoming' ? upcomingMatches : completedMatches;

  return (
    <div className="w-full bg-[#f8fafc] dark:bg-[#0b0f19] min-h-screen pb-16 text-slate-800 dark:text-slate-100 select-none">
      {/* Top Header */}
      <div className="bg-white dark:bg-slate-900/95 dark:border-slate-800 backdrop-blur-md border-b border-slate-200 px-4 py-3 sticky top-0 z-20 shadow-xs">
        <div className="max-w-md mx-auto flex items-center justify-between">
          <h1 className="font-['Rajdhani',sans-serif] font-black text-xl text-slate-900 dark:text-white uppercase tracking-tight">
            My Matches
          </h1>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                loadSubmissionsForMatches();
                onRefresh?.();
              }}
              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              title="Refresh Status"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <span className="bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 text-xs font-bold px-3 py-1 rounded-full font-mono">
              {myMatches.length} Joined
            </span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-3.5 pt-3 flex gap-2 max-w-md mx-auto">
        <button
          onClick={() => setActiveTab('upcoming')}
          className={`flex-1 py-2 rounded-xl text-xs font-bold font-['Rajdhani',sans-serif] uppercase tracking-wider transition cursor-pointer ${
            activeTab === 'upcoming'
              ? 'bg-slate-900 dark:bg-purple-600 text-white shadow-xs'
              : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
          }`}
        >
          Active / Upcoming ({upcomingMatches.length})
        </button>
        <button
          onClick={() => setActiveTab('completed')}
          className={`flex-1 py-2 rounded-xl text-xs font-bold font-['Rajdhani',sans-serif] uppercase tracking-wider transition cursor-pointer ${
            activeTab === 'completed'
              ? 'bg-slate-900 dark:bg-purple-600 text-white shadow-xs'
              : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
          }`}
        >
          Completed / Results ({completedMatches.length})
        </button>
      </div>

      {/* Content */}
      <div className="px-3.5 mt-3 space-y-4 max-w-md mx-auto">
        {displayedList.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 mt-4 shadow-sm">
            <Swords className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="font-['Rajdhani',sans-serif] text-xl font-bold text-slate-700 dark:text-slate-200">
              No {activeTab} matches found
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1 mb-4">
              Join a Free Fire tournament lobby to compete and win prizes!
            </p>
            <button
              onClick={onBrowseMatches}
              className="px-5 py-2.5 bg-slate-900 dark:bg-purple-600 hover:bg-slate-800 dark:hover:bg-purple-500 text-white font-bold text-xs rounded-xl font-['Rajdhani',sans-serif] uppercase tracking-wider shadow-sm cursor-pointer"
            >
              Browse Tournaments
            </button>
          </div>
        ) : (
          displayedList.map((match) => {
            const userSlot =
              match.joinedPlayers?.find(
                (p) =>
                  (p.userId && user.id && p.userId === user.id) ||
                  (p.username && user.username && p.username === user.username) ||
                  (p.uid && user.freeFireUid && p.uid === user.freeFireUid)
              )?.slot || 1;
            const hasRoomId = Boolean(match.roomId && match.roomPass);
            const lifecycle = getMatchLifecycleInfo(match, settings, now);
            const matchSubs = mySubmissionsByMatch[match.id] || [];
            const latestSub = matchSubs.length > 0 ? matchSubs[matchSubs.length - 1] : null;
            const latestSubMeta = latestSub ? getSubmissionStatusLabel(latestSub.status) : null;
            const adminRequestedMore = Boolean(
              latestSub &&
                (latestSub.status === 'NEEDS_MORE_EVIDENCE' ||
                  latestSub.status === 'MORE_EVIDENCE_REQUIRED')
            );

            return (
              <div
                key={match.id}
                id={`my-match-${match.id}`}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-sm overflow-hidden"
              >
                <div className="p-4">
                  {/* Top line with category & time */}
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] bg-slate-900 text-amber-300 font-black px-2.5 py-0.5 rounded font-['Rajdhani',sans-serif] uppercase">
                      {match.categoryLabel || 'Lone Wolf'}
                    </span>
                    <span className="text-sm font-bold text-red-600 font-['Rajdhani',sans-serif]">
                      {match.scheduleTime}
                    </span>
                  </div>

                  <h3 className="font-['Rajdhani',sans-serif] text-xl font-black text-slate-900 dark:text-white leading-tight">
                    {match.title}
                  </h3>

                  {/* Slot & Specs Row */}
                  <div className="grid grid-cols-4 gap-2 text-center my-3 p-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs">
                    <div>
                      <span className="text-[10px] text-slate-400 dark:text-slate-400 block font-['Rajdhani',sans-serif] uppercase font-bold">
                        My Slot
                      </span>
                      <span className="font-mono font-extrabold text-indigo-600 dark:text-indigo-400 text-sm">#{userSlot}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 dark:text-slate-400 block font-['Rajdhani',sans-serif] uppercase font-bold">
                        Map
                      </span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">{match.map}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 dark:text-slate-400 block font-['Rajdhani',sans-serif] uppercase font-bold">
                        Total Prize
                      </span>
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">৳{match.totalPrizePool && match.totalPrizePool > 0 ? match.totalPrizePool : match.winPrize}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 dark:text-slate-400 block font-['Rajdhani',sans-serif] uppercase font-bold">
                        Per Kill
                      </span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">৳{match.perKill}</span>
                    </div>
                  </div>

                  {/* Cancel / Leave Match button ONLY if match has NOT started yet */}
                  {lifecycle.isUpcoming && onLeaveMatch && (
                    <div className="mb-3">
                      <button
                        onClick={() => onLeaveMatch(match.id)}
                        className="w-full py-2 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-xs font-['Rajdhani',sans-serif] rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <XCircle className="w-4 h-4 text-rose-600" />
                        <span>ম্যাচ বাতিল করুন (বাতিল করলে ফি ফেরত পাবেন)</span>
                      </button>
                    </div>
                  )}

                  {/* Room Credentials Card */}
                  {hasRoomId ? (
                    <div className="bg-gradient-to-r from-indigo-950 via-slate-900 to-indigo-950 rounded-xl p-3 text-white border border-indigo-500/40 space-y-2">
                      <div className="flex items-center justify-between text-xs text-amber-400 font-bold font-['Rajdhani',sans-serif] uppercase tracking-wider">
                        <span className="flex items-center gap-1">
                          <Key className="w-3.5 h-3.5" /> CUSTOM ROOM DETAILS
                        </span>
                        <span className="text-[10px] bg-emerald-500/30 text-emerald-300 px-2 py-0.5 rounded border border-emerald-400/40 font-mono">
                          LIVE NOW
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        {/* Room ID */}
                        <div className="bg-black/40 p-2.5 rounded-lg border border-white/10 flex items-center justify-between">
                          <div>
                            <span className="text-[10px] text-slate-400 block font-['Rajdhani',sans-serif]">
                              ROOM ID
                            </span>
                            <span className="font-mono font-bold text-base text-cyan-300">{match.roomId}</span>
                          </div>
                          <button
                            onClick={() => handleCopy(match.roomId || '', `room-${match.id}`)}
                            className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                            title="Copy Room ID"
                          >
                            {copiedId === `room-${match.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>

                        {/* Room Password */}
                        <div className="bg-black/40 p-2.5 rounded-lg border border-white/10 flex items-center justify-between">
                          <div>
                            <span className="text-[10px] text-slate-400 block font-['Rajdhani',sans-serif]">
                              PASSWORD
                            </span>
                            <span className="font-mono font-bold text-base text-amber-300">{match.roomPass}</span>
                          </div>
                          <button
                            onClick={() => handleCopy(match.roomPass || '', `pass-${match.id}`)}
                            className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                            title="Copy Password"
                          >
                            {copiedId === `pass-${match.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-300 font-bengali">
                        👉 ফ্রি ফায়ারে Custom Room অপশনে গিয়ে Room ID ও Password দিয়ে জয়েন করে আপনার নির্দিষ্ট{' '}
                        <span className="text-amber-300 font-bold">Slot #{userSlot}</span> এ বসুন।
                      </p>
                    </div>
                  ) : (
                    <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-900/60 rounded-xl p-2.5 text-xs text-amber-900 dark:text-amber-200 font-bengali flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>রুম আইডি ও পাসওয়ার্ড ম্যাচ শুরুর ১০ মিনিট আগে এখানে অটো আপডেট হবে।</span>
                    </div>
                  )}

                  {/* Completed result check if available */}
                  {lifecycle.isCompleted && match.results && (
                    <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300 font-['Rajdhani',sans-serif] block mb-1">
                        🏁 MATCH RESULT:
                      </span>
                      <div className="space-y-1">
                        {match.results.map((res) => (
                          <div
                            key={res.rank}
                            className="flex items-center justify-between p-1.5 bg-slate-50 dark:bg-slate-800/80 rounded-lg text-xs"
                          >
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              #{res.rank} {res.ign}
                            </span>
                            <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                              {res.kills} Kills (+৳{res.prize})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Lifecycle Timer & Result Submission / AI Verification Section */}
                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                    {lifecycle.isCancelled ? (
                      <div className="p-2.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-xl text-xs text-rose-800 dark:text-rose-300 font-bengali flex items-center gap-2">
                        <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                        <span>এই টুর্নামেন্টটি বাতিল করা হয়েছে। প্রমাণ জমা নেওয়ার সুবিধা বন্ধ আছে।</span>
                      </div>
                    ) : lifecycle.phase === 'STARTED' ? (
                      <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800/70 rounded-xl space-y-1.5 font-bengali">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                            <Clock className="w-4 h-4 animate-pulse shrink-0" />
                            <span>🚨 MATCH STARTED (ম্যাচ চলছে)</span>
                          </span>
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-900 text-amber-300">
                            {lifecycle.resolvedDuration.durationMinutes}m (আনুমানিক)
                          </span>
                        </div>
                        <p className="text-xs font-bold text-rose-900 dark:text-rose-200">
                          ⏱️ ম্যাচ শেষ হতে আনুমানিক সময় বাকি:{' '}
                          <span className="font-mono text-sm">
                            {lifecycle.estimatedEndAt && lifecycle.remainingGameplayMs > 0
                              ? formatCountdownMs(lifecycle.remainingGameplayMs)
                              : 'গণনা হচ্ছে...'}
                          </span>
                        </p>
                        <p className="text-[11px] text-rose-800/85 dark:text-rose-300/85">
                          আনুমানিক গেমপ্লে সময় শেষ হলে এখানে সরাসরি Screenshot ও Video আপলোড অপশন চালু হবে।
                        </p>
                      </div>
                    ) : (lifecycle.isResultSubmissionOpen || adminRequestedMore) ? (
                      <div className="space-y-2">
                        <div
                          className={`p-2.5 rounded-xl border text-xs font-bengali flex items-center justify-between gap-2 ${
                            lifecycle.isDeadlineExpired && !adminRequestedMore
                              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
                              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span className="font-bold">
                              {adminRequestedMore
                                ? '⚠️ এডমিন অতিরিক্ত প্রমাণ চেয়েছেন'
                                : lifecycle.isDeadlineExpired
                                ? '⏳ প্রমাণ জমা দেওয়ার সময় শেষ'
                                : '📤 ফলাফল ও প্রমাণ জমা চলছে'}
                            </span>
                          </div>
                          {lifecycle.evidenceDeadlineAt && !lifecycle.isDeadlineExpired && (
                            <span className="font-mono font-bold text-[11px] shrink-0">
                              ⏳ {formatCountdownMs(lifecycle.remainingDeadlineMs)}
                            </span>
                          )}
                        </div>

                        {(!lifecycle.isDeadlineExpired || adminRequestedMore) && (
                          <>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => openEvidenceModal(match, 'image')}
                                className="py-2 px-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-amber-300 border border-slate-700 font-bold text-xs font-['Rajdhani',sans-serif] flex items-center justify-center gap-1.5 cursor-pointer transition"
                              >
                                <FileImage className="w-3.5 h-3.5" />
                                <span>Upload Screenshot</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEvidenceModal(match, 'video')}
                                className="py-2 px-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-indigo-300 border border-slate-700 font-bold text-xs font-['Rajdhani',sans-serif] flex items-center justify-center gap-1.5 cursor-pointer transition"
                              >
                                <FileVideo className="w-3.5 h-3.5" />
                                <span>Upload Video</span>
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => openEvidenceModal(match, null)}
                              className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs font-['Rajdhani',sans-serif] uppercase tracking-wider flex items-center justify-center gap-2 shadow-md shadow-amber-500/20 transition cursor-pointer"
                            >
                              <Sparkles className="w-4 h-4 text-slate-950 fill-current" />
                              <span>Submit Match Result (প্রমাণ ও দাবি জমা দিন)</span>
                            </button>
                          </>
                        )}
                      </div>
                    ) : lifecycle.isCompleted ? (
                      <div className="p-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-600 dark:text-slate-300 font-bengali flex items-center justify-between gap-2">
                        <span>🏁 ফলাফল চূড়ান্ত হয়েছে।</span>
                        <button
                          type="button"
                          onClick={() => openEvidenceModal(match, null)}
                          className="text-amber-600 dark:text-amber-400 font-bold hover:underline cursor-pointer shrink-0"
                        >
                          জমাকৃত প্রমাণ দেখুন
                        </button>
                      </div>
                    ) : (
                      <div className="p-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-xl text-xs text-slate-600 dark:text-slate-400 font-bengali flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                          <span>
                            ম্যাচ শুরু ও আনুমানিক সময়কাল ({lifecycle.resolvedDuration.durationMinutes} মিনিট) শেষ হলে প্রমাণ জমা দেওয়া যাবে।
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Latest Evidence Submission Receipt & Live Status Badge */}
                    {latestSub && latestSubMeta && (
                      <div className="bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200">
                            Ref: <span className="text-amber-600 dark:text-amber-400">{latestSub.referenceId || latestSub.id}</span>
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border font-mono ${latestSubMeta.cls}`}>
                            {latestSubMeta.label}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                          <span>সংযুক্ত ফাইল: {latestSub.files?.length || 0} টি</span>
                          <button
                            type="button"
                            onClick={() => openEvidenceModal(match, null)}
                            className="text-indigo-600 dark:text-indigo-400 font-bold hover:underline cursor-pointer"
                          >
                            বিস্তারিত দেখুন →
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {evidenceModalMatch && (
        <TournamentEvidenceModal
          isOpen={Boolean(evidenceModalMatch)}
          onClose={() => {
            setEvidenceModalMatch(null);
            setEvidenceFilter(null);
          }}
          match={evidenceModalMatch}
          user={user}
          settings={settings}
          initialMediaFilter={evidenceFilter}
          onEvidenceSubmitted={() => {
            loadSubmissionsForMatches();
            onRefresh?.();
          }}
        />
      )}
    </div>
  );
};

