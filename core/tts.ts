// Fish Audio の TTS を直接叩いて narration/<id>.wav を作る。
//
// これまでは MCP の fish_audio_tts を Claude 経由で呼んでいたが、GUI から音声を作れないと
// 「テロップまで作ったのに最後だけ人手」になるので、HTTP API を直接呼ぶ。
// 叩き方は MCP パッケージ（@zhoujinandrew/fish-audio-mcp-server → fish-audio-sdk）と同一：
//   POST https://api.fish.audio/v1/tts
//   Authorization: Bearer <FISH_API_KEY> / developer-id: <固定> / model: <FISH_MODEL_ID>
//   body: {text, format, latency, prosody:{speed, volume}, reference_id, ...}
// 鍵は環境変数 FISH_API_KEY か Settings「音声生成」（~/.reel-studio/settings.json）から取る。
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execOk} from './exec';
import {readBrief, readNarration, writeNarration} from './project';
import {getPersona, listPersonas} from '../shared/personas';
import {checkNarration} from '../shared/narration';
import {studioConfig} from '../studio.config';
import {loadSettings} from './settings';
import type {Narration, NarrationSegment} from '../shared/schema/narration';
import {hasReelCuts, loadReelCutsConfig} from './reel-cuts';
import {ReelSpeechSchema} from '../shared/schema/reel-cuts';
import {reelFishText, type ReelCutsConfig} from '../shared/reel-cuts';
import {stableHash} from '../shared/hash';
import {writeJsonAtomic} from './json-io';
import {loadEmotionTags} from './emotion-tags';
import type {EmotionTags} from '../shared/emotion-tags';
import {fishEmotionTag} from '../shared/emotion-tags';
import {fishModelSupportsTags} from '../shared/fish-models';
import {synthViaWeb} from './fish-web';
import {tightenPauses, trimEdgeSilence} from './silence';

const ENDPOINT = 'https://api.fish.audio/v1/tts';
/** fish-audio-sdk が既定で送っている値（session.js のコンストラクタ引数） */
const DEVELOPER_ID = '6322d9df15d044e7b928de27c863480f';
const DEFAULT_MODEL = 's2.1-pro-free';

/**
 * mode: api＝API を直接呼ぶ（従量課金）／web＝fish.audio の Web 画面を裏で操作する（月額プランのクレジット）。
 * web では apiKey が空のことがある（鍵はボイス一覧と生存確認にだけ使う）
 */
type FishEnv = {apiKey: string; modelId: string; /** 鍵の在り処の表示名（値は含まない） */ source: string; mode: 'api' | 'web'};

/** `${FOO}` のような参照はそのままでは使えない（展開元はここには無い） */
const literal = (v: unknown): string | null => (typeof v === 'string' && v.trim() && !v.startsWith('${') ? v.trim() : null);

let cached: FishEnv | null | undefined;

/** 鍵が見つからないときの案内文（各所で同じ文にする） */
export const NO_FISH_KEY = 'Fish Audio の API キーが未設定です。Settings の「音声生成」で入れるか、環境変数 FISH_API_KEY を設定してください';

/**
 * FISH_API_KEY の在り処: 環境変数 → settings.json（Settings「音声生成」）。**値は決してログに出さない**
 * （秘密は存在確認と在り処の名前のみ）。
 */
export const fishEnv = (): FishEnv | null => {
  if (cached !== undefined) return cached;
  const s = loadSettings();
  const envKey = literal(process.env.FISH_API_KEY);
  const apiKey = envKey ?? literal(s.tts.apiKey);
  const modelId = literal(process.env.FISH_MODEL_ID) ?? literal(s.tts.modelId) ?? DEFAULT_MODEL;
  if (s.tts.mode === 'web') cached = {apiKey: apiKey ?? '', modelId, source: 'Web 画面の自動操作（サブスク枠）', mode: 'web'};
  else cached = apiKey ? {apiKey, modelId, source: envKey ? '環境変数 FISH_API_KEY' : 'settings.json', mode: 'api'} : null;
  return cached;
};

