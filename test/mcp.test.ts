// MCP の口（shared/mcp）と API キー。実サーバーの中身には触らず、プロトコル・認証・ツールの API の呼び方だけを見る。
import type {AddressInfo} from 'node:net';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import {createApp} from '../cloud/app';
import {apiKeyBlocked, bearerOf, sameKey} from '../shared/mcp/api-key';
import {createApiClient} from '../shared/mcp/api-client';
import {handleMcpMessage, handleMcpPayload, MCP_PROTOCOL_VERSIONS, type JsonRpcResponse, type McpToolResult} from '../shared/mcp/protocol';
import {reelMcpServer, REEL_TOOLS} from '../shared/mcp/tools';
import {localApiKey, matchesLocalApiKey, readMcpInfo, recordMcpUrl, rotateLocalApiKey} from '../core/mcp-key';
import {JOB_TYPES} from '../shared/jobs';

const def = reelMcpServer('9.9.9');

type Call = {method: string; path: string; body: unknown; headers: Record<string, string>};

/** 決めた応答を返す偽の API。呼ばれ方を記録する */
const fakeApi = (routes: Record<string, (call: Call) => {status?: number; json?: unknown; bytes?: Uint8Array; type?: string}>) => {
  const calls: Call[] = [];
  const api = createApiClient({
    baseUrl: 'http://studio.test/',
    headers: {Authorization: 'Bearer k'},
    fetch: async (url, init) => {
      const path = url.replace('http://studio.test', '');
      const call: Call = {method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: (init?.headers ?? {}) as Record<string, string>};
      calls.push(call);
      const key = Object.keys(routes).find((k) => `${call.method} ${path}`.startsWith(k));
      if (!key) return new Response(JSON.stringify({error: `no route: ${call.method} ${path}`}), {status: 404});
      const r = routes[key](call);
      if (r.bytes) return new Response(r.bytes as unknown as BodyInit, {status: r.status ?? 200, headers: {'content-type': r.type ?? 'image/jpeg'}});
      return new Response(JSON.stringify(r.json ?? null), {status: r.status ?? 200, headers: {'content-type': 'application/json'}});
    },
  });
  return {api, calls};
};

const call = async (api: ReturnType<typeof fakeApi>['api'], name: string, args: Record<string, unknown>): Promise<McpToolResult> => {
  const res = (await handleMcpMessage(def, {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}}, {api})) as JsonRpcResponse;
  if (!('result' in res)) throw new Error(JSON.stringify(res));
  return res.result as McpToolResult;
};
const textOf = (r: McpToolResult): unknown => JSON.parse((r.content[0] as {text: string}).text);

