// PC 版の API キーと、MCP の接続先の控え（<設定の置き場>/mcp.json）。
//
// キーは初回の起動で作って mcp.json に置く（環境変数 REEL_STUDIO_API_KEY があればそちらが優先で、ファイルには書かない）。
// デスクトップ版はポートが起動のたびに変わるので、いまの URL も同じファイルに控える
// —— `reel mcp`（stdio）と `reel mcp info` がこれを読んで、動いているサーバーを見つける。
// 値はログにも例外文にも出さない。
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {API_KEY_PREFIX, sameKey} from '../shared/mcp/api-key';
import {settingsDir} from './settings';
import {writeJsonAtomic} from './json-io';

export type McpInfo = {
  apiKey?: string;
  url?: string;
  updatedAt?: string;
  /** クラウド版（Vercel）の接続先と、そこに設定した REEL_API_KEY の控え。`reel mcp info` が表示する */
  cloud?: {url: string; apiKey: string};
};

export const mcpInfoFile = (): string => path.join(settingsDir(), 'mcp.json');

export const readMcpInfo = (): McpInfo => {
  try {
    const v = JSON.parse(fs.readFileSync(mcpInfoFile(), 'utf8')) as McpInfo;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};

const writeMcpInfo = (info: McpInfo): void => {
  fs.mkdirSync(settingsDir(), {recursive: true});
  writeJsonAtomic(mcpInfoFile(), {...info, updatedAt: new Date().toISOString()}, {mode: 0o600});
};

export const newApiKey = (): string => `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;

/** いま有効な API キー。無ければ作って保存する */
export const localApiKey = (): string => {
  const env = process.env.REEL_STUDIO_API_KEY?.trim();
  if (env) return env;
  const info = readMcpInfo();
  if (info.apiKey) return info.apiKey;
  const apiKey = newApiKey();
  writeMcpInfo({...info, apiKey});
  return apiKey;
};

/** キーを作り直す（古いキーはその場で使えなくなる）。環境変数で渡しているときは作り直せない */
export const rotateLocalApiKey = (): string => {
  if (process.env.REEL_STUDIO_API_KEY?.trim()) throw new Error('API キーは環境変数 REEL_STUDIO_API_KEY で渡されています。環境変数の値を変えてください');
  const apiKey = newApiKey();
  writeMcpInfo({...readMcpInfo(), apiKey});
  return apiKey;
};

export const matchesLocalApiKey = (got: string): boolean => !!got && sameKey(got, localApiKey());

/** クラウド版の接続先とキーを控える（Vercel の環境変数は読み戻せないので、手元に残す） */
export const recordCloudMcp = (url: string, apiKey: string): void => {
  writeMcpInfo({...readMcpInfo(), cloud: {url: url.replace(/\/+$/, ''), apiKey}});
};

/** 起動したサーバーの URL を控える（キーが無ければここで作られる） */
export const recordMcpUrl = (url: string): void => {
  localApiKey();
  writeMcpInfo({...readMcpInfo(), url});
};
