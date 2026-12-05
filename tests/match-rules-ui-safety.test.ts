/**
 * BD ESPORTS MS — PHASE B1-R4-R1
 * FOCUSED TOURNAMENT RULES UI SAFETY & PLACEHOLDER GUARD TESTS
 *
 * Strictly in-memory / SSR static render tests.
 * Zero network calls (never touches localhost:3000) and zero disk/DB writes.
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  RULE_CATEGORY_KEYS,
  DEFAULT_CATEGORY_RULES,
  getMatchCategoryRuleKey,
  getRulesForCategory,
  getEffectiveRulesForMatch,
  isUnconfiguredRulePlaceholder,
  sanitizeCustomRulesInput,
  buildUpdatedCategoryRulesMap,
} from '../src/data/tournamentRulesData';
import { MatchDetailsScreen } from '../src/components/MatchDetailsScreen';
import { RulesModal } from '../src/components/RulesModal';
import { GUEST_USER } from '../src/data/mockData';
import type { AppSettings, Match } from '../src/types';

function makeSampleMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: 'match-ui-safety-1',
    title: 'Bermuda Solo Test Match',
    category: 'br_solo',
    categoryLabel: 'BR SOLO MATCH',
    entryType: 'Solo',
    scheduleTime: 'Tomorrow 09:00 PM',
    winPrize: 100,
    entryFee: 20,
    perKill: 10,
    map: 'Bermuda',
    version: 'MOBILE',
    totalSlots: 48,
    joinedPlayers: [],
    status: 'upcoming',
    ...overrides,
  };
}

function makeBaseSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    bkashNumber: '',
    nagadNumber: '',
    rocketNumber: '',
    telegramLink: '',
    apkDownloadUrl: '',
    noticeText: '',
    adminPin: '',
    ...overrides,
  };
}

function runTests() {
  let passed = 0;

  // 1. Placeholder Detection & Precedence Guards
  {
    assert.strictEqual(RULE_CATEGORY_KEYS.length, 7);
    for (const key of RULE_CATEGORY_KEYS) {
      assert.strictEqual(
        isUnconfiguredRulePlaceholder(DEFAULT_CATEGORY_RULES[key]),
        true,
        `Default placeholder for ${key} must be detected as placeholder`
      );
    }
    assert.strictEqual(isUnconfiguredRulePlaceholder(''), true);
    assert.strictEqual(isUnconfiguredRulePlaceholder('   \n  '), true);
    assert.strictEqual(isUnconfiguredRulePlaceholder(null), true);
    assert.strictEqual(isUnconfiguredRulePlaceholder('⚠️ কাস্টমাইজড ক্যাটাগরি রুলস'), false);
    assert.strictEqual(isUnconfiguredRulePlaceholder('✅ হ্যাক বা টিমআপ সম্পূর্ণ নিষিদ্ধ।'), false);
    assert.strictEqual(getMatchCategoryRuleKey({ category: 'lw_head_host' }), 'BR Survival');

    // Stale saved placeholder in settings/match must not bypass isPlaceholder guard
    const staleMatch = makeSampleMatch({
      customRules: DEFAULT_CATEGORY_RULES['Solo FullMap'],
    });
    const staleSettings = makeBaseSettings({
      customRulesByMatch: { [staleMatch.id]: DEFAULT_CATEGORY_RULES['Solo FullMap'] },
      customRulesByCategory: { 'Solo FullMap': DEFAULT_CATEGORY_RULES['Solo FullMap'] },
    });
    const staleEffective = getEffectiveRulesForMatch(staleMatch, staleSettings);
    assert.strictEqual(staleEffective.isPlaceholder, true);
    assert.strictEqual(staleEffective.isMatchCustom, false);
    assert.strictEqual(staleEffective.isCategoryCustom, false);

    const staleCat = getRulesForCategory('Solo FullMap', staleSettings);
    assert.strictEqual(staleCat.isPlaceholder, true);
    assert.strictEqual(staleCat.isCustom, false);

    // Valid four-tier precedence still holds
    const validMatch = makeSampleMatch();
    const catOnlySettings = makeBaseSettings({
      customRulesByCategory: { 'Solo FullMap': '✅ ক্যাটাগরি ভ্যালিড রুলস' },
    });
    const rCat = getEffectiveRulesForMatch(validMatch, catOnlySettings);
    assert.strictEqual(rCat.isPlaceholder, false);
    assert.strictEqual(rCat.isCategoryCustom, true);
    assert.strictEqual(rCat.rules, '✅ ক্যাটাগরি ভ্যালিড রুলস');

    const matchBySettings = getEffectiveRulesForMatch(validMatch, {
      ...catOnlySettings,
      customRulesByMatch: { [validMatch.id]: '🎯 ম্যাচ সেটিংস রুলস' },
    });
    assert.strictEqual(matchBySettings.isPlaceholder, false);
    assert.strictEqual(matchBySettings.isMatchCustom, true);
    assert.strictEqual(matchBySettings.rules, '🎯 ম্যাচ সেটিংস রুলস');

    const directMatch = getEffectiveRulesForMatch(
      { ...validMatch, customRules: '🔥 সরাসরি ম্যাচ রুলস' },
      {
        ...catOnlySettings,
        customRulesByMatch: { [validMatch.id]: '🎯 ম্যাচ সেটিংস রুলস' },
      }
    );
    assert.strictEqual(directMatch.isPlaceholder, false);
    assert.strictEqual(directMatch.isMatchCustom, true);
    assert.strictEqual(directMatch.rules, '🔥 সরাসরি ম্যাচ রুলস');

    passed++;
    console.log('✓ Test 1 passed: Placeholder detection & 4-tier precedence verified');
  }

  // 2. MatchDetailsScreen UI Guard: Unconfigured vs Valid Custom Rules
  {
    const unconfiguredMatch = makeSampleMatch();
    const emptySettings = makeBaseSettings();
    const htmlUnconfigured = renderToStaticMarkup(
      React.createElement(MatchDetailsScreen, {
        match: unconfiguredMatch,
        user: GUEST_USER,
        allMatches: [unconfiguredMatch],
        settings: emptySettings,
        onBack: () => {},
        onJoinMatch: () => {},
      })
    );

    assert(
      htmlUnconfigured.includes('data-testid="unconfigured-rules-notice"'),
      'MatchDetailsScreen must render unconfigured Bengali notice when rules are missing'
    );
    assert(
      htmlUnconfigured.includes('অফিসিয়াল টুর্নামেন্ট রুলস এখনো অ্যাডমিন কর্তৃক কনফিগার করা হয়নি'),
      'MatchDetailsScreen must clearly inform player that Admin has not configured rules'
    );
    assert(
      htmlUnconfigured.includes('রুলস সেট করা হয়নি'),
      'MatchDetailsScreen badge must show unconfigured status'
    );
    assert(
      !htmlUnconfigured.includes('Unconfigured Placeholder'),
      'MatchDetailsScreen must never leak raw placeholder text into player rules list'
    );
    assert(
      !htmlUnconfigured.includes('Solo FullMap Rules'),
      'MatchDetailsScreen must not display category Rules badge when rules are unconfigured'
    );

    // Valid category rules rendered normally
    const catConfiguredHtml = renderToStaticMarkup(
      React.createElement(MatchDetailsScreen, {
        match: unconfiguredMatch,
        user: GUEST_USER,
        allMatches: [unconfiguredMatch],
        settings: makeBaseSettings({
          customRulesByCategory: {
            'Solo FullMap': '✅ লেভেল ৪০+ আইডি লাগবে।\n🚫 টিমআপ করলে ব্যান হবে।',
          },
        }),
        onBack: () => {},
        onJoinMatch: () => {},
      })
    );
    assert(!catConfiguredHtml.includes('unconfigured-rules-notice'));
    assert(catConfiguredHtml.includes('লেভেল ৪০+ আইডি লাগবে।'));
    assert(catConfiguredHtml.includes('টিমআপ করলে ব্যান হবে।'));
    assert(catConfiguredHtml.includes('Solo FullMap Rules'));

    // Valid match-specific rules rendered normally
    const matchConfigured = makeSampleMatch({
      customRules: '🔥 শুধুমাত্র শর্টগান চ্যালেঞ্জ রুলস।',
    });
    const matchConfiguredHtml = renderToStaticMarkup(
      React.createElement(MatchDetailsScreen, {
        match: matchConfigured,
        user: GUEST_USER,
        allMatches: [matchConfigured],
        settings: emptySettings,
        onBack: () => {},
        onJoinMatch: () => {},
      })
    );
    assert(!matchConfiguredHtml.includes('unconfigured-rules-notice'));
    assert(matchConfiguredHtml.includes('শুধুমাত্র শর্টগান চ্যালেঞ্জ রুলস।'));
    assert(matchConfiguredHtml.includes('ম্যাচ স্পেশাল রুলস'));

    passed++;
    console.log('✓ Test 2 passed: MatchDetailsScreen UI guard & valid rules verified');
  }

  // 3. RulesModal UI Guard: No Agreement Action for Unconfigured Rules; Agreement Preserved for Valid Rules
  {
    const unconfiguredMatch = makeSampleMatch();
    const emptySettings = makeBaseSettings();

    // Unconfigured category tab (no selectedMatch)
    const modalCatUnconfigured = renderToStaticMarkup(
      React.createElement(RulesModal, {
        onClose: () => {},
        settings: emptySettings,
      })
    );
    assert(modalCatUnconfigured.includes('data-testid="rules-modal-unconfigured-notice"'));
    assert(!modalCatUnconfigured.includes('I AGREE & UNDERSTAND'));
    assert(!modalCatUnconfigured.includes('সকল নিয়ম মেনে খেলাই টুর্নামেন্টের প্রধান শর্ত'));
    assert(!modalCatUnconfigured.includes('Unconfigured Placeholder'));
    assert(modalCatUnconfigured.includes('বন্ধ করুন (Close)'));

    // Unconfigured match mode
    const modalMatchUnconfigured = renderToStaticMarkup(
      React.createElement(RulesModal, {
        onClose: () => {},
        settings: emptySettings,
        selectedMatch: unconfiguredMatch,
        allMatches: [unconfiguredMatch],
      })
    );
    assert(modalMatchUnconfigured.includes('data-testid="rules-modal-unconfigured-notice"'));
    assert(!modalMatchUnconfigured.includes('I AGREE & UNDERSTAND'));
    assert(!modalMatchUnconfigured.includes('Unconfigured Placeholder'));
    assert(modalMatchUnconfigured.includes('বন্ধ করুন (Close)'));

    // Valid configured rules -> agreement button MUST be preserved
    const modalConfigured = renderToStaticMarkup(
      React.createElement(RulesModal, {
        onClose: () => {},
        settings: makeBaseSettings({
          customRulesByCategory: {
            'Solo FullMap': '✅ ম্যাচ শুরুর ১০ মিনিট আগে রুম আইডি দেওয়া হবে।\n🚫 হ্যাক সম্পূর্ণ নিষিদ্ধ।',
          },
        }),
        selectedMatch: unconfiguredMatch,
        allMatches: [unconfiguredMatch],
      })
    );
    assert(!modalConfigured.includes('rules-modal-unconfigured-notice'));
    assert(modalConfigured.includes('I AGREE &amp; UNDERSTAND'));
    assert(modalConfigured.includes('সকল নিয়ম মেনে খেলাই টুর্নামেন্টের প্রধান শর্ত'));
    assert(modalConfigured.includes('ম্যাচ শুরুর ১০ মিনিট আগে রুম আইডি দেওয়া হবে।'));
    assert(modalConfigured.includes('2 টি ধারা'));

    // Valid configured category tab (without selectedMatch) -> agreement button MUST be preserved
    const modalCategoryConfigured = renderToStaticMarkup(
      React.createElement(RulesModal, {
        onClose: () => {},
        settings: makeBaseSettings({
          customRulesByCategory: {
            'Solo FullMap': '✅ সোলো ফুলম্যাপ আসল রুলস।',
          },
        }),
      })
    );
    assert(!modalCategoryConfigured.includes('rules-modal-unconfigured-notice'));
    assert(modalCategoryConfigured.includes('I AGREE &amp; UNDERSTAND'));
    assert(modalCategoryConfigured.includes('সোলো ফুলম্যাপ আসল রুলস।'));

    passed++;
    console.log('✓ Test 3 passed: RulesModal hides agreement for unconfigured rules & preserves valid agreement');
  }

  // 4. Admin Empty-Save, Placeholder Rejection, & Isolation Guarantees
  {
    const existing = {
      'Solo FullMap': '✅ আগের সোলো রুলস',
      'CS 4v4': '✅ সিএস ৪ভি৪ রুলস',
      'Bonus Match': '✅ বোনাস ম্যাচ রুলস',
    };

    // Empty save removes ONLY the targeted category without touching other categories
    const removedRes = buildUpdatedCategoryRulesMap(existing, 'Solo FullMap', '   ');
    assert.strictEqual(removedRes.action, 'removed');
    assert.strictEqual('Solo FullMap' in removedRes.nextRulesByCategory, false);
    assert.strictEqual(removedRes.nextRulesByCategory['CS 4v4'], '✅ সিএস ৪ভি৪ রুলস');
    assert.strictEqual(removedRes.nextRulesByCategory['Bonus Match'], '✅ বোনাস ম্যাচ রুলস');

    // Placeholder save is rejected and does NOT overwrite or delete existing entries
    const rejectedRes = buildUpdatedCategoryRulesMap(
      existing,
      'Solo FullMap',
      DEFAULT_CATEGORY_RULES['Solo FullMap']
    );
    assert.strictEqual(rejectedRes.action, 'rejected_placeholder');
    assert.strictEqual(rejectedRes.nextRulesByCategory['Solo FullMap'], '✅ আগের সোলো রুলস');
    assert.strictEqual(rejectedRes.nextRulesByCategory['CS 4v4'], '✅ সিএস ৪ভি৪ রুলস');

    // Valid save updates ONLY the targeted category
    const savedRes = buildUpdatedCategoryRulesMap(existing, 'Duo FullMap', '  ✅ ডুও নতুন রুলস  ');
    assert.strictEqual(savedRes.action, 'saved');
    assert.strictEqual(savedRes.nextRulesByCategory['Duo FullMap'], '✅ ডুও নতুন রুলস');
    assert.strictEqual(savedRes.nextRulesByCategory['CS 4v4'], '✅ সিএস ৪ভি৪ রুলস');

    // sanitizeCustomRulesInput strips placeholders & blanks
    assert.strictEqual(sanitizeCustomRulesInput(DEFAULT_CATEGORY_RULES['CS 4v4']), null);
    assert.strictEqual(sanitizeCustomRulesInput('   '), null);
    assert.strictEqual(sanitizeCustomRulesInput('  ✅ ভ্যালিড ম্যাচ রুলস  '), '✅ ভ্যালিড ম্যাচ রুলস');

    // Verify AdminPanel.tsx no longer imports DEFAULT_CATEGORY_RULES or uses misleading labels
    const adminSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AdminPanel.tsx'),
      'utf8'
    );
    assert(!adminSrc.includes('DEFAULT_CATEGORY_RULES'), 'AdminPanel must not import or use DEFAULT_CATEGORY_RULES');
    assert(!adminSrc.includes('অরিজিনাল ভিডিও রুলস'), 'AdminPanel must not display misleading original video rule labels');
    assert(!adminSrc.includes('ভিডিও ক্যাটাগরি রুলস'), 'AdminPanel must not claim video category rules');
    assert(!adminSrc.includes('ভিডিও কোয়ালিটি'), 'AdminPanel must not label templates as video quality');

    passed++;
    console.log('✓ Test 4 passed: Admin empty-save removal, placeholder rejection & AdminPanel static guards verified');
  }

  console.log(`\n=== ALL ${passed} TOURNAMENT RULES UI SAFETY TEST GROUPS PASSED ===`);
}

runTests();
