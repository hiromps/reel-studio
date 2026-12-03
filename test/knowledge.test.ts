import {describe, expect, it} from 'vitest';
import {beatOfLabel, buildKnowledge, editKnowledgeNotes, knowledgePrompt, matchPosts, normalizePost, phraseKey, summarizeVideo} from '../shared/knowledge';
import {makeCatalog, makeClip} from './helpers';

const eat = makeClip({id: '01', slug: 'eat', dur: 10, kind: 'eating', angle: 'close', subject: '実食'});
const inside = makeClip({id: '02', slug: 'inside', dur: 10, kind: 'interior', angle: 'wide', subject: '店内'});
const plate = makeClip({id: '03', slug: 'plate', dur: 10, kind: 'sizzle', angle: 'close', subject: '看板料理'});
const sign = makeClip({id: '04', slug: 'sign', dur: 10, kind: 'signage', angle: 'wide', subject: '看板'});
const catalog = makeCatalog('shop-reel', [eat, inside, plate, sign]);
const slot = (cutId: string, segment: string) => ({cutId, clipId: '01', segment, role: 'info' as const, textStatus: 'final' as const, locked: false, qc: []});

/** フック 2 カット → 店内 → 料理 2 カット → 締め、の 6 カット・5 秒 */
const video = (slug: string, shop: string, hook: string, opt: {sec?: number; finishedAt?: string; noSlots?: boolean} = {}) => {
  const d = opt.sec ?? 0.8;
  const cuts = {
    fps: 30,
    theme: 'pop' as const,
    cuts: [
      {id: 'c1', src: eat.src, inSec: 0, outSec: d, main: {text: hook}},
      {id: 'c2', src: plate.src, inSec: 0, outSec: d, main: {text: hook}},
      {id: 'c3', src: inside.src, inSec: 0, outSec: d, main: {text: 'どうも、おっしーです'}},
      {id: 'c4', src: plate.src, inSec: 1, outSec: 1 + d, main: {text: `${shop}の名物`}},
      {id: 'c5', src: eat.src, inSec: 1, outSec: 1 + d, main: {text: 'うますぎる・・・'}},
      {id: 'c6', src: sign.src, inSec: 0, outSec: d, main: {text: '詳細はキャプションへ'}},
    ],
    meta: opt.noSlots ? {} : {slots: [slot('c1', '【0〜1.6秒】フック'), slot('c2', '【0〜1.6秒】フック'), slot('c3', '【1.6〜2.4秒】入店と自己紹介'), slot('c4', '【2.4〜4秒】名物'), slot('c6', '【4〜4.8秒】締め')]},
  };
  const narration = {voice: 'voice-hiro', voiceTitle: 'hiro音声', speed: 1.2, segments: [{id: 'n1', at: 0, text: hook}, {id: 'n2', at: d * 2, text: 'どうも、おっしーです'}, {id: 'n3', at: d * 5, text: '詳細はキャプションへ'}]};
  return summarizeVideo({slug, shop, persona: 'hiro', format: 'F0', cuts, catalog, narration, finishedAt: opt.finishedAt})!;
};

describe('区間名の役割', () => {
  it('自由記述の区間名を役割へ寄せる', () => {
    expect(beatOfLabel('【0〜2.4秒】フック（お店のメイン紹介）')).toBe('hook');
    expect(beatOfLabel('【5〜7.4秒】入店と自己紹介')).toBe('intro');
    expect(beatOfLabel('【11.2〜14秒】いただきます')).toBe('itadakimasu');
    expect(beatOfLabel('【7.4〜11.2秒】提供（場所と新鮮なネタ）')).toBe('serve');
    expect(beatOfLabel('【27.5〜30秒】店名リビールと締め')).toBe('close');
    expect(beatOfLabel('【12.8〜14.1秒】完成品リビール（reveal）')).toBe('dish');
    expect(beatOfLabel('【17〜19.5秒】〆 そぼろ丼')).toBe('dish');
    expect(beatOfLabel('2_proof')).toBe('proof');
  });
});

