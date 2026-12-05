import React, { useState, useEffect } from 'react';
import { ArrowLeft, CheckCircle2, AlertCircle } from 'lucide-react';
import confetti from 'canvas-confetti';
import { Match, User as UserType } from '../types';

interface JoinMatchModalProps {
  match: Match;
  user: UserType;
  onClose: () => void;
  onConfirmJoin: (
    matchId: string,
    slot: number,
    ign: string,
    uid: string,
    entryMode?: 'Solo' | 'Duo',
    ign2?: string,
    uid2?: string
  ) => void;
  onOpenDeposit: () => void;
}

export const JoinMatchModal: React.FC<JoinMatchModalProps> = ({
  match,
  user,
  onClose,
  onConfirmJoin,
  onOpenDeposit,
}) => {
  // Determine if this match allows Duo selection based on match entryType or category
  const isDuoAllowed =
    match.entryType === 'Duo' ||
    match.category === 'cs_2v2' ||
    match.category === 'br_match' ||
    (match.title && match.title.toLowerCase().includes('duo'));

  // Default mode: if Duo match, user can toggle between Solo and Duo; if Solo match, only Solo
  const [selectedMode, setSelectedMode] = useState<'Solo' | 'Duo'>('Solo');

  // Player Names & UIDs
  const [player1Name, setPlayer1Name] = useState(user.freeFireIgn || user.username || '');
  const [player1Uid, setPlayer1Uid] = useState(user.freeFireUid || '');
  const [player2Name, setPlayer2Name] = useState('');
  const [player2Uid, setPlayer2Uid] = useState('');
  const [error, setError] = useState('');

  // Calculate dynamic entry fee based on selected mode (1x for Solo, 2x for Duo)
  const baseEntryFee = Number(match.entryFee) || 0;
  const calculatedFee = selectedMode === 'Duo' ? baseEntryFee * 2 : baseEntryFee;
  const hasEnoughBalance = user.balance >= calculatedFee;

  // Find next available slot automatically
  const takenSlots = new Set((match.joinedPlayers || []).map((p) => Number(p.slot)));
  let firstFreeSlot = 1;
  while (takenSlots.has(firstFreeSlot) && firstFreeSlot <= (match.totalSlots || 48)) {
    firstFreeSlot++;
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!player1Name.trim()) {
      setError('অনুগ্রহ করে Player 1 Name দিন।');
      return;
    }
    if (selectedMode === 'Duo' && !player2Name.trim()) {
      setError('অনুগ্রহ করে Player 2 Name দিন।');
      return;
    }
    if (!hasEnoughBalance && calculatedFee > 0) {
      setError('অপর্যাপ্ত ওয়ালেট ব্যালেন্স! অনুগ্রহ করে ওয়ালেটে টাকা অ্যাড করুন।');
      return;
    }

    try {
      confetti({
        particleCount: 80,
        spread: 60,
        origin: { y: 0.6 },
      });
    } catch {}

    onConfirmJoin(
      match.id,
      firstFreeSlot,
      player1Name.trim(),
      player1Uid.trim() || user.freeFireUid || '',
      selectedMode,
      selectedMode === 'Duo' ? player2Name.trim() : undefined,
      selectedMode === 'Duo' ? (player2Uid.trim() || undefined) : undefined
    );
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
      <div
        id="join-match-container"
        className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl shadow-2xl overflow-hidden flex flex-col my-auto border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 animate-in zoom-in-95 duration-200"
      >
        {/* Header Bar: < Join Match */}
        <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 transition cursor-pointer active:scale-95"
            title="ব্যাকে যান"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="text-base sm:text-lg font-black font-['Rajdhani',sans-serif] tracking-wide text-slate-900 dark:text-white">
            Join Match
          </h2>
        </div>

        {/* Content Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
          {/* Match Title & Schedule Time */}
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white leading-snug font-['Rajdhani',sans-serif]">
              {match.title}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1 font-medium">
              <span>{match.scheduleTime || 'আজকের ম্যাচ'}</span>
              <span>💕</span>
            </p>
          </div>

          {/* Two Summary Cards: Prize Pool & Entry Fee */}
          <div className="grid grid-cols-2 gap-3">
            {/* Card 1: Prize Pool */}
            <div className="bg-slate-50 dark:bg-slate-800/80 rounded-2xl p-3 border border-slate-200/80 dark:border-slate-700/80">
              <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium block">
                Prize Pool
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-bold block mt-1">
                Win Prize:
              </span>
              <span className="text-sm sm:text-base font-black text-emerald-600 dark:text-emerald-400 font-mono mt-0.5 block">
                {match.winPrize || 0} TK
              </span>
            </div>

            {/* Card 2: Entry Fee (Dynamic 1x or 2x based on Solo / Duo) */}
            <div className="bg-slate-50 dark:bg-slate-800/80 rounded-2xl p-3 border border-slate-200/80 dark:border-slate-700/80">
              <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium block">
                Entry Fee:
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-bold block mt-1">
                Entry Fee:
              </span>
              <span className="text-sm sm:text-base font-black text-amber-500 font-mono mt-0.5 block">
                {calculatedFee === 0 ? 'FREE' : `${calculatedFee} TK`}
              </span>
            </div>
          </div>

          {/* Bengali Attention / Notice Box */}
          <div className="border border-amber-300/80 dark:border-amber-500/40 bg-amber-50/60 dark:bg-amber-950/20 rounded-2xl p-3 text-center">
            <p className="text-xs sm:text-sm font-bengali font-bold text-amber-600 dark:text-amber-400">
              *অবশ্যই এখানে আপনার গেমের নামটি দিয়ে জয়েন করবেন।
            </p>
          </div>

          {/* Solo / Duo Mode Selection Buttons */}
          <div className="flex items-center gap-3 pt-1">
            {/* Solo Button - Always present */}
            <button
              type="button"
              onClick={() => {
                setSelectedMode('Solo');
                setError('');
              }}
              className={`px-6 py-1.5 rounded-xl text-xs sm:text-sm font-bold font-rajdhani tracking-wider transition cursor-pointer active:scale-95 ${
                selectedMode === 'Solo'
                  ? 'bg-emerald-500/15 border-2 border-emerald-500 text-emerald-600 dark:text-emerald-400 font-black shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
              }`}
            >
              Solo
            </button>

            {/* Duo Button - Present ONLY if match allows Duo */}
            {isDuoAllowed && (
              <button
                type="button"
                onClick={() => {
                  setSelectedMode('Duo');
                  setError('');
                }}
                className={`px-6 py-1.5 rounded-xl text-xs sm:text-sm font-bold font-rajdhani tracking-wider transition cursor-pointer active:scale-95 ${
                  selectedMode === 'Duo'
                    ? 'bg-emerald-500/15 border-2 border-emerald-500 text-emerald-600 dark:text-emerald-400 font-black shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                Duo
              </button>
            )}
          </div>

          {/* Player Name & UID Input Fields (2-column layout: Left = Name, Right = UID) */}
          <div className="space-y-3 pt-1">
            {/* Player 1: Name (Left) & UID (Right) */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              <input
                id="join-player-1-input"
                type="text"
                value={player1Name}
                onChange={(e) => {
                  setPlayer1Name(e.target.value);
                  setError('');
                }}
                placeholder="Player 1 Name"
                className="w-full px-3.5 py-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-medium text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 transition"
              />
              <input
                id="join-player-1-uid-input"
                type="text"
                value={player1Uid}
                onChange={(e) => {
                  setPlayer1Uid(e.target.value);
                  setError('');
                }}
                placeholder="Player 1 UID"
                className="w-full px-3.5 py-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-medium text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 transition"
              />
            </div>

            {/* Player 2: Name (Left) & UID (Right) (Only shown when Duo mode is active) */}
            {selectedMode === 'Duo' && (
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3 animate-in fade-in slide-in-from-top-2 duration-200">
                <input
                  id="join-player-2-input"
                  type="text"
                  value={player2Name}
                  onChange={(e) => {
                    setPlayer2Name(e.target.value);
                    setError('');
                  }}
                  placeholder="Player 2 Name"
                  className="w-full px-3.5 py-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-medium text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 transition"
                />
                <input
                  id="join-player-2-uid-input"
                  type="text"
                  value={player2Uid}
                  onChange={(e) => {
                    setPlayer2Uid(e.target.value);
                    setError('');
                  }}
                  placeholder="Player 2 UID"
                  className="w-full px-3.5 py-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs sm:text-sm font-medium text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 transition"
                />
              </div>
            )}
          </div>

          {/* Error Message */}
          {error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-xl text-rose-600 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Insufficient Balance Status */}
          {!hasEnoughBalance && calculatedFee > 0 && (
            <div className="flex items-center justify-between p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-600 dark:text-rose-300">
              <div>
                <span className="block font-medium">অপর্যাপ্ত ওয়ালেট ব্যালেন্স</span>
                <span className="font-bold">বর্তমান: ৳{user.balance} • প্রয়োজন: ৳{calculatedFee}</span>
              </div>
              <button
                type="button"
                onClick={onOpenDeposit}
                className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold font-rajdhani uppercase tracking-wider cursor-pointer shadow-xs active:scale-95 transition"
              >
                + Add Money
              </button>
            </div>
          )}

          {/* Join Now! Button */}
          <div className="pt-2">
            <button
              id="confirm-join-match-btn"
              type="submit"
              className="w-full py-3.5 sm:py-4 rounded-2xl bg-[#f59e0b] hover:bg-[#d97706] text-white font-black font-['Rajdhani',sans-serif] text-base sm:text-lg tracking-wider shadow-lg shadow-amber-500/25 cursor-pointer active:scale-98 transition flex items-center justify-center gap-2"
            >
              Join Now!
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
