// `reel mcp` —— Reel Studio を MCP サーバーとして使う。
//
//   reel mcp                 標準入出力（stdio）で MCP を話す。動いている Reel Studio の API を呼ぶ
//   reel mcp info            接続先と API キー、各クライアントへの登録のしかたを表示
//   reel mcp rotate-key      API キーを作り直す（古いキーは使えなくなる）
//
// 宛先とキーの決まり方（上が優先）:
//   --url / --key → 環境変数 REEL_MCP_URL / REEL_API_KEY → <設定の置き場>/mcp.json（PC で動いている Reel Studio）
// クラウド版に繋ぐなら --url https://<あなたのアプリ>.vercel.app --key <REEL_API_KEY>。
//
// stdio のあいだ、標準出力には JSON-RPC 以外を一切書かない（ログは標準エラーへ）。
import readline from 'node:readline';
import {localApiKey, mcpInfoFile, readMcpInfo, rotateLocalApiKey} from '../core/mcp-key';
import {createApiClient} from '../shared/mcp/api-client';
import {handleMcpMessage} from '../shared/mcp/protocol';
import {reelMcpServer} from '../shared/mcp/tools';
import pkg from '../package.json';
import path from 'node:path';
import {appRoot} from '../core/settings';

export type McpCliOptions = {url?: string; key?: string};

/** /mcp や /api/mcp まで貼られても、API の根元に直す */
const baseOf = (url: string): string => url.trim().replace(/\/+$/, '').replace(/\/(api\/)?mcp$/, '');
const isLocal = (url: string): boolean => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(url);

const resolveTarget = (opt: McpCliOptions): {baseUrl: string; apiKey: string} => {
  const info = readMcpInfo();
  const raw = opt.url ?? process.env.REEL_MCP_URL?.trim() ?? info.url ?? '';
  if (!raw) throw new Error('接続先が分かりません。Reel Studio を起動するか、--url で指定してください');
  const baseUrl = baseOf(raw);
  // PC のサーバーなら手元のキー、それ以外（クラウド）は明示されたキーだけを使う（手元のキーをよそへ送らない）
  const apiKey = opt.key ?? process.env.REEL_API_KEY?.trim() ?? (isLocal(baseUrl) ? localApiKey() : '');
  if (!apiKey) throw new Error('API キーが必要です。--key か環境変数 REEL_API_KEY で渡してください');
  return {baseUrl, apiKey};
};

const runStdio = async (opt: McpCliOptions): Promise<void> => {
  const {baseUrl, apiKey} = resolveTarget(opt);
  const def = reelMcpServer(pkg.version);
  const ctx = {api: createApiClient({baseUrl, headers: {Authorization: `Bearer ${apiKey}`}})};
  process.stderr.write(`Reel Studio MCP（stdio）→ ${baseUrl}\n`);
  const rl = readline.createInterface({input: process.stdin, crlfDelay: Infinity});
  const pending = new Set<Promise<void>>();
  for await (const line of rl) {
    if (!line.trim()) continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      process.stdout.write(`${JSON.stringify({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'JSON として読めません'}})}\n`);
      continue;
    }
    // 待ちの長いツール（ジョブの完了待ち）で他の要求を止めないよう、1 通ずつ並行に処理する
    const task: Promise<void> = handleMcpMessage(def, message, ctx)
      .then((res) => {
        if (res) process.stdout.write(`${JSON.stringify(res)}\n`);
      })
      .catch((e) => {
        process.stderr.write(`MCP: ${e instanceof Error ? e.message : String(e)}\n`);
      })
      .finally(() => pending.delete(task));
    pending.add(task);
  }
  await Promise.all(pending);
};

const printInfo = (): void => {
  const info = readMcpInfo();
  const key = localApiKey();
  const base = info.url ?? 'http://127.0.0.1:4310';
  const out = (s = '') => process.stdout.write(`${s}\n`);
  out('Reel Studio MCP（この PC）');
  out(`  接続先   ${base}/mcp${info.url ? '' : '   ※ まだ一度も起動していません。起動すると実際の URL に変わります'}`);
  out(`  API キー ${key}`);
  out(`  控え     ${mcpInfoFile()}`);
  out();
  out('Claude Code に登録:');
  out(`  claude mcp add --transport http reel-studio ${base}/mcp --header "Authorization: Bearer ${key}"`);
  out();
  out('stdio で登録（デスクトップ版のようにポートが毎回変わるとき。接続先を自動で見つけます）:');
  out(`  claude mcp add reel-studio -- node "${path.join(appRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs')}" "${path.join(appRoot, 'cli', 'reel.ts')}" mcp`);
  out();
  out('REST API も同じキーで使えます:');
  out(`  curl -H "Authorization: Bearer ${key}" ${base}/api/projects`);
  out();
  if (info.cloud) {
    out('Reel Studio MCP（クラウド。家の外からも繋がる）');
    out(`  接続先   ${info.cloud.url}/api/mcp`);
    out(`  API キー ${info.cloud.apiKey}`);
    out();
    out('Claude Code に登録:');
    out(`  claude mcp add --transport http reel-studio-cloud ${info.cloud.url}/api/mcp --header "Authorization: Bearer ${info.cloud.apiKey}"`);
  } else out('クラウド版（スマホ用にデプロイしたもの）は https://<あなたのアプリ>/api/mcp と、Vercel の環境変数 REEL_API_KEY の値を使います。docs/mcp.md');
};

export const runMcpCommand = async (pos: string[], opt: McpCliOptions): Promise<void> => {
  const sub = pos[0] ?? 'serve';
  if (sub === 'info') return printInfo();
  if (sub === 'rotate-key') {
    rotateLocalApiKey();
    process.stdout.write('API キーを作り直しました。新しいキーは `reel mcp info` で確認し、登録済みのクライアントの設定を更新してください\n');
    return;
  }
  if (sub === 'serve') return runStdio(opt);
  throw new Error('reel mcp [info | rotate-key] [--url <URL>] [--key <API キー>]');
};
