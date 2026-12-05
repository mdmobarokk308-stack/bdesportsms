import React, { useState, useMemo } from 'react';
import {
  Bell,
  CheckCheck,
  Clock,
  Gamepad2,
  Sparkles,
  Trash2,
  X,
  Wallet,
  KeyRound,
  ShoppingBag,
  ChevronRight,
} from 'lucide-react';
import { AppNotification } from '../types';

interface NotificationModalProps {
  notifications: AppNotification[];
  onClose: () => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onDeleteNotification?: (id: string) => void;
  onNotificationClick: (notification: AppNotification) => void;
}

type NotifFilterKey = 'all' | 'deposit' | 'match' | 'room' | 'shop' | 'offer';

function resolveNotificationCategory(item: AppNotification): Exclude<NotifFilterKey, 'all'> {
  const cat = (item.category || '').toLowerCase();
  const text = `${item.title || ''} ${item.message || ''}`.toLowerCase();

  if (cat === 'room' || text.includes('room id') || text.includes('রুম আইডি') || text.includes('পাসওয়ার্ড')) {
    return 'room';
  }
  if (
    cat === 'deposit' ||
    item.linkTab === 'wallet' ||
    text.includes('ডিপোজিট') ||
    text.includes('অ্যাড মানি') ||
    text.includes('উইথড্র') ||
    text.includes('ওয়ালেট') ||
    text.includes('ক্যাশআউট') ||
    text.includes('ব্যালেন্স')
  ) {
    return 'deposit';
  }
  if (
    cat === 'shop' ||
    item.linkTab === 'shop' ||
    text.includes('ডায়মন্ড') ||
    text.includes('টপ-আপ') ||
    text.includes('ভল্ট') ||
    text.includes('diamond')
  ) {
    return 'shop';
  }
  if (cat === 'offer' || text.includes('অফার') || text.includes('প্রাইজমানি') || text.includes('বোনাস')) {
    return 'offer';
  }
  return 'match';
}

function getCategoryMeta(resolvedCat: Exclude<NotifFilterKey, 'all'>, item: AppNotification) {
  switch (resolvedCat) {
    case 'deposit':
      return {
        badgeText: '💰 অ্যাড মানি ও ওয়ালেট',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
        iconBoxClass: 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm shadow-emerald-500/20',
        actionLabel: 'ওয়ালেটে যান',
        Icon: Wallet,
      };
    case 'room':
      return {
        badgeText: '🔑 রুম আইডি ও পাসওয়ার্ড',
        badgeClass: 'bg-cyan-100 text-cyan-800 border-cyan-200',
        iconBoxClass: 'bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-sm shadow-cyan-500/20',
        actionLabel: 'রুম আইডি দেখুন',
        Icon: KeyRound,
      };
    case 'shop':
      return {
        badgeText: '💎 ডায়মন্ড টপ-আপ শপ',
        badgeClass: 'bg-purple-100 text-purple-800 border-purple-200',
        iconBoxClass: 'bg-gradient-to-br from-purple-500 to-indigo-600 text-white shadow-sm shadow-purple-500/20',
        actionLabel: 'ডায়মন্ড শপে যান',
        Icon: ShoppingBag,
      };
    case 'offer':
      return {
        badgeText: '🎁 অফার ও নোটিশ',
        badgeClass: 'bg-pink-100 text-pink-800 border-pink-200',
        iconBoxClass: 'bg-gradient-to-br from-pink-500 to-rose-600 text-white shadow-sm shadow-pink-500/20',
        actionLabel: item.linkTab === 'profile' ? 'প্রোফাইলে যান' : 'বিস্তারিত দেখুন',
        Icon: Sparkles,
      };
    case 'match':
    default:
      return {
        badgeText: '🎮 ম্যাচ ও জয়েন আপডেট',
        badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
        iconBoxClass: 'bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-sm shadow-amber-500/20',
        actionLabel:
          item.linkTab === 'my_matches' ||
          `${item.title || ''} ${item.message || ''}`.includes('স্লট') ||
          `${item.title || ''} ${item.message || ''}`.includes('জয়েন করেছেন')
            ? 'মাই ম্যাচে যান'
            : 'টুর্নামেন্টে যান',
        Icon: Gamepad2,
      };
  }
}

