// PC 版サーバーに入ってきたリクエストを通してよいかの判定（API キー以外）。
//
// 口は 2 つある:
//   - いつもの口（127.0.0.1:<ポート>）……この PC の画面・デスクトップアプリ・CLI が使う。
//     デスクトップ版はトークン必須。ブラウザからは localhost のオリジンだけ通す
//   - スマホ用の口（127.0.0.1:<settings.remote.port>）……`tailscale serve` の転送先。
//     Tailscale が付ける本人確認ヘッダ（Tailscale-User-Login）が許可リストにあるときだけ通す。
//     デスクトップ版のトークンは求めない（スマホのブラウザは持っていないため）
//
// スマホ用の口でも別サイトからのリクエスト（CSRF）は弾く。本人のスマホで開いた別サイトからの
// リクエストにも Tailscale は本人確認ヘッダを付けるので、ヘッダだけでは守れない。
// 詳細は docs/remote.md。

type Headers = Record<string, string | string[] | undefined>;

export type AccessInput = {
  method: string;
  headers: Headers;
  /** リクエストが入ってきた待ち受けポート */
  localPort: number | undefined;
  /** スマホ用の口のポート。開いていなければ null */
  remotePort: number | null;
  /** スマホ用の口に入れる Tailscale のログイン名 */
  remoteLogins: readonly string[];
  /** デスクトップ版が起動時に決めるトークン。デスクトップ版でなければ undefined */
  desktopToken: string | undefined;
};

export type AccessResult = {ok: true; via: 'local' | 'remote'; login?: string} | {ok: false; error: string};

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
const deny = (error: string): AccessResult => ({ok: false, error});

/** Origin が、このリクエストの宛先（Host / X-Forwarded-Host）と同じホストか */
const originMatchesHost = (origin: string, headers: Headers): boolean => {
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  return [one(headers['x-forwarded-host']), one(headers.host)].some((h) => h?.toLowerCase() === host);
};

const judgeRemote = (input: AccessInput): AccessResult => {
  const {headers} = input;
  const login = one(headers['tailscale-user-login']);
  if (!login) return deny('Tailscale 経由で開いてください（本人確認の情報がありません）');
  if (!input.remoteLogins.some((l) => l.trim().toLowerCase() === login.toLowerCase())) return deny(`この Tailscale アカウントは許可されていません: ${login}`);
  // 別サイトからのリクエストを弾く。Sec-Fetch-Site はブラウザが付け、ページの JS からは書き換えられない
  const site = one(headers['sec-fetch-site']);
  if (site) {
    // リンクや URL 入力で画面を開くのは別サイト発でも通す（読むだけで、応答は相手のサイトに渡らない）
    const opening = one(headers['sec-fetch-mode']) === 'navigate' && (input.method === 'GET' || input.method === 'HEAD');
    if (site !== 'same-origin' && site !== 'none' && !opening) return deny('別サイトからのリクエストは受け付けません');
  } else {
    // Sec-Fetch-Site を付けない古いブラウザ・ブラウザ以外。Origin があれば宛先と同じホストに限る
    const origin = one(headers.origin);
    if (origin && !originMatchesHost(origin, headers)) return deny(`別オリジンからのリクエストは受け付けません: ${origin}`);
  }
  return {ok: true, via: 'remote', login};
};

export const judgeAccess = (input: AccessInput): AccessResult => {
  if (input.remotePort !== null && input.localPort === input.remotePort) return judgeRemote(input);
  if (input.desktopToken && one(input.headers['x-reel-desktop-token']) !== input.desktopToken) return deny('Reel Studioアプリからアクセスしてください');
  // 外部サイトからの CSRF（勝手にファイルを書き換える・ダイアログを出す）を弾く。
  // Origin が付かないリクエスト（CLI・curl）はそのまま通す
  const origin = one(input.headers.origin);
  if (origin && !LOCAL_ORIGIN.test(origin)) return deny(`別オリジンからのリクエストは受け付けません: ${origin}`);
  return {ok: true, via: 'local'};
};
