import React from 'react';
import { X, Key, Shield, Copy, Check, AlertCircle } from 'lucide-react';
import { Match, User } from '../types';

interface RoomDetailsModalProps {
  match: Match;
  user: User;
  onClose: () => void;
  onToast?: (msg: string) => void;
  onRefresh?: () => void | Promise<void>;
}

export const RoomDetailsModal: React.FC<RoomDetailsModalProps> = ({
  match,
  user,
  onClose,
  onToast,
  onRefresh,
}) => {
  const [copied, setCopied] = React.useState(false);
  const isJoined = !user.isGuest && (match.joinedPlayers || []).some(
    (p) =>
      (Boolean(p.userId) && Boolean(user.id) && p.userId === user.id) ||
      (Boolean(p.username) && Boolean(user.username) && p.username === user.username) ||
      (Boolean(p.uid) && Boolean(user.freeFireUid) && p.uid === user.freeFireUid)
  );

  const handleCopyCredentials = () => {
    const text = `Room ID: ${match.roomId || 'Not set'}\nPassword: ${match.roomPass || 'Not set'}`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    if (onToast) {
      onToast('✅ Room ID & Password copied to clipboard!');
    }
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4 font-rajdhani">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 text-white shadow-2xl space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold">
              <Key className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-orbitron font-bold text-sm text-white">Room Credentials</h3>
              <p className="text-[11px] text-slate-400">{match.title}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-full bg-slate-800 hover:bg-slate-700 cursor-pointer">
            <X className="w-5 h-5 text-slate-300" />
          </button>
        </div>

        {isJoined ? (
          <div className="space-y-4">
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400 font-bold uppercase tracking-wider">Room ID</span>
                <span className="font-mono font-bold text-amber-400 text-base">{match.roomId || 'Pending (অপেক্ষা করুন)'}</span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-3">
                <span className="text-xs text-slate-400 font-bold uppercase tracking-wider">Password</span>
                <span className="font-mono font-bold text-emerald-400 text-base">{match.roomPass || 'Pending (অপেক্ষা করুন)'}</span>
              </div>
            </div>

            {match.roomId && match.roomPass ? (
              <button
                onClick={handleCopyCredentials}
                className="w-full py-3.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-black rounded-xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition active:scale-98"
              >
                {copied ? <Check className="w-5 h-5" /> : <Copy className="w-5 h-5" />}
                <span>COPY ROOM DETAILS</span>
              </button>
            ) : (
              <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-300 text-xs text-center font-bengali">
                ম্যাচ শুরু হওয়ার ১৫ মিনিট আগে রুম আইডি ও পাসওয়ার্ড এখানে দেওয়া হবে।
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-2xl text-red-400 text-xs text-center font-bengali space-y-2">
            <AlertCircle className="w-8 h-8 mx-auto text-red-500" />
            <p className="font-bold text-sm">আপনি এই ম্যাচে জয়েন করেননি!</p>
            <p className="text-slate-300">রুম আইডি ও পাসওয়ার্ড দেখতে প্রথমে ম্যাচে এন্ট্রি ফি দিয়ে জয়েন করুন।</p>
          </div>
        )}
      </div>
    </div>
  );
};
