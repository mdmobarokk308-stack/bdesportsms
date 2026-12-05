import React, { useState } from 'react';
import {
  Bell,
  Wallet,
  RotateCw,
  Volume2,
} from 'lucide-react';
import { BannerSlide, Match, MatchCategoryKey } from '../types';
import { MATCH_CATEGORIES } from '../data/mockData';
import { getTournamentImage } from '../data/categoryImages';
import { isCategoryMatch } from '../api';
import { HeroBannerSlider } from './HeroBannerSlider';

interface PlayScreenProps {
  matches: Match[];
  banners: BannerSlide[];
  telegramLink?: string;
  onSelectCategory: (categoryId: MatchCategoryKey) => void;
  onOpenShop: () => void;
  unreadNotificationsCount: number;
  onOpenNotifications: () => void;
  userBalance: number;
  onOpenWallet: () => void;
  tournamentImages?: Record<string, string>;
  onRefresh?: () => Promise<void> | void;
  noticeText?: string;
}

const getCategoryBadgeBg = (tag?: string): string => {
  const t = (tag || '').toUpperCase();
  if (t === 'BR') return '#ea580c';
  if (t === 'BPL') return '#f59e0b';
  if (t === 'BSS') return '#d97706';
  if (t === 'SLAYER') return '#db2777';
  if (t === 'LW') return '#dc2626';
  if (t === 'HEADHOST' || t === 'HEADSHOT') return '#b91c1c';
  if (t === 'CS') return '#0284c7';
  if (t === 'LTW') return '#8b5cf6';
  if (t === 'FREE') return '#10b981';
  if (t.includes('SPECIAL')) return '#7c3aed';
  return '#f59e0b';
};

