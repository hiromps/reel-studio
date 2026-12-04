# Reel Studio

グルメ動画用の共通データ基盤: [編集・台本・音声をつなぐカット配列JSON](docs/oc-eat-cuts.md)（JSON設定・取り込みCLI・保存API）。

ナレーション音声ごとに [固定感情タグ](docs/emotion-tags.md) を選び、その感情で1本だけ再生成できます。共通カット案件では一括適用・聞き比べも利用できます。縦書きテロップ内の半角数字は自動で横並びになります。

一般利用者向けのWindows版は **`Reel-Studio-0.4.17-Setup.exe`** でインストールできます。デスクトップ・スタートメニューの「Reel Studio」から専用ウィンドウで起動します。Node.js・Remotion・FFmpeg・書き出し用ブラウザは同梱され、利用者のnpm操作は不要です。配布版の作成、更新、利用条件は [Electron版の手順](docs/desktop.md) を参照してください。

Modalは、Reel Studioで編集した動画のMP4書き出しと軽量プレビュー作成に使用します。画像・動画をAIで新規生成する機能は提供しません。

対応するローカルGPUを実エンコードで検証し、PCでの動画書き出しに優先使用します。書き出し先は「自動」「PC」「Modalクラウド」から手動でも選べます。Web/PWAのPCなしで使える機能の案内は、×で非表示、右上の「使い方」から再表示できます。

