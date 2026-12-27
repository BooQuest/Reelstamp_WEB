import { getSafeLoginReturnUrl, LOGIN_HOME_PATH } from './loginRedirect';

export const KAKAO_EMAIL_CALLBACK = '/account/kakao-email/callback';
export const KAKAO_EMAIL_RESULT_PARAM = 'kakaoEmailResult';

const accessiblePaths = new Set([
  '/notice', '/terms-of-service', '/privacy-policy', '/contact', '/help', '/faq',
  '/account-settings', '/account/delete', '/account/delete/status', '/login', '/auth/complete',
]);

export function isKakaoEmailGateExempt(pathname: string): boolean {
  return accessiblePaths.has(pathname.replace(/\/$/, ''));
}

export function safeKakaoEmailReturnPath(path: unknown): string {
  const safePath = typeof path === 'string' && path.length <= 1500 ? getSafeLoginReturnUrl(path) : null;
  if (!safePath) return LOGIN_HOME_PATH;
  const url = new URL(safePath, 'https://reelstamp.invalid');
  if (url.pathname.startsWith('//') || url.pathname.startsWith('/api/') || url.pathname === '/api' ||
      url.pathname.startsWith('/_next/') || url.pathname === KAKAO_EMAIL_CALLBACK ||
      url.pathname === KAKAO_EMAIL_CALLBACK + '/' || isKakaoEmailGateExempt(url.pathname))
    return LOGIN_HOME_PATH;
  url.searchParams.delete(KAKAO_EMAIL_RESULT_PARAM);
  return url.pathname + url.search + url.hash;
}