export const PlayScreen: React.FC<PlayScreenProps> = ({
  matches,
  banners,
  telegramLink,
  onSelectCategory,
  onOpenShop,
  unreadNotificationsCount,
  onOpenNotifications,
  userBalance,
  onOpenWallet,
  tournamentImages,
  onRefresh,
  noticeText,
}) => {
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefresh = async () => {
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

  return (
    <div className="w-full pb-24 text-slate-900 dark:text-slate-100 bg-[#f1f5f9] dark:bg-[#0b0f19] min-h-full font-sans select-none">
      {/* Top Header Bar matching user reference */}
      <div className="sticky top-0 z-30 bg-white dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between shadow-xs">
        {/* Left: Logo & Brand */}
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl overflow-hidden bg-slate-950 border border-amber-400/50 p-0.5 shadow-sm flex items-center justify-center shrink-0">
            <img
              src="/bdesports_logo.png"
              alt="BD ESPORTS MS"
              className="w-full h-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = '/golden_logo.png';
              }}
            />
          </div>
          <div>
            <div className="flex items-center gap-1.5 leading-none">
              <span className="font-orbitron font-black text-sm tracking-wide text-[#00b4d8]">BD</span>
              <span className="font-orbitron font-black text-sm tracking-wide text-[#f59e0b]">ESPORTS</span>
              <span className="bg-gradient-to-r from-red-500 to-orange-500 text-white font-extrabold text-[10px] px-1.5 py-0.5 rounded-md leading-none shadow-xs">
                MS
              </span>
            </div>
            <p className="text-[9px] font-bold text-slate-400 dark:text-slate-500 tracking-wider font-sans mt-0.5">
              FREE FIRE TOURNAMENTS
            </p>
          </div>
        </div>

        {/* Right: Wallet, Refresh & Bell */}
        <div className="flex items-center gap-1.5">
          {/* Wallet Balance Pill */}
          <button
            onClick={onOpenWallet}
            className="flex items-center gap-1 px-2.5 py-1 rounded-full border border-amber-300 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/40 hover:bg-amber-100/60 dark:hover:bg-amber-900/50 active:scale-95 transition cursor-pointer shadow-xs"
          >
            <Wallet className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
            <span className="font-orbitron font-extrabold text-xs text-amber-700 dark:text-amber-300">৳{userBalance}</span>
          </button>

          {/* Refresh Button */}
          <button
            onClick={handleRefresh}
            className={`w-8 h-8 rounded-full border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 flex items-center justify-center text-teal-500 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-700 active:scale-95 transition cursor-pointer shadow-xs ${
              isRefreshing ? 'animate-spin' : ''
            }`}
            title="রিফ্রেশ"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          {/* Notifications Bell */}
          <button
            onClick={onOpenNotifications}
            className="w-8 h-8 rounded-full border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 active:scale-95 transition cursor-pointer shadow-xs relative"
            title="নোটিফিকেশন"
          >
            <Bell className="w-4 h-4 text-slate-600 dark:text-slate-300" />
            {unreadNotificationsCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-600 text-white text-[9px] font-black flex items-center justify-center border-2 border-white dark:border-slate-900">
                {unreadNotificationsCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Hero Banner Slider */}
      <div className="px-3.5 pt-3">
        <HeroBannerSlider
          banners={banners}
          telegramLink={telegramLink}
          onSelectCategory={onSelectCategory}
          onOpenShop={onOpenShop}
          onOpenWallet={onOpenWallet}
        />
      </div>

      {/* Marquee Announcement Bar */}
      <div className="mx-3.5 mt-3 mb-1 px-3 py-2 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-900/60 flex items-center gap-2.5 shadow-xs overflow-hidden">
        <Volume2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
        <div className="overflow-hidden whitespace-nowrap text-xs text-amber-950 dark:text-amber-200 font-medium font-bengali flex-1">
          <span className="inline-block animate-marquee">
            {noticeText || 'WELCOME TO BD ESPORTS MS 💖 ফ্রি-ফায়ার আইডির নাম গেম থেকে কপি করে দিবেন 📋 ক্লাসিক ম্যাচ এ গাড়ি চালানো যাবে না 🚗 সময় মত জয়েন করবেন!'}
          </span>
        </div>
      </div>

      {/* Centered Brand Title */}
      <div className="flex items-center justify-center gap-2 py-2">
        <h2 className="font-orbitron font-black text-xl tracking-wider flex items-center gap-1.5">
          <span className="text-[#00b4d8]">BD</span>
          <span className="text-[#f59e0b]">ESPORTS</span>
        </h2>
        <span className="bg-gradient-to-r from-red-500 to-orange-500 text-white font-black text-xs px-2.5 py-0.5 rounded-lg shadow-xs">
          MS
        </span>
      </div>

      {/* 2-Column Category Grid matching reference */}
      <div className="px-3.5 pb-6">
        <div className="grid grid-cols-2 gap-3.5">
          {MATCH_CATEGORIES.map((cat) => {
            const count = matches.filter((m) => isCategoryMatch(m.category, cat.id) && m.status !== 'completed' && m.status !== 'cancelled').length;
            const customImg = (tournamentImages?.[cat.id] && tournamentImages[cat.id].trim() !== '') ? tournamentImages[cat.id] : cat.image;
            const badgeBg = getCategoryBadgeBg(cat.tag || cat.id);

            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => onSelectCategory(cat.id as MatchCategoryKey)}
                className="bg-white dark:bg-slate-900 rounded-2xl overflow-hidden shadow-[0_2px_12px_rgba(0,0,0,0.06)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.35)] border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition duration-200 flex flex-col active:scale-[0.98] cursor-pointer text-left"
              >
                {/* 100% Crisp Artwork Image with Category Tag Badge */}
                <div className="relative h-28 sm:h-32 w-full overflow-hidden bg-slate-900">
                  <img
                    src={customImg}
                    alt={cat.title}
                    className="w-full h-full object-cover"
                    loading="lazy"
                    onError={(e) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = cat.image || getTournamentImage(cat.id);
                    }}
                  />
                  <span
                    className="absolute top-2 right-2 px-2.5 py-0.5 rounded-md font-orbitron font-black text-[11px] text-white shadow-md uppercase tracking-wider leading-tight"
                    style={{ backgroundColor: badgeBg }}
                  >
                    {cat.tag || 'BR'}
                  </span>
                  {count > 0 && (
                    <div className="absolute bottom-2 left-2 px-2.5 py-0.5 rounded-full bg-slate-950/80 backdrop-blur-xs border border-emerald-400/40 flex items-center gap-1.5 shadow-md">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_#34d399]" />
                      <span className="font-rajdhani font-extrabold text-[10px] text-emerald-400 uppercase tracking-wider leading-tight">
                        {count} ACTIVE
                      </span>
                    </div>
                  )}
                </div>

                {/* Bottom info */}
                <div className="p-2.5 sm:p-3 flex flex-col justify-between flex-1 bg-white dark:bg-slate-900">
                  <h3 className="font-orbitron font-black text-xs sm:text-sm text-slate-900 dark:text-white tracking-wide leading-tight truncate">
                    {cat.title}
                  </h3>
                  <div className="flex items-center gap-1.5 mt-1.5">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        count > 0
                          ? 'bg-emerald-500 animate-pulse shadow-[0_0_6px_rgba(16,185,129,0.85)]'
                          : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    />
                    <span
                      className={`text-[11px] font-sans ${
                        count > 0
                          ? 'text-slate-700 dark:text-slate-200 font-semibold'
                          : 'text-slate-500 dark:text-slate-400 font-medium'
                      }`}
                    >
                      {count === 1 ? '1 Match found' : `${count} Matches found`}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
