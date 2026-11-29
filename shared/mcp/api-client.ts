// MCP のツールが使う REST API クライアント。Reel Studio の API（ローカル版もクラウド版も同じ形）を叩く。
// ブラウザの src/api.ts と違い、宛先（baseUrl）と認証ヘッダを外から渡す。

export type ApiResult = {status: number; headers: Headers; json: unknown};
export type ApiBinary = {status: number; contentType: string; bytes: Uint8Array};

export type ApiClient = {
  baseUrl: string;
  get: (path: string) => Promise<ApiResult>;
  send: (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, headers?: Record<string, string>) => Promise<ApiResult>;
  /** 画像などのバイナリ。maxBytes を超えたら中身は読まずに失敗する */
  binary: (path: string, maxBytes: number) => Promise<ApiBinary>;
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const messageOf = (status: number, statusText: string, body: unknown): string => {
  const b = body as {error?: unknown; issues?: unknown; etag?: unknown} | null;
  const base = typeof b?.error === 'string' && b.error ? b.error : `${status} ${statusText}`;
  // スキーマ検証の失敗は「どこが違うか」まで返す（AI が自分で直せる）
  const issues = Array.isArray(b?.issues) && b.issues.length ? `\n${JSON.stringify(b.issues)}` : '';
  // 競合（409）は新しい etag を添える。読み直してからやり直すこと
  const etag = status === 409 && typeof b?.etag === 'string' ? `\n最新の etag: ${b.etag}（読み直してから保存し直してください）` : '';
  return `${base}${issues}${etag}`;
};

export const createApiClient = (opt: {baseUrl: string; headers?: Record<string, string>; fetch?: FetchLike}): ApiClient => {
  const baseUrl = opt.baseUrl.replace(/\/+$/, '');
  const doFetch: FetchLike = opt.fetch ?? ((input, init) => fetch(input, init));
  const request = async (method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<ApiResult> => {
    const res = await doFetch(`${baseUrl}${path}`, {
      method,
      headers: {...opt.headers, ...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers},
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = {error: text.slice(0, 500)};
    }
    if (!res.ok) throw new ApiError(messageOf(res.status, res.statusText, json), res.status, json);
    return {status: res.status, headers: res.headers, json};
  };
  return {
    baseUrl,
    get: (path) => request('GET', path),
    send: (method, path, body, headers) => request(method, path, body, headers),
    binary: async (path, maxBytes) => {
      const res = await doFetch(`${baseUrl}${path}`, {method: 'GET', headers: {...opt.headers}, cache: 'no-store'});
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let body: unknown = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = null;
        }
        throw new ApiError(messageOf(res.status, res.statusText, body), res.status, body);
      }
      const contentType = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim();
      const declared = Number(res.headers.get('content-length') ?? 0);
      if (declared > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw new ApiError(`大きすぎるので返せません（${(declared / 1024 / 1024).toFixed(1)} MB・${contentType}）`, 413, null);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > maxBytes) throw new ApiError(`大きすぎるので返せません（${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB・${contentType}）`, 413, null);
      return {status: res.status, contentType, bytes};
    },
  };
};
