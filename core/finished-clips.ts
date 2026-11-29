import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {studioConfig} from '../studio.config';
import {originResolver} from '../shared/alias';
import {ReelDataSchema, type ReelData} from '../shared/schema/cuts';
import {NarrationSchema} from '../shared/schema/narration';
import {cutFrames} from '../shared/timeline';
import {loadCatalog} from './catalog';
import {execOk} from './exec';
import {countFrames} from './ffprobe';
import {fileEtag, readJsonFile, writeJsonAtomic} from './json-io';
import {readCuts, readNarration} from './project';
import {reelCutsPath} from './reel-cuts';
import {finishedAudio, FinishedAudioSchema, finishedNarrationPath, leveledNarrationPath, type FinishedAudio} from './finished-audio';
import {finishedTelops, FinishedTelopSchema, hasVideoTelops, withoutVideoTelops} from './finished-telops';

const planSchema = z.object({
  fps: z.number().finite().positive(),
  clips: z.array(z.object({frames: z.number().int().positive(), tag: z.string(), original: z.string().optional()})).min(1),
  telops: z.array(FinishedTelopSchema).nullable().optional(),
  renderData: ReelDataSchema.nullable().optional(),
});
const snapshotSchema = z.object({video: z.string(), plan: planSchema.nullable(), audio: FinishedAudioSchema.optional()});
type ClipPlan = z.infer<typeof planSchema>;

const snapshotPath = (dir: string, video: string) => path.join(dir, studioConfig.studioDirName, `${path.basename(video)}.clips.json`);
const needsRender = 'この動画のカット位置を確認できません。現在の編集内容で完成動画を書き出してから、もう一度お試しください。';

export const isFinishedVideoPath = (dir: string, video: string): boolean =>
  ['final.mp4', 'final_narration.mp4'].some(name => video === path.resolve(dir, 'out', name));

export const finishedClipPlan = (dir: string, data: ReelData): ClipPlan => {
  const bySrc = new Map((loadCatalog(dir)?.clips ?? []).flatMap(clip =>
    clip.proxyOf ? [[clip.src, clip], [clip.proxyOf, clip]] as const : [[clip.src, clip]] as const));
  const origin = originResolver(data.meta?.aliases ?? []);
  return {fps: data.fps, telops: finishedTelops(data), renderData: data, clips: data.cuts.map(cut => {
    const clip = bySrc.get(origin(cut.src)) ?? bySrc.get(cut.src);
    const tags = clip?.tags;
    return {
      frames: cutFrames(cut, data.fps),
      tag: tags?.subject.trim() || tags?.description.trim() || tags?.kind || clip?.slug || 'タグなし',
      original: path.posix.basename((clip?.original || origin(cut.src)).replace(/\\/g, '/')),
    };
  })};
};

export const saveFinishedClipPlan = (dir: string, video: string, plan: ClipPlan | null, audio?: FinishedAudio): void => {
  const stamp = fileEtag(video);
  if (stamp) writeJsonAtomic(snapshotPath(dir, video), {video: stamp, plan, audio});
};

const editedAfter = (dir: string, mtime: number, file: string) => [path.join(dir, file), reelCutsPath(dir)]
  .some(p => (fs.statSync(p, {throwIfNoEntry: false})?.mtimeMs ?? 0) > mtime);

