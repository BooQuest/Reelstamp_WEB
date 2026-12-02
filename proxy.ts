import { englishEnabled, LOCALE_COOKIE, resolveLocale } from '@/app/i18n/config';
import { NextRequest, NextResponse } from 'next/server';
import { refreshTokens } from '@/app/lib/auth/refresh';
import { clearTokenCookies, readTokenCookies, saveTokenCookies, shouldRefreshAccessToken, tokenCookieNames } from '@/app/lib/auth/token-cookies';
import { requireSameOrigin, authRouteError } from '@/app/lib/auth/route-helpers';
import { errorStatus } from '@/app/lib/auth/server-errors';
import { ACCOUNT_SWITCH_STATE } from '@/app/lib/auth/account-switch';

export async function proxy(request: NextRequest) {
  if (request.method === 'GET' && request.nextUrl.pathname === '/login' &&
      ACCOUNT_SWITCH_STATE.test(request.nextUrl.searchParams.get('state') ?? '')) {
    // The same registered callback URL serves switching without loading page analytics.
    return NextResponse.rewrite(new URL('/api/auth/account-switch/callback', request.url));
  }
  if (request.nextUrl.pathname === '/account/delete/status' ||
      request.nextUrl.pathname === '/account/kakao-email/callback') return NextResponse.next();
  const { accessToken, refreshToken } = readTokenCookies(request.cookies);
  if (request.nextUrl.pathname.startsWith('/api/')) {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
        (accessToken || refreshToken)) {
      try { requireSameOrigin(request); } catch (error) { return authRouteError(error); }
    }
    return NextResponse.next();
  }
  // Route Handlers / Server Actions own their response cookies. No rotation on logout or callbacks.
  if (!['GET', 'HEAD'].includes(request.method) || request.headers.has('next-action')) return NextResponse.next();
  if (!refreshToken || !shouldRefreshAccessToken(accessToken)) return NextResponse.next();
  const names = tokenCookieNames(request.cookies);
  try {
    const info = await refreshTokens(refreshToken);
    request.cookies.set(names[0], info.accessToken);
    request.cookies.set(names[1], info.refreshToken);
    const headers = new Headers(request.headers);
    headers.set('cookie', request.cookies.toString());
    const response = NextResponse.next({ request: { headers } });
    saveTokenCookies(response.cookies, info, names);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    if (errorStatus(error) !== 401) {
      // Preserve credentials; rendering will present a retryable error, not log the user out.
      return new NextResponse(resolveLocale(request.cookies.get(LOCALE_COOKIE)?.value, englishEnabled()) === 'en' ? 'Could not connect to the sign-in service. Please refresh shortly.' : '로그인 서버에 연결하지 못했습니다. 잠시 후 새로고침해 주세요.', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '5' },
      });
    }
    request.cookies.delete(names[0]);
    request.cookies.delete(names[1]);
    const headers = new Headers(request.headers);
    headers.set('cookie', request.cookies.toString());
    const response = NextResponse.next({ request: { headers } });
    clearTokenCookies(response.cookies, names);
    return response;
  }
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|images/|fonts/|robots.txt|sitemap.xml).*)'],
};
