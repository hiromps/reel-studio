#!/usr/bin/env node
// Reel Studio CLI。Claude（スキル）と人が同じ関数を叩く入口。
//   reel knowledge [list] | show <id> [--json] | build --persona P [--id I] [--slugs a,b] [--account A] [--posts file.json] [--no-fetch] [--note "…"] [--finish file.json]   （完成動画から構成ナレッジを作る）
//   reel knowledge apply --project P [--knowledge I] [--no-sfx]   （固定値と仕上げの決まりを案件に当てる）
//   reel settings show [--json] | path | import-legacy [--from <dir>]   （設定の確認・旧来の置き場から Fish Audio の鍵を取り込む）
//   reel personas list [--json]                                          （人格の一覧。編集は GUI の Settings）
//   reel personas generate --id <id> [--label 名] [--instagram <ユーザー名> --count 6] [--projects a,b|all] [--base <人格id>] [--hint "補足"] [--overwrite] [--force] [--model m]
//                                                                        （Instagram の最新の動画と案件の参考動画の分析から人格を言語化して作る。ボイスは Settings で入れる）
//   reel projects
//   reel new <slug> --persona <人格id> [--shop 店名]
//   reel new <slug> --from <既存slug> [--shop 別ブランド名] [--persona p] [--no-facts] [--carry-timeline]   （同じ素材で別バージョン。素材はリンク共有。--carry-timeline で cuts・narration もそのまま引き継ぐ＝ボイスやフックの一部だけ変えたい版用）
//   reel catalog <materialsDir> --project <slug|dir> [--no-proxy] [--no-thumbs] [--scenes] [--speech] [--force] [--no-fixed]   （固定素材フォルダの動画も一緒に読み込む。--no-fixed で入れない）
//   reel tag --project P --export [out.json] | --import <file>
//   reel order --project P [--check] | --export [out.json] | --import <file> [--write] [--no-copy] [--force]
//   reel ai tag --project P [--force] [--batch n] [--concurrency n] [--model opus|sonnet|haiku]   （裏で claude を走らせてタグ付け）
//   reel ai order --project P [--write] [--no-copy] [--force] [--model m]        （同じく並べ替え）
//   reel ai telop --project P [--force] [--model m]                              （同じく {{gNN:intent}} を埋める）
//   reel ai narration --project P [--model m]                                    （テロップを見てナレーション原稿を書く）
//   reel ai edit --project P "<直したいこと>" [--model m]                         （自由指示で cuts/narration を修正）
//   reel ai script --project P [--model m] [--force] [--dry]                     （script.md の台本から cuts+narration を組み立て。--dry は書かずに割り当ての案だけ残す）
//   reel ai script --project P --apply                                            （--dry で残した案を承認して書き込む。AI は走らせない）
//   reel ai facts --project P [--force] [--model m]                              （店舗情報をWebで裏取り→brief.facts。Instagram優先）
//   reel ai caption --project P [--model m] [--no-research] ["<追加の指示>"]      （裏取り→caption.txt）
//   reel ai hooks --project P [--count 3] [--cut-count 3] [--fresh] [--force] [--model m] ["<追加の指示>"]  （トライアル用のフック案＋パターン別キャプション→hooks.json）
//   reel ai reference --project P --file <動画> [--model m] [--no-analyze] [--force]（他の人のバズ動画を取り込んで型を分析→reference.json。同じ動画の分析がライブラリにあれば使い回す。--force で分析し直す）
//   reel ai reference --project P --url <Instagram のリール URL> [--model m] [--no-analyze]（Smartgram MCP で動画を落として取り込む。HikerAPI 1 トークン）
//   reel ai reference --project P [--show] | --from <別案件slug> | --remove           （分析を表示 / 別案件の分析を写す / 取り消す）
//   reel ai reference --project P --library <鍵> | --register [--title 名前]           （ライブラリの 1 本を写す / この案件の分析をライブラリに登録して名前を付ける）
//   reel library [list] [--json] | rename <鍵> <名前> | name [--all] [--model m] | remove <鍵>（同じ動画の分析を案件をまたいで使い回すライブラリの一覧・名前付け・自動命名・削除）
//   reel ai mimic --project P [--model m] [--dry] [--force] [--no-assemble]        （分析した型を写した台本→script.md→そのまま組み立て。--dry は割り当てを見るだけ）
//   reel sfx scan | list                                                        （効果音ライブラリの棚卸し）
//   reel sfx role <file> <hook,telop,transition,reveal,eat,outro|-> [--trim s] [--fade s] [--gain dB] [--label 名]
//   reel sfx auto --project P [--max n] [--gap s] [--exclude role,role] [--dry]   （cuts.json から自動配置）
//   reel tts --project P [--force] [--id 01_a,02_b]                            （narration.json → narration/*.wav）
//   reel fit --project P [--min 0.7] [--max 0.8] [--lead s] [--tail s] [--estimate] [--dry] [--json]   （ナレーション音声に映像の尺を合わせる。0.70〜0.80 秒のカットに刻み直し、似た構図をまとめ、同じ素材は続けない）
//   reel plan --project P [--write] [--no-reuse] [--no-copy] [--json]
//   reel validate --project P [--json] [--strict-proxy]
//   reel table --project P
//   reel aliases --project P
//   reel sync --project P [--check]
//   reel draft|render --project P [--out f] [--gl x] [--concurrency n] [--crf n] [--cache-size 256mb] [--retries n] [--force] [--force-errors] [--no-sync] [--strict-proxy] [--props f] [--zoom-preset viral_zoom] [--zoom-config zoom.json]
//   reel still --project P (--cut N | --frame F) [--out f]
//   reel thumbnail --project P [--out f.jpg|f.png]      （サムネイルだけ作り直す。本番レンダーでは自動で out/thumbnail.jpg を作る）
//   reel trial --project P [--ids A,B] [--draft] [--no-deliver] [--gl x] [--force] [--force-errors]     （フックだけ差し替えた複数版。キャプションもパターンごとに納品）
//   reel winner --project P [--id A] [--tail "締めテロップ"] [--tail-narration "締めナレ"] [--caption-file f] [--speed 1.1] [--draft] [--no-deliver] [--force] [--force-errors] [--model m]  （勝ちパターンの二次活用：締めだけ変えて倍速で出し直す）
//   reel build --project P [--plan] [--steps caption,narration,tts,render,mix,deliver] [--model m] [--force-errors] [--label 修正版]  （仕上げ：残っている工程を順に走らせる）
//   reel deliver --project P [--label 修正版] [--allow-silent] [--overwrite]      （完成品だけ outputs/ へ）
//   reel install --project P
//   reel mosaic status [--refresh]                                                （顔モザイク：deface が使えるか）
//   reel mosaic setup [--gpu] [--python <venvを作るpython>]                         （~/.reel-studio/deface-venv に deface を入れる。--gpu は Windows なら DirectML 版）
//   reel mosaic list --project P                                                   （クリップごとのモザイクの状態）
//   reel mosaic apply --project P (--ids 01,02 | --all | --kinds person,interior) [--threshold 0.6] [--style blur|mosaic] [--blur 6] [--cells 8] [--mask-scale 1.3] [--detect-short 720] [--detect-every 1] [--hold-sec 0.1]
//   reel mosaic revert --project P (--ids 01,02 | --all)                           （元のファイルに戻す）
//   reel cuts validate --file <array.json> | import --file <array.json> --project P
//   reel cuts show --project P | script --project P | config [--out <config.json>]
//   reel mcp [--url <URL>] [--key <API キー>]                                        （MCP サーバーとして動く。外部の AI から操作する。docs/mcp.md）
//   reel mcp info | rotate-key                                                      （接続先と API キーの確認／キーの作り直し）
import fs from 'node:fs';
import path from 'node:path';
import {studioConfig} from '../studio.config';
import {loadSettings, maskSecret, mergeSettings, personasFile, saveSettings, settingsFile, settingsView} from '../core/settings';
import {readLegacyFishEnv} from '../core/legacy-env';
import {listKnowledge, readKnowledge, rebuildKnowledge} from '../core/knowledge';
import {knowledgePrompt, knowledgeSummary} from '../shared/knowledge';
import {applyKnowledgeFinish, projectKnowledgeId} from '../core/knowledge-finish';
import {applyKnowledgeFixed} from '../core/script-draft';
import {claudeBinInfo} from '../core/agent';
import {loadPersonasFromDisk} from '../core/personas-store';
import {DEFAULT_INSTAGRAM_MCP_URL, PATH_KEYS, type SettingsPatch} from '../shared/schema/settings';
import {listPersonas} from '../shared/personas';
import {planCuts, PlanError} from '../shared/plan';
import {formatValidation} from '../shared/validate';
import {defaultPersonaId, getPersona} from '../shared/personas';
import {FORMAT_SPECS} from '../shared/format-specs';
import {PersonaIdSchema} from '../shared/schema/brief';
import {telopGroupsOf, cutDurationSec, totalSec} from '../shared/timeline';
import {buildCatalog, catalogToMarkdown, exportForTagging, importTags, loadCatalog} from '../core/catalog';
import {fixedDirFor} from '../core/materials-folders';
import {currentOrder, exportOrder, formatOrderCheck, importOrder, loadOrderEnv} from '../core/order';
import {aiCaption, aiEdit, aiFacts, aiNarration, aiOrder, aiTag, aiTelop} from '../core/ai';
import {aiScript, applyScriptProposal, scriptProposalView} from '../core/script';
import {aiMimic, analyzeReference, copyReferenceFrom, deleteLibraryEntry, deleteReference, findLibraryEntry, importReferenceFromInstagram, importReferenceVideo, libraryIndex, nameLibraryEntries, readReference, registerReferenceToLibrary, reuseFromLibrary, setLibraryTitle} from '../core/reference';
import {libraryEntryLabel} from '../shared/reference';
import {describeReference, isReferenceAnalyzed} from '../shared/reference';
import {generatePersona} from '../core/persona-study';
import {localDate} from '../shared/time';
import {claudeAvailable, claudeBin} from '../core/agent';
import {generateTts} from '../core/tts';
import {fitProject} from '../core/fit';
import {autoPlaceSfx, readLibrary, scanLibrary, writeLibrary} from '../core/sfx';
import {deliver, narrationReady} from '../core/deliver';
import {buildPlan, runBuild} from '../core/build';
import {buildSelectionIssues, defaultBuildSelection, orderBuildSteps, type BuildStepId} from '../shared/build';
import {runTrial, readHooks} from '../core/trial';
import {aiHooks} from '../core/ai-trial';
import {runWinner} from '../core/winner';
import {TRIAL_POSTING_RULES} from '../shared/hooks';
import {SFX_ROLES, SFX_ROLE_LABEL, type SfxRole} from '../shared/sfx';
import {cloneProject, createProject, engineDiff, listProjects, npmInstall, readBrief, readCuts, resolveProjectDir, syncEngine, writeCuts} from '../core/project';
import {applyAliases, pendingAliases} from '../core/alias';
import {renderProject, renderStill, renderThumbnail, validateProject, PreflightError} from '../core/render';
import {readJsonLoose} from '../core/json-io';
import {applyMosaic, mosaicStatus, revertMosaic, setupMosaic} from '../core/mosaic';
import {mosaicLabel, spansText} from '../shared/mosaic';
import {ClipKindSchema} from '../shared/schema/catalog';
import {ReelCutsSchema} from '../shared/schema/reel-cuts';
import {defaultReelCutsConfig} from '../shared/reel-cuts';
import {readReelCuts, readReelScript, writeReelCuts} from '../core/reel-cuts';
import {writeJsonAtomic} from '../core/json-io';

