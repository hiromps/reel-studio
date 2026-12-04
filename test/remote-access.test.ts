import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {judgeAccess, type AccessInput} from '../server/access';
import {loadSettings, mergeSettings, resetSettings, saveSettings} from '../core/settings';
import {SettingsPatchSchema} from '../shared/schema/settings';
import {openOnPcHref, remoteUrlOf, safeRemoteUrl} from '../shared/remote';

const MAIN = 4310;
const REMOTE = 4311;
const ME = 'me@github';
const HOST = 'my-pc.tail0000.ts.net:8443';

const input = (over: Partial<AccessInput> = {}): AccessInput => ({method: 'GET', headers: {}, localPort: MAIN, remotePort: REMOTE, remoteLogins: [ME], desktopToken: undefined, ...over});
const remote = (headers: AccessInput['headers'], method = 'GET') => judgeAccess(input({localPort: REMOTE, method, headers: {host: HOST, ...headers}}));

describe('アクセス判定: いつもの口', () => {
  it('Origin が無い（CLI）か localhost なら通す', () => {
    expect(judgeAccess(input())).toEqual({ok: true, via: 'local'});
    expect(judgeAccess(input({headers: {origin: 'http://localhost:5173'}})).ok).toBe(true);
  });

  it('別オリジンは弾く。Tailscale の本人確認が付いていても変わらない', () => {
    expect(judgeAccess(input({headers: {origin: 'https://evil.example'}})).ok).toBe(false);
    expect(judgeAccess(input({method: 'POST', headers: {origin: `https://${HOST}`, 'tailscale-user-login': ME}})).ok).toBe(false);
  });

  it('デスクトップ版はトークンが合わないと弾く', () => {
    expect(judgeAccess(input({desktopToken: 'secret'})).ok).toBe(false);
    expect(judgeAccess(input({desktopToken: 'secret', headers: {'x-reel-desktop-token': 'secret'}})).ok).toBe(true);
    // スマホ用の口のための本人確認では、いつもの口のトークンは省けない
    expect(judgeAccess(input({desktopToken: 'secret', headers: {'tailscale-user-login': ME}})).ok).toBe(false);
  });

  it('スマホ用の口を開いていなければ、同じポート番号でもいつもの口として扱う', () => {
    expect(judgeAccess(input({localPort: REMOTE, remotePort: null}))).toEqual({ok: true, via: 'local'});
  });
});

