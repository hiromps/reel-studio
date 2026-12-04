// Reel Studio を外部の AI（Claude・ChatGPT・Cursor など）から操作するための MCP ツール。
//
// どのツールも Reel Studio の REST API を呼ぶだけ（画面のボタンと同じ口）。新しい処理はここに書かない。
// ローカル版とクラウド版は API の形が同じなので、このファイルは両方でそのまま使う。
import {JOB_TYPES} from '../jobs';
import {normalizeSlug} from '../project';
import {knowledgePrompt, type Knowledge} from '../knowledge';
import type {ApiClient} from './api-client';
import type {McpServerDef, McpTool, McpToolResult} from './protocol';

export type ToolCtx = {api: ApiClient};

const enc = encodeURIComponent;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 案件名。「-reel」はサーバーが補うので、付いていても付いていなくてもよい */
const slugProp = {type: 'string', description: '案件名（list_projects の slug。末尾の -reel は省略可）'};

// ───────────────────────── 契約ファイル ─────────────────────────

const JSON_DOCS = ['catalog', 'brief', 'cuts', 'narration'] as const;
const READ_DOCS = [...JSON_DOCS, 'caption', 'script', 'hooks', 'reference', 'script-plan', 'order'] as const;
const WRITE_DOCS = [...JSON_DOCS, 'caption', 'script', 'hooks'] as const;

const docPath = (slug: string, name: string): string => {
  const base = `/api/projects/${enc(slug)}`;
  if ((JSON_DOCS as readonly string[]).includes(name)) return `${base}/files/${name}`;
  if (name === 'script-plan') return `${base}/script/plan`;
  return `${base}/${name}`;
};

/** catalog は 1 本ごとにサムネのパスや見た目の指紋を持っていて大きい。判断に要らないものを落とす */
const compactCatalog = (data: unknown): unknown => {
  const c = data as {clips?: Record<string, unknown>[]} | null;
  if (!c || !Array.isArray(c.clips)) return data;
  return {...c, clips: c.clips.map(({thumbs: _thumbs, look: _look, scenes: _scenes, ...rest}) => rest)};
};

// ───────────────────────── ジョブ ─────────────────────────

const WAIT_MAX_SEC = 45;
const POLL_MS = 2000;
const isFinished = (status: unknown): boolean => status === 'done' || status === 'failed' || status === 'cancelled';

type JobView = Record<string, unknown> & {id?: string; status?: string; log?: unknown; logTail?: unknown};

/** ログは末尾だけ返す（レンダーは数百行になる） */
const trimJob = (job: JobView, logLines: number): JobView => {
  const all = Array.isArray(job.log) ? (job.log as string[]) : Array.isArray(job.logTail) ? (job.logTail as string[]) : [];
  const {log: _log, logTail: _tail, ...rest} = job;
  return {...rest, log: logLines > 0 ? all.slice(-logLines) : []};
};

const waitJob = async (api: ApiClient, id: string, waitSec: number, logLines: number): Promise<JobView> => {
  const until = Date.now() + Math.min(WAIT_MAX_SEC, Math.max(0, waitSec)) * 1000;
  for (;;) {
    const job = (await api.get(`/api/jobs/${enc(id)}`)).json as JobView;
    if (isFinished(job.status) || Date.now() + POLL_MS > until) {
      const view = trimJob(job, logLines);
      return isFinished(job.status) ? view : {...view, note: 'まだ終わっていません。get_job に同じ id と waitSec を渡して続きを待ってください'};
    }
    await sleep(POLL_MS);
  }
};

