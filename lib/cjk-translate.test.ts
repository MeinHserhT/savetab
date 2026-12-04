import test from 'node:test';
import assert from 'node:assert/strict';
import {
  containsCJK,
  detectCJKScriptKind,
  MAX_TRANSLATE_BATCH_SIZE,
  normalizeCJKDialectPhrases,
  normalizeTranslateTargetLang,
  sanitizeTranslatedTitle,
  shouldTranslateCJKTitle,
} from './cjk-translate';
import { createCJKTranslator } from './cjk-translate-server';
import type { SafeFetchResult } from './safe-fetch';

test('shouldTranslateCJKTitle requires >= 50% CJK letters and >= 2 CJK characters', () => {
  assert.equal(shouldTranslateCJKTitle('Học tiếng Nhật: ありがとう nghĩa là gì'), false);
  assert.equal(shouldTranslateCJKTitle('Learn 日本語 in 30 days'), false);
  assert.equal(shouldTranslateCJKTitle('點解佢哋唔返工？ - Cantonese Vlog'), false);
  assert.equal(shouldTranslateCJKTitle('Tối ưu hóa React 19 và Next.js App Router'), false);
  assert.equal(shouldTranslateCJKTitle('中'), false);
  assert.equal(shouldTranslateCJKTitle('A中'), false);
  assert.equal(shouldTranslateCJKTitle(''), false);

  assert.equal(shouldTranslateCJKTitle('日本語'), true);
  assert.equal(shouldTranslateCJKTitle('React 19 チュートリアル入門'), true);
  assert.equal(shouldTranslateCJKTitle('Next.js 15 新機能まとめ'), true);
  assert.equal(shouldTranslateCJKTitle('【2025】Rust 入門講座'), true);
  assert.equal(shouldTranslateCJKTitle('부산 사투리 억수로 재밌네'), true);
  assert.equal(shouldTranslateCJKTitle('點解佢哋唔返工？'), true);
});

test('normalizeCJKDialectPhrases scopes rules by script and preserves standard JP/TC/KR text', () => {
  // Japanese titles must never trigger Cantonese rules.
  assert.equal(
    normalizeCJKDialectPhrases('関係者のみ・講義ノート'),
    '関係者のみ・講義ノート'
  );
  assert.equal(
    normalizeCJKDialectPhrases('関係者の講義はめっちゃ面白い'),
    '関係者の講義はとても面白い'
  );

  // Pure-Kanji Japanese and Traditional Chinese must not corrupt 関係 / 關係 / 講義 / 演講.
  assert.equal(normalizeCJKDialectPhrases('大学講義 関係'), '大学講義 関係');
  assert.equal(
    normalizeCJKDialectPhrases('沒關係，這場演講很精彩'),
    '沒關係，這場演講很精彩'
  );

  // Cantonese collocations still normalize cleanly.
  assert.equal(normalizeCJKDialectPhrases('點解佢哋唔返工'), '为什么他们不上班');
  assert.equal(normalizeCJKDialectPhrases('佢係咪講嘢好犀利'), '他是不是说话好厉害');
  assert.equal(normalizeCJKDialectPhrases('真係唔係講笑'), '真是不是开玩笑');

  // Korean standard "아이가" must remain intact; dialectal phrases still normalize.
  assert.equal(normalizeCJKDialectPhrases('아이가 잠들었어요'), '아이가 잠들었어요');
  assert.equal(
    normalizeCJKDialectPhrases('부산 사투리 억수로 재밌네'),
    '부산 사투리 매우 재밌네'
  );
});

test('normalizeTranslateTargetLang defaults invalid or missing values to en', () => {
  assert.equal(normalizeTranslateTargetLang('vi'), 'vi');
  assert.equal(normalizeTranslateTargetLang('en'), 'en');
  assert.equal(normalizeTranslateTargetLang('fr'), 'en');
  assert.equal(normalizeTranslateTargetLang(undefined), 'en');
  assert.equal(normalizeTranslateTargetLang(null), 'en');
  assert.equal(MAX_TRANSLATE_BATCH_SIZE, 20);
});

test('containsCJK, detectCJKScriptKind, and sanitizeTranslatedTitle handle edge cases', () => {
  assert.equal(containsCJK('日本語テスト'), true);
  assert.equal(detectCJKScriptKind('日本語テスト'), 'japanese');
  assert.equal(detectCJKScriptKind('中文标题'), 'chinese');
  assert.equal(detectCJKScriptKind('한국어 제목'), 'korean');
  assert.equal(detectCJKScriptKind('Plain English'), null);
  assert.equal(sanitizeTranslatedTitle('"Hello World"', '日本語'), 'Hello World');
  assert.equal(sanitizeTranslatedTitle('', '日本語'), '日本語');
  assert.equal(sanitizeTranslatedTitle('a'.repeat(400), '日本語').length, 300);
});

