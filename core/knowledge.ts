// 構成ナレッジの保存と、完成した案件からの作り直し。集計そのものは shared/knowledge.ts（純粋）。
//
// 置き場は ~/.reel-studio/knowledge/<id>.json。案件が増えたら作り直す（knowledge-build ジョブ）と、
// 手で決めた固定値（pinned）・メモ（notes）・取り込み済みの投稿（posts）を残したまま中身が更新される。
import fs from 'node:fs';
import path from 'node:path';
import {loadSettings, settingsDir} from './settings';
import {writeJsonAtomic} from './json-io';
import {listProjects, readBrief, readCuts, readNarration} from './project';
import {loadCatalog} from './catalog';
import {instagramMcpEnv} from './instagram-mcp';
import {mcpInitialize, mcpToolJson} from '../shared/instagram-mcp';
import {findPersona} from '../shared/personas';
import {KnowledgeFinishSchema} from '../shared/knowledge-finish';
import {
  buildKnowledge, editKnowledgeNotes, KnowledgeFixedSchema, KnowledgeSchema, normalizePost, summarizeVideo,
  type Knowledge, type KnowledgePost, type KnowledgeVideo,
} from '../shared/knowledge';

const ID = /^[a-z0-9][a-z0-9._-]{0,39}$/;
export const knowledgeDir = (): string => path.join(settingsDir(), 'knowledge');
const fileOf = (id: string): string => {
  if (!ID.test(id)) throw new Error('ナレッジの id は英小文字・数字・ハイフン（40 文字まで）です: ' + id);
  return path.join(knowledgeDir(), id + '.json');
};

export const readKnowledge = (id: string): Knowledge | null => {
  const file = fileOf(id);
  if (!fs.existsSync(file)) return null;
  return KnowledgeSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
};