describe('プロトコル', () => {
  const {api} = fakeApi({});

  it('initialize は、知っている版ならその版で、知らない版なら最新で答える', async () => {
    const known = (await handleMcpMessage(def, {jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2024-11-05'}}, {api})) as {result: {protocolVersion: string; serverInfo: {name: string; version: string}; instructions: string}};
    expect(known.result.protocolVersion).toBe('2024-11-05');
    expect(known.result.serverInfo).toMatchObject({name: 'reel-studio', version: '9.9.9'});
    expect(known.result.instructions).toContain('Reel Studio');
    const unknown = (await handleMcpMessage(def, {jsonrpc: '2.0', id: 2, method: 'initialize', params: {protocolVersion: '1999-01-01'}}, {api})) as {result: {protocolVersion: string}};
    expect(unknown.result.protocolVersion).toBe(MCP_PROTOCOL_VERSIONS[0]);
  });

  it('通知には何も返さない。バッチは返すものだけを配列で返す', async () => {
    expect(await handleMcpMessage(def, {jsonrpc: '2.0', method: 'notifications/initialized'}, {api})).toBeNull();
    expect(await handleMcpPayload(def, [{jsonrpc: '2.0', method: 'notifications/initialized'}], {api})).toBeNull();
    const out = (await handleMcpPayload(def, [{jsonrpc: '2.0', method: 'notifications/initialized'}, {jsonrpc: '2.0', id: 7, method: 'ping'}], {api})) as JsonRpcResponse[];
    expect(out).toEqual([{jsonrpc: '2.0', id: 7, result: {}}]);
  });

  it('tools/list は全ツールを JSON Schema 付きで返す（名前は重複しない）', async () => {
    const res = (await handleMcpMessage(def, {jsonrpc: '2.0', id: 1, method: 'tools/list'}, {api})) as {result: {tools: {name: string; inputSchema: {type: string}; annotations: {readOnlyHint: boolean}}[]}};
    const names = res.result.tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(['studio_status', 'list_projects', 'get_document', 'save_document', 'run_job', 'get_job', 'get_image']));
    for (const t of res.result.tools) expect(t.inputSchema.type).toBe('object');
    expect(res.result.tools.find((t) => t.name === 'get_document')?.annotations.readOnlyHint).toBe(true);
    expect(res.result.tools.find((t) => t.name === 'save_document')?.annotations.readOnlyHint).toBe(false);
  });

  it('run_job が受ける type は、サーバーのジョブ種別と同じ一覧', () => {
    const type = (REEL_TOOLS.find((t) => t.name === 'run_job')!.inputSchema.properties.type as {enum: string[]}).enum;
    expect(type).toEqual([...JOB_TYPES]);
  });

  it('知らないメソッド・知らないツールは JSON-RPC のエラー、引数不足とツールの失敗は isError の結果', async () => {
    expect(await handleMcpMessage(def, {jsonrpc: '2.0', id: 1, method: 'nope'}, {api})).toMatchObject({error: {code: -32601}});
    expect(await handleMcpMessage(def, {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'nope'}}, {api})).toMatchObject({error: {code: -32602}});
    const missing = await call(api, 'get_project', {});
    expect(missing.isError).toBe(true);
    expect((missing.content[0] as {text: string}).text).toContain('slug');
    const failed = await call(api, 'list_projects', {});
    expect(failed.isError).toBe(true);
    expect((failed.content[0] as {text: string}).text).toContain('no route');
  });
});

describe('ツール', () => {
  it('list_projects は隠した案件を既定で出さない', async () => {
    const {api} = fakeApi({'GET /api/projects': () => ({json: [{slug: 'a-reel', has: {}, dir: 'C:/x'}, {slug: 'b-reel', has: {}, archivedAt: '2026-01-01'}]})});
    expect(textOf(await call(api, 'list_projects', {}))).toEqual([{slug: 'a-reel', has: {}}]);
    expect((textOf(await call(api, 'list_projects', {includeArchived: true})) as unknown[]).length).toBe(2);
  });

  it('get_document は catalog の重い項目を省き、full なら省かない', async () => {
    const clip = {id: '01', src: 'uploads/01.mp4', thumbs: {sheet: 's', strip: ['a']}, look: {hash: 'x'}, tags: {subject: 'ラーメン'}};
    const {api, calls} = fakeApi({'GET /api/projects/a/files/catalog': () => ({json: {etag: 'e1', data: {version: 1, clips: [clip]}}})});
    const compact = textOf(await call(api, 'get_document', {slug: 'a', name: 'catalog'})) as {etag: string; compact: boolean; data: {clips: Record<string, unknown>[]}};
    expect(compact.etag).toBe('e1');
    expect(compact.data.clips[0]).toEqual({id: '01', src: 'uploads/01.mp4', tags: {subject: 'ラーメン'}});
    const full = textOf(await call(api, 'get_document', {slug: 'a', name: 'catalog', full: true})) as {data: {clips: unknown[]}};
    expect(full.data.clips[0]).toEqual(clip);
    expect(calls[0].headers.Authorization).toBe('Bearer k');
  });

  it('save_document は etag を If-Match に付け、caption / script は text で送る', async () => {
    const {api, calls} = fakeApi({'PUT /api/projects/a/files/cuts': () => ({json: {etag: 'e2'}}), 'PUT /api/projects/a/caption': () => ({json: {etag: 'c2'}})});
    await call(api, 'save_document', {slug: 'a', name: 'cuts', data: {cuts: []}, etag: 'e1'});
    expect(calls[0]).toMatchObject({method: 'PUT', body: {cuts: []}});
    expect(calls[0].headers['If-Match']).toBe('e1');
    await call(api, 'save_document', {slug: 'a', name: 'caption', text: '本文'});
    expect(calls[1].body).toEqual({text: '本文'});
    expect((await call(api, 'save_document', {slug: 'a', name: 'caption', data: {}})).isError).toBe(true);
  });

  it('保存の競合（409）と検証の失敗は、理由を AI が読める形で返す', async () => {
    const {api} = fakeApi({
      'PUT /api/projects/a/files/cuts': () => ({status: 409, json: {error: 'ファイルが外部で変更された', etag: 'new'}}),
      'PUT /api/projects/a/files/brief': () => ({status: 400, json: {error: '検証に失敗', issues: [{path: ['shop', 'name'], message: 'Required'}]}}),
    });
    const conflict = await call(api, 'save_document', {slug: 'a', name: 'cuts', data: {}, etag: 'old'});
    expect(conflict.isError).toBe(true);
    expect((conflict.content[0] as {text: string}).text).toContain('最新の etag: new');
    const invalid = await call(api, 'save_document', {slug: 'a', name: 'brief', data: {}});
    expect((invalid.content[0] as {text: string}).text).toContain('"shop"');
  });

  it('run_job はジョブを積み、終わるまで待って、ログは末尾だけ返す', async () => {
    let polls = 0;
    const log = Array.from({length: 100}, (_, i) => `line ${i}`);
    const {api, calls} = fakeApi({
      'POST /api/jobs': () => ({json: {id: 'j1', type: 'still', status: 'queued', logTail: []}}),
      'GET /api/jobs/j1': () => ({json: ++polls < 2 ? {id: 'j1', status: 'running', log} : {id: 'j1', status: 'done', result: {out: 'out/still.png'}, log}}),
    });
    vi.useFakeTimers();
    const pending = call(api, 'run_job', {type: 'still', slug: 'a', params: {cut: 3}, waitSec: 30});
    await vi.advanceTimersByTimeAsync(5000);
    const job = textOf(await pending) as {status: string; result: unknown; log: string[]; note?: string};
    vi.useRealTimers();
    expect(calls[0].body).toEqual({type: 'still', slug: 'a-reel', params: {cut: 3}});
    expect(job.status).toBe('done');
    expect(job.result).toEqual({out: 'out/still.png'});
    expect(job.log).toHaveLength(30);
    expect(job.log.at(-1)).toBe('line 99');
    expect(job.note).toBeUndefined();
  });

  it('待ち時間のうちに終わらなければ、途中の状態と「続きを待て」を返す', async () => {
    const {api} = fakeApi({'GET /api/jobs/j1': () => ({json: {id: 'j1', status: 'running', progress: {phase: 'render', done: 3, total: 10}, log: []}})});
    const job = textOf(await call(api, 'get_job', {id: 'j1'})) as {status: string; note: string};
    expect(job.status).toBe('running');
    expect(job.note).toContain('get_job');
  });

  it('get_knowledge は投稿の生データを省き、手本の動画を絞って、台本用の指示文を付ける', async () => {
    const video = (slug: string) => ({slug, shop: slug, persona: 'hiro', totalSec: 20, cutCount: 25, avgCutSec: 0.8, flow: 'hook>dish>close', beats: [{beat: 'hook', label: 'フック', fromSec: 0, toSec: 2, cuts: 2, kinds: ['eating'], telop: ['大阪で一番'], narration: []}], hook: {telop: '大阪で一番', narration: ''}, closing: {telop: '詳細はキャプションへ', narration: ''}});
    const knowledge = {
      version: 1, id: 'hiro', label: 'hiro の構成ナレッジ', persona: 'hiro', updatedAt: '2026-12-03T00:00:00.000Z',
      fixed: {targetSec: 20, cutCount: 25}, pinned: {}, sequence: [], timeline: [], flows: [{flow: 'hook>dish>close', count: 3, slugs: []}],
      phrases: {hook: [], closing: [], telop: [], narration: []}, notes: [],
      videos: [video('a'), video('b'), video('c')], posts: [{key: 'p1', caption: 'a'}],
    };
    const {api, calls} = fakeApi({'GET /api/knowledge/hiro': () => ({json: knowledge}), 'GET /api/knowledge': () => ({json: {entries: [{id: 'hiro'}]}})});
    const r = textOf(await call(api, 'get_knowledge', {id: 'Hiro', videos: 2})) as {videos: unknown[]; videoCount: number; postCount: number; posts?: unknown; guide: string; fixed: unknown};
    expect(calls[0].path).toBe('/api/knowledge/hiro');
    expect(r.videos).toHaveLength(2);
    expect(r).toMatchObject({videoCount: 3, postCount: 1, fixed: {targetSec: 20, cutCount: 25}});
    expect(r.posts).toBeUndefined();
    expect(r.guide).toContain('構成ナレッジ: hiro の構成ナレッジ（完成動画 3 本');
    expect(textOf(await call(api, 'list_library', {kind: 'knowledge'}))).toEqual({entries: [{id: 'hiro'}]});
    expect(JOB_TYPES).toContain('knowledge-build');
  });

  it('get_image は画像を base64 で返し、動画は断る。案件の外を指すパスは受けない', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const {api, calls} = fakeApi({
      'GET /api/projects/a/frame': () => ({bytes}),
      'GET /p/a-reel/full/out/final.mp4': () => ({bytes, type: 'video/mp4'}),
    });
    const img = await call(api, 'get_image', {slug: 'a', kind: 'frame', src: 'uploads/01 ラーメン.mp4', t: 1.5});
    expect(img.content[0]).toEqual({type: 'image', mimeType: 'image/jpeg', data: Buffer.from(bytes).toString('base64')});
    expect(calls[0].path).toBe(`/api/projects/a/frame?src=${encodeURIComponent('uploads/01 ラーメン.mp4')}&t=1.5&w=360`);
    expect((await call(api, 'get_image', {slug: 'a', kind: 'out', path: 'out/final.mp4'})).isError).toBe(true);
    expect(calls[1].path).toBe('/p/a-reel/full/out/final.mp4');
    expect((await call(api, 'get_image', {slug: 'a', kind: 'out', path: '../../secret.png'})).isError).toBe(true);
    expect(calls).toHaveLength(2);
  });
});

