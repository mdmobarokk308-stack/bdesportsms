import React, { useState } from 'react';
import { User, Key, Check, ShieldCheck, Loader2, Eye, EyeOff, Mail } from 'lucide-react';
import { EsportsLogo } from './EsportsLogo';
import { GoogleLogoSVG, GoogleSignInModal, LinkingDataPayload } from './GoogleSignInModal';
import { loginUserApi, loginWithGoogleApi } from '../api';
import { signInWithGoogleAuth, syncUserToFirestore } from '../lib/firebase';
import { isNativeAndroidWebView } from '../utils/notificationUtils';

interface LoginScreenProps {
  onLogin: (
    username: string,
    email?: string,
    avatar?: string,
    authProvider?: 'password' | 'google',
    userId?: string,
    freeFireUid?: string,
    freeFireIgn?: string,
    balance?: number,
    diamondBalance?: number
  ) => void;
  onNavigateToSignUp: () => void;
  onForgotPassword: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLogin,
  onNavigateToSignUp,
  onForgotPassword,
}) => {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const [requiresSetPassword, setRequiresSetPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showGoogleModal, setShowGoogleModal] = useState(false);
  const [linkingData, setLinkingData] = useState<LinkingDataPayload | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setRequiresSetPassword(false);

    if (!identifier.trim()) {
      setError('অনুগ্রহ করে আপনার ইউজারনেম বা ইমেইল লিখুন');
      return;
    }
    if (!password.trim()) {
      setError('অনুগ্রহ করে আপনার পাসওয়ার্ড লিখুন');
      return;
    }

    setLoading(true);
    try {
      const res = await loginUserApi({ identifier: identifier.trim(), password });
      if (res.success && res.user) {
        onLogin(
          res.user.username,
          res.user.email,
          undefined,
          'password',
          res.user.id,
          (res.user as any).freeFireUid || '',
          (res.user as any).freeFireIgn || '',
          typeof res.user.balance === 'number' ? res.user.balance : undefined,
          typeof res.user.diamondBalance === 'number' ? res.user.diamondBalance : undefined
        );
      } else if (res.requiresSetPassword) {
        setRequiresSetPassword(true);
        setError(res.error || 'এই অ্যাকাউন্টটি গুগল দিয়ে তৈরি করা হয়েছে। কোনো অ্যাপ পাসওয়ার্ড সেট করা নেই।');
      } else {
        setError(res.error || 'ভুল ইউজারনেম/ইমেইল অথবা পাসওয়ার্ড!');
      }
    } catch (err) {
      setError('সার্ভার সংযোগে ত্রুটি! পুনরায় চেষ্টা করুন।');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleBtnClick = async () => {
    if (googleLoading || loading) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('ইন্টারনেট সংযোগ নেই। অনুগ্রহ করে ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।');
      return;
    }

    // In native Android WebViews (e.g. WebIntoApp APK), Google blocks OAuth & redirects fail with missing initial state.
    // Open the external Chrome handoff flow immediately!
    if (isNativeAndroidWebView()) {
      setShowGoogleModal(true);
      return;
    }

    setGoogleLoading(true);
    setError('');
    try {
      // 1. Trigger Firebase Google Auth (popup or redirect fallback)
      const userCred = await signInWithGoogleAuth();
      if (!userCred) {
        // Redirect initiated; browser is navigating to Google
        return;
      }
      const fbUser = userCred.user;
      if (!fbUser || !fbUser.email) {
        throw new Error('Google account details could not be retrieved.');
      }

      // 2. Sync user profile into Firestore
      await syncUserToFirestore(fbUser);

      // 3. Automatically initialize user data in database upon successful authentication
      const idToken = await fbUser.getIdToken();
      const res = await loginWithGoogleApi({
        googleId: fbUser.uid,
        email: fbUser.email,
        name: fbUser.displayName || fbUser.email.split('@')[0],
        avatar: fbUser.photoURL || '',
        idToken,
      });

      if (res.success && res.user) {
        onLogin(
          res.user.username || fbUser.displayName || fbUser.email.split('@')[0],
          fbUser.email,
          fbUser.photoURL || undefined,
          'google',
          res.user.id,
          (res.user as any).freeFireUid || '',
          (res.user as any).freeFireIgn || '',
          typeof res.user.balance === 'number' ? res.user.balance : undefined,
          typeof res.user.diamondBalance === 'number' ? res.user.diamondBalance : undefined
        );
      } else if (res.requiresAccountLink) {
        setLinkingData({
          idToken,
          email: fbUser.email,
        });
        setShowGoogleModal(true);
      } else {
        setError(res.error || 'গুগল সাইন-ইন ব্যর্থ হয়েছে। আবার চেষ্টা করুন।');
      }
    } catch (err: any) {
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
        return;
      }
      if (err.code === 'auth/popup-blocked') {
        setShowGoogleModal(true);
        return;
      }
      if (err.code === 'auth/network-request-failed') {
        setError('নেটওয়ার্ক সমস্যা। ইন্টারনেট কানেকশন পরীক্ষা করুন।');
        return;
      }
      if (err.code === 'auth/unauthorized-domain' || err.message?.includes('authorized domain') || err.message?.includes('unauthorized-domain')) {
        const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
        setError(`এই ডোমেইনটি (${hostname}) Firebase প্রজেক্টে অনুমোদিত (Authorized Domain) তালিকায় নেই। Firebase কনসোলে Authentication -> Settings -> Authorized Domains-এ '${hostname}' যোগ করুন অথবা নিচে পাসওয়ার্ড দিয়ে সরাসরি লগইন করুন।`);
        return;
      }
      console.warn('Firebase Google Sign-In notice:', err);
      setError(err?.message || 'গুগল সাইন-ইন সম্পন্ন হয়নি। পুনরায় চেষ্টা করুন বা পাসওয়ার্ড দিয়ে লগইন করুন।');
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="h-[100dvh] max-h-[100dvh] overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y w-full bg-slate-50 text-slate-900 flex flex-col p-4 sm:p-8 font-rajdhani">
      {/* Background Decoration */}
      <div className="fixed top-0 right-0 w-64 h-64 bg-red-500/5 rounded-full blur-3xl -mr-32 -mt-32 z-0" />
      <div className="fixed bottom-0 left-0 w-80 h-80 bg-blue-500/5 rounded-full blur-3xl -ml-40 -mb-40 z-0" />

      {/* Header Bar */}
      <div className="w-full max-w-lg mx-auto flex items-center justify-between z-10 pb-6 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <EsportsLogo size="sm" className="scale-90" />
          <div className="hidden sm:block">
            <h2 className="text-lg font-black text-slate-800 leading-none">BD ESPORTS</h2>
            <p className="text-[10px] font-bold text-red-600 tracking-tighter">MANAGEMENT SYSTEM</p>
          </div>
        </div>
        <div className="flex items-center p-1 bg-slate-200/50 rounded-xl">
          <button
            type="button"
            onClick={onNavigateToSignUp}
            className="px-4 py-2 rounded-lg text-xs font-black text-slate-600 hover:bg-white transition duration-200"
          >
            REGISTER
          </button>
          <button
            type="button"
            className="px-4 py-2 rounded-lg text-xs font-black bg-white text-red-600 shadow-sm transition duration-200"
          >
            LOGIN
          </button>
        </div>
      </div>

      {/* Main Login Form Container */}
      <div className="w-full max-w-md mx-auto flex-1 flex flex-col justify-center py-10 z-10">
        <div className="mb-8 text-center sm:text-left">
          <h1 className="text-4xl sm:text-5xl font-black tracking-tighter text-slate-900 leading-tight">
            SIGN <span className="text-red-600">IN</span>
          </h1>
          <p className="text-sm sm:text-base font-bold text-slate-500 mt-2">
            টুর্নামেন্টে জয়েন করতে আপনার একাউন্টে লগইন করুন
          </p>
        </div>

        <div className="bg-white rounded-3xl shadow-[0_20px_50px_rgba(0,0,0,0.05)] border border-slate-100 p-6 sm:p-8">
          <form onSubmit={handleSubmit} className="space-y-5">
            {error && (
              <div className="p-4 bg-red-50 border-l-4 border-red-500 rounded-xl text-red-700 text-xs font-bold animate-shake space-y-2">
                <div>{error}</div>
                {requiresSetPassword && (
                  <div>
                    <button
                      type="button"
                      onClick={onForgotPassword}
                      className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-black shadow-md transition cursor-pointer active:scale-95"
                    >
                      <Key className="w-3.5 h-3.5" />
                      <span>পাসওয়ার্ড সেট / রিসেট করুন</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Email/Username Input */}
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-black text-slate-700 uppercase tracking-widest ml-1">
                <Mail className="w-3 h-3 text-red-600" />
                Email or Username
              </label>
              <div className="relative group">
                <input
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="ইমেইল বা ইউজারনেম দিন"
                  className="w-full pl-11 pr-4 py-4 bg-slate-50 border border-slate-200 hover:border-slate-300 focus:border-red-500 rounded-2xl text-slate-900 placeholder-slate-400 font-bold text-base focus:outline-none focus:ring-4 focus:ring-red-500/5 transition duration-300 shadow-sm"
                />
                <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-red-500 transition-colors" />
              </div>
            </div>

            {/* Password Input */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between ml-1">
                <label className="flex items-center gap-2 text-xs font-black text-slate-700 uppercase tracking-widest">
                  <Key className="w-3 h-3 text-red-600" />
                  Password
                </label>
                <button
                  type="button"
                  onClick={onForgotPassword}
                  className="text-[10px] font-black text-red-600 hover:underline tracking-tighter"
                >
                  FORGOT?
                </button>
              </div>
              <div className="relative group">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="পাসওয়ার্ড দিন"
                  className="w-full pl-11 pr-12 py-4 bg-slate-50 border border-slate-200 hover:border-slate-300 focus:border-red-500 rounded-2xl text-slate-900 placeholder-slate-400 font-bold text-base focus:outline-none focus:ring-4 focus:ring-red-500/5 transition duration-300 shadow-sm"
                />
                <ShieldCheck className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-red-500 transition-colors" />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors p-1"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            {/* Remember Me */}
            <div className="flex items-center justify-between py-1">
              <label className="flex items-center gap-2.5 cursor-pointer select-none group">
                <div
                  onClick={() => setRememberMe(!rememberMe)}
                  className={`w-5 h-5 rounded-lg flex items-center justify-center border-2 transition-all duration-200 ${
                    rememberMe
                      ? 'bg-red-600 border-red-600 shadow-lg shadow-red-500/20'
                      : 'bg-white border-slate-200 group-hover:border-slate-300'
                  }`}
                >
                  {rememberMe && <Check className="w-3.5 h-3.5 text-white stroke-[4]" />}
                </div>
                <span className="text-xs font-black text-slate-600 tracking-tight">REMEMBER ME</span>
              </label>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading || googleLoading}
              className="w-full py-4 rounded-2xl bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-700 hover:to-orange-700 disabled:opacity-50 text-white font-black tracking-widest text-lg uppercase shadow-[0_10px_25px_rgba(220,38,38,0.3)] active:scale-95 transition duration-300 flex items-center justify-center gap-3 mt-4"
            >
              {loading ? (
                <>
                  <Loader2 className="w-6 h-6 animate-spin" />
                  <span>LOGGING IN...</span>
                </>
              ) : (
                <span>SIGN IN</span>
              )}
            </button>

            {/* Divider */}
            <div className="relative flex items-center justify-center py-4">
              <div className="border-t border-slate-100 w-full" />
              <span className="bg-white px-5 text-[10px] font-black text-slate-300 uppercase tracking-[0.3em] absolute">
                OR
              </span>
            </div>

            {/* Google Sign In */}
            <button
              type="button"
              disabled={loading || googleLoading}
              onClick={handleGoogleBtnClick}
              className="w-full py-4 rounded-2xl bg-white hover:bg-slate-50 text-slate-600 font-black tracking-tight text-sm shadow-sm active:scale-95 transition duration-300 flex items-center justify-center gap-3 border border-slate-200 group overflow-hidden relative"
            >
              <div className="absolute inset-0 bg-slate-400/5 translate-y-full group-hover:translate-y-0 transition-transform duration-300" />
              {googleLoading ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <GoogleLogoSVG className="w-5 h-5 relative z-10" />
              )}
              <span className="relative z-10 uppercase tracking-widest">Sign in with Google</span>
            </button>
          </form>
        </div>

        {/* Footer Link */}
        <div className="text-center mt-10">
          <p className="text-sm font-bold text-slate-500">
            নতুন ইউজার?{' '}
            <button
              type="button"
              onClick={onNavigateToSignUp}
              className="text-red-600 font-black hover:underline underline-offset-4 ml-1 transition duration-200"
            >
              একাউন্ট তৈরি করুন
            </button>
          </p>
        </div>
      </div>

      {/* Google Sign In Modal */}
      <GoogleSignInModal
        isOpen={showGoogleModal}
        initialLinkingData={linkingData}
        onClose={() => {
          setShowGoogleModal(false);
          setLinkingData(null);
        }}
        onSelectAccount={(account) => {
          setShowGoogleModal(false);
          setLinkingData(null);
          onLogin(
            account.name,
            account.email,
            account.avatar,
            'google',
            account.id,
            account.freeFireUid || '',
            account.freeFireIgn || '',
            typeof account.balance === 'number' ? account.balance : undefined,
            typeof (account as any).diamondBalance === 'number' ? (account as any).diamondBalance : undefined
          );
        }}
      />
    </div>
  );
};

