// @vitest-environment node
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET as callback } from '@/app/api/auth/account-switch/callback/route';
import { POST as start } from '@/app/api/auth/account-switch/start/route';
import { POST as complete } from '@/app/api/auth/account-switch/complete/route';
import { GET as session } from '@/app/api/auth/session/route';
import { proxy } from '@/proxy';
import { ACCOUNT_SWITCH_COOKIE } from './account-switch-server';
import { BROWSER_AUTH_LOCK } from './account-switch';
import { withBrowserAuthLock } from './browser-session';
import { clearLoginTokenCookies, readTokenCookies, saveLoginTokenCookies, saveTokenCookies, tokenCookieNames } from './token-cookies';
import type { TokenInfo } from '@/app/lib/api/auth';

const { client, post, get, incomingCookies } = vi.hoisted(() => ({
  client: vi.fn(), post: vi.fn(), get: vi.fn(), incomingCookies: vi.fn(),
}));
vi.mock('@/app/lib/api/server-client', () => ({ getMutableServerApiClient: client }));
vi.mock('next/headers', () => ({ cookies: incomingCookies }));

const origin = 'https://web.test';
const transactionId = '381cb4dc-065b-48c7-86b3-7d226cbb77b9';
const returnPath = '/reels-maker?sessionId=5#preview';
const state = 'switch_' + 'a'.repeat(43);
const codeVerifier = 'b'.repeat(43);
const tokens = (sessionId: string): TokenInfo => ({
  accessToken: 'access-' + sessionId, refreshToken: 'refresh-' + sessionId, sessionId, tokenType: 'Bearer',
  expiresIn: 900,
  accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
  refreshTokenExpiresAt: new Date(Date.now() + 9_000_000).toISOString(),
});

beforeEach(() => {
  vi.resetAllMocks();
  client.mockResolvedValue({ post, get });
  vi.stubEnv('KAKAO_REST_API_KEY', 'kakao-client-id');
  vi.stubEnv('NEXT_PUBLIC_NAVER_CLIENT_ID', 'naver-client-id');
  vi.stubEnv('NAVER_CLIENT_SECRET', 'naver-client-secret');
  vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'google-client-id');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'google-client-secret');
  vi.stubEnv('GOOGLE_WEB_BFF_SECRET', 'x'.repeat(32));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function startRequest(provider: string) {
  return new NextRequest(`${origin}/api/auth/account-switch/start`, {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 7, provider, returnPath }),
  });
}

function completionRequest(fields: Record<string, unknown>, member = true) {
  const attempt = encodeURIComponent(JSON.stringify({
    state, userId: 7, provider: 'KAKAO', transactionId, codeVerifier, redirectUri: origin + '/login',
    returnPath, expiresAt: Date.now() + 60_000,
  }));
  return new NextRequest(`${origin}/api/auth/account-switch/complete`, {
    method: 'POST',
    headers: {
      origin, 'Content-Type': 'application/json',
      cookie: `${ACCOUNT_SWITCH_COOKIE}=${attempt}${member ? '; accessToken=source-access' : ''}`,
    },
    body: JSON.stringify({ state, ...fields }),
  });
}

it.each([
  ['GOOGLE', 'accounts.google.com', 'prompt', 'select_account'],
  ['KAKAO', 'kauth.kakao.com', 'prompt', 'select_account'],
  ['NAVER', 'nid.naver.com', 'auth_type', 'reauthenticate'],
])('uses the existing web redirect for the %s switch and binds the provider to a temporary proof',
  async (provider, hostname, param, value) => {
    post.mockResolvedValue({ data: { success: true, data: { transactionId } } });
    const response = await start(startRequest(provider));
    const { authorizationUrl } = await response.json();
    const url = new URL(authorizationUrl);
    const cookie = response.cookies.get(ACCOUNT_SWITCH_COOKIE)!;
    const attempt = JSON.parse(cookie.value);
    expect(url.hostname).toBe(hostname);
    expect(url.searchParams.get(param)).toBe(value);
    expect(url.searchParams.get('redirect_uri')).toBe(origin + '/login');
    expect(url.searchParams.get('state')).toBe(attempt.state);
    if (provider === 'GOOGLE') expect(url.searchParams.get('nonce')).toBe(attempt.nonce);
    expect(cookie).toMatchObject({ maxAge: 600, sameSite: 'lax', httpOnly: true });
    expect(client).toHaveBeenCalledWith({ expectedUserId: 7, retryAuthentication: false });
    expect(post).toHaveBeenCalledWith('/api/user/me/account-switch/start', {
      provider, platform: 'web', nonce: attempt.nonce,
      codeChallenge: createHash('sha256').update(attempt.codeVerifier).digest('base64url'),
    }, { timeout: 15_000 });
  },
);

it('does not advertise Apple switching before it is verified in the browser', async () => {
  expect((await start(startRequest('APPLE'))).status).toBe(400);
  expect(client).not.toHaveBeenCalled();
});

