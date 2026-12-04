// Covers Hangul, Kana, BMP CJK ideographs/radicals, and supplementary CJK extension planes (U+20000..U+2FA1F).
const CJK_CHAR_REGEX =
  /[\u1100-\u11ff\u2e80-\u2eff\u3040-\u309f\u30a0-\u30ff\u3130-\u318f\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97f\uac00-\ud7af\ud7b0-\ud7ff\uf900-\ufaff\uff66-\uff9f]|[\u{20000}-\u{2fa1f}]/u;

const LETTER_CHAR_REGEX = /\p{L}/u;
const HANGUL_REGEX = /[\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7af\ud7b0-\ud7ff]/u;
const KANA_REGEX = /[\u3040-\u309f\u30a0-\u30ff\u31f0-\u31ff\uff66-\uff9f]/u;
const HAN_REGEX =
  /[\u2e80-\u2eff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]|[\u{20000}-\u{2fa1f}]/u;

export type CJKScriptKind = 'korean' | 'japanese' | 'chinese';
export type TranslateTargetLang = 'vi' | 'en';
export const MAX_TRANSLATE_BATCH_SIZE = 20;

export function normalizeTranslateTargetLang(
  raw: unknown,
  fallback: TranslateTargetLang = 'en'
): TranslateTargetLang {
  if (raw === 'vi' || raw === 'en') return raw;
  return fallback;
}

export function containsCJK(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  return CJK_CHAR_REGEX.test(text);
}

/**
 * Requires at least 2 CJK characters making up >= 50% of letter characters so mixed
 * Vietnamese/English titles (e.g. "Học tiếng Nhật: ありがとう nghĩa là gì") are preserved.
 */
export function shouldTranslateCJKTitle(title: string | null | undefined): boolean {
  if (!title || typeof title !== 'string') return false;
  let cjkCount = 0;
  let nonCjkLetterCount = 0;
  for (const char of title) {
    if (CJK_CHAR_REGEX.test(char)) {
      cjkCount += 1;
    } else if (LETTER_CHAR_REGEX.test(char)) {
      nonCjkLetterCount += 1;
    }
  }
  if (cjkCount < 2) return false;
  const totalLetters = cjkCount + nonCjkLetterCount;
  return totalLetters > 0 && cjkCount * 2 >= totalLetters;
}

export function detectCJKScriptKind(
  text: string | null | undefined
): CJKScriptKind | null {
  if (!text || !containsCJK(text)) return null;
  if (HANGUL_REGEX.test(text)) return 'korean';
  if (KANA_REGEX.test(text)) return 'japanese';
  if (HAN_REGEX.test(text)) return 'chinese';
  return 'chinese';
}