/** 壊れたファイルは飛ばす（1 つ壊れても他のナレッジは使えるように） */
export const listKnowledge = (): Knowledge[] => {
  if (!fs.existsSync(knowledgeDir())) return [];
  const out: Knowledge[] = [];
  for (const name of fs.readdirSync(knowledgeDir())) {
    if (!name.endsWith('.json') || !ID.test(name.slice(0, -5))) continue;
    try {
      const k = readKnowledge(name.slice(0, -5));
      if (k) out.push(k);
    } catch {
      /* 読めないものは一覧に出さない */
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
};

export const saveKnowledge = (k: Knowledge): Knowledge => {
  const parsed = KnowledgeSchema.parse(k);
  writeJsonAtomic(fileOf(parsed.id), parsed, {backupDir: path.join(knowledgeDir(), 'backups')});
  return parsed;
};

/** 仕上げまで終わった案件（out/final.mp4 がある）を要約する。読めない案件は理由を付けて飛ばす */
export const collectKnowledgeVideos = (opt: {persona?: string; slugs?: readonly string[]} = {}): {videos: KnowledgeVideo[]; skipped: string[]} => {
  const want = opt.slugs?.length ? new Set(opt.slugs.map((s) => s.replace(/-reel$/, ''))) : null;
  const videos: KnowledgeVideo[] = [];
  const skipped: string[] = [];
  for (const info of listProjects()) {
    const name = info.slug.replace(/-reel$/, '');
    if (want ? !want.has(name) : !(info.out.final || info.out.narration)) continue;
    if (!info.has.cuts || !info.has.brief) continue;
    try {
      const brief = readBrief(info.dir);
      if (!brief) continue;
      if (!want && opt.persona && brief.persona !== opt.persona) continue;
      const finals = ['final_narration.mp4', 'final.mp4'].map((f) => path.join(info.dir, 'out', f)).filter((f) => fs.existsSync(f));
      const video = summarizeVideo({
        slug: info.slug,
        shop: brief.shop.name,
        persona: brief.persona,
        format: brief.format ?? findPersona(brief.persona)?.defaultFormat,
        cuts: readCuts(info.dir),
        catalog: loadCatalog(info.dir),
        narration: readNarration(info.dir),
        finishedAt: finals.length ? new Date(Math.max(...finals.map((f) => fs.statSync(f).mtimeMs))).toISOString() : undefined,
      });
      if (video) videos.push(video);
      else skipped.push(`${info.slug}: カットが無い`);
    } catch (e) {
      skipped.push(`${info.slug}: ${(e as Error).message.split('\n')[0].slice(0, 120)}`);
    }
  }
  return {videos, skipped};
};

/** 投稿の配列がどの階層にあっても拾う（MCP の返り値は {posts:[…]} のことも {items:[…]} のこともある） */
const postsIn = (raw: unknown): KnowledgePost[] => {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw as Record<string, unknown>).find((v) => Array.isArray(v)) : null;
  return Array.isArray(list) ? list.map(normalizePost).filter((p): p is KnowledgePost => !!p) : [];
};

/** Instagram の MCP から、アカウントの投稿（キャプション・再生数など）を取る。鍵が無ければ例外 */
export const fetchAccountPosts = async (account: string, count: number, opt: {signal?: AbortSignal} = {}): Promise<KnowledgePost[]> => {
  const env = instagramMcpEnv();
  if (!env) throw new Error('Instagram の MCP の鍵が設定されていません（Settings の Instagram）');
  const conn = {url: env.url, apiKey: env.apiKey};
  await mcpInitialize(conn, opt);
  let username = env.account;
  if (!username) {
    const list = await mcpToolJson<{accounts?: {username?: string; isActive?: boolean}[]}>(conn, 'list_instagram_accounts', {}, opt);
    username = list.accounts?.find((a) => a.isActive && a.username)?.username;
    if (!username) throw new Error('Instagram の MCP に有効な実行アカウントがありません');
  }
  const target = account.replace(/^@/, '');
  return postsIn(await mcpToolJson(conn, 'get_user_posts', {username, ...(target === username ? {} : {target}), count: Math.min(500, Math.max(1, Math.round(count)))}, opt));
};

export type KnowledgeBuildParams = {
  id?: string;
  label?: string;
  persona?: string;
  slugs?: string[];
  /** 投稿実績を取る Instagram アカウント。省略時は前の版の値、無ければ人格の repostAccount */
  account?: string;
  /** Instagram から取る件数（既定 60）。0 で取りに行かない */
  postCount?: number;
  /** 外で取ってきた投稿（growgram の get_user_posts / get_top_posts の結果そのままでよい） */
  posts?: unknown;
  pinned?: unknown;
  addNotes?: string[];
  removeNotes?: string[];
  /** 仕上げの決まり（決まったカット・録音・効果音）。渡すと丸ごと置き換える。省略時は前の版のまま */
  finish?: unknown;
};

export type KnowledgeBuildResult = {knowledge: Knowledge; skipped: string[]; fetchedPosts: number; fetchError?: string};

export async function rebuildKnowledge(p: KnowledgeBuildParams, opt: {onLine?: (l: string) => void; signal?: AbortSignal} = {}): Promise<KnowledgeBuildResult> {
  const log = opt.onLine ?? (() => {});
  const persona = (p.persona ?? '').trim();
  const id = (p.id ?? persona).trim().toLowerCase();
  if (!id) throw new Error('id か persona を指定してください（例: persona "hiro"）');
  const prev = readKnowledge(id);
  const personaDef = persona ? findPersona(persona) : undefined;
  if (persona && !personaDef) throw new Error('その人格はありません: ' + persona);
  const {videos, skipped} = collectKnowledgeVideos({persona: persona || prev?.persona || undefined, slugs: p.slugs});
  if (!videos.length) throw new Error('集計できる完成動画がありません（書き出し済みの案件が対象です）');
  log(`完成動画 ${videos.length} 本を集計します${skipped.length ? `（読めなかった案件 ${skipped.length} 本）` : ''}`);
  for (const s of skipped) log(`  飛ばした: ${s}`);

  const account = (p.account ?? prev?.account ?? personaDef?.caption?.repostAccount ?? '').replace(/^@/, '').trim();
  const given = postsIn(p.posts);
  if (p.posts !== undefined) log(`渡された投稿 ${given.length} 件を取り込みます`);
  let fetched: KnowledgePost[] = [];
  let fetchError: string | undefined;
  const count = typeof p.postCount === 'number' ? p.postCount : 60;
  if (account && count > 0 && p.posts === undefined) {
    try {
      log(`Instagram @${account} の投稿を ${count} 件まで取りに行きます`);
      fetched = await fetchAccountPosts(account, count, {signal: opt.signal});
      log(`  ${fetched.length} 件取れました`);
    } catch (e) {
      fetchError = (e as Error).message;
      log(`! 投稿実績は取れませんでした: ${fetchError}（並び順と文言の集計は続けます。あとで posts を渡すか、作り直すと入ります）`);
    }
  }

  let knowledge = buildKnowledge({
    id,
    label: (p.label ?? prev?.label ?? (personaDef ? `${personaDef.label} の構成ナレッジ` : id)).slice(0, 80),
    persona: persona || prev?.persona || '',
    ...(account ? {account} : {}),
    videos,
    posts: [...fetched, ...given],
    prev,
    pinned: p.pinned ? KnowledgeFixedSchema.parse(p.pinned) : undefined,
    finish: p.finish ? KnowledgeFinishSchema.parse(p.finish) : undefined,
    ttsModel: loadSettings().tts.modelId,
  });
  if (p.addNotes?.length || p.removeNotes?.length) knowledge = editKnowledgeNotes(knowledge, p.addNotes, p.removeNotes);
  saveKnowledge(knowledge);
  log(`ナレッジ「${knowledge.label}」を保存しました（${knowledge.videos.length} 本・流れ ${knowledge.flows[0]?.flow ?? '-'}・実績つき ${knowledge.performance?.matched ?? 0} 本）`);
  return {knowledge, skipped, fetchedPosts: fetched.length, ...(fetchError ? {fetchError} : {})};
}
