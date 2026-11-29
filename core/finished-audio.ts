import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {bgmResolved} from '../shared/bgm';
import type {Narration} from '../shared/schema/narration';
import {studioConfig} from '../studio.config';
import {fileEtag} from './json-io';
import {randomUUID} from 'node:crypto';

const asset = z.object({source: z.string(), stamp: z.string().nullable(), label: z.string().optional()});
export const FinishedAudioSchema = z.object({
  music: asset.extend({
    gainDb: z.number(), startSec: z.number(), fadeInSec: z.number(), fadeOutSec: z.number(), loop: z.boolean(), duck: z.boolean(),
  }).optional(),
  effects: z.array(asset.extend({
    at: z.number(), gainDb: z.number(), trimSec: z.number().optional(), fadeOutSec: z.number().optional(),
  })),
  narration: z.object({stamp: z.string()}).nullable().optional(),
});
export type FinishedAudio = z.infer<typeof FinishedAudioSchema>;

/** Same library and relative-path resolution as the mixer. */
export const sfxRootOf = (narration: Narration): string =>
  (typeof narration.sfxDir === 'string' && narration.sfxDir) || studioConfig.sfxDir || '';

export const leveledNarrationPath = (dir: string): string => path.join(dir, 'narration', '_narration_leveled.wav');

export const finishedNarrationPath = (dir: string, video: string): string =>
  path.join(dir, studioConfig.studioDirName, `${path.basename(video)}.narration.wav`);

export const saveFinishedNarration = async (dir: string, video: string): Promise<{stamp: string}> => {
  const output = finishedNarrationPath(dir, video);
  const temp = `${output}.${randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(output), {recursive: true});
  try {
    // This track has trims, speeds and pauses from the mix, with none of the accompaniment.
    await fs.promises.copyFile(leveledNarrationPath(dir), temp, fs.constants.COPYFILE_EXCL);
    const stamp = fileEtag(temp);
    if (!stamp) throw new Error('ナレーションの保存結果を確認できません。');
    fs.renameSync(temp, output);
    return {stamp};
  } finally {
    fs.rmSync(temp, {force: true});
  }
};

export const finishedAudio = (dir: string, narration: Narration | null, maxMtime = Infinity): FinishedAudio => {
  if (!narration) return {effects: []};
  const root = sfxRootOf(narration);
  const sourceOf = (file: string, label?: string) => {
    const source = path.resolve(dir, root, file);
    const stat = fs.statSync(source, {throwIfNoEntry: false});
    const stamp = root && stat?.isFile() && stat.mtimeMs <= maxMtime ? fileEtag(source) : null;
    return {source, stamp, label};
  };
  const music = narration.bgm?.file ? {...sourceOf(narration.bgm.file, narration.bgm.label), ...bgmResolved(narration.bgm)} : undefined;
  const effects = (narration.sfx ?? []).map(s => ({
    ...sourceOf(s.file, s.label), at: s.at, trimSec: s.trimSec, fadeOutSec: s.fadeOutSec,
    gainDb: (s.gainDb ?? 0) + (narration.sfxGainDb ?? 0),
  })).sort((a, b) => a.at - b.at);
  return {music, effects};
};
