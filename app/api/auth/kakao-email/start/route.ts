import { createHash, randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { getMutableServerApiClient } from '@/app/lib/api/server-client';
import { authJson, authRouteError, readAuthRequestBody, requireSameOrigin } from '@/app/lib/auth/route-helpers';
import { AuthRequestError } from '@/app/lib/auth/server-errors';
import { KAKAO_EMAIL_CALLBACK, safeKakaoEmailReturnPath } from '@/app/lib/auth/kakao-email';
import { kakaoEmailCookieName, KAKAO_EMAIL_COOKIE_OPTIONS } from '@/app/lib/auth/kakao-email-server';

export async function POST(request: NextRequest) {
  try {
    requireSameOrigin(request);
    const { userId, returnPath } = await readAuthRequestBody(request);
    if (typeof userId !== 'number' || !Number.isSafeInteger(userId) || userId <= 0) {
      throw new AuthRequestError(400, 'INVALID_REQUEST', '올바르지 않은 요청입니다.');
    }
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const redirectUri = new URL(KAKAO_EMAIL_CALLBACK, request.headers.get('origin')!).toString();
    const api = await getMutableServerApiClient({ expectedUserId: userId, retryAuthentication: false });
    const { data: envelope } = await api.post('/api/user/me/kakao-email/start', {
      platform: 'web', redirectUri, codeChallenge,
    });
    const { transactionId, authorizationUrl } = envelope.data ?? {};
    const cookieName = kakaoEmailCookieName(transactionId);
    if (!envelope.success || !cookieName ||
        typeof authorizationUrl !== 'string') throw new Error('Invalid Kakao email transaction');
    const destination = new URL(authorizationUrl);
    if (destination.origin !== 'https://kauth.kakao.com' || destination.pathname !== '/oauth/authorize') {
      throw new Error('Invalid Kakao authorization URL');
    }
    const response = authJson({ authorizationUrl });
    response.cookies.set(cookieName, JSON.stringify({
      userId, codeVerifier, returnPath: safeKakaoEmailReturnPath(returnPath),
    }), KAKAO_EMAIL_COOKIE_OPTIONS);
    return response;
  } catch (error) {
    return authRouteError(error);
  }
}
