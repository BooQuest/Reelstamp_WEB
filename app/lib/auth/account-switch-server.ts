import 'server-only';

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { ACCOUNT_SWITCH_STATE, accountSwitchReturnPath, isAccountSwitchProvider } from './account-switch';
import { googleWebConfig } from './google-web-config';
import type { LoginOAuthProvider } from './loginRedirect';
import { createGoogleOAuthNonce } from './oauth-state';
import { requireSameOrigin } from './route-helpers';
import { AuthRequestError, unavailableAuth } from './server-errors';

export const ACCOUNT_SWITCH_COOKIE = 'reelstamp-account-switch';
export const SWITCH_COOKIE_OPTIONS = {
  httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/auth/account-switch', maxAge: 600,
} as const;

interface SwitchAttempt {
  userId: number;
  provider: LoginOAuthProvider;
  state: string;
  transactionId: string;
  codeVerifier: string;
  nonce?: string;
  redirectUri: string;
  returnPath: string;
  expiresAt: number;
}

export function createAccountSwitchProof(provider: LoginOAuthProvider) {
  const codeVerifier = randomBytes(32).toString('base64url');
  return {
    state: 'switch_' + randomBytes(32).toString('base64url'),
    codeVerifier,
    codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
    nonce: provider === 'GOOGLE' ? createGoogleOAuthNonce() : undefined,
  };
}

export function readAccountSwitchAttempt(request: NextRequest, state: unknown): SwitchAttempt {
  requireSameOrigin(request);
  const failure = new AuthRequestError(403, 'FORBIDDEN', '계정 전환을 다시 시작해 주세요.');
  const cookie = request.cookies.get(ACCOUNT_SWITCH_COOKIE)?.value;
  if (!cookie || typeof state !== 'string' || !ACCOUNT_SWITCH_STATE.test(state)) throw failure;
  let attempt: SwitchAttempt;
  try { attempt = JSON.parse(cookie); } catch { throw failure; }
  if (!attempt || !ACCOUNT_SWITCH_STATE.test(attempt.state) || !timingSafeEqual(Buffer.from(attempt.state), Buffer.from(state)) ||
      !isAccountSwitchProvider(attempt.provider) || !Number.isSafeInteger(attempt.userId) || attempt.userId <= 0 ||
      !/^[0-9a-f-]{36}$/i.test(attempt.transactionId) || !/^[A-Za-z0-9_-]{43}$/.test(attempt.codeVerifier) ||
      attempt.redirectUri !== request.headers.get('origin') + '/login' || !Number.isFinite(attempt.expiresAt) ||
      attempt.expiresAt <= Date.now()) throw failure;
  return { ...attempt, returnPath: accountSwitchReturnPath(attempt.returnPath) };
}

function config(provider: LoginOAuthProvider) {
  switch (provider) {
    case 'GOOGLE':
      return { ...googleWebConfig(), authorization: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token' };
    case 'KAKAO':
      return {
        clientId: process.env.KAKAO_REST_API_KEY || process.env.NEXT_PUBLIC_KAKAO_REST_API_KEY,
        clientSecret: process.env.KAKAO_CLIENT_SECRET,
        authorization: 'https://kauth.kakao.com/oauth/authorize',
        token: 'https://kauth.kakao.com/oauth/token',
      };
    case 'NAVER':
      return {
        clientId: process.env.NEXT_PUBLIC_NAVER_CLIENT_ID,
        clientSecret: process.env.NAVER_CLIENT_SECRET,
        authorization: 'https://nid.naver.com/oauth2.0/authorize',
        token: 'https://nid.naver.com/oauth2.0/token',
      };
  }
}

export function switchAuthorizationUrl(provider: LoginOAuthProvider, redirectUri: string, proof: { state: string; nonce?: string }) {
  const { clientId, clientSecret, authorization } = config(provider);
  if (!clientId || (provider !== 'KAKAO' && !clientSecret)) throw unavailableAuth();
  const url = new URL(authorization);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state: proof.state,
  }).toString();
  if (provider === 'GOOGLE' && proof.nonce) {
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('nonce', proof.nonce);
    url.searchParams.set('prompt', 'select_account');
  } else if (provider === 'KAKAO') {
    url.searchParams.set('prompt', 'select_account');
  } else if (provider === 'NAVER') {
    url.searchParams.set('auth_type', 'reauthenticate');
  }
  return url.toString();
}

export async function exchangeSwitchCode(attempt: SwitchAttempt, code: string) {
  const { provider, state, redirectUri, nonce } = attempt;
  const { clientId, clientSecret, token } = config(provider);
  if (!clientId) throw unavailableAuth();
  const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code });
  if (provider === 'NAVER') body.set('state', state);
  else body.set('redirect_uri', redirectUri);
  if (clientSecret) body.set('client_secret', clientSecret);
  const upstream = await fetch(token, {
    method: 'POST', body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  if (!upstream.ok) throw unavailableAuth();
  const result = await upstream.json();
  if (provider === 'GOOGLE') {
    const { bffSecret } = googleWebConfig();
    if (typeof result.id_token !== 'string' || !result.id_token || !nonce) throw unavailableAuth();
    return { credentials: { idToken: result.id_token, nonce }, headers: { 'X-Reelstamp-Google-Web-Secret': bffSecret } };
  }
  if (typeof result.access_token !== 'string' || !result.access_token) throw unavailableAuth();
  return { credentials: { accessToken: result.access_token }, headers: {} };
}