describe('動画 1 本の要約', () => {
  it('区間名から役割の並びを作り、区間名の無いカットは直前の区間に入れる', () => {
    const v = video('a-reel', '店A', '知らないと後悔する');
    expect(v.flow).toBe('hook>intro>dish>close');
    expect(v.cutCount).toBe(6);
    expect(v.totalSec).toBe(4.8);
    // c5 は区間名が無いので「名物」に入る
    expect(v.beats.find((b) => b.beat === 'dish')).toMatchObject({cuts: 2, kinds: ['sizzle', 'eating'], telop: ['店Aの名物', 'うますぎる・・・']});
    expect(v.hook).toEqual({telop: '知らないと後悔する', narration: '知らないと後悔する'});
    expect(v.closing.telop).toBe('うますぎる・・・ / 詳細はキャプションへ');
    expect(v).toMatchObject({voiceId: 'voice-hiro', speed: 1.2, theme: 'pop'});
    expect(JSON.stringify(v)).not.toContain('uploads/');
  });

  it('区間名が 1 つも無い案件は、素材の種類から役割を決める', () => {
    const v = video('b-reel', '店B', '大阪で一番', {noSlots: true});
    // 文言で分かる役割（自己紹介・締め）は文言から決め、流れは初めて出てきた順に 1 回ずつ数える
    expect(v.flow).toBe('hook>dish>intro>close');
    expect(v.beats.map((b) => b.beat)).toEqual(['hook', 'dish', 'intro', 'dish', 'close']);
  });
});

describe('投稿との突き合わせ', () => {
  it('名前の違う返り値から数字を拾う', () => {
    expect(normalizePost({id: '1', caption_text: '『店A』pr', play_count: 12000, like_count: 300, taken_at: 1794000000})).toMatchObject({key: '1', plays: 12000, likes: 300, postedAt: new Date(1794000000 * 1000).toISOString()});
    expect(normalizePost({code: 'Abc', caption: {text: 'x'}, videoViewCount: '500'})).toMatchObject({url: 'https://www.instagram.com/reel/Abc/', plays: 500});
    expect(normalizePost({id: '2'})).toBeNull();
  });

  it('キャプションに店名がある投稿を、書き出し日に近い順で 1 本ずつ付ける', () => {
    const videos = [video('a-reel', 'スタンド ぱと', 'x', {finishedAt: '2026-11-20T00:00:00.000Z'}), video('b-reel', '別の店', 'y')];
    const posts = [
      {key: 'old', caption: '『スタンドぱと』pr', postedAt: '2026-08-01T00:00:00.000Z', plays: 10},
      {key: 'new', caption: '梅田の「スタンドぱと」に行ってきた', postedAt: '2026-11-22T00:00:00.000Z', plays: 9000},
    ];
    const r = matchPosts(videos, posts);
    expect(r[0].post?.key).toBe('new');
    expect(r[1].post).toBeUndefined();
  });
});

