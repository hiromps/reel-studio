// ユーザー設定（~/.reel-studio/settings.json）のスキーマ。
// フォルダ・音声生成の鍵・裏で走らせる claude の設定を持つ。リポジトリの外に置くので誤コミットが起きない。
// 優先順位は 環境変数 > settings.json > 既定（core/settings.ts が解決する）。
import {z} from 'zod';
import type {FontEntry} from './fonts';
import {ScriptSkillSchema, ScriptSkillLibrarySchema} from '../script-skill';

export const VoiceEntrySchema = z.object({
  /** Fish Audio の reference_id（32 桁の 16 進数） */
  id: z.string().regex(/^[0-9a-f]{32}$/, 'Fish Audio の reference_id（32 桁の 16 進数）'),
  title: z.string().min(1),
  note: z.string().optional(),
});
export type VoiceEntry = z.infer<typeof VoiceEntrySchema>;

const PathsSchema = z.object({
  workDir: z.string().min(1).optional(),
  uploadsRoot: z.string().min(1).optional(),
  outputsDir: z.string().min(1).optional(),
  sfxDir: z.string().min(1).optional(),
  /** 毎回の案件に入れる固定素材（ロゴ・店外観など）。カタログ実行のたびに案件の素材と一緒に読み込む */
  fixedMaterialsDir: z.string().min(1).optional(),
});

export const TTS_MODES = ['api', 'web'] as const;
export type TtsMode = (typeof TTS_MODES)[number];

const TtsSchema = z.object({
  provider: z.literal('fish-audio').default('fish-audio'),
  /** 平文で保存する（ユーザープロファイル配下。画面やログには出さない） */
  apiKey: z.string().optional(),
  modelId: z.string().min(1).default('s2.1-pro-free'),
  /**
   * 音声の作り方。api＝API を直接呼ぶ（従量課金・既定）／web＝fish.audio の Web 画面を裏で操作する（月額プランのクレジット）。
   * web は Fish Audio の利用規約が禁じる自動操作にあたる。使う人が承知のうえで切り替える
   */
  mode: z.enum(TTS_MODES).default('api'),
  /** web のとき、ブラウザの窓を出さずに動かす。確認画面で止まるときは false にして人が通す */
  webHeadless: z.boolean().default(true),
  /** 人格の既定ボイス以外に選べるようにしたいボイス（他人の公開モデルは self 一覧に出ないため） */
  voices: z.array(VoiceEntrySchema).default([]),
});

/**
 * 裏で走らせる claude の接続先。claude＝ログイン中の Claude（サブスク／Anthropic）、
 * deepseek＝DeepSeek の Anthropic 互換 API（API キー課金）。Claude Code の契約が切れたとき用
 */
export const AGENT_PROVIDERS = ['claude', 'deepseek', 'codex'] as const;
export type AgentProvider = (typeof AGENT_PROVIDERS)[number];
/** 既存設定との互換のための初期値。選択肢は DeepSeek の API から取得する */
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-v4-pro';
export const AGENT_PROVIDER_LABEL: Record<AgentProvider, string> = {claude: 'Claude', deepseek: 'DeepSeek', codex: 'Codex'};

/**
 * いま AI がどこに繋がっているか（GET /api/config の agent）。画面上部に常に出す。
 * ready＝claude が見つかっていて、DeepSeek なら鍵もある（押せば動く状態）
 */
export type AgentStatus = {provider: AgentProvider; model: string; ready: boolean; problem: string | null; issue: 'no-claude' | 'no-codex' | 'no-codex-login' | 'no-key' | null};

