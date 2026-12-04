// narration.json（既存契約）。narration-tts.md §6 のフォーマット。
import {z} from 'zod';
import {EmotionValueSchema} from '../emotion-tags';

export const NarrationSegmentSchema = z
  .object({
    id: z.string(), // narration/<id>.wav と一対一
    label: z.string().max(80).optional(), // 画面に表示する名前。音声ファイルの ID とは独立
    at: z.number(), // 配置秒
    durSec: z.number().optional(), // ffprobe 実測
    trimSec: z.number().positive().optional(), // 使う範囲の終わり（wav の頭からの秒）。元の wav は残す
    startSec: z.number().min(0).optional(), // 使う範囲の始まり（wav の頭から飛ばす秒）。省略＝0
    /** このブロックだけの音量の増減（dB）。0 が既定。声の音量ならし（speechnorm）の後に掛けるので差が残る */
    gainDb: z.number().min(-30).max(12).optional(),
    /** このブロックの再生速度（倍）。1 が既定。音程は保つ（ffmpeg の atempo）。動画上の長さは「使う範囲 ÷ rate」 */
    rate: z.number().min(0.5).max(2).optional(),
    text: z.string(),
    emotion_tag: EmotionValueSchema.optional(),
    /** マイクで録音した音声。text はメモ扱いで、TTS で作り直さない（声やモデルを変えても wav はそのまま） */
    recorded: z.boolean().optional(),
    /** 外部の音声ファイルから読み込んだときの元のファイル名（表示用）。recorded と一緒に付く */
    sourceFile: z.string().max(200).optional(),
  })
  .passthrough();
export type NarrationSegment = z.infer<typeof NarrationSegmentSchema>;

/**
 * 効果音 1 個。ナレーションと同じ 1 本のタイムラインに乗せるので narration.json に置く
 * （narrationGainDb / ambientGain と同じ「音の設計」の一部）。
 * 音源ファイルそのものは公開リポジトリに入れない（効果音ラボは再配布禁止）ので、
 * file は効果音ライブラリ（<dataRoot>/sfx/）からの相対パスで持つ。
 */
export const SfxSchema = z
  .object({
    id: z.string(),
    /** 動画の先頭からの配置秒 */
    at: z.number().min(0),
    /** sfx/ からの相対パス（例 alarm-clock.mp3） */
    file: z.string(),
    /** 何の役割で置いたか（自動配置・統一感の管理に使う） */
        role: z.string().optional(),
    /** 頭から使う長さ（秒）。長い素材を丸ごと鳴らさないため。省略＝全部 */
    trimSec: z.number().positive().optional(),
    /** 末尾のフェードアウト秒。trim の切り口を目立たせない */
    fadeOutSec: z.number().min(0).optional(),
    /** 音量の増減（dB）。0 が素材そのまま */
    gainDb: z.number().min(-30).max(12).optional(),
    /** 画面に出さないメモ（どの音か分かるように） */
    label: z.string().optional(),
  })
  .passthrough();
export type Sfx = z.infer<typeof SfxSchema>;

/**
 * BGM（動画全体に敷く音楽）。案件に 1 本。効果音と同じく音源は効果音ライブラリ（<dataRoot>/sfx/）に置き、
 * file はそこからの相対パス（既定の置き場は sfx/BGM/）。尺は動画に合わせて自動で切る（短ければループ）。
 * 合成の実体は scripts/mix-narration.cjs。既定値は shared/bgm.ts の BGM_DEFAULTS と同じ値をスクリプトにも直書きしている
 */
export const BgmSchema = z
  .object({
    /** sfx/ からの相対パス（例 BGM/cafe.mp3） */
    file: z.string().min(1),
    /** 表示名 */
    label: z.string().optional(),
    /** 音量（dB）。0 が素材そのまま。BGM は声の下に敷くので既定は大きく下げる（-18） */
    gainDb: z.number().min(-40).max(6).optional(),
    /** 曲の頭から飛ばす秒（イントロを飛ばしてサビから使う等）。省略＝0 */
    startSec: z.number().min(0).max(3600).optional(),
    /** 動画の頭のフェードイン秒 */
    fadeInSec: z.number().min(0).max(10).optional(),
    /** 動画の終わりのフェードアウト秒 */
    fadeOutSec: z.number().min(0).max(10).optional(),
    /** 曲が動画より短いときに繰り返すか。既定 true（false なら曲が終わったら無音） */
    loop: z.boolean().optional(),
    /** ナレーションが鳴っている間だけ BGM を自動で下げる（ダッキング）。既定 true */
    duck: z.boolean().optional(),
  })
  .passthrough();
export type Bgm = z.infer<typeof BgmSchema>;

/**
 * 声の大きさ（narrationGainDb）の既定。narration.json に指定が無い案件はこれで混ぜる。
 * scripts/mix-narration.cjs は TS を読めないので同じ値を直書きしている。変えるときは両方直す
 */
export const NARRATION_GAIN_DB_DEFAULT = 8;

/** 仕上がり全体の音量の目標（LUFS）の既定と範囲。scripts/mix-narration.cjs にも同じ値を直書きしている */
export const MASTER_LUFS_DEFAULT = -14;
export const MASTER_LUFS_MIN = -18;
export const MASTER_LUFS_MAX = -9;

export const NarrationSchema = z
  .object({
    voice: z.string(),
    voiceTitle: z.string().optional(),
    latency: z.string().optional(),
    speed: z.number().optional(),
    temperature: z.number().optional(),
    videoSec: z.number().optional(),
    /** ナレーション帯域に足すゲイン（dB）。省略時は NARRATION_GAIN_DB_DEFAULT。上げると声が前に出る（混合後に -14 LUFS へ正規化される） */
    narrationGainDb: z.number().min(-12).max(12).optional(),
    /** 仕上がり全体の音量の目標（LUFS）。省略時は MASTER_LUFS_DEFAULT。上げると全体が大きくなり、上限（-1 dBFS）を超える瞬間だけリミッターが抑える */
    masterLufs: z.number().min(MASTER_LUFS_MIN).max(MASTER_LUFS_MAX).optional(),
    /** 元素材の環境音の音量（0〜1）。既定 0.22。下げるとナレーションが相対的に立つ */
    ambientGain: z.number().min(0).max(1).optional(),
    /** 効果音の全体音量（dB）。個々の gainDb に足される */
    sfxGainDb: z.number().min(-30).max(12).optional(),
    note: z.string().optional(),
    segments: z.array(NarrationSegmentSchema),
    /** 効果音。順番は問わない（at が位置） */
    sfx: z.array(SfxSchema).optional(),
    /** BGM。省略＝BGM なし */
    bgm: BgmSchema.optional(),
  })
  .passthrough();
export type Narration = z.infer<typeof NarrationSchema>;
