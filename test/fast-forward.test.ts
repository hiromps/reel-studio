import {describe, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {validateCuts} from '@shared/validate';
import {isFixedCut, fitCutsToNarration} from '@shared/fit';
import {planCuts} from '@shared/plan';
import {FORMAT_SPECS} from '@shared/format-specs';
import {FASTFORWARD_RATE_MAX, cutDurationSec, cutFrames, isFastForward} from '@shared/timeline';
import {UsableRangeSchema} from '@shared/schema/catalog';
import type {ReelData} from '@shared/schema/cuts';
import {makeBrief, makeCatalog, makeClip, richClips} from './helpers';

const reel = (cuts: ReelData['cuts']): ReelData => ({fps: 30, theme: 'pop', cuts});
const codes = (r: {code: string}[]) => r.map((i) => i.code);
// 階段を降りる素材（8 秒）を 4 倍速にして 2 秒
const stairs = (extra: Record<string, unknown> = {}) => ({id: 'c01', src: 'uploads/04_kaidan.mp4', inSec: 0, outSec: 8, playbackRate: 4, main: {text: '地下へ'}, ...extra});

describe('早送り（2 倍超）— validate', () => {
  it('4 倍は E にならず、尺は早送り後で数える', () => {
    const d = reel([stairs()]);
    const r = validateCuts(d);
    expect(codes(r.errors)).not.toContain('PLAYBACK_RATE_RANGE');
    expect(codes(r.errors)).not.toContain('CUT_TOO_LONG'); // 元 8 秒でも早送り後は 2 秒
    expect(codes(r.warnings)).not.toContain('PLAYBACK_RATE_UNUSUAL');
    expect(cutDurationSec(d.cuts[0])).toBe(2);
    expect(cutFrames(d.cuts[0], 30)).toBe(60);
    expect(isFastForward(d.cuts[0])).toBe(true);
  });
  it('2 倍のまま 8 秒は 4 秒なので CUT_TOO_LONG', () => {
    const r = validateCuts(reel([stairs({playbackRate: 2})]));
    expect(codes(r.errors)).toContain('CUT_TOO_LONG');
  });
  it('上限（8 倍）を超えると PLAYBACK_RATE_RANGE', () => {
    expect(codes(validateCuts(reel([stairs({playbackRate: FASTFORWARD_RATE_MAX})])).errors)).not.toContain('PLAYBACK_RATE_RANGE');
    expect(codes(validateCuts(reel([stairs({playbackRate: 8.5})])).errors)).toContain('PLAYBACK_RATE_RANGE');
  });
  it('会話クリップ（subs）は早送り禁止', () => {
    const r = validateCuts(reel([{...stairs(), main: undefined, subs: [{text: 'こんにちは', startSec: 0, endSec: 1, orientation: 'horizontal'}]}]));
    expect(codes(r.errors)).toContain('CONVERSATION_RATE');
    expect(r.errors.find((e) => e.code === 'CONVERSATION_RATE')?.message).toContain('早送り禁止');
  });
  it('発話のある素材（catalog のタグ）は早送り禁止、無ければ通る', () => {
    const talk = makeClip({id: '04', slug: 'kaidan', dur: 8, kind: 'person', speech: true});
    const quiet = makeClip({id: '04', slug: 'kaidan', dur: 8, kind: 'detail'});
    const cut = stairs({src: talk.src});
    expect(codes(validateCuts(reel([cut]), {catalog: makeCatalog('t', [talk])}).errors)).toContain('CONVERSATION_RATE');
    expect(codes(validateCuts(reel([{...cut, src: quiet.src}]), {catalog: makeCatalog('t', [quiet])}).errors)).not.toContain('CONVERSATION_RATE');
  });
  it('テロップの最低表示時間は早送り後の尺で判定する', () => {
    // 元 4 秒 ÷ 8 = 0.5 秒。13 文字のテロップは読めない → E
    const r = validateCuts(reel([stairs({outSec: 4, playbackRate: 8, main: {text: '地下に降りていくよ'}})]));
    expect(codes(r.errors)).toContain('TELOP_MIN_DISPLAY');
  });
  it('既存の倍速（1.25・1.5）の警告は変わらない', () => {
    expect(codes(validateCuts(reel([stairs({outSec: 3, playbackRate: 1.75})])).warnings)).toContain('PLAYBACK_RATE_UNUSUAL');
    expect(codes(validateCuts(reel([stairs({outSec: 3, playbackRate: 1.5})])).warnings)).not.toContain('PLAYBACK_RATE_UNUSUAL');
  });
});

describe('早送り — fit / plan / schema / engine', () => {
  it('尺合わせでは早送りのカットを固定扱いにする（刻まない・伸ばさない）', () => {
    expect(isFixedCut(stairs() as never)).toBe(true);
    expect(isFixedCut({...stairs(), playbackRate: 1.5} as never)).toBe(false);
    const d = reel([{id: 'c01', src: 'a.mp4', inSec: 0, outSec: 2, main: {text: 'A'}}, stairs({src: 'b.mp4'}), {id: 'c03', src: 'c.mp4', inSec: 0, outSec: 2, main: {text: 'C'}}]);
    const r = fitCutsToNarration(d, {voice: 'v', videoSec: 0, segments: [{id: 'n1', at: 0, durSec: 4.2, text: 'あ'}]}, {clipDurationOf: () => 8, clips: []});
    const kept = r.cuts.cuts.find((c) => c.src === 'b.mp4');
    expect(kept && {inSec: kept.inSec, outSec: kept.outSec, playbackRate: kept.playbackRate}).toEqual({inSec: 0, outSec: 8, playbackRate: 4});
  });
  it('usableRanges の rate は 2 倍超〜8 倍だけ受け付ける', () => {
    expect(UsableRangeSchema.safeParse({inSec: 0, outSec: 8, rate: 4}).success).toBe(true);
    expect(UsableRangeSchema.safeParse({inSec: 0, outSec: 8, rate: 1.5}).success).toBe(false);
    expect(UsableRangeSchema.safeParse({inSec: 0, outSec: 8, rate: 9}).success).toBe(false);
    expect(UsableRangeSchema.parse({inSec: 0, outSec: 8}).rate).toBeUndefined();
  });
  it('reel plan: rate 付きの区間は丸ごと指定倍率で 1 カットに使う', () => {
    const clips = richClips();
    clips.push(makeClip({id: '30', slug: 'kaidan', dur: 8, kind: 'detail', angle: 'mid', sizzle: 3, subject: '階段', ranges: [{inSec: 0, outSec: 8, label: 'best', rate: 4}]}));
    const brief = makeBrief({persona: 'standard', format: 'F7', hook: {clipId: '30', text: '地下に降りる'}, shop: {name: 'テスト', area: '北新地', genre: '鮨', pr: false}});
    const r = planCuts({catalog: makeCatalog('t', clips), brief, options: {now: '2026-11-29T00:00:00.000Z'}});
    const c = r.cuts.cuts.find((x) => x.src.includes('30_kaidan'));
    expect(c?.playbackRate).toBe(4);
    expect(cutDurationSec(c!)).toBe(2);
    expect(codes(validateCuts({...r.cuts, cuts: r.cuts.cuts.map((x) => (x === c ? {...x, main: {text: '地下へ'}} : x))}, {spec: FORMAT_SPECS.F7}).errors)).not.toContain('PLAYBACK_RATE_RANGE');
  });
  it('描画エンジンは 2 倍超で元の音を無音にする', () => {
    const src = readFileSync(path.resolve(__dirname, '../engine/src/GourmetReel.tsx'), 'utf8');
    expect(src).toMatch(/playbackRate=\{cut\.playbackRate \?\? 1\} muted=\{\(cut\.playbackRate \?\? 1\) > 2\}/);
  });
});
