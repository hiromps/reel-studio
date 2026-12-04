// Reel Studio server（express :4310）。API + SSE + 静的配信。dist/ があれば GUI も配信する。
import express from 'express';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {studioConfig} from '../studio.config';
import {engineDiff, listProjects} from '../core/project';
import {exec} from '../core/exec';
import {pickFolder} from '../core/pick-folder';
import {fixedMaterials, inspectMaterialsFolder, recentMaterialsFolders} from '../core/materials-folders';
import {ttsAvailable} from '../core/tts';
import {instagramMcpAvailable} from '../core/instagram-mcp';
import {claudeAvailable} from '../core/agent';
import {codexAvailable, codexLoggedIn} from '../core/codex';
import {agentProvider, deepseekApiKey, loadSettings, settingsDir, settingsProblem} from '../core/settings';
import {agentStatusOf} from '../shared/schema/settings';
import {listFonts} from '../core/fonts';
import {JOB_TYPES} from './jobs';
import {projectsRouter} from './routes/projects';
import {filesRouter} from './routes/files';
import {reelCutsRouter} from './routes/reel-cuts';
import {planRouter} from './routes/plan';
import {captionRouter} from './routes/caption';
import {sfxRouter} from './routes/sfx';
import {hooksRouter} from './routes/hooks';
import {scriptRouter} from './routes/script';
import {referenceRouter} from './routes/reference';
import {clipboardRouter} from './routes/clipboard';
import {narrationLibraryRouter} from './routes/narration-library';
import {narrationRecordingRouter} from './routes/narration-recording';
import {libraryRouter} from './routes/library';
import {videoStylesRouter} from './routes/video-styles';
import {knowledgeRouter} from './routes/knowledge';
import {ttsRouter} from './routes/tts';
import {framesRouter} from './routes/frames';
import {buildRouter} from './routes/build';
import {jobsRouter, eventsHandler} from './routes/jobs';
import {mediaRouter} from './routes/media';
import {uploadsRouter} from './routes/uploads';
import {settingsRouter} from './routes/settings';
import {modalRouter} from './routes/modal';
import {detectLocalGpu} from '../core/local-gpu';
import {fontsRouter} from './routes/fonts';
import {versionRouter} from './routes/version';
import {personasRouter} from './routes/personas';
import {loadPersonasFromDisk, personasProblem} from '../core/personas-store';
import {listPersonas} from '../shared/personas';
import {scriptSkillCatalog} from '../shared/script-skill';
import {state} from './state';
import {judgeAccess} from './access';
import {loadEmotionTags} from '../core/emotion-tags';
import {watchProject} from './watch';
import {resolveProjectDir} from '../core/project';
import {apiKeyBlocked, bearerOf} from '../shared/mcp/api-key';
import {mcpMethodNotAllowed, mcpPostHandler} from '../shared/mcp/express';
import {matchesLocalApiKey, recordMcpUrl} from '../core/mcp-key';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();

// 人格は起動時に 1 回読む（無ければ同梱のサンプルで seed）。以後は Settings の保存で更新される
loadPersonasFromDisk();

// ── 「起動後にコードが変わった」検知 ────────────────────────────
// 画面（dist）はリクエストのたびに読み直されるのに対し、サーバーは起動時のコードで固まる。
// format-specs や validate の規則を直しても再起動するまで効かず、GUI からは見分けが付かないので、
// ソースの最終更新が起動時刻より新しければ GUI に警告を出させる。
const startedAtMs = Date.now();
const WATCHED_DIRS = ['shared', 'core', 'server'].map((d) => path.resolve(here, '..', d));

const newestMtimeMs = (p: string): number => {
  let newest = 0;
  const walk = (target: string) => {
    let st: fs.Stats;
    try {
      st = fs.statSync(target);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      for (const e of fs.readdirSync(target)) walk(path.join(target, e));
      return;
    }
    if (st.mtimeMs > newest) newest = st.mtimeMs;
  };
  walk(p);
  return newest;
};

const sourceMtimeMs = (): number => Math.max(...WATCHED_DIRS.map(newestMtimeMs), newestMtimeMs(path.resolve(here, '..', 'studio.config.ts')));

// 誰を通すかの判定は server/access.ts（いつもの口と、Tailscale 経由のスマホ用の口）。
// スマホ用の口のポート。開かないときは null。待ち受けを始める前に入れる（始めた直後の 1 件目から判定に使うため）
let remotePort: number | null = null;
let remoteLogins: string[] = [];
//
// 外部の AI やスクリプトは API キー（Authorization: Bearer <キー>。core/mcp-key.ts）で入る。キーが合っていれば
// 下の 2 つの確認は要らない（キーそのものが本人の証明）。ただし設定の変更など一部の口はキーでは通さない。
app.use((req, res, next) => {
  const bearer = bearerOf(req.headers.authorization);
  if (bearer && matchesLocalApiKey(bearer)) {
    const blocked = apiKeyBlocked(req.path);
    if (blocked) return res.status(403).json({error: blocked});
    res.locals.viaApiKey = true;
    return next();
  }
  const access = judgeAccess({method: req.method, headers: req.headers, localPort: req.socket.localPort, remotePort, remoteLogins, desktopToken: process.env.REEL_STUDIO_DESKTOP_TOKEN});
  if (!access.ok) return res.status(403).json({error: access.error});
  next();
});

