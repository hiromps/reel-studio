// 構成ナレッジ。過去に仕上げた動画の「並び順・定型の文言・固定する設定」を集計して JSON に残し、
// 次の台本づくりの前提にする。集計は AI を使わない（純粋・テストあり）。保存と案件の読み込みは core/knowledge.ts。
//
// 動画の型（shared/video-style.ts）は 1 本の案件を AI が言語化したもの。こちらは何本もの完成動画を
// 数えて作るので、案件が増えるたびに作り直せば中身が育つ。Instagram の投稿実績（再生数など）を渡すと、
// 伸びた動画を上に並べ、定型文や流れの「強さ」に使う。
import {z} from 'zod';
import type {Catalog} from './schema/catalog';
import type {ReelData} from './schema/cuts';
import type {Narration} from './schema/narration';
import {KnowledgeFinishSchema, finishPrompt, type KnowledgeFinish} from './knowledge-finish';

// ───────────────────────── 区間の役割 ─────────────────────────

export const BEATS = ['hook', 'intro', 'place', 'proof', 'serve', 'itadakimasu', 'dish', 'reveal', 'close'] as const;
export type Beat = (typeof BEATS)[number];
export const BEAT_LABELS: Record<Beat, string> = {
  hook: 'フック',
  intro: '自己紹介',
  place: '場所・店内',
  proof: '証明（メニュー・条件・価格）',
  serve: '提供',
  itadakimasu: 'いただきます',
  dish: '料理・実食',
  reveal: '店名リビール',
  close: '締め',
};

/** 台本の区間名（自由記述）を、案件をまたいで数えられる役割へ寄せる。どれにも当たらなければ料理 */
export const beatOfLabel = (label: string): Beat => {
  const s = label.replace(/【[^】]*】/g, '').toLowerCase();
  if (/フック|hook|問いかけ|断言/.test(s)) return 'hook';
  if (/自己紹介/.test(s)) return 'intro';
  if (/いただきます/.test(s)) return 'itadakimasu';
  if (/締め|cta|キャプション|最終カード|念押し|回収/.test(s)) return 'close';
  if (/店名|外観で確定|早期リビール|reveal/.test(s) && !/完成品/.test(s)) return 'reveal';
  if (/提供|到着/.test(s)) return 'serve';
  if (/入店|店内|外観|場所|入口|ギャップ|にぎわい|空間|雰囲気|居心地/.test(s)) return 'place';
  if (/証明|根拠|条件|メニュー|価格|品数|proof|フェア|限定/.test(s)) return 'proof';
  return 'dish';
};

/**
 * 文言から分かる役割。区間名より確かなので、当たればこちらを使う
 * （自己紹介・いただきます・締めの定型は、台本の区間名が何であってもその役割）
 */
export const beatOfText = (said: string, afterIntro = false): Beat | null => {
  if (/どうも[、,\s　]/.test(said)) return 'intro';
  if (afterIntro && /です[！!]?(\s|$)/.test(said)) return 'intro';
  if (/いただきます/.test(said)) return 'itadakimasu';
  if (/そんな(お)?店は|詳細はキャプション|行ってみて/.test(said)) return 'close';
  return null;
};

/** 区間名が無いカット用。素材のタグだけから決める（先頭はフック、最後の外観・看板は締め） */
const beatOfKind = (kind: string, index: number, total: number): Beat => {
  if (index === 0) return 'hook';
  const place = kind === 'exterior' || kind === 'signage' || kind === 'interior';
  if (index >= total - 2 && place) return 'close';
  if (place) return 'place';
  if (kind === 'serving') return 'serve';
  return 'dish';
};

// ───────────────────────── スキーマ ─────────────────────────

const text = (max: number) => z.string().max(max);

export const KnowledgePostSchema = z.object({
  /** 投稿の ID か URL（同じ投稿を二重に持たないための鍵） */
  key: z.string().min(1).max(300),
  url: text(500).optional(),
  caption: text(5000),
  postedAt: z.string().optional(),
  plays: z.number().nonnegative().optional(),
  likes: z.number().nonnegative().optional(),
  comments: z.number().nonnegative().optional(),
  saves: z.number().nonnegative().optional(),
  shares: z.number().nonnegative().optional(),
  reach: z.number().nonnegative().optional(),
});
export type KnowledgePost = z.infer<typeof KnowledgePostSchema>;

export const KnowledgeBeatRunSchema = z.object({
  beat: z.enum(BEATS),
  /** 台本に書いてあった区間名（無ければ空） */
  label: text(200),
  fromSec: z.number(),
  toSec: z.number(),
  cuts: z.number().int().positive(),
  /** カットごとの素材の種類（撮影順ではなく動画の並び順） */
  kinds: z.array(text(40)),
  telop: z.array(text(300)),
  narration: z.array(text(600)),
});
export type KnowledgeBeatRun = z.infer<typeof KnowledgeBeatRunSchema>;