const JOB_GUIDE = `主なジョブ（type）と params。slug は案件名。AI と書いたものは PC の Claude Code などを裏で走らせる。

【素材】
- catalog {materialsDir, force?}: 素材フォルダ（PC 上のパス）を読み込んで catalog.json を作る。サムネと軽量プロキシも作る
- ai-tag {force?}: 素材 1 本ずつに内容のタグを付ける（AI）
- mosaic {ids:[clipId]} / mosaic-revert {ids}: 顔ぼかしをかける／戻す

【構成・文言】
- ai-facts {force?}: 店舗情報を裏取りして brief に書く（AI）
- ai-script-draft {request, assemble?, knowledge?}: 依頼文から台本（script.md）を書く。assemble:true なら続けてカット割りまで（AI）。knowledge に構成ナレッジの id を渡すと、過去の完成動画の並び順・定型文を前提にし、組み立て後に声とテーマを固定値へ揃える
- ai-script {write?}: 保存済みの台本からカット割り（cuts.json）とナレーション原稿を組み立てる（AI）。write:false は案を見るだけ
- ai-order {force?}: 並び順を AI が決める / ai-telop {force?}: 空のテロップを AI が埋める
- ai-edit {instruction}: 自然言語の指示で cuts.json を直す（例:「3 カット目のテロップを短く」）（AI）
- ai-narration: ナレーション原稿を書く（AI） / ai-caption {instruction?}: 投稿キャプションを書く（AI）
- ai-reference {igUrl}: 参考リールを取り込んで型を分析 / ai-mimic: その型を写した台本とカット割りを作る（AI）
- ai-hooks {count?}: 冒頭フックの候補を作る（AI）

【構成ナレッジ】（案件に属さない。slug は不要）
- knowledge-build {persona, id?, label?, account?, postCount?, posts?, pinned?, addNotes?, removeNotes?}: 書き出し済みの案件を数えて、並び順の型・定型の文言・固定する設定を JSON にまとめ直す（AI は使わない）。
  persona は人格の id（その人格の案件だけ集計。id を省くと persona が id になる）。account は投稿実績を取る Instagram アカウント（省略時は人格の repostAccount）。
  posts に Instagram の投稿一覧（キャプションと再生数・いいね数を持つ配列。他の MCP の get_user_posts / get_top_posts の結果そのままでよい）を渡すと、店名で動画に突き合わせて伸びた順に並べる。
  pinned は手で固定する値 {targetSec, cutCount, cutSec, theme, telopOrientation（vertical / horizontal）, masterLufs（仕上がりの音量。既定 -14、-18〜-9）, voiceId, voiceTitle, speed, ttsModel, videoStyleId, format}。addNotes / removeNotes は次の台本で必ず守らせるメモ。どれも作り直しても残る
  finish は仕上げの決まり {inserts:[{label, atSec, cuts:[{original（素材の元ファイル名の一部）, inSec, outSec, telop}]}], voices:[{telop, libraryId（音声ライブラリの id）, offsetSec?}], sfx:[{role, trimSec?, gainDb?, file?} | {telop, file, trimSec?, gainDb?}]}。毎回入れる挨拶のカット・録音済みの声・効果音を書いておくと、台本の組み立てのあとに自動で入る（渡すと丸ごと置き換え）
- knowledge-apply {knowledge?, sfx?}（slug 必須）: ナレッジの固定値と仕上げの決まりを、いまある案件に当て直す（決まったカットを入れる・録音をテロップの頭に置く・効果音を置き直す）。knowledge を省くと台本を作ったときのナレッジ。カットを手で直したあとに使う

【音】
- tts {ids?, force?}: ナレーション音声を作る（Fish Audio。クレジットを消費）
- telop-tts {fingerprint}: テロップの文言をそのまま読み上げ音声にする（Fish Audio）
- sfx-auto {max?, minGapSec?, knowledge?}: 効果音を自動で置く（ナレッジで作った案件は、その効果音の決まりも当たる） / mix: 声・BGM・効果音を動画に合成する

【書き出し】
- still {cut?, frame?}: 1 コマだけ書き出す（テロップ込みの見た目確認。get_image の kind:"out" で見る）
- draft: 確認用の軽いレンダー / render: 本番レンダー（out/final.mp4。数分かかる）
- thumbnail: 投稿のカバー画像 / qc-tile: 完成動画のコマ一覧
- build {steps:[caption|narration|tts|render|mix|deliver]}: 仕上げをまとめて実行。何が要るかは get_project の build を見る
- deliver {label?}: 完成品を納品フォルダ（outputs/）に出す
- trial {ids?} / winner {id?}: フック違いの試作をまとめて作る／当たりの二次活用版を作る

【保守】
- npm-install / sync-engine: 案件フォルダの依存・エンジンを入れ直す / aliases: 素材の別名を反映 / sync: クラウドと PC を突き合わせる

共通: model（AI のモデル名）、gl（レンダーの描画方式）、allowErrors（検証の E を無視）を受けるものがある。`;

// ───────────────────────── 画像 ─────────────────────────

const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

const toBase64 = (bytes: Uint8Array): string => {
  // Node でもブラウザでも動く形（Buffer に寄りかからない）
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
};

// ───────────────────────── ライブラリ ─────────────────────────

