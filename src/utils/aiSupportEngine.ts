/**
 * AI Support Engine for BD ESPORTS MS Help Desk
 * Provides instant automated problem resolution and smart escalation to WhatsApp Admin
 */

import { getBaseApiUrl } from '../api';

export interface AiBotReply {
  reply: string;
  needsAdminContact?: boolean;
  adminActionLabel?: string;
  prefilledWhatsAppText?: string;
  category?: 'room' | 'deposit' | 'withdraw' | 'match_join' | 'prize' | 'topup' | 'hacker' | 'account' | 'rules' | 'general';
}

export interface QuickPrompt {
  id: string;
  label: string;
  query: string;
}

export const QUICK_SUPPORT_PROMPTS: QuickPrompt[] = [
  { id: 'room_id', label: '🔑 রুম আইডি ও পাসওয়ার্ড', query: 'রুম আইডি এবং পাসওয়ার্ড কখন এবং কোথায় পাবো?' },
  { id: 'deposit_issue', label: '💳 ডিপোজিট টাকা যোগ হয়নি', query: 'আমি টাকা পাঠিয়েছি কিন্তু ওয়ালেটে ব্যালেন্স যোগ হয়নি' },
  { id: 'withdraw_help', label: '💸 উইথড্র করার নিয়ম', query: 'উইথড্র করার নিয়ম ও কত সময় লাগে?' },
  { id: 'match_join', label: '🎮 টুর্নামেন্টে জয়েনিং নিয়ম', query: 'ম্যাচে জয়েন করার নিয়ম ও সিট ফুল সমস্যা' },
  { id: 'prize_money', label: '🏆 প্রাইজমানি কখন পাবো?', query: 'ম্যাচ শেষ হওয়ার পর প্রাইজমানি কখন ওয়ালেটে আসবে?' },
  { id: 'topup_issue', label: '💎 ডায়মন্ড টপআপ সমস্যা', query: 'ডায়মন্ড টপআপ করেছি কিন্তু এখনও ডায়মন্ড পাইনি' },
  { id: 'hacker_report', label: '⚠️ হ্যাকার রিপোর্ট', query: 'ম্যাচে হ্যাকার ঢুকেছিল, হ্যাকার রিপোর্ট করতে চাই' },
  { id: 'admin_direct', label: '👤 সরাসরি অ্যাডমিনের সাথে কথা', query: 'আমি সরাসরি ওনার অ্যাডমিনের সাথে কথা বলতে চাই' },
];

export interface KnowledgeBaseItem {
  id: string;
  category: 'room' | 'deposit' | 'withdraw' | 'match_join' | 'prize' | 'topup' | 'hacker' | 'account' | 'rules' | 'general';
  categoryLabel: string;
  title: string;
  summary: string;
  detailedSolution: string;
  isComplexIssue: boolean;
  adminActionLabel?: string;
  prefilledWhatsAppText?: string;
  keywords: string[];
}