const readFinishedSnapshot = (dir: string, video: string): {plan: ClipPlan; audio?: FinishedAudio} => {
  if (!isFinishedVideoPath(dir, video)) throw new Error(needsRender);
  const snapshot = snapshotPath(dir, video);
  const mtime = fs.statSync(video).mtimeMs;
  if (fs.existsSync(snapshot)) {
    const {video: recordedVideo, plan, audio} = readJsonFile(snapshot, snapshotSchema);
    if (!plan || recordedVideo !== fileEtag(video)) throw new Error(needsRender);
    if (plan.telops === undefined || plan.renderData === undefined) {
      const current = !editedAfter(dir, mtime, 'cuts.json') && [path.join(dir, 'cuts.json'), reelCutsPath(dir)].some(p => fs.existsSync(p))
        ? readCuts(dir) : null;
      const sameTiming = current && current.fps === plan.fps && current.cuts.length === plan.clips.length
        && current.cuts.every((cut, i) => cutFrames(cut, current.fps) === plan.clips[i].frames);
      if (plan.renderData === undefined) plan.renderData = sameTiming ? current : null;
      if (plan.telops === undefined) plan.telops = plan.renderData ? finishedTelops(plan.renderData) : null;
    }
    return {plan, audio};
  }
  // 旧バージョンの完成動画は、編集ファイルが書き出し後に更新されていない場合に使う。
  if (editedAfter(dir, mtime, 'cuts.json')) throw new Error(needsRender);
  return {plan: finishedClipPlan(dir, readCuts(dir))};
};

export const readFinishedClipPlan = (dir: string, video: string): ClipPlan => readFinishedSnapshot(dir, video).plan;

