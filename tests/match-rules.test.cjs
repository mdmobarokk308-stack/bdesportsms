const fs = require('fs');
const path = require('path');
const assert = require('assert');

// Test match rules engine logic directly
const {
  RULE_CATEGORY_KEYS,
  DEFAULT_CATEGORY_RULES,
  getMatchCategoryRuleKey,
  getEffectiveRulesForMatch,
  getRulesForCategory,
} = require('../src/data/tournamentRulesData.ts');

console.log('=== BD ESPORTS MS: MATCH RULES ENGINE & CUSTOMIZATION TEST SUITE ===');

// Test 1: Category video rules completeness
console.log('▶ TEST 1: Default Video Rules Completeness...');
assert.strictEqual(RULE_CATEGORY_KEYS.length, 7, 'Must have 7 rule categories');
for (const key of RULE_CATEGORY_KEYS) {
  assert(typeof DEFAULT_CATEGORY_RULES[key] === 'string', `Rule for ${key} must exist`);
  assert(DEFAULT_CATEGORY_RULES[key].length > 10, `Rule for ${key} must not be empty`);
}
console.log('  -> PASS: All 7 default tournament video rules are intact and high quality');

// Test 2: Category key detection
console.log('▶ TEST 2: Match Category Rule Key Matching...');
assert.strictEqual(getMatchCategoryRuleKey({ category: 'br_survival' }), 'BR Survival');
assert.strictEqual(getMatchCategoryRuleKey({ title: 'Solo Survival Mode' }), 'BR Survival');
assert.strictEqual(getMatchCategoryRuleKey({ category: 'lone_wolf' }), 'LoneWolf 2v2');
assert.strictEqual(getMatchCategoryRuleKey({ category: 'clash_squad' }), 'CS 4v4');
assert.strictEqual(getMatchCategoryRuleKey({ title: 'Bonus Solo Match' }), 'Bonus Match');
assert.strictEqual(getMatchCategoryRuleKey({ category: 'br_solo', entryType: 'Solo' }), 'Solo FullMap');
assert.strictEqual(getMatchCategoryRuleKey({ category: 'br_match', entryType: 'Duo' }), 'Duo FullMap');
console.log('  -> PASS: Match category rule key matches correctly');

// Test 3: Effective rules priority hierarchy
console.log('▶ TEST 3: Effective Rules Priority Resolution...');
const testMatch = {
  id: 'match-test-101',
  title: 'Test Solo Match',
  category: 'br_solo',
  entryType: 'Solo',
};

// 3a. When no custom rules exist -> returns default video rules
const resDefault = getEffectiveRulesForMatch(testMatch, {});
assert.strictEqual(resDefault.isMatchCustom, false);
assert.strictEqual(resDefault.rules, DEFAULT_CATEGORY_RULES['Solo FullMap']);

// 3b. When category default is customized in settings
const resCatCustom = getEffectiveRulesForMatch(testMatch, {
  customRulesByCategory: { 'Solo FullMap': '⚠️ কাস্টমাইজড ক্যাটাগরি রুলস' },
});
assert.strictEqual(resCatCustom.isMatchCustom, false);
assert.strictEqual(resCatCustom.isCategoryCustom, true);
assert.strictEqual(resCatCustom.rules, '⚠️ কাস্টমাইজড ক্যাটাগরি রুলস');

// 3c. When settings has match-specific rule
const resMatchSettings = getEffectiveRulesForMatch(testMatch, {
  customRulesByMatch: { 'match-test-101': '🎯 সেটিংসের ম্যাচ রুলস' },
});
assert.strictEqual(resMatchSettings.isMatchCustom, true);
assert.strictEqual(resMatchSettings.rules, '🎯 সেটিংসের ম্যাচ রুলস');

// 3d. When match object itself has customRules (highest priority)
const resDirectMatch = getEffectiveRulesForMatch(
  { ...testMatch, customRules: '🔥 ম্যাচ অবজেক্টের সরাসরি কাস্টম রুলস' },
  {
    customRulesByMatch: { 'match-test-101': 'সেটিংসের রুলস' },
    customRulesByCategory: { 'Solo FullMap': 'ক্যাটাগরি রুলস' },
  }
);
assert.strictEqual(resDirectMatch.isMatchCustom, true);
assert.strictEqual(resDirectMatch.rules, '🔥 ম্যাচ অবজেক্টের সরাসরি কাস্টম রুলস');
console.log('  -> PASS: Priority hierarchy (Match direct > Settings by match > Settings by category > Video default) verified 100%');

console.log('=== ALL MATCH RULES UNIT TESTS PASSED SUCCESSFULLY! ===');
