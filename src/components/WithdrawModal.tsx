import React, { useState } from 'react';
import { X, Landmark, AlertCircle } from 'lucide-react';
import { User } from '../types';

interface WithdrawModalProps {
  user: User;
  onClose: () => void;
  onWithdraw: (
    amount: number,
    method: 'bKash' | 'Nagad' | 'Rocket',
    receiverNumber: string
  ) => Promise<{ success: boolean; error?: string }> | { success: boolean; error?: string } | void;
}

export const WithdrawModal: React.FC<WithdrawModalProps> = ({ user, onClose, onWithdraw }) => {
  const [method, setMethod] = useState<'bKash' | 'Nagad' | 'Rocket'>('bKash');
  const [amount, setAmount] = useState('');
  const [number, setNumber] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const amt = Math.round(Number(amount));
    if (!amt || amt < 100 || amt > 200) {
      setError('১ দিনে সর্বনিম্ন ১০০ এবং সর্বোচ্চ ২০০ টাকা উইথড্র দেওয়া যাবে!');
      return;
    }
    if (amt > user.balance) {
      setError('অপর্যাপ্ত ব্যালেন্স!');
      return;
    }
    const digits = String(number || '').replace(/\D/g, '');
    const cleanNumber =
      digits.startsWith('880') && digits.length >= 13
        ? '0' + digits.slice(3, 13)
        : digits.startsWith('88') && digits.length >= 13
        ? digits.slice(2, 13)
        : digits;
    if (!/^01[3-9]\d{8}$/.test(cleanNumber)) {
      setError('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন! (যেমন: 017XXXXXXXX)');
      return;
    }

    setError('');
    setIsSubmitting(true);
    try {
      const result = await onWithdraw(amt, method, cleanNumber);
      if (result && result.success === false) {
        setError(result.error || 'উইথড্র রিকোয়েস্ট জমা দেওয়া যায়নি।');
        return;
      }
      onClose();
    } catch (err: any) {
      setError(err?.message || 'উইথড্র রিকোয়েস্ট জমা দেওয়া যায়নি।');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 text-white">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Landmark className="w-5 h-5 text-amber-400" />
            <h3 className="font-bold text-lg">উইথড্র রিকোয়েস্ট</h3>
          </div>
          <button onClick={onClose} className="p-1 rounded-full hover:bg-slate-800 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleWithdrawSubmit} className="space-y-4 pt-4">
          {error && (
            <div className="p-3 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div>
            <label className="text-xs text-slate-400 mb-1 block">পেমেন্ট মেথড</label>
            <div className="grid grid-cols-3 gap-2">
              {(['bKash', 'Nagad', 'Rocket'] as const).map((m) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => setMethod(m)}
                  className={`py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    method === m
                      ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-xs text-slate-400 mb-1 block">টাকার পরিমাণ (১০০ - ২০০ ৳)</label>
            <input
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="100"
              className="w-full px-4 py-3 bg-slate-800 border border-slate-700 rounded-xl text-white font-bold"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 mb-1 block">রিসিভার নম্বর (ব্যক্তিগত)</label>
            <input
              type="tel"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              placeholder="01XXXXXXXXX"
              className="w-full px-4 py-3 bg-slate-800 border border-slate-700 rounded-xl text-white font-bold"
            />
          </div>
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3.5 bg-gradient-to-r from-amber-500 to-orange-500 disabled:opacity-60 disabled:cursor-not-allowed text-black font-black rounded-xl shadow-lg mt-2 cursor-pointer"
          >
            {isSubmitting ? 'সাবমিট হচ্ছে...' : 'উইথড্র সাবমিট করুন'}
          </button>
        </form>
      </div>
    </div>
  );
};
