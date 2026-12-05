import React from 'react';
import { ShieldCheck, Crown } from 'lucide-react';

interface FloatingAdminButtonProps {
  onClick: () => void;
}

export const FloatingAdminButton: React.FC<FloatingAdminButtonProps> = ({ onClick }) => {
  return (
    <button
      id="floating-admin-panel-trigger"
      type="button"
      onClick={onClick}
      className="fixed bottom-20 right-4 z-50 group cursor-pointer transform transition-all duration-300 hover:scale-110 active:scale-95 filter drop-shadow-2xl"
      title="👑 অ্যাডমিন প্যানেল খুলুন"
    >
      <div className="relative w-14 h-14 rounded-full bg-gradient-to-tr from-amber-500 via-yellow-300 to-amber-600 p-[2.5px] shadow-[0_0_25px_rgba(245,158,11,0.7)]">
        {/* Glowing pulse ring */}
        <span className="absolute -top-1 -right-1 flex h-4 w-4">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-4 w-4 bg-gradient-to-tr from-amber-400 to-yellow-200 items-center justify-center text-[9px] font-black text-slate-950">
            ★
          </span>
        </span>

        {/* Inner container */}
        <div className="w-full h-full rounded-full bg-slate-950 flex flex-col items-center justify-center relative overflow-hidden border border-amber-400/80">
          {/* Subtle gold ray background */}
          <div className="absolute inset-0 bg-gradient-to-b from-amber-500/20 via-transparent to-amber-600/30" />
          
          {/* Admin Shield / Crown Icon */}
          <div className="relative flex flex-col items-center justify-center">
            <ShieldCheck className="w-6 h-6 text-amber-400 stroke-[2.5] drop-shadow-[0_0_8px_rgba(245,158,11,0.9)]" />
            <span className="text-[7.5px] font-black text-amber-300 tracking-wider font-mono uppercase leading-none mt-0.5">
              ADMIN
            </span>
          </div>
        </div>
      </div>
    </button>
  );
};