const LIBRARY_PATHS: Record<string, string> = {
  personas: '/api/personas',
  voices: '/api/tts/voices',
  sfx: '/api/sfx',
  'video-styles': '/api/video-styles',
  'reference-library': '/api/reference-library',
  'narration-library': '/api/narration-library',
  'emotion-tags': '/api/emotion-tags',
  knowledge: '/api/knowledge',
};

// ───────────────────────── ツール ─────────────────────────

export const REEL_TOOLS: readonly McpTool<ToolCtx>[] = [
  {
    name: 'studio_status',
    title: 'Reel Studio の状態',
    description:
      'Reel Studio の状態を返す。使えるジョブの種類、AI（Claude など）と音声生成（Fish Audio）が使えるか、素材フォルダの置き場（uploadsRoot / uploadsFolders）、クラウド版なら PC ワーカーが繋がっているか（worker.online）。作業の最初に 1 回呼ぶ。worker.online が false のあいだはジョブが実行されない（キューに残る）。',
    inputSchema: {type: 'object', properties: {}},
    readOnly: true,
    run: async (_args, {api}) => {
      const {fonts, scriptSkills: _skills, ...rest} = (await api.get('/api/config')).json as Record<string, unknown>;
      return {...rest, fonts: Array.isArray(fonts) ? fonts.length : 0};
    },
  },
  {
    name: 'list_projects',
    title: '案件の一覧',
    description: '案件（動画 1 本ぶんの作業フォルダ）の一覧。has は契約ファイルの有無、out は書き出し済みの動画の有無。投稿し終えて隠した案件は includeArchived:true で出る。',
    inputSchema: {type: 'object', properties: {includeArchived: {type: 'boolean', description: '隠した案件も出す（既定 false）'}}},
    readOnly: true,
    run: async (args, {api}) => {
      const list = (await api.get('/api/projects')).json as Record<string, unknown>[];
      return list
        .filter((p) => args.includeArchived === true || !p.archivedAt)
        .map(({slug, has, out, persona, format, updatedAt, archivedAt}) => ({slug, has, out, persona, format, updatedAt, ...(archivedAt ? {archivedAt} : {})}));
    },
  },
  {
    name: 'get_project',
    title: '案件の状態',
    description: '案件 1 つの状態と、仕上げの段取り（build: 原稿 → 音声 → レンダー → 合成 → 納品のうち、どれが済んでいてどれが要るか）を返す。次に何をすべきかを決めるのに使う。',
    inputSchema: {type: 'object', properties: {slug: slugProp}, required: ['slug']},
    readOnly: true,
    run: async (args, {api}) => {
      const slug = str(args.slug);
      const project = (await api.get(`/api/projects/${enc(slug)}`)).json;
      let build: unknown;
      try {
        build = (await api.get(`/api/projects/${enc(slug)}/build`)).json;
      } catch (e) {
        build = {error: (e as Error).message};
      }
      return {project, build};
    },
  },
  {
    name: 'create_project',
    title: '案件を作る',
    description:
      '新しい案件を作る。persona は人格（list_library の personas の id。省略すると既定の人格）。from に既存の案件名を渡すと、同じ素材を共有した別バージョンとして複製する。作ったあとは run_job の catalog で素材を読み込む。',
    inputSchema: {
      type: 'object',
      properties: {
        slug: {type: 'string', description: '案件名（英数字とハイフン。例: 20261129-ramen-ichi）'},
        persona: {type: 'string', description: '人格の id'},
        shopName: {type: 'string', description: '店名'},
        from: {type: 'string', description: '複製元の案件名（省略＝新規）'},
        carryTimeline: {type: 'boolean', description: '複製のとき、カット割りも引き継ぐ'},
      },
      required: ['slug'],
    },
    run: async (args, {api}) => (await api.send('POST', '/api/projects', {slug: args.slug, persona: args.persona, shopName: args.shopName, from: args.from, carryTimeline: args.carryTimeline})).json,
  },
  {
    name: 'get_document',
    title: '契約ファイルを読む',
    description: `案件のファイルを読む。name は次のいずれか:
- catalog: 素材の一覧（1 本ごとの長さ・タグ・使える区間）。既定では大きい項目を省く。保存し直すなら full:true で読む
- brief: 店舗情報・訴求・人格など、動画の前提
- cuts: カット割り（各カットの素材・開始位置・長さ・テロップ・ズーム・効果音）。動画編集の本体
  倍速は playbackRate（0.5 超〜2。通常 1 / 1.25 / 1.5）。2 倍を超える 3〜8 倍は「早送り」で、元の音は無音になる（階段を降りる 8 秒を 4 倍で 2 秒、など）。会話・発話のあるカットでは使えず、尺は inSec〜outSec を倍率で割った長さで検証される
- narration: ナレーション原稿と音声の状態、BGM
- caption: 投稿キャプション（テキスト） / script: 自然言語の台本（テキスト）
- hooks: 冒頭フックの候補 / reference: 参考動画の分析
- script-plan: 台本からの割り当て案（ai-script を write:false で走らせた結果） / order: いまの並びと点検結果
返り値の etag は save_document にそのまま渡す（他で書き換わっていたら保存を止めるため）。無いファイルは data が null。`,
    inputSchema: {
      type: 'object',
      properties: {slug: slugProp, name: {type: 'string', enum: [...READ_DOCS]}, full: {type: 'boolean', description: 'catalog を省略せずに返す（既定 false）'}},
      required: ['slug', 'name'],
    },
    readOnly: true,
    run: async (args, {api}) => {
      const name = str(args.name);
      if (!(READ_DOCS as readonly string[]).includes(name)) throw new Error(`name は ${READ_DOCS.join(' | ')}`);
      const body = (await api.get(docPath(str(args.slug), name))).json as Record<string, unknown> | null;
      if (name === 'catalog' && args.full !== true && body) return {...body, data: compactCatalog(body.data), compact: true};
      return body;
    },
  },
  {
    name: 'save_document',
    title: '契約ファイルを保存',
    description: `案件のファイルを書き換える（動画編集の直接操作）。必ず get_document で読んだものを直して、全体を渡す（部分更新ではない）。
- catalog / brief / cuts / narration / hooks: data に JSON 全体を渡す。スキーマに合わなければ保存されず、どこが違うかが返る
- caption / script: text に本文を渡す
etag には get_document の etag を渡す。409 が返ったら他で書き換わっているので、読み直してからやり直す。
cuts を保存すると検証結果（validation）が返る。E（エラー）が残っているとレンダーできない。`,
    inputSchema: {
      type: 'object',
      properties: {
        slug: slugProp,
        name: {type: 'string', enum: [...WRITE_DOCS]},
        data: {type: 'object', description: 'JSON のファイルの中身全体（catalog / brief / cuts / narration / hooks）'},
        text: {type: 'string', description: 'テキストのファイルの本文（caption / script）'},
        etag: {type: 'string', description: 'get_document で受け取った etag'},
      },
      required: ['slug', 'name'],
    },
    run: async (args, {api}) => {
      const name = str(args.name);
      if (!(WRITE_DOCS as readonly string[]).includes(name)) throw new Error(`name は ${WRITE_DOCS.join(' | ')}`);
      const headers = str(args.etag) ? {'If-Match': str(args.etag)} : undefined;
      if (name === 'caption' || name === 'script') {
        if (typeof args.text !== 'string') throw new Error(`${name} は text（本文）を渡してください`);
        return (await api.send('PUT', docPath(str(args.slug), name), {text: args.text}, headers)).json;
      }
      // JSON を文字列で渡してくるクライアントがあるので受ける
      const data = typeof args.data === 'string' ? (JSON.parse(args.data) as unknown) : args.data;
      if (!data || typeof data !== 'object') throw new Error(`${name} は data（JSON 全体）を渡してください`);
      return (await api.send('PUT', docPath(str(args.slug), name), data, headers)).json;
    },
  },
  {
    name: 'validate_project',
    title: '案件を検証',
    description: 'いまの cuts.json を検証する（素材があるか・尺・テロップの長さ・未記入の文言など）。E はレンダーを止める問題、W は注意。直したあとの確認に使う。',
    inputSchema: {type: 'object', properties: {slug: slugProp}, required: ['slug']},
    readOnly: true,
    run: async (args, {api}) => (await api.send('POST', `/api/projects/${enc(str(args.slug))}/validate`, {})).json,
  },
  {
    name: 'plan_cuts',
    title: '構成を組む（規則ベース）',
    description:
      'catalog と brief から、人格の型どおりのカット割りを AI を使わずに組む。write:false（既定）は案を見るだけ、write:true で cuts.json に書く。AI に任せたいときは run_job の ai-script-draft / ai-order を使う。',
    inputSchema: {type: 'object', properties: {slug: slugProp, write: {type: 'boolean', description: 'cuts.json に書く（既定 false）'}, allowReuse: {type: 'boolean', description: '同じ素材の使い回しを許す（既定 true）'}}, required: ['slug']},
    run: async (args, {api}) => {
      const r = (await api.send('POST', `/api/projects/${enc(str(args.slug))}/plan`, {write: args.write === true, allowReuse: args.allowReuse !== false})).json as Record<string, unknown>;
      const cuts = (r.cuts as {cuts?: unknown[]} | undefined)?.cuts;
      return {written: r.written, cutCount: Array.isArray(cuts) ? cuts.length : 0, warnings: r.warnings, aliasesApplied: r.aliasesApplied, markdown: r.markdown};
    },
  },
  {
    name: 'apply_script_plan',
    title: '台本の割り当て案を反映',
    description: 'get_document の script-plan で確認した割り当て案を、cuts.json と narration.json に書き込む（AI は走らせない）。その案件でジョブが動いているあいだは使えない。',
    inputSchema: {type: 'object', properties: {slug: slugProp}, required: ['slug']},
    run: async (args, {api}) => (await api.send('POST', `/api/projects/${enc(str(args.slug))}/script/plan/apply`, {})).json,
  },
  {
    name: 'run_job',
    title: 'ジョブを実行',
    description: `時間のかかる処理（素材の読み込み・AI・音声生成・レンダーなど）をジョブとして実行する。画面のボタンと同じもの。
waitSec 秒（既定 20、最大 ${WAIT_MAX_SEC}）まで終わるのを待ち、終わらなければ途中の状態を返すので、get_job で続きを待つ。
同じ案件のジョブは 1 本ずつ、重いジョブ（レンダーなど）は全体で 1 本ずつ順に走る。
AI のジョブは利用者の AI 契約を、tts / telop-tts は Fish Audio のクレジットを使う。まとめて何本も走らせる前に利用者に確かめること。

${JOB_GUIDE}`,
    inputSchema: {
      type: 'object',
      properties: {
        type: {type: 'string', enum: [...JOB_TYPES], description: 'ジョブの種類'},
        slug: slugProp,
        params: {type: 'object', description: 'ジョブごとの引数（上の一覧）'},
        waitSec: {type: 'number', description: `終わるのを待つ秒数（既定 20、最大 ${WAIT_MAX_SEC}、0 で待たない）`},
      },
      required: ['type'],
    },
    run: async (args, {api}) => {
      const params = typeof args.params === 'string' ? (JSON.parse(args.params) as unknown) : args.params;
      const job = (await api.send('POST', '/api/jobs', {type: args.type, slug: str(args.slug) ? normalizeSlug(str(args.slug)) : undefined, params: params ?? {}})).json as JobView;
      const waitSec = num(args.waitSec, 20);
      if (waitSec <= 0 || !job.id) return trimJob(job, 5);
      return waitJob(api, job.id, waitSec, 30);
    },
  },
  {
    name: 'get_job',
    title: 'ジョブの状態',
    description: `ジョブの状態・進み具合・結果・ログの末尾を返す。waitSec を渡すと、終わるまで（最大 ${WAIT_MAX_SEC} 秒）待ってから返す。status は queued / running / done / failed / cancelled。`,
    inputSchema: {
      type: 'object',
      properties: {id: {type: 'string', description: 'run_job が返した id'}, waitSec: {type: 'number', description: `待つ秒数（既定 0、最大 ${WAIT_MAX_SEC}）`}, logLines: {type: 'number', description: 'ログを末尾から何行返すか（既定 30）'}},
      required: ['id'],
    },
    readOnly: true,
    run: async (args, {api}) => waitJob(api, str(args.id), num(args.waitSec, 0), Math.min(400, Math.max(0, num(args.logLines, 30)))),
  },
  {
    name: 'list_jobs',
    title: 'ジョブの一覧',
    description: '最近のジョブを新しい順に返す。slug で案件を絞れる。activeOnly:true で、待ちと実行中だけにする。',
    inputSchema: {type: 'object', properties: {slug: slugProp, activeOnly: {type: 'boolean'}, limit: {type: 'number', description: '件数（既定 20）'}}},
    readOnly: true,
    run: async (args, {api}) => {
      const want = str(args.slug).replace(/-reel$/, '');
      const list = (await api.get('/api/jobs')).json as JobView[];
      return list
        .filter((j) => !want || String(j.slug ?? '').replace(/-reel$/, '') === want)
        .filter((j) => args.activeOnly !== true || j.status === 'queued' || j.status === 'running')
        .slice(0, Math.min(50, Math.max(1, num(args.limit, 20))))
        .map(({id, type, slug, status, createdAt, startedAt, endedAt, progress, error}) => ({id, type, slug, status, createdAt, startedAt, endedAt, progress, error}));
    },
  },
  {
    name: 'cancel_job',
    title: 'ジョブを中断',
    description: '待ち・実行中のジョブを中断する。',
    inputSchema: {type: 'object', properties: {id: {type: 'string'}}, required: ['id']},
    run: async (args, {api}) => (await api.send('POST', `/api/jobs/${enc(str(args.id))}/cancel`, {})).json,
  },
  {
    name: 'list_library',
    title: '共通の素材・設定の一覧',
    description: `案件をまたいで使うものの一覧。kind は:
- personas: 人格（語り口・構成の型・テロップの決まり）
- voices: Fish Audio の声 / emotion-tags: 原稿に入れられる感情タグ
- sfx: 効果音と BGM のライブラリ / fonts: テロップに使える自前フォント
- video-styles: 動画の型 / reference-library: 分析済みの参考動画 / narration-library: 保存してあるナレーション
- knowledge: 構成ナレッジの一覧（過去の完成動画から集計した並び順・定型文・固定設定）。中身は get_knowledge で読む`,
    inputSchema: {type: 'object', properties: {kind: {type: 'string', enum: [...Object.keys(LIBRARY_PATHS), 'fonts']}}, required: ['kind']},
    readOnly: true,
    run: async (args, {api}) => {
      const kind = str(args.kind);
      if (kind === 'fonts') return ((await api.get('/api/config')).json as {fonts?: unknown}).fonts ?? [];
      const path = LIBRARY_PATHS[kind];
      if (!path) throw new Error(`kind は ${[...Object.keys(LIBRARY_PATHS), 'fonts'].join(' | ')}`);
      return (await api.get(path)).json;
    },
  },
  {
    name: 'get_knowledge',
    title: '構成ナレッジを読む',
    description: `構成ナレッジ（過去に仕上げた動画から集計した、並び順の型・定型のテロップとナレーション・固定する設定・投稿実績）を読む。台本を書く前に必ず読む。
返り値:
- fixed: 次の動画で固定する設定（尺・カット数・1 カットの秒・テーマ・声・速さ・音声モデル）
- sequence: 並び順の型（役割ごとに、全体の何 % の位置・秒・カット数・画の種類・文言の例）
- flows: よくある流れ / phrases: フック・締め・2 店以上で使った定型文 / performance: 伸びた動画（実績を取り込んでいれば）
- videos: 手本にする動画（伸びた順。既定 5 本。videos で本数を変える）。各動画の区間ごとのテロップとナレーション全文
- guide: 上をまとめた、台本を書くときの指示文
台本の作り方は 2 通り: ① run_job の ai-script-draft に {request, knowledge:"<id>", assemble:true} を渡して Reel Studio の AI に書かせる。
② 自分で書く: この内容と get_document の catalog / brief を読んで台本を書き、save_document の script で保存 → run_job の ai-script で組み立てる（声とテーマは narration / cuts に fixed の値を入れる）。`,
    inputSchema: {
      type: 'object',
      properties: {
        id: {type: 'string', description: 'ナレッジの id（list_library の knowledge で確かめる。人格ごとに作るので、たいてい人格の id と同じ）'},
        videos: {type: 'number', description: '手本の動画を何本返すか（既定 5、0〜50）'},
      },
      required: ['id'],
    },
    readOnly: true,
    run: async (args, {api}) => {
      const k = (await api.get(`/api/knowledge/${enc(str(args.id).trim().toLowerCase())}`)).json as Knowledge;
      const n = Math.min(50, Math.max(0, Math.round(num(args.videos, 5))));
      const {posts, videos, ...rest} = k;
      return {...rest, videoCount: videos.length, postCount: posts.length, videos: videos.slice(0, n), guide: knowledgePrompt(k)};
    },
  },
  {
    name: 'get_image',
    title: '画像を見る',
    description: `案件の画像を返す（目で確かめるため）。kind は:
- frame: 素材の 1 コマ。src（cuts や catalog の src）と t（秒）を渡す。カットの中身を確かめるのに使う
- out: 書き出したもの。path に out/ からの相対パス（例: still のジョブ結果のファイル名、thumbnail.jpg）
- qc: 完成動画のコマ一覧（qc-tile の結果） / studio: サムネ・コンタクトシート（catalog の thumbs のパス）
動画そのものは返せない（大きすぎる）。クラウド版では PC にしか無い画像は取れないことがある。`,
    inputSchema: {
      type: 'object',
      properties: {
        slug: slugProp,
        kind: {type: 'string', enum: ['frame', 'out', 'qc', 'studio']},
        src: {type: 'string', description: 'frame のとき: 素材の src'},
        t: {type: 'number', description: 'frame のとき: 何秒目か（既定 0）'},
        width: {type: 'number', description: 'frame のとき: 幅 80〜480（既定 360）'},
        path: {type: 'string', description: 'out / qc / studio のとき: 相対パス'},
      },
      required: ['slug', 'kind'],
    },
    readOnly: true,
    run: async (args, {api}): Promise<McpToolResult> => {
      const slug = str(args.slug);
      const kind = str(args.kind);
      let url: string;
      if (kind === 'frame') {
        if (!str(args.src)) throw new Error('frame は src が必要です');
        url = `/api/projects/${enc(slug)}/frame?src=${enc(str(args.src))}&t=${num(args.t, 0)}&w=${Math.round(num(args.width, 360))}`;
      } else if (kind === 'out' || kind === 'qc' || kind === 'studio') {
        const rel = str(args.path).replace(/\\/g, '/').replace(new RegExp(`^/?(${kind}|\\.studio)/`), '').replace(/^\/+/, '');
        if (!rel || rel.split('/').includes('..')) throw new Error('path（相対パス）が必要です');
        url = `/p/${enc(normalizeSlug(slug))}/full/${kind}/${rel.split('/').map(enc).join('/')}`;
      } else throw new Error('kind は frame | out | qc | studio');
      const r = await api.binary(url, IMAGE_MAX_BYTES);
      if (!r.contentType.startsWith('image/')) throw new Error(`画像ではありません（${r.contentType}）。動画・音声は MCP では返せません`);
      return {content: [{type: 'image', data: toBase64(r.bytes), mimeType: r.contentType}]};
    },
  },
];

