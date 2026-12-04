# MCP と外部 API（外の AI から Reel Studio を操作する）

Reel Studio の機能を、Claude Code・Claude Desktop・Cursor などの AI や自作のスクリプトから使うための口です。
画面のボタンと同じ API を呼ぶので、できることは画面と同じです（案件を作る・素材を読み込む・カット割りやテロップを直す・
音声を作る・レンダーして納品する）。

```
[外の AI / スクリプト]
      │  Authorization: Bearer <API キー>
      ├─ MCP  …… PC: http://127.0.0.1:<ポート>/mcp   クラウド: https://<あなたのアプリ>/api/mcp
      └─ REST …… 同じホストの /api/*（画面が使っているものと同じ）
```

- MCP は Streamable HTTP（状態を持たない・POST だけ）。PC では stdio（`reel mcp`）でも使えます
- 新しい依存は入れていません（`shared/mcp/` に自前で実装）

## PC 版に繋ぐ

API キーは初回の起動で自動で作られ、`~/.reel-studio/mcp.json` に保存されます。接続先とキー、登録用のコマンドは次で表示できます。

```powershell
npm run reel -- mcp info
```

Claude Code に登録する例（URL とキーは `mcp info` が表示したもの）:

```powershell
claude mcp add --transport http reel-studio http://127.0.0.1:4310/mcp --header "Authorization: Bearer <API キー>"
```

デスクトップ版（インストーラーで入れたもの）は**ポートが起動のたびに変わります**。その場合は stdio で登録してください。
`reel mcp` が `mcp.json` を読んで、いま動いている Reel Studio を見つけます（ソース一式が要ります）。

```powershell
claude mcp add reel-studio -- node "<reel-studio>\node_modules\tsx\dist\cli.mjs" "<reel-studio>\cli\reel.ts" mcp
```

キーを作り直す（古いキーはその場で使えなくなります）:

```powershell
npm run reel -- mcp rotate-key
```

環境変数 `REEL_STUDIO_API_KEY` を設定して起動すると、そちらがキーになります（ファイルには書きません）。

## クラウド版に繋ぐ（家の外から）

スマホ用にデプロイしてある場合（[cloud.md](cloud.md)）、同じデプロイがそのまま外部からの入口になります。
ジョブを実行するのは今までどおり自宅の PC です（PC で Reel Studio が動いていないと、ジョブはキューに残ります）。

1. キーを作って Vercel の環境変数 `REEL_API_KEY` に入れる（24 文字以上。未設定のあいだは誰も入れません）

   ```powershell
   node -e "console.log('reel_' + require('crypto').randomBytes(32).toString('base64url'))"
   ```

   ```powershell
   vercel env add REEL_API_KEY production
   ```

2. デプロイし直す（`npm run cloud:deploy`）
3. 登録する

   ```powershell
   claude mcp add --transport http reel-studio https://<あなたのアプリ>.vercel.app/api/mcp --header "Authorization: Bearer <REEL_API_KEY>"
   ```

stdio しか話せないクライアントからは、PC の `reel mcp` を中継にできます:
`reel mcp --url https://<あなたのアプリ>.vercel.app --key <REEL_API_KEY>`（環境変数 `REEL_MCP_URL` / `REEL_API_KEY` でも可）。

## ツール

| ツール | すること |
|---|---|
| `studio_status` | 状態（使えるジョブ、AI・音声が使えるか、素材フォルダの置き場、PC ワーカーが繋がっているか） |
| `list_projects` / `get_project` / `create_project` | 案件の一覧・状態（仕上げの段取りつき）・作成（複製も） |
| `get_document` / `save_document` | 契約ファイルの読み書き: `catalog` `brief` `cuts` `narration` `caption` `script` `hooks`（読むだけ: `reference` `script-plan` `order`） |
| `validate_project` | いまのカット割りの検証（E はレンダーを止める問題） |
| `plan_cuts` / `apply_script_plan` | 規則ベースで構成を組む／台本からの割り当て案を反映する |
| `run_job` / `get_job` / `list_jobs` / `cancel_job` | 時間のかかる処理（素材の読み込み・AI・音声・レンダー・納品など、画面のボタンと同じジョブ） |
| `list_library` | 人格・声・感情タグ・効果音と BGM・フォント・動画の型・参考動画・保存したナレーション・構成ナレッジ |
| `get_knowledge` | 構成ナレッジ（過去の完成動画から集計した並び順の型・定型文・固定する設定・投稿実績）を読む。台本を書く前に読む |
| `get_image` | 素材の 1 コマ、書き出した静止画・サムネ・コマ一覧を画像で返す（AI が目で確かめる用） |

動画編集の本体は `cuts`（カット割り）と `narration`（原稿と音）です。
カットの `playbackRate` は 2 倍まで通常の倍速、**2 倍超〜8 倍は早送り**（元の音は無音・会話や発話のあるカットは不可・尺は早送り後で検証）です。`ai-edit` に「4 カット目を 4 倍速に」と頼んでも、`save_document` で `playbackRate: 4` を書いても使えます。素材ごとに決めたいときは `catalog` の `usableRanges[].rate`。直し方は 2 通りあります。

