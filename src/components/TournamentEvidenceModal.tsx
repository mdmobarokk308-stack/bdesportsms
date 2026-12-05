import React, { useState, useEffect } from 'react';
import {
  X,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ShieldAlert,
  FileCheck,
  RefreshCw,
  Trophy,
  ExternalLink,
  MessageSquare,
  Sparkles,
  Info,
  Trash2,
  Plus,
  FileVideo,
  FileImage,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';
import { Match, User, AppSettings, TournamentEvidenceSubmission, EvidenceStatus, PlayerClaim } from '../types';
import { submitMatchEvidence, fetchMatchEvidence, disputeMatchEvidence, getUserToken } from '../api';
import { getMatchLifecycleInfo, formatCountdownMs } from '../utils/matchUtils';

interface TournamentEvidenceModalProps {
  isOpen: boolean;
  onClose: () => void;
  match: Match;
  user: User;
  settings?: AppSettings;
  initialMediaFilter?: 'image' | 'video' | null;
  onEvidenceSubmitted?: () => void;
}

export const TournamentEvidenceModal: React.FC<TournamentEvidenceModalProps> = ({
  isOpen,
  onClose,
  match,
  user,
  settings,
  initialMediaFilter = null,
  onEvidenceSubmitted,
}) => {
  const [now, setNow] = useState(Date.now());
  const [mediaFilter, setMediaFilter] = useState<'all' | 'image' | 'video'>(
    initialMediaFilter || 'all'
  );
  const [submissions, setSubmissions] = useState<TournamentEvidenceSubmission[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [lastSubmissionReceipt, setLastSubmissionReceipt] = useState<{
    referenceId: string;
    submittedAt: number;
    fileCount: number;
  } | null>(null);

  // Form states
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [filePreviews, setFilePreviews] = useState<{ name: string; size: number; url?: string; isVideo: boolean }[]>([]);

  // Additional Evidence Mode (if Admin requested more evidence)
  const [additionalSubId, setAdditionalSubId] = useState<string | null>(null);

  // Player Claim States
  const [claimedRank, setClaimedRank] = useState<string>('1');
  const [claimedKills, setClaimedKills] = useState<string>('0');
  const [claimedOutcome, setClaimedOutcome] = useState<'WIN' | 'LOSS' | 'BOOYAH' | 'DEFEAT'>('BOOYAH');
  const [claimedTeamSide, setClaimedTeamSide] = useState<'A' | 'B'>('A');
  const [claimedNotes, setClaimedNotes] = useState<string>('');

  // Dispute state
  const [disputeModalOpen, setDisputeModalOpen] = useState(false);
  const [disputeSubmissionId, setDisputeSubmissionId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeSubmitting, setDisputeSubmitting] = useState(false);

  // Tournament Mode detection
  const matchMode =
    match.rulesSnapshot?.mode ||
    (match.category?.includes('cs') ? 'CS' : match.category?.includes('lone_wolf') ? 'LONE_WOLF' : 'BR');

  const registeredIgn = String(user.freeFireIgn || user.username || '').trim();
  const registeredUid = String(user.freeFireUid || '').trim();

  useEffect(() => {
    setMediaFilter(initialMediaFilter || 'all');
  }, [initialMediaFilter, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && match?.id) {
      loadEvidence();
    }
  }, [isOpen, match?.id]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      filePreviews.forEach((fp) => {
        if (fp.url) URL.revokeObjectURL(fp.url);
      });
    };
  }, [filePreviews]);

  const loadEvidence = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetchMatchEvidence(match.id);
      if (res.success && res.submissions) {
        setSubmissions(res.submissions);
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'প্রমাণ লোড করতে ব্যর্থ হয়েছে');
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const newFiles = Array.from(e.target.files);
      const combined = [...selectedFiles, ...newFiles];

      if (combined.length > 5) {
        setErrorMessage('সর্বোচ্চ ৫টি ফাইল একসাথে নির্বাচন করা যাবে।');
        return;
      }

      // Validate client file sizes
      for (const f of newFiles) {
        const isVideo = f.type.startsWith('video/');
        const maxBytes = isVideo ? 50 * 1024 * 1024 : 10 * 1024 * 1024;
        if (f.size > maxBytes) {
          setErrorMessage(`ফাইল സൈজ সীমা অতিক্রম করেছে: ${f.name} (সর্বোচ্চ ${isVideo ? '50MB' : '10MB'})`);
          return;
        }
      }

      setSelectedFiles(combined);
      setErrorMessage(null);

      // Generate previews
      const previews = combined.map((f) => ({
        name: f.name,
        size: f.size,
        isVideo: f.type.startsWith('video/'),
        url: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined,
      }));
      setFilePreviews(previews);
    }
  };

  const handleRemoveFile = (index: number) => {
    const updated = [...selectedFiles];
    const removed = updated.splice(index, 1);
    setSelectedFiles(updated);

    const previews = [...filePreviews];
    const removedPrev = previews.splice(index, 1);
    if (removedPrev[0]?.url) URL.revokeObjectURL(removedPrev[0].url);
    setFilePreviews(previews);
  };

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const result = reader.result as string;
        const base64 = result.split(',')[1];
        resolve(base64);
      };
      reader.onerror = (error) => reject(error);
    });
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (selectedFiles.length === 0) {
      setErrorMessage('অনুগ্রহ করে কমপক্ষে একটি ম্যাচ রেজাল্টের স্পষ্ট স্ক্রিনশট বা ভিডিও ক্লিপ নির্বাচন করুন।');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setUploadStage('ফাইল প্রস্তুত ও কম্প্রেস করা হচ্ছে...');
    setUploadProgress(15);

    try {
      const preparedFiles = [];
      for (let i = 0; i < selectedFiles.length; i++) {
        const file = selectedFiles[i];
        setUploadStage(`ফাইল রূপান্তর চলছে (${i + 1}/${selectedFiles.length}): ${file.name}...`);
        const base64 = await fileToBase64(file);
        preparedFiles.push({
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          base64Data: base64,
        });
        setUploadProgress(15 + Math.round(((i + 1) / selectedFiles.length) * 45));
      }

      setUploadStage('সার্ভারে প্রমাণপত্র নিরাপদ চ্যানেলে আপলোড হচ্ছে...');
      setUploadProgress(65);

      const playerClaim: PlayerClaim = {
        claimedRank: matchMode === 'BR' ? Number(claimedRank) : undefined,
        claimedKills: matchMode === 'BR' ? Number(claimedKills) : undefined,
        claimedOutcome: claimedOutcome,
        claimedTeamSide: matchMode === 'CS' ? claimedTeamSide : undefined,
        claimedWinner: matchMode === 'CS' ? claimedOutcome === 'BOOYAH' || claimedOutcome === 'WIN' : matchMode === 'LONE_WOLF' ? claimedOutcome === 'WIN' : undefined,
        notes: claimedNotes.trim() || undefined,
        isClaimUnverified: true,
      };

      const res = await submitMatchEvidence(
        match.id,
        preparedFiles,
        registeredIgn,
        registeredUid,
        playerClaim,
        additionalSubId || undefined,
        Boolean(additionalSubId)
      );

      setUploadProgress(100);
      setUploadStage('সম্পন্ন!');

      if (res.success && res.submission) {
        setSuccessMessage(
          additionalSubId
            ? 'অতিরিক্ত প্রমাণ সফলভাবে যুক্ত হয়েছে! এআই রেফারি ও এডমিন পুনরায় যাচাই করছেন।'
            : 'প্রমাণ সফলভাবে জমা হয়েছে! এআই রেফারি আপনার নাম ও আইডি যাচাই করছে...'
        );
        setLastSubmissionReceipt({
          referenceId: res.submission.referenceId || res.submission.id,
          submittedAt: res.submission.submittedAt || Date.now(),
          fileCount: preparedFiles.length,
        });
        setSelectedFiles([]);
        setFilePreviews([]);
        setAdditionalSubId(null);
        setClaimedNotes('');
        loadEvidence();
        onEvidenceSubmitted?.();
      } else {
        setErrorMessage(res.error || 'প্রমাণ আপলোড ব্যর্থ হয়েছে। অনুগ্রহ করে ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'নেটওয়ার্ক সমস্যার কারণে ফাইল আপলোড ব্যাহত হয়েছে। "আবার চেষ্টা করুন" চাপুন।');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisputeSubmit = async () => {
    if (!disputeSubmissionId || !disputeReason.trim()) return;
    setDisputeSubmitting(true);
    try {
      const res = await disputeMatchEvidence(match.id, disputeSubmissionId, disputeReason);
      if (res.success) {
        setSuccessMessage('আপনার আপত্তি সফলভাবে জমা হয়েছে। এডমিন ম্যানুয়ালি বিষয়টি যাচাই করে সমাধান করবেন।');
        setDisputeModalOpen(false);
        setDisputeReason('');
        loadEvidence();
      } else {
        setErrorMessage(res.error || 'আপত্তি জমা করা সম্ভব হয়নি।');
      }
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setDisputeSubmitting(false);
    }
  };

  const getStatusBadge = (status: EvidenceStatus) => {
    switch (status) {
      case 'ADMIN_APPROVED':
      case 'APPROVED':
        return {
          label: 'অনুমোদিত (Approved)',
          badgeClass: 'bg-emerald-950 text-emerald-400 border border-emerald-500/50',
          desc: 'এডমিন কর্তৃক ফলাফল আনুষ্ঠানিকভাবে অনুমোদিত হয়েছে।',
        };
      case 'FINALIZED':
        return {
          label: 'ফাইনাল ও প্রাইজ প্রদান সম্পন্ন',
          badgeClass: 'bg-purple-950 text-purple-300 border border-purple-500/50 font-bold',
          desc: 'ফলাফল চূড়ান্ত এবং বিজয়ীদের ওয়ালেটে প্রাইজ ক্রেডিট করা হয়েছে।',
        };
      case 'NEEDS_MORE_EVIDENCE':
      case 'MORE_EVIDENCE_REQUIRED':
        return {
          label: 'অতিরিক্ত প্রমাণ প্রয়োজন (More Evidence Required)',
          badgeClass: 'bg-amber-950 text-amber-300 border border-amber-500/50 animate-pulse font-bold',
          desc: 'এডমিন আপনার প্রমাণটি দেখে অতিরিক্ত স্ক্রিনশট বা ভিডিও ক্লিপ তলব করেছেন।',
        };
      case 'NEEDS_ADMIN_REVIEW':
        return {
          label: 'এডমিন রিভিউ অপেক্ষমাণ (Needs Review)',
          badgeClass: 'bg-blue-950 text-blue-300 border border-blue-500/50',
          desc: 'ইউআইডি বা স্ক্রিনশটে অস্পষ্টতার কারণে এডমিন ম্যানুয়াল রিভিউ করছেন।',
        };
      case 'PROVISIONAL_RESULT':
        return {
          label: 'প্রাথমিক ফলাফল (Provisional)',
          badgeClass: 'bg-indigo-950 text-indigo-300 border border-indigo-500/50',
          desc: 'এআই প্রাথমিকভাবে ফলাফল নিশ্চিত করেছে, এডমিন অনুমোদনের অপেক্ষায়।',
        };
      case 'REJECTED':
        return {
          label: 'বাতিল / অগ্রহণযোগ্য (Rejected)',
          badgeClass: 'bg-rose-950 text-rose-300 border border-rose-500/50',
          desc: 'প্রমাণ সঠিক না হওয়ায় বা নিয়ম ভঙ্গের কারণে এডমিন বাতিল করেছেন।',
        };
      case 'DISPUTED':
        return {
          label: 'আপত্তি বিবেচনাধীন (Disputed)',
          badgeClass: 'bg-purple-950 text-purple-300 border border-purple-500/50',
          desc: 'ফলাফলে আপনার আপত্তি জমা হয়েছে, এডমিন পুনঃনিরীক্ষণ করছেন।',
        };
      case 'UPLOADING':
      case 'AI_CHECKING':
      case 'AI_ANALYSIS_PENDING':
      case 'SUBMITTED':
      default:
        return {
          label: 'এআই রেফারি যাচাই করছে (Scanning)',
          badgeClass: 'bg-amber-950 text-amber-400 border border-amber-500/50 animate-pulse',
          desc: 'এআই ইঞ্জিন আপনার স্ক্রিনশট থেকে র‍্যাঙ্ক, কিল ও আইডি স্ক্যান করছে।',
        };
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/85 backdrop-blur-sm animate-fade-in">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col shadow-2xl overflow-hidden font-sans text-slate-100">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 bg-slate-950/90 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-['Rajdhani',sans-serif] font-black text-lg text-white tracking-wide">
                ম্যাচ রেজাল্ট প্রমাণ জমা দিন (Evidence Submission)
              </h2>
              <p className="text-xs text-slate-400 font-medium truncate max-w-[260px]">
                {match.title} • #{match.id}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-sm">
          {/* Tournament Specs Banner (Read-only registration details) */}
          <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold font-mono px-2 py-0.5 rounded bg-amber-500 text-slate-950">
                  {matchMode === 'CS' ? 'Clash Squad 4v4' : matchMode === 'LONE_WOLF' ? 'Lone Wolf' : 'Battle Royale (BR)'}
                </span>
                <span className="text-xs font-bold text-slate-300 font-mono">
                  {match.entryType} • {match.map}
                </span>
              </div>
              <span className="text-xs text-amber-400 font-bold font-mono">
                মোট প্রাইজ: ৳{match.totalPrizePool && match.totalPrizePool > 0 ? match.totalPrizePool : match.winPrize}
              </span>
            </div>

            {/* Registered Profile Badges (Read-Only) */}
            <div className="grid grid-cols-2 gap-2 text-xs pt-0.5">
              <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                <span className="text-[10px] text-slate-400 block font-bengali">নিবন্ধিত ইন-গেম নাম (IGN):</span>
                <span className="font-bold text-amber-300 font-mono truncate block">
                  {registeredIgn || 'দেওয়া হয়নি'}
                </span>
              </div>
              <div className="bg-slate-900 p-2 rounded-lg border border-slate-800">
                <span className="text-[10px] text-slate-400 block font-bengali">নিবন্ধিত ফ্রি ফায়ার UID:</span>
                <span className="font-bold text-cyan-300 font-mono truncate block">
                  {registeredUid || 'দেওয়া হয়নি'}
                </span>
              </div>
            </div>
          </div>

          {/* Lifecycle / Submission Window Status Banner */}
          {(() => {
            const lifecycle = getMatchLifecycleInfo(match, settings, now);
            if (lifecycle.isUpcoming) {
              return (
                <div className="bg-slate-950 border border-slate-700 rounded-xl p-3 flex items-start gap-2.5 text-xs text-slate-300 font-bengali">
                  <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-white">ম্যাচ এখনো শুরু হয়নি</p>
                    <p className="text-[11px] text-slate-400">
                      ম্যাচ শুরু ও আনুমানিক গেমপ্লে সময়কাল ({lifecycle.resolvedDuration.durationMinutes} মিনিট) শেষ হলে প্রমাণ জমা দেওয়ার অপশন খুলবে।
                    </p>
                  </div>
                </div>
              );
            }
            if (lifecycle.phase === 'STARTED') {
              return (
                <div className="bg-rose-950/50 border border-rose-500/40 rounded-xl p-3 flex items-start gap-2.5 text-xs text-rose-200 font-bengali">
                  <Clock className="w-4 h-4 text-rose-400 shrink-0 mt-0.5 animate-pulse" />
                  <div className="flex-1">
                    <p className="font-bold text-rose-300">
                      ⏱️ ম্যাচ চলছে — আনুমানিক শেষ হতে বাকি: {formatCountdownMs(lifecycle.remainingGameplayMs)} (আনুমানিক)
                    </p>
                    <p className="text-[11px] text-rose-200/80 mt-0.5">
                      গেমপ্লে সময়কাল ({lifecycle.resolvedDuration.durationMinutes} মিনিট — আনুমানিক) শেষ হলে স্বয়ংক্রিয়ভাবে Result Submission চালু হবে।
                    </p>
                  </div>
                </div>
              );
            }
            if (lifecycle.isResultSubmissionOpen) {
              return (
                <div
                  className={`border rounded-xl p-3 flex items-start gap-2.5 text-xs font-bengali ${
                    lifecycle.isDeadlineExpired && !additionalSubId
                      ? 'bg-rose-950/60 border-rose-500/50 text-rose-200'
                      : 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-bold">
                      {lifecycle.isDeadlineExpired && !additionalSubId
                        ? '⏳ প্রমাণ জমা দেওয়ার নির্ধারিত সময় শেষ হয়ে গেছে'
                        : '📤 প্রমাণ জমা নেওয়া হচ্ছে (Result Submission Open)'}
                    </p>
                    {lifecycle.evidenceDeadlineAt && !lifecycle.isDeadlineExpired && (
                      <p className="text-[11px] font-mono mt-0.5">
                        বাকি সময়: {formatCountdownMs(lifecycle.remainingDeadlineMs)} (Deadline)
                      </p>
                    )}
                  </div>
                </div>
              );
            }
            return null;
          })()}

          {/* Rules & Integrity Notice */}
          <div className="bg-indigo-950/40 border border-indigo-500/30 rounded-xl p-3 flex gap-2.5 items-start">
            <Info className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
            <div className="text-xs text-indigo-200/90 leading-relaxed font-bengali">
              গেম শেষে স্কোরবোর্ড, র‍্যাঙ্ক ও কিল সংখ্যা দৃশ্যমান স্পষ্ট স্ক্রিনশট বা এমপি৪ ভিডিও আপলোড করুন। এআই রেফারি আপনার নিবন্ধিত ইউআইডি ও নাম প্রমাণপত্রের সাথে মিলিয়ে স্বয়ংক্রিয়ভাবে যাচাই করবে।
            </div>
          </div>

          {/* Feedback Messages */}
          {errorMessage && (
            <div className="bg-rose-950/60 border border-rose-500/50 rounded-xl p-3 space-y-2 text-rose-300 text-xs font-bengali">
              <div className="flex gap-2 items-center">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                <span className="font-semibold">{errorMessage}</span>
              </div>
              {selectedFiles.length > 0 && !submitting && (
                <button
                  type="button"
                  onClick={() => handleSubmit()}
                  className="px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                >
                  <RotateCcw className="w-3 h-3" /> আবার চেষ্টা করুন (Retry)
                </button>
              )}
            </div>
          )}

          {successMessage && (
            <div className="bg-emerald-950/60 border border-emerald-500/50 rounded-xl p-3.5 space-y-2 text-emerald-300 text-xs font-bengali">
              <div className="flex gap-2 items-center">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span className="font-bold text-sm">{successMessage}</span>
              </div>
              {lastSubmissionReceipt && (
                <div className="bg-slate-900/90 border border-emerald-500/30 rounded-lg p-2.5 font-mono text-[11px] text-slate-300 space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-400">রিসিট নম্বর (Reference ID):</span>
                    <span className="text-amber-400 font-bold">{lastSubmissionReceipt.referenceId}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">আপলোড সময়:</span>
                    <span>{new Date(lastSubmissionReceipt.submittedAt).toLocaleTimeString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">সংযুক্ত ফাইলের সংখ্যা:</span>
                    <span className="text-white font-bold">{lastSubmissionReceipt.fileCount} টি</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* My Result Submissions History & Realtime Status */}
          {submissions.length > 0 && (
            <div className="space-y-3">
              <h3 className="font-['Rajdhani',sans-serif] font-bold text-xs uppercase tracking-wider text-slate-300 flex items-center justify-between">
                <span>আমার জমা দেওয়া প্রমাণ ({submissions.length})</span>
                <button
                  onClick={loadEvidence}
                  disabled={loading}
                  className="text-amber-400 hover:text-amber-300 flex items-center gap-1 text-[11px] cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> রিফ্রেশ করুন
                </button>
              </h3>

              {submissions.map((sub) => {
                const statusMeta = getStatusBadge(sub.status);
                const isNeedMore = sub.status === 'NEEDS_MORE_EVIDENCE' || sub.status === 'MORE_EVIDENCE_REQUIRED';

                return (
                  <div
                    key={sub.id}
                    className="bg-slate-950/90 border border-slate-800 rounded-xl p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`text-[10px] font-mono px-2.5 py-0.5 rounded-full uppercase tracking-wider ${statusMeta.badgeClass}`}>
                            {statusMeta.label}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {new Date(sub.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 font-bengali">
                          {statusMeta.desc}
                        </p>
                      </div>

                      {/* Dispute / Objection Button */}
                      {sub.status !== 'DISPUTED' && sub.status !== 'AI_ANALYSIS_PENDING' && sub.status !== 'UPLOADING' && (
                        <button
                          onClick={() => {
                            setDisputeSubmissionId(sub.id);
                            setDisputeModalOpen(true);
                          }}
                          className="text-[11px] text-rose-400 hover:text-rose-300 flex items-center gap-1 font-bengali cursor-pointer"
                        >
                          <MessageSquare className="w-3 h-3" /> আপিল / আপত্তি
                        </button>
                      )}
                    </div>

                    {/* Reference ID */}
                    {sub.referenceId && (
                      <div className="text-[10px] font-mono text-slate-400 bg-slate-900 px-2 py-1 rounded border border-slate-800/80 flex justify-between">
                        <span>Ref ID: <strong className="text-amber-400">{sub.referenceId}</strong></span>
                        <span>ফাইল সংখ্যা: {sub.files?.length || 0}</span>
                      </div>
                    )}

                    {/* Files Attached */}
                    {Array.isArray(sub.files) && sub.files.length > 0 && (
                      <div className="flex items-center gap-2 overflow-x-auto pt-0.5">
                        {sub.files.map((f) => (
                          <a
                            key={f.fileId}
                            href={`/api/evidence/file/${f.fileId}?token=${encodeURIComponent(getUserToken() || '')}`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white text-[11px] flex items-center gap-1.5 cursor-pointer shrink-0 transition"
                          >
                            {f.mimeType.startsWith('video/') ? (
                              <FileVideo className="w-3.5 h-3.5 text-indigo-400" />
                            ) : (
                              <FileImage className="w-3.5 h-3.5 text-amber-400" />
                            )}
                            <span className="truncate max-w-[120px]">{f.originalName}</span>
                            <span className="text-[9px] text-slate-500 font-mono">
                              {(f.sizeBytes / 1024 / 1024).toFixed(1)}MB
                            </span>
                          </a>
                        ))}
                      </div>
                    )}

                    {/* Player Claimed Info Card */}
                    {sub.playerClaim && (
                      <div className="bg-slate-900/80 border border-slate-800 p-2.5 rounded-lg text-xs space-y-1 font-mono">
                        <div className="flex justify-between text-slate-400 text-[10px]">
                          <span>আপনার দাবি (Player Claim):</span>
                          <span className="text-amber-400">*আনভেরিফায়েড দাবি</span>
                        </div>
                        <div className="flex flex-wrap gap-3 text-slate-200 text-[11px]">
                          {sub.playerClaim.claimedRank !== undefined && (
                            <span>র‍্যাঙ্ক: <strong className="text-white">#{sub.playerClaim.claimedRank}</strong></span>
                          )}
                          {sub.playerClaim.claimedKills !== undefined && (
                            <span>কিল: <strong className="text-white">{sub.playerClaim.claimedKills}</strong></span>
                          )}
                          {sub.playerClaim.claimedOutcome && (
                            <span>ফলাফল: <strong className="text-emerald-400">{sub.playerClaim.claimedOutcome}</strong></span>
                          )}
                          {sub.playerClaim.claimedTeamSide && (
                            <span>টিম: <strong className="text-amber-400">{sub.playerClaim.claimedTeamSide}</strong></span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* AI Analysis Result Snapshot */}
                    {sub.aiAnalysis && (
                      <div className="bg-slate-900 border border-slate-800 rounded-lg p-2.5 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between text-slate-300">
                          <span className="flex items-center gap-1 text-amber-400 font-bold">
                            <Sparkles className="w-3.5 h-3.5" /> এআই রেফারি পর্যবেক্ষণ:
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            Confidence: {Math.round(sub.aiAnalysis.overallConfidence * 100)}%
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-slate-300 pt-0.5">
                          <div className="bg-slate-950 p-1.5 rounded border border-slate-800 text-center">
                            <span className="text-[10px] text-slate-500 block">AI Detected Rank</span>
                            <span className="font-bold text-white text-xs">
                              #{sub.aiAnalysis.extractedRank?.value ?? 'Unclear'}
                            </span>
                          </div>
                          <div className="bg-slate-950 p-1.5 rounded border border-slate-800 text-center">
                            <span className="text-[10px] text-slate-500 block">AI Detected Kills</span>
                            <span className="font-bold text-white text-xs">
                              {sub.aiAnalysis.extractedKills?.value ?? '0'} kills
                            </span>
                          </div>
                        </div>

                        <p className="text-[11px] text-slate-300 font-bengali italic pt-0.5">
                          {sub.aiAnalysis.explanation}
                        </p>
                      </div>
                    )}

                    {/* Admin Review Feedback & Notes */}
                    {sub.adminReview && (
                      <div className="bg-amber-950/40 border border-amber-500/40 rounded-lg p-2.5 text-xs font-bengali space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-amber-300 flex items-center gap-1">
                            <ShieldAlert className="w-3.5 h-3.5" /> এডমিন সিদ্ধান্ত: {sub.adminReview.decision}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {new Date(sub.adminReview.reviewedAt).toLocaleTimeString()}
                          </span>
                        </div>
                        {sub.adminReview.notes && (
                          <p className="text-amber-200/90 text-xs bg-black/40 p-2 rounded border border-amber-500/20">
                            <strong>এডমিন নোট:</strong> {sub.adminReview.notes}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Additional Evidence Button (when requested by Admin) */}
                    {isNeedMore && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setAdditionalSubId(sub.id);
                            setSuccessMessage(null);
                            setErrorMessage(null);
                            window.scrollTo({ top: 300, behavior: 'smooth' });
                          }}
                          className="w-full py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold font-['Rajdhani',sans-serif] uppercase text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-md transition cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>এই সাবমিশনে অতিরিক্ত প্রমাণ আপলোড করুন</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* New / Additional Submission Form */}
          <form onSubmit={handleSubmit} className="space-y-4 pt-1">
            <div className="flex items-center justify-between">
              <h3 className="font-['Rajdhani',sans-serif] font-bold text-xs uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Upload className="w-4 h-4 text-amber-400" />
                <span>
                  {additionalSubId
                    ? `অতিরিক্ত প্রমাণ জমা ফর্ম (Link ID: ${additionalSubId})`
                    : 'নতুন রেজাল্ট প্রমাণ ও দাবি জমা দিন'}
                </span>
              </h3>
              {additionalSubId && (
                <button
                  type="button"
                  onClick={() => setAdditionalSubId(null)}
                  className="text-xs text-rose-400 hover:underline cursor-pointer"
                >
                  নতুন সাবমিশনে ফিরে যান
                </button>
              )}
            </div>

            {/* Player Claim Fields (Mode-specific) */}
            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-400 font-['Rajdhani',sans-serif] uppercase tracking-wider">
                  খেলোয়াড়ের ফলাফল দাবি (Player Claim)
                </span>
                <span className="text-[10px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded font-bengali">
                  *এডমিন প্রমাণ যাচাই করবেন
                </span>
              </div>

              {matchMode === 'BR' && (
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="text-slate-400 block mb-1 font-medium font-bengali">
                      আপনার স্থান / র‍্যাঙ্ক (Placement)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={claimedRank}
                      onChange={(e) => setClaimedRank(e.target.value)}
                      placeholder="e.g. 1"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-amber-500"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1 font-medium font-bengali">
                      আপনার নিশ্চিত কিল (Confirmed Kills)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={claimedKills}
                      onChange={(e) => setClaimedKills(e.target.value)}
                      placeholder="e.g. 5"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-amber-500"
                      required
                    />
                  </div>
                </div>
              )}

              {matchMode === 'CS' && (
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="text-slate-400 block mb-1 font-medium font-bengali">
                      ম্যাচ ফলাফল (Clash Squad Outcome)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setClaimedOutcome('BOOYAH')}
                        className={`py-2 px-3 rounded-xl font-bold font-['Rajdhani',sans-serif] uppercase tracking-wider text-xs border transition cursor-pointer ${
                          claimedOutcome === 'BOOYAH'
                            ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-md'
                            : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-600'
                        }`}
                      >
                        🏆 Victory / Booyah (জয়)
                      </button>
                      <button
                        type="button"
                        onClick={() => setClaimedOutcome('DEFEAT')}
                        className={`py-2 px-3 rounded-xl font-bold font-['Rajdhani',sans-serif] uppercase tracking-wider text-xs border transition cursor-pointer ${
                          claimedOutcome === 'DEFEAT'
                            ? 'bg-rose-600 text-white border-rose-500 shadow-md'
                            : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-600'
                        }`}
                      >
                        ❌ Defeat (পরাজয়)
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-slate-400 block mb-1 font-medium font-bengali">
                      আপনার টিম সাইড (Team Side)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setClaimedTeamSide('A')}
                        className={`py-1.5 px-3 rounded-xl font-mono text-xs border transition cursor-pointer ${
                          claimedTeamSide === 'A'
                            ? 'bg-indigo-600 text-white border-indigo-400'
                            : 'bg-slate-900 text-slate-300 border-slate-700'
                        }`}
                      >
                        Team A (Slot 1-4)
                      </button>
                      <button
                        type="button"
                        onClick={() => setClaimedTeamSide('B')}
                        className={`py-1.5 px-3 rounded-xl font-mono text-xs border transition cursor-pointer ${
                          claimedTeamSide === 'B'
                            ? 'bg-indigo-600 text-white border-indigo-400'
                            : 'bg-slate-900 text-slate-300 border-slate-700'
                        }`}
                      >
                        Team B (Slot 5-8)
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {matchMode === 'LONE_WOLF' && (
                <div className="text-xs">
                  <label className="text-slate-400 block mb-1 font-medium font-bengali">
                    ম্যাচ ফলাফল (Lone Wolf Result)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setClaimedOutcome('WIN')}
                      className={`py-2 px-3 rounded-xl font-bold font-['Rajdhani',sans-serif] uppercase tracking-wider text-xs border transition cursor-pointer ${
                        claimedOutcome === 'WIN'
                          ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-md'
                          : 'bg-slate-900 text-slate-300 border-slate-700'
                      }`}
                    >
                      🏆 Winner (১ম স্থান)
                    </button>
                    <button
                      type="button"
                      onClick={() => setClaimedOutcome('LOSS')}
                      className={`py-2 px-3 rounded-xl font-bold font-['Rajdhani',sans-serif] uppercase tracking-wider text-xs border transition cursor-pointer ${
                        claimedOutcome === 'LOSS'
                          ? 'bg-slate-700 text-white border-slate-500'
                          : 'bg-slate-900 text-slate-300 border-slate-700'
                      }`}
                    >
                      Runner-up (২য় স্থান)
                    </button>
                  </div>
                </div>
              )}

              {/* Optional Player Remarks */}
              <div>
                <label className="text-slate-400 block mb-1 font-medium font-bengali text-xs">
                  মন্তব্য বা বিশেষ তথ্য (ঐচ্ছিক)
                </label>
                <input
                  type="text"
                  value={claimedNotes}
                  onChange={(e) => setClaimedNotes(e.target.value)}
                  placeholder="যেমন: শেষ এনিমি জোনে মারা গেছে..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
                  maxLength={150}
                />
              </div>
            </div>

            {/* Android-Friendly Multi-File Picker */}
            <div>
              <div className="flex items-center justify-between mb-1.5 gap-2">
                <label className="text-xs text-slate-400 font-medium font-bengali">
                  <span>ম্যাচ রেজাল্ট স্ক্রিনশট বা ভিডিও ফাইল (সর্বোচ্চ ৫টি)</span>
                </label>
                <div className="flex items-center gap-1">
                  {(['all', 'image', 'video'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setMediaFilter(f)}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                        mediaFilter === f
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {f === 'all' ? 'সব' : f === 'image' ? '📷 ছবি' : '🎥 ভিডিও'}
                    </button>
                  ))}
                  <span className="text-[10px] text-slate-500 font-mono ml-1">
                    {selectedFiles.length}/5
                  </span>
                </div>
              </div>

              <div className="border-2 border-dashed border-slate-700 hover:border-amber-500/60 rounded-xl p-4 text-center bg-slate-950/70 transition cursor-pointer relative group">
                <input
                  type="file"
                  multiple
                  accept={
                    mediaFilter === 'image'
                      ? 'image/jpeg,image/png,image/webp'
                      : mediaFilter === 'video'
                      ? 'video/mp4,video/webm'
                      : 'image/jpeg,image/png,image/webp,video/mp4,video/webm'
                  }
                  onChange={handleFileChange}
                  disabled={submitting || selectedFiles.length >= 5}
                  className="absolute inset-0 opacity-0 cursor-pointer disabled:cursor-not-allowed z-10"
                />
                <Upload className="w-8 h-8 text-amber-400 mx-auto mb-2 group-hover:scale-110 transition" />
                <p className="text-xs text-slate-300 font-medium font-bengali">
                  {mediaFilter === 'image'
                    ? 'স্ক্রিনশট (Screenshot) গ্যালারি থেকে নির্বাচন করতে ট্যাপ করুন'
                    : mediaFilter === 'video'
                    ? 'ম্যাচ ভিডিও (MP4/WebM) নির্বাচন করতে ট্যাপ করুন'
                    : 'গ্যালারি বা ফাইল থেকে স্ক্রিনশট বা ভিডিও নির্বাচন করতে এখানে ট্যাপ করুন'}
                </p>
                <p className="text-[10px] text-slate-500 mt-1">
                  JPEG, PNG, WebP বা MP4/WebM ফরম্যাট সমর্থিত (ছবি সর্বোচ্চ 10MB, ভিডিও 50MB)
                </p>
              </div>

              {/* Selected Files Preview List with Thumbnails & Delete */}
              {filePreviews.length > 0 && (
                <div className="mt-3 space-y-2">
                  {filePreviews.map((file, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between text-xs bg-slate-950 p-2 rounded-xl border border-slate-800"
                    >
                      <div className="flex items-center gap-2.5 overflow-hidden">
                        {file.url ? (
                          <img
                            src={file.url}
                            alt="preview"
                            className="w-10 h-10 object-cover rounded-lg border border-slate-700 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-indigo-950/80 border border-indigo-500/40 flex items-center justify-center shrink-0">
                            <FileVideo className="w-5 h-5 text-indigo-400" />
                          </div>
                        )}
                        <div className="overflow-hidden">
                          <p className="truncate text-white font-medium text-xs max-w-[190px]">{file.name}</p>
                          <span className="text-[10px] text-slate-500 font-mono">
                            {(file.size / 1024 / 1024).toFixed(2)} MB
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveFile(idx)}
                        disabled={submitting}
                        className="p-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-900 border border-rose-500/40 text-rose-300 transition cursor-pointer shrink-0 disabled:opacity-50"
                        title="ফাইল মুছুন"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Upload progress & stage message */}
            {submitting && (
              <div className="space-y-1.5 bg-slate-950 p-3 rounded-xl border border-amber-500/30">
                <div className="flex justify-between text-xs text-amber-400 font-mono">
                  <span className="font-bengali">{uploadStage}</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-gradient-to-r from-amber-500 to-amber-400 h-2 transition-all duration-300"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={submitting || selectedFiles.length === 0}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-['Rajdhani',sans-serif] font-black uppercase tracking-wider text-sm shadow-lg shadow-amber-500/20 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
            >
              {submitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>আপলোড ও প্রসেসিং হচ্ছে...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>
                    {additionalSubId ? 'অতিরিক্ত প্রমাণ নিশ্চিত করুন' : 'ম্যাচ প্রমাণ নিশ্চিত ও জমা দিন'}
                  </span>
                </>
              )}
            </button>
          </form>
        </div>

        {/* Dispute Appeal Modal */}
        {disputeModalOpen && (
          <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/85 backdrop-blur-xs">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm p-4 space-y-3 font-sans">
              <h3 className="font-['Rajdhani',sans-serif] font-bold text-base text-white">
                ম্যাচ ফলাফলে আপত্তি জানান (Dispute Appeal)
              </h3>
              <p className="text-xs text-slate-400 font-bengali">
                কেন আপনি মনে করেন ফলাফলটি সঠিক নয় তা বিস্তারিত লিখুন। এডমিন আপনার আপিল পুনঃনিরীক্ষণ করে সমাধান করবেন।
              </p>
              <textarea
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="আপনার আপত্তির কারণ লিখুন..."
                rows={3}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-amber-500"
              />
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setDisputeModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  onClick={handleDisputeSubmit}
                  disabled={disputeSubmitting || !disputeReason.trim()}
                  className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold font-bengali cursor-pointer disabled:opacity-50"
                >
                  {disputeSubmitting ? 'জমা হচ্ছে...' : 'আপত্তি পাঠান'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
