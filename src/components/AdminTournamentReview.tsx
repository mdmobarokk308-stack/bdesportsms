import React, { useState, useEffect } from 'react';
import {
  ShieldAlert,
  Sparkles,
  Trophy,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Eye,
  FileCheck,
  Award,
  Lock,
  Unlock,
  History,
  Sliders,
  Users,
  Search,
  Clock,
  X,
  Ban,
  RotateCcw,
} from 'lucide-react';
import {
  Match,
  AppSettings,
  TournamentRulesSnapshot,
  TournamentEvidenceSubmission,
  TournamentAuditLog,
  PositionPrize,
} from '../types';
import {
  fetchMatchRulesSnapshot,
  updateMatchRulesSnapshot,
  fetchMatchEvidence,
  reviewMatchEvidence,
  finalizeMatchResults,
  distributeMatchPrizes,
  fetchTournamentAuditLogs,
  getAdminToken,
  disqualifyMatchPlayer,
  removeMatchDisqualification,
  cancelMatchAdmin,
  refundCancelledMatchPlayers,
} from '../api';
import { getMatchLifecycleInfo, formatCountdownMs } from '../utils/matchUtils';

interface AdminTournamentReviewProps {
  matches: Match[];
  settings?: AppSettings;
  onRefreshMatches?: () => void;
}