const INSTRUCTIONS = `Reel Studio は、飲食店の素材動画から縦型ショート動画（リール）を仕上げる編集ツールです。このサーバーは、その機能を外から操作する口です。

基本の流れ:
1. studio_status で状態を確かめる（AI・音声・PC ワーカーが使えるか）
2. list_projects / create_project で案件を決める
3. run_job の catalog（素材フォルダの読み込み）→ ai-tag（素材のタグ付け）
4. get_document / save_document で brief（店の情報と訴求）を整える
5. 構成を作る: run_job の ai-script-draft（依頼文から台本とカット割り）、または plan_cuts
6. 直す: run_job の ai-edit（自然言語の指示）か、get_document → save_document で cuts を直接直す
7. validate_project で E が無いことを確かめ、run_job の still と get_image で見た目を確かめる
8. get_project の build を見て、run_job の build（原稿 → 音声 → レンダー → 合成 → 納品）で仕上げる

構成ナレッジ（過去の完成動画の勝ちパターン）:
- 台本を書く前に list_library の knowledge → get_knowledge を読み、並び順の型・定型文・固定する設定に合わせる。ai-script-draft には knowledge に id を渡す
- 動画を仕上げて投稿したら run_job の knowledge-build（persona を指定）で作り直すと、その動画がナレッジに加わる。Instagram の投稿一覧を posts に渡すと伸びた順で並ぶ

決まりごと:
- 編集の本体は cuts（カット割り）と narration（原稿と音）。保存は必ず「読む → 直す → etag を付けて全体を保存」
- ジョブは時間がかかる。run_job / get_job の waitSec で待ち、終わっていなければ get_job を繰り返す
- AI のジョブと音声生成は利用者の契約・クレジットを使う。何本もまとめて走らせる前、レンダーや納品の前には利用者に確かめる
- 設定（API キーなど）の変更や、アプリの更新・再起動はこの口からはできない`;

export const reelMcpServer = (version: string): McpServerDef<ToolCtx> => ({name: 'reel-studio', version, instructions: INSTRUCTIONS, tools: REEL_TOOLS});
