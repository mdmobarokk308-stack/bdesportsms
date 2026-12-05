# AGENTS & GEMINI STRICT PROJECT RULES (BD ESPORTS MS)

## 🚨 MANDATORY DIRECTIVES FOR ANY AI AGENT / GEMINI MODEL WORKING ON THIS APP

This project is a live esports tournament management platform (**BD Esports MS**). All AI models (including Gemini) **MUST** strictly follow the directives below without exception.

---

### 1. 🔒 STRICT DATA LOCKING & NO AUTO-DELETIONS OR RESETS
- **NO Automatic Changes**: NEVER automatically add, edit, modify, or delete matches, transactions, users, banners, or settings.
- **NO Automatic Filtering/Removal**: NEVER filter out, hide, or delete matches created by the Admin. All data saved in `data/db.json` and `data/db.backup.json` must be preserved.
- **Immediate Disk Lock**: Whenever the user or Admin adds, edits, or deletes a match, transaction, banner, or setting, save it immediately to disk and back it up.
- **No Resetting Database**: NEVER overwrite or reset `data/db.json` with sample/dummy data or default values unless explicitly instructed by the user.

---

### 2. 🎨 EXCELLENCE IN DESIGN, COLORFUL UI & PROPORTIONAL LAYOUTS
- **Vibrant Esports Aesthetics**: Maintain rich, premium esports styling with balanced dark contrast, vibrant gaming accents (amber, emerald, neon cyan, gold, crimson), and crisp typography.
- **Proportional UI Spacing**: Ensure all cards, buttons, badges, and modals have balanced, professional padding, smooth rounded corners, and proper alignment on mobile devices.
- **No Over-engineering / No Unsolicited Menus**: Do NOT add unnecessary tabs, popups, or random floating elements unless explicitly requested.

---

### 3. 🎯 STRICT USER INTENT & SCOPE DISCIPLINE
- **Do ONLY What Is Requested**: Build or change **ONLY** what the user explicitly asked for in their prompt. Nothing more, nothing less.
- **Propose Before Implementing Extra Features**: If you think of a useful feature, optimization, or improvement:
  1. **DO NOT** write code for it immediately.
  2. Explain the suggestion clearly to the user in chat first.
  3. **WAIT** for the user's explicit approval before implementing it.

---

### 4. 🇧🇩 বাংলা মূল নির্দেশাবলী (Bangla Strict Guidelines)
1. **ডাটা ও ম্যাচ নিরাপদ রাখা**: এডমিন বা ইউজারের তৈরি করা কোনো ম্যাচ, ইউজার বা লেনদেনের ডাটা কখনো স্বয়ংক্রিয়ভাবে মুছে ফেলা বা পরিবর্তন করা যাবে না।
2. **ডিজাইন ও কালারমান সঠিক রাখা**: অ্যাপের প্রিমিয়াম গেমিং লুক, উজ্জ্বল আইকন ও রেসপন্সিভ লেআউট সবসময় প্রফেশনাল ও নিখুঁত রাখতে হবে।
3. **ইউজারের নির্দেশ মেনে চলা**: ইউজার যা পরিবর্তন করতে বলবেন শুধুমাত্র সেটাই করতে হবে। নিজ থেকে উল্টাপাল্টা কিছু যুক্ত করা বা কোড নষ্ট করা সম্পূর্ণ নিষেধ।
4. **পরামর্শ দেওয়ার নিয়ম**: নতুন ফিচার যুক্ত করতে চাইলে আগে চ্যাটে ইউজারকে বুঝিয়ে সম্মতি নিতে হবে।

---

**By order of the App Owner. These rules are permanently binding for all AI models working in this project.**
