import type { TokenInfo } from '@/app/lib/api/auth';

export const AUTH_COOKIE_NAMES = ['accessToken', 'refreshToken'] as const;
const ACTIVE_SESSION_COOKIE = 'reelstamp-auth-session';
const SIGNED_OUT = 'signed-out';
const SWITCHED_SESSION_PREFIX = 'switched:';
const SESSION_SLOT = /^[a-zA-Z0-9_-]{1,100}$/;
type CookieOptions = { httpOnly: boolean; secure: boolean; sameSite: 'lax'; path: string; expires: Date };
type CookieReader = { get(name: string): { value: string } | undefined };
type TokenCookieNames = readonly [string, string];
export type CookieWriter = {
  set(name: string, value: string, options: CookieOptions): unknown;
  delete(name: string): unknown;
};

export function tokenCookieOptions(expiresAt: string): CookieOptions {
  const expires = new Date(expiresAt);
  if (!Number.isFinite(expires.getTime())) throw new Error('Invalid token expiry');
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', expires };
}

function sessionCookieNames(sessionId: string): TokenCookieNames {
  return [`reelstamp-access-${sessionId}`, `reelstamp-refresh-${sessionId}`];
}

export function tokenCookieNames(store: CookieReader): TokenCookieNames {
  const slot = store.get(ACTIVE_SESSION_COOKIE)?.value;
  if (slot === undefined) return AUTH_COOKIE_NAMES;
  const sessionId = slot.startsWith(SWITCHED_SESSION_PREFIX) ? slot.slice(SWITCHED_SESSION_PREFIX.length) : slot;
  return sessionCookieNames(SESSION_SLOT.test(sessionId) ? sessionId : SIGNED_OUT);
}

export function isSwitchedSession(store: CookieReader, sessionId: unknown): boolean {
  return typeof sessionId === 'string' && SESSION_SLOT.test(sessionId) &&
    store.get(ACTIVE_SESSION_COOKIE)?.value === SWITCHED_SESSION_PREFIX + sessionId;
}

export function readTokenCookies(store: CookieReader, [accessName, refreshName] = tokenCookieNames(store)) {
  return { accessToken: store.get(accessName)?.value, refreshToken: store.get(refreshName)?.value };
}

export function saveTokenCookies(store: CookieWriter, info: TokenInfo, names: TokenCookieNames = AUTH_COOKIE_NAMES) {
  store.set(names[0], info.accessToken, tokenCookieOptions(info.accessTokenExpiresAt));
  store.set(names[1], info.refreshToken, tokenCookieOptions(info.refreshTokenExpiresAt));
}

export function clearTokenCookies(store: Pick<CookieWriter, 'delete'>, names: TokenCookieNames = AUTH_COOKIE_NAMES) {
  for (const name of names) store.delete(name);
}

export function saveLoginTokenCookies(store: CookieWriter, info: TokenInfo, source: CookieReader,
    { scopeSession = false } = {}) {
  if (!scopeSession && source.get(ACTIVE_SESSION_COOKIE) === undefined) {
    saveTokenCookies(store, info);
    return;
  }
  const sessionId = info.sessionId;
  if (typeof sessionId !== 'string' || !SESSION_SLOT.test(sessionId) || sessionId === SIGNED_OUT) {
    throw new Error('Invalid session ID');
  }
  const previous = tokenCookieNames(source);
  const next = sessionCookieNames(sessionId);
  const options = tokenCookieOptions(info.refreshTokenExpiresAt);
  if (previous[0] !== next[0]) clearTokenCookies(store, previous);
  saveTokenCookies(store, info, next);
  // A late refresh from a previous account can only write to its own token cookies.
  store.set(ACTIVE_SESSION_COOKIE, scopeSession ? SWITCHED_SESSION_PREFIX + sessionId : sessionId, options);
}

export function clearLoginTokenCookies(store: CookieWriter & CookieReader) {
  const scopedSession = store.get(ACTIVE_SESSION_COOKIE) !== undefined;
  clearTokenCookies(store, tokenCookieNames(store));
  if (scopedSession) {
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    store.set(ACTIVE_SESSION_COOKIE, SIGNED_OUT, tokenCookieOptions(expiresAt));
  }
}

// Decoding is only a scheduling hint. Backend verifies signatures, ownership and revocation.
export function shouldRefreshAccessToken(token?: string, now = Date.now()): boolean {
  if (!token) return true;
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return claims.type !== 'ACCESS' || typeof claims.sid !== 'string' ||
      typeof claims.exp !== 'number' || claims.exp * 1000 <= now + 30_000;
  } catch { return true; }
}
