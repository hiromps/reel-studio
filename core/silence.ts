// 無音検出 → 発話区間。会話クリップの IN/OUT を文の切れ目に置くため（edit-pipeline.md「切れ目の見つけ方」）。
import fs from 'node:fs';
import {exec, execOk} from './exec';
import type {SpeechRange} from '../shared/schema/catalog';

/** これより小さい音は無音とみなす（生成した声の前後の「間」を測る用。息や語尾の子音は残したいので低め） */
const EDGE_NOISE_DB = -45;
/** 声の頭・お尻に残す余白（秒）。ぴったり切ると語頭・語尾が欠けて聞こえる */
const EDGE_KEEP_HEAD_SEC = 0.04;
const EDGE_KEEP_TAIL_SEC = 0.12;
/** 削れる量がこれ未満なら書き換えない */
const EDGE_MIN_CUT_SEC = 0.08;

export type EdgeTrim = {headSec: number; tailSec: number; durSec: number};

/**
 * 音声の前後の無音から、残す範囲を決める（途中の間には触らない）。
 * silences は silencedetect の結果。全部が無音・削る量がわずかなら null
 */
export const edgeTrimRange = (silences: {start: number; end: number}[], durationSec: number): {start: number; end: number} | null => {
  if (!(durationSec > 0)) return null;
  const head = silences.find((s) => s.start <= 0.02);
  const tail = [...silences].reverse().find((s) => s.end >= durationSec - 0.02);
  const start = head ? Math.max(0, head.end - EDGE_KEEP_HEAD_SEC) : 0;
  const end = tail ? Math.min(durationSec, tail.start + EDGE_KEEP_TAIL_SEC) : durationSec;
  if (end - start < 0.2) return null; // 声が見つからない（全部が無音）ときは触らない
  if (start + (durationSec - end) < EDGE_MIN_CUT_SEC) return null;
  return {start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000};
};

/**
 * wav の前後の無音を削って同じ場所に書き戻す。削った秒数を返す（削らなかったら null）。
 * 途中の間はそのまま。失敗しても元のファイルは残る
 */
export const trimEdgeSilence = async (file: string): Promise<EdgeTrim | null> => {
  const r = await exec('ffmpeg', ['-nostdin', '-hide_banner', '-i', file, '-af', `silencedetect=noise=${EDGE_NOISE_DB}dB:d=0.05`, '-f', 'null', '-']);
  if (r.code !== 0) return null;
  const out = r.stderr + r.stdout;
  const d = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(out);
  if (!d) return null;
  const durationSec = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  const silences: {start: number; end: number}[] = [];
  let cur: number | null = null;
  for (const line of out.split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[0-9.]+)/.exec(line);
    const e = /silence_end:\s*([0-9.]+)/.exec(line);
    if (s) cur = Math.max(0, parseFloat(s[1]));
    if (e && cur !== null) {
      silences.push({start: cur, end: parseFloat(e[1])});
      cur = null;
    }
  }
  if (cur !== null) silences.push({start: cur, end: durationSec});
  const range = edgeTrimRange(silences, durationSec);
  if (!range) return null;
  const tmp = `${file}.trim.wav`;
  try {
    await execOk('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-i', file, '-af', `atrim=start=${range.start}:end=${range.end},asetpts=PTS-STARTPTS`, '-c:a', 'pcm_s16le', tmp]);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, {force: true});
  }
  return {headSec: range.start, tailSec: Math.round((durationSec - range.end) * 1000) / 1000, durSec: Math.round((range.end - range.start) * 1000) / 1000};
};

export const detectSpeech = async (file: string, durationSec: number, opt: {noiseDb?: number; minSilenceSec?: number} = {}): Promise<SpeechRange[]> => {
  const noise = opt.noiseDb ?? -30;
  const minSil = opt.minSilenceSec ?? 0.4;
  const r = await exec('ffmpeg', ['-nostdin', '-i', file, '-af', `silencedetect=noise=${noise}dB:d=${minSil}`, '-f', 'null', '-']);
  const out = r.stderr + r.stdout;
  const silences: {start: number; end: number}[] = [];
  let cur: number | null = null;
  for (const line of out.split(/\r?\n/)) {
    const s = /silence_start:\s*([0-9.]+)/.exec(line);
    const e = /silence_end:\s*([0-9.]+)/.exec(line);
    if (s) cur = parseFloat(s[1]);
    if (e && cur !== null) {
      silences.push({start: cur, end: parseFloat(e[1])});
      cur = null;
    }
  }
  if (cur !== null) silences.push({start: cur, end: durationSec});
  // 無音の補集合 = 発話
  const speech: SpeechRange[] = [];
  let t = 0;
  for (const s of silences.sort((a, b) => a.start - b.start)) {
    if (s.start - t >= 0.3) speech.push({startSec: Math.round(t * 1000) / 1000, endSec: Math.round(s.start * 1000) / 1000});
    t = Math.max(t, s.end);
  }
  if (durationSec - t >= 0.3) speech.push({startSec: Math.round(t * 1000) / 1000, endSec: Math.round(durationSec * 1000) / 1000});
  return speech;
};