app.use(express.json({limit: '30mb'}));

// ── MCP（外部の AI から Reel Studio を操作する口。docs/mcp.md） ─────────────
// 中のツールは下の REST API を自分宛てに呼ぶだけ。呼んできた人の API キーをそのまま付けて渡す。
app.post(
  '/mcp',
  (_req, res, next) => (res.locals.viaApiKey ? next() : res.status(401).set('WWW-Authenticate', 'Bearer').json({error: 'API キーが必要です（Authorization: Bearer <キー>。キーは `reel mcp info` で確認できます）'})),
  mcpPostHandler({
    baseUrl: (req) => `http://127.0.0.1:${req.socket.localPort}`,
    headers: (req) => ({Authorization: req.headers.authorization ?? ''}),
  }),
);
app.all('/mcp', mcpMethodNotAllowed);
app.get('/api/emotion-tags', (_req, res) => {res.setHeader('Cache-Control', 'no-store'); res.json(loadEmotionTags());});

app.get('/api/health', async (_req, res) => {
  const ver = async (cmd: string) => {
    try {
      const r = await exec(cmd, ['-version']);
      return r.stdout.split(/\r?\n/)[0] ?? '';
    } catch {
      return null;
    }
  };
  res.json({ok: true, node: process.version, ffmpeg: await ver('ffmpeg'), ffprobe: await ver('ffprobe'), freeMemMB: Math.round(os.freemem() / 1024 / 1024), totalMemMB: Math.round(os.totalmem() / 1024 / 1024)});
});

app.get('/api/config', async (_req, res) => {
  res.json({
    renderDevice: await detectLocalGpu(),
    dataRoot: studioConfig.dataRoot,
    workDir: studioConfig.workDir,
    uploadsRoot: studioConfig.uploadsRoot,
    outputsDir: studioConfig.outputsDir,
    sfxDir: studioConfig.sfxDir,
    fixedMaterialsDir: studioConfig.fixedMaterialsDir,
    templateDir: studioConfig.templateDir,
    settingsDir: settingsDir(),
    settingsProblem: settingsProblem(),
    personasProblem: personasProblem(),
    personas: listPersonas().length,
    port: studioConfig.port,
    // 画面（dist）はリクエストのたびに読み直されるのに対し、この一覧は起動時に固まる。
    // 新しいボタンが出ているのにジョブが弾かれる＝サーバーが古いプロセス、を GUI 側で検知させる
    jobTypes: [...JOB_TYPES],
    // true = 起動後にソースが変わっている＝このプロセスは古い規則で動いている
    stale: sourceMtimeMs() > startedAtMs,
    // 音声生成（Fish Audio）が使えるか。鍵そのものは返さない
    tts: ttsAvailable(),
    // 店舗情報の裏取りで Instagram を Smartgram MCP 経由で読めるか（鍵の有無だけ）
    instagramMcp: instagramMcpAvailable(),
    // 裏で走らせる claude が見つかっているか
    claude: claudeAvailable(),
    // いま AI がどこに繋がっているか（Claude / DeepSeek とモデル）。画面上部に常に出す。鍵そのものは返さない
    agent: agentStatusOf(agentProvider(), studioConfig.agent.model, {claude: claudeAvailable(), codex: codexAvailable(), codexLoggedIn: agentProvider() === 'codex' ? await codexLoggedIn() : undefined, deepseekKey: !!deepseekApiKey()}),
    // 取り込み済みの自前フォントと、新しく作る動画で使う既定（Timeline のフォント選択が使う）
    fonts: listFonts(),
    scriptSkills: scriptSkillCatalog(loadSettings()),
    telopFont: loadSettings().telop.font ?? null,
    startedAt: new Date(startedAtMs).toISOString(),
    uploadsFolders: fs.existsSync(studioConfig.uploadsRoot) ? fs.readdirSync(studioConfig.uploadsRoot).filter((d) => fs.statSync(path.join(studioConfig.uploadsRoot, d)).isDirectory()) : [],
  });
});

/** エクスプローラーのフォルダ選択ダイアログ（同時に 1 つだけ開く） */
let picking = false;
app.post('/api/pick-folder', async (req, res) => {
  if (picking) return res.status(409).json({error: 'フォルダ選択ダイアログを既に開いています。開いているダイアログで選ぶかキャンセルしてください（他のウィンドウの後ろに隠れていることがあります）'});
  picking = true;
  try {
    const initial = typeof req.body?.initial === 'string' && req.body.initial ? req.body.initial : studioConfig.uploadsRoot;
    const r = await pickFolder(initial, undefined, req.body?.purpose === 'save-clips');
    res.json(r);
  } catch (e) {
    res.status(500).json({error: (e as Error).message});
  } finally {
    picking = false;
  }
});