- **AI に頼む**: `run_job` の `ai-edit` に `{instruction: "3 カット目のテロップを短く"}` のような指示を渡す
- **直接直す**: `get_document` で読む → 直す → `save_document` に `etag` を付けて全体を保存する。
  他で書き換わっていたら 409 で止まります（読み直してやり直す）。スキーマに合わなければ保存されず、どこが違うかが返ります

ジョブの種類と引数は `run_job` の説明に一覧があります（AI クライアントには自動で渡ります）。
`run_job` と `get_job` は `waitSec`（最大 45 秒）まで完了を待ち、終わらなければ途中の状態を返します。

## 構成ナレッジ（過去の完成動画から台本を作る）

書き出し済みの案件を数えて、「並び順の型・定型のテロップとナレーション・固定する設定」を 1 つの JSON にまとめたものです（`~/.reel-studio/knowledge/<id>.json`。人格ごとに 1 つ）。AI は使わずに集計するので、動画を仕上げるたびに作り直せば中身が育ちます。

| 項目 | 中身 |
|---|---|
| `fixed` / `pinned` | 次の動画で固定する設定（尺・カット数・1 カットの秒・テーマ・テロップの向き `telopOrientation`・仕上がりの音量 `masterLufs`・声・速さ・音声モデル）。`pinned` は手で決めた値で、集計値より優先 |
| `sequence` | 並び順の型。役割（フック・自己紹介・場所・証明・提供・いただきます・料理・店名リビール・締め）ごとの位置・秒・カット数・画の種類・文言の例 |
| `timeline` | 動画を 10 等分した位置ごとの、役割と画の割合 |
| `flows` / `phrases` | よくある流れ、フック・締め・2 店以上で使った定型文 |
| `performance` / `videos[].post` | Instagram の投稿実績（取り込んだとき）。伸びた順に並び、上位が手本になる |
| `notes` | 次の台本で必ず守らせるメモ |
| `finish` | 仕上げの決まり。毎回入れるカット（挨拶など）・録音済みの声・効果音。台本を組み立てた直後にアプリが自動で入れる |

使い方:

1. **作る・更新する**: `run_job` の `knowledge-build` に `{persona: "hiro"}`。動画を仕上げたあとにもう一度実行すると、その動画が加わります。PC では `reel knowledge build --persona hiro`
2. **投稿実績を入れる**: Instagram の MCP（growgram など）の `get_user_posts` / `get_top_posts` の結果を、そのまま `posts` に渡します（`{persona: "hiro", posts: [...]}`）。キャプションに店名がある投稿を動画に突き合わせます。Settings に Instagram の MCP の鍵があれば、`account`（省略時は人格の再投稿アカウント）の投稿を自分で取りに行きます
3. **固定する・メモを足す**: `{persona: "hiro", pinned: {targetSec: 20, cutCount: 25, ttsModel: "drama-3"}, addNotes: ["冒頭に地名を入れない"]}`。作り直しても残ります
4. **台本を作る**: `get_knowledge` を読んでから、`run_job` の `ai-script-draft` に `{request: "…", knowledge: "hiro", assemble: true}`。並び順と定型文を前提に台本を書き、組み立てたあとに声とテーマを固定値へ揃えます。自分（外の AI）で書くなら、`get_knowledge` の `guide` と手本の動画を読んで `save_document` の `script` に保存し、`ai-script` で組み立てます
5. **毎回入れるものを決める（仕上げの決まり）**: `knowledge-build` に `finish` を渡します。PC では `reel knowledge build --persona hiro --finish finish.json`

   ```json
   {
     "inserts": [{"label": "挨拶", "atSec": 3.2, "cuts": [
       {"original": "後ろ向きに腰に手", "inSec": 1.9, "outSec": 2.7, "telop": "どうも、おいしーを届ける"},
       {"original": "横向きに立ち", "inSec": 1.7, "outSec": 2.5, "telop": "おっしーです！"}
     ]}],
     "voices": [{"telop": "詳細はキャプションへ", "libraryId": "<音声ライブラリの id>", "offsetSec": -0.05}],
     "sfx": [
       {"role": "hook", "trimSec": 1},
       {"telop": "おっしーです！", "file": "07_場面転換/ピューンと逃げる.mp3", "gainDb": -4, "trimSec": 1}
     ]
   }
   ```

   - `inserts`: 決まったカット。`original` は素材の元ファイル名の一部（固定素材フォルダの動画を想定）。台本が同じテロップのカットを書いていれば素材と切り出し位置だけ揃え、無ければ `atSec` 以降の最初の境界に入れて、同じテロップが続く所から同じ本数を外します（フックと締めは崩しません）
   - `voices`: そのテロップの頭に、音声ライブラリの録音を置きます。同じ文を読む読み上げブロックは外します。録音なので音声生成で作り直されません
   - `sfx`: `role` を書くとその役割の音を上書き（長さ・音量・音源）、`telop` を書くとそのテロップの頭に決まった音を置きます。近くの自動の音は置かず、個数の上限にも数えます
   - `ai-script-draft` に `knowledge` を付けて組み立てると、ここまでが自動で入ります。カットを手で直したあとは `run_job` の `knowledge-apply`（PC では `reel knowledge apply --project <案件>`）で当て直せます。`sfx-auto` をやり直しても同じ決まりが当たります
   - 固定素材が案件に読み込まれていない・音声ライブラリに録音が無いときは、入れずにログの `!` の行で知らせます。reel-cuts 形式の案件には未対応です

