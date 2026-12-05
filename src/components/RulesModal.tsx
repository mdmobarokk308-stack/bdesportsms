import React, { useState, useEffect } from 'react';
import {
  X,
  ChevronLeft,
  ShieldAlert,
  Sparkles,
  BookOpen,
  Swords,
  Crosshair,
  Flame,
  Award,
} from 'lucide-react';
import { Match, AppSettings } from '../types';
import {
  RULE_CATEGORY_KEYS,
  RuleCategoryKey,
  getRulesForCategory,
  getEffectiveRulesForMatch,
  getMatchCategoryRuleKey,
} from '../data/tournamentRulesData';

interface RulesModalProps {
  onClose: () => void;
  settings?: AppSettings;
  selectedMatch?: Match | null;
  allMatches?: Match[];
}

export const RulesModal: React.FC<RulesModalProps> = ({
  onClose,
  settings,
  selectedMatch,
  allMatches,
}) => {
  // Default to the category of the selected match if provided, otherwise 'Solo FullMap'
  const initialCategory: RuleCategoryKey = selectedMatch
    ? getMatchCategoryRuleKey(selectedMatch)
    : 'Solo FullMap';

  const [activeTab, setActiveTab] = useState<RuleCategoryKey | 'MATCH_CUSTOM'>(
    selectedMatch ? 'MATCH_CUSTOM' : initialCategory
  );

  const [activeMatch, setActiveMatch] = useState<Match | null>(selectedMatch || null);

  // If user picks a specific match
  const matchRulesInfo = activeMatch
    ? getEffectiveRulesForMatch(activeMatch, settings)
    : null;

  const categoryRulesInfo =
    activeTab !== 'MATCH_CUSTOM'
      ? getRulesForCategory(activeTab, settings)
      : null;

  const currentRulesText =
    activeTab === 'MATCH_CUSTOM' && matchRulesInfo
      ? matchRulesInfo.rules
      : categoryRulesInfo?.rules || '';

  const isCurrentPlaceholder =
    activeTab === 'MATCH_CUSTOM'
      ? Boolean(matchRulesInfo?.isPlaceholder ?? true)
      : Boolean(categoryRulesInfo?.isPlaceholder ?? true);

  const isCurrentCustom =
    !isCurrentPlaceholder &&
    (activeTab === 'MATCH_CUSTOM'
      ? Boolean(matchRulesInfo?.isMatchCustom)
      : Boolean(categoryRulesInfo?.isCustom));

  // Parse paragraphs/lines for rich formatting when valid rules are configured
  const ruleLines = isCurrentPlaceholder
    ? []
    : currentRulesText
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-3 animate-in fade-in duration-200">
      <div
        id="all-rules-card"
        className="w-full h-full sm:h-auto sm:max-h-[92vh] max-w-lg bg-white dark:bg-slate-900 sm:rounded-3xl shadow-2xl flex flex-col text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        {/* Top Header matching Video (00:01 - 00:03) */}
        <div className="bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800 px-4 py-3.5 flex items-center justify-between sticky top-0 z-20">
          <button
            type="button"
            onClick={onClose}
            className="p-1 -ml-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 cursor-pointer flex items-center gap-1 font-bold text-sm transition"
          >
            <ChevronLeft className="w-6 h-6 stroke-[2.8]" />
            <span className="font-rajdhani font-extrabold text-base">Back</span>
          </button>

          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white font-['Rajdhani',sans-serif] tracking-tight">
            All Rules
          </h2>

          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer rounded-full transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Match Selector Strip (if matches exist, allow viewing match-specific rules) */}
        {allMatches && allMatches.length > 0 && (
          <div className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-100 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs font-rajdhani">
            <span className="text-slate-500 dark:text-slate-400 font-bold shrink-0">🎯 ম্যাচ সিলেক্ট করুন:</span>
            <select
              value={activeMatch?.id || ''}
              onChange={(e) => {
                const found = allMatches.find((m) => m.id === e.target.value);
                if (found) {
                  setActiveMatch(found);
                  setActiveTab('MATCH_CUSTOM');
                } else {
                  setActiveMatch(null);
                  setActiveTab('Solo FullMap');
                }
              }}
              className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none focus:border-amber-400 max-w-[240px] truncate"
            >
              <option value="">-- সাধারণ ক্যাটাগরি রুলস --</option>
              {allMatches.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({m.scheduleTime || 'Upcoming'})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Scrollable Horizontal Pill Tabs matching Video (00:02 - 01:45) */}
        <div className="bg-slate-50/80 dark:bg-slate-950/40 border-b border-slate-100 dark:border-slate-800 px-3 py-2.5 overflow-x-auto no-scrollbar flex items-center gap-2">
          {/* If an active match has custom rules, show match tab */}
          {activeMatch && (
            <button
              type="button"
              onClick={() => setActiveTab('MATCH_CUSTOM')}
              className={`px-3 py-1.5 rounded-full border text-xs font-rajdhani font-black whitespace-nowrap transition cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'MATCH_CUSTOM'
                  ? 'bg-amber-400 border-amber-500 text-slate-950 shadow-sm ring-2 ring-amber-300/60'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>🎯 এই ম্যাচের রুলস</span>
            </button>
          )}

          {RULE_CATEGORY_KEYS.map((catKey) => (
            <button
              key={catKey}
              type="button"
              onClick={() => setActiveTab(catKey)}
              className={`px-3.5 py-1.5 rounded-full border text-xs font-rajdhani font-bold whitespace-nowrap transition cursor-pointer ${
                activeTab === catKey
                  ? 'bg-amber-100 dark:bg-amber-950/80 border-amber-400 text-slate-950 dark:text-amber-300 shadow-sm ring-2 ring-amber-300/50'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              {catKey}
            </button>
          ))}
        </div>

        {/* Rules Content Area matching Video formatting */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-3.5 font-bengali text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
          {/* Active Title Banner */}
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2 mb-1">
            <div className="flex items-center gap-2">
              <span className="font-extrabold font-orbitron text-sm text-slate-950 dark:text-white">
                {activeTab === 'MATCH_CUSTOM'
                  ? `🎯 ${activeMatch?.title || 'Selected Match'} Rules`
                  : activeTab}
              </span>
              {isCurrentCustom && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/60 text-[10px] font-bold font-rajdhani flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  <span>কাস্টমাইজড রুলস</span>
                </span>
              )}
            </div>

            <span className="text-[11px] text-slate-400 dark:text-slate-500 font-rajdhani">
              {isCurrentPlaceholder ? 'রুলস সেট করা হয়নি' : `${ruleLines.length} টি ধারা`}
            </span>
          </div>

          {/* Quick switcher buttons for "CS and Lone Wolf" as shown in Video (01:21) */}
          {activeTab === 'CS and Lone Wolf' && (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-2xl space-y-2 mb-3">
              <p className="text-xs font-bold text-amber-900 dark:text-amber-300">
                কুইক নেভিগেশন (সরাসরি রুলস দেখতে ক্লিক করুন):
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('CS 4v4')}
                  className="px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-xl text-xs font-bold font-rajdhani transition cursor-pointer"
                >
                  👉 CS 4v4 রুলস পড়ুন
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('LoneWolf 2v2')}
                  className="px-3 py-1.5 bg-sky-500 hover:bg-sky-400 text-white rounded-xl text-xs font-bold font-rajdhani transition cursor-pointer"
                >
                  👉 Lone Wolf 2v2 রুলস পড়ুন
                </button>
              </div>
            </div>
          )}

          {/* Quick switcher buttons for "Bonus Match" as shown in Video (01:44) */}
          {activeTab === 'Bonus Match' && (
            <div className="p-3 bg-purple-50 border border-purple-200 rounded-2xl space-y-2 mb-3">
              <p className="text-xs font-bold text-purple-900">
                বোনাস ম্যাচের সাধারণ রুলস পড়তে ক্লিক করুন:
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('Solo FullMap')}
                  className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold font-rajdhani transition cursor-pointer"
                >
                  👉 Solo FullMap রুলস
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('Duo FullMap')}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold font-rajdhani transition cursor-pointer"
                >
                  👉 Duo FullMap রুলস
                </button>
              </div>
            </div>
          )}

          {/* Render Clear Unconfigured Notice OR Parsed Valid Rule Lines */}
          {isCurrentPlaceholder ? (
            <div
              data-testid="rules-modal-unconfigured-notice"
              className="p-4 bg-amber-50/90 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-800/70 rounded-2xl flex items-start gap-3 text-amber-950 dark:text-amber-200 font-bengali"
            >
              <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1.5 leading-relaxed">
                <p className="font-bold text-xs sm:text-sm">
                  {activeTab === 'MATCH_CUSTOM'
                    ? `এই ম্যাচ (${matchRulesInfo?.categoryKey || 'Selected Match'}) এর অফিসিয়াল টুর্নামেন্ট রুলস এখনো অ্যাডমিন কর্তৃক কনফিগার করা হয়নি।`
                    : `"${activeTab}" ক্যাটাগরির অফিসিয়াল টুর্নামেন্ট রুলস এখনো অ্যাডমিন কর্তৃক কনফিগার করা হয়নি।`}
                </p>
                <p className="text-[11px] sm:text-xs opacity-90">
                  ম্যাচ শুরু হওয়ার আগে অ্যাডমিন প্যানেল থেকে রুলস সেট করা হলে এখানে প্রদর্শিত হবে।
                </p>
              </div>
            </div>
          ) : (
            ruleLines.map((line, idx) => {
              const isWarning = line.startsWith('⚠️') || line.startsWith('🔴');
              const isForbidden = line.startsWith('🚫') || line.startsWith('⛔') || line.startsWith('❌');
              const isApproved = line.startsWith('✅') || line.startsWith('✔️');
              const isHighlight = line.includes('NORMAL') || line.includes('শর্তসমূহ') || line.includes('BD ESPORTS MS') || line.includes('উইথড্র লিমিট');

              if (isForbidden) {
                return (
                  <div
                    key={idx}
                    className="p-3 bg-rose-50/70 dark:bg-rose-950/40 border border-rose-200/90 dark:border-rose-900/60 rounded-2xl flex items-start gap-2.5 text-rose-950 dark:text-rose-200 font-medium"
                  >
                    <span className="text-base shrink-0 mt-0.5">🚫</span>
                    <div className="flex-1 leading-relaxed">
                      {line.replace(/^[🚫⛔❌]\s*/, '')}
                    </div>
                  </div>
                );
              }

              if (isWarning) {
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

              if (isApproved) {
                return (
                  <div
                    key={idx}
                    className="p-3 bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-2xl flex items-start gap-2.5 text-emerald-950 dark:text-emerald-200 font-medium"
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
                <p key={idx} className="text-slate-700 dark:text-slate-300 leading-relaxed font-normal">
                  {line}
                </p>
              );
            })
          )}
        </div>

        {/* Bottom Confirmation / Neutral Close Bar */}
        <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          {isCurrentPlaceholder ? (
            <>
              <p className="text-[11px] text-amber-700 dark:text-amber-300 font-bengali font-medium">
                অফিসিয়াল রুলস এখনো অ্যাডমিন কর্তৃক সেট করা হয়নি।
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 font-bold font-rajdhani text-xs rounded-xl cursor-pointer transition shrink-0"
              >
                বন্ধ করুন (Close)
              </button>
            </>
          ) : (
            <>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bengali">
                সকল নিয়ম মেনে খেলাই টুর্নামেন্টের প্রধান শর্ত।
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-slate-900 dark:bg-purple-600 hover:bg-slate-800 dark:hover:bg-purple-500 text-white font-bold font-orbitron text-xs rounded-xl cursor-pointer transition shadow-sm"
              >
                I AGREE & UNDERSTAND
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
