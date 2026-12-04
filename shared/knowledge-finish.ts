// 構成ナレッジの「仕上げの決まり」。毎回同じカット（挨拶）・同じ録音（挨拶と締めの声）・同じ効果音を、
// 台本の組み立て直後と効果音の自動配置のときに自動で入れる。ここは純粋な計算だけ（ファイルは core/knowledge-finish.ts）。
import {z} from 'zod';
import type {Cut, Narration, NarrationSegment, ReelData, Sfx} from './schema';
import {cutRanges, telopGroupsOf} from './timeline';

const text = (max: number) => z.string().max(max);

/** 決まった位置に入れるカットの並び（挨拶など）。素材は素材一覧の元ファイル名で探す */
export const FinishInsertSchema = z.object({
  label: text(40),
  /** 動画のこの秒以降で最初のカット境界に入れる */
  atSec: z.number().min(0),
  cuts: z
    .array(
      z.object({
        /** 素材一覧（catalog）の original に含まれる文字。固定素材なら「固定素材/<ファイル名>」の一部 */
        original: z.string().min(1).max(300),
        inSec: z.number().min(0),
        outSec: z.number().positive(),
        telop: text(60),
      }),
    )
    .min(1)
    .max(6),
});
export type FinishInsert = z.infer<typeof FinishInsertSchema>;

/** このテロップが出る頭に、音声ライブラリの録音を置く（挨拶・締めの声）。TTS では作らない */
export const FinishVoiceSchema = z.object({
  telop: z.string().min(1).max(60),
  /** 音声ライブラリ（narration-library）の id */
  libraryId: z.string().uuid(),
  /** テロップの頭からずらす秒（マイナスで前に出す） */
  offsetSec: z.number().min(-2).max(2).optional(),
});
export type FinishVoice = z.infer<typeof FinishVoiceSchema>;

/**
 * 効果音の決まり。role を書くと自動配置で付いたその役割の音を上書きし、telop を書くとそのテロップが出る頭に file を置く
 */
export const FinishSfxSchema = z
  .object({
    role: text(30).optional(),
    telop: text(60).optional(),
    /** sfx/ からの相対パス。role の上書きでは省略できる（音はそのままで長さや音量だけ変える） */
    file: text(200).optional(),
    trimSec: z.number().positive().max(30).optional(),
    gainDb: z.number().min(-30).max(12).optional(),
    fadeOutSec: z.number().min(0).max(10).optional(),
    label: text(80).optional(),
  })
  .refine((v) => !!v.role !== !!v.telop, {message: 'role か telop のどちらか一方を書いてください'})
  .refine((v) => !v.telop || !!v.file, {message: 'telop に置く効果音は file が要ります'});
export type FinishSfx = z.infer<typeof FinishSfxSchema>;

export const KnowledgeFinishSchema = z.object({
  inserts: z.array(FinishInsertSchema).max(4).default([]),
  voices: z.array(FinishVoiceSchema).max(8).default([]),
  sfx: z.array(FinishSfxSchema).max(20).default([]),
});
export type KnowledgeFinish = z.infer<typeof KnowledgeFinishSchema>;

export const finishIsEmpty = (f: KnowledgeFinish | undefined | null): boolean => !f || (!f.inserts.length && !f.voices.length && !f.sfx.length);

/** 文言の突き合わせ用。タグ・空白・句読点を落とす */
export const finishKey = (s: string): string =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[\s、。，．,.!！?？・…「」『』〜~ー\-]/g, '');

const telopOf = (c: Cut): string => (c.main && 'text' in c.main ? String(c.main.text ?? '') : '');

/** そのテロップが最初に出るカットの位置と、同じテロップが続く終わり（秒） */
export const telopSpan = (cuts: Pick<ReelData, 'fps' | 'cuts'>, telop: string): {index: number; startSec: number; endSec: number} | null => {
  const key = finishKey(telop);
  if (!key) return null;
  const g = telopGroupsOf(cuts).find((x) => finishKey(String(x.def.text ?? '')) === key);
  if (!g) return null;
  return {index: g.cutIndices[0], startSec: g.from / cuts.fps, endSec: (g.from + g.dur) / cuts.fps};
};

export type FinishClip = {src: string; durationSec?: number};

export type FinishCutsResult = {cuts: ReelData; log: string[]; changed: boolean};

/**
 * 決まったカットを入れる。すでに同じテロップのカットがあれば、素材と切り出し位置だけ決まりに揃える。
 * 無ければ atSec 以降の最初の境界に差し込み、同じテロップが 3 カット以上続く所から同じ本数を外して尺を保つ
 * （外せる所が無ければ長くなったままにして知らせる）
 */
