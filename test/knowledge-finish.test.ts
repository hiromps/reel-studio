import {describe, expect, it} from 'vitest';
import {KnowledgeFinishSchema, applyFinishCuts, applyFinishSfx, applyFinishVoices, finishPrompt, finishVoiceSegmentId, telopSpan} from '../shared/knowledge-finish';
import {assignSounds, sfxCandidates, type SfxLibrary} from '../shared/sfx';
import type {ReelData} from '../shared/schema';
import type {Narration, Sfx} from '../shared/schema/narration';

const GREET_ID = 'e7331e8d-8c56-4ff4-8c83-0cf01114a057';
const CLOSE_ID = 'e32f1b1d-6f52-46d3-a463-40de198710c8';

const finish = KnowledgeFinishSchema.parse({
  inserts: [
    {
      label: '挨拶',
      atSec: 3.2,
      cuts: [
        {original: '後ろ向き', inSec: 1.9, outSec: 2.7, telop: 'どうも、おいしーを届ける'},
        {original: '横向き', inSec: 1.7, outSec: 2.5, telop: 'おっしーです！'},
      ],
    },
  ],
  voices: [
    {telop: 'どうも、おいしーを届ける', libraryId: GREET_ID},
    {telop: '詳細はキャプションへ', libraryId: CLOSE_ID, offsetSec: -0.05},
  ],
  sfx: [
    {role: 'hook', trimSec: 1},
    {telop: 'おっしーです！', file: '07_場面転換/ピューンと逃げる.mp3', gainDb: -4, trimSec: 1},
  ],
});

const findClip = (original: string) => (original === '後ろ向き' ? {src: 'uploads/70_back.mov', durationSec: 5} : original === '横向き' ? {src: 'uploads/71_side.mov', durationSec: 5} : undefined);

/** 0.8 秒 × n カット。texts は 1 カットずつのテロップ */
const cutsOf = (texts: string[], srcs: string[] = []): ReelData =>
  ({
    fps: 30,
    theme: 'pop',
    cuts: texts.map((t, i) => ({id: `c${String(i + 1).padStart(2, '0')}`, src: srcs[i] ?? `uploads/${String(i + 1).padStart(2, '0')}_x.mov`, inSec: 0, outSec: 0.8, main: {text: t}})),
  }) as ReelData;

const sec = (d: ReelData) => Math.round(d.cuts.reduce((n, c) => n + (c.outSec - c.inSec), 0) * 100) / 100;