export const KnowledgeVideoSchema = z.object({
  slug: z.string().min(1),
  shop: text(300),
  persona: text(80),
  format: text(40).optional(),
  theme: text(40).optional(),
  /** テロップの向き（カットの多数決） */
  telopOrientation: z.enum(['vertical', 'horizontal']).optional(),
  totalSec: z.number().positive(),
  cutCount: z.number().int().positive(),
  avgCutSec: z.number().positive(),
  voiceId: text(100).optional(),
  voiceTitle: text(100).optional(),
  speed: z.number().optional(),
  /** 書き出した日時（投稿との突き合わせに使う） */
  finishedAt: z.string().optional(),
  /** 役割の並び（"hook>intro>place>dish>close"） */
  flow: text(400),
  beats: z.array(KnowledgeBeatRunSchema).min(1),
  hook: z.object({telop: text(600), narration: text(600)}),
  closing: z.object({telop: text(600), narration: text(600)}),
  post: KnowledgePostSchema.optional(),
});
export type KnowledgeVideo = z.infer<typeof KnowledgeVideoSchema>;

export const KnowledgeFixedSchema = z.object({
  format: text(40).optional(),
  theme: text(40).optional(),
  /** テロップの向き。決めてあると台本 AI に全区間この向きで書かせ、組み立て後にも全カットを揃える */
  telopOrientation: z.enum(['vertical', 'horizontal']).optional(),
  targetSec: z.number().positive().optional(),
  cutCount: z.number().int().positive().optional(),
  cutSec: z.number().positive().optional(),
  voiceId: text(100).optional(),
  voiceTitle: text(100).optional(),
  speed: z.number().positive().optional(),
  /** Fish Audio の音声モデル（設定の値。案件ごとには持っていない） */
  ttsModel: text(60).optional(),
  /** 仕上がり全体の音量の目標（LUFS。既定 -14）。手で決める値で、集計はしない */
  masterLufs: z.number().min(-18).max(-9).optional(),
  /** 合わせて使う動画の型（list_library の video-styles の id） */
  videoStyleId: text(40).optional(),
});
export type KnowledgeFixed = z.infer<typeof KnowledgeFixedSchema>;

const PhraseSchema = z.object({text: text(600), count: z.number().int().positive(), shops: z.array(text(300)), plays: z.number().optional()});
export type KnowledgePhrase = z.infer<typeof PhraseSchema>;

export const KnowledgeStepSchema = z.object({
  beat: z.enum(BEATS),
  label: text(40),
  /** この役割を持つ動画の割合（0〜1） */
  presence: z.number(),
  /** 1 本の中で何回出てくるか（中央値）。2 以上なら料理の合間にくり返し入る */
  repeats: z.number().default(1),
  /** 動画全体を 100 としたときの始まりと終わり（中央値） */
  fromPct: z.number(),
  toPct: z.number(),
  sec: z.number(),
  cuts: z.number(),
  kinds: z.array(z.object({kind: text(40), share: z.number()})),
  telopExamples: z.array(text(300)),
  narrationExamples: z.array(text(600)),
});
export type KnowledgeStep = z.infer<typeof KnowledgeStepSchema>;

export const KnowledgeSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/),
  label: z.string().min(1).max(80),
  /** 集計の対象にした人格（空＝全部） */
  persona: text(80),
  /** 投稿実績を取ってくる Instagram アカウント */
  account: text(80).optional(),
  updatedAt: z.string(),
  /** 次の動画で固定する設定。集計値に pinned（手で決めた値）を上書きしたもの */
  fixed: KnowledgeFixedSchema,
  pinned: KnowledgeFixedSchema,
  /** 並び順の型。上から順に区間を作る */
  sequence: z.array(KnowledgeStepSchema),
  /** 動画を 10 等分した位置ごとの、役割と画の割合（時間で重み付け）。並び順を位置で見るためのもの */
  timeline: z.array(z.object({fromPct: z.number(), toPct: z.number(), beats: z.array(z.object({beat: z.enum(BEATS), share: z.number()})), kinds: z.array(z.object({kind: text(40), share: z.number()}))})).default([]),
  /** よくある流れ（役割が初めて出てくる順）。上ほど多い／伸びている */
  flows: z.array(z.object({flow: text(400), count: z.number().int().positive(), slugs: z.array(z.string()), plays: z.number().optional()})),
  phrases: z.object({
    hook: z.array(PhraseSchema),
    closing: z.array(PhraseSchema),
    /** 2 店以上で使っている文言（定型） */
    telop: z.array(PhraseSchema),
    narration: z.array(PhraseSchema),
  }),
  /** 投稿実績の集計（実績を渡したときだけ） */
  performance: z
    .object({
      matched: z.number().int(),
      medianPlays: z.number(),
      top: z.array(z.object({slug: z.string(), shop: text(300), plays: z.number(), totalSec: z.number(), cutCount: z.number(), flow: text(400), hook: text(600)})),
      /** 上位 1/3 とそれ以外の差（相関で、因果ではない） */
      topVsRest: z.object({totalSec: z.tuple([z.number(), z.number()]), cutCount: z.tuple([z.number(), z.number()]), avgCutSec: z.tuple([z.number(), z.number()])}).optional(),
    })
    .optional(),
  /** 人が足した学び（作り直しても残る） */
  notes: z.array(z.object({text: z.string().min(1).max(400), addedAt: z.string()})).max(100),
  /** 仕上げの決まり（毎回同じカット・録音・効果音）。作り直しても残る。当てるのは core/knowledge-finish.ts */
  finish: KnowledgeFinishSchema.optional(),
  videos: z.array(KnowledgeVideoSchema),
  /** 取り込んだ投稿（突き合わせの元。作り直しても残る） */
  posts: z.array(KnowledgePostSchema).max(2000),
});
export type Knowledge = z.infer<typeof KnowledgeSchema>;

