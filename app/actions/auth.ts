// 인증 관련 Server Actions: 서버 사이드에서 실행되는 인증 로직
'use server';

import { cookies, headers } from 'next/headers';
import { clearLoginTokenCookies, readTokenCookies, saveLoginTokenCookies } from '@/app/lib/auth/token-cookies';
import { requireTokenInfo } from '@/app/lib/auth/refresh';
import { errorStatus } from '@/app/lib/auth/server-errors';
import { getGuestCredential } from '@/app/lib/auth/guest-credential';
import { getWebApiClient } from '@/app/lib/api/client';
import { socialDeletionPendingMessage } from '@/app/lib/account-deletion/social';
import {
  WebApiResponse,
  LoginResponseData,
  SubscriptionStatusResponse,
  SocialAuthProvider,
  UserInfo,
  normalizeUserInfo,
} from '@/app/lib/api/auth';

type AuthActionResult = { success: boolean; message: string; userInfo?: UserInfo };

type ActionError = {
  code?: string;
  message?: string;
  response?: {
    status?: number;
    statusText?: string;
    data?: {
      message?: string;
      error?: string;
      errorCode?: string | null;
    };
  };
};

const TECHNICAL_ERROR_MESSAGES = new Set(['unknown error', 'unknown_error']);
const TECHNICAL_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'ECONNABORTED',
  'ERR_NETWORK',
  'ERR_BAD_RESPONSE',
]);

const toActionError = (error: unknown): ActionError => {
  if (error && typeof error === 'object') {
    return error as ActionError;
  }
  return {};
};

const isTechnicalErrorMessage = (message?: string) => {
  const normalizedMessage = message?.trim().toLowerCase();

  return Boolean(
    normalizedMessage &&
      (TECHNICAL_ERROR_MESSAGES.has(normalizedMessage) ||
        normalizedMessage.startsWith('request failed with status code 5') ||
        normalizedMessage.includes('econnrefused') ||
        normalizedMessage.includes('econnreset') ||
        normalizedMessage.includes('enotfound') ||
        normalizedMessage.includes('etimedout') ||
        normalizedMessage.includes('network error') ||
        normalizedMessage.includes('fetch failed') ||
        normalizedMessage.includes('socket hang up') ||
        normalizedMessage === 'internal server error')
  );
};

const isTechnicalErrorCode = (code?: string) => {
  return code ? TECHNICAL_ERROR_CODES.has(code.trim().toUpperCase()) : false;
};

const shouldUseFallbackMessage = (actionError: ActionError) => {
  const status = actionError.response?.status;
  const data = actionError.response?.data;

  return (
    (typeof status === 'number' && status >= 500) ||
    isTechnicalErrorCode(actionError.code) ||
    data?.errorCode === 'UNKNOWN_ERROR' ||
    isTechnicalErrorMessage(data?.message) ||
    isTechnicalErrorMessage(data?.error) ||
    isTechnicalErrorMessage(actionError.message)
  );
};

const getActionErrorMessage = (error: unknown, fallbackMessage: string) => {
  const actionError = toActionError(error);

  if (shouldUseFallbackMessage(actionError)) {
    return fallbackMessage;
  }

  return (
    actionError.response?.data?.message ||
    actionError.response?.data?.error ||
    actionError.message ||
    fallbackMessage
  );
};

/**
 * 소셜 액세스 토큰으로 로그인하고 httpOnly 쿠키에 토큰을 저장합니다.
 * @param accessToken 카카오 또는 네이버가 발급한 액세스 토큰
 * @param provider 소셜 서비스 제공자
 */
export async function loginWithSocialAction(
  accessToken: string,
  provider: SocialAuthProvider
): Promise<AuthActionResult> {
  if (typeof provider !== 'string' || provider.trim().toUpperCase() === 'GOOGLE') {
    return { success: false, message: 'Google 로그인을 다시 시작해 주세요.' };
  }
  try {
    const cookieStore = await cookies();
    const guestAccessToken = await getGuestCredential();

    const response = await getWebApiClient().post<WebApiResponse<LoginResponseData>>(
      '/api/auth/login',
      {
        accessToken: accessToken,
        provider: provider,
        guestAccessToken,
      },
      { headers: { 'User-Agent': (await headers()).get('user-agent') || 'Unknown' } }
    );

    if (response.status === 409 || response.data.errorCode === 'SOCIAL_DELETION_PENDING') {
      return { success: false, message: socialDeletionPendingMessage };
    }
    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.message || '로그인 데이터가 올바르지 않습니다.');
    }

    const { tokenInfo, userInfo } = response.data.data;
    const normalizedUserInfo = normalizeUserInfo(userInfo, provider);
    
    saveLoginTokenCookies(cookieStore, requireTokenInfo(tokenInfo), cookieStore);

    return {
      success: true,
      message: '로그인 성공',
      userInfo: normalizedUserInfo,
    };
  } catch (error: unknown) {
    const response = toActionError(error).response;
    if (response?.status === 409 || response?.data?.errorCode === 'SOCIAL_DELETION_PENDING') {
      return { success: false, message: socialDeletionPendingMessage };
    }
    return {
      success: false,
      message: getActionErrorMessage(error, '로그인 처리 중 오류가 발생했습니다.'),
    };
  }
}