export const agentStatusOf = (provider: AgentProvider, model: string, o: {claude: boolean; codex?: boolean; codexLoggedIn?: boolean; deepseekKey: boolean}): AgentStatus => {
  const issue = provider === 'codex' ? (!o.codex ? 'no-codex' : o.codexLoggedIn === false ? 'no-codex-login' : null) : !o.claude ? 'no-claude' : provider === 'deepseek' && !o.deepseekKey ? 'no-key' : null;
  const problem = issue === 'no-claude' ? 'claude 実行ファイルが見つかりません' : issue === 'no-codex' ? 'codex 実行ファイルが見つかりません' : issue === 'no-codex-login' ? 'Codex CLI にログインしていません' : issue === 'no-key' ? 'DeepSeek の API キーが未設定です' : null;
  return {provider, model, ready: !issue, problem, issue};
};

const AgentSchema = z.object({
  /** 接続先。既定は Claude（ログイン中のアカウント） */
  provider: z.enum(AGENT_PROVIDERS).default('claude'),
  /** DeepSeek の API キー（sk-…）。平文で保存する（画面やログには出さない） */
  deepseekApiKey: z.string().min(8).optional(),
  /** Claude の公式モデル一覧取得用。推論には使わず、Claude Code のログインを維持する */
  claudeCatalogApiKey: z.string().min(8).optional(),
  /** DeepSeek のとき既定で使うモデル */
  deepseekModel: z.string().min(1).default(DEFAULT_DEEPSEEK_MODEL),
  /** Codex CLI のモデル。空なら CLI の既定モデルを使う */
  codexModel: z.string().default(''),
  /** codex 実行ファイルの場所。省略＝PATH から探す */
  codexBin: z.string().min(1).optional(),
  /** claude 実行ファイルの場所。省略＝PATH から探す */
  claudeBin: z.string().min(1).optional(),
  /** --model に渡す値。エイリアス（opus / sonnet / haiku）でも完全な id でもよい */
  model: z.string().min(1).default('opus'),
  /** タグ付け 1 回で見せるクリップ数 */
  tagBatchSize: z.number().int().min(1).max(50).default(8),
  /** タグ付けを何本並列で走らせるか */
  tagConcurrency: z.number().int().min(1).max(8).default(3),
  /** 1 回あたりの上限時間（分） */
  timeoutMin: z.number().min(1).max(180).default(20),
});

const TelopSettingsSchema = z.object({
  /**
   * 新しく作る動画のテロップに使うフォント（<設定の置き場>/fonts/ の中のファイル名）。
   * 省略＝同梱の明朝（Noto Serif JP Bold）。案件ごとの指定は cuts.json の font が優先される
   */
  font: z.string().min(1).optional(),
});

const MosaicSettingsSchema = z.object({
  /** deface を入れた python の場所。省略＝<設定の置き場>/deface-venv → PATH の python の順に探す */
  python: z.string().min(1).optional(),
});

/**
 * クラウド（Vercel の PWA）に繋ぐための設定。ワーカー（Reel Studio の起動時に一緒に動く／
 * `npm run worker`）がこれを見て、この PC を「重い処理を実行する係」としてクラウドに繋ぐ。
 * 空なら従来どおりローカル専用で動く（クラウド機能は完全に無効）。
 */
const CloudSchema = z.object({
  /** 例 https://reel-studio.vercel.app（末尾のスラッシュは付けない） */
  url: z.string().url().optional(),
  /** Vercel の環境変数 WORKER_TOKEN と同じ値 */
  token: z.string().min(16).optional(),
  /** false にすると url/token を残したまま繋ぐのをやめる */
  enabled: z.boolean().default(true),
});

/**
 * スマホから PC 版をそのまま開くための口（docs/remote.md）。`tailscale serve` の転送先として
 * 決まったポートを 127.0.0.1 にだけ開き、Tailscale が付ける本人確認（ログイン名）が logins にあるときだけ通す。
 * 既定は無効。変えたら Reel Studio を起動し直す。
 */
