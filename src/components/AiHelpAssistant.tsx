import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Sparkles,
  PhoneCall,
  Search,
  BookOpen,
  MessageCircle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  ShieldAlert,
  HelpCircle,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { formatWhatsAppUrl, openExternalUrl } from '../utils/urlHelper';
import {
  querySupportAiBot,
  QUICK_SUPPORT_PROMPTS,
  KNOWLEDGE_BASE_ITEMS,
  KnowledgeBaseItem,
  AiBotReply,
} from '../utils/aiSupportEngine';

export interface AiHelpAssistantProps {
  adminPhone?: string;
  whatsappLink?: string;
  onClose?: () => void;
  className?: string;
}

interface ChatMessage {
  id: string;
  sender: 'bot' | 'user';
  text: string;
  time: string;
  needsAdminContact?: boolean;
  adminActionLabel?: string;
  prefilledWhatsAppText?: string;
  category?: string;
}

export const AiHelpAssistant: React.FC<AiHelpAssistantProps> = ({
  adminPhone,
  whatsappLink,
  onClose,
  className = '',
}) => {
  const [activeTab, setActiveTab] = useState<'chat' | 'knowledge'>('chat');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [expandedKbId, setExpandedKbId] = useState<string | null>(null);

  // Live chat state
  const [chatInput, setChatInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const rawPhone =
    adminPhone ||
    localStorage.getItem('tournament_whatsapp_number') ||
    localStorage.getItem('permanent_owner_bkash') ||
    localStorage.getItem('admin_bkash_number') ||
    '01612456053';

  const defaultAdminUrl = whatsappLink
    ? whatsappLink.startsWith('http')
      ? whatsappLink
      : formatWhatsAppUrl(whatsappLink)
    : formatWhatsAppUrl(rawPhone);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-msg',
      sender: 'bot',
      text: 'আসসালামু আলাইকুম! আমি BD ESPORTS MS-এর অফিশিয়াল AI Help Assistant।\n\nটুর্নামেন্ট জয়েনিং, রুম আইডি, ডিপোজিট বা উইথড্র সংক্রান্ত যেকোনো প্রশ্ন লিখুন—আমি আমাদের নলেজ বেস থেকে তাৎক্ষণিক সমাধান জানিয়ে দেব। কোনো জটিল সমস্যা হলে সরাসরি অ্যাডমিনের সাথে WhatsApp-এ যোগাযোগের সুযোগ পাবেন।',
      time: 'Online',
    },
  ]);

  useEffect(() => {
    if (activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isTyping, activeTab]);

  const handleConnectAdmin = (customText?: string) => {
    const textToSend =
      customText ||
      'আসসালামু আলাইকুম অ্যাডমিন, BD ESPORTS MS অ্যাপের বিষয়ে আমার একটি জরুরি সহায়তা প্রয়োজন।';
    const finalUrl = formatWhatsAppUrl(rawPhone, textToSend);
    openExternalUrl(finalUrl || defaultAdminUrl);
  };

  const handleExecuteQuery = async (queryText: string) => {
    const trimmed = queryText.trim();
    if (!trimmed || isTyping) return;

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: trimmed,
      time,
    };

    setMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setIsTyping(true);

    try {
      const aiResult: AiBotReply = await querySupportAiBot(trimmed, rawPhone);
      const botTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const botMsg: ChatMessage = {
        id: `bot-${Date.now()}`,
        sender: 'bot',
        text: aiResult.reply,
        time: botTime,
        needsAdminContact: aiResult.needsAdminContact,
        adminActionLabel: aiResult.adminActionLabel || 'Connect with Admin on WhatsApp',
        prefilledWhatsAppText: aiResult.prefilledWhatsAppText,
        category: aiResult.category,
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch {
      const botTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setMessages((prev) => [
        ...prev,
        {
          id: `bot-${Date.now()}`,
          sender: 'bot',
          text: 'দুঃখিত, সংযোগে সাময়িক সমস্যা হচ্ছে। জরুরি প্রয়োজনে সরাসরি আমাদের অ্যাডমিন সেন্টারে যোগাযোগ করতে নিচের বাটনে চাপুন।',
          time: botTime,
          needsAdminContact: true,
          adminActionLabel: 'Connect with Admin on WhatsApp',
          prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, আমার এই বিষয়ে সহায়তা প্রয়োজন: "${trimmed.slice(0, 80)}"`,
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleExecuteQuery(chatInput);
  };

  // Filtered Knowledge Base items
  const filteredKbItems = KNOWLEDGE_BASE_ITEMS.filter((item) => {
    const matchesCategory =
      selectedCategory === 'all' || item.category === selectedCategory;
    if (!matchesCategory) return false;

    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      item.title.toLowerCase().includes(q) ||
      item.summary.toLowerCase().includes(q) ||
      item.detailedSolution.toLowerCase().includes(q) ||
      item.keywords.some((kw) => kw.toLowerCase().includes(q))
    );
  });

  const categories = [
    { id: 'all', label: 'সবগুলো' },
    { id: 'room', label: '🔑 রুম আইডি' },
    { id: 'deposit', label: '💳 ডিপোজিট' },
    { id: 'withdraw', label: '💸 উইথড্র' },
    { id: 'match_join', label: '🎮 টুর্নামেন্ট' },
    { id: 'topup', label: '💎 টপআপ' },
    { id: 'prize', label: '🏆 প্রাইজমানি' },
    { id: 'hacker', label: '⚠️ হ্যাকার রিপোর্ট' },
    { id: 'account', label: '🔒 একাউন্ট' },
  ];

  return (
    <div className={`flex flex-col h-full bg-slate-50 font-sans ${className}`}>
      {/* Subheader Navigation: Mode Switcher */}
      <div className="bg-white border-b border-slate-200 p-2 px-3 flex items-center justify-between gap-2 shrink-0">
        <div className="flex bg-slate-100 p-0.5 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'chat'
                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI চ্যাট বট</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('knowledge')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'knowledge'
                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>নলেজ বেস ({KNOWLEDGE_BASE_ITEMS.length})</span>
          </button>
        </div>

        {/* Global Admin WhatsApp Quick Badge */}
        <button
          type="button"
          onClick={() => handleConnectAdmin()}
          className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition active:scale-95"
          title="Direct WhatsApp Helpline"
        >
          <PhoneCall className="w-3 h-3 text-emerald-600" />
          <span className="hidden sm:inline">WhatsApp Help</span>
          <span className="sm:hidden">Help</span>
        </button>
      </div>

      {/* Main Content Area */}
      {activeTab === 'chat' ? (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Chat Messages Log */}
          <div className="flex-1 p-3.5 sm:p-4 overflow-y-auto space-y-3 bg-slate-100/70 font-bengali">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] sm:max-w-[80%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm shadow-xs ${
                    msg.sender === 'user'
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-br-none shadow-md'
                      : 'bg-white text-slate-800 border border-slate-200 rounded-bl-none'
                  }`}
                >
                  <p className="leading-relaxed whitespace-pre-line select-text">{msg.text}</p>

                  {/* Primary Call-to-Action for Complex Issues requiring Admin Intervention */}
                  {msg.sender === 'bot' && msg.needsAdminContact && (
                    <div className="mt-2.5 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => handleConnectAdmin(msg.prefilledWhatsAppText)}
                        className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold text-xs shadow-md transition-all active:scale-95 cursor-pointer text-center group"
                      >
                        <PhoneCall className="w-3.5 h-3.5 shrink-0 transition-transform group-hover:scale-110" />
                        <span className="truncate">{msg.adminActionLabel || 'Connect with Admin on WhatsApp'}</span>
                        <ExternalLink className="w-3 h-3 ml-auto opacity-75 shrink-0" />
                      </button>
                    </div>
                  )}

                  <span
                    className={`block text-[10px] mt-1 ${
                      msg.sender === 'user' ? 'text-blue-100 text-right' : 'text-slate-400'
                    }`}
                  >
                    {msg.time}
                  </span>
                </div>
              </div>
            ))}

            {/* Live Typing Indicator */}
            {isTyping && (
              <div className="flex justify-start">
                <div className="bg-white text-slate-600 border border-slate-200 rounded-2xl rounded-bl-none px-3.5 py-2 shadow-xs flex items-center gap-2 text-xs">
                  <span className="w-2 h-2 rounded-full bg-indigo-500 animate-ping" />
                  <span className="font-medium text-slate-500 text-[11px]">নলেজ বেস থেকে এআই উত্তর প্রস্তুত করছে...</span>
                  <span className="flex gap-1 items-center">
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 animate-bounce" style={{ animationDelay: '0ms' }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 animate-bounce" style={{ animationDelay: '150ms' }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 animate-bounce" style={{ animationDelay: '300ms' }} />
                  </span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Quick Knowledge Query Chips */}
          <div className="px-3 py-2 bg-white border-t border-slate-200 flex gap-1.5 overflow-x-auto text-xs whitespace-nowrap scrollbar-none shrink-0">
            {QUICK_SUPPORT_PROMPTS.map((prompt) => (
              <button
                key={prompt.id}
                type="button"
                onClick={() => handleExecuteQuery(prompt.query)}
                disabled={isTyping}
                className="px-2.5 py-1 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-300 border border-slate-200 text-slate-700 rounded-full cursor-pointer transition font-medium text-[11px] flex items-center gap-1 active:scale-95 disabled:opacity-50 shrink-0 shadow-2xs"
              >
                {prompt.label}
              </button>
            ))}
          </div>

          {/* Chat Form */}
          <form onSubmit={handleFormSubmit} className="p-2.5 sm:p-3 bg-white border-t border-slate-200 flex gap-2 shrink-0">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="আপনার প্রশ্ন বা সমস্যার কথা এখানে লিখুন..."
              disabled={isTyping}
              className="flex-1 px-4 py-2 bg-slate-100 rounded-full text-xs sm:text-sm outline-none focus:ring-2 focus:ring-indigo-500 font-bengali text-slate-800 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={isTyping || !chatInput.trim()}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 text-white flex items-center justify-center hover:opacity-90 active:scale-95 transition cursor-pointer disabled:opacity-50 shrink-0 shadow-md"
              title="পাঠান"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      ) : (
        /* Knowledge Base FAQs View */
        <div className="flex-1 flex flex-col min-h-0 bg-slate-100/60 p-3 sm:p-4 overflow-y-auto space-y-3 font-bengali">
          {/* Search Bar */}
          <div className="relative shrink-0">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="নলেজ বেস অনুসন্ধান করুন (যেমন: ডিপোজিট, রুম, উইথড্র)..."
              className="w-full pl-9 pr-3 py-2 bg-white rounded-xl border border-slate-200 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800 shadow-2xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600"
              >
                Clear
              </button>
            )}
          </div>

          {/* Category Filter Pills */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 shrink-0 scrollbar-none">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer border ${
                  selectedCategory === cat.id
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Knowledge Base Item List */}
          <div className="space-y-2.5 flex-1">
            {filteredKbItems.length === 0 ? (
              <div className="p-6 text-center bg-white rounded-2xl border border-slate-200 text-slate-500 space-y-2">
                <HelpCircle className="w-8 h-8 mx-auto text-slate-400 opacity-60" />
                <p className="text-sm font-medium">কোনো ফলাফল পাওয়া যায়নি।</p>
                <button
                  type="button"
                  onClick={() => handleConnectAdmin(`প্রশ্ন: "${searchQuery}"`)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold shadow-xs hover:bg-emerald-700 transition"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  <span>Connect with Admin on WhatsApp</span>
                </button>
              </div>
            ) : (
              filteredKbItems.map((item) => {
                const isExpanded = expandedKbId === item.id;
                return (
                  <div
                    key={item.id}
                    className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs transition-all hover:border-slate-300"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedKbId(isExpanded ? null : item.id)}
                      className="w-full p-3 sm:p-3.5 text-left flex items-start justify-between gap-3 cursor-pointer select-none"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                            {item.categoryLabel}
                          </span>
                          {item.isComplexIssue && (
                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1">
                              <AlertTriangle className="w-2.5 h-2.5 text-amber-600" />
                              ম্যানুয়াল রিভিউ
                            </span>
                          )}
                        </div>
                        <h4 className="font-bold text-xs sm:text-sm text-slate-900 leading-snug">
                          {item.title}
                        </h4>
                        {!isExpanded && (
                          <p className="text-xs text-slate-500 line-clamp-1">
                            {item.summary}
                          </p>
                        )}
                      </div>
                      <div className="shrink-0 text-slate-400 pt-1">
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="p-3.5 pt-0 border-t border-slate-100 space-y-3 text-xs leading-relaxed text-slate-700 bg-slate-50/50">
                        <div className="whitespace-pre-line p-3 rounded-xl bg-white border border-slate-200 shadow-2xs">
                          {item.detailedSolution}
                        </div>

                        {/* CTA for items that need administrative action */}
                        {item.isComplexIssue ? (
                          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                            <div className="flex items-center gap-1.5 text-emerald-800 font-bold text-xs">
                              <AlertTriangle className="w-3.5 h-3.5 text-emerald-600" />
                              <span>এই সমস্যায় অ্যাডমিনের সহায়তা প্রয়োজন</span>
                            </div>
                            <p className="text-[11px] text-emerald-700 leading-relaxed">
                              আপনার একাউন্ট বা ট্রানজেকশনের বিশদ তথ্য সরাসরি যাচাই করার জন্য আমাদের অ্যাডমিন সেন্টারে মেসেজ পাঠান।
                            </p>
                            <button
                              type="button"
                              onClick={() => handleConnectAdmin(item.prefilledWhatsAppText)}
                              className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 text-white font-bold text-xs shadow-md transition active:scale-95 cursor-pointer text-center"
                            >
                              <PhoneCall className="w-3.5 h-3.5 shrink-0" />
                              <span>{item.adminActionLabel || 'Connect with Admin on WhatsApp'}</span>
                              <ExternalLink className="w-3 h-3 ml-auto opacity-75 shrink-0" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('chat');
                              handleExecuteQuery(item.title);
                            }}
                            className="text-xs text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>এআই চ্যাটে বিস্তারিত প্রশ্ন করুন</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Persistent Escalation Banner at Bottom of Knowledge Base */}
          <div className="p-3.5 rounded-2xl bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white border border-indigo-800 shadow-md shrink-0 space-y-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                <PhoneCall className="w-3.5 h-3.5" />
              </div>
              <div>
                <h5 className="font-bold text-xs leading-tight">জটিল বা জরুরি সমস্যা?</h5>
                <p className="text-[11px] text-slate-300">অ্যাডমিন টিম সরাসরি সমাধান করে দিতে প্রস্তুত</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleConnectAdmin()}
              className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 text-white font-bold text-xs shadow-md transition active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>Connect with Admin on WhatsApp</span>
              <ExternalLink className="w-3 h-3 ml-auto opacity-75" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
