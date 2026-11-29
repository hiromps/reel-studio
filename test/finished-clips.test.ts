import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {expect, it} from 'vitest';
import {execOk} from '../core/exec';
import {countFrames, ffprobe} from '../core/ffprobe';
import {exportFinishedClips, finishedClipPlan, saveFinishedClipPlan} from '../core/finished-clips';
import {saveCatalog} from '../core/catalog';
import {mixNarration} from '../core/mix';
import {hasVideoTelops, withoutVideoTelops} from '../core/finished-telops';
import {leveledNarrationPath} from '../core/finished-audio';

it('映像用の編集を保ったまま、すべてのテロップ層を外す', () => {
  const visual = {src: 'uploads/test.mp4', inSec: 0.5, outSec: 3, playbackRate: 2, crop: {zoom: 1.5, x: 0.5, y: 0.4}};
  const data = {fps: 30, tate: {text: '常駐', outlineColor: '#000'}, cuts: [{
    ...visual, main: {text: '本文'}, subs: [{text: '字幕', startSec: 1, endSec: 2}],
    price: {text: '価格'}, badge: 'バッジ', endCard: {title: '店名'},
  }]};
  expect(hasVideoTelops(data)).toBe(true);
  const clean = withoutVideoTelops(data);
  expect(clean).toEqual({fps: 30, cuts: [visual]});
  expect(hasVideoTelops(clean)).toBe(false);
  expect(data.cuts[0].main.text).toBe('本文');
});

const hasFfmpeg = ['ffmpeg', 'ffprobe'].every(bin => spawnSync(bin, ['-version'], {windowsHide: true}).status === 0);

