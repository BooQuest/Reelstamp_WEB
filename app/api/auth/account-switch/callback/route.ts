import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { englishEnabled, LOCALE_COOKIE, resolveLocale } from '@/app/i18n/config';
import { ACCOUNT_SWITCH_RESULT, ACCOUNT_SWITCHED_MESSAGE, AUTH_CHANNEL, BROWSER_AUTH_LOCK } from '@/app/lib/auth/account-switch';

const failurePath = '/profile?' + ACCOUNT_SWITCH_RESULT + '=failed';

export function GET(request: NextRequest) {
  const nonce = randomBytes(16).toString('base64');
  const locale = resolveLocale(request.cookies.get(LOCALE_COOKIE)?.value, englishEnabled());
  const message = locale === 'en' ? 'Finishing sign-in…' : '로그인을 완료하는 중이에요.';
  const returnLabel = locale === 'en' ? 'Return to your profile' : '내 정보로 돌아가기';

  // This response uses no layout, analytics or external resources while the URL carries the OAuth code.
  return new NextResponse(`<!doctype html>
<html lang="${locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${message}</title>
<body><main><p role="status">${message}</p><noscript><a href="${failurePath}">${returnLabel}</a></noscript></main>
<script nonce="${nonce}">
(async () => {
  const params = new URLSearchParams(location.search);
  const payload = { state: params.get('state'), code: params.get('code'), error: params.get('error') };
  history.replaceState(null, '', '/login');
  const fallback = ${JSON.stringify(failurePath)};
  if (!navigator.locks || !payload.state) { location.replace(fallback); return; }
  try {
    await navigator.locks.request(${JSON.stringify(BROWSER_AUTH_LOCK)}, async () => {
      const response = await fetch('/api/auth/account-switch/complete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout?.(45_000),
      });
      if (!response.ok) throw new Error();
      const { result, returnPath } = await response.json();
      if (result === 'switched' && typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(${JSON.stringify(AUTH_CHANNEL)});
        channel.postMessage(${JSON.stringify(ACCOUNT_SWITCHED_MESSAGE)});
        channel.close();
      }
      location.replace(returnPath);
    });
  } catch { location.replace(fallback); }
})();
</script>
</body></html>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}