export const applyFinishCuts = (data: ReelData, finish: KnowledgeFinish, findClip: (original: string) => FinishClip | undefined): FinishCutsResult => {
  const log: string[] = [];
  let cuts = data.cuts.map((c) => ({...c}));
  let slots = data.meta?.slots ? [...data.meta.slots] : undefined;
  let changed = false;
  const clipId = (src: string) => /(\d+)_/.exec(src.split('/').pop() ?? '')?.[1] ?? '';

  for (const ins of finish.inserts) {
    const found = ins.cuts.map((c) => ({def: c, clip: findClip(c.original)}));
    const lost = found.filter((f) => !f.clip);
    if (lost.length) {
      log.push(`! ${ins.label}: 素材が見つからないので入れていません（${lost.map((f) => f.def.original).join('、')}）。素材の読み込みで固定素材を含めてください`);
      continue;
    }
    const short = found.find((f) => f.clip!.durationSec !== undefined && f.def.outSec > f.clip!.durationSec + 0.05);
    if (short) {
      log.push(`! ${ins.label}: 素材が決まりの切り出し位置（〜${short.def.outSec} 秒）より短いので入れていません（${short.def.original}）`);
      continue;
    }
    // 同じテロップのカットを探す。無ければ、台本 AI が言い回しを変えたもの（「おっしー！」と「おっしーです！」）や、
    // 決まりの素材をすでに当ててあるカットを同じものとして扱う（別物とみなすと挨拶が二重に入る）
    const taken = new Set<number>();
    const at: number[] = found.map((f) => {
      const key = finishKey(f.def.telop);
      const i = cuts.findIndex((c, idx) => !taken.has(idx) && finishKey(telopOf(c)) === key);
      if (i >= 0) taken.add(i);
      return i;
    });
    found.forEach((f, n) => {
      if (at[n] >= 0) return;
      const key = finishKey(f.def.telop);
      const i = cuts.findIndex((c, idx) => {
        if (taken.has(idx)) return false;
        if (c.src === f.clip!.src) return true;
        const k = finishKey(telopOf(c));
        return k.length >= 3 && key.length >= 3 && (k.includes(key) || key.includes(k));
      });
      if (i >= 0) taken.add(i);
      at[n] = i;
    });
    if (at.every((i) => i >= 0)) {
      // すでにある: 素材・切り出し位置・テロップの文言を決まりに揃える
      let fixed = 0;
      found.forEach((f, n) => {
        const c = cuts[at[n]];
        const reworded = !!f.def.telop && telopOf(c) !== f.def.telop;
        if (c.src !== f.clip!.src || c.inSec !== f.def.inSec || c.outSec !== f.def.outSec || reworded) {
          const {playbackRate: _rate, ...rest} = c as Cut & {playbackRate?: number};
          cuts[at[n]] = {...rest, src: f.clip!.src, inSec: f.def.inSec, outSec: f.def.outSec, ...(reworded ? {main: {...(rest.main ?? {}), text: f.def.telop}} : {})} as Cut;
          if (slots) slots = slots.map((s) => (s.cutId === c.id ? {...s, clipId: clipId(f.clip!.src) || s.clipId} : s));
          fixed++;
        }
      });
      if (fixed) {
        changed = true;
        log.push(`${ins.label}: ${fixed} カットの素材・切り出し位置・テロップを決まりに揃えました`);
      }
      continue;
    }
    // 一部だけある半端な状態は、あるものを外してから入れ直す
    const stale = new Set(at.filter((i) => i >= 0).map((i) => cuts[i].id));
    if (stale.size) {
      cuts = cuts.filter((c) => !stale.has(c.id));
      if (slots) slots = slots.filter((s) => !stale.has(s.cutId));
    }
    const ranges = cutRanges({...data, cuts});
    let index = ranges.findIndex((r) => r.startSec >= ins.atSec - 1e-6);
    if (index < 0) index = cuts.length;
    const used = new Set(cuts.map((c) => c.id));
    const fresh = found.map((f, n) => {
      let id = `fx${String(n + 1).padStart(2, '0')}`;
      for (let k = 2; used.has(id); k++) id = `fx${String(n + 1).padStart(2, '0')}_${k}`;
      used.add(id);
      return {id, src: f.clip!.src, inSec: f.def.inSec, outSec: f.def.outSec, ...(f.def.telop ? {main: {text: f.def.telop}} : {})} as Cut;
    });
    cuts.splice(index, 0, ...fresh);
    if (slots) {
      const model = slots[Math.min(index, slots.length - 1)];
      const at2 = index > 0 ? slots.findIndex((s) => s.cutId === cuts[index - 1].id) + 1 : 0;
      slots.splice(at2, 0, ...fresh.map((c) => ({...(model ?? {}), cutId: c.id, clipId: clipId(c.src), segment: ins.label, role: model?.role ?? 'info', textStatus: 'draft', locked: false, qc: []}) as NonNullable<typeof slots>[number]));
    }
    // 尺を保つ: 同じテロップが 3 カット以上続く所の最後のカットを、入れた本数ぶん外す
    const freshIds = new Set(fresh.map((c) => c.id));
    const dropped: string[] = [];
    for (let n = 0; n < fresh.length - stale.size; n++) {
      const all = telopGroupsOf({fps: data.fps, cuts});
      // フックと締めのグループは崩さない
      const free = all.filter((g) => g !== all[0] && g !== all[all.length - 1] && !g.cutIndices.some((i) => freshIds.has(cuts[i].id ?? '')));
      const byLength = (a: (typeof all)[number], b: (typeof all)[number]) => b.cutIndices.length - a.cutIndices.length || b.from - a.from;
      // 3 カット以上続く所が無ければ、2 カットの所から
      const g = free.filter((x) => x.cutIndices.length >= 3).sort(byLength)[0] ?? free.filter((x) => x.cutIndices.length === 2).sort(byLength)[0];
      if (!g) break;
      const victim = cuts[g.cutIndices[g.cutIndices.length - 1]];
      dropped.push(victim.id ?? `${g.cutIndices[g.cutIndices.length - 1] + 1} 枚目`);
      cuts = cuts.filter((c) => c !== victim);
      if (slots && victim.id) slots = slots.filter((s) => s.cutId !== victim.id);
    }
    changed = true;
    const need = fresh.length - stale.size;
    log.push(`${ins.label}: ${ranges[index] ? ranges[index].startSec.toFixed(1) : '末尾'} 秒に ${fresh.length} カット入れました${dropped.length ? `（尺を保つため、同じテロップが続く所から ${dropped.length} カット外しました: ${dropped.join('、')}）` : ''}`);
    log.push(`! ${ins.label}: カットを入れて後ろがずれたので、ナレーションの位置がテロップと合っているか確かめてください`);
    if (dropped.length < need) log.push(`! ${ins.label}: 外せるカットが足りず、動画が ${need - dropped.length} カットぶん長くなっています。カットを減らすか尺を見直してください`);
  }
  if (!changed) return {cuts: data, log, changed};
  return {cuts: {...data, cuts, ...(data.meta ? {meta: {...data.meta, ...(slots ? {slots} : {})}} : {})}, log, changed};
};