type Flags = Record<string, string | boolean>;
const parseArgs = (argv: string[]): {cmd: string; pos: string[]; flags: Flags} => {
  const [cmd = 'help', ...rest] = argv;
  const pos: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else if (a.startsWith('--no-')) flags[a.slice(5)] = false;
      else if (i + 1 < rest.length && !rest[i + 1].startsWith('--')) flags[a.slice(2)] = rest[++i];
      else flags[a.slice(2)] = true;
    } else pos.push(a);
  }
  return {cmd, pos, flags};
};

const str = (f: Flags, k: string): string | undefined => (typeof f[k] === 'string' ? (f[k] as string) : undefined);
const num = (f: Flags, k: string): number | undefined => (str(f, k) !== undefined ? Number(str(f, k)) : undefined);
const bool = (f: Flags, k: string, d = false): boolean => (f[k] === undefined ? d : f[k] !== false && f[k] !== 'false');

const parseBytes = (s: string | undefined): number | undefined => {
  if (!s) return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*(gb|mb|kb|b)?$/i.exec(s);
  if (!m) return Number(s) || undefined;
  const n = parseFloat(m[1]);
  const u = (m[2] ?? 'b').toLowerCase();
  return Math.round(n * ({gb: 1024 ** 3, mb: 1024 ** 2, kb: 1024, b: 1} as Record<string, number>)[u]);
};

const projectFromFlags = (flags: Flags): string => {
  const p = str(flags, 'project');
  if (p) return resolveProjectDir(p);
  if (fs.existsSync(path.join(process.cwd(), 'cuts.json'))) return process.cwd();
  throw new Error('--project <slug|dir> を指定してください（cuts.json のある案件フォルダ）');
};

const out = (s: string) => process.stdout.write(s + '\n');
const err = (s: string) => process.stderr.write(s + '\n');
const filledLabel = (n: number) => (n ? `${n} グループ` : '書くものなし');

const help = () => {
  out(fs.readFileSync(new URL(import.meta.url)).toString().split('\n').filter((l) => l.startsWith('//   reel')).map((l) => l.slice(3)).join('\n'));
};