export type KnowledgeSummary = Pick<Knowledge, 'id' | 'label' | 'persona' | 'account' | 'updatedAt' | 'fixed'> & {videos: number; matchedPosts: number; flow: string; notes: number};
export const knowledgeSummary = (k: Knowledge): KnowledgeSummary => ({
  id: k.id, label: k.label, persona: k.persona, account: k.account, updatedAt: k.updatedAt, fixed: k.fixed,
  videos: k.videos.length, matchedPosts: k.performance?.matched ?? 0, flow: k.flows[0]?.flow ?? '', notes: k.notes.length,
});

// ───────────────────────── 1 本の動画を要約する ─────────────────────────

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** テロップのあるカットの向きの多数決（テロップが無ければ undefined） */
const telopOrientationOf = (cuts: {main?: {text?: string; orientation?: string}}[]): 'vertical' | 'horizontal' | undefined => {
  const withTelop = cuts.filter((c) => c.main?.text);
  if (!withTelop.length) return undefined;
  return withTelop.filter((c) => c.main?.orientation === 'horizontal').length * 2 > withTelop.length ? 'horizontal' : 'vertical';
};
const uniqRun = (list: string[]): string[] => list.filter((t, i) => t && t !== list[i - 1]);

export type VideoSource = {
  slug: string;
  shop: string;
  persona: string;
  format?: string;
  cuts: ReelData;
  catalog: Catalog | null;
  narration: Narration | null;
  finishedAt?: string;
};