// 素材フォルダの下調べ（読むだけ）。案件一覧の「素材フォルダから案件を作る」と Materials の「最近使ったフォルダ」が使う
app.get('/api/materials-folders', (_req, res) => {
  res.json(recentMaterialsFolders());
});
app.post('/api/materials-folders/inspect', (req, res) => {
  try {
    res.json(inspectMaterialsFolder(typeof req.body?.dir === 'string' ? req.body.dir : ''));
  } catch (e) {
    res.status(400).json({error: (e as Error).message});
  }
});

// 固定素材フォルダ（毎回の案件に入れるロゴ・外観など）。無ければ作ってから中身を返す
app.get('/api/fixed-materials', (_req, res) => {
  try {
    res.json(fixedMaterials());
  } catch (e) {
    res.status(500).json({error: (e as Error).message});
  }
});
/** 固定素材フォルダをエクスプローラー（Finder）で開く。動画を入れてもらうため */
app.post('/api/fixed-materials/open', (_req, res) => {
  try {
    const {dir} = fixedMaterials();
    const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    // explorer.exe は成功しても終了コード 1 を返すことがあるので、結果は待たない
    spawn(cmd, [dir], {detached: true, stdio: 'ignore'}).on('error', () => {}).unref();
    res.json({dir});
  } catch (e) {
    res.status(500).json({error: (e as Error).message});
  }
});

app.use('/api/projects', projectsRouter);
app.use('/api/projects/:slug/files', filesRouter);
app.use('/api/projects/:slug', reelCutsRouter);
app.use('/api/projects/:slug', planRouter);
app.use('/api/projects/:slug', captionRouter);
app.use('/api/projects/:slug', hooksRouter);
app.use('/api/projects/:slug', scriptRouter);
app.use('/api/projects/:slug', referenceRouter);
app.use('/api/projects/:slug', clipboardRouter);
app.use('/api/projects/:slug', narrationRecordingRouter);
app.use('/api/projects/:slug', framesRouter);
app.use('/api/projects/:slug', buildRouter);
app.use('/api/sfx', sfxRouter);
app.use('/api/reference-library', libraryRouter);
app.use('/api/video-styles', videoStylesRouter);
app.use('/api/knowledge', knowledgeRouter);
app.use('/api/narration-library', narrationLibraryRouter);
app.use('/api/tts', ttsRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/modal', modalRouter);
app.use('/api/fonts', fontsRouter);
app.use('/api/uploads', uploadsRouter);
app.use('/api/version', versionRouter);
app.use('/api/personas', personasRouter);
app.use('/api/jobs', jobsRouter);
app.get('/events', eventsHandler);
app.use(mediaRouter);

// 本番：dist/ を配信
const dist = path.join(here, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api|events|uploads|fonts|studio|out|qc|p\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // work/ の外を指す slug は「サーバーの不具合」ではなく要求の誤り
  res.status(/案件名が不正です/.test(err.message) ? 400 : 500).json({error: err.message});
});

const host = process.env.REEL_STUDIO_HOST ?? '127.0.0.1';
const port = Number(process.env.REEL_STUDIO_PORT ?? studioConfig.port);

// 起動時：最新の案件を active にする
const initial = process.env.REEL_STUDIO_PROJECT ?? listProjects()[0]?.slug ?? null;
if (initial) {
  state.activeSlug = initial;
  watchProject(resolveProjectDir(initial));
}

const listener = app.listen(port, host, () => {
  const address = listener.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  console.log(`Reel Studio server: http://${host}:${boundPort}  active=${state.activeSlug ?? '(none)'}  engine=${state.activeSlug ? (engineDiff(resolveProjectDir(state.activeSlug)).stale ? 'STALE' : 'ok') : '-'}`);
  // `reel mcp`（stdio）と `reel mcp info` が、動いているサーバーを見つけられるように控える（ポートは起動ごとに変わりうる）
  try {
    recordMcpUrl(`http://127.0.0.1:${boundPort}`);
  } catch (e) {
    console.warn(`MCP の接続先を控えられませんでした: ${(e as Error).message}`);
  }
  process.send?.({type: 'reel-ready', port: boundPort});
  openRemoteDoor(boundPort);
});

/**
 * スマホ用の口（docs/remote.md）。`tailscale serve` の転送先として、決まったポートを 127.0.0.1 にだけ開く。
 * 設定は起動時に 1 回読む（変えたら起動し直す）。開けなくても本体は動かし続ける。
 */
function openRemoteDoor(mainPort: number): void {
  const remote = loadSettings().remote;
  if (!remote.enabled) return;
  if (!remote.logins.length) return console.warn('スマホ用の口: 許可する Tailscale のログイン名が未設定なので開きません（node scripts/set-remote.mjs）');
  if (remote.port === mainPort) return console.warn(`スマホ用の口: ポート ${remote.port} は本体と同じなので開きません。別のポートにしてください`);
  remoteLogins = [...remote.logins];
  remotePort = remote.port;
  app
    .listen(remote.port, '127.0.0.1', () => console.log(`スマホ用の口: http://127.0.0.1:${remote.port}（tailscale serve の転送先。許可: ${remoteLogins.join(', ')}）`))
    .on('error', (e) => console.warn(`スマホ用の口を開けませんでした（ポート ${remote.port}）: ${e.message}`));
}