export const KNOWLEDGE_BASE_ITEMS: KnowledgeBaseItem[] = [
  {
    id: 'room-timing',
    category: 'room',
    categoryLabel: 'রুম আইডি ও পাসওয়ার্ড',
    title: 'রুম আইডি এবং পাসওয়ার্ড কখন ও কোথায় পাওয়া যাবে?',
    summary: 'ম্যাচ শুরুর ঠিক ১০ থেকে ১৫ মিনিট আগে "My Matches" ট্যাবে রুম আইডি ও পাসওয়ার্ড পাওয়া যাবে।',
    detailedSolution: 'ম্যাচ শুরু হওয়ার ঠিক ১০-১৫ মিনিট আগে My Matches (আমার ম্যাচ) অপশনে রুম আইডি ও পাসওয়ার্ড স্বয়ংক্রিয়ভাবে ডিসপ্লে হবে। আইডি ও পাসওয়ার্ড কপি বাটনে চাপ দিয়ে সরাসরি Free Fire কাস্টম রুমে পেস্ট করে জয়েন করুন। নির্দিষ্ট সময়ের আগে আইডি তৈরি হয় না, তাই ম্যাচ শুরুর ১০ মিনিট আগে My Matches পেজে নজর রাখুন।',
    isComplexIssue: false,
    keywords: ['room', 'id', 'password', 'pass', 'রুম', 'আইডি', 'পাসওয়ার্ড', 'কখন পাব'],
  },
  {
    id: 'room-invalid',
    category: 'room',
    categoryLabel: 'রুম সমস্যা',
    title: 'রুম আইডি ভুল দেখাচ্ছে অথবা ঢুকতে পারছি না',
    summary: 'আইডি ও পাসওয়ার্ড সতর্কতার সাথে কপি করুন। সমস্যা না মিটলে দ্রুত অ্যাডমিনকে জানান।',
    detailedSolution: '১. পাসওয়ার্ড কপি করার সময় অতিরিক্ত স্পেস যাতে না পড়ে তা লক্ষ্য রাখুন।\n২. নির্ধারিত স্লট নম্বরেই বসবেন, অন্যথায় কিক দেওয়া হতে পারে।\n৩. যদি পাসওয়ার্ড ইনভ্যালিড দেখায় বা রুমে প্রবেশ করতে না পারেন, এটি অ্যাডমিন কর্তৃক রুম রিকনফিগারেশন প্রয়োজন। অবিলম্বে নিচের বাটনে চাপ দিয়ে হোয়াটসঅ্যাপে জানান।',
    isComplexIssue: true,
    adminActionLabel: 'Connect with Admin on WhatsApp',
    prefilledWhatsAppText: 'আসসালামু আলাইকুম অ্যাডমিন, কাস্টম রুমে ঢুকতে পারছি না / পাসওয়ার্ড ইনভ্যালিড দেখাচ্ছে। দ্রুত হেল্প করুন।',
    keywords: ['invalid', 'kick', 'ভুল', 'কিক', 'ঢুকতে পারি না', 'রুম সমস্যা'],
  },
  {
    id: 'deposit-general',
    category: 'deposit',
    categoryLabel: 'ডিপোজিট নিয়ম',
    title: 'ওয়ালেটে টাকা ডিপোজিট করার নিয়ম',
    summary: 'Wallet থেকে নম্বর নিয়ে বিকাশ/নগদে Send Money করে TrxID ও নম্বর সাবমিট করুন।',
    detailedSolution: '১. Wallet অপশনে গিয়ে bKash, Nagad বা Rocket সিলেক্ট করুন।\n২. সেখানে প্রদর্শিত অ্যাডমিন নম্বরে আপনার ব্যক্তিগত অ্যাকাউন্ট থেকে Send Money করুন (ক্যাশ-ইন করবেন না)।\n৩. টাকা পাঠানোর পর পাওয়া TrxID ও আপনার প্রেরক নম্বর সাবমিট করুন। ৫-১০ মিনিটের মধ্যে ব্যালেন্স যোগ হবে।',
    isComplexIssue: false,
    keywords: ['deposit', 'bkash', 'nagad', 'rocket', 'টাকা', 'ডিপোজিট', 'ব্যালেন্স', 'টাকা এড'],
  },
  {
    id: 'deposit-delayed',
    category: 'deposit',
    categoryLabel: 'ডিপোজিট সমস্যা',
    title: 'ডিপোজিট করেছি কিন্তু ১০ মিনিট পরও ব্যালেন্স যোগ হয়নি / ভুল TrxID',
    summary: '১০ মিনিটের বেশি সময় পার হলে এটি অ্যাডমিনের ম্যানুয়াল রিভিউ প্রয়োজন।',
    detailedSolution: 'সাধারণত ৫-১০ মিনিটের মধ্যে স্বয়ংক্রিয় ভেরিফিকেশনে টাকা যোগ হয়। যদি ১০ মিনিটের বেশি সময় পার হয়ে যায় অথবা ভুল TrxID সাবমিট করে থাকেন, তবে অ্যাডমিন ম্যানুয়ালি স্টেটমেন্ট চেক করে আপনার ওয়ালেটে টাকা যুক্ত করে দেবেন। নিচের বাটনে চাপ দিয়ে TrxID ও স্ক্রিনশট হোয়াটসঅ্যাপে পাঠিয়ে দিন।',
    isComplexIssue: true,
    adminActionLabel: 'Connect with Admin on WhatsApp',
    prefilledWhatsAppText: 'আসসালামু আলাইকুম অ্যাডমিন, আমার ডিপোজিট ব্যালেন্স ১০ মিনিট পার হলেও যোগ হয়নি। TrxID ও স্ক্রিনশট পাঠিয়ে দিচ্ছি, দয়া করে চেক করে দিন।',
    keywords: ['pending', 'delay', 'যোগ হয়নি', 'আসেনি', 'ভুল trxid', 'দেরি', 'টাকা আসেনি'],
  },
  {
    id: 'withdraw-rules',
    category: 'withdraw',
    categoryLabel: 'উইথড্র নিয়ম',
    title: 'উইথড্র করার নিয়ম ও কত সময় লাগে?',
    summary: 'ন্যূনতম ৫০ টাকা ব্যালেন্স থাকলে Profile > Withdraw থেকে রিকোয়েস্ট পাঠানো যায় (১০-৩০ মিনিট সময় লাগে)।',
    detailedSolution: '১. আপনার ওয়ালেটে ন্যূনতম ৫০ টাকা ব্যালেন্স থাকতে হবে।\n২. Profile অথবা Wallet থেকে Withdraw অপশনে চাপুন।\n৩. বিকাশ বা নগদ নম্বর ও টাকার পরিমাণ লিখে সাবমিট করুন।\n৪. ১০ থেকে ৩০ মিনিটের মধ্যে অ্যাডমিন আপনার নম্বরে ক্যাশআউট/সেন্ডমানি করে রিকোয়েস্ট সম্পন্ন করবেন।',
    isComplexIssue: false,
    keywords: ['withdraw', 'cashout', 'উইথড্র', 'উইথড্রো', 'টাকা তোলা'],
  },
  {
    id: 'withdraw-delayed',
    category: 'withdraw',
    categoryLabel: 'উইথড্র সমস্যা',
    title: 'উইথড্র রিকোয়েস্ট রিজেক্ট হয়েছে অথবা টাকা আসেনি',
    summary: 'উইথড্র রিজেক্ট হলে টাকা পুনরায় ওয়ালেটে ফেরত দেওয়া হয়। জটিল সমস্যায় অ্যাডমিনের সাথে যোগাযোগ করুন।',
    detailedSolution: 'যদি ভুল অ্যাকাউন্ট নম্বর প্রদান করা হয় তবে উইথড্র রিজেক্ট হয়ে টাকা সাথে সাথে ওয়ালেটে ব্যাক হয়। তবে যদি ঘণ্টার পর ঘণ্টা পেন্ডিং থাকে অথবা টাকা না পৌঁছায়, তবে অ্যাডমিন একাউন্ট থেকে স্টেটমেন্ট ভেরিফাই করে সমাধান দেওয়া হবে। নিচের বাটনে চাপুন।',
    isComplexIssue: true,
    adminActionLabel: 'Connect with Admin on WhatsApp',
    prefilledWhatsAppText: 'আসসালামু আলাইকুম অ্যাডমিন, আমার উইথড্র এখনও আসেনি / অ্যাকাউন্টে টাকা ক্রেডিট হয়নি। হেল্প চাই।',
    keywords: ['withdraw delay', 'উইথড্র পেন্ডিং', 'উইথড্র আসেনি', 'রিজেক্ট', 'বাতিল'],
  },
  {
    id: 'match-join',
    category: 'match_join',
    categoryLabel: 'ম্যাচ জয়েনিং',
    title: 'টুর্নামেন্টে জয়েন করার নিয়ম ও সিট ফুল সমস্যা',
    summary: 'ম্যাচ ফি পরিমাণ ব্যালেন্স রেখে সঠিক ইন-গেম নাম (IGN) দিয়ে জয়েন করতে হবে।',
    detailedSolution: 'হোম পেজ থেকে পছন্দের ম্যাচে JOIN বাটনে ক্লিক করুন। আপনার সঠিক Free Fire গেম নাম (IGN) লিখে কনফার্ম করুন। যদি "সিট ফুল" বা "Slot Full" দেখায়, তবে উক্ত ম্যাচের সকল আসন বুক হয়ে গেছে। আপনি পরবর্তী অন্য কোনো ম্যাচে অংশগ্রহণ করতে পারবেন।',
    isComplexIssue: false,
    keywords: ['join', 'slot', 'seat', 'full', 'জয়েন', 'সিট ফুল', 'খেলতে চাই'],
  },
  {
    id: 'prize-missing',
    category: 'prize',
    categoryLabel: 'প্রাইজমানি',
    title: 'ম্যাচে জয়ী হওয়ার পর প্রাইজমানি ওয়ালেটে যোগ হয়নি',
    summary: 'ম্যাচ শেষের ১৫-২০ মিনিটে টাকা ওয়ালেটে আসে। না আসলে স্ক্রিনশট সহ অ্যাডমিনকে জানাতে হবে।',
    detailedSolution: 'ম্যাচ সমাপ্তির ১৫-২০ মিনিটের মধ্যে এআই রেজাল্ট ও রেফারি পর্যালোচনার মাধ্যমে উইনারদের ওয়ালেটে টাকা স্বয়ংক্রিয়ভাবে যোগ হয়ে যায়। My Matches-এ যদি প্রাইজ মিস হয়ে থাকে, তবে এটি অ্যাডমিন দ্বারা ম্যানুয়াল ক্রেডিট করার বিষয়। নিচের বাটনে চাপ দিয়ে ম্যাচ নম্বর ও বুইয়া স্ক্রিনশট পাঠিয়ে দিন।',
    isComplexIssue: true,
    adminActionLabel: 'Connect with Admin on WhatsApp',
    prefilledWhatsAppText: 'আসসালামু আলাইকুম অ্যাডমিন, আমি ম্যাচে প্রাইজ জিতেছি কিন্তু ওয়ালেটে প্রাইজমানি যোগ হয়নি। ম্যাচ ডিটেইলস ও প্রুফ দিচ্ছি।',
    keywords: ['prize', 'booyah', 'kill', 'win', 'প্রাইজ', 'টাকা পাইনি', 'বুইয়া', 'কিল প্রাইজ'],
  },
  {
    id: 'topup-instant',
    category: 'topup',
    categoryLabel: 'ডায়মন্ড টপআপ',
    title: 'ডায়মন্ড টপআপ করার নিয়ম ও ডেলিভারি সময়',
    summary: 'Shop থেকে প্যাকেজ সিলেক্ট করে সঠিক UID দিলে ১ থেকে ৫ মিনিটের মধ্যে ডায়মন্ড পৌঁছে যায়।',
    detailedSolution: '১. Shop বা Topup পেজে গিয়ে প্যাকেজ নির্বাচন করুন।\n২. সঠিক Free Fire Player ID (UID) দিন।\n৩. ওয়ালেট ব্যালেন্স অথবা পেমেন্ট দিয়ে কনফার্ম করুন।\n৪. ১-৫ মিনিটের মধ্যে আপনার অ্যাকাউন্টে ডায়মন্ড স্বয়ংক্রিয়ভাবে ক্রেডিট হয়ে যাবে।',
    isComplexIssue: false,
    keywords: ['topup', 'diamond', 'uid', 'ডায়মন্ড', 'টপআপ', 'ভাউচার'],
  },
  {
    id: 'topup-issue',
    category: 'topup',
    categoryLabel: 'টপআপ সমস্যা',
    title: 'ডায়মন্ড এখনও আসেনি অথবা ভুল Player UID দেওয়া হয়েছে',
    summary: '১০ মিনিটের বেশি সময় ডায়মন্ড না আসলে বা ভুল UID দিলে দ্রুত অ্যাডমিনের সাহায্য প্রয়োজন।',
    detailedSolution: 'সার্ভার সমস্যা থাকলে ডায়মন্ড পৌঁছাতে সামান্য বিলম্ব হতে পারে। তবে ১০ মিনিটের বেশি পার হলে অথবা অনিচ্ছাকৃতভাবে ভুল Player UID দিয়ে থাকলে তা অ্যাডমিনের ম্যানুয়ালি চেক করতে হবে। অবিলম্বে নিচের বাটনে চাপ দিয়ে অর্ডার নম্বর সহ হোয়াটসঅ্যাপে জানান।',
    isComplexIssue: true,
    adminActionLabel: 'Connect with Admin on WhatsApp',
    prefilledWhatsAppText: 'আসসালামু আলাইকুম অ্যাডমিন, আমার ডায়মন্ড টপআপ এখনও আসেনি / UID সংক্রান্ত সমস্যা হয়েছে। অর্ডার আইডি সহ মেসেজ দিচ্ছি।',
    keywords: ['topup pending', 'diamond delayed', 'ডায়মন্ড পাইনি', 'ভুল uid', 'দেরি'],
  },
  {
    id: 'hacker-report',
    category: 'hacker',
    categoryLabel: 'হ্যাকার রিপোর্ট',
    title: 'ম্যাচে হ্যাকার বা চিটার ঢুকেছিল—রিপোর্ট করার নিয়ম',
    summary: 'হ্যাকার বা নিয়মভঙ্গকারীর বিরুদ্ধে স্ক্রিনশট/ভিডিও প্রমাণ সহ অ্যাডমিনের কাছে অভিযোগ করুন।',
    detailedSolution: 'আমাদের টুর্নামেন্টে হ্যাক, প্যানেল, স্ক্রিপ্ট, এমুলেটর বা টিম-আপ ১০০% নিষিদ্ধ। ম্যাচে কোনো হ্যাকার দেখলে ম্যাচ চলাকালীন বা স্পেক্টেটর স্ক্রিনশট বা ভিডিও প্রমাণ সংগ্রহ করে নিচের বাটনে ক্লিক করে সরাসরি হোয়াটসঅ্যাপে অ্যাডমিনের কাছে পাঠিয়ে দিন। সত্য প্রমাণিত হলে তাকে আজীবন ব্যান করা হবে।',
    isComplexIssue: true,
    adminActionLabel: 'Connect with Admin on WhatsApp',
    prefilledWhatsAppText: 'আসসালামু আলাইকুম অ্যাডমিন, ম্যাচে হ্যাকার/চিটার ছিল। এভিডেন্স ও প্লেয়ারের নাম পাঠিয়ে দিচ্ছি, ব্যান ও একশন নেওয়ার অনুরোধ করছি।',
    keywords: ['hack', 'hacker', 'cheater', 'হ্যাকার', 'চিটার', 'টিমআপ', 'রিপোর্ট'],
  },
  {
    id: 'account-ban',
    category: 'account',
    categoryLabel: 'অ্যাকাউন্ট ও ব্যান',
    title: 'অ্যাকাউন্ট ব্যান বা লক হয়েছে—আনব্যান করার আবেদন',
    summary: 'ভুলবশত বা তদন্ত সাপেক্ষে ব্যান হয়ে থাকলে শুধুমাত্র ওনার অ্যাডমিনই তা আনব্যান করতে পারেন।',
    detailedSolution: 'অ্যাকাউন্টে কোনো সন্দেহজনক আচরণ বা সার্ভার নিয়মের কারণে একাউন্ট লক হতে পারে। আপনি যদি নির্দোষ হন, তবে সরাসরি ওনার অ্যাডমিনের নিকট আনব্যান আবেদন করতে হবে। নিচের বাটনে চাপ দিয়ে আপনার ইউজারনেম ও ফোন নম্বর সহ আবেদন করুন।',
    isComplexIssue: true,
    adminActionLabel: 'Connect with Admin on WhatsApp',
    prefilledWhatsAppText: 'আসসালামু আলাইকুম অ্যাডমিন, আমার অ্যাকাউন্টটি ব্যান বা লক হয়ে গেছে। দয়া করে আমার আবেদনটি যাচাই করে আনব্যান বিবেচনা করুন।',
    keywords: ['ban', 'lock', 'unban', 'ব্যান', 'লক', 'আনব্যান'],
  },
];