it('uses /login for the provider callback without rendering the ordinary sign-in page', async () => {
  const request = new NextRequest(origin + '/login?code=secret-code&state=' + state);
  const response = await proxy(request);
  expect(response.headers.get('x-middleware-rewrite')).toBe(origin + '/api/auth/account-switch/callback');
  const bridge = await callback(request);
  expect(bridge.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(bridge.headers.get('Content-Security-Policy')).toContain("connect-src 'self'");
  expect(await bridge.text()).not.toContain('secret-code');
});

it('writes only the verified new member credentials when Kakao switching succeeds', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'kakao-proof' })));
  post.mockResolvedValue({ data: {
    success: true, data: { status: 'SWITCHED', login: { tokenInfo: tokens('new-session'), userInfo: { id: 12, provider: 'KAKAO' } } },
  } });

  const response = await complete(completionRequest({ code: 'provider-code' }));
  expect(await response.json()).toEqual({ result: 'switched', returnPath: '/profile' });
  expect(client).toHaveBeenCalledWith({ expectedUserId: 7, retryAuthentication: false });
  expect(post).toHaveBeenCalledWith('/api/user/me/account-switch/complete', {
    transactionId, codeVerifier, accessToken: 'kakao-proof',
  }, { headers: {}, timeout: 15_000 });
  expect(response.cookies.get('reelstamp-auth-session')?.value).toBe('switched:new-session');
  expect(readTokenCookies(response.cookies)).toEqual({
    accessToken: 'access-new-session', refreshToken: 'refresh-new-session',
  });
  expect(response.cookies.get(ACCOUNT_SWITCH_COOKIE)?.maxAge).toBe(0);
});

it('keeps the current account and location on cancellation or reselecting the same account', async () => {
  const canceled = await complete(completionRequest({ error: 'access_denied' }));
  expect(await canceled.json()).toEqual({
    result: 'canceled', returnPath: '/reels-maker?sessionId=5&accountSwitchResult=canceled#preview',
  });
  expect(canceled.cookies.get('reelstamp-auth-session')).toBeUndefined();
  expect(client).not.toHaveBeenCalled();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'kakao-proof' })));
  post.mockResolvedValue({ data: { success: true, data: { status: 'SAME_ACCOUNT' } } });
  const same = await complete(completionRequest({ code: 'provider-code' }));
  expect(await same.json()).toEqual({ result: 'same', returnPath });
  expect(same.cookies.get('reelstamp-auth-session')).toBeUndefined();
});

it('does not apply a callback after logout or erase the cookie for a newer attempt', async () => {
  const provider = vi.fn();
  vi.stubGlobal('fetch', provider);
  const loggedOut = await complete(completionRequest({ code: 'provider-code' }, false));
  expect(await loggedOut.json()).toMatchObject({ result: 'failed' });
  const stale = await complete(completionRequest({ state: 'switch_' + 'c'.repeat(43), code: 'provider-code' }));
  expect(await stale.json()).toMatchObject({ result: 'failed' });
  expect(stale.headers.get('Set-Cookie')).toBeNull();
  expect(provider).not.toHaveBeenCalled();
  expect(client).not.toHaveBeenCalled();
});

it('ignores delayed refreshes from previous account slots after a switch, logout and login', () => {
  const browser = NextResponse.next().cookies;
  saveTokenCookies(browser, tokens('legacy-a'));
  const firstSlot = tokenCookieNames(browser);
  saveLoginTokenCookies(browser, tokens('b'), browser, { scopeSession: true });
  const secondSlot = tokenCookieNames(browser);
  saveTokenCookies(browser, tokens('late-a'), firstSlot);
  expect(readTokenCookies(browser).accessToken).toBe('access-b');
  clearLoginTokenCookies(browser);
  saveTokenCookies(browser, tokens('late-b'), secondSlot);
  expect(readTokenCookies(browser)).toEqual({ accessToken: undefined, refreshToken: undefined });
  saveLoginTokenCookies(browser, tokens('c'), browser);
  saveTokenCookies(browser, tokens('later-b'), secondSlot);
  expect(readTokenCookies(browser).accessToken).toBe('access-c');
});

it('attests a completed switch only for the session verified by the backend', async () => {
  const browser = NextResponse.next().cookies;
  saveLoginTokenCookies(browser, tokens('b'), browser, { scopeSession: true });
  incomingCookies.mockResolvedValue(browser);
  get.mockResolvedValue({ data: { success: true, data: { sessionId: 'b', userInfo: { id: 12 } } } });
  expect(await (await session()).json()).toMatchObject({ data: { accountSwitched: true } });
  get.mockResolvedValue({ data: { success: true, data: { sessionId: 'c', userInfo: { id: 13 } } } });
  expect((await (await session()).json()).data.accountSwitched).toBeUndefined();
});

it('holds the account switch callback behind an already pending browser logout', async () => {
  let releaseLogout!: () => void;
  const blockingLogout = new Promise<void>(resolve => { releaseLogout = resolve; });
  let queue = Promise.resolve();
  const navigator = { locks: { request: vi.fn((name: string, callback: () => Promise<unknown>) => {
    expect(name).toBe(BROWSER_AUTH_LOCK);
    const result = queue.then(callback);
    queue = result.then(() => {}, () => {});
    return result;
  }) } };
  vi.stubGlobal('navigator', navigator);
  const logout = withBrowserAuthLock(() => blockingLogout);
  const fetch = vi.fn(async () => Response.json({ result: 'failed', returnPath: '/profile?accountSwitchResult=failed' }));
  const replace = vi.fn();
  const html = await callback(new NextRequest(origin + '/api/auth/account-switch/callback')).text();
  const script = html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)![1];
  const completion = runInNewContext(script, {
    URLSearchParams, AbortSignal, navigator, fetch, history: { replaceState: vi.fn() },
    location: { search: '?state=' + state + '&code=provider-code', replace },
  });
  expect(fetch).not.toHaveBeenCalled();
  releaseLogout();
  await logout;
  await completion;
  expect(fetch).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledWith('/profile?accountSwitchResult=failed');
});
