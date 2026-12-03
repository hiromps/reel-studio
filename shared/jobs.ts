// ジョブ種別と、同時に走らせてよいかの判定。純粋なので画面からもサーバーからも使う。
// 実行そのものは server/jobs.ts。

/** ジョブ種別の唯一の定義。サーバーの受け口も GUI のボタンもこれを見る（二重管理にしない） */
export const JOB_TYPES = [
  'modal-import',
  'modal-upload',
  'catalog',
  'thumbs',
  'proxy',
  'preview-proxy',
  'render',
  'draft',
  'still',
  /** サムネイル（投稿のカバー画像 out/thumbnail.jpg）だけを作り直す。本番レンダーでは自動で作られる */
  'thumbnail',
  'qc-tile',
  'sync-engine',
  'npm-install',
  'aliases',
  'mix',
  'export-finished-clips',
  'ai-tag',
  'ai-order',
  'ai-telop',
  'ai-edit',
  'ai-narration',
  'ai-caption',
  'ai-facts',
  'ai-script',
  /** 並び順ロック中、確認を受けて保存済み台本から文言とナレーション原稿だけ生成する */
  'ai-script-text',
  /** 依頼文（どんな動画にしたいか）から台本（script.md）を書く。assemble なら続けて「台本から組み立てる」まで */
  'ai-script-draft',
  'tts',
  'emotion-test',
  /** テロップの文言をそのまま原稿に取り込み、Fish Audio で音声まで生成する */
  'telop-tts',
  'sfx-scan',
  'sfx-auto',
  'deliver',
  'ai-hooks',
  /** 参考動画（他の人のバズったリール）を取り込んで型を分析する → reference.json */
  'ai-reference',
  /** 分析した型を写した台本（script.md）を書き、そのまま「台本から組み立てる」まで行う */
  'ai-mimic',
  /**
   * 人格（persona）を分析済みの動画から言語化して作る（案件に属さない）。Instagram のユーザー名があれば
   * Smartgram MCP で最新の動画を落として 1 本ずつ型を分析し、案件の参考動画の分析と合わせて人格にする
   */
  'ai-persona',
  /** 既存の人格を利用者の指示どおりに AI で磨く（案を返すだけで保存しない。案件に属さない） */
  'ai-persona-refine',
  /** 過去案件から動画の型を抽出、または既存の型の改善案を作る */
  'ai-video-style',
  /** 型の案を確定し、版履歴と SKILL.md を保存する（案件に属さない） */
  'video-style-save',
  /** 完成した案件から構成ナレッジ（並び順・定型文・固定設定）を作り直す。Instagram の投稿実績も取り込む（案件に属さない） */
  'knowledge-build',
  /** 構成ナレッジの固定値と仕上げの決まり（決まったカット・録音・効果音）を、いまある案件に当てる */
  'knowledge-apply',
  /** 参考動画のライブラリの操作（名前を付ける）。案件に属さない。クラウドから頼まれたときだけ出る（PC では直接ルートで行う） */
  'reference-library',
  'trial',
  'winner',
  'build',
  'mosaic',
  'mosaic-revert',
  'mosaic-setup',
  // ── クラウド（PWA）から使うときだけ出るもの。ローカル単体では投げられない ──
  /** 案件フォルダを PC に作る（複製も含む）。画面の「案件を作る」がこれを積む */
  'create-project',
  /** スマホから上げた素材を PC の uploads/ に取り込む */
  'ingest',
  /** タグ・slug の取り込み（slug 変更は実ファイルのリネームを伴うので PC でしかできない） */
  'catalog-import',
  /** スマホから上げたテロップ用フォントを PC の置き場に入れる／置き場から消す */
  'fonts',
  /**
   * 「最新に」ボタン。PC の案件フォルダとクラウドをその場で突き合わせる。
   * 棚卸し（5 分ごと）を待たずに、PC で直したキャプション・構成・書き出しをスマホへ出すためのもの。
   * 中身は空で、ワーカーがジョブの前後で必ず行う同期（syncDocs / pushAfterJob）が本体。
   */
  'sync',
] as const;
export type JobType = (typeof JOB_TYPES)[number];

/**
 * ffmpeg / Remotion を回すジョブ。CPU とメモリを食い合うので**全体で 1 本だけ**にする
 * （このPCは空きメモリが少なく、レンダーを 2 本並べると落ちた実績がある）。
 * ここに無いもの（AI・音声生成）は待ち時間のほとんどが外部処理なので、案件をまたいで同時に動かしてよい。
 * build はレンダーと mix を含むので重い扱い。winner（二次活用）もレンダー・mix・ffmpeg の倍速を含む。
 * mosaic は顔検出（GPU/CPU）と ffmpeg の再エンコード、mosaic-revert はサムネの作り直し。
 * mosaic-setup は mosaic が使っている venv を入れ替えるので、同時に走らせない。
 */
export const HEAVY_JOBS: ReadonlySet<JobType> = new Set<JobType>([
  'modal-import',
  'catalog',
  'thumbs',
  'proxy',
  'preview-proxy',
  'render',
  'draft',
  'still',
  'thumbnail',
  'qc-tile',
  'mix',
  'export-finished-clips',
  'trial',
  'winner',
  'build',
  'mosaic',
  'mosaic-revert',
  'mosaic-setup',
  // 素材の取り込みは大きなファイルのダウンロードとコピーを伴う
  'ingest',
]);

/** 案件に属さないジョブ（案件を開いていなくても投げられる） */
export const PROJECTLESS_JOBS: ReadonlySet<JobType> = new Set<JobType>(['mosaic-setup', 'fonts', 'ai-persona', 'ai-persona-refine', 'reference-library', 'video-style-save', 'knowledge-build']);

export const isHeavyJob = (type: string): boolean => HEAVY_JOBS.has(type as JobType);

/** 判定に必要な最小限（テストしやすいように Job 全体を要求しない） */
export type Schedulable = {slug: string; type: string};

/**
 * 複数案件を並行して進められるように、**案件が違えば同時に走らせる**。ただし
 *   - 同じ案件で 2 本は走らせない（同じ契約ファイルを取り合うため）
 *   - 重いジョブは全体で 1 本だけ
 *   - 全体で maxConcurrent 本まで
 */
export const canStartJob = (job: Schedulable, running: readonly Schedulable[], maxConcurrent: number): boolean => {
  if (running.length >= maxConcurrent) return false;
  if (running.some((r) => r.slug === job.slug)) return false;
  if (isHeavyJob(job.type) && running.some((r) => isHeavyJob(r.type))) return false;
  return true;
};
