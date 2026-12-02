import { getSafeLoginReturnUrl, type LoginOAuthProvider } from './loginRedirect';

export const ACCOUNT_SWITCH_RESULT = 'accountSwitchResult';
export const ACCOUNT_SWITCH_STATE = /^switch_[A-Za-z0-9_-]{43}$/;
export const AUTH_CHANNEL = 'reelstamp-auth';
export const BROWSER_AUTH_LOCK = 'reelstamp-browser-auth';
export const ACCOUNT_SWITCHED_MESSAGE = 'account-switched';

export const accountSwitchLabels: Record<LoginOAuthProvider, string> = {
  GOOGLE: '다른 Google 계정으로 로그인',
  KAKAO: '다른 카카오계정으로 로그인',
  NAVER: '다른 네이버 아이디로 로그인',
};

export function isAccountSwitchProvider(provider: unknown): provider is LoginOAuthProvider {
  return typeof provider === 'string' && Object.hasOwn(accountSwitchLabels, provider);
}

export function accountSwitchReturnPath(path: unknown) {
  const safe = typeof path === 'string' && path.length <= 1500 ? getSafeLoginReturnUrl(path) : null;
  const url = new URL(safe ?? '/profile', 'https://reelstamp.invalid');
  if (['/api', '/_next', '/login', '/auth', '/account/delete', '/account/kakao-email'].some(
    prefix => url.pathname === prefix || url.pathname.startsWith(prefix + '/'),
  )) return '/profile';
  url.searchParams.delete(ACCOUNT_SWITCH_RESULT);
  url.searchParams.delete('kakaoEmailResult');
  const destination = url.pathname + url.search + url.hash;
  return destination.startsWith('//') ? '/profile' : destination;
}
