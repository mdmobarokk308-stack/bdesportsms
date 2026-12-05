import React from 'react';
import { Gamepad2, Trophy, User, Swords, ShoppingBag } from 'lucide-react';
import { TabType } from '../types';

interface BottomNavProps {
  currentTab: TabType;
  onSelectTab: (tab: TabType) => void;
  myMatchesCount?: number;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  currentTab,
  onSelectTab,
  myMatchesCount = 0,
}) => {
  const tabs = [
    { id: 'shop' as TabType, label: 'Shop', icon: ShoppingBag },
    { id: 'play' as TabType, label: 'Play', icon: Gamepad2 },
    { id: 'my_matches' as TabType, label: 'My Matc...', icon: Swords, badge: myMatchesCount },
    { id: 'results' as TabType, label: 'Results', icon: Trophy },
    { id: 'profile' as TabType, label: 'Profile', icon: User },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 max-w-md mx-auto bg-white dark:bg-slate-900/95 dark:border-slate-800 backdrop-blur-md border-t border-slate-200/90 px-1 py-1.5 flex items-center justify-around z-40 select-none shadow-[0_-4px_16px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_16px_rgba(0,0,0,0.4)]">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const isActive = currentTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onSelectTab(tab.id)}
            className="flex flex-col items-center justify-center flex-1 py-0.5 relative transition duration-150 cursor-pointer active:scale-95"
          >
            <div className="relative">
              <div
                className={`flex items-center justify-center transition-colors duration-150 ${
                  isActive
                    ? 'px-3.5 py-1 rounded-full bg-purple-100 dark:bg-purple-950/80 text-purple-600 dark:text-purple-300'
                    : 'py-1 text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300'
                }`}
              >
                <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.5]' : 'stroke-2'}`} />
              </div>
              {Boolean(tab.badge && tab.badge > 0) && (
                <span className="absolute -top-1 -right-1 bg-red-600 text-white text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center border-2 border-white dark:border-slate-900 shadow-xs">
                  {tab.badge}
                </span>
              )}
            </div>
            <span
              className={`text-[11px] tracking-tight mt-0.5 truncate max-w-full ${
                isActive ? 'text-purple-600 dark:text-purple-300 font-bold' : 'text-slate-400 dark:text-slate-500 font-medium'
              }`}
            >
              {tab.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
};
