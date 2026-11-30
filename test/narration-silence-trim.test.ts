import {describe, expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {edgeTrimRange, trimEdgeSilence} from '../core/silence';
import {freshTaskResults} from '../core/fish-web';

describe('生成した音声の前後の無音', () => {
  it('頭とお尻の無音だけを削り、余白を少し残す', () => {
    // 0〜1 秒と 2〜3 秒が無音、途中 1.4〜1.6 秒の間はそのまま
    expect(edgeTrimRange([{start: 0, end: 1}, {start: 1.4, end: 1.6}, {start: 2, end: 3}], 3)).toEqual({start: 0.96, end: 2.12});
  });

  it('前後に無音が無い・全部が無音・削る量がわずかなら触らない', () => {
    expect(edgeTrimRange([{start: 1.4, end: 1.6}], 3)).toBeNull();
    expect(edgeTrimRange([{start: 0, end: 3}], 3)).toBeNull();
    expect(edgeTrimRange([{start: 0, end: 0.06}, {start: 2.9, end: 3}], 3)).toBeNull();
  });
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], {windowsHide: true}).status === 0;

describe.skipIf(!hasFfmpeg)('wav の前後の無音を実際に削る', () => {
  it('前 1 秒・後ろ 1 秒の無音が付いた 1 秒の音が、ほぼ 1 秒になる', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-silence-trim-'));
    try {
      const file = path.join(dir, 'a.wav');
      const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:d=1:r=44100', '-af', 'adelay=1000,apad=whole_dur=3', file], {windowsHide: true});
      expect(r.status).toBe(0);
      const cut = await trimEdgeSilence(file);
      expect(cut).not.toBeNull();
      expect(cut!.headSec).toBeGreaterThan(0.9);
      expect(cut!.tailSec).toBeGreaterThan(0.8);
      expect(cut!.durSec).toBeGreaterThan(1);
      expect(cut!.durSec).toBeLessThan(1.25);
      // もう一度かけても、それ以上は削らない
      expect(await trimEdgeSilence(file)).toBeNull();
      expect(fs.readdirSync(dir)).toEqual(['a.wav']);
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  }, 30000);
});

describe('Web 画面の経路で、前のブロックの音声を拾わない', () => {
  const clickedAt = Date.parse('2026-12-01T03:00:00Z');
  const item = (id: string, created: string, state = 'finished') => ({state, result: `https://platform.r2.fish.audio/tasks/20261201/${id}.mp3`, created_at: created});
  const url = (id: string) => `https://platform.r2.fish.audio/tasks/20261201/${id}.mp3`;

  it('履歴に並ぶ直前のブロック（30 秒前に作成）は、サーバーの時刻が分かれば外れる', () => {
    const json = {items: [item('new', '2026-12-01T03:00:04'), item('prev', '2026-12-01T02:59:30')]};
    expect(freshTaskResults(json, {known: new Set(), clickedAt, serverSkewMs: 0})).toEqual([url('new')]);
  });

  it('PC の時計がずれていても、サーバーの時刻との差で比べる', () => {
    // PC が 3 分進んでいる（サーバー − PC = −180 秒）
    const json = {items: [item('new', '2026-12-01T02:57:03'), item('prev', '2026-12-01T02:56:30')]};
    expect(freshTaskResults(json, {known: new Set(), clickedAt, serverSkewMs: -180_000})).toEqual([url('new')]);
  });

  it('すでに受け取ったものは、作成時刻にかかわらず外れる', () => {
    const json = {items: [item('new', '2026-12-01T03:00:04'), item('prev', '2026-12-01T02:59:58')]};
    expect(freshTaskResults(json, {known: new Set([url('prev')]), clickedAt, serverSkewMs: null})).toEqual([url('new')]);
  });

  it('生成中のものは拾わない（単体のタスクの JSON にも対応）', () => {
    expect(freshTaskResults(item('new', '2026-12-01T03:00:04', 'running'), {known: new Set(), clickedAt, serverSkewMs: 0})).toEqual([]);
    expect(freshTaskResults(item('new', '2026-12-01T03:00:04'), {known: new Set(), clickedAt, serverSkewMs: 0})).toEqual([url('new')]);
  });
});