/**
 * 닉네임으로 게스트 계정을 만들고 httpOnly 쿠키에 토큰을 저장합니다.
 */
export async function loginAsGuestAction(
  nickname: string
): Promise<AuthActionResult> {
  try {
    const response = await getWebApiClient().post<WebApiResponse<LoginResponseData>>(
      '/api/auth/guest',
      { nickname },
      { headers: { 'User-Agent': (await headers()).get('user-agent') || 'Unknown' } }
    );

    if (!response.data.success || !response.data.data) {
      throw new Error(response.data.message || '게스트 로그인 데이터가 올바르지 않습니다.');
    }

    const { tokenInfo, userInfo } = response.data.data;
    const normalizedUserInfo = normalizeUserInfo(userInfo, 'GUEST');
    const cookieStore = await cookies();

    saveLoginTokenCookies(cookieStore, requireTokenInfo(tokenInfo), cookieStore);

    return {
      success: true,
      message: '게스트 로그인 성공',
      userInfo: normalizedUserInfo,
    };
  } catch (error: unknown) {
    return {
      success: false,
      message: getActionErrorMessage(
        error,
        '게스트 로그인을 처리하는 중 문제가 발생했습니다. 잠시 후 다시 시도해주세요.'
      ),
    };
  }
}

/**
 * [DEPRECATED] 카카오 액세스 토큰으로 로그인합니다.
 * loginWithSocialAction(token, 'KAKAO') 사용을 권장합니다.
 */
export async function loginWithKakaoAction(
  kakaoAccessToken: string
): Promise<AuthActionResult> {
  return loginWithSocialAction(kakaoAccessToken, 'KAKAO');
}

/**
 * 로그아웃 처리: Spring API 호출 후 쿠키에서 토큰 제거
 */
export async function logoutAction(): Promise<{ success: boolean; message: string }> {
  try {
    const cookieStore = await cookies();
    const { accessToken, refreshToken } = readTokenCookies(cookieStore);

    // Spring API에 로그아웃 요청
    if (refreshToken) {
      try {
        await getWebApiClient().post('/api/auth/logout', null, {
          headers: {
            'X-Refresh-Token': refreshToken,
          },
        });
      } catch (error) {
        if (errorStatus(error) !== 401) throw error;
      }
    }

    if (!refreshToken && accessToken) {
      const { getMutableServerApiClient } = await import('@/app/lib/api/server-client');
      try {
        const api = await getMutableServerApiClient();
        const session = await api.get('/api/auth/session');
        await api.delete(`/api/auth/sessions/${session.data.data.sessionId}`);
      } catch (error) { if (errorStatus(error) !== 401) throw error; }
    }
    // 쿠키에서 토큰 제거
    clearLoginTokenCookies(cookieStore);
    
    return { success: true, message: '로그아웃 완료' };
  } catch {
    return { success: false, message: '로그아웃 처리 중 오류가 발생했습니다.' };
  }
}

/**
 * 구독 상태 조회: 현재 사용자의 구독 정보를 가져옵니다.
 */
export async function getSubscriptionStatusAction(): Promise<{
  success: boolean;
  data?: SubscriptionStatusResponse;
  message?: string;
}> {
  try {
    const { getMutableServerApiClient } = await import('@/app/lib/api/server-client');
    const apiClient = await getMutableServerApiClient();
    
    const response = await apiClient.get<WebApiResponse<SubscriptionStatusResponse>>('/api/subscription/status');

    if (response.data.success && response.data.data) {
      return {
        success: true,
        data: response.data.data,
      };
    }

    return {
      success: false,
      message: '구독 정보를 가져올 수 없습니다.',
    };
  } catch (error: unknown) {
    const actionError = toActionError(error);
    console.error('[getSubscriptionStatusAction] 에러 발생:', {
      message: actionError.message,
      status: actionError.response?.status,
      statusText: actionError.response?.statusText,
      data: actionError.response?.data,
    });
    return {
      success: false,
      message: getActionErrorMessage(error, '구독 정보 조회 중 오류가 발생했습니다.'),
    };
  }
}