export type FinishLibraryAudio = {id: string; title: string; text: string; durSec: number; startSec?: number; trimSec?: number; gainDb?: number};

export const finishVoiceSegmentId = (libraryId: string): string => `lib_${libraryId.replace(/-/g, '').slice(0, 12)}`;

export type FinishVoicesResult = {narration: Narration; log: string[]; changed: boolean; copy: {libraryId: string; segmentId: string}[]};

/**
 * 決まった録音をテロップの頭に置く。同じことを言っている TTS のブロック（挨拶・締めの文を AI が書いてしまった場合）は外す
 */
export const applyFinishVoices = (cuts: Pick<ReelData, 'fps' | 'cuts'>, narration: Narration, finish: KnowledgeFinish, findAudio: (libraryId: string) => FinishLibraryAudio | undefined): FinishVoicesResult => {
  const log: string[] = [];
  const copy: {libraryId: string; segmentId: string}[] = [];
  let segments: NarrationSegment[] = narration.segments.map((s) => ({...s}));
  let changed = false;
  for (const v of finish.voices) {
    const span = telopSpan(cuts, v.telop);
    if (!span) {
      log.push(`! 録音を置けません: テロップ「${v.telop}」のカットがありません`);
      continue;
    }
    const audio = findAudio(v.libraryId);
    if (!audio) {
      log.push(`! 録音を置けません: 音声ライブラリに ${v.libraryId} がありません（テロップ「${v.telop}」）`);
      continue;
    }
    const id = finishVoiceSegmentId(v.libraryId);
    const at = Math.max(0, Math.round((span.startSec + (v.offsetSec ?? 0)) * 1000) / 1000);
    const said = finishKey(audio.text);
    const before = segments.length;
    // 同じ文を読む TTS のブロックは録音と二重になるので外す（録音したものは残す）
    segments = segments.filter((s) => s.id === id || s.recorded || !finishKey(s.text) || !(said.includes(finishKey(s.text)) || finishKey(s.text).includes(said)));
    const removed = before - segments.length;
    const next: NarrationSegment = {
      id,
      label: `${audio.title}（ライブラリ）`.slice(0, 80),
      at,
      durSec: audio.durSec,
      ...(audio.startSec !== undefined ? {startSec: audio.startSec} : {}),
      ...(audio.trimSec !== undefined ? {trimSec: audio.trimSec} : {}),
      ...(audio.gainDb !== undefined ? {gainDb: audio.gainDb} : {}),
      text: audio.text,
      recorded: true,
      sourceFile: `ライブラリ「${audio.title}」`.slice(0, 200),
    };
    const i = segments.findIndex((s) => s.id === id);
    const same = i >= 0 && segments[i].at === at && segments[i].durSec === next.durSec && segments[i].startSec === next.startSec && segments[i].trimSec === next.trimSec;
    if (i >= 0) segments[i] = {...segments[i], ...next};
    else segments.push(next);
    copy.push({libraryId: v.libraryId, segmentId: id});
    if (!same || removed) {
      changed = true;
      log.push(`録音「${audio.title}」を ${at.toFixed(2)} 秒（テロップ「${v.telop}」の頭）に置きました${removed ? `（同じ文の読み上げブロック ${removed} 個を外しました）` : ''}`);
    }
  }
  segments.sort((a, b) => a.at - b.at);
  return {narration: changed ? {...narration, segments} : narration, log, changed, copy};
};

