// MCP を Express に載せる（Streamable HTTP の、状態を持たない形）。ローカル版もクラウド版もこれを使う。
//
// - POST: JSON-RPC を受けて JSON で返す（SSE は使わない。Vercel の関数でもそのまま動く）
// - GET / DELETE: 405（サーバーからの通知もセッションも持たない）
// 認証はここではしない。載せる側が先に API キーを確かめること。
import type {Request, RequestHandler, Response} from 'express';
import {createApiClient} from './api-client';
import {handleMcpPayload} from './protocol';
import {reelMcpServer} from './tools';
import pkg from '../../package.json';

export type McpMountOptions = {
  /** この要求から見た、自分自身の API の宛先（例: http://127.0.0.1:4310） */
  baseUrl: (req: Request) => string;
  /** API を呼ぶときに付けるヘッダ（呼んできた人の API キーをそのまま渡す） */
  headers: (req: Request) => Record<string, string>;
};

/** アプリの版（package.json）をそのまま名乗る */
export const MCP_SERVER_VERSION: string = pkg.version;

export const mcpPostHandler = (opt: McpMountOptions): RequestHandler => {
  const def = reelMcpServer(MCP_SERVER_VERSION);
  return async (req: Request, res: Response) => {
    const api = createApiClient({baseUrl: opt.baseUrl(req), headers: opt.headers(req)});
    try {
      const out = await handleMcpPayload(def, req.body, {api});
      res.setHeader('Cache-Control', 'no-store');
      if (out === null) return void res.status(202).end();
      res.json(out);
    } catch (e) {
      // ツールの失敗は中で結果になっている。ここに来るのは想定外だけ
      if (!res.headersSent) res.status(500).json({jsonrpc: '2.0', id: null, error: {code: -32603, message: e instanceof Error ? e.message : String(e)}});
    }
  };
};

export const mcpMethodNotAllowed: RequestHandler = (_req, res) => {
  res.setHeader('Allow', 'POST');
  res.status(405).json({jsonrpc: '2.0', id: null, error: {code: -32000, message: 'この MCP サーバーは POST だけを受け付けます'}});
};