export const NotificationModal: React.FC<NotificationModalProps> = ({
  notifications,
  onClose,
  onMarkAllRead,
  onClearAll,
  onDeleteNotification,
  onNotificationClick,
}) => {
  const [activeFilter, setActiveFilter] = useState<NotifFilterKey>('all');
  const safeNotifications = notifications || [];
  const unreadCount = safeNotifications.filter((n) => !n.read).length;

  const counts = useMemo(() => {
    const map: Record<NotifFilterKey, number> = {
      all: safeNotifications.length,
      deposit: 0,
      match: 0,
      room: 0,
      shop: 0,
      offer: 0,
    };
    safeNotifications.forEach((n) => {
      const c = resolveNotificationCategory(n);
      map[c] = (map[c] || 0) + 1;
    });
    return map;
  }, [safeNotifications]);

  const filteredNotifications = useMemo(() => {
    if (activeFilter === 'all') return safeNotifications;
    return safeNotifications.filter((n) => resolveNotificationCategory(n) === activeFilter);
  }, [safeNotifications, activeFilter]);

  const filterTabs: { key: NotifFilterKey; label: string; emoji: string }[] = [
    { key: 'all', label: 'সব মেসেজ', emoji: '🔔' },
    { key: 'deposit', label: 'অ্যাড মানি / ওয়ালেট', emoji: '💰' },
    { key: 'match', label: 'ম্যাচ জয়েন', emoji: '🎮' },
    { key: 'room', label: 'রুম আইডি', emoji: '🔑' },
    { key: 'shop', label: 'ডায়মন্ড শপ', emoji: '💎' },
    { key: 'offer', label: 'অফার ও নোটিশ', emoji: '🎁' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/75 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-3xl w-full max-w-md max-h-[88vh] flex flex-col shadow-2xl overflow-hidden border border-slate-200 dark:border-slate-800 animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-amber-400 to-yellow-500 flex items-center justify-center text-slate-950 shadow-md shadow-amber-500/30">
              <Bell className="w-5 h-5 fill-slate-950 stroke-[2.5]" />
            </div>
            <div>
              <h3 className="font-rajdhani text-lg font-black text-white flex items-center gap-2 tracking-wide">
                NOTIFICATIONS
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-red-500 text-white text-xs font-bold font-rajdhani animate-pulse">
                    {unreadCount} NEW
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-amber-300/90 font-bengali font-medium">
                অ্যাড মানি, ম্যাচ জয়েন, রুম আইডি ও সকল আপডেট
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Category Filter Tabs (Shows which notification belongs to which section) */}
        <div className="px-3 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {filterTabs.map((tab) => {
            const isActive = activeFilter === tab.key;
            const count = counts[tab.key] || 0;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveFilter(tab.key)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bengali font-bold whitespace-nowrap flex items-center gap-1.5 transition cursor-pointer shrink-0 border ${
                  isActive
                    ? 'bg-slate-900 dark:bg-purple-600 text-amber-400 dark:text-white border-slate-900 dark:border-purple-600 shadow-xs'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <span>{tab.emoji}</span>
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-rajdhani font-extrabold ${
                    isActive ? 'bg-amber-400 dark:bg-slate-950 text-slate-950 dark:text-amber-300' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Action bar */}
        {safeNotifications.length > 0 && (
          <div className="px-4 py-2 bg-slate-100/70 dark:bg-slate-800/60 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs font-rajdhani font-bold">
            <button
              onClick={onMarkAllRead}
              className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 flex items-center gap-1 cursor-pointer transition"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>সব পড়া হয়েছে (Mark Read)</span>
            </button>

            <button
              onClick={onClearAll}
              className="text-rose-500 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 flex items-center gap-1 cursor-pointer transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>সব মুছুন (Clear All)</span>
            </button>
          </div>
        )}

        {/* Notifications List */}
        <div className="p-3 overflow-y-auto space-y-2.5 flex-1 bg-slate-50/40 dark:bg-slate-950/40">
          {filteredNotifications.length === 0 ? (
            <div className="py-12 text-center text-slate-400">
              <div className="w-14 h-14 rounded-full bg-slate-100 dark:bg-slate-800 mx-auto flex items-center justify-center text-slate-400 mb-3">
                <Bell className="w-7 h-7 stroke-[1.5]" />
              </div>
              <p className="font-bengali font-bold text-base text-slate-600 dark:text-slate-300">
                এই ক্যাটাগরিতে কোনো নোটিফিকেশন নেই
              </p>
              <p className="text-xs font-bengali text-slate-400 dark:text-slate-500 mt-1">
                অ্যাড মানি, ম্যাচ জয়েন বা রুম আইডি আপডেট আসলে এখানে দেখতে পাবেন!
              </p>
            </div>
          ) : (
            filteredNotifications.map((item) => {
              const resolvedCat = resolveNotificationCategory(item);
              const meta = getCategoryMeta(resolvedCat, item);
              const IconComponent = meta.Icon;

              return (
                <div
                  key={item.id}
                  onClick={() => onNotificationClick(item)}
                  className={`p-3 rounded-2xl transition cursor-pointer flex gap-3 items-start border shadow-2xs ${
                    item.read
                      ? 'bg-white dark:bg-slate-800/90 border-slate-200/80 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600'
                      : 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-300/80 dark:border-amber-700/60 hover:bg-amber-100/70 dark:hover:bg-amber-900/40'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${meta.iconBoxClass}`}
                  >
                    <IconComponent className="w-5 h-5 stroke-[2.2]" />
                  </div>

                  <div className="flex-1 min-w-0">
                    {/* Section / Place Badge */}
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bengali font-bold border ${meta.badgeClass}`}
                      >
                        {meta.badgeText}
                      </span>
                      {!item.read && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-rajdhani font-extrabold text-amber-600 dark:text-amber-400">
                          <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                          NEW
                        </span>
                      )}
                    </div>

                    <h4
                      className={`text-sm font-bengali leading-snug ${
                        item.read ? 'font-bold text-slate-800 dark:text-slate-200' : 'font-black text-slate-950 dark:text-white'
                      }`}
                    >
                      {item.title}
                    </h4>

                    <p className="text-xs font-bengali text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                      {item.message}
                    </p>

                    <div className="flex items-center justify-between gap-2 mt-2.5 pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-1 text-[11px] text-slate-400 font-rajdhani font-semibold">
                        <Clock className="w-3 h-3" />
                        <span>{item.timestamp}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg bg-slate-900 text-amber-400 text-[11px] font-bengali font-bold hover:bg-slate-800 transition">
                          <span>{meta.actionLabel}</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </span>

                        {onDeleteNotification && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteNotification(item.id);
                            }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition cursor-pointer"
                            title="মুছে ফেলুন"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