数字は過去の動画の観測値です。再生数を保証するものではありません。

## REST API をそのまま使う

同じキーで `/api/*` を呼べます。形は画面が使っているものと同じです。

```bash
curl -H "Authorization: Bearer <API キー>" http://127.0.0.1:4310/api/projects
curl -H "Authorization: Bearer <API キー>" -H "Content-Type: application/json" \
  -d '{"type":"still","slug":"my-shop","params":{"cut":1}}' http://127.0.0.1:4310/api/jobs
```

| 口 | 内容 |
|---|---|
| `GET /api/config` | 状態 |
| `GET/POST /api/projects`、`GET /api/projects/:slug` | 案件 |
| `GET/PUT /api/projects/:slug/files/{catalog,brief,cuts,narration}` | 契約ファイル（`If-Match` に etag） |
| `GET/PUT /api/projects/:slug/{caption,script,hooks}` | キャプション・台本・フック |
| `POST /api/projects/:slug/{validate,plan}`、`GET /api/projects/:slug/build` | 検証・構成・仕上げの段取り |
| `GET/POST /api/jobs`、`GET /api/jobs/:id`、`POST /api/jobs/:id/cancel` | ジョブ |
| `GET /events` | 進み具合の通知（SSE） |
| `GET /p/:slug/full/{out,qc,studio,uploads}/…` | 書き出した動画・画像・素材（PC 版） |

## できないこと・気を付けること

- **API キーでは通さない口**: 設定の読み書き（他サービスの API キーが入っているため）、接続テスト、アプリの更新・再起動、
  PC でフォルダ選択ダイアログやエクスプローラーを開く操作、ログイン・通知・ワーカー専用の口。これらは 403 になります
- **キーは本人と同じ権限**です。漏れたら PC 版は `mcp rotate-key`、クラウド版は `REEL_API_KEY` を変えてデプロイし直してください
- **費用**: AI のジョブは PC にログインしている AI の契約を、`tts` / `telop-tts` は Fish Audio のクレジットを使います。
  ツールの説明には「まとめて走らせる前に利用者に確かめる」と書いてありますが、最後に止めるのは使う側の AI の確認設定です
- 動画ファイルそのものは MCP では返しません（大きすぎる）。完成品は `deliver` で納品フォルダに出すか、PC 版の `/p/…/out/final.mp4` を直接取ってください
- クラウド版の MCP は、ツール 1 回ごとに自分の API を呼び直します（Vercel の関数が 2 回動く）。待ち時間は 1 回 45 秒までです
- PC 版のサーバーは既定で `127.0.0.1` だけで待ち受けます。家の外から PC に直接繋ぐより、クラウド版か Tailscale を使ってください

## 作り

| ファイル | 役割 |
|---|---|
| `shared/mcp/protocol.ts` | MCP（JSON-RPC）の最小実装。initialize / ping / tools/list / tools/call |
| `shared/mcp/tools.ts` | ツールの定義。中身は REST API を呼ぶだけ（新しい処理はここに書かない） |
| `shared/mcp/api-client.ts` | ツールが使う API クライアント（宛先と認証ヘッダを外から渡す） |
| `shared/mcp/api-key.ts` | Bearer の読み取りと比較、キーでは通さない口の一覧 |
| `shared/mcp/express.ts` | Express への載せ方（PC 版・クラウド版の両方が使う） |
| `core/mcp-key.ts` | PC 版のキーと接続先の控え（`~/.reel-studio/mcp.json`） |
| `cli/mcp.ts` | `reel mcp`（stdio・info・rotate-key） |
| `server/index.ts` / `cloud/app.ts` / `cloud/auth.ts` | 入口の認証と `/mcp`・`/api/mcp` |

ツールを足すときは `shared/mcp/tools.ts` の `REEL_TOOLS` に 1 つ足すだけです（PC 版・クラウド版・stdio の全部に出ます）。
ジョブの種類は `shared/jobs.ts` の `JOB_TYPES` をそのまま見ているので、ジョブを足しても MCP 側の変更は要りません
（引数の説明を `JOB_GUIDE` に 1 行足すと、AI が使い方を知れます）。
