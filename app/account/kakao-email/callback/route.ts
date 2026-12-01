import { NextRequest, NextResponse } from 'next/server';
import { getMutableServerApiClient } from '@/app/lib/api/server-client';
import { KAKAO_EMAIL_RESULT_PARAM, safeKakaoEmailReturnPath } from '@/app/lib/auth/kakao-email';
import { kakaoEmailCookieName, KAKAO_EMAIL_COOKIE_OPTIONS, readKakaoEmailContext } from '@/app/lib/auth/kakao-email-server';

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const transactionId = params.get('transactionId');
  const cookieName = params.get('purpose') === 'kakao_email' ? kakaoEmailCookieName(transactionId) : null;
  const context = cookieName ? readKakaoEmailContext(request, cookieName) : null;
  let result = 'retry';

  if (context) {
    const code = params.get('code');
    const error = params.get('error');
    if (error === 'access_denied') {
      result = 'canceled';
    } else if (!error && code && /^[A-Za-z0-9_-]{1,128}$/.test(code)) {
      try {
        const api = await getMutableServerApiClient({ expectedUserId: context.userId, retryAuthentication: false });
        const { data: envelope } = await api.post('/api/user/me/kakao-email/complete', {
          transactionId, code, codeVerifier: context.codeVerifier,
        });
        if (envelope.success) {
          switch (envelope.data?.status) {
            case 'VERIFIED': result = ''; break;
            case 'EMAIL_UNAVAILABLE': result = 'unavailable'; break;
            case 'ACCOUNT_MISMATCH': result = 'account-mismatch'; break;
          }
        }
      } catch {
        // The redirected page reads current account status again, including after an ambiguous timeout.
      }
    }
  }

  const returnPath = safeKakaoEmailReturnPath(context?.returnPath);
  const destination = new URL(returnPath, 'https://reelstamp.invalid');
  if (result) destination.searchParams.set(KAKAO_EMAIL_RESULT_PARAM, result);
  const response = new NextResponse(null, {
    status: 303,
    headers: {
      Location: destination.pathname + destination.search + destination.hash,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
  if (cookieName && context) response.cookies.set(cookieName, '', { ...KAKAO_EMAIL_COOKIE_OPTIONS, maxAge: 0 });
  return response;
}
