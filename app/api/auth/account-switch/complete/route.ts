import type { NextRequest } from 'next/server';
import type { LoginResponseData, WebApiResponse } from '@/app/lib/api/auth';
import { getMutableServerApiClient } from '@/app/lib/api/server-client';
import { ACCOUNT_SWITCH_RESULT } from '@/app/lib/auth/account-switch';
import { ACCOUNT_SWITCH_COOKIE, SWITCH_COOKIE_OPTIONS, exchangeSwitchCode, readAccountSwitchAttempt } from '@/app/lib/auth/account-switch-server';
import { requireTokenInfo } from '@/app/lib/auth/refresh';
import { authJson, readAuthRequestBody } from '@/app/lib/auth/route-helpers';
import { readTokenCookies, saveLoginTokenCookies } from '@/app/lib/auth/token-cookies';

type Completion = { status: 'SWITCHED' | 'SAME_ACCOUNT'; login?: LoginResponseData };

export async function POST(request: NextRequest) {
  let attempt: ReturnType<typeof readAccountSwitchAttempt>;
  let body: Record<string, unknown>;
  try {
    body = await readAuthRequestBody(request);
    attempt = readAccountSwitchAttempt(request, body.state);
  } catch {
    return authJson({ result: 'failed', returnPath: '/profile?' + ACCOUNT_SWITCH_RESULT + '=failed' });
  }

  let tokens: ReturnType<typeof requireTokenInfo> | undefined;
  let result = body.error === 'access_denied' ? 'canceled' : 'failed';
  const { accessToken, refreshToken } = readTokenCookies(request.cookies);
  if (!body.error && typeof body.code === 'string' && body.code.length > 0 && body.code.length <= 2048 &&
      (accessToken || refreshToken)) {
    try {
      const api = await getMutableServerApiClient({ expectedUserId: attempt.userId, retryAuthentication: false });
      const { credentials, headers } = await exchangeSwitchCode(attempt, body.code);
      const { data: response } = await api.post<WebApiResponse<Completion>>('/api/user/me/account-switch/complete', {
        transactionId: attempt.transactionId, codeVerifier: attempt.codeVerifier, ...credentials,
      }, { headers, timeout: 15_000 });
      const completion = response.data;
      const target = completion?.login?.userInfo;
      const targetId = target?.id ?? target?.userId;
      if (response.success && completion.status === 'SWITCHED' && completion.login &&
          typeof targetId === 'number' && Number.isSafeInteger(targetId) && targetId > 0 &&
          targetId !== attempt.userId && target?.provider === attempt.provider) {
        tokens = requireTokenInfo(completion.login.tokenInfo);
        result = 'switched';
      } else if (response.success && completion.status === 'SAME_ACCOUNT') {
        result = 'same';
      }
    } catch {
      // The original session remains usable when exchange or verification fails.
    }
  }
  const destination = new URL(result === 'switched' ? '/profile' : attempt.returnPath, 'https://reelstamp.invalid');
  if (result === 'failed' || result === 'canceled') destination.searchParams.set(ACCOUNT_SWITCH_RESULT, result);
  const response = authJson({ result, returnPath: destination.pathname + destination.search + destination.hash });
  response.cookies.set(ACCOUNT_SWITCH_COOKIE, '', { ...SWITCH_COOKIE_OPTIONS, maxAge: 0 });
  if (tokens) saveLoginTokenCookies(response.cookies, tokens, request.cookies, { scopeSession: true });
  return response;
}