export const AdminTournamentReview: React.FC<AdminTournamentReviewProps> = ({
  matches,
  settings,
  onRefreshMatches,
}) => {
  const [selectedMatchId, setSelectedMatchId] = useState<string>(matches[0]?.id || '');
  const [activeSubTab, setActiveSubTab] = useState<'submissions' | 'rules' | 'finalize' | 'audit'>('submissions');
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [previewImage, setPreviewImage] = useState<{ url: string; name: string } | null>(null);

  // Data states
  const [rulesSnapshot, setRulesSnapshot] = useState<TournamentRulesSnapshot | null>(null);
  const [submissions, setSubmissions] = useState<TournamentEvidenceSubmission[]>([]);
  const [auditLogs, setAuditLogs] = useState<TournamentAuditLog[]>([]);

  // Selected Submission for Review Modal
  const [activeSubmission, setActiveSubmission] = useState<TournamentEvidenceSubmission | null>(null);
  const [reviewDecision, setReviewDecision] = useState<
    'APPROVE' | 'CORRECT' | 'REQUEST_MORE_EVIDENCE' | 'REJECT' | 'DISQUALIFY_AFTER_MANUAL_REVIEW'
  >('APPROVE');
  const [reviewNotes, setReviewNotes] = useState('');
  const [overrideRank, setOverrideRank] = useState<string>('');
  const [overrideKills, setOverrideKills] = useState<string>('');

  // Player Search & Prize Disqualification States
  const [playerSearchQuery, setPlayerSearchQuery] = useState('');
  const [disqualifyInput, setDisqualifyInput] = useState('');
  const [disqualifyReason, setDisqualifyReason] = useState('হ্যাক / রুলস অমান্য (Rule Violation)');

  // Local immediate match overrides after Refund & Cancel so UI status updates instantaneously
  const [matchOverrides, setMatchOverrides] = useState<Record<string, Match>>({});
  const [cancellingMatchId, setCancellingMatchId] = useState<string | null>(null);

  const effectiveMatches = (matches || []).map((m) => {
    const ov = matchOverrides[m.id];
    if (!ov) return m;
    if (
      m.status === ov.status &&
      (m.cancelledRefunds?.length || 0) >= (ov.cancelledRefunds?.length || 0)
    ) {
      return m;
    }
    return ov;
  });

  const currentMatch = (effectiveMatches.length > 0)
    ? (effectiveMatches.find((m) => m.id === selectedMatchId) || effectiveMatches[0])
    : null;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (selectedMatchId) {
      loadMatchData();
    }
  }, [selectedMatchId]);

  if (!matches || matches.length === 0) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-slate-400 space-y-3 font-bengali">
        <ShieldAlert className="w-12 h-12 text-amber-500/60 mx-auto" />
        <h3 className="font-['Rajdhani',sans-serif] font-black text-lg text-white">
          কোনো টুর্নামেন্ট বা ম্যাচ পাওয়া যায়নি
        </h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          ফলাফল অ্যানালাইসিস এবং এআই রেফারি ফিচার ব্যবহার করতে আগে <strong>Manage Matches</strong> ট্যাব থেকে নতুন টুর্নামেন্ট তৈরি করুন।
        </p>
      </div>
    );
  }

  const loadMatchData = async () => {
    if (!selectedMatchId) return;
    setLoading(true);
    setStatusMessage(null);
    try {
      const [rules, evRes, logsRes] = await Promise.all([
        fetchMatchRulesSnapshot(selectedMatchId),
        fetchMatchEvidence(selectedMatchId),
        fetchTournamentAuditLogs(selectedMatchId),
      ]);

      if (rules) setRulesSnapshot(rules);
      if (evRes.success && evRes.submissions) setSubmissions(evRes.submissions);
      if (logsRes.success && logsRes.logs) setAuditLogs(logsRes.logs);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'ডাটা লোড করতে ব্যর্থ হয়েছে' });
    } finally {
      setLoading(false);
    }
  };

  const handleReviewSubmit = async () => {
    if (!activeSubmission) return;
    if (reviewDecision !== 'APPROVE' && !reviewNotes.trim()) {
      setStatusMessage({
        type: 'error',
        text: 'ফলাফল সংশোধন, অতিরিক্ত প্রমাণ তলব, বাতিল অথবা ডিসকোয়ালিফাই করার জন্য সুনির্দিষ্ট কারণ (Reason / Notes) প্রদান করা বাধ্যতামূলক।',
      });
      return;
    }
    setActionLoading(true);
    try {
      const res = await reviewMatchEvidence(selectedMatchId, activeSubmission.id, {
        decision: reviewDecision,
        notes: reviewNotes,
        overrideRank: overrideRank !== '' ? Number(overrideRank) : undefined,
        overrideKills: overrideKills !== '' ? Number(overrideKills) : undefined,
      });

      if (res.success && res.submission) {
        setStatusMessage({ type: 'success', text: `সিদ্ধান্ত সংরক্ষণ করা হয়েছে: ${reviewDecision}` });
        setActiveSubmission(null);
        loadMatchData();
        if (onRefreshMatches) onRefreshMatches();
      } else {
        setStatusMessage({ type: 'error', text: res.error || 'রিভিউ সংরক্ষণ ব্যর্থ হয়েছে' });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const handleFinalizeResults = async () => {
    setActionLoading(true);
    try {
      const res = await finalizeMatchResults(selectedMatchId);
      if (res.success) {
        setStatusMessage({ type: 'success', text: 'ফলাফল সফলভাবে চূড়ান্ত ও সংরক্ষণ করা হয়েছে!' });
        loadMatchData();
        if (onRefreshMatches) onRefreshMatches();
      } else {
        setStatusMessage({ type: 'error', text: res.error || 'ফলাফল ফাইনাল করতে ব্যর্থ হয়েছে' });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const handleDistributePrizes = async () => {
    setActionLoading(true);
    try {
      const res = await distributeMatchPrizes(selectedMatchId);
      if (res.success) {
        setStatusMessage({ type: 'success', text: 'বিজয়ীদের ওয়ালেটে প্রাইজমানি সফলভাবে জমা দেওয়া হয়েছে!' });
        loadMatchData();
        if (onRefreshMatches) onRefreshMatches();
      } else {
        setStatusMessage({ type: 'error', text: res.error || 'প্রাইজ বিতরণ ব্যর্থ হয়েছে' });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const handleRulesUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rulesSnapshot) return;
    setActionLoading(true);
    try {
      const res = await updateMatchRulesSnapshot(selectedMatchId, rulesSnapshot);
      if (res.success) {
        setStatusMessage({ type: 'success', text: 'রুলস স্ন্যাপশট সফলভাবে আপডেট হয়েছে!' });
        loadMatchData();
      } else {
        setStatusMessage({ type: 'error', text: res.error || 'রুলস আপডেট ব্যর্থ হয়েছে' });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const isPlayerDisqualified = (ign?: string, uid?: string, username?: string, userId?: string) => {
    const disqList = currentMatch?.disqualifiedPlayers || [];
    const norm = (v?: string) => String(v || '').trim().toLowerCase();
    return disqList.find(
      (dq) =>
        (userId && dq.userId && dq.userId === userId) ||
        (uid && dq.uid && norm(dq.uid) === norm(uid)) ||
        (ign && dq.ign && norm(dq.ign) === norm(ign)) ||
        (username && dq.username && norm(dq.username) === norm(username)) ||
        (dq.key &&
          ((ign && dq.key === norm(ign)) ||
            (uid && dq.key === norm(uid)) ||
            (username && dq.key === norm(username))))
    );
  };

  const handleDisqualifyPlayer = async (target?: {
    query?: string;
    userId?: string;
    username?: string;
    ign?: string;
    uid?: string;
  }) => {
    if (!selectedMatchId) return;
    const reasonText = disqualifyReason.trim();
    if (!reasonText) {
      setStatusMessage({ type: 'error', text: 'প্রাইজমানি বাতিলের কারণ লিখুন (যেমন: Hack / Rule Violation)।' });
      return;
    }
    const payload = target || { query: disqualifyInput.trim() };
    const hasIdentifier = Boolean(payload.query || payload.ign || payload.uid || payload.username || payload.userId);
    if (!hasIdentifier) {
      setStatusMessage({ type: 'error', text: 'প্লেয়ারের নাম (IGN), UID বা Username লিখুন অথবা তালিকা থেকে সিলেক্ট করুন।' });
      return;
    }

    setActionLoading(true);
    try {
      const res = await disqualifyMatchPlayer(selectedMatchId, {
        ...payload,
        reason: reasonText,
      });
      if (res.success) {
        setStatusMessage({
          type: 'success',
          text: `🚫 "${res.disqualifiedPlayer?.ign || payload.ign || payload.query}"-এর প্রাইজমানি বাতিল (৳0) করা হয়েছে।`,
        });
        if (!target) setDisqualifyInput('');
        await loadMatchData();
        if (onRefreshMatches) onRefreshMatches();
      } else {
        setStatusMessage({ type: 'error', text: res.error || 'প্লেয়ার ডিসকোয়ালিফাই করতে ব্যর্থ হয়েছে।' });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'ডিসকোয়ালিফাই করতে ত্রুটি হয়েছে।' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleRefundAndCancelMatch = async (targetMatch: Match) => {
    if (!targetMatch || targetMatch.status === 'cancelled' || targetMatch.prizeDistributed) return;
    setCancellingMatchId(targetMatch.id);
    setActionLoading(true);
    setStatusMessage(null);
    try {
      const res = await cancelMatchAdmin(targetMatch.id, {
        reason: 'Admin Cancelled & Refunded via Tournament Review',
        refundImmediately: true,
      });
      if (res.success && res.match) {
        setMatchOverrides((prev) => ({ ...prev, [targetMatch.id]: res.match! }));
        setSelectedMatchId(targetMatch.id);
        const items = res.refundedItems || [];
        const totalRefunded = items.reduce((acc: number, item: any) => acc + (Number(item.amount) || 0), 0);
        setStatusMessage({
          type: 'success',
          text:
            items.length > 0
              ? `❌ ম্যাচ "${targetMatch.title}" বাতিল (cancelled) করা হয়েছে এবং ${items.length} জন প্লেয়ারের ওয়ালেটে মোট ৳${totalRefunded} এন্ট্রি ফি রিফান্ড লেজার সম্পন্ন হয়েছে!`
              : `❌ ম্যাচ "${targetMatch.title}" বাতিল (cancelled) করা হয়েছে।`,
        });
        await loadMatchData();
        if (onRefreshMatches) await onRefreshMatches();
      } else {
        setStatusMessage({
          type: 'error',
          text: res.error || 'ম্যাচ বাতিল ও রিফান্ড করতে ব্যর্থ হয়েছে।',
        });
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'সার্ভার ত্রুটির কারণে রিফান্ড ও বাতিল করা যায়নি।',
      });
    } finally {
      setCancellingMatchId(null);
      setActionLoading(false);
    }
  };

  const handleRefundUnpaidCancelledMatch = async (targetMatch: Match) => {
    if (!targetMatch || targetMatch.status !== 'cancelled') return;
    setCancellingMatchId(targetMatch.id);
    setActionLoading(true);
    setStatusMessage(null);
    try {
      const res = await refundCancelledMatchPlayers(targetMatch.id, {
        refundAll: true,
        reason: targetMatch.cancelReason || 'Admin Cancelled & Refunded via Tournament Review',
      });
      if (res.success) {
        if (res.match) {
          setMatchOverrides((prev) => ({ ...prev, [targetMatch.id]: res.match! }));
        }
        const items = res.refundedItems || [];
        const totalRefunded = items.reduce((acc: number, item: any) => acc + (Number(item.amount) || 0), 0);
        setStatusMessage({
          type: 'success',
          text:
            items.length > 0
              ? `💰 ${items.length} জন প্লেয়ারের ওয়ালেটে মোট ৳${totalRefunded} এন্ট্রি ফি রিফান্ড সম্পন্ন হয়েছে!`
              : 'ℹ️ এই বাতিল ম্যাচের সকল পেইড প্লেয়ারকে ইতিমধ্যেই রিফান্ড দেওয়া হয়েছে।',
        });
        await loadMatchData();
        if (onRefreshMatches) await onRefreshMatches();
      } else {
        setStatusMessage({ type: 'error', text: res.error || 'রিফান্ড সম্পন্ন করা যায়নি।' });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'রিফান্ড করতে ত্রুটি হয়েছে।' });
    } finally {
      setCancellingMatchId(null);
      setActionLoading(false);
    }
  };

  const handleRemoveDisqualification = async (key: string) => {
    if (!selectedMatchId) return;
    setActionLoading(true);
    try {
      const res = await removeMatchDisqualification(selectedMatchId, key);
      if (res.success) {
        setStatusMessage({ type: 'success', text: '✅ ডিসকোয়ালিফিকেশন প্রত্যাহার করা হয়েছে।' });
        await loadMatchData();
        if (onRefreshMatches) onRefreshMatches();
      } else {
        setStatusMessage({ type: 'error', text: res.error || 'ডিসকোয়ালিফিকেশন বাতিল করা যায়নি।' });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'ত্রুটি হয়েছে।' });
    } finally {
      setActionLoading(false);
    }
  };

  const renderDisqualificationPanel = () => {
    if (!currentMatch) return null;
    const isLocked = Boolean(currentMatch.prizeDistributed);
    const disqList = currentMatch.disqualifiedPlayers || [];

    const rosterMap = new Map<
      string,
      { key: string; userId?: string; username: string; ign: string; uid: string; slot?: number }
    >();
    (currentMatch.joinedPlayers || []).forEach((jp) => {
      const k = String(jp.userId || jp.uid || jp.ign || jp.username || jp.slot).toLowerCase();
      if (!rosterMap.has(k)) {
        rosterMap.set(k, {
          key: k,
          userId: jp.userId,
          username: jp.username,
          ign: jp.ign,
          uid: jp.uid,
          slot: jp.slot,
        });
      }
    });
    submissions.forEach((sub) => {
      const k = String(sub.userId || sub.userUid || sub.userIgn || sub.username).toLowerCase();
      if (!rosterMap.has(k)) {
        rosterMap.set(k, {
          key: k,
          userId: sub.userId,
          username: sub.username,
          ign: sub.userIgn,
          uid: sub.userUid,
        });
      }
    });

    const q = playerSearchQuery.trim().toLowerCase();
    const filteredRoster = Array.from(rosterMap.values()).filter((p) => {
      if (!q) return true;
      return (
        p.ign.toLowerCase().includes(q) ||
        p.uid.toLowerCase().includes(q) ||
        p.username.toLowerCase().includes(q) ||
        (p.userId && p.userId.toLowerCase().includes(q))
      );
    });

    return (
      <div className="bg-rose-950/20 border border-rose-500/30 rounded-2xl p-4 space-y-3 font-bengali">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Ban className="w-4 h-4 text-rose-400 shrink-0" />
            <div>
              <h4 className="font-['Rajdhani',sans-serif] font-bold text-sm text-rose-300 uppercase tracking-wider">
                Player Search & Disqualify (হ্যাক / রুলস অমান্য করলে প্রাইজ বাতিল ৳0)
              </h4>
              <p className="text-[11px] text-slate-400">
                ম্যাচ শেষে এআই রেজাল্ট বা কিল অনুযায়ী জয়ী হলেও, এখানে প্লেয়ারের নাম/IGN/UID দিয়ে ডিসকোয়ালিফাই করলে তার প্রাইজমানি ও কিল প্রাইজ ৳0 হয়ে যাবে।
              </p>
            </div>
          </div>
          {disqList.length > 0 && (
            <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-full bg-rose-950 text-rose-300 border border-rose-500/40 shrink-0">
              🚫 বাতিলকৃত: {disqList.length} জন
            </span>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-400">কারণ:</span>
            {['হ্যাক / চিটিং (Hack Detected)', 'রুলস অমান্য (Rule Violation)', 'টিমিং / ফেক স্ক্রিনশট'].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={isLocked}
                onClick={() => setDisqualifyReason(preset)}
                className={`text-[10px] px-2 py-0.5 rounded-lg border transition cursor-pointer ${
                  disqualifyReason === preset
                    ? 'bg-rose-500/30 border-rose-400 text-rose-200 font-bold'
                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
          <input
            type="text"
            disabled={isLocked}
            value={disqualifyReason}
            onChange={(e) => setDisqualifyReason(e.target.value)}
            placeholder="প্রাইজ বাতিলের কারণ লিখুন..."
            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-400 disabled:opacity-50"
          />
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            disabled={isLocked}
            value={disqualifyInput}
            onChange={(e) => setDisqualifyInput(e.target.value)}
            placeholder="সরাসরি নাম / IGN / UID লিখে ক্লিক করুন..."
            className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-rose-400 disabled:opacity-50"
          />
          <button
            type="button"
            disabled={actionLoading || isLocked || !disqualifyInput.trim()}
            onClick={() => handleDisqualifyPlayer()}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
          >
            <Ban className="w-3.5 h-3.5" />
            <span>প্রাইজমানি কাটুন (৳0)</span>
          </button>
        </div>

        {rosterMap.size > 0 && (
          <div className="space-y-2 pt-1">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={playerSearchQuery}
                onChange={(e) => setPlayerSearchQuery(e.target.value)}
                placeholder="প্লেয়ার সার্চ করুন (IGN, UID বা Username)..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {filteredRoster.length === 0 ? (
                <p className="text-[11px] text-slate-500 text-center py-2">সার্চের সাথে কোনো প্লেয়ার মেলেনি।</p>
              ) : (
                filteredRoster.map((p) => {
                  const dq = isPlayerDisqualified(p.ign, p.uid, p.username, p.userId);
                  return (
                    <div
                      key={p.key}
                      className="flex items-center justify-between gap-2 bg-slate-950/90 border border-slate-800 rounded-xl px-3 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={`font-bold truncate ${dq ? 'line-through text-rose-300' : 'text-white'}`}>
                            {p.ign || p.username}
                          </span>
                          {p.slot && <span className="text-[10px] text-slate-500 font-mono">Slot #{p.slot}</span>}
                        </div>
                        <p className="text-[10px] text-slate-400 font-mono truncate">
                          User: {p.username} {p.uid ? `| UID: ${p.uid}` : ''}
                        </p>
                      </div>
                      {dq ? (
                        <span className="text-[10px] font-bold px-2 py-1 rounded-lg bg-rose-950 text-rose-300 border border-rose-500/40 shrink-0">
                          🚫 প্রাইজ বাতিল (৳0)
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={actionLoading || isLocked}
                          onClick={() =>
                            handleDisqualifyPlayer({
                              userId: p.userId,
                              username: p.username,
                              ign: p.ign,
                              uid: p.uid,
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          🚫 প্রাইজ বাতিল
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {disqList.length > 0 && (
          <div className="bg-slate-950/80 border border-rose-500/30 rounded-xl p-2.5 space-y-1.5">
            <span className="text-[11px] font-bold text-rose-300 block">
              🚫 এই ম্যাচে প্রাইজ বাতিলকৃত প্লেয়ার ({disqList.length}):
            </span>
            <div className="flex flex-wrap gap-2">
              {disqList.map((dq) => (
                <div
                  key={dq.key}
                  className="flex items-center gap-2 bg-rose-950/60 border border-rose-500/40 rounded-lg px-2.5 py-1 text-[11px]"
                >
                  <span className="text-white font-bold">{dq.ign || dq.username || dq.uid || dq.key}</span>
                  {dq.uid && <span className="text-slate-400 font-mono">({dq.uid})</span>}
                  <span className="text-rose-300">— {dq.reason} [৳0]</span>
                  {!isLocked && (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => handleRemoveDisqualification(dq.key)}
                      title="ফিরিয়ে আনুন (Undo)"
                      className="text-amber-300 hover:text-amber-200 font-bold flex items-center gap-0.5 cursor-pointer ml-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Undo</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5 text-slate-100 font-sans">
      {/* Top Header Card */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950/70 to-slate-900 border border-indigo-500/30 rounded-2xl p-4 shadow-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-['Rajdhani',sans-serif] font-black text-lg text-white">
              AI Tournament Referee & Result Finalization
            </h2>
            <p className="text-xs text-indigo-200/80 font-bengali">
              এআই স্ক্রিনশট অ্যানালাইসিস, এন্টি-চিট রিভিউ এবং ওয়ালেট প্রাইজ বিতরণ
            </p>
          </div>
        </div>

        {/* Match Selector & Quick Refund & Cancel */}
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <select
            value={selectedMatchId}
            onChange={(e) => setSelectedMatchId(e.target.value)}
            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500 w-full sm:w-64 font-medium"
          >
            {effectiveMatches.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title} ({m.status.toUpperCase()})
              </option>
            ))}
          </select>

          {currentMatch && currentMatch.status !== 'cancelled' && !currentMatch.prizeDistributed && (
            <button
              type="button"
              disabled={actionLoading}
              onClick={() => handleRefundAndCancelMatch(currentMatch)}
              className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-['Rajdhani',sans-serif] font-bold uppercase tracking-wider flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50 shrink-0"
              title="Mark match cancelled & refund entry fees to all joined participants"
            >
              <Ban className="w-3.5 h-3.5" />
              <span>{cancellingMatchId === currentMatch.id ? 'Refunding...' : 'Refund & Cancel'}</span>
            </button>
          )}

          {currentMatch?.status === 'cancelled' && (
            <span className="px-2.5 py-1.5 rounded-xl bg-rose-950 text-rose-300 border border-rose-500/40 text-[11px] font-mono font-bold shrink-0">
              CANCELLED
            </span>
          )}

          <button
            onClick={loadMatchData}
            disabled={loading}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Per-Match Roster & Refund & Cancel Quick Controls */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-3 space-y-2">
        <div className="flex items-center justify-between text-[11px] text-slate-400 px-1">
          <span className="font-['Rajdhani',sans-serif] font-bold uppercase tracking-wider text-slate-300">
            Matches in Tournament Review ({effectiveMatches.length})
          </span>
          <span className="font-bengali">যেকোনো ম্যাচ সিলেক্ট করুন অথবা সরাসরি Refund & Cancel করুন</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
          {effectiveMatches.map((m) => {
            const isSelected = currentMatch?.id === m.id;
            const isCancelled = m.status === 'cancelled';
            const joinedCount = (m.joinedPlayers || []).length;
            const refundedCount = (m.cancelledRefunds || []).length;

            return (
              <div
                key={m.id}
                onClick={() => setSelectedMatchId(m.id)}
                className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 cursor-pointer transition ${
                  isCancelled
                    ? 'bg-rose-950/25 border-rose-500/40'
                    : isSelected
                    ? 'bg-indigo-950/40 border-amber-500/60'
                    : 'bg-slate-950/80 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-xs text-white truncate">{m.title}</span>
                    <span
                      className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded uppercase ${
                        isCancelled
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                          : m.status === 'ongoing'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : m.status === 'completed'
                          ? 'bg-indigo-500/20 text-indigo-300'
                          : 'bg-sky-500/20 text-sky-300'
                      }`}
                    >
                      {m.status}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 font-mono mt-0.5 truncate">
                    {m.entryType} • Entry: ৳{m.entryFee} • Joined: {joinedCount}/{m.totalSlots}
                    {isCancelled && refundedCount > 0 ? ` • Refunded: ${refundedCount}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                  {!isCancelled && !m.prizeDistributed ? (
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => handleRefundAndCancelMatch(m)}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-['Rajdhani',sans-serif] font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Ban className="w-3 h-3" />
                      <span>{cancellingMatchId === m.id ? 'Processing...' : 'Refund & Cancel'}</span>
                    </button>
                  ) : isCancelled ? (
                    <>
                      <span className="text-[10px] font-mono font-bold px-2 py-1 rounded-lg bg-rose-950 text-rose-300 border border-rose-500/40">
                        Cancelled
                      </span>
                      {joinedCount > 0 && Number(m.entryFee) > 0 && (
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => handleRefundUnpaidCancelledMatch(m)}
                          className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                          title="Ensure all joined participants received refund"
                        >
                          {cancellingMatchId === m.id ? '...' : 'Sync Refund'}
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="text-[10px] font-mono font-bold px-2 py-1 rounded-lg bg-slate-800 text-slate-400">
                      Prizes Paid
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Match Lifecycle & Timer Banner */}
      {currentMatch && (() => {
        const lc = getMatchLifecycleInfo(currentMatch, settings, now);
        return (
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="font-mono font-bold text-white">Phase: {lc.phase}</span>
              <span className="text-[11px] bg-slate-800 text-amber-300 px-2 py-0.5 rounded font-mono">
                {lc.resolvedDuration.durationMinutes}m ({lc.resolvedDuration.sourceLabel})
                {lc.resolvedDuration.isSnapshotLocked ? ' 🔒' : ''}
              </span>
            </div>
            <div className="font-mono text-[11px] text-slate-300">
              {currentMatch.status === 'cancelled'
                ? 'CANCELLED (Entry Fees Refundable)'
                : lc.phase === 'STARTED' && lc.remainingGameplayMs > 0
                ? `Est. End In: ${formatCountdownMs(lc.remainingGameplayMs)}`
                : lc.phase === 'RESULT_SUBMISSION' && !lc.isDeadlineExpired && lc.remainingDeadlineMs > 0
                ? `Evidence Deadline: ${formatCountdownMs(lc.remainingDeadlineMs)}`
                : lc.phase === 'RESULT_SUBMISSION' && lc.isDeadlineExpired
                ? 'Evidence Deadline Closed (Ready for Admin Review)'
                : `Schedule: ${currentMatch.scheduleTime}`}
            </div>
          </div>
        );
      })()}

      {/* Cancelled Match Warning */}
      {currentMatch?.status === 'cancelled' && (
        <div className="bg-rose-950/60 border border-rose-500/40 rounded-2xl px-4 py-3 text-xs text-rose-200 font-bengali flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <Ban className="w-4 h-4 text-rose-400 shrink-0" />
            <div>
              <strong>❌ এই ম্যাচটি বাতিল (CANCELLED) করা হয়েছে</strong>
              {currentMatch.cancelReason ? ` — কারণ: ${currentMatch.cancelReason}` : ''}।
              {Array.isArray(currentMatch.cancelledRefunds) && currentMatch.cancelledRefunds.length > 0
                ? ` (${currentMatch.cancelledRefunds.length} জন প্লেয়ারকে ওয়ালেটে এন্ট্রি ফি রিফান্ড দেওয়া হয়েছে।)`
                : ''}
            </div>
          </div>
          {(currentMatch.joinedPlayers || []).length > 0 && Number(currentMatch.entryFee) > 0 && (
            <button
              type="button"
              disabled={actionLoading}
              onClick={() => handleRefundUnpaidCancelledMatch(currentMatch)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer disabled:opacity-50 shrink-0"
            >
              {cancellingMatchId === currentMatch.id ? 'রিফান্ড হচ্ছে...' : '💰 বাকি প্লেয়ারদের রিফান্ড দিন'}
            </button>
          )}
        </div>
      )}

      {statusMessage && (
        <div
          className={`p-3 rounded-xl text-xs flex items-center gap-2 border font-bengali ${
            statusMessage.type === 'success'
              ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-950/50 border-rose-500/40 text-rose-300'
          }`}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Navigation Sub-Tabs */}
      <div className="flex gap-2 border-b border-slate-800 pb-2 overflow-x-auto">
        <button
          onClick={() => setActiveSubTab('submissions')}
          className={`px-4 py-2 rounded-xl text-xs font-['Rajdhani',sans-serif] font-bold uppercase tracking-wider transition cursor-pointer flex items-center gap-1.5 ${
            activeSubTab === 'submissions'
              ? 'bg-amber-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          <FileCheck className="w-3.5 h-3.5" />
          <span>Evidence Review ({submissions.length})</span>
        </button>

        <button
          onClick={() => setActiveSubTab('rules')}
          className={`px-4 py-2 rounded-xl text-xs font-['Rajdhani',sans-serif] font-bold uppercase tracking-wider transition cursor-pointer flex items-center gap-1.5 ${
            activeSubTab === 'rules'
              ? 'bg-amber-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>Rules & Scoring Snapshot</span>
        </button>

        <button
          onClick={() => setActiveSubTab('finalize')}
          className={`px-4 py-2 rounded-xl text-xs font-['Rajdhani',sans-serif] font-bold uppercase tracking-wider transition cursor-pointer flex items-center gap-1.5 ${
            activeSubTab === 'finalize'
              ? 'bg-amber-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          <Award className="w-3.5 h-3.5" />
          <span>Leaderboard & Prize Payout</span>
        </button>

        <button
          onClick={() => setActiveSubTab('audit')}
          className={`px-4 py-2 rounded-xl text-xs font-['Rajdhani',sans-serif] font-bold uppercase tracking-wider transition cursor-pointer flex items-center gap-1.5 ${
            activeSubTab === 'audit'
              ? 'bg-amber-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Audit Trail ({auditLogs.length})</span>
        </button>
      </div>

      {/* SUB-TAB 1: SUBMISSIONS & AI OCR REVIEW */}
      {activeSubTab === 'submissions' && (
        <div className="space-y-4">
          {renderDisqualificationPanel()}
          {submissions.length === 0 ? (
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-8 text-center text-slate-500">
              <FileCheck className="w-10 h-10 text-slate-700 mx-auto mb-2" />
              <p className="font-['Rajdhani',sans-serif] font-bold text-base text-slate-400">
                No participant evidence submissions found
              </p>
              <p className="text-xs text-slate-500 mt-1">
                ম্যাচ চলাকালীন বা শেষে প্লেয়াররা অ্যাপ থেকে রেজাল্ট স্ক্রিনশট আপলোড করলে এখানে দৃশ্যমান হবে।
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {submissions.map((sub) => {
                const isApproved = sub.status === 'ADMIN_APPROVED' || sub.status === 'FINALIZED';
                const isReview = sub.status === 'NEEDS_ADMIN_REVIEW';
                const isDisputed = sub.status === 'DISPUTED';

                return (
                  <div
                    key={sub.id}
                    className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 relative hover:border-slate-700 transition"
                  >
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-bold text-white text-sm">{sub.username}</h4>
                          <span
                            className={`text-[9px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider font-mono ${
                              isApproved
                                ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/40'
                                : isReview
                                ? 'bg-blue-950 text-blue-400 border border-blue-500/40 animate-pulse'
                                : isDisputed
                                ? 'bg-purple-950 text-purple-400 border border-purple-500/40'
                                : 'bg-amber-950 text-amber-400 border border-amber-500/40'
                            }`}
                          >
                            {sub.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 font-mono mt-0.5">
                          IGN: <span className="text-amber-400 font-bold">{sub.userIgn}</span> | UID:{' '}
                          <span className="text-slate-300">{sub.userUid}</span>
                        </p>
                        {sub.referenceId && (
                          <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                            Ref ID: <span className="text-amber-300 font-bold">{sub.referenceId}</span>
                          </p>
                        )}
                      </div>

                      <button
                        onClick={() => {
                          setActiveSubmission(sub);
                          setReviewDecision('APPROVE');
                          setReviewNotes(sub.adminReview?.notes || '');
                          setOverrideRank(sub.adminReview?.overrideRank?.toString() || '');
                          setOverrideKills(sub.adminReview?.overrideKills?.toString() || '');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold font-['Rajdhani',sans-serif] uppercase tracking-wider shadow-sm cursor-pointer"
                      >
                        Review / Decision
                      </button>
                    </div>

                    {/* Identity Verification Badges */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-md font-bold ${
                          sub.verification?.uidStatus === 'UID_MATCH'
                            ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/50'
                            : sub.verification?.uidStatus === 'UID_MISMATCH'
                            ? 'bg-rose-950 text-rose-300 border border-rose-500/50'
                            : 'bg-slate-800 text-slate-300 border border-slate-700'
                        }`}
                      >
                        UID: {sub.verification?.uidStatus || 'NOT_CHECKED'}
                      </span>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-md font-bold ${
                          sub.verification?.nameStatus === 'NAME_MATCH'
                            ? 'bg-blue-950 text-blue-300 border border-blue-500/50'
                            : sub.verification?.nameStatus === 'NAME_MISMATCH'
                            ? 'bg-amber-950 text-amber-300 border border-amber-500/50'
                            : 'bg-slate-800 text-slate-300 border border-slate-700'
                        }`}
                      >
                        IGN: {sub.verification?.nameStatus || 'NOT_CHECKED'}
                      </span>
                      {sub.verification?.nameStatus === 'NAME_MATCH' && sub.verification?.uidStatus !== 'UID_MATCH' && (
                        <span className="text-[10px] bg-amber-950/80 text-amber-300 border border-amber-500/40 px-2 py-0.5 rounded-md font-bengali">
                          ⚠️ নাম মিললেও ইউআইডি যাচাই ছাড়া মালিকানা নিশ্চিত নয়
                        </span>
                      )}
                      {(sub.aiAnalysis?.riskFlags?.includes('DUPLICATE_EVIDENCE_ACROSS_PLAYERS') ||
                        sub.aiAnalysis?.riskFlags?.includes('DUPLICATE_FILE_HASH_DETECTED')) && (
                        <span className="text-[10px] bg-rose-950 text-rose-300 border border-rose-500/50 px-2 py-0.5 rounded-md font-bold font-bengali">
                          🚨 ডুপ্লিকেট ফাইল হ্যাশ সনাক্ত হয়েছে!
                        </span>
                      )}
                    </div>

                    {/* Player Claimed Stats */}
                    {sub.playerClaim && (
                      <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-2.5 text-xs space-y-1 font-mono">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-amber-400 font-bold uppercase tracking-wider font-['Rajdhani',sans-serif]">
                            Player Claim (খেলোয়াড়ের দাবি):
                          </span>
                          <span className="text-amber-300 bg-amber-950/70 border border-amber-500/30 px-1.5 py-0.5 rounded text-[9px]">
                            Unverified Claim
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2.5 text-slate-200 text-[11px]">
                          {sub.playerClaim.claimedRank !== undefined && (
                            <span>Claimed Rank: <strong className="text-white">#{sub.playerClaim.claimedRank}</strong></span>
                          )}
                          {sub.playerClaim.claimedKills !== undefined && (
                            <span>Claimed Kills: <strong className="text-white">{sub.playerClaim.claimedKills}</strong></span>
                          )}
                          {sub.playerClaim.claimedOutcome && (
                            <span>Outcome: <strong className="text-emerald-400">{sub.playerClaim.claimedOutcome}</strong></span>
                          )}
                          {sub.playerClaim.claimedTeamSide && (
                            <span>Team: <strong className="text-indigo-400">{sub.playerClaim.claimedTeamSide}</strong></span>
                          )}
                        </div>
                        {sub.playerClaim.notes && (
                          <p className="text-[10px] text-slate-400 font-sans italic truncate">
                            "{sub.playerClaim.notes}"
                          </p>
                        )}
                      </div>
                    )}

                    {/* AI OCR Snapshot */}
                    {sub.aiAnalysis && (
                      <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-amber-400 font-bold flex items-center gap-1">
                            <Sparkles className="w-3.5 h-3.5" /> AI Extracted Stats (Provisional):
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            Confidence: {Math.round(sub.aiAnalysis.overallConfidence * 100)}%
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-center">
                          <div className="bg-slate-900 p-1.5 rounded-lg border border-slate-800">
                            <span className="text-[10px] text-slate-500 block">Rank</span>
                            <span className="font-bold text-white text-sm">
                              #{sub.aiAnalysis.extractedRank?.value ?? 'N/A'}
                            </span>
                          </div>
                          <div className="bg-slate-900 p-1.5 rounded-lg border border-slate-800">
                            <span className="text-[10px] text-slate-500 block">Kills</span>
                            <span className="font-bold text-white text-sm">
                              {sub.aiAnalysis.extractedKills?.value ?? '0'}
                            </span>
                          </div>
                          <div className="bg-slate-900 p-1.5 rounded-lg border border-slate-800">
                            <span className="text-[10px] text-slate-500 block">Calc Score</span>
                            <span className="font-bold text-amber-400 text-sm">
                              {sub.aiAnalysis.suggestedScore} pts
                            </span>
                          </div>
                        </div>

                        {(sub.aiAnalysis.extractedMatchId?.value || sub.aiAnalysis.winningTeamName?.value) && (
                          <div className="flex flex-wrap gap-2 text-[10px] font-mono text-slate-300 pt-0.5">
                            {sub.aiAnalysis.extractedMatchId?.value && (
                              <span className="bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                                Match ID: <strong className="text-cyan-300">{sub.aiAnalysis.extractedMatchId.value}</strong>
                              </span>
                            )}
                            {sub.aiAnalysis.winningTeamName?.value && (
                              <span className="bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                                Winner Team: <strong className="text-emerald-300">{sub.aiAnalysis.winningTeamName.value}</strong>
                              </span>
                            )}
                          </div>
                        )}

                        {sub.aiAnalysis.riskFlags.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {sub.aiAnalysis.riskFlags.map((rf, idx) => (
                              <span
                                key={idx}
                                className="text-[9px] bg-rose-950/70 text-rose-300 border border-rose-500/40 px-1.5 py-0.5 rounded font-mono font-bold"
                              >
                                ⚠️ {rf}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Inline Evidence Media Previews (Screenshots + Playable Videos) */}
                    {Array.isArray(sub.files) && sub.files.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <div className="grid grid-cols-2 gap-2">
                          {sub.files.map((f) => {
                            const fileUrl = `/api/evidence/file/${f.fileId}?token=${encodeURIComponent(getAdminToken() || '')}`;
                            if (f.mimeType?.startsWith('video/')) {
                              return (
                                <div key={f.fileId} className="col-span-2 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
                                  <video
                                    src={fileUrl}
                                    controls
                                    preload="metadata"
                                    className="w-full max-h-44 bg-black"
                                  />
                                  <div className="px-2 py-1 flex items-center justify-between text-[10px] text-slate-400 font-mono">
                                    <span className="truncate">{f.originalName}</span>
                                    <a href={fileUrl} target="_blank" rel="noreferrer" className="text-amber-400 hover:underline shrink-0">
                                      Open ↗
                                    </a>
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <button
                                key={f.fileId}
                                type="button"
                                onClick={() => setPreviewImage({ url: fileUrl, name: f.originalName })}
                                className="group relative bg-slate-950 border border-slate-800 hover:border-amber-500/60 rounded-xl overflow-hidden cursor-pointer text-left"
                              >
                                <img
                                  src={fileUrl}
                                  alt={f.originalName}
                                  className="w-full h-24 object-cover group-hover:scale-105 transition"
                                />
                                <div className="px-2 py-1 flex items-center justify-between text-[10px] text-slate-300 bg-slate-950/90">
                                  <span className="truncate">{f.originalName}</span>
                                  <Eye className="w-3 h-3 text-amber-400 shrink-0" />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: RULES SNAPSHOT & SCORING TABLE */}
      {activeSubTab === 'rules' && rulesSnapshot && (
        <form onSubmit={handleRulesUpdate} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h3 className="font-['Rajdhani',sans-serif] font-black text-base text-white">
                Tournament Rules Snapshot (Version {rulesSnapshot.version})
              </h3>
              <p className="text-xs text-slate-400 font-bengali">
                টুর্নামেন্টের পয়েন্ট ও প্রাইজমানির কনফিগারেশন। ম্যাচ শুরু হলে স্বয়ংক্রিয়ভাবে লক হয়ে যায়।
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {rulesSnapshot.frozen ? (
                <span className="text-xs bg-rose-950 text-rose-400 border border-rose-500/40 px-3 py-1 rounded-full flex items-center gap-1 font-bold">
                  <Lock className="w-3.5 h-3.5" /> FROZEN / LOCKED
                </span>
              ) : (
                <span className="text-xs bg-emerald-950 text-emerald-400 border border-emerald-500/40 px-3 py-1 rounded-full flex items-center gap-1 font-bold">
                  <Unlock className="w-3.5 h-3.5" /> EDITABLE
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-xs text-slate-400 block mb-1 font-medium">Game Mode</label>
              <select
                disabled={rulesSnapshot.frozen}
                value={rulesSnapshot.mode}
                onChange={(e) =>
                  setRulesSnapshot({
                    ...rulesSnapshot,
                    mode: e.target.value as any,
                  })
                }
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white disabled:opacity-50"
              >
                <option value="BR">Battle Royale (Full Map)</option>
                <option value="CS">Clash Squad (4v4 / 2v2)</option>
                <option value="LONE_WOLF">Lone Wolf (1v1 / 2v2)</option>
                <option value="OTHER">Custom Mode</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1 font-medium">Format</label>
              <input
                type="text"
                disabled={rulesSnapshot.frozen}
                value={rulesSnapshot.format}
                onChange={(e) => setRulesSnapshot({ ...rulesSnapshot, format: e.target.value as any })}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white disabled:opacity-50"
              />
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1 font-medium">Total Prize Budget (৳)</label>
              <input
                type="number"
                disabled={rulesSnapshot.frozen}
                value={rulesSnapshot.totalPrizeBudget}
                onChange={(e) => setRulesSnapshot({ ...rulesSnapshot, totalPrizeBudget: Number(e.target.value) })}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white disabled:opacity-50"
              />
            </div>
          </div>

          {/* BR Scoring Points Table */}
          {rulesSnapshot.mode === 'BR' && rulesSnapshot.brScoring && (
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-3">
              <h4 className="font-['Rajdhani',sans-serif] font-bold text-xs uppercase tracking-wider text-amber-400">
                BR Placement & Kill Points Config
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {[1, 2, 3, 4, 5].map((pos) => (
                  <div key={pos}>
                    <label className="text-[11px] text-slate-400 block mb-1 font-medium">
                      Rank #{pos} Points
                    </label>
                    <input
                      type="number"
                      disabled={rulesSnapshot.frozen}
                      value={rulesSnapshot.brScoring?.placementPoints[pos] || 0}
                      onChange={(e) => {
                        const updated = { ...rulesSnapshot.brScoring!.placementPoints, [pos]: Number(e.target.value) };
                        setRulesSnapshot({
                          ...rulesSnapshot,
                          brScoring: { ...rulesSnapshot.brScoring!, placementPoints: updated },
                        });
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {!rulesSnapshot.frozen && (
            <button
              type="submit"
              disabled={actionLoading}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-['Rajdhani',sans-serif] font-black uppercase tracking-wider text-xs shadow-md transition cursor-pointer"
            >
              {actionLoading ? 'আপডেট হচ্ছে...' : 'Save Rules Snapshot'}
            </button>
          )}
        </form>
      )}

      {/* SUB-TAB 3: LEADERBOARD & PRIZE DISTRIBUTION */}
      {activeSubTab === 'finalize' && (
        <div className="space-y-4">
          {renderDisqualificationPanel()}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h3 className="font-['Rajdhani',sans-serif] font-black text-base text-white">
                  Leaderboard Finalization & Prize Credit
                </h3>
                <p className="text-xs text-slate-400 font-bengali">
                  অনুমোদিত এআই স্কোর ও এডমিন ডিসিশন থেকে ফাইনাল র‍্যাংকিং তৈরি করুন এবং নিরাপদে ওয়ালেটে প্রাইজ ক্রেডিটের নির্দেশ দিন।
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleFinalizeResults}
                  disabled={actionLoading || currentMatch?.status === 'cancelled'}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-['Rajdhani',sans-serif] font-bold text-xs uppercase tracking-wider shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  Calculate & Finalize
                </button>

                <button
                  onClick={handleDistributePrizes}
                  disabled={actionLoading || !currentMatch || Boolean(currentMatch?.prizeDistributed) || currentMatch?.status === 'cancelled'}
                  className={`px-4 py-2 rounded-xl font-['Rajdhani',sans-serif] font-black text-xs uppercase tracking-wider shadow-md transition cursor-pointer flex items-center gap-1.5 ${
                    currentMatch?.prizeDistributed || currentMatch?.status === 'cancelled'
                      ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                      : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  }`}
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>{currentMatch?.prizeDistributed ? 'Prizes Already Distributed' : 'Distribute Prizes (ওয়ালেটে দিন)'}</span>
                </button>
              </div>
            </div>

            {/* Prize Distribution Plan & Account Aggregation Breakdown */}
            {currentMatch?.prizeDistributionPlan && (
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-1 text-xs">
                  <span className="font-bold text-amber-400 font-['Rajdhani',sans-serif] uppercase tracking-wider flex items-center gap-1.5">
                    <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
                    Mode: {currentMatch.prizeDistributionPlan.mode} | Configured Prize: ৳{currentMatch.prizeDistributionPlan.totalConfiguredPrizePoisha / 100}
                  </span>
                  <span className="font-mono text-[11px] text-emerald-400 font-bold">
                    Remainder Discrepancy: {currentMatch.prizeDistributionPlan.discrepancyPoisha} poisha (Exact Precision)
                  </span>
                </div>

                <p className="text-xs text-slate-400 font-bengali">
                  {currentMatch.prizeDistributionPlan.explanation}
                </p>

                {/* Aggregated Accounts Table */}
                {currentMatch.prizeDistributionPlan.accountAwards && currentMatch.prizeDistributionPlan.accountAwards.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <h4 className="text-[11px] font-bold text-slate-300 uppercase tracking-wider font-['Rajdhani',sans-serif]">
                      Aggregated App Accounts to Credit ({currentMatch.prizeDistributionPlan.accountAwards.length} Accounts)
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      {currentMatch.prizeDistributionPlan.accountAwards.map((acc, idx) => (
                        <div key={idx} className="bg-slate-900 border border-slate-800 p-2.5 rounded-xl text-xs space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-white">{acc.appUsername}</span>
                            <span className="font-bold font-mono text-emerald-400">৳{acc.totalPrizeTaka}</span>
                          </div>
                          <p className="text-[10px] text-amber-300 font-mono">{acc.breakdown}</p>
                          <p className="text-[10px] text-slate-500 font-mono truncate">Account ID: {acc.appUserId}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Results Table */}
            {currentMatch?.results && currentMatch.results.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 font-['Rajdhani',sans-serif] uppercase tracking-wider text-[11px]">
                      <th className="py-2.5 px-3">Rank</th>
                      <th className="py-2.5 px-3">Player / IGN</th>
                      <th className="py-2.5 px-3">UID</th>
                      <th className="py-2.5 px-3">Kills</th>
                      <th className="py-2.5 px-3">Prize (৳)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-medium">
                    {currentMatch?.results?.map((res, rIdx) => (
                      <tr
                        key={`${res.rank}-${res.slot}-${rIdx}`}
                        className={res.disqualified ? 'bg-rose-950/20 hover:bg-rose-950/30' : 'hover:bg-slate-800/40'}
                      >
                        <td className="py-2.5 px-3">
                          <span
                            className={`w-6 h-6 rounded-full inline-flex items-center justify-center font-bold font-mono text-[11px] ${
                              res.disqualified
                                ? 'bg-rose-900/70 text-rose-300 border border-rose-500/40'
                                : res.rank === 1
                                ? 'bg-amber-500 text-slate-950 shadow-xs'
                                : res.rank === 2
                                ? 'bg-slate-300 text-slate-950'
                                : res.rank === 3
                                ? 'bg-amber-700 text-white'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {res.disqualified ? '✕' : res.rank}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={res.disqualified ? 'line-through text-rose-300 font-bold' : 'text-white font-bold'}>
                              {res.ign}
                            </span>
                            {res.disqualified && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-500/40 font-mono font-bold">
                                🚫 DISQUALIFIED
                              </span>
                            )}
                          </div>
                          {res.disqualified && res.disqualifyReason && (
                            <p className="text-[10px] text-rose-400 font-bengali mt-0.5">{res.disqualifyReason}</p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-400">{res.uid || '—'}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-200">{res.kills}</td>
                        <td className="py-2.5 px-3 font-mono font-bold">
                          {res.disqualified ? (
                            <span className="text-rose-400">৳0 (বাতিল)</span>
                          ) : res.prize > 0 ? (
                            <span className="text-emerald-400">৳{res.prize}</span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-slate-500 text-center py-4">
                এখনো কোনো ফলাফল ফাইনাল করা হয়নি। উপরে "Calculate & Finalize" বাটনে ক্লিক করুন।
              </p>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: AUDIT LOGS */}
      {activeSubTab === 'audit' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <h3 className="font-['Rajdhani',sans-serif] font-bold text-xs uppercase tracking-wider text-slate-400">
            Immutable Audit Trail ({auditLogs.length} events)
          </h3>

          <div className="divide-y divide-slate-800 overflow-y-auto max-h-96">
            {auditLogs.map((log) => (
              <div key={log.id} className="py-2.5 flex items-start justify-between text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-amber-400">{log.action}</span>
                    <span className="text-[10px] text-slate-400 font-mono">by {log.performedBy}</span>
                  </div>
                  <pre className="text-[10px] text-slate-400 font-mono mt-1 whitespace-pre-wrap">
                    {JSON.stringify(log.details)}
                  </pre>
                </div>
                <span className="text-[10px] text-slate-500 font-mono shrink-0">
                  {new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Review Modal */}
      {activeSubmission && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <h3 className="font-['Rajdhani',sans-serif] font-bold text-base text-white">
              Admin Evidence Review & Decision
            </h3>
            <p className="text-xs text-slate-400 font-mono">
              User: <span className="text-white font-bold">{activeSubmission.username}</span> (IGN: {activeSubmission.userIgn} | UID: {activeSubmission.userUid})
            </p>

            {/* Inline Media Previews inside Review Modal */}
            {Array.isArray(activeSubmission.files) && activeSubmission.files.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {activeSubmission.files.map((f) => {
                  const fileUrl = `/api/evidence/file/${f.fileId}?token=${encodeURIComponent(getAdminToken() || '')}`;
                  if (f.mimeType?.startsWith('video/')) {
                    return (
                      <video
                        key={f.fileId}
                        src={fileUrl}
                        controls
                        preload="metadata"
                        className="col-span-2 w-full max-h-48 rounded-xl bg-black border border-slate-800"
                      />
                    );
                  }
                  return (
                    <button
                      key={f.fileId}
                      type="button"
                      onClick={() => setPreviewImage({ url: fileUrl, name: f.originalName })}
                      className="rounded-xl overflow-hidden border border-slate-800 hover:border-amber-400 cursor-pointer"
                    >
                      <img src={fileUrl} alt={f.originalName} className="w-full h-28 object-cover" />
                    </button>
                  );
                })}
              </div>
            )}

            {/* Comparison Snapshot: Player Claim vs AI Detected */}
            <div className="grid grid-cols-2 gap-2 text-[11px] bg-slate-950 p-2.5 rounded-xl border border-slate-800 font-mono">
              <div className="space-y-0.5 border-r border-slate-800 pr-2">
                <span className="text-[10px] text-amber-400 font-bold block uppercase">Player Claim:</span>
                <div>Rank: <strong className="text-white">#{activeSubmission.playerClaim?.claimedRank ?? '—'}</strong></div>
                <div>Kills: <strong className="text-white">{activeSubmission.playerClaim?.claimedKills ?? '—'}</strong></div>
                <div>Outcome: <strong className="text-emerald-400">{activeSubmission.playerClaim?.claimedOutcome || 'N/A'}</strong></div>
              </div>
              <div className="space-y-0.5 pl-1">
                <span className="text-[10px] text-indigo-400 font-bold block uppercase">AI Detected:</span>
                <div>Rank: <strong className="text-white">#{activeSubmission.aiAnalysis?.extractedRank?.value ?? 'Unclear'}</strong></div>
                <div>Kills: <strong className="text-white">{activeSubmission.aiAnalysis?.extractedKills?.value ?? '0'}</strong></div>
                <div>Conf: <strong className="text-amber-300">{Math.round((activeSubmission.aiAnalysis?.overallConfidence || 0) * 100)}%</strong></div>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-400 block mb-1 font-medium">Review Decision</label>
                <select
                  value={reviewDecision}
                  onChange={(e) => setReviewDecision(e.target.value as any)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="APPROVE">✅ APPROVE (অনুমোদিত)</option>
                  <option value="CORRECT">✏️ CORRECT (ফলাফল সংশোধন সহ অনুমোদন)</option>
                  <option value="REQUEST_MORE_EVIDENCE">⚠️ REQUEST MORE EVIDENCE (অতিরিক্ত প্রমাণ তলব)</option>
                  <option value="REJECT">❌ REJECT (বাতিল)</option>
                  <option value="DISQUALIFY_AFTER_MANUAL_REVIEW">🚫 DISQUALIFY (অযোগ্য ঘোষণা)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-400 block mb-1 font-medium">Override Rank</label>
                  <input
                    type="number"
                    value={overrideRank}
                    onChange={(e) => setOverrideRank(e.target.value)}
                    placeholder="e.g. 1"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1 font-medium">Override Kills</label>
                  <input
                    type="number"
                    value={overrideKills}
                    onChange={(e) => setOverrideKills(e.target.value)}
                    placeholder="e.g. 5"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-400 block mb-1 font-medium">Admin Notes / Reason</label>
                <textarea
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="সিদ্ধান্তের কারণ বা প্লেয়ারকে বার্তা..."
                  rows={2}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white"
                />
              </div>
            </div>

            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setActiveSubmission(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                onClick={handleReviewSubmit}
                disabled={actionLoading}
                className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold font-['Rajdhani',sans-serif] uppercase tracking-wider text-xs cursor-pointer shadow-md disabled:opacity-50"
              >
                {actionLoading ? 'সংরক্ষণ হচ্ছে...' : 'Save Decision'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Image Preview Lightbox */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/90 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-slate-950 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800">
              <span className="text-xs font-mono text-slate-300 truncate">{previewImage.name}</span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewImage.url}
              alt={previewImage.name}
              className="w-full max-h-[78vh] object-contain bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
};
