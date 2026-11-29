// 外部から使うための API キー（Authorization: Bearer <キー>）の決まり。純粋（Node にもブラウザにも寄らない）。
//
// キーは「画面にログインした本人」と同じことができる鍵だが、次のものはキーでは通さない:
//   - 設定の読み書き（他サービスの API キーが入っている）と、接続テスト・ログイン操作
//   - アプリの更新・再起動、PC でダイアログやエクスプローラーを開く操作
//   - ログイン・通知の登録・ワーカー専用の口
// MCP のツール（shared/mcp/tools.ts）はここに挙げた口を使わない。

export const bearerOf = (authorization: string | string[] | undefined): string => {
  const v = Array.isArray(authorization) ? authorization[0] : authorization;
  const m = /^Bearer\s+(.+)$/i.exec((v ?? '').trim());
  return m ? m[1].trim() : '';
};

/** 長さと中身の両方を、途中で打ち切らずに比べる */
export const sameKey = (got: string, expected: string): boolean => {
  if (!got || !expected) return false;
  let diff = got.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= (got.charCodeAt(i % got.length) ^ expected.charCodeAt(i)) & 0xffff;
  return diff === 0;
};

const BLOCKED_PREFIXES = ['/api/settings', '/api/version', '/api/modal/settings', '/api/modal/test-sdk', '/api/pick-folder', '/api/fixed-materials/open', '/api/push', '/api/auth', '/api/worker'];

/** API キーでは使えない口なら理由を返す。使えるなら null */
export const apiKeyBlocked = (path: string): string | null => {
  const p = path.split('?')[0].replace(/\/+$/, '');
  return BLOCKED_PREFIXES.some((b) => p === b || p.startsWith(`${b}/`)) ? 'この操作は API キーではできません（Reel Studio の画面から行ってください）' : null;
};

/** 新しいキーの見た目。先頭で Reel Studio のキーだと分かるようにする */
export const API_KEY_PREFIX = 'reel_';