export const DEFAULT_REMOTE_PORT = 4311;
const RemoteSchema = z.object({
  enabled: z.boolean().default(false),
  /** `tailscale serve` の転送先にするポート（本体のポートとは別） */
  port: z.number().int().min(1024).max(65535).default(DEFAULT_REMOTE_PORT),
  /** 入ってよい Tailscale のログイン名（例 you@github）。空なら口は開かない */
  logins: z.array(z.string().min(3)).default([]),
  /** スマホから開く URL（例 https://my-pc.tailxxxx.ts.net:8443/）。クラウド版の「映像つきで開く」がここへ移動する */
  url: z.string().url().optional(),
});

/** Smartgram の MCP サーバー（Instagram の情報取得）の既定 URL */
export const DEFAULT_INSTAGRAM_MCP_URL = 'https://app.smartgram.jp/api/mcp';

/**
 * Instagram の情報取得（Smartgram の MCP サーバー）。店舗情報の裏取りで、店の公式 Instagram を
 * ログイン壁に阻まれずに読むために、裏で走らせる claude に MCP サーバーとして渡す。
 * 鍵が無ければ従来どおり WebSearch / WebFetch だけで裏取りする。
 */
const InstagramSchema = z.object({
  /** MCP サーバーの URL（Streamable HTTP）。省略＝Smartgram の本番（DEFAULT_INSTAGRAM_MCP_URL） */
  mcpUrl: z.string().url().optional(),
  /** Smartgram が発行する MCP 用の API キー（growgram_mcp_… で始まる）。平文で保存する（画面やログには出さない） */
  mcpKey: z.string().min(8).optional(),
  /** API を実行する登録済みアカウントの username。省略＝claude が一覧から有効なものを選ぶ */
  account: z.string().min(1).optional(),
});

/**
 * 更新の知らせ方。popup＝新しい版があれば画面にポップアップを出す（既定）／manual＝出さない（Settings の「版と更新」から手動で）。
 * どちらでも「更新する」を押せば、取得・依存の導入・ビルド・再起動まで自動で進む
 */
export const UPDATE_NOTIFY = ['popup', 'manual'] as const;
export type UpdateNotify = (typeof UPDATE_NOTIFY)[number];
const UpdateSettingsSchema = z.object({
  notify: z.enum(UPDATE_NOTIFY).default('popup'),
});

export const SettingsSchema = z.object({
  version: z.literal(1),
  /** 案件・素材・納品・効果音の親フォルダ。省略＝<アプリ>/data */
  dataRoot: z.string().min(1).optional(),
  /** 個別の上書き。絶対パス、または dataRoot からの相対 */
  paths: PathsSchema.default({}),
  tts: TtsSchema.default({}),
  agent: AgentSchema.default({}),
  /** テロップ（自前フォント） */
  telop: TelopSettingsSchema.default({}),
  /** 顔モザイク（deface） */
  mosaic: MosaicSettingsSchema.default({}),
  /** クラウド（PWA）に繋ぐなら。既定は未設定＝ローカル専用 */
  cloud: CloudSchema.default({}),
  /** スマホから Tailscale 経由で PC 版を開く口。既定は無効 */
  remote: RemoteSchema.default({}),
  /** Instagram の情報取得（Smartgram MCP）。既定は未設定＝Web 検索だけで裏取り */
  instagram: InstagramSchema.default({}),
  /** 更新の知らせ方 */
  update: UpdateSettingsSchema.default({}),
  /** Settings から読み込んだ台本スキル。本文を保持するので元ファイルの移動後も使える */
  scriptSkill: ScriptSkillSchema.optional(),
  scriptSkills: ScriptSkillLibrarySchema.optional(),
});
export type Settings = z.infer<typeof SettingsSchema>;

