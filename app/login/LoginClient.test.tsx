import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LoginClient from './LoginClient';
import { clearDeletionFlow, rememberDeletionConfirmation, resumeDeletion } from '@/app/lib/account-deletion/browser';
const { auth, login, guest, replace } = vi.hoisted(() => ({
  auth: { user: null as { id: number; provider: string } | null, isAuthenticated: false, setUser: vi.fn() },
  login: vi.fn(), guest: vi.fn(), replace: vi.fn(),
}));
vi.mock('@/app/components/providers/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/app/actions/auth', () => ({ loginWithSocialAction: login, loginAsGuestAction: guest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
beforeEach(() => {
  vi.clearAllMocks(); sessionStorage.clear(); clearDeletionFlow(); window.history.replaceState({}, '', '/login');
  auth.user = null; auth.isAuthenticated = false;
  login.mockResolvedValue({ success: true, userInfo: { id: 1, provider: 'GOOGLE' } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'provider-token' }))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('shows Apple only when enabled and handles start failure without changing an existing session', async () => {
  const { rerender } = render(<LoginClient />);
  expect(screen.queryByRole('button', { name: 'Apple로 로그인' })).not.toBeInTheDocument();
  rerender(<LoginClient appleEnabled />);
  vi.mocked(fetch).mockResolvedValueOnce(new Response('{}', { status: 503 }));
  fireEvent.click(screen.getByRole('button', { name: 'Apple로 로그인' }));
  await screen.findByText('Apple 로그인을 완료하지 못했습니다. 다시 시도해 주세요.');
  expect(fetch).toHaveBeenCalledWith('/api/auth/apple/start', expect.objectContaining({ method: 'POST' }));
  expect(auth.setUser).not.toHaveBeenCalled();expect(login).not.toHaveBeenCalled();
});
it('cleans the Apple error flag without consuming another provider callback', async () => {
  window.history.replaceState({}, '', '/login?appleError=1');render(<LoginClient appleEnabled />);
  await screen.findByText('Apple 로그인을 완료하지 못했습니다. 다시 시도해 주세요.');
  expect(window.location.search).toBe('');expect(fetch).not.toHaveBeenCalled();
});
it.each([
  [409, 'SOCIAL_DELETION_PENDING', '이전 Apple 연결을 해제하고 있습니다. 잠시 후 Apple 로그인을 다시 시도해 주세요.'],
  [503, 'APPLE_DELETION_STATUS_UNAVAILABLE', '이전 Apple 탈퇴 상태를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'],
])('links to the prior Apple withdrawal when start returns %s', async (status, errorCode, message) => {
  render(<LoginClient appleEnabled />);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ success: false, errorCode }, { status }));
  fireEvent.click(screen.getByRole('button', { name: 'Apple로 로그인' }));
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.getByRole('link', { name: '이전 탈퇴 요청 상태 확인' })).toHaveAttribute('href', '/account/delete/status');
  expect(auth.setUser).not.toHaveBeenCalled();
});
it.each(['naver', 'kakao'])('keeps the ordinary %s login exchange and return URL', async provider => {
  const state = `${provider}_nonce.%2Faccount%2Fdelete`;
  sessionStorage.setItem('oauth_state', state); sessionStorage.setItem('oauth_provider', provider.toUpperCase());
  window.history.replaceState({}, '', `/login?code=code&state=${encodeURIComponent(state)}`);
  render(<StrictMode><LoginClient /></StrictMode>);
  await waitFor(() => expect(login).toHaveBeenCalledWith('provider-token', provider.toUpperCase()));
  expect(fetch).toHaveBeenCalledExactlyOnceWith(`/api/auth/${provider}-token`, expect.objectContaining({ method: 'POST' }));
  expect(replace).toHaveBeenCalledWith('/account/delete'); expect(login).toHaveBeenCalledOnce();
});
it('uses the Google BFF result once and keeps the return URL without a provider token', async () => {
  const state = 'google_nonce.%2Fmy-projects';
  sessionStorage.setItem('oauth_state', state);
  sessionStorage.setItem('oauth_provider', 'GOOGLE');
  window.history.replaceState({}, '', `/login?code=fixture-code&state=${encodeURIComponent(state)}`);
  const userInfo = { id: 19, provider: 'GOOGLE' };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ success: true, userInfo }));

  render(<StrictMode><LoginClient /></StrictMode>);
  await waitFor(() => expect(auth.setUser).toHaveBeenCalledExactlyOnceWith(userInfo));
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/auth/google-token', expect.objectContaining({
    body: JSON.stringify({ code: 'fixture-code', state, redirectUri: `${window.location.origin}/login` }),
  }));
  expect(login).not.toHaveBeenCalled();
  expect(replace).toHaveBeenCalledExactlyOnceWith('/my-projects');
  expect(window.location.search).toBe('');
});

