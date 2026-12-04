// スマホから Tailscale 経由で PC 版を開く口（docs/remote.md）を ~/.reel-studio/settings.json に設定する。
//
//   node scripts/set-remote.mjs                       … この PC の Tailscale のログイン名を調べて有効にする
//   node scripts/set-remote.mjs you@github            … ログイン名を指定して有効にする（複数並べられる）
//   node scripts/set-remote.mjs --port 4311           … 転送先のポートを変える（既定 4311）
//   node scripts/set-remote.mjs --https 8443          … 案内に出す Tailscale 側のポートを変える（既定 8443）
//   node scripts/set-remote.mjs --off                 … 口を閉じる（ログイン名とポートは残す）
//
// 他の設定（フォルダ・鍵・AI・クラウド接続）には触らない。`tailscale serve` は実行しない（最後にコマンドを案内する）。
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_PORT = 4311;
const dir = process.env.REEL_STUDIO_HOME?.trim() || path.join(os.homedir(), '.reel-studio');
const file = path.join(dir, 'settings.json');

const args = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const numberOption = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const n = Number(args[i + 1]);
  if (!Number.isInteger(n) || n < 1 || n > 65535) fail(`${name} にはポート番号を付けてください`);
  args.splice(i, 2);
  return n;
};
const port = numberOption('--port');
const https = numberOption('--https') ?? 8443;
const off = args.includes('--off');
const unknown = args.find((a) => a.startsWith('--') && a !== '--off');
if (unknown) fail(`分からない指定です: ${unknown}`);
if (port !== undefined && port < 1024) fail('--port は 1024 以上にしてください');
const given = args.filter((a) => !a.startsWith('--'));

/** この PC の Tailscale の状態（ログイン名と tailnet 上の名前）。取れなければ null */
const tailscale = () => {
  try {
    const j = JSON.parse(execFileSync('tailscale', ['status', '--json'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}));
    return {login: j.User?.[j.Self?.UserID]?.LoginName ?? null, name: String(j.Self?.DNSName ?? '').replace(/\.$/, '') || null};
  } catch {
    return null;
  }
};

let s = {version: 1};
if (fs.existsSync(file)) {
  try {
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail(`${file} を読めません: ${e.message}`);
  }
}
const remote = {enabled: false, port: DEFAULT_PORT, logins: [], ...(s.remote ?? {})};
const ts = off ? null : tailscale();
if (off) remote.enabled = false;
else {
  const logins = given.length ? given : remote.logins.length ? remote.logins : ts?.login ? [ts.login] : [];
  if (!logins.length) fail('Tailscale のログイン名を調べられませんでした。`node scripts/set-remote.mjs you@github` のように指定してください（`tailscale status` で確認できます）');
  remote.logins = [...new Set(logins.map((l) => l.trim()).filter(Boolean))];
  remote.enabled = true;
  // クラウド版の「映像つきで開く」の行き先。この PC の Tailscale 名が分かるときだけ入れる
  if (ts?.name) remote.url = `https://${ts.name}${https === 443 ? '' : `:${https}`}/`;
}
if (port !== undefined) remote.port = port;
s.remote = remote;

fs.mkdirSync(dir, {recursive: true});
const tmp = `${file}.${process.pid}.tmp`;
fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', {encoding: 'utf8', mode: 0o600});
fs.renameSync(tmp, file);

console.log(`保存しました: ${file}`);
console.log(`  enabled ${remote.enabled}`);
console.log(`  port    ${remote.port}`);
console.log(`  logins  ${remote.logins.join(', ') || '(なし)'}`);
console.log(`  url     ${remote.url ?? '(未設定。クラウド版に「映像つきで開く」は出ません)'}`);
if (off) {
  console.log('次: Reel Studio を起動し直す。Tailscale 側の転送も止めるなら:');
  console.log(`  tailscale serve --https=${https} off`);
} else {
  console.log('次:');
  console.log('  1. Reel Studio を起動し直す（起動時のログに「スマホ用の口」と出ます）');
  console.log('  2. Tailscale に転送を頼む（1 回だけ。PC を再起動しても残ります）');
  console.log(`       tailscale serve --bg --https=${https} http://127.0.0.1:${remote.port}`);
  console.log(`  3. スマホ（同じ Tailscale に入っている端末）で開く: ${remote.url ?? `https://<この PC の Tailscale 名>${https === 443 ? '' : `:${https}`}/`}`);
}