/**
 * Intelligent client-side rule matcher that handles all possible esports platform inquiries
 */
export function resolveLocalSupportQuery(rawText: string): AiBotReply {
  const q = rawText.toLowerCase().trim();

  // 1. Direct Admin Request / ওনার বা অ্যাডমিনের সাথে কথা বলা
  if (
    q.includes('অ্যাডমিন') ||
    q.includes('admin') ||
    q.includes('owner') ||
    q.includes('ওনার') ||
    q.includes('মালিক') ||
    q.includes('কথা বলতে চাই') ||
    q.includes('যোগাযোগ') ||
    q.includes('contact') ||
    q.includes('number') ||
    q.includes('নম্বর')
  ) {
    return {
      reply: 'আমাদের সাপোর্ট ওনার/অ্যাডমিন টিমের সাথে সরাসরি যোগাযোগ করতে নিচের WhatsApp বাটনে চাপুন। জরুরি যে কোনো বিষয়ে আমাদের টিম আপনাকে সর্বোচ্চ সহযোগিতা করবে।',
      needsAdminContact: true,
      adminActionLabel: 'অ্যাডমিনের সাথে WhatsApp-এ চ্যাট করুন',
      prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, আমার একটি জরুরি বিষয়ে সহায়তা প্রয়োজন: "${rawText.slice(0, 80)}"`,
      category: 'general',
    };
  }

  // 2. Room ID & Password / রুম আইডি ও পাসওয়ার্ড
  if (
    q.includes('room') ||
    q.includes('রুম') ||
    q.includes('id') ||
    q.includes('আইডি') ||
    q.includes('pass') ||
    q.includes('পাসওয়ার্ড') ||
    q.includes('পাস') ||
    q.includes('কখন দিবে') ||
    q.includes('কখন পাব')
  ) {
    if (q.includes('ভুল') || q.includes('ইনভ্যালিড') || q.includes('invalid') || q.includes('ঢুকতে পারছি না') || q.includes('কিক')) {
      return {
        reply: 'রুম সংক্রান্ত সমস্যার তাৎক্ষণিক সমাধান:\n\n১. পাসওয়ার্ড কপি করার সময় কোনো অতিরিক্ত স্পেস যেন না পড়ে তা নিশ্চিত করুন।\n২. কাস্টম রুমে জয়েন করার পর অবশ্যই আপনার নির্দিষ্ট স্লট নম্বরে বসবেন। অন্য স্লটে বসলে কিক দেওয়া হতে পারে।\n৩. যদি রুম আইডি ভুল দেখায় অথবা ঢুকতে না পারেন, দ্রুত অ্যাডমিনের সাথে যোগাযোগ করুন।',
        needsAdminContact: true,
        adminActionLabel: 'রুম প্রবলেম নিয়ে WhatsApp-এ জানান',
        prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, রুমে ঢুকতে সমস্যা হচ্ছে: "${rawText.slice(0, 80)}"`,
        category: 'room',
      };
    }

    return {
      reply: '🔑 রুম আইডি ও পাসওয়ার্ড পাওয়ার নিয়ম:\n\n• ম্যাচ শুরু হওয়ার ঠিক ১০ থেকে ১৫ মিনিট আগে "My Matches" (আমার ম্যাচ) ট্যাবে রুম আইডি ও পাসওয়ার্ড স্বয়ংক্রিয়ভাবে ভেসে উঠবে।\n• আইডি ও পাসওয়ার্ড কপি বাটনে চাপ দিয়ে সরাসরি Free Fire কাস্টম রুমে গিয়ে পেস্ট করে জয়েন করুন।\n• নির্দিষ্ট সময়ের আগে রুম আইডি আসে না, তাই ম্যাচ শুরুর ১০ মিনিট আগে My Matches পেজে নজর রাখুন।',
      needsAdminContact: false,
      category: 'room',
    };
  }

  // 3. Deposit & Balance / ডিপোজিট ও ব্যালেন্স
  if (
    q.includes('deposit') ||
    q.includes('ডিপোজিট') ||
    q.includes('টাকা') ||
    q.includes('ব্যালেন্স') ||
    q.includes('balance') ||
    q.includes('trx') ||
    q.includes('bkash') ||
    q.includes('বিকাশ') ||
    q.includes('nagad') ||
    q.includes('নগদ') ||
    q.includes('rocket') ||
    q.includes('রকেট')
  ) {
    if (q.includes('দেরি') || q.includes('যোগ হয়নি') || q.includes('আসেনি') || q.includes('পেন্ডিং') || q.includes('ভুল') || q.includes('১০ মিনিট') || q.includes('পাইনি')) {
      return {
        reply: '💳 ডিপোজিট সমস্যার দ্রুত সমাধান:\n\n১. সাধারণ অবস্থায় TrxID সাবমিটের ৫ থেকে ১০ মিনিটের মধ্যে ব্যালেন্স যুক্ত হয়ে যায়।\n২. আপনি যদি সঠিক TrxID ও পাঠানো নম্বর দিয়ে থাকেন তবে অ্যাডমিন ম্যানুয়ালি ভেরিফাই করে অ্যাপ্রুভ করে দিচ্ছেন।\n৩. যদি ১০ মিনিটের বেশি সময় পার হয়ে যায় অথবা ভুল TrxID সাবমিট করে থাকেন, তবে এটি অ্যাডমিনের ম্যানুয়াল সমাধান প্রয়োজন। নিচের বাটনে চাপ দিয়ে TrxID ও স্ক্রিনশট পাঠিয়ে দিন।',
        needsAdminContact: true,
        adminActionLabel: 'ডিপোজিট TrxID নিয়ে WhatsApp-এ জানান',
        prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, আমার ডিপোজিট ব্যালেন্স এখনও যোগ হয়নি। TrxID ও স্ক্রিনশট পাঠিয়ে দিচ্ছি: "${rawText.slice(0, 70)}"`,
        category: 'deposit',
      };
    }

    return {
      reply: '💳 ওয়ালেটে ডিপোজিট করার সহজ নিয়ম:\n\n১. Wallet সেকশনে যান এবং bKash, Nagad অথবা Rocket সিলেক্ট করুন।\n২. সেখানে প্রদর্শিত অফিশিয়াল অ্যাডমিন নম্বরে আপনার ব্যক্তিগত একাউন্ট থেকে "Send Money" করুন। (ক্যাশ-ইন করবেন না)\n৩. টাকা পাঠানোর পর পাওয়া TrxID (ট্রানজেকশন আইডি) এবং আপনার যে নম্বর থেকে পাঠিয়েছেন তা ইনপুটে লিখে সাবমিট করুন।\n৪. ৫-১০ মিনিটের মধ্যে আপনার অ্যাপের ব্যালেন্স আপডেট হয়ে যাবে।',
      needsAdminContact: false,
      category: 'deposit',
    };
  }

  // 4. Withdraw & Cashout / উইথড্র ও টাকা তোলা
  if (
    q.includes('withdraw') ||
    q.includes('উইথড্র') ||
    q.includes('উইথড্রো') ||
    q.includes('তোলা') ||
    q.includes('টাকা তুলব') ||
    q.includes('ক্যাশআউট') ||
    q.includes('cashout')
  ) {
    if (q.includes('আসেনি') || q.includes('পেন্ডিং') || q.includes('বাতিল') || q.includes('reject') || q.includes('দেরি')) {
      return {
        reply: '💸 উইথড্র পেন্ডিং বা সমস্যার সমাধান:\n\n• সাধারণ অবস্থায় উইথড্র রিকোয়েস্টের ১০ থেকে ৩০ মিনিটের মধ্যে পেমেন্ট পৌঁছে যায়। তবে অতিরিক্ত রিকোয়েস্ট থাকলে সর্বোচ্চ ১-২ ঘণ্টা সময় লাগতে পারে।\n• ভুল নম্বর দিয়ে থাকলে উইথড্র রিজেক্ট হয়ে টাকা আপনার ওয়ালেটে ফেরত দেওয়া হয়।\n• যদি দীর্ঘ সময় পরও টাকা না পেয়ে থাকেন, তবে এটি অ্যাডমিন দ্বারা চেকিং প্রয়োজন। নিচে WhatsApp-এ যোগাযোগ করুন।',
        needsAdminContact: true,
        adminActionLabel: 'উইথড্র সমস্যা নিয়ে WhatsApp-এ কথা বলুন',
        prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, আমার উইথড্র এখনও আসেনি: "${rawText.slice(0, 80)}"`,
        category: 'withdraw',
      };
    }

    return {
      reply: '💸 ওয়ালেট থেকে টাকা উইথড্র করার নিয়ম:\n\n১. আপনার ওয়ালেটে ন্যূনতম ৫০ টাকা ব্যালেন্স থাকতে হবে।\n২. Profile অথবা Wallet থেকে "Withdraw" অপশনে চাপুন।\n৩. আপনার bKash অথবা Nagad নম্বর এবং টাকার পরিমাণ লিখে সাবমিট করুন।\n৪. ১০ থেকে ৩০ মিনিটের মধ্যে অ্যাডমিন আপনার বিকাশ/নগদে টাকা পাঠিয়ে রিকোয়েস্ট সম্পন্ন করবেন।',
      needsAdminContact: false,
      category: 'withdraw',
    };
  }

  // 5. Tournament Joining & Slot / টুর্নামেন্ট জয়েনিং
  if (
    q.includes('join') ||
    q.includes('জয়েন') ||
    q.includes('খেলব') ||
    q.includes('খেলতে') ||
    q.includes('স্লট') ||
    q.includes('slot') ||
    q.includes('seat') ||
    q.includes('সিট') ||
    q.includes('ফুল') ||
    q.includes('full')
  ) {
    return {
      reply: '🎮 টুর্নামেন্টে জয়েন করার নিয়মাবলী:\n\n• পর্যাপ্ত ব্যালেন্স রাখুন: ম্যাচের এন্ট্রি ফি পরিমাণ টাকা আপনার ওয়ালেটে থাকতে হবে।\n• হোম বা Play পেজ থেকে যে ম্যাচটি খেলতে চান সেটির "JOIN" বাটনে চাপুন।\n• আপনার সঠিক Free Fire ইন-গেম নাম (IGN) লিখুন এবং কনফার্ম করুন।\n• সিট ফুল দেখালে: সেই ম্যাচের সব স্লট বুক হয়ে গেছে, অনুগ্রহ করে পরবর্তী অন্য ম্যাচে অংশ নিন।\n• স্কোয়াড বা ডুও ম্যাচে পুরো টিমের প্লেয়ারদের গেম নাম দিয়ে একসাথে জয়েন করতে হবে।',
      needsAdminContact: false,
      category: 'match_join',
    };
  }

  // 6. Match Results & Prize Distribution / প্রাইজ ও ফলাফল
  if (
    q.includes('prize') ||
    q.includes('প্রাইজ') ||
    q.includes('উইন') ||
    q.includes('win') ||
    q.includes('booyah') ||
    q.includes('বুইয়া') ||
    q.includes('কিল') ||
    q.includes('kill') ||
    q.includes('ফলাফল') ||
    q.includes('result')
  ) {
    if (q.includes('পাইনি') || q.includes('আসেনি') || q.includes('ভুল') || q.includes('যোগ হয়নি')) {
      return {
        reply: '🏆 প্রাইজমানি না পাওয়ার সমাধান:\n\n১. ম্যাচ শেষ হওয়ার ১৫-২০ মিনিটের মধ্যে এআই রেজাল্ট ও রেফারি পর্যালোচনার মাধ্যমে উইনারদের ওয়ালেটে টাকা স্বয়ংক্রিয়ভাবে চলে যায়।\n২. আপনি যদি স্ক্রিনশট সাবমিট না করে থাকেন, তবে My Matches ট্যাবে গিয়ে এভিডেন্স সাবমিট করুন।\n৩. যদি ফলাফল পর্যালোচনায় আপনার প্রাপ্য প্রাইজ মিস হয়ে থাকে, তবে এটি অ্যাডমিনের পরিবর্তন প্রয়োজন। হোয়াটসঅ্যাপে ম্যাচ নম্বর ও স্ক্রিনশট পাঠিয়ে দিন।',
        needsAdminContact: true,
        adminActionLabel: 'প্রাইজমানি নিয়ে WhatsApp-এ জানান',
        prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, আমি ম্যাচে প্রাইজমানি পাইনি। প্রুফ ও ডিটেইলস দিচ্ছি: "${rawText.slice(0, 70)}"`,
        category: 'prize',
      };
    }

    return {
      reply: '🏆 প্রাইজমানি ও ফলাফল বিতরণ নিয়ম:\n\n• ম্যাচ সমাপ্তির পর প্লেয়ারদের গেমের রেজাল্ট স্ক্রিনশট চেক করা হয়।\n• ম্যাচ শেষ হওয়ার ১৫ থেকে ৩০ মিনিটের মধ্যে উইনিং প্রাইজ ও পার কিল প্রাইজ সরাসরি আপনার অ্যাপ ওয়ালেটে যোগ হয়ে যাবে।\n• My Matches ট্যাবে আপনি আপনার ফলাফল এবং অর্জিত প্রাইজ দেখতে পাবেন।',
      needsAdminContact: false,
      category: 'prize',
    };
  }

  // 7. Diamond Topup & Shop / ডায়মন্ড টপআপ ও ভাউচার
  if (
    q.includes('diamond') ||
    q.includes('ডায়মন্ড') ||
    q.includes('টপআপ') ||
    q.includes('topup') ||
    q.includes('uid') ||
    q.includes('voucher') ||
    q.includes('ভাউচার') ||
    q.includes('অর্ডার') ||
    q.includes('order')
  ) {
    if (q.includes('দেরি') || q.includes('আসেনি') || q.includes('ভুল uid') || q.includes('পেন্ডিং') || q.includes('স্টক')) {
      return {
        reply: '💎 ডায়মন্ড টপআপ ইস্যু সমাধান:\n\n১. সাধারণ অবস্থায় ডায়মন্ড অর্ডার করার ১ থেকে ৫ মিনিটের মধ্যে আইডিতে চলে যায়। সার্ভার জ্যাম থাকলে সর্বোচ্চ ১০ মিনিট লাগতে পারে।\n২. যদি ভুল Player UID দিয়ে থাকেন অথবা ১০ মিনিটের বেশি সময় পার হয়ে যায়, তাহলে এটি অ্যাডমিন দ্বারা ম্যানুয়ালি চেক করতে হবে।\n৩. দ্রুত নিচের বাটনে চাপ দিয়ে অর্ডার নম্বর সহ হোয়াটসঅ্যাপে জানান।',
        needsAdminContact: true,
        adminActionLabel: 'টপআপ ইস্যু নিয়ে WhatsApp-এ কথা বলুন',
        prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, ডায়মন্ড টপআপ সমস্যা: "${rawText.slice(0, 80)}"`,
        category: 'topup',
      };
    }

    return {
      reply: '💎 ডায়মন্ড টপআপ করার সহজ নিয়ম:\n\n১. Shop / Topup পেজে গিয়ে আপনার পছন্দের ডায়মন্ড প্যাকেজটি নির্বাচন করুন।\n২. আপনার সঠিক Free Fire Player ID (UID) দিন।\n৩. ওয়ালেট ব্যালেন্স অথবা বিকাশ/নগদ পেমেন্ট দিয়ে কনফার্ম করুন।\n৪. ১-৫ মিনিটের মধ্যে আপনার একাউন্টে ডায়মন্ড স্বয়ংক্রিয়ভাবে ডেলিভারি হয়ে যাবে। My Orders ট্যাবে গিয়ে অর্ডারের লাইভ স্ট্যাটাস দেখতে পারেন।',
      needsAdminContact: false,
      category: 'topup',
    };
  }

  // 8. Hacker & Cheater Report / হ্যাকার বা চিটার
  if (
    q.includes('hack') ||
    q.includes('হ্যাক') ||
    q.includes('cheater') ||
    q.includes('চিটার') ||
    q.includes('glitch') ||
    q.includes('গ্লিচ') ||
    q.includes('টিমআপ') ||
    q.includes('teamup')
  ) {
    return {
      reply: '⚠️ হ্যাকার ও নিয়মভঙ্গকারীদের বিরুদ্ধে কঠোর ব্যবস্থা:\n\n• আমাদের প্ল্যাটফর্মে হ্যাক, প্যানেল, স্ক্রিপ্ট, এমুলেটর বা টিম-আপ ১০০% নিষিদ্ধ।\n• ম্যাচে কোনো হ্যাকার দেখলে ম্যাচ চলাকালীন বা স্পেক্টেটর স্ক্রিনশট/ভিডিও প্রমাণ সংগ্রহ করুন।\n• My Matches ট্যাবে এভিডেন্স আপলোড করুন অথবা সরাসরি হোয়াটসঅ্যাপে অ্যাডমিনের কাছে প্লেয়ারের নাম ও UID পাঠিয়ে দিন। হ্যাক প্রমাণিত হলে তার অ্যাকাউন্ট চিরতরে ব্যান করা হবে এবং বৈধ খেলোয়াড়দের পুরস্কৃত করা হবে।',
      needsAdminContact: true,
      adminActionLabel: 'হ্যাকার রিপোর্ট WhatsApp-এ পাঠান',
      prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, ম্যাচে হ্যাকার রিপোর্ট করতে চাই: "${rawText.slice(0, 80)}"`,
      category: 'hacker',
    };
  }

  // 9. Account, Ban & Password / অ্যাকাউন্ট, ব্যান ও পাসওয়ার্ড
  if (
    q.includes('ban') ||
    q.includes('ব্যান') ||
    q.includes('লক') ||
    q.includes('lock') ||
    q.includes('password') ||
    q.includes('পাসওয়ার্ড ভুলে') ||
    q.includes('forgot') ||
    q.includes('login') ||
    q.includes('লগইন')
  ) {
    if (q.includes('ব্যান') || q.includes('ban') || q.includes('লক') || q.includes('আনব্যান')) {
      return {
        reply: '🔒 অ্যাকাউন্ট ব্যান বা লক সম্পর্কিত নির্দেশনা:\n\n• সার্ভার সুরক্ষা বা নিয়মভঙ্গের সন্দেহে অ্যাকাউন্ট ব্যান হতে পারে।\n• যদি আপনি নির্দোষ হন বা ভুলবশত ব্যান হয়ে থাকে, তবে শুধুমাত্র ওনার অ্যাডমিনই এটি আনব্যান করতে পারেন।\n• অনুগ্রহ করে নিচের বাটনে চাপ দিয়ে আপনার ইউজারনেম ও ফোন নম্বর সহ হোয়াটসঅ্যাপে অ্যাডমিনের কাছে আবেদন করুন।',
        needsAdminContact: true,
        adminActionLabel: 'আনব্যানের জন্য WhatsApp-এ কথা বলুন',
        prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, আমার অ্যাকাউন্ট ব্যান হয়েছে, দয়া করে আনব্যান বিবেচনা করুন। ইউজারনেম: "${rawText.slice(0, 60)}"`,
        category: 'account',
      };
    }

    return {
      reply: '🔑 লগইন ও পাসওয়ার্ড রিসেট করার নিয়ম:\n\n• পাসওয়ার্ড ভুলে গেলে লগইন পেজে গিয়ে "Forgot Password" বাটনে চাপুন।\n• আপনার একাউন্টের সঠিক ফোন নম্বর বা ইউজারনেম দিন।\n• নির্দেশনা অনুযায়ী নতুন পাসওয়ার্ড সেট করে পুনরায় লগইন করুন।',
      needsAdminContact: false,
      category: 'account',
    };
  }

  // 10. App Download & Update / এপিকে ডাউনলোড
  if (
    q.includes('apk') ||
    q.includes('download') ||
    q.includes('ডাউনলোড') ||
    q.includes('আপডেট') ||
    q.includes('update') ||
    q.includes('ইনস্টল') ||
    q.includes('install')
  ) {
    return {
      reply: '📲 অ্যাপ ডাউনলোড ও আপডেট করার নিয়ম:\n\n• আমাদের অ্যাপের হোম পেজের নিচে "Install App" বা ডাউনলোড বাটনে ক্লিক করে সবসময় লেটেস্ট এপিকে নামাতে পারবেন।\n• এছাড়াও আমাদের অফিসিয়াল টেলিগ্রাম চ্যানেলে সবসময় নতুন ভার্সনের সরাসরি ফাইল পোস্ট করা থাকে। সেখান থেকেও ১-ক্লিকে নামিয়ে নিতে পারেন।',
      needsAdminContact: false,
      category: 'general',
    };
  }

  // 11. Tournament Rules & Restrictions / নিয়মাবলী
  if (
    q.includes('rule') ||
    q.includes('রুলস') ||
    q.includes('নিয়ম') ||
    q.includes('নিষিদ্ধ') ||
    q.includes('gun') ||
    q.includes('গান') ||
    q.includes('চরিত্র') ||
    q.includes('character')
  ) {
    return {
      reply: '📜 টুর্নামেন্টের সাধারণ নিয়মাবলী:\n\n১. কোনো ধরনের হ্যাক, স্ক্রিপ্ট, প্যানেল বা কনফিগ ফাইল ব্যবহার করা সম্পূর্ণ নিষিদ্ধ।\n২. সোলো ম্যাচে টিম-আপ করলে কিল পয়েন্ট ও প্রাইজমানি বাতিল হবে।\n৩. ম্যাচ শুরুর ১০ মিনিট আগে My Matches থেকে রুম আইডি সংগ্রহ করে সঠিক সময়ে কাস্টম রুমে প্রবেশ করতে হবে।\n৪. নির্দিষ্ট ম্যাচের কাস্টম রুলস (গান প্রোপার্টি, ক্যারেক্টার স্কিল) ম্যাচ কার্ডের নিয়মে উল্লেখ থাকে, তা সতর্কভাবে মেনে চলুন।',
      needsAdminContact: false,
      category: 'rules',
    };
  }

  // 12. General fallback - helpful and smart
  return {
    reply: `ধন্যবাদ আপনার প্রশ্নের জন্য! BD ESPORTS MS-এ রুম আইডি, ডিপোজিট, উইথড্র, টুর্নামেন্ট জয়েনিং বা ডায়মন্ড টপআপ সংক্রান্ত যেকোনো বিষয়ে আপনি এখানে সরাসরি প্রশ্ন করতে পারেন।\n\nযদি আপনার বিষয়টি কোনো বিশেষ অ্যাকাউন্ট পরিবর্তন, ম্যানুয়াল রিফান্ড বা অ্যাডমিনের সরাসরি সাহায্যের সাথে সম্পর্কিত হয়, তবে নিচের বাটনে ক্লিক করে WhatsApp-এ অ্যাডমিনের সাথে যোগাযোগ করুন।`,
    needsAdminContact: true,
    adminActionLabel: 'অ্যাডমিনের সাথে WhatsApp-এ কথা বলুন',
    prefilledWhatsAppText: `আসসালামু আলাইকুম অ্যাডমিন, আমার একটি বিষয়ে সাহায্য লাগবে: "${rawText.slice(0, 80)}"`,
    category: 'general',
  };
}