/** 完成した案件 1 本を、役割の並び・文言・設定にまとめる。素材のパスや ID は入れない */
export const summarizeVideo = (src: VideoSource): KnowledgeVideo | null => {
  const list = src.cuts.cuts;
  if (!list.length) return null;
  const slots = new Map((src.cuts.meta?.slots ?? []).map((s) => [s.cutId, s]));
  const clipOf = (file: string) => {
    let cur = file;
    const seen = new Set<string>();
    while (!seen.has(cur)) {
      seen.add(cur);
      const alias = src.cuts.meta?.aliases?.find((a) => a.to === cur);
      if (!alias) break;
      cur = alias.from;
    }
    return src.catalog?.clips.find((c) => c.src === cur || c.proxyOf === cur);
  };
  // ライブラリから置いた音声は text が古いことがあるので、表示名（label）を読み上げ文として扱う
  const segments = (src.narration?.segments ?? [])
    .map((s) => ({at: s.at, text: (s.id.startsWith('saved_') && s.label ? s.label : s.text).trim()}))
    .filter((s) => s.text)
    .sort((a, b) => a.at - b.at);

  let at = 0;
  let prev: {beat: Beat; label: string} | null = null;
  let prevBeat: Beat | null = null;
  const runs: KnowledgeBeatRun[] = [];
  for (let i = 0; i < list.length; i++) {
    const cut = list[i];
    const dur = (cut.outSec - cut.inSec) / (cut.playbackRate ?? 1);
    if (!Number.isFinite(dur) || dur <= 0) continue;
    const kind = clipOf(cut.src)?.tags?.kind ?? '未確認';
    const slot = cut.id ? slots.get(cut.id) : undefined;
    // 区間名のあるカットはそれで決める。無いカット（後から足したもの）は直前の区間に入れる
    const cur: {beat: Beat; label: string} = slot?.segment ? {beat: beatOfLabel(slot.segment), label: slot.segment.replace(/【[^】]*】/g, '').trim()} : prev && slots.size ? prev : {beat: beatOfKind(kind, i, list.length), label: ''};
    const telop = [cut.main?.text, ...(cut.subs ?? []).map((s) => s.text)].filter((t): t is string => !!t);
    const said = segments.filter((s) => s.at >= at - 0.001 && s.at < at + dur - 0.001).map((s) => s.text);
    const byText: Beat | null = i > 0 ? beatOfText([...telop, ...said].join(' '), prevBeat === 'intro') : null;
    const beat: Beat = byText ?? cur.beat;
    const label = cur.label.slice(0, 200);
    const last = runs.at(-1);
    if (last && last.beat === beat && last.label === label) {
      last.toSec = round(at + dur);
      last.cuts += 1;
      last.kinds.push(kind);
      last.telop.push(...telop);
      last.narration.push(...said);
    } else {
      runs.push({beat, label, fromSec: round(at), toSec: round(at + dur), cuts: 1, kinds: [kind], telop: [...telop], narration: [...said]});
    }
    prev = cur;
    prevBeat = beat;
    at += dur;
  }
  if (!runs.length || at <= 0) return null;
  for (const r of runs) {
    r.telop = uniqRun(r.telop).map((t) => t.slice(0, 300));
    r.narration = uniqRun(r.narration).map((t) => t.slice(0, 600));
  }
  // 先頭は必ずフックとして扱う（区間名が料理名でも、役割は冒頭の掴み）
  runs[0].beat = 'hook';
  const cutCount = runs.reduce((n, r) => n + r.cuts, 0);
  // 流れは「初めて出てきた順」。料理の合間に何度も入る提供などを 1 回に数えて、案件をまたいで比べられるようにする
  const flow = [...new Set(runs.map((r) => r.beat))].join('>');
  const allTelop = uniqRun(runs.flatMap((r) => r.telop));
  const allSaid = segments.map((s) => s.text);
  // フックは先頭の区間（1.5 秒に満たなければ、1.5 秒までに始まる区間も含める）。締めは最後の 2 つ
  const hookEnd = Math.max(runs[0].toSec, 1.5);
  const head = runs.filter((r, i) => i === 0 || r.fromSec < 1.5);
  return KnowledgeVideoSchema.parse({
    slug: src.slug,
    shop: src.shop.slice(0, 300),
    persona: src.persona,
    ...(src.format ? {format: src.format} : {}),
    ...(src.cuts.theme ? {theme: src.cuts.theme} : {}),
    ...(telopOrientationOf(src.cuts.cuts) ? {telopOrientation: telopOrientationOf(src.cuts.cuts)} : {}),
    totalSec: round(at, 1),
    cutCount,
    avgCutSec: round(at / cutCount),
    ...(src.narration?.voice ? {voiceId: src.narration.voice} : {}),
    ...(src.narration?.voiceTitle ? {voiceTitle: src.narration.voiceTitle} : {}),
    ...(typeof src.narration?.speed === 'number' ? {speed: src.narration.speed} : {}),
    ...(src.finishedAt ? {finishedAt: src.finishedAt} : {}),
    flow,
    beats: runs,
    hook: {
      telop: uniqRun(head.flatMap((r) => r.telop)).slice(0, 3).join(' / ').slice(0, 600),
      narration: segments.filter((s) => s.at < hookEnd - 0.001).map((s) => s.text).join(' / ').slice(0, 600),
    },
    closing: {telop: allTelop.slice(-2).join(' / ').slice(0, 600), narration: allSaid.slice(-2).join(' / ').slice(0, 600)},
  });
};

// ───────────────────────── 投稿実績 ─────────────────────────

const pickNum = (o: Record<string, unknown>, keys: string[]): number | undefined => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
    if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
  }
  return undefined;
};
const pickStr = (o: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (v && typeof v === 'object' && typeof (v as {text?: unknown}).text === 'string') return ((v as {text: string}).text).trim();
  }
  return undefined;
};

/** Instagram の MCP が返す投稿 1 件を、名前の揺れを吸収して取り込む。キャプションの無いものは null */
export const normalizePost = (raw: unknown): KnowledgePost | null => {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const caption = pickStr(o, ['caption', 'captionText', 'caption_text', 'text']) ?? '';
  const code = pickStr(o, ['code', 'shortcode', 'shortCode']);
  const url = pickStr(o, ['url', 'permalink', 'link', 'postUrl']) ?? (code ? `https://www.instagram.com/reel/${code}/` : undefined);
  const key = pickStr(o, ['key', 'mediaId', 'media_id', 'id', 'pk']) ?? url ?? code;
  if (!key || !caption) return null;
  const takenAt = o.postedAt ?? o.takenAt ?? o.taken_at ?? o.timestamp ?? o.createdAt;
  const postedAt = typeof takenAt === 'number' ? new Date(takenAt < 1e12 ? takenAt * 1000 : takenAt).toISOString() : typeof takenAt === 'string' && !Number.isNaN(Date.parse(takenAt)) ? new Date(takenAt).toISOString() : undefined;
  const fields = {
    plays: pickNum(o, ['plays', 'playCount', 'play_count', 'videoViewCount', 'video_view_count', 'viewCount', 'view_count', 'views', 'igPlayCount']),
    likes: pickNum(o, ['likes', 'likeCount', 'like_count']),
    comments: pickNum(o, ['comments', 'commentCount', 'comment_count']),
    saves: pickNum(o, ['saves', 'saveCount', 'save_count', 'saved']),
    shares: pickNum(o, ['shares', 'shareCount', 'share_count']),
    reach: pickNum(o, ['reach', 'reachCount', 'reach_count']),
  };
  const post = {key: key.slice(0, 300), ...(url ? {url: url.slice(0, 500)} : {}), caption: caption.slice(0, 5000), ...(postedAt ? {postedAt} : {}), ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))};
  const parsed = KnowledgePostSchema.safeParse(post);
  return parsed.success ? parsed.data : null;
};

