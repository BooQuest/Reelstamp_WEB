import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { UserInfo } from '@/app/lib/api/auth';
import LocaleProvider from '@/app/i18n/LocaleProvider';
import KakaoEmailGate from './KakaoEmailGate';

const { useAuth, usePathname } = vi.hoisted(() => ({ useAuth: vi.fn(), usePathname: vi.fn() }));
vi.mock('./AuthProvider', () => ({ useAuth }));
vi.mock('next/navigation', () => ({ usePathname, useRouter: () => ({ refresh: vi.fn() }) }));

const needEmail = { id: 7, provider: 'KAKAO', kakaoEmailRequired: true } as UserInfo;

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, '', '/reels-maker?id=20');
  useAuth.mockReturnValue({ isAuthenticated: true, user: needEmail });
  usePathname.mockReturnValue('/reels-maker');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function view(locale: 'ko' | 'en' = 'ko') {
  return <LocaleProvider initialLocale={locale} enabled>
    <KakaoEmailGate><button>product action</button></KakaoEmailGate>
  </LocaleProvider>;
}

it('blocks an authenticated account needing email and restores the route once the session confirms it', () => {
  const { rerender } = render(view('en'));
  expect(screen.getByRole('heading', { name: 'Email is required' })).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Verify email with Kakao' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'product action' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Help centre' })).toHaveAttribute('href', 'https://pf.kakao.com/_Bbyxon');
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('button', { name: /log out/i })).toBeInTheDocument();
  useAuth.mockReturnValue({ isAuthenticated: true, user: { ...needEmail, kakaoEmailRequired: false } });
  rerender(view('en'));
  expect(screen.getByRole('button', { name: 'product action' })).toBeInTheDocument();
});

it.each(['/notice', '/account/delete', '/account/delete/status', '/account-settings'])(
  'keeps %s available during verification', pathname => {
    usePathname.mockReturnValue(pathname);
    render(view());
    expect(screen.getByRole('button', { name: 'product action' })).toBeInTheDocument();
  },
);

it('uses an explicit server flag and does not infer missing email from a partial profile', () => {
  useAuth.mockReturnValue({ isAuthenticated: true, user: { ...needEmail, kakaoEmailRequired: undefined, email: null } });
  render(view());
  expect(screen.getByRole('button', { name: 'product action' })).toBeInTheDocument();
});

it('suppresses onboarding overlays on the email prompt while leaving the notices route available', () => {
  const { rerender } = render(<KakaoEmailGate fallback={null}><div role="dialog">onboarding</div></KakaoEmailGate>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  usePathname.mockReturnValue('/notice');
  rerender(<KakaoEmailGate fallback={null}><div role="dialog">notice</div></KakaoEmailGate>);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

it('restores callback errors on the original page and starts authorization with that location', async () => {
  window.history.replaceState({}, '', '/reels-maker?id=20&kakaoEmailResult=account-mismatch#preview');
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetchMock);
  render(view());
  expect(screen.getByRole('status')).toHaveTextContent('릴스탬프에서 사용하던 카카오계정');
  fireEvent.click(screen.getByRole('button', { name: '카카오로 이메일 확인하기' }));
  expect(fetchMock).toHaveBeenCalledWith('/api/auth/kakao-email/start', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ userId: 7, returnPath: '/reels-maker?id=20#preview' }),
  }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('다시 시도해 주세요.'));
});