describe('決まったカット（挨拶）', () => {
  it('挨拶が無い台本には、フックの後ろに入れて、長く続く所から同じ本数を外す', () => {
    const data = cutsOf(['フック', 'フック', 'フック', 'フック', '場所', '場所', '料理', '料理', '料理', '締め', '締め']);
    const r = applyFinishCuts(data, finish, findClip);
    expect(r.changed).toBe(true);
    expect(r.cuts.cuts.map((c) => (c.main as {text: string}).text)).toEqual(['フック', 'フック', 'フック', 'フック', 'どうも、おいしーを届ける', 'おっしーです！', '場所', '場所', '料理', '締め', '締め']);
    // フック（4 カット）と締めは崩さず、料理（3 カット）から 2 本外す
    expect(r.cuts.cuts[4]).toMatchObject({src: 'uploads/70_back.mov', inSec: 1.9, outSec: 2.7});
    expect(r.cuts.cuts[5]).toMatchObject({src: 'uploads/71_side.mov', inSec: 1.7, outSec: 2.5});
    expect(sec(r.cuts)).toBe(sec(data));
    expect(r.cuts.cuts.filter((c) => (c.main as {text: string}).text === 'フック')).toHaveLength(4);
  });

  it('台本が挨拶のテロップを書いていれば、素材と切り出し位置だけ揃える（二度目は何もしない）', () => {
    const data = cutsOf(['フック', 'フック', 'フック', 'フック', 'どうも、おいしーを届ける', 'おっしーです！', '料理', '締め']);
    const r = applyFinishCuts(data, finish, findClip);
    expect(r.cuts.cuts).toHaveLength(8);
    expect(r.cuts.cuts[4]).toMatchObject({id: 'c05', src: 'uploads/70_back.mov', inSec: 1.9, outSec: 2.7});
    expect(r.cuts.cuts[5]).toMatchObject({id: 'c06', src: 'uploads/71_side.mov', inSec: 1.7, outSec: 2.5});
    const again = applyFinishCuts(r.cuts, finish, findClip);
    expect(again.changed).toBe(false);
    expect(again.log).toEqual([]);
  });

  it('台本が挨拶の言い回しを変えていても同じカットとして扱い、二重に入れない（テロップは決まりの文言に戻す）', () => {
    const data = cutsOf(['フック', 'フック', 'フック', 'フック', 'どうも、おいしーを届ける', 'おっしー！', '料理', '締め']);
    const r = applyFinishCuts(data, finish, findClip);
    expect(r.cuts.cuts).toHaveLength(8);
    expect(r.cuts.cuts.map((c) => (c.main as {text: string}).text)).toEqual(['フック', 'フック', 'フック', 'フック', 'どうも、おいしーを届ける', 'おっしーです！', '料理', '締め']);
    expect(r.cuts.cuts[5]).toMatchObject({id: 'c06', src: 'uploads/71_side.mov', inSec: 1.7, outSec: 2.5});
    expect(applyFinishCuts(r.cuts, finish, findClip).changed).toBe(false);
  });

  it('決まりの素材をすでに当ててあるカットは、テロップが違っても同じカットとして扱う', () => {
    const data = cutsOf(['フック', 'フック', 'フック', 'フック', 'どうも、おいしーを届ける', 'ジャンプ', '料理', '締め'], ['', '', '', '', '', 'uploads/71_side.mov']);
    const r = applyFinishCuts(data, finish, findClip);
    expect(r.cuts.cuts).toHaveLength(8);
    expect(r.cuts.cuts[5]).toMatchObject({src: 'uploads/71_side.mov', inSec: 1.7, outSec: 2.5, main: {text: 'おっしーです！'}});
  });

  it('外せる所が 2 カットの組しか無ければそこから外す（フックと締めは崩さない）', () => {
    const data = cutsOf(['フック', 'フック', 'フック', 'フック', '場所', '場所', '料理', '料理', '締め', '締め']);
    const r = applyFinishCuts({...data, cuts: data.cuts.map((c, i) => (i < 4 ? {...c, main: {text: `フック${Math.floor(i / 2)}`}} : c))} as ReelData, finish, findClip);
    const texts = r.cuts.cuts.map((c) => (c.main as {text: string}).text);
    expect(texts.filter((t) => t.startsWith('フック'))).toHaveLength(4);
    expect(texts.filter((t) => t === '締め')).toHaveLength(2);
    expect(sec(r.cuts)).toBe(8);
  });

  it('固定素材が読み込まれていなければ入れずに知らせる', () => {
    const r = applyFinishCuts(cutsOf(['フック', '料理']), finish, () => undefined);
    expect(r.changed).toBe(false);
    expect(r.log[0]).toMatch(/^! 挨拶: 素材が見つからない/);
  });
});

describe('決まった録音', () => {
  const cuts = cutsOf(['フック', 'フック', 'フック', 'フック', 'どうも、おいしーを届ける', 'おっしーです！', '料理', '料理', '詳細はキャプションへ', '詳細はキャプションへ']);
  const audio = (id: string) =>
    id === GREET_ID ? {id, title: '挨拶', text: 'どうも、おいしーを届ける、おっしーです！', durSec: 2.22, startSec: 0.2, trimSec: 1.97} : id === CLOSE_ID ? {id, title: '締め', text: '詳細はキャプションへ', durSec: 1.26} : undefined;
  const narration: Narration = {
    voice: 'v',
    segments: [
      {id: 'n1', at: 0.1, text: '[明るく]この<emphasis>ワゴン</emphasis>来たら勝ち！'},
      {id: 'n2', at: 3.2, text: 'どうも、おいしーを届けるおっしーです'},
      {id: 'n3', at: 5, text: '炙りたての和牛が食べ放題'},
      {id: 'n4', at: 6.4, text: '詳細はキャプションへ！'},
    ],
  } as Narration;

  it('テロップの頭に録音を置き、同じ文を読む TTS のブロックを外す', () => {
    const r = applyFinishVoices(cuts, narration, finish, audio);
    expect(r.narration.segments.map((s) => s.id)).toEqual(['n1', finishVoiceSegmentId(GREET_ID), 'n3', finishVoiceSegmentId(CLOSE_ID)]);
    expect(r.narration.segments[1]).toMatchObject({at: 3.2, durSec: 2.22, startSec: 0.2, trimSec: 1.97, recorded: true});
    expect(r.narration.segments[3]).toMatchObject({at: 6.35, durSec: 1.26, recorded: true});
    expect(r.copy).toEqual([
      {libraryId: GREET_ID, segmentId: finishVoiceSegmentId(GREET_ID)},
      {libraryId: CLOSE_ID, segmentId: finishVoiceSegmentId(CLOSE_ID)},
    ]);
    const again = applyFinishVoices(cuts, r.narration, finish, audio);
    expect(again.changed).toBe(false);
  });

  it('テロップが無い・ライブラリに無いときは置かずに知らせる', () => {
    const r = applyFinishVoices(cutsOf(['フック']), narration, finish, () => undefined);
    expect(r.changed).toBe(false);
    expect(r.log).toHaveLength(2);
    expect(r.log.every((l) => l.startsWith('!'))).toBe(true);
  });
});