async function main() {
  const {cmd, pos, flags} = parseArgs(process.argv.slice(2));
  // MCP（stdio）は標準出力を JSON-RPC 専用にするので、他の準備より先に分ける
  if (cmd === 'mcp') return (await import('./mcp')).runMcpCommand(pos, {url: str(flags, 'url'), key: str(flags, 'key')});
  // 人格は ~/.reel-studio/personas.json が正（無ければ同梱のサンプルで seed）
  loadPersonasFromDisk();
  switch (cmd) {
    case 'cuts': {
      const sub = pos[0] ?? 'show';
      if (sub === 'config') {
        const file = str(flags, 'out');
        if (file) {writeJsonAtomic(path.resolve(file), defaultReelCutsConfig()); return out(path.resolve(file));}
        return out(JSON.stringify(defaultReelCutsConfig(), null, 2));
      }
      if (sub === 'validate' || sub === 'import') {
        const file = str(flags, 'file');
        if (!file) throw new Error('--file <カット配列JSON> が必要です');
        const cuts = ReelCutsSchema.parse(readJsonLoose(path.resolve(file)));
        if (sub === 'validate') return out(`検証OK: ${cuts.length} カット`);
        const saved = writeReelCuts(projectFromFlags(flags), cuts);
        return out(`共通JSONを保存しました: ${saved.length} カット（編集・台本・音声が同じデータを参照）`);
      }
      const dir = projectFromFlags(flags);
      if (sub === 'show') return out(JSON.stringify(readReelCuts(dir), null, 2));
      if (sub === 'script') return out(readReelScript(dir) ?? '共通カットJSONはありません');
      throw new Error('reel cuts validate|import|show|script|config');
    }
    case 'help':
    case '--help':
    case '-h':
      help();
      return;

    case 'settings': {
      const sub = pos[0] ?? 'show';
      if (sub === 'path') return out(settingsFile());
      if (sub === 'import-legacy') {
        // 旧来の置き場（Claude Code の settings.local.json / .mcp.json）から鍵を移す。値は表示しない
        const from = str(flags, 'from');
        const legacy = readLegacyFishEnv(from);
        if (!legacy.apiKey && !legacy.modelId)
          throw new Error(`旧来の置き場に FISH_API_KEY が見つかりません（探した: ${from ? `${from}/.claude/settings.local.json, ${from}/.mcp.json, ` : ''}~/.claude/settings.json）`);
        const patch: SettingsPatch = {tts: {...(legacy.apiKey ? {apiKey: legacy.apiKey} : {}), ...(legacy.modelId ? {modelId: legacy.modelId} : {})}};
        saveSettings(mergeSettings(loadSettings(), patch));
        if (legacy.apiKey) out(`FISH_API_KEY: 取り込みました（${maskSecret(legacy.apiKey)}）← ${legacy.sources.apiKey}`);
        if (legacy.modelId) out(`FISH_MODEL_ID: ${legacy.modelId} ← ${legacy.sources.modelId}`);
        out(`→ ${settingsFile()}`);
        return;
      }
      if (sub !== 'show') throw new Error('reel settings show [--json] | path | import-legacy [--from <dir>]');
      const info = claudeBinInfo();
      const v = settingsView({bin: info.bin, available: claudeAvailable(), source: info.source, version: null}, studioConfig.templateDir);
      if (bool(flags, 'json')) return out(JSON.stringify(v, null, 2));
      out(`設定ファイル: ${v.file}${v.exists ? '' : '（無い＝既定値で動作）'}`);
      if (v.problem) out(`! ${v.problem}`);
      for (const k of PATH_KEYS) out(`${k.padEnd(12)} ${v.paths[k].value}  (${v.paths[k].source}${v.paths[k].exists ? '' : '・まだ無い'})`);
      const key = v.settings.tts.apiKey;
      out(`Fish Audio   ${key.present ? `鍵あり ${key.masked}（${key.source === 'env' ? '環境変数' : '設定ファイル'}）` : '鍵なし'} / model ${v.settings.tts.modelId} / 追加ボイス ${v.settings.tts.voices.length} 件`);
      out(`claude       ${v.claude.bin}（${v.claude.source}${v.claude.available ? '' : '・見つからない'}）/ 既定モデル ${v.settings.agent.model}`);
      const ig = v.settings.instagram;
      out(
        `Instagram    ${
          ig.mcpKey.present
            ? `Smartgram MCP 鍵あり ${ig.mcpKey.masked}（${ig.mcpKey.source === 'env' ? '環境変数' : '設定ファイル'}）/ ${ig.mcpUrl ?? DEFAULT_INSTAGRAM_MCP_URL}${ig.account ? ` / 実行アカウント @${ig.account}` : ' / 実行アカウントは自動'}`
            : '未設定（裏取りは Web 検索のみ）'
        }`,
      );
      out(`人格         ${listPersonas().map((p) => p.id).join(', ')} ← ${personasFile()}`);
      const cloud = v.settings.cloud;
      out(
        `クラウド     ${
          cloud.url
            ? `${cloud.url}${cloud.enabled === false ? '（繋がない設定）' : ''} / トークン ${cloud.token.present ? `あり ${cloud.token.masked}（${cloud.token.source === 'env' ? '環境変数' : '設定ファイル'}）` : 'なし'}`
            : '未設定（ローカル専用）'
        }`,
      );
      return;
    }

    // 構成ナレッジ（完成動画から集計した並び順の型・定型文・固定設定）
    case 'knowledge': {
      if (pos[0] === 'build') {
        const file = str(flags, 'posts');
        const r = await rebuildKnowledge(
          {
            id: str(flags, 'id'),
            label: str(flags, 'label'),
            persona: str(flags, 'persona'),
            // --slugs a,b で、元にする案件を絞る（省略時は人格の完成動画すべて）
            slugs: str(flags, "slugs")?.split(",").map((s) => s.trim()).filter(Boolean),
            account: str(flags, 'account'),
            // --no-fetch で Instagram を見に行かない（並び順と文言だけ作り直す）
            postCount: bool(flags, 'fetch', true) ? num(flags, 'count') : 0,
            posts: file ? JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) : undefined,
            addNotes: str(flags, 'note') ? [str(flags, 'note')!] : undefined,
            // --finish file.json で、仕上げの決まり（決まったカット・録音・効果音）を置き換える
            finish: str(flags, 'finish') ? JSON.parse(fs.readFileSync(path.resolve(str(flags, 'finish')!), 'utf8')) : undefined,
          },
          {onLine: (l) => err(l)},
        );
        if (bool(flags, 'json')) return out(JSON.stringify(knowledgeSummary(r.knowledge), null, 2));
        return out(knowledgePrompt(r.knowledge));
      }
      if (pos[0] === 'apply') {
        // 固定値と仕上げの決まりを、いまある案件に当てる（--knowledge 省略時は台本を作ったときのナレッジ）
        const dir = projectFromFlags(flags);
        const id = str(flags, 'knowledge') ?? projectKnowledgeId(dir);
        const k = id ? readKnowledge(id) : null;
        if (!k) return err(id ? `その構成ナレッジはありません: ${id}` : '--knowledge <id> を指定してください');
        for (const l of [...applyKnowledgeFixed(dir, k), ...applyKnowledgeFinish(dir, k)]) out(l);
        if (k.finish?.sfx.length && bool(flags, 'sfx', true)) await autoPlaceSfx(dir, {knowledge: k.id, onLine: (l) => out(l)});
        return;
      }
      if (pos[0] === 'show') {
        const k = readKnowledge(pos[1] ?? '');
        if (!k) throw new Error('構成ナレッジがありません: ' + (pos[1] ?? '（id を指定）'));
        return out(bool(flags, 'json') ? JSON.stringify(k, null, 2) : knowledgePrompt(k));
      }
      const list = listKnowledge().map(knowledgeSummary);
      if (bool(flags, 'json')) return out(JSON.stringify(list, null, 2));
      out('| id | 名前 | 人格 | 動画 | 実績つき | 尺 | カット | 声 | 更新 |');
      out('|---|---|---|---|---|---|---|---|---|');
      for (const k of list) out(`| ${k.id} | ${k.label} | ${k.persona || '-'} | ${k.videos} | ${k.matchedPosts} | ${k.fixed.targetSec ?? '-'} | ${k.fixed.cutCount ?? '-'} | ${k.fixed.voiceTitle ?? '-'} | ${k.updatedAt.slice(0, 10)} |`);
      out(`（${list.length} 件。作る: reel knowledge build --persona <人格の id>）`);
      return;
    }

    case 'personas': {
      // 人格を分析済みの動画から作る（Instagram の最新の動画 → 1 本ずつ型を分析 → 案件の参考動画と合わせて言語化）
      if (pos[0] === 'generate') {
        const id = str(flags, 'id') ?? pos[1];
        if (!id) throw new Error('reel personas generate --id <id> [--label 名] [--instagram <ユーザー名> --count 6] [--projects a,b|all] [--base <人格id>] [--hint "補足"] [--overwrite] [--force] [--model m]');
        if (!claudeAvailable()) throw new Error(`claude 実行ファイルが見つかりません（${claudeBin()}）。PATH に入れるか REEL_STUDIO_CLAUDE_BIN で場所を指定してください`);
        const instagram = str(flags, 'instagram');
        const projects = str(flags, 'projects');
        const r = await generatePersona({
          id,
          label: str(flags, 'label'),
          instagram: instagram ? {target: instagram, count: num(flags, 'count')} : undefined,
          projects: projects === 'all' ? 'all' : projects ? projects.split(',').map((s) => s.trim()).filter(Boolean) : [],
          base: str(flags, 'base'),
          hint: str(flags, 'hint'),
          overwrite: bool(flags, 'overwrite'),
          force: bool(flags, 'force'),
          model: str(flags, 'model'),
          onLine: (l) => err(l),
        });
        out(`人格「${r.persona.label}」（${r.persona.id}）を${r.replaced ? '置き換えました' : '追加しました'}（動画 ${r.sources.instagram + r.sources.projects} 本・新しく分析 ${r.analyzed} 本・$${r.costUsd.toFixed(3)}）`);
        for (const l of r.lines) out(l);
        out(`次: GUI の Settings「人格」で Fish Audio のボイスを入れる（${personasFile()}）`);
        return;
      }
      const list = listPersonas();
      if (bool(flags, 'json')) return out(JSON.stringify(list, null, 2));
      out('| id | 表示名 | 型 | ボイス | speed | skillDir |');
      out('|---|---|---|---|---|---|');
      for (const p of list) out(`| ${p.id} | ${p.label} | ${p.defaultFormat} | ${p.narration.voiceId ? p.narration.voiceTitle || p.narration.voiceId : '（未設定）'} | ${p.narration.speed} | ${p.skillDir ?? ''} |`);
      out(`（${personasFile()}。編集は GUI の Settings「人格」）`);
      return;
    }

    // 参考動画のライブラリ（同じ動画の分析を案件をまたいで使い回す置き場）の一覧と名前付け
    case 'library': {
      // 分析の内容から claude が名前を付ける（既定は名前の無いものだけ。--all で全部付け直す）
      if (pos[0] === 'name') {
        if (!claudeAvailable()) throw new Error(`claude 実行ファイルが見つかりません（${claudeBin()}）。PATH に入れるか REEL_STUDIO_CLAUDE_BIN で場所を指定してください`);
        const r = await nameLibraryEntries({all: bool(flags, 'all'), model: str(flags, 'model'), onLine: (l) => err(l)});
        out(`${r.named.length} 本に名前を付けました（$${r.costUsd.toFixed(3)}）`);
        for (const n of r.named) out(`  ${n.key}: ${n.before ? `「${n.before}」→ ` : ''}「${n.title}」`);
        return;
      }
      if (pos[0] === 'rename') {
        const key = pos[1];
        const title = pos.slice(2).join(' ') || str(flags, 'title') || '';
        if (!key) throw new Error('reel library rename <鍵> <名前>（名前を空にすると消す）');
        const e = setLibraryTitle(key, title);
        out(`${e.key}: 名前を「${e.title || '（なし）'}」にしました（使用 ${e.usedBy.length} 案件）`);
        return;
      }
      // 1 本を消す（動画・コマ・分析。戻せない。案件に写した分析は残る）
      if (pos[0] === 'remove') {
        const key = pos[1];
        if (!key) throw new Error('reel library remove <鍵>');
        const r = deleteLibraryEntry(key);
        out(`ライブラリから消しました: ${r.title || r.key}（使っていた案件 ${r.usedBy.length} 件の分析はそのまま）`);
        return;
      }
      const list = libraryIndex();
      if (bool(flags, 'json')) return out(JSON.stringify(list, null, 2));
      out('| 鍵 | 名前 | 元 | 秒 | 区間 | 使用案件 | 分析日 |');
      out('|---|---|---|---|---|---|---|');
      for (const e of list) out(`| ${e.key} | ${e.title || '-'} | ${e.originalName || e.sourceUrl || '-'} | ${e.durationSec.toFixed(1)} | ${e.segments} | ${e.usedBy.join(', ') || '-'} | ${e.analyzedAt?.slice(0, 10) ?? '-'} |`);
      out(`（${list.length} 本。名前を付けるには reel library rename <鍵> <名前>。案件へ写すには reel ai reference --project P --library <鍵>）`);
      return;
    }

    case 'projects': {
      const list = listProjects();
      if (bool(flags, 'json')) return out(JSON.stringify(list, null, 2));
      out('| slug | persona | format | catalog | brief | cuts | narration | engine | node_modules | updated |');
      out('|---|---|---|---|---|---|---|---|---|---|');
      // GUI で「投稿済み（隠す）」にした案件は slug に印を付ける（CLI では隠さない）
      for (const p of list) out(`| ${p.slug}${p.archivedAt ? ' ※非表示' : ''} | ${p.persona ?? '-'} | ${p.format ?? '-'} | ${p.has.catalog ? '✓' : ''} | ${p.has.brief ? '✓' : ''} | ${p.has.cuts ? '✓' : ''} | ${p.has.narration ? '✓' : ''} | ${p.engine.stale ? 'STALE' : 'ok'} | ${p.nodeModules ? '✓' : '×'} | ${p.updatedAt.slice(0, 16)} |`);
      return;
    }

    case 'new': {
      const slug = pos[0];
      if (!slug) throw new Error('reel new <slug> --persona <人格id> | reel new <slug> --from <既存slug>');
      const from = str(flags, 'from');
      let dir: string;
      let created = true;
      if (from) {
        // 同じ素材で別バージョン（人格違い／同じ店の別ブランド）を作る。素材はハードリンクで共有する
        const r = cloneProject(from, slug, {
          persona: str(flags, 'persona') ? PersonaIdSchema.parse(str(flags, 'persona')) : undefined,
          shopName: str(flags, 'shop'),
          facts: bool(flags, 'facts', true),
          carryTimeline: bool(flags, 'carry-timeline', false),
          onLine: (l) => out(l),
        });
        dir = r.dir;
      } else {
        const persona = PersonaIdSchema.parse(str(flags, 'persona') ?? defaultPersonaId());
        const r = createProject(slug, {persona, shopName: str(flags, 'shop')});
        dir = r.dir;
        created = r.created;
      }
      if (!from) out(`${created ? '作成' : '既存に補完'}: ${dir}`);
      if (bool(flags, 'install', true) && !fs.existsSync(path.join(dir, 'node_modules', 'remotion'))) {
        out('npm install …');
        const ok = await npmInstall(dir, (l) => err(`  ${l}`));
        out(ok ? 'npm install 完了' : 'npm install に失敗（手動で実行してください）');
      }
      out(
        from
          ? bool(flags, 'carry-timeline', false)
            ? `次: Timeline で確認 → Render でボイス（と必要ならフック文言）を変えて音声を作り直す（catalog・cuts・narration を引き継いでいます）`
            : `次: Brief でフックのクリップを選んで「プラン生成」（catalog は引き継いでいます）`
          : `次: reel catalog <素材フォルダ> --project ${slug}`,
      );
      return;
    }

    case 'install': {
      const dir = projectFromFlags(flags);
      const ok = await npmInstall(dir, (l) => err(`  ${l}`));
      out(ok ? 'npm install 完了' : 'npm install に失敗');
      return;
    }

    case 'catalog': {
      const dir = projectFromFlags(flags);
      const prevCatalog = loadCatalog(dir);
      const materials = pos[0] ? path.resolve(pos[0]) : prevCatalog?.materialsDir;
      if (!materials) throw new Error('reel catalog <素材フォルダ> --project P');
      const {catalog, changed, warnings} = await buildCatalog({
        materialsDir: materials,
        // --no-fixed で固定素材フォルダを読み込まない（指定が無ければ案件の前回の選択 → 読み込む）
        fixedDir: fixedDirFor(flags.fixed === undefined ? undefined : bool(flags, 'fixed', true), prevCatalog?.includeFixed),
        projectDir: dir,
        slug: path.basename(dir),
        proxy: bool(flags, 'proxy', true),
        thumbs: bool(flags, 'thumbs', true),
        scenes: bool(flags, 'scenes'),
        speech: bool(flags, 'speech'),
        force: bool(flags, 'force'),
        onLine: (l) => err(l),
      });
      out(`catalog.json: ${catalog.clips.length} 本（主力 ${catalog.dominantFps}fps、更新 ${changed.length} ファイル）`);
      for (const w of warnings) out(`W ${w}`);
      out('');
      out(catalogToMarkdown(catalog));
      const untagged = catalog.clips.filter((c) => !c.tags).length;
      if (untagged) out(`\n未タグ ${untagged} 本 → reel tag --project ${path.basename(dir)} --export でサムネイルの場所を出し、tags を書いて --import`);
      return;
    }

    case 'tag': {
      const dir = projectFromFlags(flags);
      const catalog = loadCatalog(dir);
      if (!catalog) throw new Error('catalog.json が無い（先に reel catalog）');
      if (flags.import) {
        const file = str(flags, 'import');
        if (!file) throw new Error('--import <file>');
        const data = readJsonLoose(path.resolve(file)) as Parameters<typeof importTags>[2];
        const r = importTags(dir, catalog, data, (str(flags, 'source') as 'claude' | 'user') ?? 'claude');
        out(`updated ${r.updated.length}: ${r.updated.join(', ')}`);
        if (r.skipped.length) out(`skipped: ${r.skipped.join('; ')}`);
        out('');
        out(catalogToMarkdown(loadCatalog(dir)!));
        return;
      }
      const exp = exportForTagging(dir, catalog);
      const target = str(flags, 'export') ?? path.join(dir, studioConfig.studioDirName, 'tags-export.json');
      fs.writeFileSync(target, JSON.stringify(exp, null, 2));
      out(`書き出し: ${target}`);
      out(`サムネイル（1 枚ずつ view する。複数ファイルの合成は使わない）:`);
      for (const c of exp.clips) out(`  ${c.id} ${c.original} ${c.durationSec}s ${c.tags ? '' : '(未タグ)'} → ${c.sheet}`);
      return;
    }

    case 'ai': {
      const sub = pos[0];
      const dir = projectFromFlags(flags);
      if (!claudeAvailable()) err(`※ claude 実行ファイルが見つかりません（${claudeBin()}）。PATH に無い場合は Settings の「AI」か環境変数 REEL_STUDIO_CLAUDE_BIN で場所を指定してください`);
      const model = str(flags, 'model');

      if (sub === 'tag') {
        const r = await aiTag(dir, {force: bool(flags, 'force'), batchSize: num(flags, 'batch'), concurrency: num(flags, 'concurrency'), model, onLine: (l) => err(l)});
        out(`AI タグ付け: ${r.tagged.length} 本（${r.batches} 回 / $${r.costUsd.toFixed(3)}）${r.skipped.length ? ` / lock・NG で除外 ${r.skipped.length} 本` : ''}`);
        if (r.facts.length) {
          out('読み取れた事実:');
          for (const f of r.facts) out(`  - ${f}`);
        }
        out('');
        out(catalogToMarkdown(loadCatalog(dir)!));
        return;
      }

      if (sub === 'order') {
        const r = await aiOrder(dir, {write: bool(flags, 'write'), copy: bool(flags, 'copy', true), force: bool(flags, 'force'), model, onLine: (l) => err(l)});
        out(formatOrderCheck(r.check));
        if (r.notes) out(`理由: ${r.notes}`);
        for (const x of r.reasons) out(`  ${x.clipId}: ${x.why}`);
        if (!r.applied) {
          err('E があるので何も書いていません（--force で無視できます）');
          process.exitCode = 1;
          return;
        }
        out(`brief.json を更新（order.mode=fixed / ${r.brief.order.fixed?.length ?? 0} カット）／ $${r.costUsd.toFixed(3)}`);
        out('');
        out(r.plan!.markdown);
        for (const w of r.plan!.warnings) out(`W ${w.code} ${w.message}`);
        if (r.written) {
          out(`cuts.json に書き込み（alias コピー ${r.aliasesApplied}）`);
          if (r.losesFinalTelops) err(`※ 記入済みだったテロップ ${r.losesFinalTelops} カット分は作り直しになりました`);
          if (r.validation) out(formatValidation(r.validation));
        } else err('（--write で cuts.json に書き込む）');
        return;
      }

      if (sub === 'telop') {
        const r = await aiTelop(dir, {force: bool(flags, 'force'), model, onLine: (l) => err(l)});
        out(`AI テロップ: ${filledLabel(r.filled.length)}（$${r.costUsd.toFixed(3)}）`);
        for (const f of r.filled) out(`  ${f.id}: ${f.text}`);
        if (r.skipped.length) out(`skipped: ${r.skipped.join('; ')}`);
        if (r.notes) out(`意図: ${r.notes}`);
        if (r.validation) {
          out('');
          out(formatValidation(r.validation));
        }
        return;
      }

      if (sub === 'narration') {
        const r = await aiNarration(dir, {model, onLine: (l) => err(l)});
        out(`AI ナレーション: ${r.blocks.length} ブロック / 動画 ${r.videoSec.toFixed(2)} 秒（$${r.costUsd.toFixed(3)}）`);
        for (const b of r.blocks) out(`  ${b.at.toFixed(2)}s  ${b.text}`);
        for (const f of r.findings) out(`  ! ${f}`);
        if (r.notes) out(`意図: ${r.notes}`);
        out('※ 音声はまだありません（全ブロック needsTts）。`reel tts --project P` か GUI の「音声を生成」で作ります');
        return;
      }

      if (sub === 'script') {
        if (bool(flags, 'apply')) {
          const view = scriptProposalView(dir);
          if (!view) throw new Error('書き込む割り当ての案がありません（先に reel ai script --dry）');
          for (const l of view.lines) out(l);
          for (const f of view.autoFixes) out(`  自動修正: ${f}`);
          for (const i of view.issues) out(`  ${i.severity} ${i.code} ${i.message}`);
          const r = applyScriptProposal(dir, {onLine: (l) => err(l)});
          out(`書き込みました: ${r.cuts} カット / ${r.totalSec.toFixed(2)} 秒 / ナレーション ${r.narration} ブロック（${localDate(view.createdAt)} の案）`);
          return;
        }
        const r = await aiScript(dir, {model, write: !bool(flags, 'dry'), force: bool(flags, 'force'), onLine: (l) => err(l)});
        out(`台本から ${r.plan.cuts.length} カット / ${r.totalSec.toFixed(2)} 秒 / ナレーション ${r.plan.narration.length} ブロック（$${r.costUsd.toFixed(3)}）`);
        for (const l of r.lines) out(l);
        for (const f of r.fixes) out(`  自動修正: ${f}`);
        for (const i of r.issues) out(`  ${i.severity} ${i.code} ${i.message}`);
        for (const u of r.plan.unmatched) out(`  ? 素材が無い: ${u}`);
        if (!r.written) out(bool(flags, 'dry') ? '（書いていません。この案で書き込むなら reel ai script --project P --apply）' : '（書いていません）');
        return;
      }

      if (sub === 'facts') {
        const r = await aiFacts(dir, {model, force: bool(flags, 'force'), onLine: (l) => err(l)});
        out(`裏取り: 追加 ${r.added.length} 件 / 既存を維持 ${r.kept.length} 件（$${r.costUsd.toFixed(3)}）`);
        for (const [k, v] of Object.entries(r.facts)) out(`  ${k}: ${v}`);
        for (const c of r.conflicts) out(`  ! 食い違い ${c.key}: ${c.detail} → ${c.chose}`);
        for (const u of r.unresolved) out(`  ? 確認できず: ${u}`);
        return;
      }

      if (sub === 'caption') {
        const r = await aiCaption(dir, {
          model,
          instruction: pos.slice(1).join(' ') || str(flags, 'prompt'),
          research: bool(flags, 'research', true),
          researchForce: bool(flags, 'research-force'),
          onLine: (l) => err(l),
        });
        out(r.caption);
        out('');
        out(`→ ${path.relative(process.cwd(), r.file)}（$${r.costUsd.toFixed(3)}）`);
        for (const i of r.issues) out(`  ${i.severity} ${i.code} ${i.message}`);
        for (const m of r.missing) out(`  ? 要確認: ${m}`);
        return;
      }

      if (sub === 'edit') {
        const instruction = pos.slice(1).join(' ') || str(flags, 'prompt') || '';
        if (!instruction.trim()) throw new Error('reel ai edit --project P "<直したいこと>"');
        const r = await aiEdit(dir, instruction, {model, onLine: (l) => err(l)});
        out(r.summary);
        for (const a of r.applied) out(`  ✓ ${a}`);
        for (const u of r.unapplied) out(`  ! ${u}`);
        if (r.needsTts.length) out(`※ ナレーション ${r.needsTts.join(', ')} は音声を作り直す必要があります（needsTts: true を付けました）`);
        out(`（$${r.costUsd.toFixed(3)}）`);
        if (r.validation) {
          out('');
          out(formatValidation(r.validation));
        }
        return;
      }

      if (sub === 'hooks') {
        const r = await aiHooks(dir, {
          count: num(flags, 'count'),
          cutCount: num(flags, 'cut-count'),
          fresh: bool(flags, 'fresh'),
          force: bool(flags, 'force'),
          model,
          instruction: pos.slice(1).join(' ') || str(flags, 'prompt'),
          onLine: (l) => err(l),
        });
        out(`hooks.json: ${r.hooks.variants.length} パターン／差し替え範囲 冒頭 ${r.cutCount} カット（${r.spanSec.toFixed(2)} 秒）／$${r.costUsd.toFixed(3)}`);
        for (const v of r.hooks.variants) {
          out(`\n## パターン ${v.id}${v.angle ? `［${v.angle}］` : ''}${v.label ? ` — ${v.label}` : ''}`);
          out(`テロップ: ${v.telops.map((t) => (t ? `「${t}」` : '（今のまま）')).join(' → ')}`);
          out(`ナレーション: ${v.narration ? `「${v.narration}」` : '（今のまま）'}`);
          if (r.why[v.id]) out(`狙い: ${r.why[v.id]}`);
          out(v.caption ? `キャプション:\n${v.caption}` : 'キャプション: 共通の caption.txt');
        }
        out('');
        for (const i of r.issues) out(`  ${i.severity} ${i.code} ${i.message}`);
        out(`次: reel trial --project ${path.basename(dir)}（レンダー→音声→mix→納品。キャプションもパターンごとに出ます）`);
        return;
      }

      // 他の人のバズ動画の型を分析する（取り込み → ffmpeg → claude → reference.json）
      if (sub === 'reference') {
        const file = str(flags, 'file');
        const url = str(flags, 'url');
        const from = str(flags, 'from');
        if (bool(flags, 'remove')) {
          deleteReference(dir);
          out('参考動画の取り込みと分析を取り消しました');
          return;
        }
        if (from) {
          const r = copyReferenceFrom(dir, resolveProjectDir(from));
          out(`${from} の分析を写しました`);
          for (const l of describeReference(r)) out(`  ${l}`);
          return;
        }
        // ライブラリの 1 本を名前（鍵）で選んで写す／この案件の分析をライブラリに登録して名前を付ける
        const libraryKey = str(flags, 'library');
        if (libraryKey) {
          const e = findLibraryEntry(libraryKey);
          if (!e?.analyzed) throw new Error(`ライブラリに分析済みの動画がありません: ${libraryKey}（reel library list で一覧）`);
          const r = reuseFromLibrary(dir, e);
          out(`ライブラリ「${r.title || r.source?.originalName || e.key}」の分析を写しました（分析は走らせていません）`);
          for (const l of describeReference(r)) out(`  ${l}`);
          return;
        }
        if (bool(flags, 'register')) {
          const e = await registerReferenceToLibrary(dir, {title: str(flags, 'title')});
          out(`ライブラリに登録しました: ${e.title || e.originalName}（${e.key}・使用 ${e.usedBy.length} 案件）`);
          return;
        }
        if (url) {
          const r = await importReferenceFromInstagram(dir, url, {onLine: (l) => err(l)});
          out(`取り込みました: ${r.source!.originalName}（${r.source!.durationSec.toFixed(1)} 秒）`);
          if (!bool(flags, 'analyze', true)) return;
        } else         if (file) {
          const r = await importReferenceVideo(dir, path.resolve(file));
          out(`取り込みました: ${r.source!.originalName}（${r.source!.durationSec.toFixed(1)} 秒）`);
          if (!bool(flags, 'analyze', true)) return;
        }
        if (bool(flags, 'show') || (!file && !url && !claudeAvailable())) {
          const r = readReference(dir);
          if (!r) throw new Error('参考動画がありません（reel ai reference --project P --file <動画>）');
          for (const l of describeReference(r)) out(l);
          return;
        }
        // 同じ動画の分析（ライブラリから写した・済んでいる）があれば、--force が無い限り走らせない
        {
          const cur = readReference(dir);
          if (cur && isReferenceAnalyzed(cur) && !bool(flags, 'force')) {
            out(cur.reusedAt ? '同じ動画の分析をライブラリから写しました（分析し直すなら --force）' : 'この動画は分析済みです（分析し直すなら --force）');
            for (const l of describeReference(cur)) out(l);
            out(`次: reel ai mimic --project ${path.basename(dir)}（型を写した台本を書いて組み立てる）`);
            return;
          }
        }
        const r = await analyzeReference(dir, {model, onLine: (l) => err(l)});
        out(`分析: ${r.segments.length} 区間 / ${r.cuts.length} カット（$${r.costUsd.toFixed(3)}）`);
        for (const l of describeReference(r)) out(l);
        out(`次: reel ai mimic --project ${path.basename(dir)}（型を写した台本を書いて組み立てる）`);
        return;
      }

      // 分析した型を写した台本 → script.md → 組み立て
      if (sub === 'mimic') {
        const r = await aiMimic(dir, {model, assemble: bool(flags, 'assemble', true), write: !bool(flags, 'dry'), force: bool(flags, 'force'), onLine: (l) => err(l)});
        out(`script.md: ${r.plan.sections.length} 区間（$${r.costUsd.toFixed(3)}）`);
        for (const i of r.issues) out(`  ${i.severity} ${i.code} ${i.message}`);
        for (const u of r.plan.unmatched) out(`  ? 素材が無い: ${u}`);
        if (r.assembled) {
          const a = r.assembled;
          out(`組み立て: ${a.plan.cuts.length} カット / ${a.totalSec.toFixed(2)} 秒 / ナレーション ${a.plan.narration.length} ブロック`);
          for (const l of a.lines) out(l);
          for (const f of a.fixes) out(`  自動修正: ${f}`);
          for (const i of a.issues) out(`  ${i.severity} ${i.code} ${i.message}`);
          if (!a.written) out(bool(flags, 'dry') ? '（書いていません。この案で書き込むなら reel ai script --project P --apply）' : '（書いていません）');
        } else out(`（組み立てはしていません。reel ai script --project ${path.basename(dir)} で組み立てます）`);
        return;
      }

      err('reel ai tag | reel ai order | reel ai telop | reel ai script | reel ai narration | reel ai facts | reel ai caption | reel ai hooks | reel ai reference | reel ai mimic | reel ai edit "<直したいこと>"');
      process.exitCode = 1;
      return;
    }

    case 'order': {
      const env = loadOrderEnv(projectFromFlags(flags));
      const spec = env.spec;

      if (flags.import) {
        const file = str(flags, 'import');
        if (typeof file !== 'string') throw new Error('--import <file>');
        const r = importOrder(env, readJsonLoose(path.resolve(file)), {
          write: bool(flags, 'write'),
          copy: bool(flags, 'copy', true),
          force: bool(flags, 'force'),
          allowReuse: bool(flags, 'reuse', true),
        });
        out(formatOrderCheck(r.check));
        if (!r.applied) {
          err('E があるので何も書いていません。order を直して再実行してください（承知のうえで進めるなら --force）');
          process.exitCode = 1;
          return;
        }
        for (const x of r.reasons) out(`  ${x.clipId}: ${x.why}`);
        out(`brief.json を更新（order.mode=fixed / ${r.brief.order.fixed?.length ?? 0} カット）`);
        out('');
        out(`# カット表（${spec.id} ${spec.name} / ${r.plan!.cuts.cuts.length} カット / ${totalSec(r.plan!.cuts).toFixed(1)} 秒）`);
        out(r.plan!.markdown);
        for (const w of r.plan!.warnings) out(`W ${w.code} ${w.message}`);
        if (r.written) {
          out(`cuts.json に書き込み（alias コピー ${r.aliasesApplied}）`);
          if (r.losesFinalTelops) err(`※ 記入済みだったテロップ ${r.losesFinalTelops} カット分は作り直しになりました（{{gNN:intent}} を埋め直す）`);
          if (r.validation) out(formatValidation(r.validation));
        } else {
          err('（--write で cuts.json に書き込む）');
          if (r.losesFinalTelops) err(`※ --write すると記入済みテロップ ${r.losesFinalTelops} カット分は作り直しになります`);
        }
        return;
      }

      if (flags.export) {
        const {file, payload} = exportOrder(env, str(flags, 'export'));
        out(`書き出し: ${file}`);
        out(`型: ${spec.id} ${spec.name} / ${payload.format.targetSec} 秒 / 推奨 ${payload.format.recommendedCuts[0]}〜${payload.format.recommendedCuts[1]} カット`);
        out('並べ方の指示:');
        for (const p of payload.principles) out(`  - ${p}`);
        out('サムネイル（1 枚ずつ view する。複数ファイルの合成は使わない）:');
        for (const c of payload.clips) out(`  ${c.id} ${c.description || c.slug} ${c.durationSec.toFixed(2)}s${c.signage ? ' [看板]' : ''}${c.ng ? ' [NG]' : ''} → ${c.sheet}`);
        out(`並べたら: reel order --project ${env.slug} --import <file> --write`);
        return;
      }

      const cur = currentOrder(env);
      if (!cur) {
        // ファイルはあるのに並びが取れない＝src が catalog と対応していない（テンプレートのままなど）
        err(
          fs.existsSync(path.join(env.dir, 'cuts.json'))
            ? 'cuts.json の src が catalog のクリップと対応しません（テンプレートのままかも）。まず reel plan --write で構成を作ってください'
            : 'cuts.json が無い（まず reel plan --write か reel order --export → --import）',
        );
        process.exitCode = 1;
        return;
      }
      if (bool(flags, 'json')) return out(JSON.stringify(cur, null, 2));
      out(`現在の並び: ${cur.order.join(' → ')}`);
      out(formatOrderCheck(cur.check));
      return;
    }

    case 'plan': {
      const dir = projectFromFlags(flags);
      const catalog = loadCatalog(dir);
      const brief = readBrief(dir);
      if (!catalog) throw new Error('catalog.json が無い（先に reel catalog）');
      if (!brief) throw new Error('brief.json が無い（reel new で雛形を作るか GUI の Brief で保存）');
      let existing;
      try {
        existing = readCuts(dir);
      } catch {
        existing = undefined;
      }
      const r = planCuts({catalog, brief, existing, options: {allowReuse: bool(flags, 'reuse', true), font: loadSettings().telop.font}});
      if (bool(flags, 'json')) {
        out(JSON.stringify({cuts: r.cuts, aliases: r.aliases, warnings: r.warnings, table: r.table}, null, 2));
      } else {
        const spec = FORMAT_SPECS[brief.format ?? getPersona(brief.persona).defaultFormat];
        out(`# カット表（${spec.id} ${spec.name} / ${brief.persona} / ${r.cuts.cuts.length} カット / ${totalSec(r.cuts).toFixed(1)} 秒 / テロップ ${telopGroupsOf(r.cuts).length} グループ）`);
        out(r.markdown);
        if (r.aliases.length) out(`\nalias: ${r.aliases.map((a) => `${a.from} → ${a.to}`).join(', ')}`);
        for (const w of r.warnings) out(`W ${w.code} ${w.message}`);
      }
      if (bool(flags, 'write')) {
        writeCuts(dir, r.cuts);
        const done = bool(flags, 'copy', true) ? applyAliases(dir, r.cuts) : [];
        if (done.length) writeCuts(dir, r.cuts);
        err(`cuts.json に書き込み（alias コピー ${done.length}）。次: {{…}} を埋めて reel validate`);
      } else err('（--write で cuts.json に書き込む）');
      return;
    }

    case 'validate': {
      const dir = projectFromFlags(flags);
      const r = validateProject(dir, {strictProxy: bool(flags, 'strict-proxy')});
      if (bool(flags, 'json')) out(JSON.stringify(r, null, 2));
      else out(formatValidation(r));
      process.exitCode = r.ok ? 0 : 1;
      return;
    }

    case 'table': {
      const dir = projectFromFlags(flags);
      const cuts = readCuts(dir);
      const slots = new Map((cuts.meta?.slots ?? []).map((s) => [s.cutId, s]));
      out('| No | 区間 | 役割 | src | IN | OUT | 尺 | rate | テロップ | 向き |');
      out('|---|---|---|---|---|---|---|---|---|---|');
      cuts.cuts.forEach((c, i) => {
        const s = c.id ? slots.get(c.id) : undefined;
        const telop = c.subs?.length ? c.subs.map((x) => x.text).join(' / ') : (c.main?.text ?? '');
        out(`| ${i + 1} | ${s?.segment ?? ''} | ${s?.role ?? ''} | ${c.src} | ${c.inSec} | ${c.outSec} | ${cutDurationSec(c).toFixed(2)} | ${c.playbackRate ?? ''} | ${c.badge ? `[${c.badge}] ` : ''}${telop} | ${c.main?.orientation ?? (c.subs?.length ? 'subs' : '')} |`);
      });
      out(`\n合計 ${totalSec(cuts).toFixed(2)} 秒 / ${cuts.cuts.length} カット / テロップ ${telopGroupsOf(cuts).length} グループ`);
      return;
    }

    case 'aliases': {
      const dir = projectFromFlags(flags);
      const cuts = readCuts(dir);
      const pend = pendingAliases(dir, cuts);
      const done = applyAliases(dir, cuts);
      if (done.length || pend.length) writeCuts(dir, cuts);
      out(`alias 適用 ${done.length} 件（未適用だった ${pend.length} 件）`);
      return;
    }

    case 'trial': {
      const dir = projectFromFlags(flags);
      if (!readHooks(dir)) throw new Error('hooks.json が無い（フック候補を書いてください。GUI の「トライアル（フック差し替え）」でも作れます）');
      const idsArg = str(flags, 'ids');
      try {
        const r = await runTrial(dir, {
          ids: idsArg ? idsArg.split(',').map((x) => x.trim()).filter(Boolean) : undefined,
          deliver: bool(flags, 'deliver', true),
          draft: bool(flags, 'draft'),
          gl: str(flags, 'gl'),
          force: bool(flags, 'force'),
          allowErrors: bool(flags, 'force-errors'),
          onLine: (l) => err(l),
        });
        for (const it of r.items) out(`${it.id}	${it.durationSec.toFixed(2)}s	${it.deliveredAs ?? it.outRel}${it.captionAs ? `	${it.captionAs}` : ''}`);
        if (bool(flags, 'deliver', true) && !bool(flags, 'draft')) {
          out('\n投稿の運用ルール:');
          for (const rule of TRIAL_POSTING_RULES) out(`  ・${rule}`);
        }
      } catch (e) {
        if (e instanceof PreflightError) {
          err(e.message);
          err('（並びやテロップを自分で決めていて、検証の意見で止められたくない場合は --force-errors）');
          process.exitCode = 2;
          return;
        }
        throw e;
      }
      return;
    }

    // 勝ちパターンの二次活用：締めだけ変えて倍速で出し直し、新しいキャプションで納品
    case 'winner': {
      const dir = projectFromFlags(flags);
      const captionFile = str(flags, 'caption-file');
      try {
        const r = await runWinner(dir, {
          id: str(flags, 'id'),
          tailTelop: str(flags, 'tail'),
          tailNarration: str(flags, 'tail-narration'),
          caption: captionFile ? fs.readFileSync(path.resolve(captionFile), 'utf8') : undefined,
          speed: num(flags, 'speed'),
          draft: bool(flags, 'draft'),
          deliver: bool(flags, 'deliver', true),
          gl: str(flags, 'gl'),
          force: bool(flags, 'force'),
          allowErrors: bool(flags, 'force-errors'),
          model: str(flags, 'model'),
          instruction: pos.join(' ') || undefined,
          onLine: (l) => err(l),
        });
        out(`${r.key}	${r.speed}x	${r.durationSec.toFixed(2)}s	${r.deliveredAs ?? r.outRel}${r.captionAs ? `	${r.captionAs}` : ''}`);
        out(`締め: 「${r.tailTelop}」${r.tailNarration ? ` / ナレ「${r.tailNarration}」` : ''}`);
        if (r.caption) out(`\nキャプション:\n${r.caption}`);
      } catch (e) {
        if (e instanceof PreflightError) {
          err(e.message);
          err('（並びやテロップを自分で決めていて、検証の意見で止められたくない場合は --force-errors）');
          process.exitCode = 2;
          return;
        }
        throw e;
      }
      return;
    }

    // 仕上げ：案件の状態から残っている工程を決めて順に走らせる（GUI の Render「仕上げ」と同じ）
    case 'build': {
      const dir = projectFromFlags(flags);
      const {facts, steps} = buildPlan(dir);
      const stepsArg = str(flags, 'steps');
      const selected = stepsArg ? orderBuildSteps(stepsArg.split(',').map((x) => x.trim()).filter(Boolean) as BuildStepId[]) : defaultBuildSelection(steps);
      for (const st of steps) err(`  ${st.status === 'done' ? '済' : st.status === 'todo' ? (selected.includes(st.id) ? '▶' : '－') : '×'} ${st.label}  ${st.detail}`);
      if (facts.placeholders) err(`  ! テロップが ${facts.placeholders} 件未記入`);
      const issues = buildSelectionIssues(steps, selected);
      for (const i of issues) err(`  ! ${i}`);
      if (bool(flags, 'plan') || !selected.length) {
        if (!selected.length) err('走らせる工程はありません');
        return;
      }
      if (issues.length && !bool(flags, 'force')) throw new Error('選び方に問題があります（--force で無視できます）');
      err(`実行: ${selected.join(' → ')}`);
      const r = await runBuild(dir, {
        steps: selected,
        model: str(flags, 'model'),
        allowErrors: bool(flags, 'force-errors'),
        label: str(flags, 'label'),
        gl: str(flags, 'gl'),
        onLine: (l) => err(l),
      });
      out(`ran\t${r.ran.join(',')}`);
      for (const d of r.delivered ?? []) out(`delivered\t${d}`);
      return;
    }

    case 'deliver': {
      const dir = projectFromFlags(flags);
      const ready = narrationReady(dir);
      if (!ready.ok && !bool(flags, 'allow-silent')) err(`（ナレーション付きが出せません: ${ready.reason}）`);
      const r = await deliver(dir, {
        label: str(flags, 'label'),
        allowSilent: bool(flags, 'allow-silent'),
        overwrite: bool(flags, 'overwrite'),
        onLine: (l) => err(l),
      });
      for (const x of r.items) out(`${x.skipped ? '（同じ）' : ''}${x.to}`);
      return;
    }

    case 'sfx': {
      const sub = pos[0] ?? 'list';

      if (sub === 'scan') {
        await scanLibrary({onLine: (l) => out(l)});
        return;
      }

      if (sub === 'list') {
        const lib = readLibrary();
        if (!lib.sounds.length) return out('効果音がありません（sfx/ に音源を置いて reel sfx scan）');
        out('| ファイル | 表示名 | 尺 | 役割 | trim | fade | gain |');
        out('|---|---|---|---|---|---|---|');
        for (const x of lib.sounds)
          out(`| ${x.file} | ${x.label} | ${(x.durSec ?? 0).toFixed(2)}s | ${x.roles.length ? x.roles.join(',') : '（未設定）'} | ${x.defaultTrimSec ?? '-'} | ${x.defaultFadeOutSec ?? '-'} | ${x.defaultGainDb ?? '-'} |`);
        out('');
        out(`役割: ${SFX_ROLES.map((r) => `${r}=${SFX_ROLE_LABEL[r]}`).join(' / ')}`);
        return;
      }

      if (sub === 'role') {
        const file = pos[1];
        const rolesArg = pos[2];
        if (!file || rolesArg === undefined) throw new Error('reel sfx role <file> <役割をカンマ区切り。- で解除> [--trim s] [--fade s] [--gain dB] [--label 名]');
        const lib = readLibrary();
        const sound = lib.sounds.find((x) => x.file === file || x.label === file);
        if (!sound) throw new Error(`ライブラリにありません: ${file}（reel sfx list で確認）`);
        if (rolesArg !== '-') {
          const roles = rolesArg.split(',').map((r) => r.trim()).filter(Boolean);
          const bad = roles.filter((r) => !(SFX_ROLES as readonly string[]).includes(r));
          if (bad.length) throw new Error(`知らない役割: ${bad.join(', ')}（使えるのは ${SFX_ROLES.join(' / ')}）`);
          sound.roles = roles as SfxRole[];
        } else sound.roles = [];
        const trim = num(flags, 'trim');
        const fade = num(flags, 'fade');
        const gain = num(flags, 'gain');
        const label = str(flags, 'label');
        if (trim !== undefined) sound.defaultTrimSec = trim;
        if (fade !== undefined) sound.defaultFadeOutSec = fade;
        if (gain !== undefined) sound.defaultGainDb = gain;
        if (label) sound.label = label;
        if (str(flags, 'source')) sound.source = str(flags, 'source');
        writeLibrary(lib);
        out(`${sound.label}: 役割 ${sound.roles.length ? sound.roles.join(',') : '（なし）'} / 尺 ${(sound.durSec ?? 0).toFixed(2)}s → 頭 ${sound.defaultTrimSec ?? '全部'}s / fade ${sound.defaultFadeOutSec ?? 0}s / ${sound.defaultGainDb ?? 0}dB`);
        return;
      }

      if (sub === 'auto') {
        const dir = projectFromFlags(flags);
        const exclude = (str(flags, 'exclude') ?? '').split(',').map((x) => x.trim()).filter(Boolean) as SfxRole[];
        const r = await autoPlaceSfx(dir, {
          max: num(flags, 'max'),
          minGapSec: num(flags, 'gap'),
          exclude: exclude.length ? exclude : undefined,
          knowledge: str(flags, 'knowledge'),
          write: !bool(flags, 'dry'),
          onLine: (l) => out(l),
        });
        if (bool(flags, 'dry')) out('（--dry なので narration.json は書いていません）');
        return;
      }

      err('reel sfx scan | reel sfx list | reel sfx role <file> <役割> | reel sfx auto --project P');
      process.exitCode = 1;
      return;
    }

    case 'tts': {
      const dir = projectFromFlags(flags);
      const only = str(flags, 'id');
      const r = await generateTts(dir, {force: bool(flags, 'force'), ids: typeof only === 'string' ? only.split(',').map((x) => x.trim()).filter(Boolean) : undefined, onLine: (l) => err(l)});
      out(`音声生成 ${r.made.length} 本 / ${r.chars} 文字（model ${r.modelId}）`);
      for (const id of r.made) out(`  ${id}.wav`);
      return;
    }

    case 'fit': {
      const dir = projectFromFlags(flags);
      const r = await fitProject(dir, {
        write: !bool(flags, 'dry'),
        minCutSec: num(flags, 'min'),
        maxCutSec: num(flags, 'max'),
        leadSec: num(flags, 'lead'),
        tailSec: num(flags, 'tail'),
        estimate: bool(flags, 'estimate'),
        onLine: (l) => err(l),
      });
      if (bool(flags, 'json')) out(JSON.stringify({blocks: r.blocks, before: r.before, after: r.after, notes: r.notes, written: r.written, validation: r.validation, narrationIssues: r.narrationIssues}, null, 2));
      else out(`${r.written ? '書き込み' : '見るだけ'}: ${r.before.cutCount} カット / ${r.before.totalSec.toFixed(2)}s → ${r.after.cutCount} カット / ${r.after.totalSec.toFixed(2)}s（平均 ${r.after.avgCutSec.toFixed(2)}s）`);
      process.exitCode = r.validation.ok ? 0 : 1;
      return;
    }

    case 'sync': {
      const dir = projectFromFlags(flags);
      const diff = engineDiff(dir);
      if (bool(flags, 'check') || !diff.stale) {
        out(diff.stale ? `STALE: ${diff.files.filter((f) => f.status !== 'ok').map((f) => `${f.file}(${f.status})`).join(', ')}` : 'エンジンはマスターと一致');
        return;
      }
      const r = syncEngine(dir);
      out(`同期: ${r.synced.join(', ')}（旧版は .studio/backups/engine-*/）`);
      return;
    }

    case 'draft':
    case 'render': {
      const dir = projectFromFlags(flags);
      try {
        const r = await renderProject({
          projectDir: dir,
          draft: cmd === 'draft',
          out: str(flags, 'out'),
          gl: str(flags, 'gl'),
          concurrency: num(flags, 'concurrency'),
          crf: num(flags, 'crf'),
          cacheBytes: parseBytes(str(flags, 'cache-size')),
          retries: num(flags, 'retries'),
          force: bool(flags, 'force'),
          allowErrors: bool(flags, 'force-errors'),
          noSync: flags.sync === false,
          strictProxy: bool(flags, 'strict-proxy'),
          props: str(flags, 'props'),
          zoomPreset: str(flags, 'zoom-preset'),
          zoomConfig: str(flags, 'zoom-config'),
          onLine: (l) => err(l),
        });
        out(`OK ${r.outPath} (${(r.sizeBytes / 1024 / 1024).toFixed(1)} MB, ${r.frames}f / 期待 ${r.expectedFrames}f, ${r.durationSec.toFixed(2)}s, ${r.attempts} 回目で成功)`);
        if (r.qcTile) out(`QC: ${r.qcTile}`);
        if (r.thumbnail) out(`サムネイル: ${r.thumbnail}`);
        for (const w of r.warnings) out(`W ${w}`);
      } catch (e) {
        if (e instanceof PreflightError) {
          err(e.message);
          err('（並びやテロップを自分で決めていて、検証の意見で止められたくない場合は --force-errors）');
          process.exitCode = 2;
          return;
        }
        throw e;
      }
      return;
    }

    case 'still': {
      const dir = projectFromFlags(flags);
      const r = await renderStill(dir, {cut: num(flags, 'cut'), frame: num(flags, 'frame'), offsetSec: num(flags, 'offset'), out: str(flags, 'out'), gl: str(flags, 'gl'), onLine: (l) => err(l)});
      out(`OK ${r.out} (frame ${r.frame})`);
      return;
    }

    case 'thumbnail': {
      const dir = projectFromFlags(flags);
      const r = await renderThumbnail(dir, {out: str(flags, 'out'), gl: str(flags, 'gl'), onLine: (l) => err(l)});
      out(`OK ${r.out}`);
      return;
    }

    // 顔モザイク（deface）
    case 'mosaic': {
      const sub = pos[0] ?? 'status';
      if (sub === 'status') {
        const st = await mosaicStatus({refresh: true});
        out(`python   ${st.python}（${st.source}）${st.pythonVersion ? ` / Python ${st.pythonVersion}` : ''}`);
        out(`deface   ${st.deface ?? '未導入'}${st.onnxruntime ? ` / onnxruntime ${st.onnxruntime}（${st.providers.join(', ')}）` : ''}`);
        out(`状態     ${st.ok ? 'OK' : 'NG'} — ${st.message}`);
        out(`venv     ${st.venvDir}`);
        if (!st.ok) process.exitCode = 1;
        return;
      }
      if (sub === 'setup') {
        const r = await setupMosaic({gpu: bool(flags, 'gpu'), basePython: str(flags, 'python'), onLine: (l) => err(l)});
        out(`OK ${r.venvDir} — ${r.status.message}`);
        return;
      }
      const dir = projectFromFlags(flags);
      const catalog = loadCatalog(dir);
      if (!catalog) throw new Error('catalog.json が無い（先に reel catalog）');
      if (sub === 'list') {
        for (const c of catalog.clips) {
          const m = c.mosaic;
          out(`${c.id}	${c.tags?.kind ?? '未タグ'}	${mosaicLabel(m)}${m?.applied ? `	${spansText(m.spans)}` : ''}	${c.original}`);
        }
        return;
      }
      const idsArg = str(flags, 'ids');
      const kindsArg = str(flags, 'kinds');
      let ids: string[];
      if (idsArg) ids = idsArg.split(',').map((x) => x.trim()).filter(Boolean);
      else if (kindsArg) {
        const kinds = kindsArg.split(',').map((k) => ClipKindSchema.parse(k.trim()));
        ids = catalog.clips.filter((c) => c.tags && kinds.includes(c.tags.kind)).map((c) => c.id);
      } else if (bool(flags, 'all')) ids = catalog.clips.filter((c) => sub !== 'revert' || c.mosaic).map((c) => c.id);
      else throw new Error('--ids 01,02 / --kinds person,interior / --all のどれかで対象を指定してください');
      if (!ids.length) throw new Error('対象のクリップがありません');
      if (sub === 'revert') {
        const r = await revertMosaic(dir, {ids, onLine: (l) => err(l)});
        for (const it of r.items) out(`${it.id}	${it.result}${it.message ? `	${it.message}` : ''}`);
        return;
      }
      if (sub !== 'apply') throw new Error(`不明なサブコマンド: mosaic ${sub}（status / setup / list / apply / revert）`);
      const r = await applyMosaic(dir, {
        ids,
        params: {threshold: num(flags, 'threshold'), style: str(flags, 'style') as 'blur' | 'mosaic' | undefined, blur: num(flags, 'blur'), cells: num(flags, 'cells'), maskScale: num(flags, 'mask-scale'), detectShort: num(flags, 'detect-short'), detectEvery: num(flags, 'detect-every'), holdSec: num(flags, 'hold-sec')},
        onLine: (l) => err(l),
      });
      for (const it of r.items) out(`${it.id}	${it.result}${it.faceSec !== undefined ? `	顔 ${it.faceSec} 秒・最大 ${it.maxFaces} 人` : ''}${it.message ? `	${it.message}` : ''}`);
      if (r.items.some((i) => i.result === 'failed')) process.exitCode = 1;
      return;
    }

    default:
      err(`不明なコマンド: ${cmd}`);
      help();
      process.exitCode = 1;
  }
}

main().catch((e) => {
  if (e instanceof PlanError) err(`PLAN ${e.code}: ${e.message}`);
  else err(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
