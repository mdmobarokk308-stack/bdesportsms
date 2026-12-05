import React from 'react';
import {
  User as UserIcon,
  Wallet,
  Landmark,
  Share2,
  BookOpen,
  Trophy,
  Code2,
  Smartphone,
  LogOut,
  ShieldCheck,
  Send,
  ChevronRight,
  Sparkles,
  Moon,
  Sun,
} from 'lucide-react';
import { User } from '../types';

interface ProfileScreenProps {
  user: User;
  telegramLink?: string;
  onOpenWallet: () => void;
  onOpenWithdraw: () => void;
  onOpenEditProfile: () => void;
  onOpenRules: () => void;
  onOpenTopPlayers: () => void;
  onOpenDeveloper: () => void;
  onOpenReferEarn: () => void;
  onOpenInstall: () => void;
  onOpenLanding: () => void;
  isAdminMode?: boolean;
  onOpenAdmin: () => void;
  onLogout: () => void;
  isDarkTheme?: boolean;
  onToggleTheme?: () => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  user,
  telegramLink,
  onOpenWallet,
  onOpenWithdraw,
  onOpenEditProfile,
  onOpenRules,
  onOpenTopPlayers,
  onOpenDeveloper,
  onOpenReferEarn,
  onOpenInstall,
  onOpenLanding,
  isAdminMode,
  onOpenAdmin,
  onLogout,
  isDarkTheme = false,
  onToggleTheme,
}) => {
  return (
    <div className="w-full bg-[#f8fafc] dark:bg-[#0b0f19] min-h-full pb-10 text-slate-800 dark:text-slate-100 transition-colors duration-200">
      {/* Top Banner / User Card */}
      <div className="bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white p-5 rounded-b-3xl shadow-xl border-b border-amber-500/20">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-amber-400 to-orange-500 p-0.5 shadow-lg flex items-center justify-center">
              <div className="w-full h-full rounded-2xl bg-slate-950 flex items-center justify-center overflow-hidden">
                <img
                  src="/bdesports_logo.png"
                  alt="BD ESPORTS MS"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
            <div>
              <h2 className="font-orbitron font-extrabold text-base tracking-wide text-white">
                {user.username}
              </h2>
              <p className="text-xs text-amber-300 font-mono">UID: {user.freeFireUid || 'Not set'}</p>
            </div>
          </div>
          <button
            onClick={onOpenEditProfile}
            className="px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-xl text-xs font-bold text-white transition cursor-pointer"
          >
            EDIT
          </button>
        </div>

        {/* Balance Card */}
        <div className="bg-slate-900/80 border border-slate-700/80 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] text-slate-400 font-bold uppercase tracking-wider block">
              Wallet Balance
            </span>
            <span className="font-orbitron font-black text-2xl text-amber-400">
              ৳{user.balance || 0}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onOpenWallet}
              className="px-4 py-2 bg-gradient-to-r from-emerald-500 to-teal-500 text-black font-black text-xs rounded-xl shadow-md cursor-pointer active:scale-95 transition"
            >
              + ADD MONEY
            </button>
            <button
              onClick={onOpenWithdraw}
              className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-slate-600 cursor-pointer active:scale-95 transition"
            >
              WITHDRAW
            </button>
          </div>
        </div>
      </div>

      {/* Profile Menu List */}
      <div className="px-4 pt-4 space-y-2.5">
        {/* Dark Mode Toggle Switch Card */}
        <div
          onClick={onToggleTheme}
          role="switch"
          aria-checked={isDarkTheme}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onToggleTheme?.();
            }
          }}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition duration-200 cursor-pointer select-none"
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors ${
                isDarkTheme
                  ? 'bg-indigo-500/20 text-indigo-400'
                  : 'bg-amber-500/15 text-amber-600'
              }`}
            >
              {isDarkTheme ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
            </div>
            <div className="text-left">
              <div className="flex items-center gap-2">
                <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">Dark Mode</h4>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                    isDarkTheme
                      ? 'bg-indigo-500/25 text-indigo-300 border border-indigo-500/30'
                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}
                >
                  {isDarkTheme ? 'ON / সক্রিয়' : 'OFF / নিষ্ক্রিয়'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">ডার্ক / লাইট থিম পরিবর্তন করুন</p>
            </div>
          </div>

          {/* Animated Toggle Switch */}
          <div
            className={`w-12 h-6.5 rounded-full p-0.5 transition-colors duration-300 ease-in-out flex items-center ${
              isDarkTheme ? 'bg-indigo-600 justify-end' : 'bg-slate-300 justify-start'
            }`}
          >
            <div className="w-5.5 h-5.5 rounded-full bg-white shadow-md transform transition-transform flex items-center justify-center text-[10px]">
              {isDarkTheme ? <Moon className="w-3 h-3 text-indigo-600" /> : <Sun className="w-3 h-3 text-amber-500" />}
            </div>
          </div>
        </div>

        <button
          onClick={onOpenWallet}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="text-left">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">Wallet & Transactions</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">অ্যাড মানি ও লেনদেনের ইতিহাস</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-slate-400 dark:text-slate-500" />
        </button>

        <button
          onClick={onOpenWithdraw}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/10 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <Landmark className="w-5 h-5" />
            </div>
            <div className="text-left">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">Withdraw Balance</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">বিকাশ/নগদ/রকেটে টাকা তুলুন</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-slate-400 dark:text-slate-500" />
        </button>

        {/* Refer and Earn matching Screenshot 1 */}
        <button
          id="profile-menu-refer-earn"
          onClick={onOpenReferEarn}
          className="w-full bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-950/40 dark:to-orange-950/30 border border-amber-200 dark:border-amber-700/50 hover:border-amber-300 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-400 flex items-center justify-center">
              <Share2 className="w-5 h-5" />
            </div>
            <div className="text-left">
              <div className="flex items-center gap-1.5">
                <h4 className="font-bold text-sm text-amber-950 dark:text-amber-100">Refer and Earn</h4>
                <span className="px-1.5 py-0.5 bg-amber-500 text-black text-[10px] font-black rounded-md">
                  ৳5 BONUS
                </span>
              </div>
              <p className="text-xs text-amber-800 dark:text-amber-300/80">বন্ধুদের রেফার করে আয় করুন</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-amber-600 dark:text-amber-400" />
        </button>

        <button
          onClick={onOpenTopPlayers}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-500/10 dark:bg-purple-500/20 text-purple-600 dark:text-purple-400 flex items-center justify-center">
              <Trophy className="w-5 h-5" />
            </div>
            <div className="text-left">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">Top Players</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">সেরা খেলোয়াড় ও লিডারবোর্ড</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-slate-400 dark:text-slate-500" />
        </button>

        <button
          onClick={onOpenRules}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="text-left">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">Tournament Rules</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">টুর্নামেন্টের যাবতীয় নিয়মাবলী</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-slate-400 dark:text-slate-500" />
        </button>

        {telegramLink && (
          <a
            href={telegramLink}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer block"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-500/10 dark:bg-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                <Send className="w-5 h-5" />
              </div>
              <div className="text-left">
                <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">Support Community</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">টেলিগ্রাম সাপোর্ট ও হেল্পলাইন</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 dark:text-slate-500" />
          </a>
        )}

        <button
          onClick={onOpenInstall}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="text-left">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">Install Mobile App</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">APK ডাউনলোড বা PWA ইনস্টল</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-slate-400 dark:text-slate-500" />
        </button>

        <button
          onClick={onOpenDeveloper}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Code2 className="w-5 h-5" />
            </div>
            <div className="text-left">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">Developer Info</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">অ্যাপ ভার্সন ও তথ্য</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-slate-400 dark:text-slate-500" />
        </button>

        {isAdminMode && (
          <button
            onClick={onOpenAdmin}
            className="w-full bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500 text-black flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="text-left">
                <h4 className="font-bold text-sm text-amber-500">Admin Control Panel</h4>
                <p className="text-xs text-amber-600/80">ম্যাচ ও ট্রানজেকশন ম্যানেজার</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-amber-500" />
          </button>
        )}

        <button
          onClick={onLogout}
          className="w-full bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 hover:bg-red-100 dark:hover:bg-red-950/50 rounded-2xl p-3.5 flex items-center justify-between shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-500/10 dark:bg-red-500/20 text-red-600 dark:text-red-400 flex items-center justify-center">
              <LogOut className="w-5 h-5" />
            </div>
            <div className="text-left">
              <h4 className="font-bold text-sm text-red-700 dark:text-red-400">Logout</h4>
              <p className="text-xs text-red-500 dark:text-red-400/80">একাউন্ট থেকে লগআউট করুন</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-red-400 dark:text-red-500" />
        </button>
      </div>
    </div>
  );
};
