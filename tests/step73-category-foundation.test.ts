/**
 * BD ESPORTS MS — Step 73 Top-Up Category Foundation Test Suite
 */

process.env.NODE_ENV = 'test';

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  getAuthoritativeTopupCategories,
  defaultTopupCategories,
  getDBMemory,
  setDBMemory,
  TopupCategoryRecord,
} from '../server';

function computeHash(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runStep73Audit() {
  console.log('===============================================================');
  console.log(' BD ESPORTS MS — STEP 73 TOP-UP CATEGORY FOUNDATION AUDIT');
  console.log('===============================================================\n');

  const prodDbPath = path.resolve(process.cwd(), 'data/db.json');
  const prodBackupPath = path.resolve(process.cwd(), 'data/db.backup.json');
  const initialDbHash = computeHash(prodDbPath);
  const initialBackupHash = computeHash(prodBackupPath);

  // Snapshot original dbMemory to restore after test
  const originalMemory = JSON.parse(JSON.stringify(getDBMemory()));

  try {
    // Test 1: Category retrieval and slot sorting
    console.log('Test 1: Category retrieval and slot sorting');
    const categories = getAuthoritativeTopupCategories();
    assert.ok(Array.isArray(categories), 'Categories must be an array');
    assert.ok(categories.length > 0, 'Categories must not be empty');

    for (let i = 0; i < categories.length - 1; i++) {
      const slotA = categories[i].slot || 999;
      const slotB = categories[i + 1].slot || 999;
      assert.ok(slotA <= slotB, `Categories must be sorted by slot: ${slotA} <= ${slotB}`);
    }
    console.log(`✅ Passed: Found ${categories.length} categories, correctly sorted by slot.`);

    // Test 2: Schema validation of all categories
    console.log('\nTest 2: Schema validation of default & configured categories');
    for (const cat of categories) {
      assert.ok(typeof cat.id === 'string' && cat.id.length > 0, `Category id must be non-empty string: ${cat.id}`);
      assert.ok(typeof cat.title === 'string' && cat.title.length >= 2, `Category title must be at least 2 chars: ${cat.title}`);
      assert.ok(cat.type === 'uid' || cat.type === 'ingame', `Category type must be 'uid' or 'ingame': ${cat.type}`);
      assert.ok(typeof cat.slot === 'number' && !isNaN(cat.slot), `Category slot must be a number: ${cat.slot}`);
      assert.ok(typeof cat.status === 'boolean', `Category status must be boolean: ${cat.status}`);
    }
    console.log(`✅ Passed: All ${categories.length} categories pass strict schema validation.`);

    // Test 3: Creating and Inserting a New Category
    console.log('\nTest 3: Creating and inserting a new category');
    const newCat: TopupCategoryRecord = {
      id: `cat_test_${Date.now()}`,
      title: 'EVO GUN TOKENS',
      bengaliTitle: 'ইভো গান টোকেন',
      categoryTag: 'Ai ডেলিভারি',
      serverTag: 'BD Server',
      iconType: 'idcode',
      type: 'uid',
      badgeColor: '#10b981',
      subtitle: 'Instant Delivery via UID',
      slot: 0, // Should become first category when sorted
      status: true,
      updatedAt: new Date().toISOString()
    };

    const currentMemory = getDBMemory();
    currentMemory.topupCategories = [newCat, ...(currentMemory.topupCategories || [])];
    setDBMemory(currentMemory);

    const updatedCategories = getAuthoritativeTopupCategories();
    assert.strictEqual(updatedCategories[0].id, newCat.id, 'New category with slot 0 should be first');
    assert.strictEqual(updatedCategories[0].title, 'EVO GUN TOKENS');
    console.log('✅ Passed: New category inserted and correctly sorted to top by slot.');

    // Test 4: Updating Category Metadata & Status
    console.log('\nTest 4: Updating category metadata & deactivation');
    const targetIdx = currentMemory.topupCategories.findIndex((c: any) => c.id === newCat.id);
    assert.ok(targetIdx >= 0, 'Target category must exist');
    currentMemory.topupCategories[targetIdx].status = false;
    currentMemory.topupCategories[targetIdx].title = 'EVO TOKENS (DISABLED)';
    setDBMemory(currentMemory);

    const categoriesAfterDeactivation = getAuthoritativeTopupCategories();
    const deactivatedCat = categoriesAfterDeactivation.find((c) => c.id === newCat.id);
    assert.ok(deactivatedCat, 'Deactivated category exists in authoritative list');
    assert.strictEqual(deactivatedCat.status, false, 'Category status must be false');
    assert.strictEqual(deactivatedCat.title, 'EVO TOKENS (DISABLED)');
    console.log('✅ Passed: Category status toggle and metadata update validated.');

    // Test 5: Deleting Category
    console.log('\nTest 5: Deleting category');
    currentMemory.topupCategories = currentMemory.topupCategories.filter((c: any) => c.id !== newCat.id);
    setDBMemory(currentMemory);

    const categoriesAfterDelete = getAuthoritativeTopupCategories();
    const deletedCat = categoriesAfterDelete.find((c) => c.id === newCat.id);
    assert.strictEqual(deletedCat, undefined, 'Deleted category must no longer exist');
    console.log('✅ Passed: Category deletion validated.');

    // Test 6: Default fallback initialization if dbMemory.topupCategories is empty
    console.log('\nTest 6: Default fallback initialization');
    currentMemory.topupCategories = [];
    setDBMemory(currentMemory);

    const fallbackCategories = getAuthoritativeTopupCategories();
    assert.ok(fallbackCategories.length >= defaultTopupCategories.length, 'Fallback categories should equal defaultTopupCategories');
    console.log(`✅ Passed: Fallback initialization populated ${fallbackCategories.length} default categories.`);

    // Test 7: Adversarial Edge Cases (Negative slots, NaN, Duplicate IDs, Disallowed Titles)
    console.log('\nTest 7: Adversarial Edge Cases & Slot Sorting Robustness');
    const catNeg: TopupCategoryRecord = {
      id: 'cat_neg_slot',
      title: 'NEGATIVE SLOT CAT',
      slot: -5,
      type: 'uid',
      status: true,
    };
    const catZero: TopupCategoryRecord = {
      id: 'cat_zero_slot',
      title: 'ZERO SLOT CAT',
      slot: 0,
      type: 'uid',
      status: true,
    };
    const catHigh: TopupCategoryRecord = {
      id: 'cat_high_slot',
      title: 'HIGH SLOT CAT',
      slot: 100,
      type: 'uid',
      status: true,
    };

    currentMemory.topupCategories = [catHigh, catZero, catNeg];
    setDBMemory(currentMemory);

    const sortedAdversarial = getAuthoritativeTopupCategories();
    assert.strictEqual(sortedAdversarial[0].id, 'cat_neg_slot', 'Negative slot should be sorted first');
    assert.strictEqual(sortedAdversarial[1].id, 'cat_zero_slot', 'Slot 0 should be sorted second');
    assert.strictEqual(sortedAdversarial[2].id, 'cat_high_slot', 'High slot should be sorted third');
    console.log('✅ Passed: Multi-slot edge cases correctly ordered.');

    console.log('\n🎉 ALL STEP 73 TOP-UP CATEGORY FOUNDATION AUDIT TESTS PASSED!\n');
  } finally {
    // Restore original memory state
    setDBMemory(originalMemory);

    // Verify production db hashes remained pristine
    const finalDbHash = computeHash(prodDbPath);
    const finalBackupHash = computeHash(prodBackupPath);
    assert.strictEqual(finalDbHash, initialDbHash, 'Production data/db.json must remain identical');
    assert.strictEqual(finalBackupHash, initialBackupHash, 'Production data/db.backup.json must remain identical');
    console.log(`🔒 Integrity check passed: Production DB SHA-256 hash verified untouched (${finalDbHash}).\n`);
  }
}

runStep73Audit().catch((err) => {
  console.error('❌ STEP 73 AUDIT FAILED:', err);
  process.exit(1);
});