/** テストや設定変更後に読み直す */
export const resetFishEnv = () => {
  cached = undefined;
};

export const ttsAvailable = (): boolean => !!fishEnv();

// ───────────────────────── ボイス一覧 ─────────────────────────
/**
 * そのボイスが Fish Audio にまだあるか。消されたモデルを一覧に出したり、
 * 気づかないまま生成に失敗したりしないための確認。結果は 1 プロセス内で覚えておく。
 */
const voiceAlive = new Map<string, boolean>();

export const voiceExists = async (id: string, opt: {signal?: AbortSignal} = {}): Promise<boolean | null> => {
  const env = fishEnv();
  if (!env?.apiKey || !id) return null; // 鍵が無いときは判断しない（消えていると決めつけない）
  const cached = voiceAlive.get(id);
  if (cached !== undefined) return cached;
  try {
    const res = await fetch(`https://api.fish.audio/model/${encodeURIComponent(id)}`, {
      headers: {Authorization: `Bearer ${env.apiKey}`, 'developer-id': DEVELOPER_ID},
      signal: opt.signal,
    });
    if (res.status === 404) {
      voiceAlive.set(id, false);
      return false;
    }
    if (!res.ok) return null; // 5xx 等は「分からない」扱い
    voiceAlive.set(id, true);
    return true;
  } catch {
    return null;
  }
};


/** 鍵が Fish Audio に通るか（Settings の接続テスト）。鍵はログにも応答にも出さない */
export const probeFishKey = async (apiKey: string, opt: {signal?: AbortSignal} = {}): Promise<{ok: boolean; status?: number; message: string}> => {
  try {
    const res = await fetch('https://api.fish.audio/model?self=true&page_size=1', {headers: {Authorization: `Bearer ${apiKey}`, 'developer-id': DEVELOPER_ID}, signal: opt.signal});
    if (res.status === 401 || res.status === 403) return {ok: false, status: res.status, message: `鍵が拒否されました（HTTP ${res.status}）。Fish Audio の API キーを確認してください`};
    if (!res.ok) return {ok: false, status: res.status, message: `Fish Audio が HTTP ${res.status} を返しました`};
    const data = (await res.json()) as {total?: number; items?: unknown[]};
    const n = typeof data.total === 'number' ? data.total : (data.items?.length ?? 0);
    return {ok: true, status: res.status, message: `接続できました（自分の登録モデル ${n} 件）`};
  } catch (e) {
    return {ok: false, message: `接続できません: ${e instanceof Error ? e.message : String(e)}`};
  }
};

export type Voice = {
  /** reference_id（narration.json の voice に入る値） */
  id: string;
  title: string;
  /**
   * own = 自分が Fish Audio に登録したモデル / persona = personas.ts の既定ボイス /
   * extra = studio.config.ts の voices に足したもの（他人の公開モデル）
   */
  source: 'own' | 'persona' | 'extra';
  /** このボイスを既定にしている人格 */
  personas: string[];
  languages?: string[];
  state?: string;
};

type ModelListItem = {_id?: string; id?: string; title?: string; state?: string; languages?: string[]};

/**
 * 選べるボイスの一覧。
 * 自分の登録モデル（Fish Audio の `GET /model?self=true`）に、personas.ts が使っているボイスを足す。
 * 人格のボイスには他人の公開モデルが混ざっていて self には出てこないため、両方を出さないと選べない。
 * 鍵が無い・API が落ちているときは人格のボイスだけ返す（画面が空にならないように）。
 */
