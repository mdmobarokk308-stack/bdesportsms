import React, { useState, useEffect } from 'react';
import { ShieldCheck, Loader2, CheckCircle2, AlertTriangle, Key, ArrowRight } from 'lucide-react';
import { EsportsLogo } from './EsportsLogo';
import { GoogleLogoSVG } from './GoogleSignInModal';
import { completeGoogleHandoffApi } from '../api';
import { signInWithGoogleAuth, checkRedirectAuthResult, syncUserToFirestore } from '../lib/firebase';

export const GoogleHandoffScreen: React.FC = () => {
  const [ticketId, setTicketId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string>('');
  
  // Account linking state
  const [requiresLink, setRequiresLink] = useState(false);
  const [linkEmail, setLinkEmail] = useState('');
  const [linkPassword, setLinkPassword] = useState('');
  const [linkIdToken, setLinkIdToken] = useState('');
  const [linkLoading, setLinkLoading] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const ticket = params.get('ticket') || '';
      if (!ticket) {
        setError('অবৈধ বা মেয়াদোত্তীর্ণ অধিবেশন লিঙ্ক। অনুগ্রহ করে আপনার অ্যাপ থেকে আবার চেষ্টা করুন।');
      } else {
        setTicketId(ticket);
      }
    }
  }, []);

  // Check for returning OAuth redirect results
  useEffect(() => {
    let active = true;
    checkRedirectAuthResult().then(async (userCred) => {
      if (!active || !userCred || !userCred.user) return;
      const fbUser = userCred.user;
      if (!fbUser || !fbUser.email) return;

      setLoading(true);
      setError('');
      try {
        await syncUserToFirestore(fbUser);
        const idToken = await fbUser.getIdToken();
        const currentTicket = ticketId || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('ticket') : '') || '';

        if (!currentTicket) {
          throw new Error('সেশনের মেয়াদ শেষ বা টিকেট পাওয়া যায়নি।');
        }

        const res = await completeGoogleHandoffApi({
          ticket: currentTicket,
          idToken,
        });

        if (res.success) {
          setSuccess(true);
        } else if (res.requiresAccountLink) {
          setRequiresLink(true);
          setLinkEmail(res.email || fbUser.email);
          setLinkIdToken(idToken);
        } else {
          setError(res.error || 'গুগল সাইন-ইন সম্পন্ন করা সম্ভব হয়নি।');
        }
      } catch (err: any) {
        console.warn('Redirect handoff completion warning:', err);
        setError(err?.message || 'গুগল সাইন-ইন সম্পন্ন করতে ত্রুটি হয়েছে।');
      } finally {
        if (active) setLoading(false);
      }
    });

    return () => {
      active = false;
    };
  }, [ticketId]);

  const handleSignInInExternalBrowser = async () => {
    if (!ticketId) return;
    setError('');
    setLoading(true);

    try {
      // 1. Google OAuth popup with prompt: 'select_account'
      const userCred = await signInWithGoogleAuth();
      if (!userCred || !userCred.user) {
        return;
      }
      const fbUser = userCred.user;
      if (!fbUser || !fbUser.email) {
        throw new Error('গুগল অ্যাকাউন্টের বিবরণ পাওয়া যায়নি।');
      }

      // 2. Sync to Firestore
      await syncUserToFirestore(fbUser);

      // 3. Obtain verified ID token
      const idToken = await fbUser.getIdToken();

      // 4. Complete handoff with server
      const res = await completeGoogleHandoffApi({
        ticket: ticketId,
        idToken,
      });

      if (res.success) {
        setSuccess(true);
      } else if (res.requiresAccountLink) {
        setRequiresLink(true);
        setLinkEmail(res.email || fbUser.email);
        setLinkIdToken(idToken);
      } else {
        setError(res.error || 'গুগল সাইন-ইন সম্পন্ন করা সম্ভব হয়নি।');
      }
    } catch (err: any) {
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
        return;
      }
      if (err.code === 'auth/unauthorized-domain' || err.message?.includes('authorized domain') || err.message?.includes('unauthorized-domain')) {
        const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
        setError(`এই ডোমেইনটি (${hostname}) Firebase প্রজেক্টে অনুমোদিত (Authorized Domain) তালিকায় নেই। Firebase কনসোলে Authentication -> Settings -> Authorized Domains-এ '${hostname}' যোগ করুন।`);
        return;
      }
      console.warn('External browser Google auth notice:', err);
      setError(err?.message || 'গুগল সাইন-ইন প্রসেসে ত্রুটি হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketId || !linkIdToken || !linkPassword) return;

    setError('');
    setLinkLoading(true);
    try {
      const res = await completeGoogleHandoffApi({
        ticket: ticketId,
        idToken: linkIdToken,
        existingPassword: linkPassword,
      });

      if (res.success) {
        setSuccess(true);
      } else {
        setError(res.error || 'ভুল পাসওয়ার্ড! অ্যাকাউন্ট লিংক করতে সঠিক পাসওয়ার্ড দিন।');
      }
    } catch {
      setError('সার্ভার সংযোগে ত্রুটি! পুনরায় চেষ্টা করুন।');
    } finally {
      setLinkLoading(false);
    }
  };

  const handleReturnToApp = () => {
    if (typeof window !== 'undefined') {
      try {
        window.close();
      } catch {}
      window.location.href = '/';
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-4 font-sans select-none">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden p-6 sm:p-8 space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="flex justify-center">
            <EsportsLogo size="md" />
          </div>
          <h1 className="text-xl font-black uppercase tracking-wider font-rajdhani text-white">
            BD ESPORTS MS
          </h1>
          <p className="text-xs font-semibold text-amber-400">
            গুগল ব্রাউজার অথেন্টিকেশন
          </p>
        </div>

        {error && (
          <div className="p-3.5 bg-red-500/10 border border-red-500/20 rounded-2xl text-red-400 text-xs font-medium flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        {success ? (
          <div className="text-center space-y-5 py-4 animate-in fade-in zoom-in-95 duration-200">
            <div className="w-16 h-16 bg-emerald-500/10 border border-emerald-500/30 rounded-full flex items-center justify-center mx-auto text-emerald-400">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <div className="space-y-2">
              <h2 className="text-lg font-bold text-white font-rajdhani">
                সাইন-ইন সফলভাবে সম্পন্ন হয়েছে!
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed font-sans">
                আপনার গুগল অ্যাকাউন্টটি সফলভাবে যাচাই করা হয়েছে। আপনার মূল অ্যাপে স্বয়ংক্রিয়ভাবে প্রবেশ হবে।
              </p>
            </div>
            <button
              type="button"
              onClick={handleReturnToApp}
              className="w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-500 active:scale-98 text-white font-bold text-sm rounded-2xl shadow-lg transition flex items-center justify-center gap-2 cursor-pointer font-sans"
            >
              <span>অ্যাপে ফিরে যান</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : requiresLink ? (
          <form onSubmit={handleConfirmLink} className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl space-y-3.5">
            <div className="flex items-center gap-2 text-amber-400 font-bold text-xs">
              <Key className="w-4 h-4" />
              <span>নিরাপদ অ্যাকাউন্ট লিংকিং</span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              আপনার ইমেইল (<span className="text-amber-300 font-bold">{linkEmail}</span>) দিয়ে ইতোমধ্যেই একটি পাসওয়ার্ড অ্যাকাউন্ট রয়েছে। এটি আপনার গুগল অ্যাকাউন্টের সাথে নিরাপদে যুক্ত করতে বর্তমান পাসওয়ার্ড দিন:
            </p>
            <input
              type="password"
              required
              value={linkPassword}
              onChange={(e) => setLinkPassword(e.target.value)}
              placeholder="বর্তমান পাসওয়ার্ড লিখুন"
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl text-xs font-semibold text-white placeholder-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={linkLoading || !linkPassword}
              className="w-full py-2.5 bg-amber-600 hover:bg-amber-500 active:scale-98 text-white font-bold text-xs rounded-xl shadow transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {linkLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'লিংক ও অনুমোদন করুন'}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-slate-400 text-center leading-relaxed">
              নিচের বাটনে ট্যাপ করে আপনার গুগল অ্যাকাউন্ট নির্বাচন করুন। যাচাই সম্পন্ন হলে আপনি সরাসরি অ্যাপে প্রবেশ করবেন।
            </p>

            <button
              type="button"
              onClick={handleSignInInExternalBrowser}
              disabled={loading || !ticketId}
              className="w-full py-3.5 px-4 bg-white hover:bg-slate-100 active:scale-98 text-slate-900 font-bold text-sm rounded-2xl shadow-lg transition flex items-center justify-center gap-3 cursor-pointer disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
              ) : (
                <GoogleLogoSVG className="w-5 h-5" />
              )}
              <span>{loading ? 'যাচাই করা হচ্ছে...' : 'গুগল অ্যাকাউন্ট নির্বাচন করুন'}</span>
            </button>

            <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800 text-[11px] text-slate-400 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-slate-300">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>নিরাপত্তা সুরক্ষা:</span>
              </div>
              <p>• সেশনটি ক্ষণস্থায়ী এবং শুধুমাত্র ৩ মিনিটের জন্য কার্যকর।</p>
              <p>• কোনো গোপন পাসওয়ার্ড বা টোকেন ইউআরএল-এ প্রকাশ পায় না।</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
