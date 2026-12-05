import React, { useState } from 'react';
import {
  User,
  Key,
  Mail,
  Phone,
  ShieldCheck,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Gift,
} from 'lucide-react';
import { EsportsLogo } from './EsportsLogo';
import { GoogleLogoSVG, GoogleSignInModal, LinkingDataPayload } from './GoogleSignInModal';
import { registerUserApi, loginWithGoogleApi } from '../api';
import { signInWithGoogleAuth, syncUserToFirestore } from '../lib/firebase';
import { isNativeAndroidWebView } from '../utils/notificationUtils';

interface SignUpScreenProps {
  onSignUp: (userData: {
    username: string;
    email?: string;
    phone?: string;
    avatar?: string;
    authProvider?: 'password' | 'google';
    id?: string;
  }) => void;
  onNavigateToLogin: () => void;
}

export const SignUpScreen: React.FC<SignUpScreenProps> = ({
  onSignUp,
  onNavigateToLogin,
}) => {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agreed, setAgreed] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showGoogleModal, setShowGoogleModal] = useState(false);
  const [linkingData, setLinkingData] = useState<LinkingDataPayload | null>(null);

  const handleGoogleSignUpClick = async () => {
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
      const userCred = await signInWithGoogleAuth();
      if (!userCred) {
        // Redirect initiated; browser is navigating to Google
        return;
      }
      const fbUser = userCred.user;
      if (!fbUser || !fbUser.email) {
        throw new Error('Google account details could not be retrieved.');
      }

      await syncUserToFirestore(fbUser);

      const idToken = await fbUser.getIdToken();
      const res = await loginWithGoogleApi({
        googleId: fbUser.uid,
        email: fbUser.email,
        name: fbUser.displayName || fbUser.email.split('@')[0],
        avatar: fbUser.photoURL || '',
        idToken,
      });

      if (res.success && res.user) {
        onSignUp({
          username: res.user.username || fbUser.displayName || fbUser.email.split('@')[0],
          email: fbUser.email,
          phone: res.user.phone,
          avatar: fbUser.photoURL || undefined,
          authProvider: 'google',
          id: res.user.id,
        });
      } else if (res.requiresAccountLink) {
        setLinkingData({
          idToken,
          email: fbUser.email,
        });
        setShowGoogleModal(true);
      } else {
        setError(res.error || 'গুগল সাইন-আপ ব্যর্থ হয়েছে। আবার চেষ্টা করুন।');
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
        setError('নেটওয়ার্ক সমস্যা। আপনার ইন্টারনেট সংযোগ পরীক্ষা করুন।');
        return;
      }
      if (err.code === 'auth/unauthorized-domain' || err.message?.includes('authorized domain') || err.message?.includes('unauthorized-domain')) {
        const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
        setError(`এই ডোমেইনটি (${hostname}) Firebase প্রজেক্টে অনুমোদিত (Authorized Domain) তালিকায় নেই। Firebase কনসোলে Authentication -> Settings -> Authorized Domains-এ '${hostname}' যোগ করুন অথবা নিচে পাসওয়ার্ড দিয়ে একাউন্ট তৈরি করুন।`);
        return;
      }
      console.warn('Firebase Google Sign-Up notice:', err);
      setError(err?.message || 'গুগল সাইন-আপ সম্পন্ন হয়নি। পুনরায় চেষ্টা করুন বা পাসওয়ার্ড দিয়ে একাউন্ট খুলুন।');
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanUsername = username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!cleanUsername || cleanUsername.length < 3) {
      setError('ইউজারনেম কমপক্ষে ৩ অক্ষরের হতে হবে (ইংরেজি অক্ষর, সংখ্যা ও _)।');
      return;
    }
    if (!password || password.length < 6) {
      setError('পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।');
      return;
    }
    if (!agreed) {
      setError('শর্তাবলীতে সম্মতি প্রদান করুন।');
      return;
    }

    setLoading(true);
    try {
      const res = await registerUserApi({
        username: cleanUsername,
        password,
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
        referralCode: referralCode.trim() || undefined,
      });

      if (res && res.success && res.user) {
        onSignUp({
          username: res.user.username,
          email: res.user.email || email.trim(),
          phone: res.user.phone || phone.trim(),
          authProvider: 'password',
          id: res.user.id,
        });
      } else {
        setError(res.error || 'রেজিস্ট্রেশন ব্যর্থ হয়েছে। অন্য ইউজারনেম চেষ্টা করুন।');
      }
    } catch (err) {
      setError('সার্ভার সংযোগে ত্রুটি! পুনরায় চেষ্টা করুন।');
    } finally {
      setLoading(false);
    }
  };


  return (
    <div className="h-[100dvh] max-h-[100dvh] overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y w-full bg-slate-50 text-slate-900 flex flex-col p-4 sm:p-8 font-rajdhani">
      {/* Background Decoration */}
      <div className="fixed top-0 left-0 w-64 h-64 bg-blue-500/5 rounded-full blur-3xl -ml-32 -mt-32 z-0" />
      <div className="fixed bottom-0 right-0 w-80 h-80 bg-red-500/5 rounded-full blur-3xl -mr-40 -mb-40 z-0" />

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
            className="px-4 py-2 rounded-lg text-xs font-black bg-white text-red-600 shadow-sm transition duration-200"
          >
            REGISTER
          </button>
          <button
            type="button"
            onClick={onNavigateToLogin}
            className="px-4 py-2 rounded-lg text-xs font-black text-slate-600 hover:bg-white transition duration-200 cursor-pointer"
          >
            LOGIN
          </button>
        </div>
      </div>

      {/* Main Register Form Container */}
      <div className="w-full max-w-md mx-auto flex-1 flex flex-col justify-center py-6 z-10">
        <div className="mb-6 text-center sm:text-left">
          <h1 className="text-3xl sm:text-4xl font-black tracking-tighter text-slate-900 leading-tight">
            CREATE <span className="text-red-600">ACCOUNT</span>
          </h1>
          <p className="text-xs sm:text-sm font-bold text-slate-500 mt-1">
            নতুন অ্যাকাউন্ট তৈরি করে টুর্নামেন্টে অংশ নিন
          </p>
        </div>

        <div className="bg-white rounded-3xl shadow-[0_20px_50px_rgba(0,0,0,0.05)] border border-slate-100 p-6 sm:p-8">
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="p-3 bg-red-50 border-l-4 border-red-500 rounded-xl text-red-700 text-xs font-bold">
                {error}
              </div>
            )}

            {/* Username Input */}
            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-[10px] font-black text-slate-700 uppercase tracking-widest ml-1">
                <User className="w-3 h-3 text-red-600" />
                Username
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ইউজারনেম দিন (e.g. gamer_bd77)"
                required
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 hover:border-slate-300 focus:border-red-500 rounded-2xl text-slate-900 placeholder-slate-400 font-bold text-sm focus:outline-none focus:ring-4 focus:ring-red-500/5 transition"
              />
            </div>

            {/* Email Address */}
            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-[10px] font-black text-slate-700 uppercase tracking-widest ml-1">
                <Mail className="w-3 h-3 text-red-600" />
                Email Address (Optional)
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="আপনার ইমেইল অ্যাড্রেস"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 hover:border-slate-300 focus:border-red-500 rounded-2xl text-slate-900 placeholder-slate-400 font-bold text-sm focus:outline-none focus:ring-4 focus:ring-red-500/5 transition"
              />
            </div>

            {/* Mobile Number */}
            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-[10px] font-black text-slate-700 uppercase tracking-widest ml-1">
                <Phone className="w-3 h-3 text-red-600" />
                Mobile Number (Optional)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="১১ ডিজিটের মোবাইল নম্বর"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 hover:border-slate-300 focus:border-red-500 rounded-2xl text-slate-900 placeholder-slate-400 font-bold text-sm focus:outline-none focus:ring-4 focus:ring-red-500/5 transition"
              />
            </div>

            {/* Password */}
            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-[10px] font-black text-slate-700 uppercase tracking-widest ml-1">
                <Key className="w-3 h-3 text-red-600" />
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড"
                  required
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 hover:border-slate-300 focus:border-red-500 rounded-2xl text-slate-900 placeholder-slate-400 font-bold text-sm focus:outline-none focus:ring-4 focus:ring-red-500/5 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Referral Code (Optional) */}
            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-[10px] font-black text-amber-700 uppercase tracking-widest ml-1">
                <Gift className="w-3 h-3 text-amber-600" />
                Referral Code (ঐচ্ছিক)
              </label>
              <input
                type="text"
                value={referralCode}
                onChange={(e) => setReferralCode(e.target.value)}
                placeholder="বন্ধুর রেফারেল কোড থাকলে দিন"
                className="w-full px-4 py-3 bg-amber-50/50 border border-amber-200 hover:border-amber-300 focus:border-amber-500 rounded-2xl text-slate-900 placeholder-amber-700/50 font-bold text-sm focus:outline-none focus:ring-4 focus:ring-amber-500/10 transition"
              />
            </div>

            {/* Agreement */}
            <div className="flex items-start gap-2.5 pt-1">
              <input
                type="checkbox"
                id="agree"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="mt-0.5 rounded text-red-600 cursor-pointer"
              />
              <label htmlFor="agree" className="text-[10px] text-slate-600 leading-tight cursor-pointer">
                আমি বিডি স্পোর্টস এমএস এর <span className="text-red-600 font-bold">শর্তাবলী</span> ও <span className="text-red-600 font-bold">প্রাইভেসি পলিসি</span> মেনে নিচ্ছি।
              </label>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading || googleLoading}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-700 hover:to-orange-700 disabled:opacity-50 text-white font-black tracking-widest text-sm uppercase shadow-lg shadow-red-500/20 active:scale-98 transition duration-200 flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>CREATING ACCOUNT...</span>
                </>
              ) : (
                <span>CREATE ACCOUNT</span>
              )}
            </button>
          </form>

          {/* Divider */}
          <div className="relative flex items-center justify-center my-4">
            <div className="border-t border-slate-200 w-full" />
            <span className="bg-white px-3 text-[9px] font-black text-slate-400 uppercase tracking-widest absolute">
              OR
            </span>
          </div>

          {/* Google Sign In */}
          <button
            type="button"
            onClick={handleGoogleSignUpClick}
            disabled={loading || googleLoading}
            className="w-full py-3 px-4 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-2xl flex items-center justify-center gap-3 text-slate-700 font-bold text-xs shadow-xs transition duration-200 active:scale-98 cursor-pointer"
          >
            {googleLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-slate-600" />
            ) : (
              <GoogleLogoSVG className="w-4 h-4" />
            )}
            <span>CONTINUE WITH GOOGLE</span>
          </button>
        </div>
      </div>

      <GoogleSignInModal
        isOpen={showGoogleModal}
        initialLinkingData={linkingData}
        onClose={() => {
          setShowGoogleModal(false);
          setLinkingData(null);
        }}
        mode="signup"
        onSelectAccount={(account) => {
          setShowGoogleModal(false);
          setLinkingData(null);
          onSignUp({
            username: account.name,
            email: account.email,
            phone: '',
            avatar: account.avatar,
            authProvider: 'google',
            id: account.id,
          });
        }}
      />
    </div>
  );
};
