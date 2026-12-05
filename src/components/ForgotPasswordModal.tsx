import React, { useState } from 'react';
import { X, Mail, Key, Loader2, CheckCircle2, ShieldCheck, ArrowRight } from 'lucide-react';
import { forgotPasswordApi, resetPasswordApi } from '../api';

interface ForgotPasswordModalProps {
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const ForgotPasswordModal: React.FC<ForgotPasswordModalProps> = ({ onClose, onToast }) => {
  const [step, setStep] = useState<'request' | 'reset'>('request');
  const [identifier, setIdentifier] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!identifier.trim()) {
      setError('ইউজারনেম বা ইমেইল প্রদান করুন।');
      return;
    }

    setLoading(true);
    try {
      const res = await forgotPasswordApi(identifier.trim());
      if (res.success) {
        setStep('reset');
        onToast(res.message || 'রিসেট কোড পাঠানো হয়েছে।');
      } else {
        setError(res.error || 'অনুরোধ ব্যর্থ হয়েছে।');
      }
    } catch (err) {
      setError('সার্ভার ত্রুটি।');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!resetCode.trim() || !newPassword.trim()) {
      setError('সবগুলো তথ্য প্রদান করুন।');
      return;
    }
    if (newPassword.length < 6) {
      setError('পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।');
      return;
    }

    setLoading(true);
    try {
      const res = await resetPasswordApi({
        identifier: identifier.trim(),
        resetCode: resetCode.trim(),
        newPassword: newPassword.trim()
      });
      if (res.success) {
        onToast(res.message || 'পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে।');
        onClose();
      } else {
        setError(res.error || 'পাসওয়ার্ড রিসেট ব্যর্থ হয়েছে।');
      }
    } catch (err) {
      setError('সার্ভার ত্রুটি।');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-slate-900/60 backdrop-blur-sm font-rajdhani">
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-100 overflow-hidden relative animate-in fade-in zoom-in duration-300">
        <button
          onClick={onClose}
          className="absolute right-4 top-4 p-2 rounded-full hover:bg-slate-100 transition-colors z-10"
        >
          <X className="w-5 h-5 text-slate-400" />
        </button>

        <div className="p-6 sm:p-8">
          <div className="mb-6">
            <div className="w-12 h-12 bg-red-100 rounded-2xl flex items-center justify-center mb-4">
              <Key className="w-6 h-6 text-red-600" />
            </div>
            <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tighter">
              {step === 'request' ? 'FORGOT PASSWORD?' : 'RESET PASSWORD'}
            </h2>
            <p className="text-sm font-bold text-slate-500 mt-1">
              {step === 'request' 
                ? 'পাসওয়ার্ড ভুলে গেলে আপনার ইউজারনেম বা ইমেইল দিয়ে রিসেট করুন।' 
                : 'আপনার ইমেইলে পাঠানো কোড ও নতুন পাসওয়ার্ড দিন।'}
            </p>
          </div>

          {error && (
            <div className="mb-4 p-3 bg-red-50 border-l-4 border-red-500 rounded-xl text-red-700 text-xs font-bold animate-shake">
              {error}
            </div>
          )}

          {step === 'request' ? (
            <form onSubmit={handleRequestReset} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-black text-slate-700 uppercase tracking-widest ml-1">
                  Username or Email
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="ইমেইল বা ইউজারনেম দিন"
                    className="w-full pl-11 pr-4 py-4 bg-slate-50 border border-slate-200 focus:border-red-500 rounded-2xl text-slate-900 placeholder-slate-400 font-bold text-sm focus:outline-none focus:ring-4 focus:ring-red-500/5 transition duration-300 shadow-sm"
                  />
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-4 rounded-2xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-black tracking-widest text-base uppercase shadow-lg shadow-red-500/20 active:scale-95 transition duration-300 flex items-center justify-center gap-3 mt-2"
              >
                {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <span>GET RESET CODE</span>}
                {!loading && <ArrowRight className="w-5 h-5" />}
              </button>
            </form>
          ) : (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-black text-slate-700 uppercase tracking-widest ml-1">
                  Reset Code (6 Digits)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    maxLength={6}
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="রিসেট কোড দিন"
                    className="w-full pl-11 pr-4 py-4 bg-slate-50 border border-slate-200 focus:border-red-500 rounded-2xl text-slate-900 placeholder-slate-400 font-bold text-lg tracking-[0.5em] text-center focus:outline-none focus:ring-4 focus:ring-red-500/5 transition duration-300 shadow-sm"
                  />
                  <ShieldCheck className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-black text-slate-700 uppercase tracking-widest ml-1">
                  New Password
                </label>
                <div className="relative">
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="নতুন পাসওয়ার্ড দিন"
                    className="w-full pl-11 pr-4 py-4 bg-slate-50 border border-slate-200 focus:border-red-500 rounded-2xl text-slate-900 placeholder-slate-400 font-bold text-sm focus:outline-none focus:ring-4 focus:ring-red-500/5 transition duration-300 shadow-sm"
                  />
                  <Key className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-4 rounded-2xl bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white font-black tracking-widest text-base uppercase shadow-lg shadow-green-500/20 active:scale-95 transition duration-300 flex items-center justify-center gap-3 mt-2"
              >
                {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <span>RESET PASSWORD</span>}
                {!loading && <CheckCircle2 className="w-5 h-5" />}
              </button>

              <button
                type="button"
                onClick={() => setStep('request')}
                className="w-full text-xs font-black text-slate-400 uppercase tracking-widest hover:text-slate-600 transition"
              >
                Go Back
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