describe('ナレッジの集計', () => {
  const videos = [
    video('a-reel', '店A', '知らないと後悔する', {finishedAt: '2026-11-01T00:00:00.000Z'}),
    video('b-reel', '店B', '大阪で一番感動した', {finishedAt: '2026-11-02T00:00:00.000Z', sec: 1}),
    video('c-reel', '店C', 'これ見逃す人、損してます', {finishedAt: '2026-11-03T00:00:00.000Z', sec: 1.2}),
  ];
  const posts = [
    {key: 'pa', caption: '店A', plays: 1000},
    {key: 'pb', caption: '店B', plays: 50000},
    {key: 'pc', caption: '店C', plays: 3000},
  ];
  const k = buildKnowledge({id: 'hiro', label: 'hiro の構成ナレッジ', persona: 'hiro', account: 'oc.eat', videos, posts, ttsModel: 'drama-3', now: '2026-12-03T00:00:00.000Z'});

  it('並び順の型・固定値・定型文を出す', () => {
    expect(k.sequence.map((s) => s.beat)).toEqual(['hook', 'intro', 'dish', 'close']);
    expect(k.sequence[0]).toMatchObject({presence: 1, fromPct: 0, cuts: 2});
    expect(k.flows[0]).toMatchObject({flow: 'hook>intro>dish>close', count: 3});
    expect(k.timeline).toHaveLength(10);
    expect(k.timeline[0].beats[0]).toEqual({beat: 'hook', share: 1});
    expect(k.timeline[9].beats[0].beat).toBe('close');
    expect(k.timeline[9].kinds[0].kind).toBe('signage');
    expect(k.fixed).toMatchObject({format: 'F0', theme: 'pop', voiceId: 'voice-hiro', voiceTitle: 'hiro音声', speed: 1.2, cutCount: 6, ttsModel: 'drama-3'});
    // 3 店とも使った文言は定型。店ごとに違う「店Aの名物」は入らない
    expect(k.phrases.telop.map((p) => p.text)).toEqual(expect.arrayContaining(['どうも、おっしーです', '詳細はキャプションへ', 'うますぎる・・・']));
    expect(k.phrases.telop.some((p) => p.text.includes('名物'))).toBe(false);
    expect(k.phrases.closing[0]).toMatchObject({text: 'うますぎる・・・', count: 3});
  });

  it('実績があれば伸びた順に並べ、手本の尺を固定値にする', () => {
    expect(k.videos.map((v) => v.slug)).toEqual(['b-reel', 'c-reel', 'a-reel']);
    expect(k.performance).toMatchObject({matched: 3, medianPlays: 3000});
    expect(k.performance?.top[0]).toMatchObject({slug: 'b-reel', plays: 50000, hook: '大阪で一番感動した'});
    // 3 本しか無いので全部が手本（中央値は 1 秒 × 6 カット）
    expect(k.fixed.targetSec).toBe(6);
  });

  it('作り直しても、固定した値・メモ・取り込んだ投稿が残る', () => {
    const noted = editKnowledgeNotes(k, ['冒頭に地名を入れない', '冒頭に地名を入れない'], [], '2026-12-03T00:00:00.000Z');
    expect(noted.notes).toHaveLength(1);
    const next = buildKnowledge({id: 'hiro', label: 'hiro の構成ナレッジ', persona: 'hiro', videos: videos.slice(0, 2), prev: noted, pinned: {targetSec: 20, theme: 'azu'}});
    expect(next.fixed).toMatchObject({targetSec: 20, theme: 'azu', voiceId: 'voice-hiro'});
    expect(next.pinned).toEqual({targetSec: 20, theme: 'azu'});
    expect(next.notes[0].text).toBe('冒頭に地名を入れない');
    expect(next.account).toBe('oc.eat');
    expect(next.posts).toHaveLength(3);
    expect(next.performance?.matched).toBe(2);
    const again = buildKnowledge({id: 'hiro', label: 'x', persona: 'hiro', videos, prev: next});
    expect(again.fixed.targetSec).toBe(20);
  });

  it('台本用の指示文に、型・定型文・実績・メモが入る', () => {
    const prompt = knowledgePrompt(editKnowledgeNotes(k, ['冒頭に地名を入れない']));
    expect(prompt).toContain('構成ナレッジ: hiro の構成ナレッジ（完成動画 3 本');
    expect(prompt).toContain('1. フック: 全体の 0〜');
    expect(prompt).toContain('「詳細はキャプションへ」×3');
    expect(prompt).toContain('店B 50000');
    expect(prompt).toContain('- 冒頭に地名を入れない');
    expect(knowledgePrompt(null)).toBe('');
  });

  it('括弧や三点リーダーの違いは同じ文言として数える', () => {
    expect(phraseKey('そんなお店は…')).toBe(phraseKey('そんなお店は・・・'));
    expect(phraseKey('ハムを巻き付けて〖味わえる〗')).toBe(phraseKey('ハムを巻き付けて味わえる'));
  });
});
