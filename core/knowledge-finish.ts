// 構成ナレッジの「仕上げの決まり」を案件に当てる（決まったカットの挿入・録音の配置）。計算は shared/knowledge-finish.ts
import fs from 'node:fs';
import path from 'node:path';
import type {Knowledge} from '../shared/knowledge';
import {applyFinishCuts, applyFinishVoices, finishIsEmpty, type FinishClip} from '../shared/knowledge-finish';
import {loadCatalog} from './catalog';
import {hasReelCuts} from './reel-cuts';
import {listNarrationLibrary, narrationLibraryAudio} from './narration-library';
import {readCuts, readNarration, writeCuts, writeNarration} from './project';

/** cuts.json の meta に残す、使ったナレッジの id（効果音の自動配置があとで決まりを引くため） */
export const KNOWLEDGE_META_KEY = 'knowledgeId';

export const projectKnowledgeId = (dir: string): string | undefined => {
  try {
    const id = (readCuts(dir).meta as Record<string, unknown> | undefined)?.[KNOWLEDGE_META_KEY];
    return typeof id === 'string' && id ? id : undefined;
  } catch {
    return undefined;
  }
};

/**
 * 決まったカット（挨拶）を入れ、決まった録音（挨拶・締めの声）をテロップの頭に置く。何度呼んでも同じ結果になる。
 * 効果音の決まりは効果音の自動配置（core/sfx.ts）のときに当てる
 */
export const applyKnowledgeFinish = (dir: string, knowledge: Knowledge): string[] => {
  const finish = knowledge.finish;
  const done: string[] = [];
  if (hasReelCuts(dir)) return finishIsEmpty(finish) ? done : ['! 仕上げの決まりは reel-cuts 形式の案件には未対応です'];

  let cuts = readCuts(dir);
  let cutsChanged = (cuts.meta as Record<string, unknown> | undefined)?.[KNOWLEDGE_META_KEY] !== knowledge.id;
  if (cutsChanged) cuts = {...cuts, meta: {...(cuts.meta ?? {}), [KNOWLEDGE_META_KEY]: knowledge.id}};
  if (finish && finish.inserts.length) {
    const catalog = loadCatalog(dir);
    const findClip = (original: string): FinishClip | undefined => {
      const clip = catalog?.clips.find((c) => !c.user?.ng && (c.original ?? '').includes(original));
      return clip ? {src: clip.src, durationSec: clip.probe?.durationSec} : undefined;
    };
    const r = applyFinishCuts(cuts, finish, findClip);
    done.push(...r.log);
    if (r.changed) {
      cuts = r.cuts;
      cutsChanged = true;
    }
  }
  if (cutsChanged) writeCuts(dir, cuts, {preserveOrder: true});

  if (finish && finish.voices.length) {
    const narration = readNarration(dir);
    if (!narration) return [...done, '! ナレーション原稿がまだ無いので、録音は置いていません'];
    const library = listNarrationLibrary();
    const r = applyFinishVoices(cuts, narration, finish, (id) => library.find((e) => e.id === id));
    done.push(...r.log);
    const outDir = path.join(dir, 'narration');
    for (const c of r.copy) {
      const target = path.join(outDir, `${c.segmentId}.wav`);
      if (fs.existsSync(target)) continue;
      const source = narrationLibraryAudio(c.libraryId);
      if (!source) {
        done.push(`! 音声ライブラリの音声ファイルがありません: ${c.libraryId}`);
        continue;
      }
      fs.mkdirSync(outDir, {recursive: true});
      fs.copyFileSync(source, target);
    }
    if (r.changed) writeNarration(dir, r.narration);
  }
  return done;
};