/** PUT /api/settings の本文。書いたキーだけ変える。文字列は null か '' で「消す（既定に戻す）」 */
const nullable = () => z.string().nullable().optional();
export const SettingsPatchSchema = z
  .object({
    dataRoot: nullable(),
    paths: z.object({workDir: nullable(), uploadsRoot: nullable(), outputsDir: nullable(), sfxDir: nullable(), fixedMaterialsDir: nullable()}).strict().optional(),
    tts: z
      .object({
        apiKey: nullable(),
        modelId: nullable(),
        mode: z.enum(TTS_MODES).optional(),
        webHeadless: z.boolean().optional(),
        voices: z.array(VoiceEntrySchema).optional(),
      })
      .strict()
      .optional(),
    agent: z
      .object({
        claudeBin: nullable(),
        provider: z.enum(AGENT_PROVIDERS).optional(),
        deepseekApiKey: nullable(),
        claudeCatalogApiKey: nullable(),
        deepseekModel: nullable(),
        codexModel: nullable(),
        codexBin: nullable(),
        model: nullable(),
        tagBatchSize: z.number().int().min(1).max(50).optional(),
        tagConcurrency: z.number().int().min(1).max(8).optional(),
        timeoutMin: z.number().min(1).max(180).optional(),
      })
      .strict()
      .optional(),
    telop: z.object({font: nullable()}).strict().optional(),
    mosaic: z.object({python: nullable()}).strict().optional(),
    cloud: z.object({url: nullable(), token: nullable(), enabled: z.boolean().optional()}).strict().optional(),
    remote: z.object({enabled: z.boolean().optional(), port: z.number().int().min(1024).max(65535).optional(), logins: z.array(z.string().min(3)).optional(), url: nullable()}).strict().optional(),
    instagram: z.object({mcpUrl: nullable(), mcpKey: nullable(), account: nullable()}).strict().optional(),
    update: z.object({notify: z.enum(UPDATE_NOTIFY).optional()}).strict().optional(),
    scriptSkill: ScriptSkillSchema.nullable().optional(),
    scriptSkills: ScriptSkillLibrarySchema.optional(),
  })
  .strict();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

/** Smartgram に登録済みの Instagram アカウント（接続テストが返す。MCP ツールの username に渡す候補） */
export type InstagramAccount = {username: string; active: boolean; fullName?: string; followers?: number};

export type PathKey = 'dataRoot' | 'workDir' | 'uploadsRoot' | 'outputsDir' | 'sfxDir' | 'fixedMaterialsDir';
export const PATH_KEYS: PathKey[] = ['dataRoot', 'workDir', 'uploadsRoot', 'outputsDir', 'sfxDir', 'fixedMaterialsDir'];
export type ValueSource = 'env' | 'settings' | 'default';

/** 鍵の見せ方。値そのものは決して返さない */
export type SecretView = {present: boolean; masked: string; source: 'env' | 'settings' | null};

/** GET /api/settings が返す形（鍵は SecretView に置き換わる） */
export type SettingsView = {
  dir: string;
  file: string;
  exists: boolean;
  /** 設定ファイルが壊れている等の問題（無ければ null）。壊れていても既定値で動く */
  problem: string | null;
  settings: Omit<Settings, 'tts' | 'cloud' | 'instagram' | 'agent'> & {
    agent: Omit<Settings['agent'], 'deepseekApiKey' | 'claudeCatalogApiKey'> & {deepseekApiKey: SecretView; claudeCatalogApiKey: SecretView};
    tts: Omit<Settings['tts'], 'apiKey'> & {apiKey: SecretView};
    cloud: Omit<Settings['cloud'], 'token'> & {token: SecretView};
    instagram: Omit<Settings['instagram'], 'mcpKey'> & {mcpKey: SecretView};
  };
  paths: Record<PathKey, {value: string; source: ValueSource; exists: boolean}> & {templateDir: string};
  /** 取り込み済みの自前フォント（<dir>/fonts/）。クラウドではワーカーが上げたものがそのまま出る */
  fonts: FontEntry[];
  /** 環境変数で固定されているキー（画面では変更不可にする） */
  env: {
    fishApiKey: boolean;
    fishModelId: boolean;
    claudeBin: boolean;
    codexBin?: boolean;
    claudeCatalogApiKey?: boolean;
    agentModel: boolean;
    agentProvider: boolean;
    deepseekApiKey: boolean;
    mosaicPython: boolean;
    cloudUrl: boolean;
    cloudToken: boolean;
    instagramMcpUrl: boolean;
    instagramMcpKey: boolean;
    instagramAccount: boolean;
  };
  claude: {bin: string; available: boolean; source: 'env' | 'settings' | 'path' | 'none'; version: string | null; auth?: ClaudeAuth};
  codex?: {bin: string; available: boolean; loggedIn?: boolean; source: 'env' | 'settings' | 'path' | 'none'; version: string | null};
  /** クラウド画面が使う、PC ワーカーで取得した候補のスナップショット */
  agentModels?: Partial<Record<AgentProvider, AgentModelsView>>;
  /** クラウド画面のみ：AI の設定を保存したが、PC がまだ適用していない（次の同期で入る） */
  pendingAgent?: boolean;
};