test('createCJKTranslator forwards targetLang (vi/en), skips minority-CJK, and isolates cache by language', async () => {
  const requestedUrls: string[] = [];
  const fakeFetch = async (input: string | URL): Promise<SafeFetchResult> => {
    const url = new URL(input);
    requestedUrls.push(url.toString());
    const tl = url.searchParams.get('tl');
    const q = url.searchParams.get('q');
    const translated = tl === 'vi' ? `VI:${q}` : `EN:${q}`;
    return {
      url,
      status: 200,
      ok: true,
      contentType: 'application/json',
      body: JSON.stringify([[[translated, q]]]),
      truncated: false,
    };
  };

  const translator = createCJKTranslator({ fetch: fakeFetch as never });

  // Mixed Vietnamese title must not trigger any network request.
  const mixed = 'Học tiếng Nhật: ありがとう nghĩa là gì';
  assert.equal(await translator.translateCJKTitleIfNeeded(mixed, 'vi'), mixed);
  assert.equal(requestedUrls.length, 0);

  const viResult = await translator.translateCJKTitleIfNeeded('日本語入門ガイド', 'vi');
  assert.equal(viResult, 'VI:日本語入門ガイド');
  assert.equal(new URL(requestedUrls[0]).searchParams.get('tl'), 'vi');

  const enResult = await translator.translateCJKTitleIfNeeded('日本語入門ガイド', 'en');
  assert.equal(enResult, 'EN:日本語入門ガイド');
  assert.equal(new URL(requestedUrls[1]).searchParams.get('tl'), 'en');

  // Cached hit does not trigger another fetch.
  assert.equal(await translator.translateCJKTitleIfNeeded('日本語入門ガイド', 'vi'), 'VI:日本語入門ガイド');
  assert.equal(requestedUrls.length, 2);
});

test('createCJKTranslator uses true LRU eviction and short negative-cache TTL on failures', async () => {
  let clock = 1000;
  let shouldFail = false;
  let fetchCalls = 0;

  const fakeFetch = async (input: string | URL): Promise<SafeFetchResult> => {
    fetchCalls += 1;
    const url = new URL(input);
    if (shouldFail) {
      return {
        url,
        status: 429,
        ok: false,
        contentType: 'application/json',
        body: '',
        truncated: false,
      };
    }
    const q = url.searchParams.get('q') ?? '';
    return {
      url,
      status: 200,
      ok: true,
      contentType: 'application/json',
      body: JSON.stringify([[[`TR:${q}`, q]]]),
      truncated: false,
    };
  };

  const translator = createCJKTranslator({
    maxCacheEntries: 2,
    negativeCacheTtlMs: 5000,
    fetch: fakeFetch as never,
    now: () => clock,
  });

  // Populate A, B; touch A so B becomes least recently used; insert C -> evicts B, keeps A.
  await translator.translateCJKTitleIfNeeded('日本語一', 'en');
  await translator.translateCJKTitleIfNeeded('日本語二', 'en');
  await translator.translateCJKTitleIfNeeded('日本語一', 'en');
  assert.equal(fetchCalls, 2);

  await translator.translateCJKTitleIfNeeded('日本語三', 'en');
  assert.equal(fetchCalls, 3);

  await translator.translateCJKTitleIfNeeded('日本語一', 'en');
  assert.equal(fetchCalls, 3, 'recently used entry must remain cached');

  await translator.translateCJKTitleIfNeeded('日本語二', 'en');
  assert.equal(fetchCalls, 4, 'least recently used entry must have been evicted');

  // Transient failure is negatively cached until TTL expires.
  shouldFail = true;
  assert.equal(await translator.translateCJKTitleIfNeeded('失敗テスト', 'vi'), '失敗テスト');
  assert.equal(fetchCalls, 5);

  assert.equal(await translator.translateCJKTitleIfNeeded('失敗テスト', 'vi'), '失敗テスト');
  assert.equal(fetchCalls, 5, 'negative cache must suppress immediate retry');

  clock += 5001;
  shouldFail = false;
  assert.equal(await translator.translateCJKTitleIfNeeded('失敗テスト', 'vi'), 'TR:失敗テスト');
  assert.equal(fetchCalls, 6, 'retry must succeed after negative-cache TTL expires');
});

test('translateCJKTitlesIfNeeded translates batches in order and deduplicates identical titles', async () => {
  let fetchCalls = 0;
  const fakeFetch = async (input: string | URL): Promise<SafeFetchResult> => {
    fetchCalls += 1;
    const url = new URL(input);
    const tl = url.searchParams.get('tl');
    const q = url.searchParams.get('q') ?? '';
    return {
      url,
      status: 200,
      ok: true,
      contentType: 'application/json',
      body: JSON.stringify([[[`${tl}:${q}`, q]]]),
      truncated: false,
    };
  };

  const translator = createCJKTranslator({ fetch: fakeFetch as never });
  const batch = [
    'Plain English',
    '日本語テスト',
    'Học tiếng Nhật: ありがとう nghĩa là gì',
    '日本語テスト',
    '한국어 기사 제목',
  ];

  const translated = await translator.translateCJKTitlesIfNeeded(batch, 'vi');
  assert.deepEqual(translated, [
    'Plain English',
    'vi:日本語テスト',
    'Học tiếng Nhật: ありがとう nghĩa là gì',
    'vi:日本語テスト',
    'vi:한국어 기사 제목',
  ]);
  assert.equal(fetchCalls, 2, 'only unique majority-CJK titles should be fetched');
});