describe('API キー', () => {
  it('Bearer の読み取りと比較', () => {
    expect(bearerOf('Bearer abc')).toBe('abc');
    expect(bearerOf('bearer   abc ')).toBe('abc');
    expect(bearerOf('Basic abc')).toBe('');
    expect(bearerOf(undefined)).toBe('');
    expect(sameKey('abc', 'abc')).toBe(true);
    expect(sameKey('abd', 'abc')).toBe(false);
    expect(sameKey('ab', 'abc')).toBe(false);
    expect(sameKey('abcabc', 'abc')).toBe(false);
    expect(sameKey('', 'abc')).toBe(false);
    expect(sameKey('', '')).toBe(false);
  });

  it('設定・更新・ログインなどはキーでは通さない。編集に使う口は通す', () => {
    for (const p of ['/api/settings', '/api/settings/test/tts', '/api/version/update', '/api/pick-folder', '/api/modal/settings', '/api/push/subscribe', '/api/auth/session', '/api/worker/claim', '/api/settings?x=1']) expect(apiKeyBlocked(p)).toBeTruthy();
    for (const p of ['/api/projects', '/api/projects/a/files/cuts', '/api/jobs', '/api/config', '/api/settingsx', '/p/a-reel/full/out/x.png', '/api/modal/jobs']) expect(apiKeyBlocked(p)).toBeNull();
  });

  it('PC 版のキーは初回に作られて使い回され、作り直すと古いキーは使えなくなる', () => {
    const first = localApiKey();
    expect(first).toMatch(/^reel_[\w-]{40,}$/);
    expect(localApiKey()).toBe(first);
    expect(matchesLocalApiKey(first)).toBe(true);
    expect(matchesLocalApiKey(`${first}x`)).toBe(false);
    recordMcpUrl('http://127.0.0.1:5555');
    expect(readMcpInfo()).toMatchObject({apiKey: first, url: 'http://127.0.0.1:5555'});
    const second = rotateLocalApiKey();
    expect(second).not.toBe(first);
    expect(matchesLocalApiKey(first)).toBe(false);
    expect(readMcpInfo().url).toBe('http://127.0.0.1:5555');
    vi.stubEnv('REEL_STUDIO_API_KEY', 'from-env-key');
    expect(localApiKey()).toBe('from-env-key');
    expect(() => rotateLocalApiKey()).toThrow(/環境変数/);
    vi.unstubAllEnvs();
  });
});