const safeName = (name: string, fallback: string): string =>
  Array.from(name.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').trim()).slice(0, 48).join('').replace(/[. ]+$/, '') || fallback;

const exportFolders = ['01_クリップ', '02_音楽', '03_効果音', '04_テロップ', '05_ナレーション', '06_完成見本'] as const;
const cutListFile = '07_カット一覧.csv';

const csvText = (value: string): string => {
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return `"${safe.replace(/"/g, '""')}"`;
};

const writeCutList = (file: string, names: string[], {fps, clips, renderData}: ClipPlan) => {
  let start = 0;
  const rows = clips.map((clip, i) => {
    const from = start / fps;
    start += clip.frames;
    const source = renderData?.cuts[i]?.src;
    const original = clip.original ?? (source ? path.posix.basename(source.replace(/\\/g, '/')) : '');
    return [i + 1, csvText(names[i]), from.toFixed(3), (start / fps).toFixed(3), (clip.frames / fps).toFixed(3), csvText(original), csvText(clip.tag)].join(',');
  });
  fs.writeFileSync(file, `\uFEFF番号,クリップ名,開始秒,終了秒,長さ秒,元素材名,タグ\r\n${rows.join('\r\n')}\r\n`);
};

const readNarrationTrack = (dir: string, video: string, audio: FinishedAudio | undefined): {source: string; stamp: string} | null => {
  const unavailable = 'この完成動画に対応するナレーション単体を確認できません。「音声・効果音を反映（mix）」で再合成してください。';
  if (audio?.narration === null) return null;
  if (audio?.narration) {
    const source = finishedNarrationPath(dir, video);
    if (fileEtag(source) !== audio.narration.stamp) throw new Error(unavailable);
    return {source, stamp: audio.narration.stamp};
  }
  // Earlier releases kept the pre-mix narration as an intermediate WAV.
  const mtime = fs.statSync(video).mtimeMs;
  const frozen = path.join(dir, studioConfig.studioDirName, 'reel-mix-narration.json');
  const frozenMtime = fs.statSync(frozen, {throwIfNoEntry: false})?.mtimeMs;
  const hasFrozen = frozenMtime !== undefined && frozenMtime <= mtime;
  if (!hasFrozen && editedAfter(dir, mtime, 'narration.json')) throw new Error(unavailable);
  const narration = hasFrozen ? readJsonFile(frozen, NarrationSchema) : readNarration(dir);
  if (!narration?.segments.length) return null;
  const source = leveledNarrationPath(dir);
  const stemMtime = fs.statSync(source, {throwIfNoEntry: false})?.mtimeMs;
  const mixMtime = fs.statSync(path.join(dir, 'narration', '_intermediate_mix.wav'), {throwIfNoEntry: false})?.mtimeMs;
  const stamp = fileEtag(source);
  if (!stamp || stemMtime === undefined || mixMtime === undefined || stemMtime > mixMtime || mixMtime > mtime
    || (hasFrozen && frozenMtime > stemMtime)) throw new Error(unavailable);
  return {source, stamp};
};

const makeExportFolder = (parent: string, projectName: string): string => {
  const base = `${safeName(projectName, 'Reel')}_外部共有`;
  for (let i = 1; ; i++) {
    const folder = path.join(parent, i === 1 ? base : `${base}_${String(i).padStart(2, '0')}`);
    try {
      fs.mkdirSync(folder);
      return folder;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
};

const copyAudioFile = async (folder: string, order: string, source: {source: string; stamp: string | null}): Promise<string> => {
  const original = path.basename(source.source);
  const ext = path.extname(original);
  const filename = `${order}_${safeName(path.basename(original, ext), '音源')}${safeName(ext, '')}`;
  const checkSource = () => {
    if (!source.stamp || fileEtag(source.source) !== source.stamp) {
      throw new Error(`合成時の音源を確認できません: ${original}。音源を戻すか、音声を再合成してからお試しください。`);
    }
  };
  checkSource();
  await fs.promises.copyFile(source.source, path.join(folder, filename), fs.constants.COPYFILE_EXCL);
  checkSource();
  return filename;
};

const writeAudio = async (folder: string, audio: FinishedAudio, durationSec: number, signal?: AbortSignal) => {
  const musicDir = path.join(folder, exportFolders[1]);
  const effectsDir = path.join(folder, exportFolders[2]);
  if (audio.music) {
    const {source, stamp, ...config} = audio.music;
    const file = await copyAudioFile(musicDir, '01', {source, stamp});
    writeJsonAtomic(path.join(musicDir, '配置.json'), {file, ...config, durationSec});
  }
  const unique = new Map<string, string>();
  const digits = Math.max(2, String(audio.effects.length).length);
  const placements = [];
  for (const {source, stamp, at, ...config} of audio.effects) {
    signal?.throwIfAborted();
    if (at >= durationSec) continue;
    let file = unique.get(source);
    if (!file) {
      file = await copyAudioFile(effectsDir, String(unique.size + 1).padStart(digits, '0'), {source, stamp});
      unique.set(source, file);
    }
    placements.push({file, at, ...config});
  }
  if (placements.length) writeJsonAtomic(path.join(effectsDir, '配置.json'), placements);
  return {music: audio.music ? 1 : 0, effects: unique.size};
};

type ExportOptions = {
  folder: string;
  mixed: boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, phase?: string) => void;
  renderWithoutTelops?: (data: ReelData, output: string) => Promise<unknown>;
};

export async function exportFinishedClips(dir: string, {folder, mixed, signal, onProgress, renderWithoutTelops}: ExportOptions) {
  if (!path.isAbsolute(folder) || !fs.statSync(folder, {throwIfNoEntry: false})?.isDirectory()) {
    throw new Error('保存先に既存のフォルダを指定してください。');
  }
  const destination = fs.realpathSync(folder);
  const video = path.resolve(dir, 'out', mixed ? 'final_narration.mp4' : 'final.mp4');
  const stamp = fileEtag(video);
  if (!stamp) throw new Error('先に完成動画を書き出してください。');
  const {plan, audio} = readFinishedSnapshot(dir, video);
  const {fps, clips, telops, renderData} = plan;
  if (!telops) throw new Error('この動画のテロップを確認できません。PCで完成動画を書き出し直してください。');
  if (renderWithoutTelops && !renderData) {
    throw new Error('この動画の書き出し時の編集内容を確認できません。PCで完成動画を書き出し直してください。');
  }
  const mtime = fs.statSync(video).mtimeMs;
  if (mixed && !audio && editedAfter(dir, mtime, 'narration.json')) {
    throw new Error('音楽・効果音の使用状況を確認できません。「音声・効果音を反映（mix）」を実行してからお試しください。');
  }
  const tracks = audio ?? (mixed ? finishedAudio(dir, readNarration(dir), mtime) : {effects: []});
  const narrationTrack = mixed ? readNarrationTrack(dir, video, audio) : null;
  const totalFrames = clips.reduce((sum, clip) => sum + clip.frames, 0);
  const info = await countFrames(video);
  if (info.frames !== totalFrames || Math.abs(info.durationSec * fps - totalFrames) > 0.5) throw new Error(needsRender);

  const digits = Math.max(2, String(clips.length).length);
  const names = clips.map((clip, i) => `${String(i + 1).padStart(digits, '0')}_${(clip.frames / fps).toFixed(2)}s_${safeName(clip.tag, 'タグなし')}.mp4`);
  const plain = telops.map(row => row.text.replace(/\r\n?/g, '\n'));
  const telopText = plain.join('\n\n');
  const staging = fs.mkdtempSync(path.join(destination, '.reel-clips-'));
  let published: string | undefined;
  try {
    for (const sub of exportFolders) fs.mkdirSync(path.join(staging, sub));
    await fs.promises.copyFile(video, path.join(staging, exportFolders[5], '完成動画.mp4'), fs.constants.COPYFILE_EXCL);
    signal?.throwIfAborted();
    writeCutList(path.join(staging, cutListFile), names, plan);
    if (narrationTrack) {
      await execOk('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-i', narrationTrack.source, '-af', 'apad', '-t', (totalFrames / fps).toFixed(6),
        '-c:a', 'pcm_s24le', '-ar', '48000', path.join(staging, exportFolders[4], 'ナレーション.wav'),
      ], {signal});
      if (fileEtag(narrationTrack.source) !== narrationTrack.stamp) throw new Error('書き出し中にナレーションが更新されました。');
    }
    const audioCount = await writeAudio(staging, tracks, totalFrames / fps, signal);
    if (telopText) {
      const textFolder = path.join(staging, exportFolders[3]);
      fs.writeFileSync(path.join(textFolder, 'コピペ用.txt'), `\uFEFF${telopText}\n`);
      const times = telops.map((row, i) => `${(row.from / fps).toFixed(3)}s – ${(row.to / fps).toFixed(3)}s　${row.kind}\n${plain[i]}`);
      fs.writeFileSync(path.join(textFolder, '表示タイミング.txt'), `\uFEFF${times.join('\n\n')}\n`);
    }
    let videoInput = video;
    if (renderWithoutTelops && renderData && hasVideoTelops(renderData)) {
      onProgress?.(0, 0, 'テロップなしの映像を作成中…');
      signal?.throwIfAborted();
      videoInput = path.join(staging, 'without-telops.mp4');
      await renderWithoutTelops(withoutVideoTelops(renderData), videoInput);
      if ((await countFrames(videoInput)).frames !== totalFrames) throw new Error(needsRender);
    }
    let start = 0;
    onProgress?.(0, clips.length);
    for (const [i, clip] of clips.entries()) {
      signal?.throwIfAborted();
      const output = path.join(staging, exportFolders[0], names[i]);
      const seek = ['-ss', (start / fps).toFixed(6)];
      // The clean render supplies the picture. The requested finished video still supplies the audio mix.
      const audioInput = videoInput === video ? '0:a:0?' : '1:a:0?';
      await execOk('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', ...seek, '-i', videoInput,
        ...(videoInput === video ? [] : [...seek, '-i', video]),
        '-t', (clip.frames / fps).toFixed(6), '-map', '0:v:0', '-map', audioInput,
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', output,
      ], {signal});
      if ((await countFrames(output)).frames !== clip.frames) throw new Error(`カット ${i + 1} のフレーム数が一致しません。`);
      start += clip.frames;
      onProgress?.(i + 1, clips.length);
    }
    signal?.throwIfAborted();
    if (fileEtag(video) !== stamp) throw new Error('書き出し中に元の動画が更新されました。もう一度お試しください。');
    published = makeExportFolder(destination, path.basename(path.resolve(dir)));
    for (const sub of [...exportFolders, cutListFile]) fs.renameSync(path.join(staging, sub), path.join(published, sub));
    return {folder: published, names, ...audioCount, telops: telops.length, telopText, withoutTelops: Boolean(renderWithoutTelops), narration: !!narrationTrack};
  } catch (error) {
    if (published) fs.rmSync(published, {recursive: true, force: true});
    throw error;
  } finally {
    fs.rmSync(staging, {recursive: true, force: true});
  }
}
