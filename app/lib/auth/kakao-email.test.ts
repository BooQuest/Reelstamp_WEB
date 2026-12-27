// @vitest-environment node
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/auth/kakao-email/start/route';
import { GET } from '@/app/account/kakao-email/callback/route';
import { KAKAO_EMAIL_CALLBACK, safeKakaoEmailReturnPath } from './kakao-email';
import { kakaoEmailCookieName } from './kakao-email-server';

const { client, post } = vi.hoisted(() => ({ client: vi.fn(), post: vi.fn() }));
vi.mock('@/app/lib/api/server-client', () => ({ getMutableServerApiClient: client }));

const origin = 'https://web.test';
const transactionId = '381cb4dc-065b-48c7-86b3-7d226cbb77b9';
const cookieName = kakaoEmailCookieName(transactionId)!;
const authorizationUrl = 'https://kauth.kakao.com/oauth/authorize?state=testing';
const returnPath = '/reels-maker?sessionId=5#preview';
const codeVerifier = 'a'.repeat(43);

beforeEach(() => {
  vi.resetAllMocks();
  client.mockResolvedValue({ post });
});

function startRequest(requestOrigin: string) {
  return new NextRequest(`${origin}/api/auth/kakao-email/start`, {
    method: 'POST',
    headers: { origin: requestOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 7, returnPath }),
  });
}

function callbackRequest(query: string, callbackCookieName = cookieName) {
  const cookie = encodeURIComponent(JSON.stringify({ userId: 7, codeVerifier, returnPath }));
  return new NextRequest(`${origin}${KAKAO_EMAIL_CALLBACK}?purpose=kakao_email&transactionId=${transactionId}&${query}`, {
    headers: { cookie: `${callbackCookieName}=${cookie}` },
  });
}

it('starts on the same origin and keeps the PKCE verifier in an HttpOnly cookie for this transaction', async () => {
  post.mockResolvedValue({ data: { success: true, data: { transactionId, authorizationUrl } } });
  const response = await POST(startRequest(origin));
  expect(await response.json()).toEqual({ authorizationUrl });
  const cookie = response.cookies.get(cookieName)!;
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'lax', maxAge: 600, path: KAKAO_EMAIL_CALLBACK });
  const context = JSON.parse(cookie.value);
  expect(context).toMatchObject({ userId: 7, returnPath });
  expect(client).toHaveBeenCalledWith({ expectedUserId: 7, retryAuthentication: false });
  expect(post).toHaveBeenCalledWith('/api/user/me/kakao-email/start', {
    platform: 'web', redirectUri: origin + KAKAO_EMAIL_CALLBACK,
    codeChallenge: createHash('sha256').update(context.codeVerifier).digest('base64url'),
  });
});

it('rejects a cross-origin attempt before starting a transaction', async () => {
  expect((await POST(startRequest('https://external.test'))).status).toBe(403);
  expect(client).not.toHaveBeenCalled();
});

it('completes the original transaction and redirects without transfer credentials', async () => {
  post.mockResolvedValue({ data: { success: true, data: { status: 'VERIFIED' } } });
  const response = await GET(callbackRequest('code=handoff-proof'));
  expect(post).toHaveBeenCalledWith('/api/user/me/kakao-email/complete', {
    transactionId, code: 'handoff-proof', codeVerifier,
  });
  expect(client).toHaveBeenCalledWith({ expectedUserId: 7, retryAuthentication: false });
  expect(response.status).toBe(303);
  expect(response.headers.get('Location')).toBe(returnPath);
  expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(response.cookies.get(cookieName)?.maxAge).toBe(0);
});

it('returns to the same screen on cancellation and leaves other transactions alone', async () => {
  const response = await GET(callbackRequest('error=access_denied'));
  expect(response.headers.get('Location')).toBe('/reels-maker?sessionId=5&kakaoEmailResult=canceled#preview');
  const stale = await GET(callbackRequest('code=handoff-proof', 'unrelated-transaction'));
  expect(stale.headers.get('Location')).toBe('/templates?kakaoEmailResult=retry');
  expect(stale.headers.get('Set-Cookie')).toBeNull();
  expect(client).not.toHaveBeenCalled();
});

it.each([
  ['EMAIL_UNAVAILABLE', 'unavailable'],
  ['ACCOUNT_MISMATCH', 'account-mismatch'],
])('returns a safe retry reason for %s', async (status, expected) => {
  post.mockResolvedValue({ data: { success: true, data: { status } } });
  const response = await GET(callbackRequest('code=handoff-proof'));
  expect(response.headers.get('Location')).toBe(`/reels-maker?sessionId=5&kakaoEmailResult=${expected}#preview`);
});

it.each(['//external.test', '/%2e%2e//external.test', '/templates/../login', '/api/auth/session', KAKAO_EMAIL_CALLBACK])(
  'keeps callback redirects on a product route for %s', path => {
    expect(safeKakaoEmailReturnPath(path)).toBe('/templates');
  },
);