describe('クラウド版の /api/mcp', () => {
  const KEY = 'reel_test-key-0123456789-abcdefghij';
  let server: ReturnType<ReturnType<typeof createApp>['listen']>, base: string;
  const post = (path: string, body: unknown, key?: string) =>
    fetch(`${base}${path}`, {method: 'POST', headers: {'Content-Type': 'application/json', ...(key ? {Authorization: `Bearer ${key}`} : {})}, body: JSON.stringify(body)});
  const init = {jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 't', version: '0'}}};

  beforeAll(async () => {
    vi.stubEnv('AUTH_SECRET', 'test-auth-secret-for-mcp-only-1234567890');
    vi.stubEnv('REEL_API_KEY', KEY);
    server = createApp().listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    vi.unstubAllEnvs();
  });

  it('キーが無い・違うと 401、合っていれば MCP として答える', async () => {
    expect((await post('/api/mcp', init)).status).toBe(401);
    expect((await post('/api/mcp', init, `${KEY}x`)).status).toBe(401);
    const ok = await post('/api/mcp', init, KEY);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({id: 1, result: {protocolVersion: '2025-06-18', serverInfo: {name: 'reel-studio'}}});
    const list = (await (await post('/api/mcp', {jsonrpc: '2.0', id: 2, method: 'tools/list'}, KEY)).json()) as {result: {tools: unknown[]}};
    expect(list.result.tools.length).toBe(REEL_TOOLS.length);
  });

  it('通知は 202、GET は 405', async () => {
    expect((await post('/api/mcp', {jsonrpc: '2.0', method: 'notifications/initialized'}, KEY)).status).toBe(202);
    const get = await fetch(`${base}/api/mcp`, {headers: {Authorization: `Bearer ${KEY}`}});
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('POST');
  });

  it('キーで REST API に入れるが、設定の口は 403。キーが無ければ今までどおり 401', async () => {
    const settings = await fetch(`${base}/api/settings`, {headers: {Authorization: `Bearer ${KEY}`}});
    expect(settings.status).toBe(403);
    expect((await fetch(`${base}/api/settings`)).status).toBe(401);
    expect((await fetch(`${base}/api/projects`, {headers: {Authorization: 'Bearer wrong'}})).status).toBe(401);
  });

  it('REEL_API_KEY が未設定・短すぎるなら誰も入れない', async () => {
    vi.stubEnv('REEL_API_KEY', '');
    expect((await post('/api/mcp', init, KEY)).status).toBe(503);
    vi.stubEnv('REEL_API_KEY', 'short');
    expect((await post('/api/mcp', init, 'short')).status).toBe(401);
    expect((await fetch(`${base}/api/projects`, {headers: {Authorization: 'Bearer short'}})).status).toBe(401);
    vi.stubEnv('REEL_API_KEY', KEY);
  });
});