export const listVoices = async (opt: {signal?: AbortSignal} = {}): Promise<{voices: Voice[]; apiError?: string}> => {
  const byId = new Map<string, Voice>();
  for (const p of listPersonas()) {
    if (!p.narration.voiceId) continue; // ボイス未定の人格は選択肢に出さない（空 id を選ばせない）
    const cur = byId.get(p.narration.voiceId);
    if (cur) cur.personas.push(p.id);
    else byId.set(p.narration.voiceId, {id: p.narration.voiceId, title: p.narration.voiceTitle, source: 'persona', personas: [p.id]});
  }

  // studio.config.ts に足したボイス。**こちらで付けた名前を優先する**
  for (const v of studioConfig.voices) {
    if (!v.id) continue;
    const cur = byId.get(v.id);
    byId.set(v.id, {id: v.id, title: v.title || cur?.title || v.id, source: cur?.source ?? 'extra', personas: cur?.personas ?? []});
  }
  const named = new Set(studioConfig.voices.map((v) => v.id));

  const env = fishEnv();
  let apiError: string | undefined;
  if (env?.apiKey) {
    try {
      const res = await fetch('https://api.fish.audio/model?self=true&page_size=100', {
        headers: {Authorization: `Bearer ${env.apiKey}`, 'developer-id': DEVELOPER_ID},
        signal: opt.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {items?: ModelListItem[]};
      for (const it of data.items ?? []) {
        const id = it._id ?? it.id;
        if (!id) continue;
        const cur = byId.get(id);
        // 自分のモデルの方が正しい題名なので人格側の表示名より優先する。
        // ただし studio.config.ts で名前を付けたものは、その呼び名を残す
        if (cur) byId.set(id, {...cur, title: named.has(id) ? cur.title : (it.title ?? cur.title), source: 'own', languages: it.languages, state: it.state});
        else byId.set(id, {id, title: it.title ?? id, source: 'own', personas: [], languages: it.languages, state: it.state});
      }
    } catch (e) {
      apiError = e instanceof Error ? e.message : String(e);
    }
  } else {
    apiError = `${NO_FISH_KEY}（人格のボイスだけ出しています）`;
  }

  // personas.ts のボイスは他人の公開モデルのことがあり、消されていても気づけない。
  // 一覧に出す前に生存を確認して、消えているものは落とす（自分の登録モデルは self に出た＝生きている）
  const dead: string[] = [];
  await Promise.all(
    [...byId.values()]
      .filter((v) => v.source === 'persona' || v.source === 'extra')
      .map(async (v) => {
        if ((await voiceExists(v.id, {signal: opt.signal})) === false) {
          dead.push(v.title);
          byId.delete(v.id);
        }
      }),
  );
  if (dead.length) apiError = [apiError, `${dead.join('・')} は Fish Audio に無いので一覧から外しました`].filter(Boolean).join(' / ');

  // 人格が使っているものを先に、その中は人格の並び順で
  const order = listPersonas().map((p) => p.id);
  const rank = (v: Voice) => (v.personas.length ? Math.min(...v.personas.map((x) => order.indexOf(x))) : v.source === 'extra' ? 50 : 99);
  const voices = [...byId.values()].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, 'ja'));
  return {voices, apiError};
};

/** 音声を作り直す必要があるブロック（本文が変わった or wav が無い）。マイク録音のブロックは対象外 */
export const needsTtsIds = (dir: string, narration: Narration): string[] =>
  hasReelCuts(dir) ? reelAudioNeedsIds(dir, narration) : narration.segments.filter((s) => !s.recorded).filter((s) => s.needsTts || !fs.existsSync(path.join(dir, 'narration', `${s.id}.wav`)) || (s.emotion_tag !== undefined && !taggedAudioMatches(dir, s, narration))).map((s) => s.id);

const wavDurationSec = async (file: string): Promise<number> => {
  const r = await execOk('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nokey=1', file]);
  return Math.round((Number(r.stdout.trim()) || 0) * 1000) / 1000;
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('中断されました'));
    }, {once: true});
  });

export type TtsBody = {
  text: string;
  format: 'wav';
  latency: string;
  chunk_length: number;
  normalize: boolean;
  references: never[];
  reference_id: string;
  prosody: {speed: number; volume: number};
};

