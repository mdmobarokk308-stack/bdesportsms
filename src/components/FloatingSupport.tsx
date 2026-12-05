import React, { useState } from 'react';
import { MessageSquare, PhoneCall, X, ExternalLink, Copy, Check, Sparkles } from 'lucide-react';
import { formatTelegramUrl, formatWhatsAppUrl, openExternalUrl } from '../utils/urlHelper';
import { AiHelpAssistant } from './AiHelpAssistant';

interface FloatingSupportProps {
  telegramLink?: string;
  messengerLink?: string;
  whatsappLink?: string;
  adminPhone?: string;
  isAdminMode?: boolean;
}

export const FloatingSupport: React.FC<FloatingSupportProps> = ({
  telegramLink,
  messengerLink,
  whatsappLink,
  adminPhone,
  isAdminMode,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const rawTelegram =
    telegramLink ||
    localStorage.getItem('tournament_telegram_link') ||
    localStorage.getItem('permanent_owner_telegram') ||
    localStorage.getItem('admin_telegram_link') ||
    'https://t.me/bdesportsms';
  const targetTelegramUrl = formatTelegramUrl(rawTelegram);

  const rawMessenger =
    messengerLink ||
    localStorage.getItem('tournament_messenger_link') ||
    localStorage.getItem('admin_messenger_link') ||
    localStorage.getItem('permanent_owner_messenger') ||
    'https://m.me/bdesportsms';
  const targetMessengerUrl = rawMessenger.startsWith('http') ? rawMessenger : `https://m.me/${rawMessenger.replace('@', '')}`;

  const rawWhatsApp = whatsappLink || localStorage.getItem('tournament_whatsapp_link') || '';
  const rawPhone =
    adminPhone ||
    localStorage.getItem('tournament_whatsapp_number') ||
    localStorage.getItem('permanent_owner_bkash') ||
    localStorage.getItem('admin_bkash_number') ||
    '01612456053';
  const targetWhatsAppUrl = rawWhatsApp
    ? rawWhatsApp.startsWith('http')
      ? rawWhatsApp
      : formatWhatsAppUrl(rawWhatsApp)
    : formatWhatsAppUrl(rawPhone);

  const handleOpenTelegram = (e: React.MouseEvent) => {
    e.preventDefault();
    openExternalUrl(targetTelegramUrl);
  };

  const handleOpenMessenger = (e: React.MouseEvent) => {
    e.preventDefault();
    openExternalUrl(targetMessengerUrl);
  };

  const handleOpenWhatsApp = (e: React.MouseEvent) => {
    e.preventDefault();
    openExternalUrl(targetWhatsAppUrl);
  };

  return (
    <>
      {/* Floating Mascot Button */}
      <button
        id="floating-support-button"
        onClick={() => setIsOpen(true)}
        className={`fixed ${isAdminMode ? 'bottom-36' : 'bottom-20'} right-4 z-40 group cursor-pointer transform transition-all duration-300 hover:scale-110 active:scale-95 filter drop-shadow-xl`}
        title="24/7 AI Support Desk"
      >
        <div className="relative w-14 h-14 rounded-full bg-gradient-to-tr from-amber-400 via-yellow-200 to-amber-500 p-1 border-2 border-white shadow-2xl flex items-center justify-center">
          {/* Mascot Face Icon */}
          <div className="w-full h-full rounded-full bg-indigo-900 flex items-center justify-center relative overflow-hidden">
            <div className="w-10 h-10 rounded-full bg-[#fcd34d] flex items-center justify-center relative border border-amber-600">
              {/* Eyes */}
              <div className="absolute top-3 left-2.5 w-1.5 h-1.5 rounded-full bg-slate-900" />
              <div className="absolute top-3 right-2.5 w-1.5 h-1.5 rounded-full bg-slate-900" />
              {/* Smile */}
              <div className="absolute bottom-2.5 w-4 h-2 border-b-2 border-slate-900 rounded-full" />
              {/* Headset arc */}
              <div className="absolute -top-1 w-9 h-6 border-t-2 border-l-2 border-r-2 border-indigo-700 rounded-t-full" />
              {/* Headset ear cushions */}
              <div className="absolute top-2 -left-1 w-2 h-4 rounded-full bg-indigo-700" />
              <div className="absolute top-2 -right-1 w-2 h-4 rounded-full bg-indigo-700" />
              {/* Mic boom */}
              <div className="absolute bottom-1 right-0 w-3 h-1 bg-indigo-800 rounded-full rotate-45" />
            </div>
          </div>
          {/* Ping indicator */}
          <span className="absolute top-0 right-0 flex h-3.5 w-3.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-500 border border-white" />
          </span>
        </div>
      </button>

      {/* Support Dialog */}
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4">
          <div
            id="support-modal-card"
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col h-[88vh] sm:h-[82vh] animate-in slide-in-from-bottom duration-300"
          >
            {/* Header */}
            <div className="bg-gradient-to-r from-indigo-900 via-purple-900 to-indigo-800 p-3.5 sm:p-4 text-white flex items-center justify-between shrink-0 shadow-sm">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-full bg-amber-400 flex items-center justify-center text-slate-900 font-bold shadow-sm relative">
                  <span>🎧</span>
                  <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 bg-emerald-500 rounded-full border-2 border-indigo-900 flex items-center justify-center">
                    <Sparkles className="w-2 h-2 text-white" />
                  </span>
                </div>
                <div>
                  <h3 className="font-bold text-base sm:text-lg leading-tight flex items-center gap-1.5">
                    <span>BD ESPORTS MS Help Desk</span>
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-400 text-slate-900 tracking-wider uppercase">AI Bot</span>
                  </h3>
                  <p className="text-xs text-emerald-300 flex items-center gap-1.5 font-medium">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    24/7 স্মার্ট সহায়তা ও সরাসরি অ্যাডমিন সমাধান
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer transition active:scale-95"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Quick Action Channels (Telegram, Messenger in Middle, WhatsApp) */}
            <div className="bg-slate-50 border-b border-slate-200 p-2.5 sm:p-3 space-y-2 text-xs shrink-0">
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                <button
                  type="button"
                  id="helpdesk-telegram-btn"
                  onClick={handleOpenTelegram}
                  className="flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-1 sm:gap-1.5 p-2 sm:p-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white font-bold transition shadow-xs cursor-pointer active:scale-95 text-center sm:text-left min-w-0"
                  title="Telegram Support"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span className="text-[11px] sm:text-xs truncate">Telegram</span>
                  <ExternalLink className="w-3 h-3 ml-auto opacity-75 shrink-0 hidden sm:inline" />
                </button>

                <button
                  type="button"
                  id="helpdesk-messenger-btn"
                  onClick={handleOpenMessenger}
                  className="flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-1 sm:gap-1.5 p-2 sm:p-2.5 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-700 hover:to-indigo-700 text-white font-bold transition shadow-xs cursor-pointer active:scale-95 text-center sm:text-left min-w-0"
                  title="Messenger Support"
                >
                  <svg className="w-4 h-4 fill-white shrink-0" viewBox="0 0 24 24">
                    <path d="M12 2C6.48 2 2 6.14 2 11.7c0 2.93 1.22 5.51 3.23 7.3.17.15.26.38.25.61l-.14 2.2c-.06.92.89 1.58 1.71 1.18l2.47-1.19c.19-.09.4-.1.59-.04.62.18 1.28.28 1.89.28 5.52 0 10-4.14 10-9.7C22 6.14 17.52 2 12 2zm-5.2 11.8l3.8-2.8 2.5 2.6 3.1-4.8-3.8 2.8-2.5-2.6-3.1 4.8z" />
                  </svg>
                  <span className="text-[11px] sm:text-xs truncate">Messenger</span>
                  <ExternalLink className="w-3 h-3 ml-auto opacity-75 shrink-0 hidden sm:inline" />
                </button>

                <button
                  type="button"
                  id="helpdesk-whatsapp-btn"
                  onClick={handleOpenWhatsApp}
                  className="flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-1 sm:gap-1.5 p-2 sm:p-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold transition shadow-xs cursor-pointer active:scale-95 text-center sm:text-left min-w-0"
                  title="WhatsApp Admin"
                >
                  <PhoneCall className="w-4 h-4 shrink-0" />
                  <span className="text-[11px] sm:text-xs truncate">WhatsApp</span>
                  <ExternalLink className="w-3 h-3 ml-auto opacity-75 shrink-0 hidden sm:inline" />
                </button>
              </div>

              {/* Direct fallback link text / copy button */}
              <div className="bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2 shadow-xs">
                <span className="text-[11px] text-slate-500 font-mono truncate select-all">
                  {targetTelegramUrl}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      navigator.clipboard.writeText(targetTelegramUrl);
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 2000);
                    } catch {}
                  }}
                  className="px-2 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-lg text-[10px] font-bold flex items-center gap-1 transition shrink-0 cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      <span className="text-emerald-600">কপি হয়েছে</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>কপি লিংক</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Embedded AI Help Assistant with Knowledge Base & WhatsApp Escalation */}
            <div className="flex-1 overflow-hidden flex flex-col">
              <AiHelpAssistant
                adminPhone={rawPhone}
                whatsappLink={targetWhatsAppUrl}
                onClose={() => setIsOpen(false)}
                className="flex-1"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};
