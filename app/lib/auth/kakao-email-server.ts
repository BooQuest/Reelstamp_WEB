import 'server-only';
import type { NextRequest } from 'next/server';
import { KAKAO_EMAIL_CALLBACK } from './kakao-email';

export const KAKAO_EMAIL_COOKIE_OPTIONS = {
  httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
  path: KAKAO_EMAIL_CALLBACK, maxAge: 600,
} as const;

export type KakaoEmailContext = { userId: number; codeVerifier: string; returnPath: string };

export function kakaoEmailCookieName(transactionId: unknown): string | null {
  if (typeof transactionId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(transactionId)) return null;
  return 'reelstamp-kakao-email-' + transactionId;
}

export function readKakaoEmailContext(request: NextRequest, cookieName: string): KakaoEmailContext | null {
  try {
    const raw = request.cookies.get(cookieName)?.value;
    const context = raw ? JSON.parse(raw) : null;
    if (!Number.isSafeInteger(context?.userId) || context.userId <= 0 ||
        typeof context.codeVerifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(context.codeVerifier) ||
        typeof context.returnPath !== 'string') return null;
    return context;
  } catch {
    return null;
  }
}
