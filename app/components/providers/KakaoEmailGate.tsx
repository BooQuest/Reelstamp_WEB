'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/app/components/providers/AuthProvider';
import AccountSwitchButton from '@/app/components/account/AccountSwitchButton';
import { useUiText } from '@/app/i18n/LocaleProvider';
import { AUTH_EXPIRED_EVENT } from '@/app/lib/auth/browser-session';
import { isKakaoEmailGateExempt, KAKAO_EMAIL_RESULT_PARAM } from '@/app/lib/auth/kakao-email';

const resultMessages: Record<string, string> = {
  canceled: '카카오 이메일 확인이 취소되었습니다. 다시 시도할 수 있습니다.',
  'account-mismatch': '릴스탬프에서 사용하던 카카오계정으로 다시 시도해 주세요.',
  unavailable: '카카오계정에서 이메일을 등록하고 인증한 뒤 다시 확인해 주세요.',
  retry: '카카오 이메일을 확인하지 못했습니다. 다시 시도해 주세요.',
};

export default function KakaoEmailGate({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  const pathname = usePathname();
  const { user, isAuthenticated, logout } = useAuth();
  if (!isAuthenticated || user?.kakaoEmailRequired !== true || isKakaoEmailGateExempt(pathname)) {
    return children;
  }
  return fallback === undefined ? (
    <EmailPrompt key={user.id} userId={user.id} logout={logout}
      switchAvailable={user.provider === 'KAKAO' && user.accountSwitchAvailable === true} />
  ) : fallback;
}

function EmailPrompt({ userId, logout, switchAvailable }: {
  userId: number;
  logout: () => Promise<void>;
  switchAvailable: boolean;
}) {
  const t = useUiText();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const url = new URL(window.location.href);
    const result = url.searchParams.get(KAKAO_EMAIL_RESULT_PARAM);
    if (result) {
      url.searchParams.delete(KAKAO_EMAIL_RESULT_PARAM);
      window.history.replaceState(window.history.state, '', url);
      setMessage(Object.hasOwn(resultMessages, result) ? resultMessages[result] : resultMessages.retry);
    }
    heading.current?.focus();
    return () => { mounted.current = false; };
  }, []);

  async function confirmEmail() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/auth/kakao-email/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          returnPath: window.location.pathname + window.location.search + window.location.hash,
        }),
      });
      if (!mounted.current) return;
      if (response.status === 401) {
        window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
        return;
      }
      const { authorizationUrl } = response.ok ? await response.json() : {};
      if (typeof authorizationUrl !== 'string') throw new Error('Kakao authorization unavailable');
      if (mounted.current) window.location.assign(authorizationUrl);
    } catch {
      if (mounted.current) setMessage(resultMessages.retry);
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function signOut() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await logout();
      window.location.replace('/login');
    } catch {
      if (mounted.current) setMessage('로그아웃을 완료하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-md flex-col px-6 pb-16 pt-14 sm:pt-24" aria-labelledby="kakao-email-title">
      <h1 tabIndex={-1} ref={heading} id="kakao-email-title" className="text-2xl font-bold text-gray-900">
        {t('이메일은 필수 항목이에요')}
      </h1>
      <p className="mt-3 text-sm leading-6 text-gray-600">
        {t('아래 버튼을 눌러 카카오계정의 이메일을 지금 쓰는 릴스탬프 계정에 연결해 주세요. 카카오계정에 이메일이 없다면 카카오에 먼저 등록해야 하며, 동의한 경우에만 릴스탬프에 전달돼요.')}
      </p>
      <button type="button" disabled={busy || isSwitching} onClick={() => void confirmEmail()}
        className="mt-6 w-full rounded-xl bg-[#FEE500] px-4 py-3 text-sm font-semibold text-gray-900 disabled:opacity-60">
        {t(busy ? '확인 중...' : '카카오로 이메일 확인하기')}
      </button>
      {switchAvailable &&
        <AccountSwitchButton className="mt-3" userId={userId} provider="KAKAO" disabled={busy} onBusyChange={setIsSwitching} />}
      {message && <p role="status" className="mt-3 text-sm leading-6 text-red-700">{t(message)}</p>}
      <nav className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-600">
        <a className="underline" href="https://pf.kakao.com/_Bbyxon" target="_blank" rel="noopener noreferrer">{t('고객센터')}</a>
        <button type="button" disabled={busy || isSwitching} onClick={() => void signOut()} className="underline disabled:opacity-60">
          {t('로그아웃')}
        </button>
      </nav>
    </section>
  );
}
