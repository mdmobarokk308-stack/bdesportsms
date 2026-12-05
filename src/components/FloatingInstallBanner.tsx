import React, { useState, useEffect } from 'react';
import { Download, X, CheckCircle2, Crown } from 'lucide-react';
import { getCleanApkDownloadUrl, triggerApkDownload } from '../utils/apkHelper';

export { getCleanApkDownloadUrl };

interface FloatingInstallBannerProps {
  apkDownloadUrl?: string;
  adminApkDownloadUrl?: string;
  deferredPrompt?: any;
  onInstallClick?: () => void;
  onToast?: (msg: string) => void;
  isAdminMode?: boolean;
}

export const FloatingInstallBanner: React.FC<FloatingInstallBannerProps> = ({
  apkDownloadUrl,
  adminApkDownloadUrl,
  deferredPrompt,
  onInstallClick,
  onToast,
  isAdminMode = false,
}) => {
  const [isDismissed, setIsDismissed] = useState(() => {
    return sessionStorage.getItem('dismissed_install_banner') === 'true';
  });
  const [isStandalone, setIsStandalone] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);

  useEffect(() => {
    // Detect if already running inside installed standalone app
    if (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true
    ) {
      setIsStandalone(true);
    }
  }, []);

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsDismissed(true);
    sessionStorage.setItem('dismissed_install_banner', 'true');
  };

  const handleInstallAction = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onInstallClick) {
      onInstallClick();
    }
  };

  // Don't show if already in standalone app or dismissed
  if (isStandalone || isDismissed) {
    return null;
  }

  return (
    <div
      id="floating-install-app-banner"
      className="fixed bottom-[68px] left-3 z-40 max-w-[210px] sm:max-w-[240px] animate-in slide-in-from-bottom-5 duration-300 pointer-events-auto"
    >
      <div
        className={`${
          isAdminMode
            ? 'bg-gradient-to-r from-amber-700 via-amber-800 to-slate-900 border-amber-500/50 shadow-[0_0_15px_rgba(245,158,11,0.4)]'
            : 'bg-[#144f3d] hover:bg-[#104333] border-emerald-500/40 shadow-2xl'
        } transition-all text-white px-2.5 py-2 rounded-2xl border flex items-center justify-between gap-2`}
      >
        {/* Left Side: Clickable Install Pill */}
        <button
          type="button"
          onClick={handleInstallAction}
          className="flex items-center gap-2 cursor-pointer flex-1 min-w-0 text-left active:scale-95 transition"
        >
          <div
            className={`w-7 h-7 rounded-xl ${
              isAdminMode ? 'bg-amber-400 text-slate-950 border-amber-300' : 'bg-emerald-700/90 text-white border-emerald-400/40'
            } border flex items-center justify-center shrink-0 shadow-inner`}
          >
            {isInstalling ? (
              <CheckCircle2 className="w-3.5 h-3.5 animate-pulse stroke-[2.5]" />
            ) : isAdminMode ? (
              <Crown className="w-3.5 h-3.5 stroke-[2.5]" />
            ) : (
              <Download className="w-3.5 h-3.5 text-emerald-100 stroke-[2.5]" />
            )}
          </div>
          <div className="min-w-0">
            <span className="font-orbitron font-extrabold text-xs sm:text-sm text-white tracking-wide block truncate">
              {isInstalling ? 'Installing...' : isAdminMode ? 'Admin App' : 'Install App'}
            </span>
          </div>
        </button>

        {/* Right Side: Close 'X' */}
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Close install banner"
          className="w-6 h-6 rounded-lg hover:bg-black/30 active:scale-90 flex items-center justify-center text-white/80 hover:text-white transition cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5 stroke-[2.5]" />
        </button>
      </div>
    </div>
  );
};