/** 伸びの指標。再生数が無い投稿はリーチ、それも無ければいいね数で代える */
export const postScore = (p?: KnowledgePost): number | undefined => p?.plays ?? p?.reach ?? p?.likes;

const fold = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/[\s　・･\-‐－—_'’"“”「」『』【】〖〗()（）!！?？.。、,]/g, '');

/**
 * 投稿を動画に突き合わせる。キャプションに店名が入っている投稿のうち、書き出し日に一番近いもの。
 * 1 つの投稿は 1 本の動画にだけ付ける（同じ店を作り直した案件は、書き出しが新しいほうに付く）
 */
export const matchPosts = (videos: KnowledgeVideo[], posts: KnowledgePost[]): KnowledgeVideo[] => {
  const used = new Set<string>();
  const folded = posts.map((p) => ({p, cap: fold(p.caption)}));
  const order = [...videos].sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''));
  const found = new Map<string, KnowledgePost>();
  for (const v of order) {
    const name = fold(v.shop);
    if (name.length < 2) continue;
    const base = v.finishedAt ? Date.parse(v.finishedAt) : NaN;
    const hits = folded.filter(({p, cap}) => !used.has(p.key) && cap.includes(name));
    if (!hits.length) continue;
    const dist = (p: KnowledgePost) => (Number.isNaN(base) || !p.postedAt ? 0 : Math.abs(Date.parse(p.postedAt) - base));
    const best = hits.sort((a, b) => dist(a.p) - dist(b.p))[0].p;
    used.add(best.key);
    found.set(v.slug, best);
  }
  return videos.map(({post: _old, ...v}) => (found.has(v.slug) ? {...v, post: found.get(v.slug)!} : v));
};

// ───────────────────────── 集計 ─────────────────────────