// Script-scoped dialect normalizers prevent cross-script corruption (e.g. Cantonese rules on JP Kanji).
// Bare 係 and 講 are replaced with Cantonese collocations so 關係/沒關係/関係/講義 stay intact.
const CHINESE_DIALECT_RULES: Array<[RegExp, string]> = [
  // Cantonese multi-char phrases first
  [/點解/g, '为什么'],
  [/邊個/g, '谁'],
  [/邊度/g, '哪里'],
  [/幾時/g, '什么时候'],
  [/乜嘢/g, '什么'],
  [/咩嘢/g, '什么'],
  [/係唔係/g, '是不是'],
  [/係咪/g, '是不是'],
  [/唔係/g, '不是'],
  [/就係/g, '就是'],
  [/都係/g, '都是'],
  [/仲係/g, '还是'],
  [/真係/g, '真是'],
  [/梗係/g, '当然是'],
  [/又係/g, '又是'],
  [/係咁/g, '就这样'],
  [/係邊/g, '在哪'],
  [/係度/g, '在这里'],
  [/係呀/g, '是啊'],
  [/係囉/g, '是啊'],
  [/我係/g, '我是'],
  [/你係/g, '你是'],
  [/佢係/g, '他是'],
  [/呢個係/g, '这个是'],
  [/嗰個係/g, '那个是'],
  [/講嘢/g, '说话'],
  [/講笑/g, '开玩笑'],
  [/講真/g, '说真的'],
  [/講明/g, '说清楚'],
  [/唔講/g, '不说'],
  [/同我講/g, '跟我说'],
  [/同你講/g, '跟你说'],
  [/同佢講/g, '跟他说'],
  [/講[俾畀]/g, '说给'],
  [/點講/g, '怎么说'],
  [/講緊/g, '正在说'],
  [/講咗/g, '说了'],
  [/講過/g, '说过'],
  [/講起/g, '说起'],
  [/唔好/g, '不要'],
  [/唔識/g, '不会'],
  [/唔知/g, '不知道'],
  [/冇嘢/g, '没事'],
  [/返工/g, '上班'],
  [/收工/g, '下班'],
  [/放工/g, '下班'],
  [/食飯/g, '吃饭'],
  [/飲茶/g, '喝茶'],
  [/傾偈/g, '聊天'],
  [/拍拖/g, '谈恋爱'],
  [/犀利/g, '厉害'],
  [/好靚/g, '很漂亮'],
  [/好正/g, '太棒了'],
  [/佢哋/g, '他们'],
  [/我哋/g, '我们'],
  [/你哋/g, '你们'],
  [/聽日/g, '明天'],
  [/琴日/g, '昨天'],
  [/尋日/g, '昨天'],
  [/而家/g, '现在'],
  [/依家/g, '现在'],
  [/咁樣/g, '这样'],
  // Vernacular Cantonese characters absent from standard Mandarin/Japanese
  [/嘅/g, '的'],
  [/唔/g, '不'],
  [/冇/g, '没有'],
  [/喺/g, '在'],
  [/畀/g, '给'],
  [/佢/g, '他'],
  [/睇/g, '看'],
  [/搵/g, '找'],
  [/諗/g, '想'],
  [/咗/g, '了'],
  [/咩/g, '什么'],
  // Hokkien / Taiwanese phrases
  [/啥物/g, '什么'],
  [/毋是/g, '不是'],
  [/毋知/g, '不知道'],
  [/足水/g, '很美'],
  [/歹勢/g, '不好意思'],
  [/古錐/g, '可爱'],
];

const JAPANESE_DIALECT_RULES: Array<[RegExp, string]> = [
  [/なんでやねん/g, 'なぜだ'],
  [/ほんまに/g, '本当に'],
  [/ほんま/g, '本当'],
  [/めっちゃ/g, 'とても'],
  [/あかん/g, 'だめ'],
  [/おおきに/g, 'ありがとう'],
  [/しんどい/g, '疲れた'],
];

const KOREAN_DIALECT_RULES: Array<[RegExp, string]> = [
  [/뭐하노/g, '뭐하니'],
  [/어디가노/g, '어디가니'],
  [/억수로/g, '매우'],
  [/단디/g, '제대로'],
];

const DIALECT_RULES_BY_SCRIPT: Record<CJKScriptKind, Array<[RegExp, string]>> = {
  chinese: CHINESE_DIALECT_RULES,
  japanese: JAPANESE_DIALECT_RULES,
  korean: KOREAN_DIALECT_RULES,
};

export function normalizeCJKDialectPhrases(text: string): string {
  if (!text) return text;
  const script = detectCJKScriptKind(text);
  if (!script) return text;

  let normalized = text;
  for (const [pattern, replacement] of DIALECT_RULES_BY_SCRIPT[script]) {
    normalized = normalized.replace(pattern, replacement);
  }
  return normalized;
}

/**
 * Cleans and clamps a translated title so it is safe for UI display and Firestore rules (1..300 chars).
 */
export function sanitizeTranslatedTitle(
  translated: string | null | undefined,
  fallbackOriginal: string
): string {
  const cleaned = (translated ?? '')
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return fallbackOriginal.trim().slice(0, 300) || 'Untitled Tab';
  }
  return cleaned.slice(0, 300);
}
