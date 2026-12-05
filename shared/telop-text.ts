// テロップ文の計測・禁則（telop-style.md の規則を関数化）。

/**
 * 背景色の範囲指定。〖文字〗は既定の色、〖文字|#RRGGBB〗はその色（engine/src/telops.tsx の TELOP_MARK_RE と同じ規則）。
 * エンジンは案件ごとに複製されて shared を読めないため、規則を両方に置いている。
 */
export const TELOP_MARK_RE = /〖([^〖〗|]+)(?:\|(#[0-9a-fA-F]{6}))?〗/g;
export const TELOP_MARK_DEFAULT_BG = '#FFE14D';
/** 背景色の指定を外した、画面に出る文字だけ */
export const stripTelopMarks = (text: string): string => text.replace(TELOP_MARK_RE, '$1');
/** 選んだ範囲を背景色の指定で包む。既定の色なら色指定を省く */
export const wrapTelopMark = (text: string, start: number, end: number, color = TELOP_MARK_DEFAULT_BG): string => {
  const inner = stripTelopMarks(text.slice(start, end)).replace(/[〖〗|]/g, '');
  if (!inner) return text;
  const suffix = color.toUpperCase() === TELOP_MARK_DEFAULT_BG ? '' : `|${color.toUpperCase()}`;
  return `${text.slice(0, start)}〖${inner}${suffix}〗${text.slice(end)}`;
};

/** 文字数（コードポイント単位。「・・・」は 3 文字として数える。背景色の指定は数えない） */
export const countChars = (text: string): number => Array.from(stripTelopMarks(text)).length;

export const PLACEHOLDER_RE = /\{\{[^}]*\}\}/;
export const isPlaceholder = (text: string): boolean => PLACEHOLDER_RE.test(text);

/** プレースホルダ "{{g03:access}}" → {group:"g03", intent:"access"} */
export const parsePlaceholder = (text: string): {group: string; intent: string} | null => {
  const m = /^\{\{([^:}]+)(?::([^}]*))?\}\}$/.exec(text.trim());
  if (!m) return null;
  return {group: m[1], intent: m[2] ?? ''};
};

export const hasTrailingPeriod = (text: string): boolean => /[。．.]\s*$/.test(text);

const EMOJI_RE = /\p{Extended_Pictographic}/u;
/**
 * 絵文字の範囲に入るが、文字として使う記号。「⁉」「‼」は「！？」「！！」を 1 文字で書くための約物で、
 * テロップではこちらを使う（ユーザーの規則。全角記号を 2 つ並べるより読みやすい）。
 */
const TEXT_SYMBOLS = new Set(['⁉', '‼']);

/** 禁則文字（半角括弧・絵文字）。見つかった文字の配列を返す */
export const forbiddenChars = (text: string): string[] => {
  const found: string[] = [];
  for (const ch of Array.from(text)) {
    if (ch === '(' || ch === ')') found.push(ch);
    else if (TEXT_SYMBOLS.has(ch)) continue;
    else if (EMOJI_RE.test(ch)) found.push(ch);
  }
  return found;
};

/** 正確な価格表記（「540円」「1,500円」等）。「千円台」「5千円前後」は対象外 */
export const EXACT_PRICE_RE = /\d{1,3}(,\d{3})+円|\d{3,}円/;
export const hasExactPrice = (text: string): boolean => EXACT_PRICE_RE.test(text);

/** 最低表示時間（秒）= max(floor, 文字数 × secPerChar) */
export const minDisplaySec = (text: string, opt: {secPerChar?: number; floorSec?: number} = {}): number => {
  const secPerChar = opt.secPerChar ?? 0.25;
  const floorSec = opt.floorSec ?? 1.2;
  return Math.max(floorSec, countChars(text) * secPerChar);
};

/** テロップの三点リーダーは**全角の中黒 3 つ**で書く（ユーザーの規則。縦書きで「…」は細く見えて消える） */
export const ELLIPSIS = '・・・';

// 三点リーダーの書き方の揺れ。AI も人も「…」「……」「...」「‥」「･･･」「・・」を混ぜてくる
const ELLIPSIS_VARIANTS_RE = /[…‥⋯]+|(?:\.\s*){2,}|[．]{2,}|[。]{2,}|[･]{2,}|[・]{2,}/g;

/**
 * 三点リーダーの書き方を「・・・」に揃える。単独の「・」（「焼肉・ホルモン」のような区切り）は触らない。
 * テロップを書き出す場所（台本・cuts.json・AI の返答の取り込み）で必ず通す。
 */
export const normalizeEllipsis = (text: string): string => text.replace(ELLIPSIS_VARIANTS_RE, ELLIPSIS);

/** 「・・・」以外の書き方の三点リーダーが混ざっているか（検証の W 用） */
export const hasNonStandardEllipsis = (text: string): boolean => normalizeEllipsis(text) !== text;

export const ellipsisCount = (text: string): number => (normalizeEllipsis(text).match(/・・・/g) ?? []).length;

/**
 * 「エリア名＋一桁数字」型のフックか（persona.hookStyle = areaDigit の人格）。
 * エリア名をバッジに出すようになったので、**本文に一桁数字があれば型として満たす**
 * （「9割が知らない」だけでも、バッジに「生野区」が出ていれば「生野区の9割が知らない」と読める）。
 */
export const looksLikeAreaDigitHook = (text: string, hasAreaBadge = false): boolean =>
  hasAreaBadge ? /[1-9１-９]/.test(text) : /[、,].*[1-9１-９]|[1-9１-９]割/.test(text);

/** エリア名のあとに来る助詞・区切り。「生野区、」「梅田で」「西九条の」など */
const AREA_TAIL = /^[、,，･・\s]*(?:で|の|に|には|だと|なら)?[、,，･・\s]*/;

/**
 * フック本文の頭がエリア名かどうか。頭にあるときだけ「バッジへ移す」対象にする
 * （文中の地名は言い回しの一部なので触らない）。
 */
export const leadingArea = (text: string, area: string): {matched: boolean; rest: string} => {
  const t = text.trim();
  const a = area.trim();
  if (!a || !t.startsWith(a)) return {matched: false, rest: t};
  const rest = t.slice(a.length).replace(AREA_TAIL, '').trim();
  // 残りが無い（＝本文がエリア名だけ）ときは移しても本文が空になるので対象外
  return rest ? {matched: true, rest} : {matched: false, rest: t};
};

/**
 * azu 型の締め：最後のカットを黒背景の最終カード（店名ピン＋「詳細はキャプションまで」）にする。
 * 既に最終カードがある・店名が未入力・azu 以外のテーマなら何もしない（同じ値を返す）。
 */
export const withAzuEndCard = <T extends {theme?: string; cuts: {endCard?: {title: string; sub?: string; bg?: 'black' | 'dim'}}[]}>(data: T, shopName: string): T => {
  const last = data.cuts[data.cuts.length - 1];
  if (data.theme !== 'azu' || !shopName.trim() || !last || data.cuts.some((c) => c.endCard)) return data;
  return {...data, cuts: [...data.cuts.slice(0, -1), {...last, endCard: {title: shopName.trim(), sub: '詳細はキャプションまで'}}]};
};