**Modalクラウド書き出し**：書き出し画面で「Modalクラウド」を選ぶと、端末のGPUを使わずに完成MP4を作れます。Web/PWAの素材画面ではスマホから動画を転送し、軽量プレビューで編集できます。素材の転送とGPU処理はそれぞれ明示的に許可して実行します。[利用手順と制限](docs/modal-cloud-gpu.md#通常動画のクラウド書き出し0414)。

ソースから使う場合は、ZIPを展開して「Reel Studio セットアップ.cmd」を実行してください。[開発用セットアップ](docs/setup.md)も用意しています。

**Reel Studio** is a local GUI + CLI that turns raw footage from a restaurant visit into a
9:16 short reel (Instagram Reels / TikTok / YouTube Shorts): it catalogs the clips, plans the
cut order from a set of proven formats, writes the telops and the narration script with
Claude Code, synthesizes the voice with Fish Audio, renders with Remotion, mixes, and drops a
deliverable (video + caption) into an `outputs/` folder.

Local processing runs on your machine; optional Modal rendering uploads only the selected project's media after confirmation. Your API key and your "personas" (voice, tone, caption style)
live in `~/.reel-studio/`, outside the repository. Modal credentials are encrypted separately.

- **Requirements**: Node.js 22+, `ffmpeg` / `ffprobe` with libsoxr (Windows setup installs missing tools),
  [Claude Code](https://claude.com/claude-code) installed and logged in (`claude` on PATH),
  optionally a [Fish Audio](https://fish.audio/) API key for narration audio, and optionally
  Python 3.10+ for automatic face mosaic ([deface](https://github.com/ORB-HD/deface); installed from the Settings tab).
- **Quick start**

  ```bash
  git clone https://github.com/hiromps/reel-studio.git
  cd reel-studio
  npm run setup
  npm start          # builds the GUI once, starts the server on :4310, opens the browser
  ```

  Then open the **Settings** tab (Ctrl+6): pick a data folder, paste your Fish Audio key,
  check that `claude` is detected, and give a persona a voice. The UI is in Japanese.
- **Issues / contributing**: see [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
- **License**: MIT. Remotion (the renderer) has its own license: free for individuals and
  companies of up to three people, otherwise a company license is required — see
  [remotion.dev/license](https://www.remotion.dev/license).

---

## これは何

飲食店で撮った素材動画から、縦型 9:16 のショート動画（リール）を仕上げるためのローカルツールです。
ブラウザで動く GUI と、同じ処理を叩ける CLI（`bin/reel`）があります。

```
素材フォルダ ──カタログ化──▶ 素材ごとの長さ・サムネイル・プロキシ（4K/HEVC → H.264）
                              │ Claude Code がサムネイルを見てタグを付ける
brief（意図）──構成プラン──▶ 型（F0〜F7）どおりのカット順と役割
台本 ──台本から組み立て──▶ cuts + ナレーション原稿
                              │ Timeline で並び・尺・テロップ・ナレーション・効果音を 1 画面で調整
検証 E ゼロ ──仕上げ──▶ 音声生成（Fish Audio）→ レンダー（Remotion）→ 合成 → outputs/ に納品
```

AI に任せる工程（タグ付け・並べ替え・テロップ・ナレーション原稿・キャプション・店舗情報の裏取り）は、
**ローカルにインストールされた Claude Code（`claude` コマンド）を裏で走らせて**行います。
API キーは要りません。ログイン済みの Claude Code がそのまま使われます（実行のたびに利用枠を消費します）。

## 必要なもの

| もの | 用途 | 確認 |
|---|---|---|
| Node.js 22 以上（新規導入は24 LTS） | 本体・npm | セットアップ.cmdで自動導入 |
| ffmpeg / ffprobe（PATH に通っていること） | 素材の解析・サムネイル・プロキシ・合成 | `ffmpeg -version` |
| Claude Code（`claude` が PATH にあり、ログイン済み） | タグ付け・テロップ・原稿・キャプション | `claude --version` |
| Fish Audio の API キー（任意） | ナレーション音声の生成 | Settings の「接続テスト」 |
| Smartgram の MCP 用 API キー（任意） | 店舗情報の裏取りで店の公式 Instagram を読む（ログイン壁を回避） | Settings の「Instagram の情報取得」 |
| Python 3.10 以上（任意） | 素材の顔モザイク（[deface](https://github.com/ORB-HD/deface) を専用の venv に入れる） | Settings の「顔モザイク（deface）」 |

Windows 11 で開発・運用しています。macOS / Linux でも動く作りですが、フォルダ選択ダイアログ（Settings・Materials の「フォルダを選ぶ」）は Windows 専用で、他 OS ではパスを手で入力してください。

## はじめかた

```bash
git clone https://github.com/hiromps/reel-studio.git
cd reel-studio
npm run setup
npm start            # 画面をビルド → サーバー（:4310）起動 → ブラウザを開く
```

Windows なら `Reel Studio.cmd` をダブルクリックしても同じです。デスクトップにショートカットを作るには
`powershell -ExecutionPolicy Bypass -File scripts\install-shortcut.ps1`。

開発時は `npm run server`（API :4310）と `npm run dev`（Vite :5173、HMR）を別々に起動します。
テストは `npm test`、型検査は `npm run typecheck`。

## 更新のしかた

新しい機能や修正は GitHub に置いています。**案件データ・設定・人格はリポジトリの外**
（`~/.reel-studio/` とデータフォルダ）にあるので、更新で失われることはありません。
何が変わったかは [CHANGELOG.md](CHANGELOG.md) にあります。

### いちばん簡単なやり方：ポップアップの「今すぐ更新」

新しい版が出ると、Reel Studio の画面に **「新しい版があります」** のポップアップが出ます（起動時と、開いている間は 1 時間ごとに確認）。
**「今すぐ更新」** を押せば、取得 → 依存パッケージの導入 → 画面のビルド → 起動し直しまで自動で進み、終わると画面が読み直されて新しい版になります。
黒い画面（Reel Studio のウィンドウ）は閉じずにそのままにしておいてください。

- **「あとで（明日また知らせる）」** を押すと、同じ版では 24 時間知らせません（もっと新しい版が出ればすぐ知らせます）
- 知らせ方は Settings（Ctrl+6）の **「版と更新」→「新しい版の知らせ方」** で選べます
  - **ポップアップで知らせる**（既定・おすすめ）
  - **このカードから手動で** — ポップアップを出さず、好きなときに「版と更新」の **「更新する」** を押す（押したあとは同じく自動で起動し直します）
- AI・レンダーなどのジョブが動いている間は起動し直しません（取得だけ済ませ、ジョブが終わってから手で起動し直すよう案内します）

### ほかのやり方（どれも同じことをします）

| | やり方 |
|---|---|
| **デスクトップ版（最新版を自動検知）** | **`Reel Studio 更新.cmd` をダブルクリック**。公開版と手元の版を比較して新版だけ適用。起動中なら閉じるまで待ち、最新版なら再インストールせず終了 |
| **GitHubからソースを更新** | `npm run update` または `Reel Studio 更新.cmd --source` → 起動し直す。未コミット変更がある場合は停止 |

更新があるときは、起動したときの黒い画面にも `! 更新があります（N 件）` と出ます。
自動で起動し直すのは `Reel Studio.cmd`・デスクトップのショートカット・`npm start` で起動しているときです
（`npm run server` で直接動かしている場合は、更新のあと手で起動し直してください）。

### 0.3.0 以前を使っている人

0.3.0 までは「更新する」のあと**手で起動し直す**必要がありました。いつもどおり一度更新して起動し直せば、次からはポップアップと自動の起動し直しが使えます。

### はじめて更新するときだけ（0.1.0 を使っている人）

0.1.0 には上の仕組みがまだ入っていません。**1 回だけ**次を実行してください。

```bash
git pull
```

そのあと `Reel Studio.cmd` で起動し直せば終わりです（依存パッケージは変わっていないので
`npm install` は要りません。画面は起動時に自動で作り直されます）。
次からは上の 3 つのやり方が使えます。

### 注意

- 手元でコードを直している場合は、先に `git stash` で退避するか、コミットしてください
  （勝手にマージせず、その旨を表示して止まります）
- zip で展開した場合は更新コマンドが使えません。`git clone` で入れ直してください
  （設定と案件データはフォルダの外なので引き継がれます）
- エンジン（テロップ描画）が変わった更新のあとは、各案件は次のレンダーで自動的に揃います

## 初期設定（Settings タブ・Ctrl+6）

最初に一度だけ。設定は `~/.reel-studio/settings.json` と `~/.reel-studio/personas.json` に保存されます
（リポジトリの外なので誤ってコミットする経路がありません。置き場は環境変数 `REEL_STUDIO_HOME` で変えられます）。

1. **データフォルダ** — 案件（`work/`）・生素材（`uploads/`）・納品（`outputs/`）・効果音（`sfx/`）を置く親フォルダ。
   空欄ならアプリ内の `data/`（gitignore 済み）。既にある素材フォルダを使いたいときは、そのフォルダを指定するか個別に上書きします。
2. **音声生成（Fish Audio）** — API キーを入れて「接続テスト」。鍵は画面には戻ってこず（末尾 4 桁だけ表示）、平文で `settings.json` に保存されます。
   Windows ではユーザープロファイルのアクセス権だけで守られる点に注意してください。環境変数 `FISH_API_KEY` があればそちらが優先されます。
   人格の既定ボイス以外に選びたいモデル（他の人の公開モデルなど）は「追加ボイス」に reference_id を登録します。
3. **AI の接続先** — Claude、DeepSeek、Codex を選びます。モデル欄は各接続先から取得した候補のプルダウンで、手入力は不要です。
   DeepSeek は API キーが必要です。Codex CLI は依存関係として同梱されますが、初回はターミナルで `npx codex login` を実行してください。
   Claude は既存の Claude Code ログインを使います。公式 API の完全なモデル一覧が必要なら、一覧取得専用の Anthropic API キーを任意で設定できます。
4. **Instagram の情報取得（Smartgram MCP）** — キャプションを書く前の「店舗情報の裏取り」で、店の公式 Instagram を
   [Smartgram](https://app.smartgram.jp/) の MCP サーバー経由で読めるようにします（任意）。MCP 用 API キーを入れて「接続テスト」。
   無ければ Web 検索だけで裏取りしますが、Instagram はログイン壁で読めないことが多く、検索スニペット頼みになります。
   鍵は Fish Audio と同じく平文で `settings.json` に保存され（画面には末尾 4 桁だけ）、環境変数 `SMARTGRAM_MCP_KEY` があればそちらが優先されます。
   「実行アカウント」は Smartgram に登録済みのアカウント名で、空なら AI が一覧から有効なものを選びます。
5. **テロップのフォント** — 自前のフォント（ttf / otf / ttc / woff / woff2）を取り込むと、テロップをそのフォントで描けます。
   置き場は `~/.reel-studio/fonts/`。ここで選んだものが**これから作る動画**の既定になり、案件ごとの変更は
   Timeline の「動画全体 → フォント」で行います（`cuts.json` の `font`）。テロップは太字前提なので **Bold / 太ゴシック・太明朝**が向いています。
   取り込まなければ同梱の Noto Serif JP Bold（SIL OFL 1.1・商用可）のままです。
   **持ち込むフォントのライセンス（商用利用・埋め込みの可否）は利用者が確認してください。**
6. **人格（persona）** — 「誰の声・文体で作るか」のまとまり。文体・締めの文言・フックの型・ボイス・話速・
   キャプションの型（markdown）をここで決めると、AI のテロップ・ナレーション・キャプションに効きます。
   同梱のサンプル 3 つ（スタンダード／発見型／カジュアル）はボイス未設定なので、**Fish Audio のボイスを入れてから**使ってください。
   自分の Claude Code スキル（`SKILL.md` と `references/hashtag-bank.md`）を型として使いたい人格は「外部のスキルフォルダ」に絶対パスを入れます。
   **AI で人格を作る** — 「人格」カードの「AI で人格を作る」に Instagram のユーザー名と動画数を入れると、Smartgram MCP で最新の投稿から
   動画をその本数だけ落として「バズ動画の型を写す」と同じ分析を 1 本ずつ行い、案件で分析済みの参考動画と投稿のキャプションも合わせて、
   文体・締めの言い回し・フックの型・キャプションの型を言語化した人格を作ります（ボイスは分からないので手で入れる。CLI は `bin/reel personas generate`）。

CLI からは `bin/reel settings show` で現在の設定（鍵はマスク）、`bin/reel personas list` で人格の一覧が見られます。
以前 Claude Code の `settings.local.json` / `.mcp.json` に鍵を置いていた場合は `bin/reel settings import-legacy --from <そのフォルダ>` で取り込めます（値は表示されません）。

**設定 →「AIの台本スキル」** では、`SKILL.md` などの UTF-8 Markdown（1ファイル128 KBまで）を選び、内容を確認して **「このスキルを追加」** で20件まで登録できます。**「AIで台本」→「この案件で使う台本スキル」** で、登録したスキル・使わない・設定の既定を選びます。選択した本文は案件の `brief.json` に保存され、登録元を変更・削除してもその案件の選択は維持されます。未指定の案件は従来どおり設定の既定を使います。AIでの台本作成と、保存した動画の型からの台本作成に適用され、使用中のスキル名は作成ボタンの近くに表示されます。今回の依頼・確定した事実を優先し、既存の台本は生成し直すまで変わりません。`references/` など別ファイルへのリンク先は取り込まれません。クラウド画面からの登録はPCワーカーの次の設定同期で適用されます。

設定画面は **AI接続と台本スキル** を基本項目として表示します。音声・話し方、店舗情報・見た目、保存先・クラウド、更新・通知は必要なときだけ開けます。選別モードの **不要・フック候補・必要** は、スクロールする映像エリアの上に固定されています。必要・不要を押すと次の素材へ進み、フック候補はその映像に目印を付けます。

## 使い方の流れ

タブを左から右へ進めば 1 本できます。画面上の「次にやること」に従ってください。

1. **Projects** — 案件（動画 1 本）を作る。同じ素材で別バージョンも作れる（素材はハードリンクで共有）。投稿し終えた案件は「投稿済み（隠す）」で一覧から外せる（消えません。いつでも戻せます）
2. **Materials** — 素材フォルダを読み込み、1 本ずつタグを付ける（AI に任せられる）。店員さんや他のお客さんの顔には「顔モザイク」をかけられる
3. **Brief** — 何を伝えるかを決めて構成を作る。画面の一番上の**「作り方の流れ」**が 6 工程の済み／いまを出し、
   構成の作り方を 3 つから 1 つ選ばせる：**台本から組み立てる**（台本がある。テロップとナレーションが一度にできる）／
   **バズ動画の型を写す**（真似したいリールがある。型を分析して同じ型の台本を書いて組み立てる。映像・音声・文言そのものは使わない。同じ動画の分析はライブラリに貯まり、名前を付けて別の案件から「ライブラリから使う」で写せる）／
   **プラン（型に流し込む）**（どちらも無い。人格の型どおりに並べ、テロップは Timeline で「Claude に頼む」）。選んだ作り方のカードだけが開き、残りは畳まれる。
   「人格「〜」がどこに効くか」を開くと、文体・締め・フックの型・キャプションの型・ボイスがどの工程に効くかが見える
4. **Timeline** — 映像・テロップ・ナレーション・効果音を 1 つのタイムラインで整えて検証する。
   音声を作ったあとは「ナレーション音声に尺を合わせる」で、映像を音声の長さに揃えて 0.75〜0.8 秒のカットに刻み直せる
5. **Render** — 「仕上げ」で原稿 → 音声 → レンダー → 合成 → 納品まで一気に。声の設定・効果音・キャプション・トライアルもここ
6. **Settings** — 上記の初期設定

各案件は `work/<slug>-reel/` に Remotion プロジェクトとして作られ、`catalog.json`（素材）・`brief.json`（意図）・
`cuts.json`（構成とテロップ）・`narration.json`（ナレーション）の 4 つのファイルが正です。
参考動画の型を写した案件には `reference.json`（分析結果）も入ります（動画そのものは `.studio/reference/` に置かれ、公開されません）。
詳しい操作・CLI・設計は [docs/guide.md](docs/guide.md) にあります。

## 環境変数

すべて任意。設定ファイルより優先されます。

| 変数 | 意味 |
|---|---|
| `REEL_STUDIO_HOME` | 設定の置き場（既定 `~/.reel-studio`） |
| `REEL_STUDIO_DATA_ROOT` | データフォルダ（`work/ uploads/ outputs/ sfx/` の親） |
| `REEL_STUDIO_WORK_DIR` / `REEL_STUDIO_UPLOADS_ROOT` / `REEL_STUDIO_OUTPUTS_DIR` / `REEL_SFX_DIR` | 個別のフォルダ |
| `FISH_API_KEY` / `FISH_MODEL_ID` | Fish Audio の鍵とモデル（既定 `s2.1-pro-free`） |
| `REEL_STUDIO_CLAUDE_BIN` | `claude` 実行ファイルの場所 |
| `REEL_STUDIO_AGENT_MODEL` | AI の既定モデル |
| `REEL_STUDIO_AGENT_PROVIDER` | AI の接続先（`claude` / `deepseek` / `codex`） |
| `DEEPSEEK_API_KEY` | 接続先が DeepSeek のときの API キー |
| `ANTHROPIC_API_KEY` | Claude の公式モデル一覧取得用（任意。CLI の認証にも影響するため、一覧専用なら Settings の入力欄を使う） |
| `REEL_STUDIO_CODEX_BIN` | Codex CLI の実行ファイル（任意。通常は同梱版を使う） |
| `REEL_STUDIO_MOSAIC_PYTHON` | 顔モザイク（deface）に使う python |
| `REEL_STUDIO_PORT` / `REEL_STUDIO_HOST` | サーバーのポート（既定 4310）とホスト（既定 127.0.0.1） |
| `REEL_STUDIO_JOB_CONCURRENCY` | 同時に走らせるジョブ数（既定 2。ffmpeg / Remotion 系は常に 1） |
| `REEL_CLOUD_URL` / `REEL_WORKER_TOKEN` | クラウドモードの接続先とトークン（[docs/cloud.md](docs/cloud.md)） |

## 注意事項

- **Remotion のライセンス** — レンダーに使う Remotion は独自ライセンスです。個人および従業員 3 名以下の会社は無償、それ以外は会社ライセンスが必要です（[remotion.dev/license](https://www.remotion.dev/license)）。
- **効果音** — 効果音ラボなどの音源は再配布が禁止されているため同梱していません。`sfx/` に自分で置いて Render の「ライブラリを読み直す」を押してください。
- **鍵の保存** — Fish Audio の鍵は `~/.reel-studio/settings.json` に平文で保存されます。共有 PC では環境変数 `FISH_API_KEY` を使うか、使い終わったら Settings で消してください。
- **AI の費用** — AI の各ボタンは Claude Code を起動します。ジョブのログに 1 回ごとの費用（USD）が出ます。
- **ローカル専用** — サーバーは 127.0.0.1 にだけ bind し、別オリジンからのリクエストを拒否します。外部に公開する設計ではありません。

## スマホから使う（クラウドモード・任意）

**動画・音声はすべて PC にローカル保存**します。保存先設定・既存Storageの移行方法は [docs/local-storage.md](docs/local-storage.md) を参照してください。
Vercel の PWA では台本・メタデータ編集とジョブ投入を利用でき、メディアの取り込み・再生・ダウンロードは PC 版で行います。

```
[スマホ PWA] ──HTTPS──▶ [Vercel] 画面 + API（Supabase：JSONとメタデータのみ）
                            ▲
                            │ ポーリング（PC からの発信だけ）
                       [自宅 PC] Reel Studio  ← ffmpeg・Remotion・Claude Code はここで動く
```

重い処理（素材のカタログ化・AI・レンダー）は Vercel では実行できないので、**自宅の PC が受け取って実行します**。
そのため AI は今までどおりログイン済みの Claude Code CLI を使い、**クラウド化による API 課金は発生しません**。
原本・生成音声・サムネ・軽量プロキシ・完成動画は PC に置いたままです。Storage へのアップロードは行いません。
代わりに **PC で Reel Studio が動いていないとジョブは待機します**（画面に「PC オフライン」と出て、起動後に順に実行されます）。

PC 側でやることは、いつもどおり **デスクトップのショートカットから Reel Studio を起動するだけ**です。
接続先（Settings の「クラウド接続」か環境変数）を入れてあれば、サーバーと一緒にワーカーが立ち上がり、
その窓を開けているあいだスマホから使えます。Reel Studio を開いていない間も繋げておきたい場合だけ、
ワーカーを単体で常駐させます。

作り方・環境変数・常駐のさせ方・費用のめやすは [docs/cloud.md](docs/cloud.md) にあります。

```bash
# 常駐させる場合だけ（ショートカットから起動しているなら不要。二重には走りません）
npm run worker
```

## ドキュメント

- [CHANGELOG.md](CHANGELOG.md) — 版ごとの変更（更新したときはここを見る）
- [docs/guide.md](docs/guide.md) — 画面と CLI の詳細、AI ジョブ、台本からの組み立て、トライアル、契約ファイル、設計とセキュリティ
- [docs/cloud.md](docs/cloud.md) — クラウドモード（Vercel + PWA + 自宅 PC ワーカー）の構成と運用
- [docs/remote.md](docs/remote.md) — スマホから Tailscale 経由で PC 版をそのまま開く（同期なしで映像つきの編集）
- [docs/mcp.md](docs/mcp.md) — MCP と外部 API（Claude Code などの AI や自作スクリプトから Reel Studio を操作する）
- [docs/supabase-migration.md](docs/supabase-migration.md) — クラウドモードの DB を Neon から Supabase に移す手順
- [engine/README.md](engine/README.md) — Remotion エンジン（案件に複製されるテンプレート）
- [CONTRIBUTING.md](CONTRIBUTING.md) — 不具合の報告・要望・プルリクエストの出し方
- [SECURITY.md](SECURITY.md) — 脆弱性の報告先と、作りの前提（ローカル専用・鍵の保存）

## 開発

```bash
npm run update      # 更新（git pull + 依存 + ビルド）
npm run server      # API サーバー（tsx）
npm run dev         # Vite dev server（HMR）
npm test            # vitest
npm run typecheck   # tsc --noEmit
npm run build       # dist/
npm run ci          # typecheck + test + build
```

コードを直したら Reel Studio を再起動してください（サーバーは起動時のコードで動き、画面に「サーバーが古い」と出ます）。

## 過去案件から動画の型を育てる

Brief の「過去案件の型を記憶する」で、保存済みのカット構成がある案件を選んで型の案を作れます。
フック・言葉選び・カット尺・並び順・テロップと声の関係・締め方を確認して、名前を付けて保存します。

別の店の案件で保存した型と版を選び、「この版を案件に設定」→ Brief を保存 →「この案件の型で台本を作る」。
台本を確認して「台本から組み立てる」で素材を割り当て、Timeline で調整します。
元案件の店名・料理・数字を移すのではなく、コピー先の事実と素材で同じ役割の画を選びます。

改善は型の最新版を選び、「次の案件にも覚えておきたい改善」を入力して案を作り、新しい版として保存します。
「いまの案件の保存済み編集も手本にする」で、調整したカット順・尺・文言も次の版の観測例にできます。
保存した型は設定フォルダの video-styles/ に履歴と SKILL.md として残ります。
適用した版は brief.json の videoStyle に固定されるため、型を改善しても過去の案件は変わりません。
「スキルをダウンロード」で自己完結する SKILL.md を持ち出せます（個人のスキル一覧への自動インストールは行いません）。
クラウド版でも同じ操作が使えます。抽出・改善・保存は PC のワーカーが処理します。

Timeline で並び順をロックしていても、「型を写す」「台本を作る」「台本から組み立てる」は保存済み台本からの続行を確認できます。
「今の並びでテロップ・原稿を生成」を選ぶと、順番・素材・尺・倍速・画角を保って文言だけを生成します。音声は生成後に作り直してください。
確認を閉じた場合は「生成するか確認」から再開できます。アプリを再起動した場合は「台本から組み立てる」を押して確認を開き直せます。

並び順ロックは「ナレーション音声に尺を合わせる」にも適用されます。ロック中は順番・素材・本数・倍速を保持し、IN/OUT と音声配置だけを調整します。素材の尺が足りなければ変更せず理由を表示します。
Timeline の文言欄を0文字にしてもテロップの枠と選択は残り、続けて書き直せます。削除するときは「テロップを外す」を使ってください。

Timeline の「テロップを音声化」で、テロップ段の文言をそのままナレーション音声にできます。文言・開始位置・声を確認して「この文言で音声を生成」（未保存の場合は「保存して音声を生成」）を押します。同じ文言が続く部分は一度だけ読み上げ、空欄・未記入は除外します。既存のナレーション原稿を置き換え、声・話速・音量・効果音を引き継ぎます。生成には Settings の Fish Audio 設定が必要です。音声生成後に Ctrl+Z で元の原稿と音声に戻せます。新しいジョブを使うため、更新後は PC の Reel Studio とワーカーを再起動してください。