/** 途中の間はこの長さまで残す（秒）。これより長い間は、真ん中を抜いてこの長さに詰める */
export const PAUSE_KEEP_SEC = 0.16;
/** 途中の間とみなす音の小ささ（息継ぎは残したいので前後の無音より少し高め） */
const PAUSE_NOISE_DB = -40;
/** 抜く量がこれ未満の間は触らない */
const PAUSE_MIN_CUT_SEC = 0.06;

/**
 * 途中の長い間から、残す範囲（つなげる順）を決める。前後の無音には触らない（そちらは edgeTrimRange）。
 * 間の真ん中を抜き、両側に keepSec の半分ずつ残すので、語尾と語頭は欠けない。抜く所が無ければ null
 */
export const pauseKeepRanges = (silences: {start: number; end: number}[], durationSec: number, keepSec = PAUSE_KEEP_SEC): {start: number; end: number}[] | null => {
  if (!(durationSec > 0)) return null;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const cuts = silences
    .filter((s) => s.start > 0.02 && s.end < durationSec - 0.02 && s.end - s.start - keepSec >= PAUSE_MIN_CUT_SEC)
    .map((s) => ({start: round(s.start + keepSec / 2), end: round(s.end - keepSec / 2)}));
  if (!cuts.length) return null;
  const keep: {start: number; end: number}[] = [];
  let from = 0;
  for (const c of cuts) {
    keep.push({start: from, end: c.start});
    from = c.end;
  }
  keep.push({start: from, end: round(durationSec)});
  return keep;
};

export type PauseTrim = {count: number; cutSec: number; durSec: number};

/**
 * wav の途中の長い間を詰めて同じ場所に書き戻す（句読点のあとに Fish Audio が置く 0.4〜0.7 秒の間が対象）。
 * 詰めた数と秒数を返す（詰める所が無ければ null）。失敗しても元のファイルは残る
 */
export const tightenPauses = async (file: string, keepSec = PAUSE_KEEP_SEC): Promise<PauseTrim | null> => {
  const r = await exec('ffmpeg', ['-nostdin', '-hide_banner', '-i', file, '-af', `silencedetect=noise=${PAUSE_NOISE_DB}dB:d=${keepSec}`, '-f', 'null', '-']);
  if (r.code !== 0) return null;
  const out = r.stderr + r.stdout;
  const d = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(out);
  if (!d) return null;
  const durationSec = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  const silences: {start: number; end: number}[] = [];
  let cur: number | null = null;
  for (const line of out.split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[0-9.]+)/.exec(line);
    const e = /silence_end:\s*([0-9.]+)/.exec(line);
    if (s) cur = Math.max(0, parseFloat(s[1]));
    if (e && cur !== null) {
      silences.push({start: cur, end: parseFloat(e[1])});
      cur = null;
    }
  }
  const keep = pauseKeepRanges(silences, durationSec, keepSec);
  if (!keep) return null;
  const tmp = `${file}.pause.wav`;
  const parts = keep.map((k, i) => `[0:a]atrim=start=${k.start}:end=${k.end},asetpts=PTS-STARTPTS[p${i}]`);
  const graph = `${parts.join(';')};${keep.map((_, i) => `[p${i}]`).join('')}concat=n=${keep.length}:v=0:a=1[out]`;
  try {
    await execOk('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-i', file, '-filter_complex', graph, '-map', '[out]', '-c:a', 'pcm_s16le', tmp]);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, {force: true});
  }
  const kept = keep.reduce((sum, k) => sum + (k.end - k.start), 0);
  return {count: keep.length - 1, cutSec: Math.round((durationSec - kept) * 1000) / 1000, durSec: Math.round(kept * 1000) / 1000};
};