/**
 * PC の claude CLI のログイン状態（`claude auth status --json` の要約）。メールアドレスは持たない。
 * loggedIn=false なら Settings の「Claude に再接続」で `claude auth login` を開く
 */
export type ClaudeAuth = {
  loggedIn: boolean;
  /** claude.ai（サブスク）/ console（API 課金）など */
  method: string | null;
  /** max / pro など */
  plan: string | null;
  /** ログインの有効期限（ISO） */
  expiresAt: string | null;
  checkedAt: string;
  /** 状態を読めなかったとき（claude が古い・起動できない） */
  error?: string;
};

/** POST /api/settings/claude/reconnect の応答 */
export type ClaudeReconnectResult = {
  /** connected = Claude に切り替えて保存した / login-started = ログイン画面を開いた（終わるのを待つ）/ pending = クラウドから PC へ反映を依頼した */
  state: 'connected' | 'login-started' | 'pending' | 'failed';
  message: string;
  auth: ClaudeAuth | null;
  view?: SettingsView;
};

export type AgentModelOption = {id: string; label: string};
export type AgentModelsView = {provider: AgentProvider; models: AgentModelOption[]; source: 'provider' | 'cli'; error?: string};

/** GET /api/settings/mosaic が返す形。deface が使えるかは python を実際に起動して確かめる */
export type MosaicStatus = {
  ok: boolean;
  /** 使う python と、どこで見つけたか（venv = <設定の置き場>/deface-venv） */
  python: string;
  source: 'env' | 'settings' | 'venv' | 'path' | 'none';
  /** 導入コマンド（Settings の「導入する」・`reel mosaic setup`）が作る venv の場所 */
  venvDir: string;
  pythonVersion: string | null;
  deface: string | null;
  onnxruntime: string | null;
  providers: string[];
  /** GPU で検出できる（DirectML / CUDA / CoreML / OpenVINO） */
  gpu: boolean;
  message: string;
  checkedAt: string;
};

const PENDING_AGENT_KEYS = ['provider', 'model', 'deepseekModel', 'codexModel', 'tagBatchSize', 'tagConcurrency', 'timeoutMin'] as const;

/** 反映待ちの AI 設定（接続先・モデルなど）を見え方に重ねる。変わる項目があれば pending=true */
export const overlayPendingAgent = (
  agent: SettingsView['settings']['agent'],
  patch: unknown,
): {agent: SettingsView['settings']['agent']; pending: boolean} => {
  const parsed = SettingsPatchSchema.shape.agent.safeParse(patch);
  if (!parsed.success || !parsed.data) return {agent, pending: false};
  const next = {...agent} as Record<string, unknown>;
  let pending = false;
  for (const k of PENDING_AGENT_KEYS) {
    const v = (parsed.data as Record<string, unknown>)[k];
    // null は「既定に戻す」。既定値はここでは分からないので、PC の適用を待つ
    if (v === undefined || v === null || v === '') continue;
    if (next[k] !== v) pending = true;
    next[k] = v;
  }
  return {agent: next as SettingsView['settings']['agent'], pending};
};