/**
 * Hybrid query: Attempts to reach backend AI chat endpoint (powered by Gemini API),
 * with instant fallback to the offline rule matcher.
 */
export async function querySupportAiBot(userQuery: string, adminPhone?: string): Promise<AiBotReply> {
  const trimmed = userQuery.trim();
  if (!trimmed) {
    return {
      reply: 'দয়া করে আপনার প্রশ্নটি লিখুন। আমি আপনাকে সাহায্য করতে প্রস্তুত!',
      needsAdminContact: false,
    };
  }

  // Attempt backend AI route
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500); // 3.5s timeout for fast responsiveness

    const apiUrl = `${getBaseApiUrl()}/api/support/ai-chat`;
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: trimmed }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      if (data && data.reply && typeof data.reply === 'string') {
        return {
          reply: data.reply,
          needsAdminContact: Boolean(data.needsAdminContact),
          adminActionLabel: data.adminActionLabel || 'অ্যাডমিনের সাথে WhatsApp-এ কথা বলুন',
          prefilledWhatsAppText: data.prefilledWhatsAppText || `আসসালামু আলাইকুম অ্যাডমিন, আমার সহায়তা প্রয়োজন: "${trimmed.slice(0, 80)}"`,
          category: data.category || 'general',
        };
      }
    }
  } catch (err) {
    // Graceful fallback to local knowledge engine
  }

  // Instant local knowledge fallback
  return resolveLocalSupportQuery(trimmed);
}