/** narration.json 1 ブロック分のリクエスト body。sample_rate は wav では 400 になるので入れない */
export const ttsBody = (text: string, voiceId: string, speed: number, latency: string): TtsBody => ({
  text,
  format: 'wav',
  latency,
  chunk_length: 200,
  normalize: true,
  references: [],
  reference_id: voiceId,
  prosody: {speed, volume: 0},
});

/** Official S2 API: inline bracket cues plus prosody.speed. No binary uploads. */
export const reelTtsBody = (segment: NarrationSegment, voice: string, latency: string, config: ReelCutsConfig, emotions: EmotionTags = loadEmotionTags()): TtsBody => {
  const speech = ReelSpeechSchema.parse({...segment, line: segment.text});
  return {...ttsBody(reelFishText(speech, config, emotions), voice, speech.speed, latency), chunk_length: config.fish.chunk_length,
    normalize: config.fish.normalize, prosody: {speed: speech.speed, volume: config.fish.volume}};
};

/** Ordinary narration blocks also carry IDs; the spoken text stays tag-free. */
export const narrationTtsBody = (segment: NarrationSegment, voice: string, speed: number, latency: string, emotions: EmotionTags = loadEmotionTags()): TtsBody => {
  const tag = fishEmotionTag(segment.emotion_tag, emotions);
  return ttsBody((tag ? tag + ' ' : '') + segment.text.trim(), voice, speed, latency);
};
type ReelAudioCache = Record<string, {hash: string; size: number; mtimeMs: number}>;
const reelAudioCacheFile = (dir: string) => path.join(dir, '.studio', 'reel-tts-cache.json');
const readReelAudioCache = (dir: string): ReelAudioCache => {
  try {return JSON.parse(fs.readFileSync(reelAudioCacheFile(dir), 'utf8'));} catch {return {};}
};
const taggedAudioMatches = (dir: string, segment: NarrationSegment, narration: Narration): boolean => {
  const model = process.env.FISH_MODEL_ID?.trim() || loadSettings().tts.modelId || DEFAULT_MODEL;
  const brief = readBrief(dir);
  const persona = brief ? getPersona(brief.persona) : null;
  const body = narrationTtsBody(segment, narration.voice || persona?.narration.voiceId || '', narration.speed ?? persona?.narration.speed ?? 1.2, narration.latency || 'normal');
  const cached = readReelAudioCache(dir)[segment.id];
  try {
    const stat = fs.statSync(path.join(dir, 'narration', `${segment.id}.wav`));
    return !!cached && cached.hash === stableHash({model, body}) && stat.size === cached.size && stat.mtimeMs === cached.mtimeMs;
  } catch {return false;}
};
const reelRequestKey = (segment: NarrationSegment, narration: Narration, model: string, config: ReelCutsConfig) =>
  stableHash({model, body: reelTtsBody(segment, narration.voice, narration.latency || 'normal', config)});

/** Also used before mixing: changing voice/model/config cannot silently reuse stale WAVs. */
export const reelAudioNeedsIds = (dir: string, narration: Narration): string[] => {
  const config = loadReelCutsConfig();
  const model = process.env.FISH_MODEL_ID?.trim() || loadSettings().tts.modelId || DEFAULT_MODEL;
  const cache = readReelAudioCache(dir);
  return narration.segments.filter((seg) => {
    if (seg.recorded) return false;
    if (seg.needsTts) return true;
    const cached = cache?.[seg.id];
    try {
      const st = fs.statSync(path.join(dir, 'narration', `${seg.id}.wav`));
      return !cached || !st.isFile() || cached.hash !== reelRequestKey(seg, narration, model, config) || cached.size !== st.size || cached.mtimeMs !== st.mtimeMs;
    } catch {return true;}
  }).map((s) => s.id);
};

/**
 * 「長さが不自然」と判断する閾値。文字数から見た想定尺の何倍まで許すか。
 * Fish Audio は同じ入力でも尺が 2 倍以上ばらつくので、ここを狭くすると引き直しばかりになる。
 */