describe('効果音の決まり', () => {
  const cuts = cutsOf(['フック', 'フック', 'フック', 'フック', 'どうも、おいしーを届ける', 'おっしーです！', '料理', '料理']);
  const auto: Sfx[] = [
    {id: 'hook', at: 0, file: 'alarm-clock.mp3', role: 'hook', trimSec: 1.2, fadeOutSec: 0.3, gainDb: -3},
    {id: 'telop', at: 3.2, file: 'pop.mp3', role: 'telop', trimSec: 1},
    {id: 'transition', at: 4.2, file: 'swish.mp3', role: 'transition', trimSec: 1},
    {id: 'eat', at: 5.6, file: 'paku.mp3', role: 'eat', trimSec: 0.6},
  ];

  it('冒頭の長さを上書きし、テロップの頭に決まった音を置いて近くの自動の音を外す', () => {
    const r = applyFinishSfx(auto, cuts, finish);
    expect(r.sfx.map((s) => [s.id, s.at])).toEqual([
      ['hook', 0],
      ['telop', 3.2],
      ['fixed', 4],
      ['eat', 5.6],
    ]);
    expect(r.sfx[0]).toMatchObject({file: 'alarm-clock.mp3', trimSec: 1, gainDb: -3});
    expect(r.sfx[2]).toMatchObject({file: '07_場面転換/ピューンと逃げる.mp3', role: 'fixed', gainDb: -4, trimSec: 1});
  });

  it('やり直しても増えない', () => {
    const once = applyFinishSfx(auto, cuts, finish).sfx;
    expect(applyFinishSfx(once, cuts, finish).sfx).toEqual(once);
  });

  it('役割と telop を両方書いた決まり・file の無い telop の決まりは通さない', () => {
    expect(KnowledgeFinishSchema.safeParse({sfx: [{role: 'hook', telop: 'x', file: 'a.mp3'}]}).success).toBe(false);
    expect(KnowledgeFinishSchema.safeParse({sfx: [{telop: 'x'}]}).success).toBe(false);
  });
});

describe('焼く・炙るカットの効果音', () => {
  const lib = (roles: SfxLibrary['sounds'][number]['roles']): SfxLibrary => ({
    version: 1,
    sounds: [
      {file: 'alarm.mp3', label: 'アラーム', roles: ['hook'], durSec: 4},
      {file: 'paku.mp3', label: 'パクッ', roles: ['eat'], durSec: 0.6},
      {file: 'sizzle.mp3', label: 'ジューッ', roles, durSec: 2},
    ],
  });
  const candidates = sfxCandidates(cutsOf(['a', 'a', 'b', 'b']), {eatAtList: [2.4], sizzleAtList: [0.8]}).filter((c) => c.role === 'eat' || c.role === 'sizzle');

  it('sizzle に登録した音が当たる。実食は eat のまま', () => {
    const r = assignSounds(candidates, lib(['sizzle']));
    expect(r.sfx.map((s) => [s.at, s.file])).toEqual([
      [0.8, 'sizzle.mp3'],
      [2.4, 'paku.mp3'],
    ]);
  });

  it('sizzle の音が無いライブラリでは eat の音を当てる（これまでどおり）', () => {
    const r = assignSounds(candidates, lib([]));
    expect(r.sfx.map((s) => s.file)).toEqual(['paku.mp3', 'paku.mp3']);
    expect(r.missing).toEqual([]);
  });
});

describe('台本 AI への説明', () => {
  it('自動で入るものを書き、決まりが空なら何も足さない', () => {
    const p = finishPrompt(finish);
    expect(p).toContain('挨拶: 3.2 秒から 2 カット');
    expect(p).toContain('「詳細はキャプションへ」の声は録音済み');
    expect(finishPrompt(KnowledgeFinishSchema.parse({}))).toBe('');
    expect(finishPrompt(undefined)).toBe('');
  });

  it('テロップの位置は句読点や記号の違いを無視して探す', () => {
    expect(telopSpan(cutsOf(['フック', 'おっしーです!', 'おっしーです!']), 'おっしーです！')).toMatchObject({index: 1, startSec: 0.8, endSec: 2.4});
  });
});
