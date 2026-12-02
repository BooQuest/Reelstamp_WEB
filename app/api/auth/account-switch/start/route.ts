import type { NextRequest } from 'next/server';
import { getMutableServerApiClient } from '@/app/lib/api/server-client';
import { accountSwitchReturnPath, isAccountSwitchProvider } from '@/app/lib/auth/account-switch';
import { ACCOUNT_SWITCH_COOKIE, SWITCH_COOKIE_OPTIONS, createAccountSwitchProof, switchAuthorizationUrl } from '@/app/lib/auth/account-switch-server';
import { authJson, authRouteError, readAuthRequestBody, requireSameOrigin } from '@/app/lib/auth/route-helpers';
import { AuthRequestError, unavailableAuth } from '@/app/lib/auth/server-errors';

export async function POST(request: NextRequest) {
  try {
    requireSameOrigin(request);
    const { userId, provider, returnPath } = await readAuthRequestBody(request);
    if (typeof userId !== 'number' || !Number.isSafeInteger(userId) || userId <= 0 ||
        !isAccountSwitchProvider(provider)) {
      throw new AuthRequestError(400, 'INVALID_REQUEST', '올바르지 않은 요청입니다.');
    }
    const { codeChallenge, ...proof } = createAccountSwitchProof(provider);
    const redirectUri = request.headers.get('origin') + '/login';
    const authorizationUrl = switchAuthorizationUrl(provider, redirectUri, proof);
    const api = await getMutableServerApiClient({ expectedUserId: userId, retryAuthentication: false });
    const { data: result } = await api.post('/api/user/me/account-switch/start', {
      provider, platform: 'web', codeChallenge, nonce: proof.nonce,
    }, { timeout: 15_000 });
    const transactionId = result.data?.transactionId;
    if (!result.success || typeof transactionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(transactionId)) {
      throw unavailableAuth();
    }
    const response = authJson({ authorizationUrl });
    response.cookies.set(ACCOUNT_SWITCH_COOKIE, JSON.stringify({
      ...proof, userId, provider, transactionId, redirectUri, returnPath: accountSwitchReturnPath(returnPath),
      expiresAt: Date.now() + SWITCH_COOKIE_OPTIONS.maxAge * 1000,
    }), SWITCH_COOKIE_OPTIONS);
    return response;
  } catch (error) {
    return authRouteError(error);
  }
}
