// スマホから PC 版を開く URL（Tailscale。docs/remote.md）の受け渡し。
// PC のワーカーが設定から読んでクラウドへ送り、クラウド版の画面が「映像つきで開く」の行き先に使う。

/** 受け取った値が、そのまま移動先にしてよい URL か（https だけ。認証情報つきは通さない）。だめなら null */
export const safeRemoteUrl = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.origin + '/';
  } catch {
    return null;
  }
};

/** 設定から、いま案内してよい URL を出す。口が無効・ログイン名なし・URL 未設定なら null */
export const remoteUrlOf = (remote: {enabled: boolean; logins: readonly string[]; url?: string}): string | null =>
  remote.enabled && remote.logins.length ? safeRemoteUrl(remote.url) : null;

/** PC 版で同じ案件を開く URL（案件は ?p= で渡す。src/state/store.tsx と同じ決まり） */
export const openOnPcHref = (remoteUrl: string, slug: string | null): string => {
  const u = new URL(remoteUrl);
  if (slug) u.searchParams.set('p', slug);
  return u.toString();
};