/** 自動で置いた効果音に、効果音の決まりを当てる。telop の決まりと近すぎる自動の音は外す（hook は残す） */
export const applyFinishSfx = (sfx: readonly Sfx[], cuts: Pick<ReelData, 'fps' | 'cuts'>, finish: KnowledgeFinish, opt: {nearSec?: number} = {}): {sfx: Sfx[]; log: string[]} => {
  const log: string[] = [];
  const near = opt.nearSec ?? 0.5;
  // 前に当てた決まりの音は置き直す（やり直しても増えない）
  let out: Sfx[] = sfx.filter((s) => s.role !== 'fixed').map((s) => ({...s}));
  const tune = (r: FinishSfx): Partial<Sfx> => ({
    ...(r.file ? {file: r.file} : {}),
    ...(r.trimSec !== undefined ? {trimSec: r.trimSec} : {}),
    ...(r.gainDb !== undefined ? {gainDb: r.gainDb} : {}),
    ...(r.fadeOutSec !== undefined ? {fadeOutSec: r.fadeOutSec} : {}),
    ...(r.label ? {label: r.label} : {}),
  });
  for (const r of finish.sfx.filter((x) => x.role)) {
    const hit = out.filter((s) => s.role === r.role);
    if (!hit.length) continue;
    out = out.map((s) => (s.role === r.role ? {...s, ...tune(r)} : s));
    log.push(`効果音の決まり: [${r.role}] ${hit.length} 個を上書きしました（${[r.file, r.trimSec !== undefined ? `${r.trimSec} 秒` : '', r.gainDb !== undefined ? `${r.gainDb}dB` : ''].filter(Boolean).join('・')}）`);
  }
  let n = 0;
  for (const r of finish.sfx.filter((x) => x.telop)) {
    const span = telopSpan(cuts, r.telop!);
    if (!span) {
      log.push(`! 効果音を置けません: テロップ「${r.telop}」のカットがありません`);
      continue;
    }
    const at = Math.round(span.startSec * 1000) / 1000;
    const dropped = out.filter((s) => s.role !== 'hook' && !s.id.startsWith('fixed') && Math.abs(s.at - at) < near);
    out = out.filter((s) => !dropped.includes(s));
    n++;
    out.push({id: `fixed${n > 1 ? n : ''}`, at, file: r.file!, role: 'fixed', trimSec: r.trimSec ?? 1, fadeOutSec: r.fadeOutSec ?? 0.25, gainDb: r.gainDb ?? -4, label: r.label ?? r.file!.split('/').pop()!.replace(/\.[^.]+$/, '')});
    log.push(`効果音の決まり: ${at.toFixed(2)} 秒（テロップ「${r.telop}」の頭）に ${r.label ?? r.file} を置きました${dropped.length ? `（近くの自動の音 ${dropped.length} 個を外しました）` : ''}`);
  }
  return {sfx: out.sort((a, b) => a.at - b.at), log};
};

/** 台本 AI に渡す説明。自動で入るものを二重に書かせないため */
export const finishPrompt = (f: KnowledgeFinish | undefined | null): string => {
  if (finishIsEmpty(f)) return '';
  const lines: string[] = ['アプリが自動で入れるもの（台本ではこの位置を空けておく。二重に書かない）:'];
  for (const ins of f!.inserts) lines.push(`- ${ins.label}: ${ins.atSec} 秒から ${ins.cuts.length} カット（テロップ ${ins.cuts.map((c) => `「${c.telop}」`).join('')}）を固定の素材で入れる。この区間は台本に同じテロップで書き、他の素材を当てない`);
  for (const v of f!.voices) lines.push(`- テロップ「${v.telop}」の声は録音済みのものを置く。この文のナレーションは書かない`);
  if (f!.sfx.length) lines.push('- 効果音は決まりどおりに自動で付く');
  return lines.join('\n');
};
