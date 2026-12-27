'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useUiText } from '@/app/i18n/LocaleProvider';
import { ACCOUNT_SWITCH_RESULT, accountSwitchLabels } from '@/app/lib/auth/account-switch';
import { AUTH_EXPIRED_EVENT, withBrowserAuthLock } from '@/app/lib/auth/browser-session';
import type { LoginOAuthProvider } from '@/app/lib/auth/loginRedirect';

const failed = '계정 전환을 완료하지 못했어요. 다시 시도해 주세요.';
const canceled = '계정 전환을 취소했어요.';

export default function AccountSwitchButton({ userId, provider, className, disabled, onBusyChange, menuItem = false }: {
  userId: number;
  provider: LoginOAuthProvider;
  className?: string;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  menuItem?: boolean;
}) {
  const t = useUiText();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;

  useEffect(() => {
    mounted.current = true;
    setAvailable(Boolean(navigator.locks));
    const location = new URL(window.location.href);
    const result = location.searchParams.get(ACCOUNT_SWITCH_RESULT);
    if (result) {
      location.searchParams.delete(ACCOUNT_SWITCH_RESULT);
      window.history.replaceState(window.history.state, '', location);
      setMessage(result === 'canceled' ? canceled : failed);
    }
    const resume = () => {
      pending.current = false;
      setBusy(false);
      onBusyChangeRef.current?.(false);
    };
    window.addEventListener('pageshow', resume);
    return () => {
      mounted.current = false;
      window.removeEventListener('pageshow', resume);
    };
  }, []);

  async function start() {
    if (pending.current || disabled) return;
    if (!navigator.locks) return;
    pending.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setMessage('');
    try {
      const response = await withBrowserAuthLock(() => fetch('/api/auth/account-switch/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout?.(40_000),
        body: JSON.stringify({
          userId, provider,
          returnPath: window.location.pathname + window.location.search + window.location.hash,
        }),
      }));
      if (!mounted.current) return;
      if (response.status === 401) {
        window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
        throw new Error('Account session expired');
      }
      const { authorizationUrl } = response.ok ? await response.json() : {};
      if (typeof authorizationUrl !== 'string') throw new Error('Account switch unavailable');
      if (mounted.current) window.location.replace(authorizationUrl);
    } catch {
      if (mounted.current) {
        setMessage(failed);
        pending.current = false;
        setBusy(false);
        onBusyChange?.(false);
      }
    }
  }

  return available ? (
    <div className={menuItem ? 'rounded-2xl border border-gray-100 bg-white shadow-sm' : className}>
      <button className={menuItem
        ? 'flex w-full items-center justify-between gap-3 rounded-2xl px-5 py-4 text-left font-semibold text-gray-900 hover:bg-gray-50 disabled:opacity-50'
        : 'text-left text-sm font-medium text-gray-700 underline underline-offset-2 hover:text-gray-950 disabled:opacity-50'}
        type="button" disabled={busy || disabled} aria-busy={busy} onClick={() => void start()}>
        {t(busy ? '계정 전환 중…' : accountSwitchLabels[provider])}
        {menuItem && <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0 text-gray-400" />}
      </button>
      {message && <p role="status" className={`${menuItem ? 'px-5 pb-4' : 'mt-2'} text-sm text-red-700`}>{t(message)}</p>}
    </div>
  ) : null;
}
