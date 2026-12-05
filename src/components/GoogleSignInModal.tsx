import React, { useState, useEffect, useRef } from 'react';
import { X, ShieldCheck, Loader2, Key, AlertTriangle, ExternalLink, Chrome, Copy, Check } from 'lucide-react';
import { EsportsLogo } from './EsportsLogo';
import { loginWithGoogleApi, initGoogleHandoffApi, pollGoogleHandoffApi, exchangeGoogleHandoffApi, linkPasswordGoogleHandoffApi } from '../api';
import { signInWithGoogleAuth, syncUserToFirestore } from '../lib/firebase';
import { isNativeAndroidWebView } from '../utils/notificationUtils';
import { triggerExternalBrowser } from '../utils/browserLaunch';

export interface GoogleAccount {
  name: string;
  email: string;
  avatar?: string;
  id?: string;
  freeFireUid?: string;
  freeFireIgn?: string;
  balance?: number;
  diamondBalance?: number;
}

export interface LinkingDataPayload {
  idToken?: string;
  ticketId?: string;
  email: string;
}

export interface GoogleSignInModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectAccount: (account: GoogleAccount) => void;
  mode?: 'login' | 'signup';
  initialLinkingData?: LinkingDataPayload | null;
}

export const GoogleLogoSVG: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none">
    <path
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      fill="#4285F4"
    />
    <path
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      fill="#34A853"
    />
    <path
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
      fill="#FBBC05"
    />
    <path
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
      fill="#EA4335"
    />
  </svg>
);