describe('アクセス判定: スマホ用の口（tailscale serve の転送先）', () => {
  it('許可したログイン名なら、デスクトップ版のトークン無しで通す', () => {
    expect(judgeAccess(input({localPort: REMOTE, desktopToken: 'secret', headers: {host: HOST, 'tailscale-user-login': ME, 'sec-fetch-site': 'same-origin'}}))).toEqual({ok: true, via: 'remote', login: ME});
    expect(remote({'tailscale-user-login': 'ME@GitHub'}).ok).toBe(true);
  });

  it('本人確認が無い・許可していないログイン名は弾く', () => {
    expect(remote({}).ok).toBe(false);
    expect(remote({'tailscale-user-login': 'someone@else'}).ok).toBe(false);
    // この PC のブラウザで開いた別サイトからの直接アクセス（ヘッダを付けられない）も同じく弾かれる
    expect(remote({'sec-fetch-site': 'cross-site', origin: 'https://evil.example'}, 'POST').ok).toBe(false);
  });

  it('本人のスマホで開いた別サイトからのリクエストは弾く', () => {
    const base = {'tailscale-user-login': ME};
    expect(remote({...base, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', origin: 'https://evil.example'}, 'POST').ok).toBe(false);
    expect(remote({...base, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors'}).ok).toBe(false);
    expect(remote({...base, 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'cors'}, 'POST').ok).toBe(false);
    // フォーム送信での画面遷移（POST の navigate）も通さない
    expect(remote({...base, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate'}, 'POST').ok).toBe(false);
  });

  it('自分の画面からの操作と、リンクから画面を開くのは通す', () => {
    const base = {'tailscale-user-login': ME};
    expect(remote({...base, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', origin: `https://${HOST}`}, 'POST').ok).toBe(true);
    expect(remote({...base, 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate'}).ok).toBe(true);
    expect(remote({...base, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate'}).ok).toBe(true);
  });

  it('Sec-Fetch-Site が無いときは Origin を宛先のホストと比べる', () => {
    const base = {'tailscale-user-login': ME};
    expect(remote(base, 'POST').ok).toBe(true);
    expect(remote({...base, origin: `https://${HOST}`}, 'POST').ok).toBe(true);
    expect(remote({...base, origin: 'https://evil.example'}, 'POST').ok).toBe(false);
    // 転送で Host が書き換わっていても X-Forwarded-Host が合えば通す
    expect(remote({...base, host: '127.0.0.1:4311', 'x-forwarded-host': HOST, origin: `https://${HOST}`}, 'POST').ok).toBe(true);
    expect(remote({...base, origin: 'not a url'}, 'POST').ok).toBe(false);
  });
});

describe('settings: スマホ用の口', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-remote-'));
    process.env.REEL_STUDIO_HOME = home;
    resetSettings();
  });
  afterEach(() => {
    resetSettings();
    fs.rmSync(home, {recursive: true, force: true});
  });

  it('既定は無効・ポート 4311・ログイン名なし', () => {
    expect(loadSettings().remote).toEqual({enabled: false, port: 4311, logins: []});
  });

  it('他の設定を保存しても消えない。書いたキーだけ変わる', () => {
    saveSettings(mergeSettings(loadSettings(), {remote: {enabled: true, logins: [' me@github ', 'me@github']}}));
    expect(loadSettings().remote).toEqual({enabled: true, port: 4311, logins: ['me@github']});
    saveSettings(mergeSettings(loadSettings(), {update: {notify: 'manual'}}));
    saveSettings(mergeSettings(loadSettings(), {remote: {port: 4400}}));
    expect(loadSettings().remote).toEqual({enabled: true, port: 4400, logins: ['me@github']});
  });

  it('特権ポートは受け付けない', () => {
    expect(SettingsPatchSchema.safeParse({remote: {port: 80}}).success).toBe(false);
  });
});

describe('スマホから PC 版を開く URL の受け渡し', () => {
  it('https の URL だけ通し、オリジンに丸める', () => {
    expect(safeRemoteUrl('https://my-pc.tail0000.ts.net:8443/some/path?x=1')).toBe('https://my-pc.tail0000.ts.net:8443/');
    expect(safeRemoteUrl('http://my-pc.tail0000.ts.net/')).toBeNull();
    expect(safeRemoteUrl('javascript:alert(1)')).toBeNull();
    expect(safeRemoteUrl('https://user:pw@my-pc.tail0000.ts.net/')).toBeNull();
    expect(safeRemoteUrl(undefined)).toBeNull();
    expect(safeRemoteUrl(42)).toBeNull();
  });

  it('口が無効・ログイン名なし・URL 未設定のときは案内しない', () => {
    const url = 'https://my-pc.tail0000.ts.net:8443/';
    expect(remoteUrlOf({enabled: true, logins: ['me@github'], url})).toBe(url);
    expect(remoteUrlOf({enabled: false, logins: ['me@github'], url})).toBeNull();
    expect(remoteUrlOf({enabled: true, logins: [], url})).toBeNull();
    expect(remoteUrlOf({enabled: true, logins: ['me@github']})).toBeNull();
  });

  it('同じ案件を ?p= で開く', () => {
    expect(openOnPcHref('https://my-pc.tail0000.ts.net:8443/', '梅田 reel')).toBe('https://my-pc.tail0000.ts.net:8443/?p=%E6%A2%85%E7%94%B0+reel');
    expect(openOnPcHref('https://my-pc.tail0000.ts.net/', null)).toBe('https://my-pc.tail0000.ts.net/');
  });

  it('設定の url は保存でき、空で消せる', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-remote-url-'));
    process.env.REEL_STUDIO_HOME = home;
    resetSettings();
    try {
      saveSettings(mergeSettings(loadSettings(), {remote: {url: 'https://my-pc.tail0000.ts.net:8443/'}}));
      expect(loadSettings().remote.url).toBe('https://my-pc.tail0000.ts.net:8443/');
      saveSettings(mergeSettings(loadSettings(), {remote: {url: null}}));
      expect(loadSettings().remote.url).toBeUndefined();
    } finally {
      resetSettings();
      fs.rmSync(home, {recursive: true, force: true});
    }
  });
});