const median = (list: number[]): number => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mode = <T extends string | number>(list: (T | undefined)[]): T | undefined => {
  const count = new Map<T, number>();
  for (const v of list) if (v !== undefined && v !== '') count.set(v, (count.get(v) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
};

/** 文言を数えるための鍵。強調の括弧・三点リーダー・句読点・空白の違いは同じものとして数える */
export const phraseKey = (s: string): string => s.normalize('NFKC').replace(/[〖〗【】\s　]/g, '').replace(/(…|・{2,}|\.{2,})/g, '').replace(/[。、,.!！?？]/g, '').toLowerCase();

const countPhrases = (videos: KnowledgeVideo[], pick: (v: KnowledgeVideo) => string[], minShops: number): KnowledgePhrase[] => {
  const map = new Map<string, {text: string; shops: Set<string>; plays: number[]}>();
  for (const v of videos) {
    const shop = v.shop || v.slug;
    for (const raw of new Set(pick(v))) {
      const key = phraseKey(raw);
      if (key.length < 3) continue;
      const e = map.get(key) ?? {text: raw, shops: new Set<string>(), plays: []};
      if (!e.shops.has(shop)) {
        e.shops.add(shop);
        const sc = postScore(v.post);
        if (sc !== undefined) e.plays.push(sc);
      }
      map.set(key, e);
    }
  }
  return [...map.values()]
    .filter((e) => e.shops.size >= minShops)
    .map((e) => ({text: e.text, count: e.shops.size, shops: [...e.shops].slice(0, 8), ...(e.plays.length ? {plays: Math.round(median(e.plays))} : {})}))
    .sort((a, b) => b.count - a.count || (b.plays ?? 0) - (a.plays ?? 0));
};

export type BuildKnowledgeInput = {
  id: string;
  label: string;
  persona: string;
  account?: string;
  videos: KnowledgeVideo[];
  posts?: KnowledgePost[];
  /** 前の版。pinned・notes・posts を引き継ぐ */
  prev?: Knowledge | null;
  pinned?: KnowledgeFixed;
  /** 仕上げの決まり。渡すと差し替え、省くと前の版のまま */
  finish?: KnowledgeFinish;
  ttsModel?: string;
  now?: string;
};

export const buildKnowledge = (input: BuildKnowledgeInput): Knowledge => {
  // 投稿は鍵でまとめ、新しく渡されたほうの数字で上書きする
  const postMap = new Map<string, KnowledgePost>();
  for (const p of [...(input.prev?.posts ?? []), ...(input.posts ?? [])]) postMap.set(p.key, p);
  const posts = [...postMap.values()].slice(-2000);
  const videos = matchPosts(input.videos, posts).sort((a, b) => (postScore(b.post) ?? -1) - (postScore(a.post) ?? -1) || (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''));
  const scored = videos.filter((v) => postScore(v.post) !== undefined);
  // 実績があるときは、伸びた上位 1/3（最低 3 本）を「手本」にして例文を選ぶ
  const leaders = scored.length >= 3 ? scored.slice(0, Math.max(3, Math.ceil(scored.length / 3))) : videos;

  const sequence: KnowledgeStep[] = BEATS.map((beat) => {
    const per = videos.map((v) => ({v, runs: v.beats.filter((r) => r.beat === beat)})).filter((x) => x.runs.length);
    if (!per.length) return null;
    const kinds = new Map<string, number>();
    let kindTotal = 0;
    for (const {runs} of per) for (const r of runs) for (const k of r.kinds) { kinds.set(k, (kinds.get(k) ?? 0) + 1); kindTotal += 1; }
    const fromLeaders = per.filter((x) => leaders.includes(x.v));
    const examples = (pick: (r: KnowledgeBeatRun) => string[]) => [...new Set((fromLeaders.length ? fromLeaders : per).flatMap((x) => x.runs.flatMap(pick)))].slice(0, 6);
    return {
      beat,
      label: BEAT_LABELS[beat],
      presence: round(per.length / videos.length),
      repeats: Math.round(median(per.map(({runs}) => runs.length))),
      // 位置は最初に出てくる 1 回ぶん（料理だけは最後まで続くので、最後の区間の終わりまで）
      fromPct: Math.round(median(per.map(({v, runs}) => (runs[0].fromSec / v.totalSec) * 100))),
      toPct: Math.round(median(per.map(({v, runs}) => ((beat === 'dish' ? runs.at(-1)! : runs[0]).toSec / v.totalSec) * 100))),
      sec: round(median(per.map(({runs}) => runs.reduce((n, r) => n + (r.toSec - r.fromSec), 0))), 1),
      cuts: Math.round(median(per.map(({runs}) => runs.reduce((n, r) => n + r.cuts, 0)))),
      kinds: [...kinds.entries()].filter(([k]) => k !== '未確認').sort((a, b) => b[1] - a[1]).slice(0, 4).map(([kind, n]) => ({kind, share: round(n / kindTotal)})),
      telopExamples: examples((r) => r.telop),
      narrationExamples: examples((r) => r.narration),
    };
  })
    .filter((s): s is KnowledgeStep => !!s && s.presence >= 0.25)
    .sort((a, b) => a.fromPct - b.fromPct || a.toPct - b.toPct);

  const BINS = 10;
  const topShares = (m: Map<string, number>, n: number) => {
    const total = [...m.values()].reduce((a, b) => a + b, 0) || 1;
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, sec]) => ({key, share: round(sec / total)})).filter((x) => x.share >= 0.1);
  };
  const timeline = Array.from({length: BINS}, (_, bin) => {
    const beats = new Map<string, number>();
    const kinds = new Map<string, number>();
    for (const v of videos) {
      const from = (v.totalSec * bin) / BINS;
      const to = (v.totalSec * (bin + 1)) / BINS;
      for (const r of v.beats) {
        const overlap = Math.min(to, r.toSec) - Math.max(from, r.fromSec);
        if (overlap <= 0) continue;
        beats.set(r.beat, (beats.get(r.beat) ?? 0) + overlap);
        // 区間の中のカットは同じ長さとみなして、この位置に当たるカットの画を数える
        const each = (r.toSec - r.fromSec) / r.cuts;
        r.kinds.forEach((kind, i) => {
          const o = Math.min(to, r.fromSec + each * (i + 1)) - Math.max(from, r.fromSec + each * i);
          if (o > 0 && kind !== '未確認') kinds.set(kind, (kinds.get(kind) ?? 0) + o);
        });
      }
    }
    return {
      fromPct: bin * (100 / BINS),
      toPct: (bin + 1) * (100 / BINS),
      beats: topShares(beats, 3).map((x) => ({beat: x.key as Beat, share: x.share})),
      kinds: topShares(kinds, 3).map((x) => ({kind: x.key, share: x.share})),
    };
  });

  const flowMap = new Map<string, {slugs: string[]; plays: number[]}>();
  for (const v of videos) {
    const e = flowMap.get(v.flow) ?? {slugs: [], plays: []};
    e.slugs.push(v.slug);
    const sc = postScore(v.post);
    if (sc !== undefined) e.plays.push(sc);
    flowMap.set(v.flow, e);
  }
  const flows = [...flowMap.entries()]
    .map(([flow, e]) => ({flow, count: e.slugs.length, slugs: e.slugs.slice(0, 8), ...(e.plays.length ? {plays: Math.round(median(e.plays))} : {})}))
    .sort((a, b) => b.count - a.count || (b.plays ?? 0) - (a.plays ?? 0))
    .slice(0, 6);

  const computed: KnowledgeFixed = {
    format: mode(videos.map((v) => v.format)),
    theme: mode(videos.map((v) => v.theme)),
    telopOrientation: mode(videos.map((v) => v.telopOrientation)),
    targetSec: videos.length ? Math.round(median(leaders.map((v) => v.totalSec))) : undefined,
    cutCount: videos.length ? Math.round(median(leaders.map((v) => v.cutCount))) : undefined,
    cutSec: videos.length ? round(median(leaders.map((v) => v.avgCutSec))) : undefined,
    voiceId: mode(videos.map((v) => v.voiceId)),
    speed: mode(videos.map((v) => v.speed)),
    ttsModel: input.ttsModel,
  };
  computed.voiceTitle = videos.find((v) => v.voiceId === computed.voiceId)?.voiceTitle;
  const pinned = KnowledgeFixedSchema.parse({...(input.prev?.pinned ?? {}), ...(input.pinned ?? {})});
  const clean = (o: KnowledgeFixed): KnowledgeFixed => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as KnowledgeFixed;
  const fixed = clean({...computed, ...clean(pinned)});

  let performance: Knowledge['performance'];
  if (scored.length) {
    const top = scored.slice(0, Math.max(1, Math.ceil(scored.length / 3)));
    const rest = scored.slice(top.length);
    const pair = (pick: (v: KnowledgeVideo) => number): [number, number] => [round(median(top.map(pick))), round(median(rest.map(pick)))];
    performance = {
      matched: scored.length,
      medianPlays: Math.round(median(scored.map((v) => postScore(v.post)!))),
      top: scored.slice(0, 5).map((v) => ({slug: v.slug, shop: v.shop, plays: postScore(v.post)!, totalSec: v.totalSec, cutCount: v.cutCount, flow: v.flow, hook: v.hook.telop || v.hook.narration})),
      ...(rest.length >= 2 ? {topVsRest: {totalSec: pair((v) => v.totalSec), cutCount: pair((v) => v.cutCount), avgCutSec: pair((v) => v.avgCutSec)}} : {}),
    };
  }

  return KnowledgeSchema.parse({
    version: 1,
    id: input.id,
    label: input.label,
    persona: input.persona,
    ...(input.account ?? input.prev?.account ? {account: input.account ?? input.prev?.account} : {}),
    updatedAt: input.now ?? new Date().toISOString(),
    fixed,
    pinned: clean(pinned),
    sequence,
    timeline,
    flows,
    phrases: {
      hook: countPhrases(videos, (v) => [v.hook.telop || v.hook.narration], 1).slice(0, 40),
      closing: countPhrases(videos, (v) => v.closing.telop.split(' / ').concat(v.closing.narration.split(' / ')), 1).slice(0, 20),
      telop: countPhrases(videos, (v) => v.beats.flatMap((r) => r.telop), 2).slice(0, 40),
      narration: countPhrases(videos, (v) => v.beats.flatMap((r) => r.narration), 2).slice(0, 40),
    },
    ...(performance ? {performance} : {}),
    notes: input.prev?.notes ?? [],
    ...(input.finish ?? input.prev?.finish ? {finish: input.finish ?? input.prev?.finish} : {}),
    videos,
    posts,
  });
};

