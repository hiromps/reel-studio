// MCP（Model Context Protocol）の最小実装。JSON-RPC 2.0 のメッセージ 1 通を受けて応答 1 通を返すだけの純粋な関数。
//
// なぜ公式 SDK を使わないか:
//   - 必要なのは tools だけ（initialize / ping / tools/list / tools/call）で、状態を持たない
//   - クラウド版は Vercel の関数 1 本に畳み込む（scripts/build-api.mjs）。SDK は express 5 などを連れてくるので重くなる
//   - デスクトップ版は依存を同梱するので、足すと配布物が太る
// 運び方（HTTP / stdio）は呼ぶ側が決める。ここは運び方を知らない。

/** 対応しているプロトコルの版（新しい順）。クライアントが名乗った版がここにあればそれで、無ければ先頭で答える */
export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

export type JsonRpcId = string | number | null;
export type JsonRpcRequest = {jsonrpc: '2.0'; id?: JsonRpcId; method: string; params?: Record<string, unknown>};
export type JsonRpcResponse = {jsonrpc: '2.0'; id: JsonRpcId; result: unknown} | {jsonrpc: '2.0'; id: JsonRpcId; error: {code: number; message: string; data?: unknown}};

export type McpContent = {type: 'text'; text: string} | {type: 'image'; data: string; mimeType: string};
export type McpToolResult = {content: McpContent[]; isError?: boolean};

export type McpTool<Ctx> = {
  name: string;
  /** 一覧に出す短い表示名 */
  title: string;
  description: string;
  /** JSON Schema（type: object） */
  inputSchema: {type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean};
  /** 読むだけ（何も変えない）なら true。クライアントが確認の出し方を決めるのに使う */
  readOnly?: boolean;
  /** 戻り値はそのまま JSON にして返す。McpToolResult を返せば画像なども返せる */
  run: (args: Record<string, unknown>, ctx: Ctx) => Promise<unknown>;
};

export type McpServerDef<Ctx> = {
  name: string;
  version: string;
  /** つないだ AI に最初に読ませる使い方 */
  instructions: string;
  tools: readonly McpTool<Ctx>[];
};

const RPC_METHOD_NOT_FOUND = -32601;
const RPC_INVALID_PARAMS = -32602;
const RPC_INVALID_REQUEST = -32600;

const isToolResult = (v: unknown): v is McpToolResult => !!v && typeof v === 'object' && Array.isArray((v as McpToolResult).content);

/** ツールの戻り値を MCP の形にする。長い JSON でも整形はしない（トークンの無駄になる） */
export const toToolResult = (value: unknown): McpToolResult => {
  if (isToolResult(value)) return value;
  return {content: [{type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value ?? null)}]};
};

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * メッセージ 1 通を処理する。通知（id が無い）と、こちらが出していない要求への応答には null を返す。
 * ツールの中の失敗は JSON-RPC のエラーにせず isError の結果で返す（AI が読んで直せるように）。
 */
export const handleMcpMessage = async <Ctx>(def: McpServerDef<Ctx>, message: unknown, ctx: Ctx): Promise<JsonRpcResponse | null> => {
  const msg = message as Partial<JsonRpcRequest> | null;
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return {jsonrpc: '2.0', id: null, error: {code: RPC_INVALID_REQUEST, message: 'JSON-RPC 2.0 のメッセージではありません'}};
  // 応答（method が無い）と通知（id が無い）には何も返さない
  if (typeof msg.method !== 'string' || msg.id === undefined) return null;
  const id = msg.id;
  const ok = (result: unknown): JsonRpcResponse => ({jsonrpc: '2.0', id, result});
  const fail = (code: number, text: string): JsonRpcResponse => ({jsonrpc: '2.0', id, error: {code, message: text}});
  const params = (msg.params ?? {}) as Record<string, unknown>;

  switch (msg.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const version = (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0];
      return ok({
        protocolVersion: version,
        capabilities: {tools: {listChanged: false}},
        serverInfo: {name: def.name, title: 'Reel Studio', version: def.version},
        instructions: def.instructions,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({
        tools: def.tools.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: {title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false},
        })),
      });
    case 'tools/call': {
      const tool = def.tools.find((t) => t.name === params.name);
      if (!tool) return fail(RPC_INVALID_PARAMS, `知らないツールです: ${String(params.name)}`);
      const args = params.arguments && typeof params.arguments === 'object' ? (params.arguments as Record<string, unknown>) : {};
      const missing = (tool.inputSchema.required ?? []).filter((k) => args[k] === undefined || args[k] === null || args[k] === '');
      if (missing.length) return ok({content: [{type: 'text', text: `引数が足りません: ${missing.join(', ')}`}], isError: true});
      try {
        return ok(toToolResult(await tool.run(args, ctx)));
      } catch (e) {
        return ok({content: [{type: 'text', text: errorText(e)}], isError: true});
      }
    }
    // 持っていない機能を聞かれても落とさない（空で答えるクライアント互換）
    case 'resources/list':
      return ok({resources: []});
    case 'resources/templates/list':
      return ok({resourceTemplates: []});
    case 'prompts/list':
      return ok({prompts: []});
    default:
      return fail(RPC_METHOD_NOT_FOUND, `未対応のメソッドです: ${msg.method}`);
  }
};

/**
 * HTTP の本文（1 通または配列）をまとめて処理する。返すものが無ければ null（呼ぶ側は 202 を返す）。
 * 配列で来たら配列で返す（2025-03-26 までのバッチ）。
 */
export const handleMcpPayload = async <Ctx>(def: McpServerDef<Ctx>, payload: unknown, ctx: Ctx): Promise<JsonRpcResponse | JsonRpcResponse[] | null> => {
  if (Array.isArray(payload)) {
    const out: JsonRpcResponse[] = [];
    for (const m of payload) {
      const r = await handleMcpMessage(def, m, ctx);
      if (r) out.push(r);
    }
    return out.length ? out : null;
  }
  return handleMcpMessage(def, payload, ctx);
};