const OUTLIER_RATIO = 2.5;
/** 短い文では比率だけだと厳しすぎるので、この秒数ぶんは無条件に許す */
const OUTLIER_MARGIN_SEC = 1.0;
/** 引き直す回数の上限（超えたらそのまま採用して警告する） */
const OUTLIER_RETRIES = 2;

const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
/** 別の文なのに前のブロックと同じ音声が返ってきたとき、引き直す回数の上限 */
const DUPLICATE_RETRIES = 2;

/**
 * 生成した wav の前後の無音を削り、途中の長い間を詰める（Fish Audio は声の前後と句読点のあとに長い間を付けて返すことがある）。
 * 削れなくても音声そのものは使えるので、失敗は握りつぶす
 */
const trimEdges = async (file: string): Promise<string> => {
  const cut = await trimEdgeSilence(file).catch(() => null);
  const pause = await tightenPauses(file).catch(() => null);
  return (cut ? `（前 ${cut.headSec.toFixed(2)}秒・後ろ ${cut.tailSec.toFixed(2)}秒の無音を削除）` : '') + (pause ? `（途中の間 ${pause.count} か所を ${pause.cutSec.toFixed(2)}秒 詰めた）` : '');
};

/** 1 ブロック生成。失敗は数回まで待って再試行する */
const synth = async (env: FishEnv, body: TtsBody, signal?: AbortSignal): Promise<Buffer> => {
  // Web 画面の経路。latency・chunk_length・normalize にあたる項目は画面に無いので渡さない
  if (env.mode === 'web') return synthViaWeb({text: body.text, voiceId: body.reference_id, speed: body.prosody.speed, volume: body.prosody.volume, modelId: env.modelId}, {signal});
  let lastErr = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.apiKey}`,
        'Content-Type': 'application/json',
        'developer-id': DEVELOPER_ID,
        model: env.modelId,
      },
      body: JSON.stringify(body),
      signal,
    });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      // 中身が wav でなければ（エラー JSON がそのまま返るなど）ここで気づけるようにする
      if (buf.length < 64 || buf.subarray(0, 4).toString('ascii') !== 'RIFF') throw new Error(`wav が返ってきませんでした（${buf.length} バイト: ${buf.subarray(0, 120).toString('utf8').replace(/\s+/g, ' ')}）`);
      return buf;
    }
    const detail = (await res.text().catch(() => '')).slice(0, 300).replace(/\s+/g, ' ');
    lastErr = `HTTP ${res.status} ${detail}`;
    if (res.status === 401 || res.status === 403) throw new Error(`Fish Audio の認証に失敗しました（${lastErr}）。Settings の「音声生成」で API キーを確認してください`);
    if (!RETRY_STATUS.has(res.status) || attempt === 3) break;
    await sleep(attempt * 2000, signal);
  }
  throw new Error(`Fish Audio の生成に失敗しました（${lastErr}）`);
};

/**
 * 試聴用。ファイルを一切作らず wav のバイト列だけ返す。
 * 「この速度でどう聞こえるか」を、案件の音声を壊さずに確かめるために使う。
 */
export const synthPreview = async (
  text: string,
  opt: {voice: string; speed?: number; latency?: string; signal?: AbortSignal},
): Promise<Buffer> => {
  const env = fishEnv();
  if (!env) throw new Error(NO_FISH_KEY);
  const t = text.trim();
  if (!t) throw new Error('本文が空です');
  if (/[\r\n]/.test(t)) throw new Error('本文に改行があります（1 ブロック 1 文）');
  if (!opt.voice) throw new Error('ボイスが未設定です');
  const speed = opt.speed ?? 1.2;
  if (!(speed >= 0.5 && speed <= 2)) throw new Error(`speed が範囲外です: ${speed}（0.5〜2.0）`);
  // 長文を丸ごと作ると待たされるので、試聴は先頭 60 文字まで
  return synth(env, ttsBody([...t].slice(0, 60).join(''), opt.voice, speed, opt.latency || 'normal'), opt.signal);
};

/**
 * 1 本だけ好きな文を好きな場所に書き出す（トライアルリールのフック差し替え用）。
 * narration.json を経由しないので、案件の音声を壊さずに別 id の wav を作れる。
 */
export const synthOne = async (
  text: string,
  opt: {voice: string; speed?: number; latency?: string; out: string; signal?: AbortSignal},
): Promise<number> => {
  const env = fishEnv();
  if (!env) throw new Error(NO_FISH_KEY);
  if (!text.trim()) throw new Error('本文が空です');
  if (/[\r\n]/.test(text)) throw new Error('本文に改行があります（1 ブロック 1 文）');
  if (!opt.voice) throw new Error('ボイスが未設定です');
  const speed = opt.speed ?? 1.2;
  if (!(speed >= 0.5 && speed <= 2)) throw new Error(`speed が範囲外です: ${speed}`);
  fs.mkdirSync(path.dirname(opt.out), {recursive: true});
  const buf = await synth(env, ttsBody(text.trim(), opt.voice, speed, opt.latency || 'normal'), opt.signal);
  fs.writeFileSync(opt.out, buf);
  await trimEdges(opt.out);
  return wavDurationSec(opt.out);
};

export type TtsOptions = {
  /** 音声が既にあるブロックも作り直す */
  force?: boolean;
  /** 指定した id だけ（省略＝要再生成のもの全部） */
  ids?: string[];
  onLine?: (line: string) => void;
  onProgress?: (done: number, total: number, phase: string) => void;
  signal?: AbortSignal;
};

export type TtsResult = {made: string[]; skipped: string[]; chars: number; voice: string; modelId: string};

/**
 * narration.json のブロックを wav にする。
 * 1 本作るごとに narration.json を書き戻すので、途中で止めても済んだ分は残る。
 */
export const generateTts = async (projectDir: string, opt: TtsOptions = {}): Promise<TtsResult> => {
  const log = opt.onLine ?? (() => {});
  const env = fishEnv();
  if (!env) throw new Error(NO_FISH_KEY);
  const narration = readNarration(projectDir);
  if (!narration) throw new Error('narration.json が無いので音声を作れません（先に「AI にナレーションを書いてもらう」）');
  if (!narration.segments.length) throw new Error('narration.json の segments が空です');

  const brief = readBrief(projectDir);
  const persona = brief ? getPersona(brief.persona) : null;
  const voice = narration.voice || persona?.narration.voiceId;
  if (!voice)
    throw new Error(
      `ボイスが未設定です（人格 ${brief?.persona ?? '?'}）。Render の「ボイス」で選ぶか、Settings の「人格」でボイスを入れてください`,
    );
  if ((await voiceExists(voice, {signal: opt.signal})) === false)
    throw new Error(`このボイスは Fish Audio にありません（消された可能性）: ${narration.voiceTitle ?? voice}\n  Render の「ボイス」で選び直してください`);
  const speed = narration.speed ?? persona?.narration.speed ?? 1.2;
  if (!(speed >= 0.5 && speed <= 2)) throw new Error(`speed が範囲外です: ${speed}（0.5〜2.0）`);
  const latency = narration.latency || 'normal';
  const reelConfig = hasReelCuts(projectDir) ? loadReelCutsConfig() : null;
  const hasEmotions = narration.segments.some(seg => seg.emotion_tag !== undefined);
  const emotionConfig = reelConfig || hasEmotions ? loadEmotionTags() : undefined;
  if (narration.segments.some(seg => !!seg.emotion_tag) && !fishModelSupportsTags(env.modelId)) throw new Error('感情タグ付きの音声生成には Fish Audio の S2 系か Drama 3 のモデルを選んでください');
  if (reelConfig && !reelConfig.fish.supported_models.some((model) => model === env.modelId)) throw new Error(`共通カットの音声生成には設定の supported_models にあるモデル（S2 系・Drama 3）を選んでください: ${env.modelId}`);
  const bodyFor = (seg: NarrationSegment) => reelConfig ? reelTtsBody(seg, voice, latency, reelConfig, emotionConfig) : seg.emotion_tag !== undefined ? narrationTtsBody(seg, voice, speed, latency, emotionConfig) : ttsBody(seg.text.trim(), voice, speed, latency);
  const cacheFile = reelAudioCacheFile(projectDir);
  const audioCache = readReelAudioCache(projectDir);
  const keyFor = (seg: NarrationSegment) => stableHash({model: env.modelId, body: bodyFor(seg)});
  const cachedAudio = (seg: NarrationSegment) => {
    const cached = audioCache[seg.id];
    const file = path.join(projectDir, 'narration', `${seg.id}.wav`);
    if (!cached || !fs.existsSync(file)) return false;
    const stat = fs.statSync(file);
    return cached.hash === keyFor(seg) && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs;
  };

  const outDir = path.join(projectDir, 'narration');
  fs.mkdirSync(outDir, {recursive: true});

  const want = new Set(opt.ids ?? (opt.force ? narration.segments.map((s) => s.id) : narration.segments.filter((s) => s.needsTts || !fs.existsSync(path.join(outDir, `${s.id}.wav`)) || ((reelConfig || s.emotion_tag !== undefined) && !cachedAudio(s))).map(s => s.id)));
  // マイク録音のブロックは force・id 指定でも作り直さない（録った声を TTS で潰さない）
  for (const s of narration.segments) if (s.recorded) want.delete(s.id);
  const targets = narration.segments.filter((s) => want.has(s.id));
  const skipped = narration.segments.filter((s) => !want.has(s.id)).map((s) => s.id);
  if (!targets.length) {
    log('作り直しが必要なブロックはありません');
    return {made: [], skipped, chars: 0, voice, modelId: env.modelId};
  }
  const empty = targets.find((s) => !s.text.trim());
  if (empty) throw new Error(`${empty.id} の本文が空です。先に文言を入れてください`);
  // テロップ由来の改行は画面上のレイアウト。本文を言い換えず、そのまま音声に渡す。
  const multiline = targets.find((s) => /[\r\n]/.test(s.text) && !s.fromTelop && !reelConfig);
  if (multiline) throw new Error(`${multiline.id} の本文に改行があります。1 ブロック 1 文にしてください`);

  const totalChars = targets.reduce((n, s) => n + [...s.text].length, 0);
  log(`ボイス ${narration.voiceTitle ?? voice} / speed ${speed} / latency ${latency} / model ${env.modelId}（${env.mode === 'web' ? '経路' : 'キー'}: ${env.source}）`);
  log(`${targets.length} ブロック・${totalChars} 文字を生成します`);

  const made: string[] = [];
  // 書き戻しは id で引く（GUI 側で並べ替えられていても取り違えない）
  const patch = (id: string, fn: (s: NarrationSegment) => void) => {
    const cur = readNarration(projectDir);
    if (!cur) return;
    const seg = cur.segments.find((s) => s.id === id);
    if (!seg) return;
    const target = targets.find((s) => s.id === id);
    if (target && (cur.voice !== narration.voice || cur.latency !== narration.latency || cur.speed !== narration.speed || keyFor(seg) !== keyFor(target))) {
      log(`  ${id}: 生成中に原稿または音声設定が変わったため、再生成待ちのまま保持します`);
      return;
    }
    fn(seg);
    writeNarration(projectDir, cur);
  };

  // Fish Audio の出力は決定的でなく、**同じ文でも極端に長い当たり**が出る
  // （実測: 21 文字で 1.02〜29.78 秒。2026-09-12）。そのまま採用すると後続のブロックに
  // かぶって動画全体の音が壊れるので、文字数から見た妥当な範囲を外れたら引き直す。
  const cpsMeasured = persona?.narration.charsPerSecMeasured ?? 8.5;
  const outlier = (chars: number, dur: number) => {
    const expect = chars / cpsMeasured;
    return dur > expect * OUTLIER_RATIO + OUTLIER_MARGIN_SEC || dur < expect / OUTLIER_RATIO - OUTLIER_MARGIN_SEC;
  };
  const rerolled: string[] = [];
  // Web 画面の経路は「いま作った音声」を画面の通信から拾うので、前のブロックの音声を取り違えることがあった。
  // 別の文なのに中身がまったく同じ音声は取り違えなので、保存せずに引き直す
  const madeAudio = new Map<string, {id: string; text: string}>();

  for (const [i, seg] of targets.entries()) {
    if (opt.signal?.aborted) break;
    opt.onProgress?.(i, targets.length, seg.id);
    const file = path.join(outDir, `${seg.id}.wav`);
    const chars = [...seg.text].length;
    let dur = 0;
    let tries = 0;
    let dupTries = 0;
    let trimNote = '';
    for (;;) {
      const body = bodyFor(seg);
      const buf = await synth(env, body, opt.signal);
      if (env.mode === 'web') {
        const sum = createHash('sha1').update(buf).digest('hex');
        const same = madeAudio.get(sum);
        if (same && same.text !== body.text) {
          if (++dupTries > DUPLICATE_RETRIES) throw new Error(`${seg.id} の音声が ${same.id} と同じ内容で返ってきます（Web 画面から前のブロックの音声を受け取っています）。少し待ってから「音声を生成」をやり直してください`);
          log(`  ${seg.id}: ${same.id} と同じ音声が返ってきたので引き直します（${dupTries}/${DUPLICATE_RETRIES}）`);
          continue;
        }
        madeAudio.set(sum, {id: seg.id, text: body.text});
      }
      tries++;
      fs.writeFileSync(file, buf);
      trimNote = await trimEdges(file);
      dur = await wavDurationSec(file);
      if (!outlier(chars, dur) || tries > OUTLIER_RETRIES) break;
      log(`  ${seg.id} ${dur.toFixed(2)}s は ${chars}字 に対して不自然なので引き直します（${tries}/${OUTLIER_RETRIES}）`);
      rerolled.push(seg.id);
    }
    if (reelConfig || seg.emotion_tag !== undefined) {
      const stat = fs.statSync(file);
      audioCache[seg.id] = {hash: keyFor(seg), size: stat.size, mtimeMs: stat.mtimeMs};
      writeJsonAtomic(cacheFile, audioCache);
    }
    patch(seg.id, (s) => {
      s.durSec = dur;
      if (!reelConfig) delete s.trimSec;
      // 作り直した音声は頭の位置も変わるので、頭のカットは外す
      delete s.startSec;
      delete (s as {needsTts?: boolean}).needsTts;
    });
    if (reelConfig && seg.trimSec && dur > seg.trimSec) log(`  ! ${seg.id}: 音声 ${dur.toFixed(2)}秒 が発話枠 ${seg.trimSec.toFixed(2)}秒 を超えます。末尾を切るため、カット尺・話速・台詞を調整してください`);
    made.push(seg.id);
    const note = outlier(chars, dur) ? ' ← 引き直しても不自然。聴いて確認してください' : tries > 1 ? `（${tries} 回目）` : '';
    log(`  ${seg.id} ${chars}字 → ${dur.toFixed(2)}s（${(chars / Math.max(dur, 0.01)).toFixed(1)} 字/秒）${note}${trimNote}`);
  }
  if (rerolled.length) log(`※ 長さが不自然で引き直したブロック: ${[...new Set(rerolled)].join(', ')}`);
  opt.onProgress?.(targets.length, targets.length, '完了');

  // 実測が入ったので、重なり・尺はみ出しをここで見ておく（GUI の警告と同じ判定）
  const after = readNarration(projectDir);
  const cps = persona?.narration.charsPerSecMeasured ?? 8.5;
  const findings = after ? checkNarration(after, {estimate: (s) => [...s.text].length / cps}) : [];
  for (const f of findings) log(`  ! ${f}`);
  log(`音声生成 完了: ${made.length} 本 / ${totalChars} 文字`);
  return {made, skipped, chars: totalChars, voice, modelId: env.modelId};
};