export const GoogleSignInModal: React.FC<GoogleSignInModalProps> = ({
  isOpen,
  onClose,
  onSelectAccount,
  mode = 'login',
  initialLinkingData = null,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const isSubmittingRef = useRef(false);
  const timeoutTimerRef = useRef<NodeJS.Timeout | null>(null);

  // External browser handoff state
  const [handoffActive, setHandoffActive] = useState(false);
  const [handoffTicketId, setHandoffTicketId] = useState<string | null>(null);
  const [handoffUrl, setHandoffUrl] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [handoffCountdown, setHandoffCountdown] = useState(120);
  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const countdownIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Account linking state when existing password account is detected
  const [linkingData, setLinkingData] = useState<LinkingDataPayload | null>(null);
  const [linkPassword, setLinkPassword] = useState('');
  const [linkLoading, setLinkLoading] = useState(false);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
      if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setError('');
      setLoading(false);
      setLinkingData(initialLinkingData || null);
      setLinkPassword('');
      setLinkLoading(false);
      setHandoffActive(false);
      setHandoffTicketId(null);
      setHandoffUrl('');
      setCopiedLink(false);
      isSubmittingRef.current = false;

      // Automatically launch external browser handoff for Android WebView users
      if (!initialLinkingData && isNativeAndroidWebView()) {
        handleLaunchExternalBrowser();
      }
    } else {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
      if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    }
  }, [isOpen, initialLinkingData]);

  if (!isOpen) return null;

  // Cleanup helper
  const cancelHandoff = () => {
    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    setHandoffActive(false);
    setHandoffTicketId(null);
    setLoading(false);
    isSubmittingRef.current = false;
  };

  // Standard In-Browser Firebase Google Sign-In
  const handleFirebaseGoogleSignIn = async () => {
    if (loading || isSubmittingRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('ইন্টারনেট সংযোগ নেই। অনুগ্রহ করে ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।');
      return;
    }

    if (isNativeAndroidWebView()) {
      handleLaunchExternalBrowser();
      return;
    }

    setError('');
    setLoading(true);
    isSubmittingRef.current = true;
    setLinkingData(null);

    // Safety timeout to prevent stuck spinner (45s)
    if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    timeoutTimerRef.current = setTimeout(() => {
      setLoading(false);
      isSubmittingRef.current = false;
      setError('প্রক্রিয়াটি সম্পন্ন হতে অতিরিক্ত সময় নিয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
    }, 45000);

    try {
      // 1. Trigger Firebase Google Auth popup with prompt: 'select_account'
      const userCred = await signInWithGoogleAuth();
      if (!userCred || !userCred.user) {
        return;
      }
      const fbUser = userCred.user;
      if (!fbUser || !fbUser.email) {
        throw new Error('গুগল অ্যাকাউন্টের বিবরণ পাওয়া যায়নি।');
      }

      // 2. Sync profile to Firestore (ABAC compliant)
      await syncUserToFirestore(fbUser);

      // 3. Obtain verified Google ID token
      const idToken = await fbUser.getIdToken();

      // 4. Send verified ID token to backend
      const res = await loginWithGoogleApi({
        idToken,
      });

      if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);

      if (res.success && res.user) {
        onSelectAccount({
          name: res.user.username || fbUser.displayName || fbUser.email.split('@')[0],
          email: res.user.email || fbUser.email,
          avatar: fbUser.photoURL || '',
          id: res.user.id,
          freeFireUid: (res.user as any).freeFireUid || '',
          freeFireIgn: (res.user as any).freeFireIgn || '',
          balance: typeof res.user.balance === 'number' ? res.user.balance : undefined,
          diamondBalance: typeof (res.user as any).diamondBalance === 'number' ? (res.user as any).diamondBalance : undefined,
        });
        onClose();
      } else if (res.requiresAccountLink) {
        setLinkingData({
          idToken,
          email: fbUser.email,
        });
      } else {
        setError(res.error || 'গুগল সাইন-ইন সম্পন্ন করা সম্ভব হয়নি।');
      }
    } catch (err: any) {
      if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);

      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
        // User closed popup without selecting an account - silently reset
        return;
      }
      if (err.code === 'auth/popup-blocked') {
        setError('ব্রাউজারে পপ-আপ ব্লক করা রয়েছে। অনুগ্রহ করে পপ-আপ এলাউ করুন অথবা নিচে এক্সটার্নাল ব্রাউজার অপশন ব্যবহার করুন।');
        return;
      }
      if (err.code === 'auth/network-request-failed') {
        setError('নেটওয়ার্ক সমস্যা। আপনার ইন্টারনেট সংযোগ সক্রিয় রয়েছে কিনা পরীক্ষা করুন।');
        return;
      }
      if (err.code === 'auth/unauthorized-domain' || err.message?.includes('authorized domain') || err.message?.includes('unauthorized-domain')) {
        const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
        setError(`এই ডোমেইনটি (${hostname}) Firebase প্রজেক্টে অনুমোদিত (Authorized Domain) তালিকায় নেই। Firebase কনসোলে Authentication -> Settings -> Authorized Domains-এ '${hostname}' যোগ করুন অথবা নিচে পাসওয়ার্ড দিয়ে সরাসরি লগইন করুন।`);
        return;
      }
      console.warn('Google Auth popup notice:', err);
      setError(err?.message || 'গুগল সাইন-ইন প্রসেসে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।');
    } finally {
      setLoading(false);
      isSubmittingRef.current = false;
    }
  };

  // Launch External Browser Handoff for Android WebViews
  async function handleLaunchExternalBrowser() {
    if (loading || isSubmittingRef.current) return;
    setError('');
    setLoading(true);
    isSubmittingRef.current = true;

    try {
      const initRes = await initGoogleHandoffApi();
      if (!initRes.success || !initRes.ticketId || !initRes.handoffPath) {
        throw new Error(initRes.error || 'এক্সটার্নাল সেশন শুরু করতে ব্যর্থ হয়েছে।');
      }

      const ticket = initRes.ticketId;
      setHandoffTicketId(ticket);
      setHandoffActive(true);
      setHandoffCountdown(120);

      const targetUrl = window.location.origin + initRes.handoffPath;
      setHandoffUrl(targetUrl);

      // Trigger launch via clean browsable intent/bridge
      triggerExternalBrowser(targetUrl, initRes.handoffPath);

      // Start Countdown
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = setInterval(() => {
        setHandoffCountdown((prev) => {
          if (prev <= 1) {
            cancelHandoff();
            setError('সেশনের সময় শেষ হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
            return 0;
          }
          return prev - 1;
        });
      }, 1000);

      // Start Polling (Resilient: does not freeze on requiresAccountLink)
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = setInterval(async () => {
        try {
          const pollRes = await pollGoogleHandoffApi(ticket);
          if (pollRes.status === 'completed' && pollRes.authCode) {
            // Completed! Exchange code for user session
            if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
            if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);

            const exchangeRes = await exchangeGoogleHandoffApi({
              ticket,
              authCode: pollRes.authCode,
            });

            if (exchangeRes.success && exchangeRes.user) {
              onSelectAccount({
                name: exchangeRes.user.username,
                email: exchangeRes.user.email,
                avatar: exchangeRes.user.avatar || '',
                id: exchangeRes.user.id,
                freeFireUid: (exchangeRes.user as any).freeFireUid || '',
                freeFireIgn: (exchangeRes.user as any).freeFireIgn || '',
                balance: typeof exchangeRes.user.balance === 'number' ? exchangeRes.user.balance : undefined,
                diamondBalance: typeof (exchangeRes.user as any).diamondBalance === 'number' ? (exchangeRes.user as any).diamondBalance : undefined,
              });
              onClose();
            } else {
              setError(exchangeRes.error || 'সেশন সম্পন্ন করতে ব্যর্থ হয়েছে।');
              cancelHandoff();
            }
          } else if (pollRes.requiresAccountLink) {
            // Surface account linking form in WebView modal while keeping poll active
            setLinkingData({
              ticketId: ticket,
              email: pollRes.email || '',
            });
          } else if (pollRes.status === 'expired') {
            cancelHandoff();
            setError(pollRes.error || 'টিকেটের মেয়াদ শেষ হয়েছে।');
          } else if (pollRes.status === 'error') {
            cancelHandoff();
            setError(pollRes.error || 'সাইন-ইন প্রক্রিয়ায় ত্রুটি ঘটেছে।');
          }
        } catch (pollErr) {
          console.warn('Poll notice:', pollErr);
        }
      }, 2500);

    } catch (err: any) {
      setError(err?.message || 'এক্সটার্নাল ব্রাউজার সেশন শুরু করা সম্ভব হয়নি।');
      cancelHandoff();
    } finally {
      setLoading(false);
      isSubmittingRef.current = false;
    }
  };

  // Safe Account Linking with Password (supports both direct idToken and handoff ticketId)
  const handleConfirmLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkingData || !linkPassword) return;

    setError('');
    setLinkLoading(true);
    try {
      if (linkingData.idToken) {
        const res = await loginWithGoogleApi({
          idToken: linkingData.idToken,
          existingPassword: linkPassword,
        });

        if (res.success && res.user) {
          onSelectAccount({
            name: res.user.username,
            email: res.user.email || linkingData.email,
            id: res.user.id,
            freeFireUid: (res.user as any).freeFireUid || '',
            freeFireIgn: (res.user as any).freeFireIgn || '',
            balance: typeof res.user.balance === 'number' ? res.user.balance : undefined,
            diamondBalance: typeof (res.user as any).diamondBalance === 'number' ? (res.user as any).diamondBalance : undefined,
          });
          onClose();
        } else {
          setError(res.error || 'ভুল পাসওয়ার্ড! অ্যাকাউন্ট লিংক করতে সঠিক পাসওয়ার্ড দিন।');
        }
      } else if (linkingData.ticketId) {
        // Link via handoff ticket directly from WebView modal
        const linkRes = await linkPasswordGoogleHandoffApi({
          ticket: linkingData.ticketId,
          password: linkPassword,
        });

        if (linkRes.success && linkRes.authCode) {
          const exchangeRes = await exchangeGoogleHandoffApi({
            ticket: linkingData.ticketId,
            authCode: linkRes.authCode,
          });

          if (exchangeRes.success && exchangeRes.user) {
            onSelectAccount({
              name: exchangeRes.user.username,
              email: exchangeRes.user.email || linkingData.email,
              avatar: exchangeRes.user.avatar || '',
              id: exchangeRes.user.id,
              freeFireUid: (exchangeRes.user as any).freeFireUid || '',
              freeFireIgn: (exchangeRes.user as any).freeFireIgn || '',
              balance: typeof exchangeRes.user.balance === 'number' ? exchangeRes.user.balance : undefined,
              diamondBalance: typeof (exchangeRes.user as any).diamondBalance === 'number' ? (exchangeRes.user as any).diamondBalance : undefined,
            });
            onClose();
          } else {
            setError(exchangeRes.error || 'সেশন সম্পন্ন করতে ব্যর্থ হয়েছে।');
          }
        } else {
          setError(linkRes.error || 'ভুল পাসওয়ার্ড! সঠিক পাসওয়ার্ড দিন।');
        }
      }
    } catch {
      setError('সার্ভার সংযোগে ত্রুটি! অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
    } finally {
      setLinkLoading(false);
    }
  };

  const handleCopyHandoffUrl = () => {
    if (!handoffUrl || typeof navigator === 'undefined') return;
    try {
      navigator.clipboard.writeText(handoffUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 3000);
    } catch {}
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden flex flex-col">
        {/* Modal Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-100 bg-slate-50/80">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-white rounded-xl shadow-xs border border-slate-200/60">
              <GoogleLogoSVG className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider font-rajdhani">
                Google Authentication
              </h3>
              <p className="text-[11px] font-bold text-slate-500 font-sans">
                {mode === 'signup' ? 'গুগল দিয়ে দ্রুত একাউন্ট তৈরি' : 'গুগল অ্যাকাউন্ট নির্বাচন করুন'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              cancelHandoff();
              onClose();
            }}
            className="p-2 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-2xl text-red-600 text-xs font-semibold text-center flex items-center justify-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Account Linking Prompt */}
          {linkingData ? (
            <form onSubmit={handleConfirmLink} className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl space-y-3">
              <div className="flex items-center gap-2 text-amber-800 font-bold text-xs">
                <Key className="w-4 h-4 text-amber-600" />
                <span>নিরাপদ অ্যাকাউন্ট লিংকিং</span>
              </div>
              <p className="text-[11px] text-amber-700 leading-relaxed font-sans">
                আপনার ইমেইল (<span className="font-bold">{linkingData.email}</span>) দিয়ে ইতোমধ্যে একটি অ্যাকাউন্ট রয়েছে। এটি আপনার গুগল অ্যাকাউন্টের সাথে নিরাপদে যুক্ত করতে বর্তমান পাসওয়ার্ড দিন:
              </p>

              <div>
                <input
                  type="password"
                  required
                  value={linkPassword}
                  onChange={(e) => setLinkPassword(e.target.value)}
                  placeholder="বর্তমান অ্যাকাউন্টের পাসওয়ার্ড লিখুন"
                  className="w-full px-3.5 py-2.5 bg-white border border-amber-300 focus:border-amber-500 rounded-xl text-xs font-semibold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={linkLoading || !linkPassword}
                  className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 active:scale-98 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {linkLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'লিংক এবং লগইন করুন'}
                </button>
                <button
                  type="button"
                  onClick={() => setLinkingData(null)}
                  className="px-3 py-2.5 bg-white hover:bg-slate-100 text-slate-600 font-bold text-xs rounded-xl border border-slate-200 transition cursor-pointer"
                >
                  বাতিল
                </button>
              </div>
            </form>
          ) : handoffActive ? (
            /* Active External Browser Waiting State */
            <div className="p-5 bg-blue-50/80 border border-blue-200 rounded-2xl text-center space-y-4 animate-in fade-in zoom-in-95 duration-200">
              <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center mx-auto text-blue-600 animate-pulse">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>

              <div className="space-y-1.5">
                <h4 className="text-sm font-bold text-slate-800 font-sans">
                  ব্রাউজারে গুগল সাইন-ইন সম্পন্ন করুন...
                </h4>
                <p className="text-xs text-slate-600 font-sans leading-relaxed">
                  আপনার ক্রোম বা সিস্টেম ব্রাউজারে গুগল অ্যাকাউন্ট নির্বাচন করুন। অনুমোদন হওয়ার সাথে সাথে এখানে স্বয়ংক্রিয়ভাবে লগইন হয়ে যাবে।
                </p>
                <div className="text-[11px] font-bold text-blue-600 font-sans pt-1">
                  অবশিষ্ট সময়: {handoffCountdown} সেকেন্ড
                </div>
              </div>

              {/* Action Buttons for WebView Users */}
              <div className="space-y-2 pt-1">
                {handoffUrl && (
                  <div className="space-y-2">
                    <a
                      href={`intent://${typeof window !== 'undefined' ? window.location.host : ''}/auth/google-handoff?ticket=${handoffTicketId || ''}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        e.preventDefault();
                        triggerExternalBrowser(handoffUrl, `/auth/google-handoff?ticket=${handoffTicketId || ''}`);
                      }}
                      className="w-full py-3.5 px-4 bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-500 hover:to-indigo-500 active:scale-95 text-white text-xs font-bold rounded-2xl shadow-lg transition flex items-center justify-center gap-2 cursor-pointer font-sans text-center select-none"
                    >
                      <Chrome className="w-4 h-4 text-amber-300 shrink-0" />
                      <span>🌐 ক্রোম ব্রাউজারে খুলুন (সব জিমেইল দেখুন)</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </a>
                    <a
                      href={handoffUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        e.preventDefault();
                        triggerExternalBrowser(handoffUrl, `/auth/google-handoff?ticket=${handoffTicketId || ''}`);
                      }}
                      className="w-full py-2.5 px-3 bg-slate-900 hover:bg-slate-800 active:scale-95 text-cyan-300 text-[11px] font-bold rounded-xl border border-cyan-500/40 transition flex items-center justify-center gap-1.5 cursor-pointer font-sans text-center"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
                      <span>ব্রাউজারে সরাসরি পেজটি ওপেন করুন</span>
                    </a>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  {handoffUrl && (
                    <button
                      type="button"
                      onClick={handleCopyHandoffUrl}
                      className="flex-1 py-2 px-2.5 bg-white hover:bg-slate-100 active:scale-98 text-slate-700 text-[11px] font-bold rounded-xl border border-slate-200 transition flex items-center justify-center gap-1.5 cursor-pointer font-sans"
                    >
                      {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                      <span>{copiedLink ? 'অনুলিপি হয়েছে!' : 'লিঙ্ক কপি করুন'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      cancelHandoff();
                      onClose();
                    }}
                    className="flex-1 py-2 px-2.5 bg-slate-100 hover:bg-slate-200 active:scale-98 text-slate-700 text-[11px] font-bold rounded-xl border border-slate-200 transition flex items-center justify-center gap-1.5 cursor-pointer font-sans"
                  >
                    <Key className="w-3.5 h-3.5 text-slate-500" />
                    <span>পাসওয়ার্ডে ফিরুন</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Standard Google Popup Flow */
            <div className="space-y-3">
              <button
                type="button"
                onClick={handleFirebaseGoogleSignIn}
                disabled={loading}
                className="w-full py-3.5 px-4 bg-white hover:bg-slate-50 border-2 border-blue-500 rounded-2xl flex items-center justify-center gap-3 text-slate-800 font-bold text-xs shadow-sm transition duration-200 active:scale-98 cursor-pointer disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                ) : (
                  <GoogleLogoSVG className="w-5 h-5" />
                )}
                <span className="font-sans font-bold text-slate-800 text-sm">
                  {loading ? 'যাচাই করা হচ্ছে...' : 'গুগল অ্যাকাউন্ট নির্বাচন করুন'}
                </span>
              </button>

              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 text-[11px] text-slate-600 font-sans space-y-1.5 leading-relaxed">
                <div className="font-bold text-slate-700 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>নিরাপত্তা ও সামঞ্জস্যতা তথ্য:</span>
                </div>
                <p>
                  • ট্যাপ করলে আপনার মোবাইলের গুগল অ্যাকাউন্ট তালিকা প্রদর্শিত হবে।
                </p>
                <p>
                  • আপনার ইমেইল ও নাম স্বয়ংক্রিয়ভাবে সুরক্ষিত উপায়ে যাচাই করা হবে।
                </p>
              </div>

              {/* Alternative: Fallback to Password Login */}
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 px-3 bg-slate-100 hover:bg-slate-200/80 border border-slate-200 rounded-xl flex items-center justify-center gap-2 text-slate-600 font-bold text-xs transition active:scale-98 cursor-pointer"
              >
                <Key className="w-3.5 h-3.5 text-slate-500" />
                <span>ইউজারনেম ও পাসওয়ার্ড দিয়ে লগইন করুন</span>
              </button>
            </div>
          )}

          {/* Privacy Notice */}
          <div className="text-center text-[10px] text-slate-400 font-sans leading-relaxed">
            গুগল দিয়ে প্রবেশ করলে আপনার নাম ও ইমেইল সুরক্ষিতভাবে যাচাই হয়ে অ্যাকাউন্টে যুক্ত হবে।
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <EsportsLogo size="sm" className="scale-75" />
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest font-rajdhani">
              BD ESPORTS MS
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              cancelHandoff();
              onClose();
            }}
            className="px-4 py-1.5 bg-white border border-slate-200 text-slate-600 hover:text-slate-800 text-xs font-bold rounded-xl transition cursor-pointer"
          >
            বন্ধ করুন
          </button>
        </div>
      </div>
    </div>
  );
};
