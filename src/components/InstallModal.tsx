import React, { useState, useEffect } from 'react';
import {
  X,
  Download,
  Smartphone,
  Share2,
  CheckCircle2,
  ExternalLink,
  Copy,
  Check,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Crown,
} from 'lucide-react';
import { getCleanApkDownloadUrl, triggerApkDownload } from '../utils/apkHelper';
import { triggerExternalBrowser } from '../utils/browserLaunch';

const PRODUCTION_URL = 'https://bd-esports-ms-free-fire-tournament.ai.studio';

interface InstallModalProps {
  onClose: () => void;
  deferredPrompt: any;
  apkDownloadUrl?: string;
  adminApkDownloadUrl?: string;
  isAdminMode?: boolean;
}

export const InstallModal: React.FC<InstallModalProps> = ({
  onClose,
  deferredPrompt,
  apkDownloadUrl,
  adminApkDownloadUrl,
  isAdminMode = false,
}) => {
  const [copied, setCopied] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);
  const [deviceType, setDeviceType] = useState<'android' | 'ios' | 'desktop'>('android');

  const currentOrigin =
    typeof window !== 'undefined' && window.location.origin ? window.location.origin : PRODUCTION_URL;

  // Exact target URL for User App or Admin App - always stays on the current domain/origin
  const appUrl = isAdminMode ? `${currentOrigin}/admin` : currentOrigin;
  const rawApkUrl = isAdminMode
    ? adminApkDownloadUrl || localStorage.getItem('permanent_owner_admin_apk_url') || localStorage.getItem('admin_panel_apk_url')
    : apkDownloadUrl || localStorage.getItem('permanent_owner_apk_url');
  
  const targetApkUrl = getCleanApkDownloadUrl(rawApkUrl || undefined);
  const effectiveApkUrl = isAdminMode ? targetApkUrl : (targetApkUrl || '/api/download-apk');

  useEffect(() => {
    const userAgent = navigator.userAgent || navigator.vendor || (window as any).opera;
    if (/iPad|iPhone|iPod/.test(userAgent) && !(window as any).MSStream) {
      setDeviceType('ios');
    } else if (/android/i.test(userAgent)) {
      setDeviceType('android');
    } else {
      setDeviceType('desktop');
    }

    if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any)?.standalone === true) {
      setIsInstalled(true);
    }

    const handleInstalled = () => setIsInstalled(true);
    window.addEventListener('appinstalled', handleInstalled);
    return () => window.removeEventListener('appinstalled', handleInstalled);
  }, []);

  const handleNativeInstall = async () => {
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          setIsInstalled(true);
        }
      } catch {}
    }
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(appUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3">
      <div
        id="install-app-modal"
        className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-200"
      >
        {/* Header */}
        <div
          className={`${
            isAdminMode
              ? 'bg-gradient-to-r from-amber-600 via-amber-700 to-slate-900'
              : 'bg-gradient-to-r from-[#0284c7] via-[#0369a1] to-[#1e1b4b]'
          } text-white p-4 flex items-center justify-between`}
        >
          <div className="flex items-center space-x-2.5">
            <div
              className={`w-9 h-9 rounded-xl ${
                isAdminMode ? 'bg-amber-400 text-slate-950' : 'bg-amber-400 text-slate-900'
              } flex items-center justify-center font-bold shadow-md`}
            >
              {isAdminMode ? <Crown className="w-5 h-5 text-slate-950" /> : <Download className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="font-orbitron font-bold text-sm leading-tight">
                {isAdminMode ? 'INSTALL BD ADMIN APP' : 'INSTALL ESPORTS APP'}
              </h3>
              <p className="text-xs text-amber-100 font-bengali">
                {isAdminMode ? '👑 ফোনে আলাদা অ্যাডমিন অ্যাপ হিসেবে ইনস্টল করুন' : 'ফোনে এক ক্লিকে ইনস্টল করুন'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4 text-slate-800">
          {/* App Card Preview */}
          <div
            className={`bg-gradient-to-br ${
              isAdminMode
                ? 'from-slate-950 via-slate-900 to-amber-950/70 border-amber-500/40'
                : 'from-slate-900 to-indigo-950 border-slate-700'
            } text-white p-3.5 rounded-2xl border flex items-center gap-3`}
          >
            <div
              className={`w-14 h-14 rounded-2xl ${
                isAdminMode
                  ? 'bg-gradient-to-tr from-amber-500 to-yellow-300'
                  : 'bg-gradient-to-tr from-sky-400 to-indigo-600'
              } p-0.5 flex items-center justify-center shadow-lg shrink-0 overflow-hidden`}
            >
              <img
                src={isAdminMode ? '/admin-icon-192.png' : '/bdesports_logo.png'}
                alt="App Icon"
                className="w-full h-full object-cover rounded-xl"
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <h4 className="font-orbitron font-extrabold text-sm text-white truncate">
                  {isAdminMode ? 'BD ADMIN PANEL' : 'BD ESPORTS MS'}
                </h4>
                <span
                  className={`text-[9px] ${
                    isAdminMode ? 'bg-amber-400 text-slate-950 font-black' : 'bg-emerald-500 text-black font-black'
                  } px-1.5 py-0.2 rounded font-mono`}
                >
                  {isAdminMode ? 'ADMIN PWA' : 'APK / PWA'}
                </span>
              </div>
              <p className="text-xs text-amber-200 font-rajdhani font-semibold mt-0.5">
                {isAdminMode ? 'অ্যাডমিন কন্ট্রোল প্যানেল ও টুর্নামেন্ট ম্যানেজার' : 'Free Fire Tournaments & Diamond Store'}
              </p>
              <p className="text-[10px] text-slate-400">
                {isAdminMode ? 'ম্যাচ, রুম আইডি ও ফলাফল নিয়ন্ত্রণ' : '100% Free • No Play Store Needed'}
              </p>
            </div>
          </div>

          {/* Warning notice if opened in in-app / offline preview */}
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 space-y-2 font-bengali text-xs">
            <div className="flex items-center gap-2 text-amber-900 font-bold text-sm">
              <span className="text-base">⚠️</span>
              <span>"Viewing an offline copy" বা ইনস্টল না হওয়ার কারণ:</span>
            </div>
            <p className="text-amber-800 leading-relaxed">
              আপনি যদি AI Studio এর ভেতরে বা গুগল প্রিভিউ ফ্রেমের ভেতরে থাকেন, তবে ক্রোম ব্রাউজার সরাসরি ইনস্টল করতে দেয় না। 
              <span className="font-bold text-amber-950"> নিচের "Open in Chrome" বাটনে ক্লিক করে সরাসরি গুগল ক্রোমে ওপেন করুন</span> — সাথে সাথে ১-ক্লিকে ইনস্টল হয়ে যাবে!
            </p>
          </div>

          {isInstalled ? (
            <div className="w-full py-3 px-4 bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-xs rounded-2xl flex items-center justify-center gap-2 font-bengali">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>{isAdminMode ? 'অ্যাডমিন অ্যাপ ইতিমধ্যেই ইনস্টল করা আছে (Standalone Mode)' : 'অ্যাপ ইতিমধ্যেই ইনস্টল করা আছে'}</span>
            </div>
          ) : deferredPrompt ? (
            <button
              onClick={handleNativeInstall}
              className="w-full py-3.5 px-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold font-orbitron text-sm rounded-2xl shadow-lg flex items-center justify-center gap-2 cursor-pointer active:scale-98 transition"
            >
              <Download className="w-5 h-5 animate-bounce" />
              <span>{isAdminMode ? 'INSTALL ADMIN APP (১-ক্লিকে ইনস্টল)' : 'INSTALL TO PHONE (১-ক্লিকে ইনস্টল)'}</span>
            </button>
          ) : null}

          {/* Action Buttons */}
          <div className={effectiveApkUrl ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-2'}>
            {effectiveApkUrl && (
              <a
                href={effectiveApkUrl}
                target="_blank"
                rel="noopener noreferrer"
                download={isAdminMode ? 'BD_ADMIN_PANEL.apk' : 'BD_ESPORTS_MS.apk'}
                onClick={() => {
                  triggerApkDownload(effectiveApkUrl);
                }}
                className="py-3 px-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold font-rajdhani text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-md transition cursor-pointer text-center select-none active:scale-95"
              >
                <Download className="w-4 h-4 text-slate-950" />
                <span>{isAdminMode ? 'DOWNLOAD ADMIN APK' : 'DOWNLOAD APK'}</span>
              </a>
            )}
            <a
              href={appUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                if (deviceType === 'desktop') {
                  return;
                }
                e.preventDefault();
                triggerExternalBrowser(appUrl, isAdminMode ? '/admin' : '/');
              }}
              className="py-3 px-3 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-bold font-rajdhani text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-md transition cursor-pointer text-center select-none active:scale-95"
            >
              <ExternalLink className="w-4 h-4" />
              <span>{isAdminMode ? 'OPEN ADMIN IN CHROME' : 'OPEN IN CHROME'}</span>
            </a>
          </div>

          {/* Admin Panel Direct Link Section */}
          {isAdminMode && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3.5 space-y-2 font-bengali text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-amber-900 flex items-center gap-1.5">
                  <Crown className="w-4 h-4 text-amber-600" />
                  <span>অ্যাডমিন প্যানেল সরাসরি লিঙ্ক (Chrome):</span>
                </span>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 active:scale-95 text-slate-950 font-bold rounded-lg text-[11px] flex items-center gap-1 cursor-pointer transition shadow-xs"
                >
                  {copied ? <Check className="w-3 h-3 text-slate-950" /> : <Copy className="w-3 h-3 text-slate-950" />}
                  <span>{copied ? 'কপি হয়েছে' : 'কপি লিঙ্ক'}</span>
                </button>
              </div>
              <p className="text-[11px] text-amber-900 font-mono bg-white/80 p-2 rounded-xl border border-amber-200/60 break-all select-all">
                {appUrl}
              </p>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                • এই লিঙ্কটি ক্রোম ব্রাউজারে পেস্ট করুন বা উপরের <span className="font-bold text-amber-950">"OPEN ADMIN IN CHROME"</span> চাপুন। এরপর ক্রোমের থ্রি-ডট (⋮) মেনু থেকে <span className="font-bold text-amber-950">"Install app"</span> অথবা <span className="font-bold text-amber-950">"Add to Home screen"</span> দিলেই আপনার ফোনে আলাদা অ্যাডমিন অ্যাপ তৈরি হয়ে যাবে!
              </p>
            </div>
          )}

          {/* Device Tab Selector */}
          <div className="flex gap-2">
            <button
              onClick={() => setDeviceType('android')}
              className={`flex-1 py-2 rounded-xl text-xs font-bold font-rajdhani uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer ${
                deviceType === 'android'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <Smartphone className="w-4 h-4" />
              <span>Android</span>
            </button>
            <button
              onClick={() => setDeviceType('ios')}
              className={`flex-1 py-2 rounded-xl text-xs font-bold font-rajdhani uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer ${
                deviceType === 'ios'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <Smartphone className="w-4 h-4" />
              <span>iOS</span>
            </button>
            <button
              onClick={() => setDeviceType('desktop')}
              className={`flex-1 py-2 rounded-xl text-xs font-bold font-rajdhani uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer ${
                deviceType === 'desktop'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <Download className="w-4 h-4" />
              <span>Desktop</span>
            </button>
          </div>

          {/* Step-by-Step Bangla Instructions */}
          {deviceType === 'android' ? (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5 font-bengali text-xs">
              <h5 className="font-bold text-slate-900 font-rajdhani text-sm flex items-center gap-1.5 text-base">
                📱 Android ফোনে ইনস্টল করার সহজ নিয়ম (Chrome):
              </h5>
              
              <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-mono font-bold flex items-center justify-center text-xs shrink-0 mt-0.5">
                  1
                </span>
                <p className="text-slate-700 leading-relaxed">
                  আপনার মোবাইলের <span className="font-bold text-blue-600">Google Chrome</span> ব্রাউজারে {isAdminMode ? 'এই সরাসরি অ্যাডমিন লিংকটি (/admin)' : 'এই লিংকটি'} ওপেন করুন।
                </p>
              </div>

              <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-mono font-bold flex items-center justify-center text-xs shrink-0 mt-0.5">
                  2
                </span>
                <p className="text-slate-700 leading-relaxed">
                  উপরে ডানপাশে থাকা <span className="font-bold text-slate-900">৩টি ডট (⋮)</span> মেনুতে ক্লিক করুন।
                </p>
              </div>

              <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="w-5 h-5 rounded-full bg-emerald-600 text-white font-mono font-bold flex items-center justify-center text-xs shrink-0 mt-0.5">
                  3
                </span>
                <p className="text-slate-700 leading-relaxed">
                  <span className="font-bold text-emerald-700 font-rajdhani text-sm">"Install App"</span> বা <span className="font-bold text-emerald-700">"Add to Home screen" (হোম স্ক্রিনে যোগ করুন)</span> অপশনে ট্যাপ করুন।
                </p>
              </div>

              <div className="p-2 bg-emerald-50 text-emerald-800 rounded-xl border border-emerald-200 text-center font-semibold">
                ✅ সাথে সাথে আপনার ফোনের হোম স্ক্রিনে অফিশিয়াল অ্যাপের মতো আইকন চলে আসবে!
              </div>
            </div>
          ) : deviceType === 'ios' ? (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5 font-bengali text-xs">
              <h5 className="font-bold text-slate-900 font-rajdhani text-sm flex items-center gap-1.5 text-base">
                🍎 iPhone / iPad এ ইনস্টল করার নিয়ম (Safari):
              </h5>
              
              <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="w-5 h-5 rounded-full bg-sky-600 text-white font-mono font-bold flex items-center justify-center text-xs shrink-0 mt-0.5">
                  1
                </span>
                <p className="text-slate-700 leading-relaxed">
                  <span className="font-bold text-sky-600">Safari Browser</span> এ লিংকটি ওপেন করুন।
                </p>
              </div>

              <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="w-5 h-5 rounded-full bg-sky-600 text-white font-mono font-bold flex items-center justify-center text-xs shrink-0 mt-0.5">
                  2
                </span>
                <p className="text-slate-700 leading-relaxed">
                  নিচের মাঝখানের <span className="font-bold text-slate-900">Share বাটন (⎙ / 📤)</span> এ ক্লিক করুন।
                </p>
              </div>

              <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="w-5 h-5 rounded-full bg-emerald-600 text-white font-mono font-bold flex items-center justify-center text-xs shrink-0 mt-0.5">
                  3
                </span>
                <p className="text-slate-700 leading-relaxed">
                  নিচে স্ক্রল করে <span className="font-bold text-emerald-700">"Add to Home Screen" (+)</span> এ ক্লিক করে "Add" চাপুন।
                </p>
              </div>
            </div>
          ) : (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5 font-bengali text-xs">
              <h5 className="font-bold text-slate-900 font-rajdhani text-sm flex items-center gap-1.5 text-base">
                💻 Desktop Chrome / Edge এ ইনস্টল করার নিয়ম:
              </h5>
              <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-mono font-bold flex items-center justify-center text-xs shrink-0 mt-0.5">
                  1
                </span>
                <p className="text-slate-700 leading-relaxed">
                  Google Chrome বা Edge-এ সরাসরি {isAdminMode ? <span className="font-bold text-blue-600">/admin</span> : 'এই লিংকটি'} নতুন ট্যাবে ওপেন করুন (iframe প্রিভিউর বাইরে)।
                </p>
              </div>
              <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                <span className="w-5 h-5 rounded-full bg-emerald-600 text-white font-mono font-bold flex items-center justify-center text-xs shrink-0 mt-0.5">
                  2
                </span>
                <p className="text-slate-700 leading-relaxed">
                  অ্যাড্রেস বারের ডানদিকে থাকা <span className="font-bold text-emerald-700">Install অ্যাপ আইকন</span> অথবা মেনু (⋮) থেকে <span className="font-bold text-emerald-700">Install {isAdminMode ? 'BD Admin Panel' : 'App'}</span> সিলেক্ট করুন।
                </p>
              </div>
            </div>
          )}

          {/* Copy Link Section for opening on phone */}
          <div className="bg-slate-900 text-white rounded-2xl p-3 border border-slate-700 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-rajdhani uppercase font-bold text-[11px]">
                {isAdminMode ? 'Direct Admin App URL:' : 'Direct App URL:'}
              </span>
              <span className="text-amber-400 text-[10px]">Open on Mobile Chrome</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={appUrl}
                className="w-full bg-black/40 text-cyan-300 px-3 py-2 rounded-xl text-xs font-mono border border-slate-700 outline-none truncate"
              />
              <button
                onClick={handleCopyLink}
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-rajdhani font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-3 bg-slate-100 border-t border-slate-200">
          <button
            onClick={onClose}
            className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold font-orbitron tracking-wider text-xs rounded-xl cursor-pointer"
          >
            GOT IT / সম্পন্ন হয়েছে
          </button>
        </div>
      </div>
    </div>
  );
};