it.skipIf(!hasFfmpeg)('保存済みの並び順と速度で完成動画を分割し、タグ付きの名前で指定先に保存する', async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-finished-clips-'));
  try {
    const out = path.join(project, 'out');
    const destination = path.join(project, '受け渡し');
    fs.mkdirSync(out);
    fs.mkdirSync(destination);
    fs.mkdirSync(path.join(project, 'narration'));
    const video = path.join(out, 'final_narration.mp4');
    const rawVideo = path.join(out, 'final.mp4');
    const cutsPath = path.join(project, 'cuts.json');
    const reel = {
      fps: 30,
      cuts: [
        {src: 'uploads/room-alias.mp4', inSec: 1, outSec: 2, playbackRate: 2, main: {text: '〖店内〗\n入口'}},
        {src: 'uploads/food.mp4', inSec: 0, outSec: 18 / 30, subs: [{text: '料理', startSec: 1 / 30, endSec: 3 / 30}]},
      ],
      meta: {aliases: [{from: 'uploads/room.mp4', to: 'uploads/room-alias.mp4', applied: true}]},
    };
    saveCatalog(project, {
      version: 1, slug: 'test', materialsDir: '', dominantFps: 30, createdAt: '', updatedAt: '', facts: [],
      clips: [{
        id: 'room', original: 'room.mp4', slug: 'room', src: 'uploads/room.mp4',
        probe: {codec: 'h264', width: 64, height: 64, rotation: 0, fps: 30, durationSec: 1, hasAudio: false, pixFmt: 'yuv420p'},
        thumbs: {sheet: '', strip: []}, speech: [], usableRanges: [],
        user: {hook: false, ng: false, orderHint: null, lock: false},
        tags: {kind: 'interior', subject: '店内/入口', description: '', angle: 'wide', motion: 'static', signage: false, signageSize: 'none', sizzleScore: 1, quality: 5, hasSpeech: false, source: 'user', taggedAt: ''},
      }],
    });
    fs.writeFileSync(cutsPath, JSON.stringify(reel));
    await execOk('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "color=red:s=64x64:r=30,drawbox=color=blue:t=fill:enable='gte(n,15)'",
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', String(33 / 30),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', rawVideo]);

    const names = ['01_0.50s_店内_入口.mp4', '02_0.60s_タグなし.mp4'];
    // 旧バージョンで書き出した動画からも保存できる。
    const legacy = await exportFinishedClips(project, {folder: destination, mixed: false});
    expect(legacy.names).toEqual(names);
    expect(fs.readdirSync(path.join(legacy.folder, '02_音楽'))).toEqual([]);
    expect(fs.readdirSync(path.join(legacy.folder, '05_ナレーション'))).toEqual([]);
    expect(fs.readdirSync(path.join(legacy.folder, '01_クリップ'))).toEqual(names);

    const library = path.join(project, 'sfx');
    fs.mkdirSync(library);
    for (const file of ['曲.wav', '効果.wav']) {
      await execOk('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.5', path.join(library, file)]);
    }
    await execOk('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=1100:duration=0.4', path.join(project, 'narration', 'voice.wav')]);
    const narrationPath = path.join(project, 'narration.json');
    fs.writeFileSync(narrationPath, JSON.stringify({
      voice: '', segments: [{id: 'voice', at: 0.3, text: 'ナレーション', durSec: 0.4}], sfxDir: 'sfx', bgm: {file: '曲.wav'}, sfx: [
        {id: 'second', file: '効果.wav', at: 0.2, trimSec: 0.05},
        {id: 'first', file: '効果.wav', at: 0.1, trimSec: 0.04},
      ],
    }));
    saveFinishedClipPlan(project, rawVideo, finishedClipPlan(project, reel));
    const mixLog: string[] = [];
    await mixNarration(project, {onLine: line => mixLog.push(line)}).catch(error => {
      throw new Error(mixLog.join('\n'), {cause: error});
    });
    // 動画を書き出した後で、総尺を保ったまま編集順を変更する。
    fs.writeFileSync(cutsPath, JSON.stringify({...reel, cuts: [...reel.cuts].reverse()}));
    fs.writeFileSync(narrationPath, JSON.stringify({voice: '', segments: []}));
    const mixSnapshot = path.join(project, '.studio', 'final_narration.mp4.clips.json');
    const saved = fs.readFileSync(mixSnapshot, 'utf8');
    const previousVersion = JSON.parse(saved);
    delete previousVersion.audio.narration;
    fs.writeFileSync(mixSnapshot, JSON.stringify(previousVersion));
    const result = await exportFinishedClips(project, {folder: destination, mixed: true});
    fs.writeFileSync(mixSnapshot, saved);
    expect(result.names).toEqual(names);
    expect(result.folder).toBe(`${legacy.folder}_02`);
    expect(fs.readdirSync(result.folder)).toEqual(['01_クリップ', '02_音楽', '03_効果音', '04_テロップ', '05_ナレーション', '06_完成見本', '07_カット一覧.csv']);
    expect(fs.readdirSync(path.join(result.folder, '02_音楽'))).toEqual(['01_曲.wav', '配置.json']);
    expect(fs.readdirSync(path.join(result.folder, '03_効果音'))).toEqual(['01_効果.wav', '配置.json']);
    expect(fs.readFileSync(path.join(result.folder, '03_効果音', '01_効果.wav'))).toEqual(fs.readFileSync(path.join(library, '効果.wav')));
    const effects = JSON.parse(fs.readFileSync(path.join(result.folder, '03_効果音', '配置.json'), 'utf8'));
    expect(effects.map(({file, at}: {file: string; at: number}) => [file, at])).toEqual([['01_効果.wav', 0.1], ['01_効果.wav', 0.2]]);
    expect(fs.readFileSync(path.join(result.folder, '04_テロップ', 'コピペ用.txt'), 'utf8')).toBe('\uFEFF店内\n入口\n\n料理\n');
    expect(fs.readFileSync(path.join(result.folder, '04_テロップ', '表示タイミング.txt'), 'utf8')).toContain('0.533s – 0.600s　字幕');
    expect(result.narration).toBe(true);
    expect(fs.readFileSync(path.join(result.folder, '06_完成見本', '完成動画.mp4'))).toEqual(fs.readFileSync(video));
    expect(fs.readFileSync(path.join(result.folder, '07_カット一覧.csv'), 'utf8')).toContain('1,"01_0.50s_店内_入口.mp4",0.000,0.500,0.500,"room.mp4","店内/入口"');
    const voice = path.join(result.folder, '05_ナレーション', 'ナレーション.wav');
    const voiceProbe = await execOk('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,duration', '-of', 'json', voice]);
    expect(JSON.parse(voiceProbe.stdout).streams[0]).toMatchObject({codec_name: 'pcm_s24le', sample_rate: '48000', duration: '1.100000'});
    const peakDb = async (at: number) => {
      const {stderr} = await execOk('ffmpeg', ['-hide_banner', '-nostats', '-ss', String(at), '-i', voice, '-t', '0.05', '-af', 'volumedetect', '-f', 'null', '-']);
      return Number(/max_volume: ([-\d.]+) dB/.exec(stderr)?.[1]);
    };
    expect(await peakDb(0.1)).toBeLessThan(-80);
    expect(await peakDb(0.4)).toBeGreaterThan(-45);
    const [first, second] = names.map(name => path.join(result.folder, '01_クリップ', name));
    expect((await countFrames(first)).frames).toBe(15);
    expect((await countFrames(second)).frames).toBe(18);
    expect((await ffprobe(second)).hasAudio).toBe(true);
    const videoHash = async (file: string, filter: string) =>
      (await execOk('ffmpeg', ['-v', 'error', '-i', file, '-vf', filter, '-an', '-frames:v', '1', '-f', 'md5', '-'])).stdout.trim();
    expect(await videoHash(first, 'null')).toBe(await videoHash(video, 'null'));
    expect(await videoHash(second, 'null')).toBe(await videoHash(video, 'trim=start_frame=15'));
    fs.writeFileSync(leveledNarrationPath(project), 'replaced by a later mix');
    const clean = await exportFinishedClips(project, {folder: destination, mixed: true, renderWithoutTelops: async (data, output) => {
      expect(data).toEqual(withoutVideoTelops(reel));
      await execOk('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=green:s=64x64:r=30:d=1.1', '-c:v', 'libx264', output]);
    }});
    expect(clean.withoutTelops).toBe(true);
    expect(clean.telopText).toBe(result.telopText);
    expect(fs.readFileSync(path.join(clean.folder, '05_ナレーション', 'ナレーション.wav'))).toEqual(fs.readFileSync(voice));
    const cleanFirst = path.join(clean.folder, '01_クリップ', names[0]);
    expect(await videoHash(cleanFirst, 'null')).not.toBe(await videoHash(first, 'null'));
    expect((await countFrames(cleanFirst)).frames).toBe(15);
    expect((await ffprobe(cleanFirst)).hasAudio).toBe(true);
    fs.unlinkSync(path.join(library, '効果.wav'));
    await expect(exportFinishedClips(project, {folder: destination, mixed: true})).rejects.toThrow('合成時の音源');
    expect(fs.readdirSync(destination)).toEqual([legacy.folder, result.folder, clean.folder].map(folder => path.basename(folder)));
  } finally {
    fs.rmSync(project, {recursive: true, force: true});
  }
});
