/**
 * BD ESPORTS MS — PHASE B1-R7
 * DEFAULT NOTICE & BANNER DATA PARITY TEST
 *
 * Strictly read-only inspection against server.ts and src/data/mockData.ts.
 * Zero network calls, zero live server contact, and zero database writes.
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { DEFAULT_APP_NOTICE, DEFAULT_BANNERS } from '../src/data/mockData';

function extractObjectLiteralFromServer(serverSrc: string, anchor: string): unknown {
  const anchorIdx = serverSrc.indexOf(anchor);
  assert(anchorIdx !== -1, `Could not locate "${anchor}" inside server.ts`);

  const startIdx = serverSrc.indexOf(anchor.endsWith('[') ? '[' : '{', anchorIdx);
  assert(startIdx !== -1, `Could not locate opening delimiter for "${anchor}"`);

  const openChar = serverSrc[startIdx];
  const closeChar = openChar === '[' ? ']' : '}';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let escaped = false;

  for (let i = startIdx; i < serverSrc.length; i++) {
    const ch = serverSrc[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inBacktick) {
      if (ch === '`') inBacktick = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inBacktick = true;
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        const literal = serverSrc.slice(startIdx, i + 1);
        return JSON.parse(JSON.stringify(vm.runInNewContext(`(${literal})`)));
      }
    }
  }

  throw new Error(`Unterminated literal for "${anchor}"`);
}

function runParityTests() {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const serverSrc = fs.readFileSync(serverPath, 'utf8');

  const defaultDataIdx = serverSrc.indexOf('const defaultData: DBData = {');
  assert(defaultDataIdx !== -1, 'server.ts must define defaultData');
  const defaultDataSlice = serverSrc.slice(defaultDataIdx, defaultDataIdx + 12000);

  const serverNotice = extractObjectLiteralFromServer(defaultDataSlice, 'notice: {') as typeof DEFAULT_APP_NOTICE;
  const serverBanners = extractObjectLiteralFromServer(defaultDataSlice, 'banners: [') as typeof DEFAULT_BANNERS;

  // 1. Exact Notice Parity
  assert.strictEqual(DEFAULT_APP_NOTICE.enabled, serverNotice.enabled, 'Notice enabled flag must match server.ts');
  assert.strictEqual(DEFAULT_APP_NOTICE.title, serverNotice.title, 'Notice title must match server.ts');
  assert.strictEqual(
    DEFAULT_APP_NOTICE.content.length,
    serverNotice.content.length,
    'Notice content line count must match server.ts'
  );
  assert.deepStrictEqual(DEFAULT_APP_NOTICE, serverNotice, 'DEFAULT_APP_NOTICE must strictly equal server defaultData.notice');
  console.log('✓ Test 1 passed: DEFAULT_APP_NOTICE matches server.ts defaultData.notice exactly');

  // 2. Exact Banner Array Parity (count, order, IDs, URLs, gradients, action fields, active flags)
  assert.strictEqual(DEFAULT_BANNERS.length, serverBanners.length, 'Banner count must match server.ts');
  for (let i = 0; i < serverBanners.length; i++) {
    assert.deepStrictEqual(
      DEFAULT_BANNERS[i],
      serverBanners[i],
      `Banner at index ${i} (${serverBanners[i]?.id}) must strictly match server.ts`
    );
  }
  assert.deepStrictEqual(DEFAULT_BANNERS, serverBanners, 'DEFAULT_BANNERS must strictly equal server defaultData.banners');
  console.log('✓ Test 2 passed: DEFAULT_BANNERS matches server.ts defaultData.banners (all 4 slides, order, and fields)');

  console.log('\n=== ALL 2 NOTICE & BANNER PARITY TEST GROUPS PASSED ===');
}

runParityTests();
