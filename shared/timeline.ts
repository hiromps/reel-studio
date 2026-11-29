// タイムライン計算。GourmetReel.tsx の cutFrames / calcTotalFrames / telopGroups と同一式（テストでエンジン実装と突合する）。
import type {Cut, MainTelopDef, ReelData} from './schema/cuts';

type CutTiming = Pick<Cut, 'inSec' | 'outSec' | 'playbackRate'>;
type Timeline = {fps: number; cuts: CutTiming[]};

/** 通常の倍速の上限。これを超える倍率は「早送り」（元の音は無音・会話クリップでは使えない） */
export const NORMAL_RATE_MAX = 2;
/** 早送りの上限 */
export const FASTFORWARD_RATE_MAX = 8;
/** 画面の選択肢に出す早送りの倍率 */
export const FASTFORWARD_RATES: readonly number[] = [3, 4, 6, 8];
/** 早送り（2 倍超）か */
export const isFastForward = (c: {playbackRate?: number}): boolean => (c.playbackRate ?? 1) > NORMAL_RATE_MAX;

/** カット尺（フレーム数）。倍速時は実時間が縮む。エンジンと同一式 */
export const cutFrames = (c: CutTiming, fps: number): number =>
  Math.max(1, Math.round(((c.outSec - c.inSec) / (c.playbackRate ?? 1)) * fps));

/** カットの実時間（秒）。フレーム丸め前 */
export const cutDurationSec = (c: CutTiming): number => (c.outSec - c.inSec) / (c.playbackRate ?? 1);

export const calcTotalFrames = (data: Timeline): number => data.cuts.reduce((sum, c) => sum + cutFrames(c, data.fps), 0);

export const totalSec = (data: Timeline): number => calcTotalFrames(data) / data.fps;

export type CutRange = {index: number; from: number; dur: number; startSec: number; durSec: number; endSec: number};

/** 各カットの開始フレーム・尺 */
export const cutRanges = (data: Timeline): CutRange[] => {
  let from = 0;
  return data.cuts.map((c, index) => {
    const dur = cutFrames(c, data.fps);
    const r: CutRange = {
      index,
      from,
      dur,
      startSec: from / data.fps,
      durSec: dur / data.fps,
      endSec: (from + dur) / data.fps,
    };
    from += dur;
    return r;
  });
};

/** N 番目（0 始まり）のカットの開始フレーム */
export const cutStartFrame = (data: Timeline, index: number): number => {
  let from = 0;
  for (let i = 0; i < index && i < data.cuts.length; i++) from += cutFrames(data.cuts[i], data.fps);
  return from;
};

export type TelopGroup = {from: number; dur: number; def: MainTelopDef; cutIndices: number[]};

/**
 * 同一 main.text かつ同一 orientation・size で連続するカットを 1 グループにまとめる（エンジンの telopGroups と同一判定）。
 * subs を持つカットはグループ対象外。boundaries は編集画面で選択中の範囲を隣と結合しないための境界。
 */
export const telopGroupsOf = (data: Pick<ReelData, 'fps' | 'cuts'>, boundaries?: ReadonlySet<number>): TelopGroup[] => {
  const groups: TelopGroup[] = [];
  let cursor = 0;
  data.cuts.forEach((cut, i) => {
    const dur = cutFrames(cut, data.fps);
    if (cut.main && !cut.subs) {
      const last = groups[groups.length - 1];
      const continuous =
        last &&
        last.from + last.dur === cursor &&
        !boundaries?.has(i) &&
        last.def.text === cut.main.text &&
        (last.def.orientation ?? 'vertical') === (cut.main.orientation ?? 'vertical') &&
        last.def.size === cut.main.size;
      if (continuous) {
        last.dur += dur;
        last.cutIndices.push(i);
      } else {
        groups.push({from: cursor, dur, def: cut.main, cutIndices: [i]});
      }
    }
    cursor += dur;
  });
  return groups;
};

/** 秒をフレームグリッドに丸める（小数 3 桁） */
export const snapSec = (sec: number, fps: number): number => Math.round((Math.round(sec * fps) / fps) * 1000) / 1000;

export const round3 = (n: number): number => Math.round(n * 1000) / 1000;