it('leaves the current user and return path available when Google login fails', async () => {
  const state = 'google_nonce.%2Fmy-projects';
  sessionStorage.setItem('oauth_state', state);
  sessionStorage.setItem('oauth_provider', 'GOOGLE');
  window.history.replaceState({}, '', `/login?code=fixture-code&state=${encodeURIComponent(state)}`);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ success: false }, { status: 401 }));

  render(<LoginClient />);
  await screen.findByText('구글 로그인을 완료하지 못했습니다.');
  expect(auth.setUser).not.toHaveBeenCalled();
  expect(login).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('reelstamp:login-return-url')).toBe('/my-projects');
});
it('asks the user to retry Google login after an earlier withdrawal finishes disconnecting', async () => {
  const state = 'google_nonce.%2Fmy-projects';
  sessionStorage.setItem('oauth_state', state);
  sessionStorage.setItem('oauth_provider', 'GOOGLE');
  window.history.replaceState({}, '', `/login?code=fixture-code&state=${encodeURIComponent(state)}`);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ success: false, errorCode: 'SOCIAL_DELETION_PENDING' }, { status: 409 }));
  render(<LoginClient />);
  await screen.findByText('이전 탈퇴의 소셜 연결 해제가 진행 중입니다. 잠시 후 로그인을 다시 시도해 주세요.');
  expect(auth.setUser).not.toHaveBeenCalled();
  expect(login).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

it('rejects unexpected authorization destinations from the start route', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ success: true, authorizationUrl: 'https://other.test/' }));
  render(<LoginClient />);
  fireEvent.click(screen.getByRole('button', { name: '구글로 로그인' }));
  await screen.findByText('로그인을 시작하지 못했습니다. 다시 시도해 주세요.');
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/auth/oauth-state', expect.objectContaining({
    method: 'POST',
    body: expect.stringMatching(/"provider":"GOOGLE".*"state":"google_/),
  }));
  expect(window.location.pathname).toBe('/login');
});
it('rejects ordinary OAuth state mismatch without exchanging a token', async () => {
  sessionStorage.setItem('oauth_state', 'other');
  window.history.replaceState({}, '', '/login?code=code&state=google_nonce');
  render(<LoginClient />);
  await screen.findByText('로그인 state 검증에 실패했습니다. 다시 시도해주세요.');
  expect(fetch).not.toHaveBeenCalled(); expect(login).not.toHaveBeenCalled();
});
it('branches an authenticated deletion callback before login and removes the code from the URL', async () => {
  auth.user = { id: 7, provider: 'GOOGLE' }; auth.isAuthenticated = true;
  rememberDeletionConfirmation(7, { purpose: 'account_deletion', transactionId: 'tx', state: 'deletion-state', authorizationUrl: 'https://provider.test' });
  window.history.replaceState({}, '', '/login?code=deletion-code&state=deletion-state');
  render(<StrictMode><LoginClient accountDeletionCallback /></StrictMode>);
  await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith('/account/delete'));
  expect(window.location.search).toBe('');
  expect(fetch).not.toHaveBeenCalled(); expect(login).not.toHaveBeenCalled(); expect(guest).not.toHaveBeenCalled();
  expect(auth.setUser).not.toHaveBeenCalled();
  const remove = vi.fn(async () => ({ success: true as const, data: undefined }));
  await resumeDeletion(7, remove);
  expect(remove).toHaveBeenCalledWith({ transactionId: 'tx', state: 'deletion-state', code: 'deletion-code' });
});
it('returns deletion cancellation to the result without invoking login', async () => {
  rememberDeletionConfirmation(7, { purpose: 'account_deletion', transactionId: 'tx', state: 'state', authorizationUrl: 'https://provider.test' });
  window.history.replaceState({}, '', '/login?error=access_denied&state=state');
  render(<LoginClient accountDeletionCallback />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/account/delete?reauthError=1'));
  expect(fetch).not.toHaveBeenCalled(); expect(login).not.toHaveBeenCalled();
});
it('shows the completion notice on /login and removes its query marker', async () => {
  window.history.replaceState({}, '', '/login?accountDeleted=1');
  render(<LoginClient />);
  expect(await screen.findByRole('status')).toHaveTextContent('탈퇴가 완료되었습니다');
  expect(window.location.pathname).toBe('/login'); expect(window.location.search).toBe('');
  expect(login).not.toHaveBeenCalled();
});
it('shows official provider guidance after local account deletion without a receipt', async () => {
  window.history.replaceState({}, '', '/login?accountDeleted=1&socialProvider=KAKAO&socialStatus=ACTION_REQUIRED');
  render(<LoginClient />);
  expect(await screen.findByRole('status')).toHaveTextContent('회원정보 삭제가 완료되었습니다.');
  expect(screen.getByRole('link', { name: '연결 해제 방법' })).toHaveAttribute('href', 'https://privacy.kakao.com/privacy');
  expect(screen.queryByText('탈퇴가 완료되었습니다')).toBeNull();
  expect(window.location.search).toBe('');
});
it('prompts the user to restart a stale Apple sign-in and clears the error flag', async () => {
  window.history.replaceState({}, '', '/login?appleError=reauth');
  render(<LoginClient appleEnabled />);
  expect(await screen.findByText('새 본인 확인이 필요합니다. Apple 로그인을 다시 시작해 주세요.')).toBeVisible();
  expect(window.location.search).toBe('');
  expect(fetch).not.toHaveBeenCalled();
});