/** 学びを足す・消す（文面が同じものは足さない） */
export const editKnowledgeNotes = (k: Knowledge, add: readonly string[] = [], remove: readonly string[] = [], now = new Date().toISOString()): Knowledge => {
  const drop = new Set(remove.map((t) => t.trim()));
  const notes = k.notes.filter((n) => !drop.has(n.text));
  for (const raw of add) {
    const t = raw.trim().replace(/\s+/g, ' ').slice(0, 400);
    if (t && !notes.some((n) => n.text === t)) notes.push({text: t, addedAt: now});
  }
  return {...k, notes: notes.slice(-100)};
};

// ───────────────────────── 台本づくりへの渡し方 ─────────────────────────

const pct = (n: number) => `${Math.round(n * 100)}%`;
const quote = (list: string[], n: number) => list.slice(0, n).map((t) => `「${t}」`).join(' ');

/** 台本を書く AI に渡す文章。数字は過去の動画の観測値で、効果を保証するものではないと明記する */
export const knowledgePrompt = (k?: Knowledge | null): string => {
  if (!k || !k.videos.length) return '';
  const f = k.fixed;
  const fixedLine = [
    f.targetSec ? `尺 ${f.targetSec} 秒` : '',
    f.cutCount ? `${f.cutCount} カット` : '',
    f.cutSec ? `1 カット約 ${f.cutSec} 秒` : '',
    f.theme ? `テーマ ${f.theme}` : '',
    f.telopOrientation ? `テロップは全区間 ${f.telopOrientation === 'vertical' ? '縦書き（orientation: vertical）' : '横書き（orientation: horizontal）'}` : '',
    f.voiceTitle || f.voiceId ? `声 ${f.voiceTitle ?? f.voiceId}${f.speed ? `（速さ ${f.speed}）` : ''}` : '',
    f.ttsModel ? `音声モデル ${f.ttsModel}` : '',
  ].filter(Boolean);
  const perf = k.performance;
  return [
    `## 構成ナレッジ: ${k.label}（完成動画 ${k.videos.length} 本から集計・${k.updatedAt.slice(0, 10)} 更新）`,
    '過去に仕上げた動画の並び順と定型の文言。今回の依頼・確定した台本・コピー先の店の事実を優先し、その範囲でこのナレッジに合わせる。',
    '店名・料理名・価格・地名は今回の店のものに置き換える。数字は過去の動画の観測値で、再生数を保証するものではない。',
    fixedLine.length ? `固定する設定（依頼に指定が無ければこの値にする）: ${fixedLine.join(' / ')}` : '',
    '並び順の型（上から順に区間を作る。持っている動画の割合が低い区間は、素材が無ければ省いてよい）:',
    ...k.sequence.map((s, i) =>
      [
        `${i + 1}. ${s.label}: 全体の ${s.fromPct}〜${s.toPct}%・合計約 ${s.sec} 秒・${s.cuts} カット（${pct(s.presence)} の動画にある${s.repeats > 1 ? `・1 本に ${s.repeats} 回、料理の合間にも入る` : ''}）`,
        s.kinds.length ? `   画: ${s.kinds.map((x) => `${x.kind} ${pct(x.share)}`).join('・')}` : '',
        s.telopExamples.length ? `   テロップの例: ${quote(s.telopExamples, 4)}` : '',
        s.narrationExamples.length ? `   ナレーションの例: ${quote(s.narrationExamples, 3)}` : '',
      ].filter(Boolean).join('\n'),
    ),
    `位置ごとの型（動画を 10 等分。役割 / 画）: ${k.timeline.map((t) => `${t.fromPct}%〜 ${t.beats.map((b) => `${BEAT_LABELS[b.beat]} ${pct(b.share)}`).join('・')} / ${t.kinds.map((x) => `${x.kind} ${pct(x.share)}`).join('・')}`).join(' ｜ ')}`,
    k.flows.length ? `よくある流れ（初めて出てくる順）:${k.flows.slice(0, 3).map((x) => `${x.flow}（${x.count} 本${x.plays !== undefined ? `・再生の中央値 ${x.plays}` : ''}）`).join(' ／ ')}` : '',
    k.phrases.telop.length ? `定型のテロップ（2 店以上で使用。そのまま使ってよい）: ${k.phrases.telop.slice(0, 12).map((p) => `「${p.text}」×${p.count}`).join(' ')}` : '',
    k.phrases.narration.length ? `定型のナレーション: ${k.phrases.narration.slice(0, 12).map((p) => `「${p.text}」×${p.count}`).join(' ')}` : '',
    k.phrases.closing.length ? `締めの文言: ${k.phrases.closing.slice(0, 5).map((p) => `「${p.text}」×${p.count}`).join(' ')}` : '',
    k.phrases.hook.length ? `過去のフック（構文の手本。同じ文は使い回さず、今回の店の事実で作る）: ${quote(k.phrases.hook.map((p) => p.text), 8)}` : '',
    perf ? `投稿実績（${perf.matched} 本を突き合わせ・再生の中央値 ${perf.medianPlays}）。伸びた順: ${perf.top.map((t) => `${t.shop} ${t.plays}（${t.totalSec} 秒・${t.cutCount} カット・${t.flow}・フック「${t.hook}」）`).join(' ／ ')}` : '投稿実績はまだ取り込んでいない（並び順は本数の多さで選んでいる）。',
    perf?.topVsRest ? `上位と残りの差（相関）: 尺 ${perf.topVsRest.totalSec[0]} 秒 対 ${perf.topVsRest.totalSec[1]} 秒 / カット数 ${perf.topVsRest.cutCount[0]} 対 ${perf.topVsRest.cutCount[1]} / 1 カット ${perf.topVsRest.avgCutSec[0]} 秒 対 ${perf.topVsRest.avgCutSec[1]} 秒` : '',
    k.notes.length ? `作り手のメモ（必ず守る）:\n${k.notes.map((n) => `- ${n.text}`).join('\n')}` : '',
    finishPrompt(k.finish),
  ].filter(Boolean).join('\n');
};
