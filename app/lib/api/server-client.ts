import 'server-only';
import { englishEnabled, LOCALE_COOKIE, resolveLocale } from '@/app/i18n/config';
import { publicErrorMessage } from '@/app/i18n/errors';
import axios, { type AxiosInstance } from 'axios';
import { cookies, headers } from 'next/headers';
import { API_CONFIG } from '@/app/lib/constants/api';
import { refreshTokens } from '@/app/lib/auth/refresh';
import { clearTokenCookies, readTokenCookies, saveTokenCookies, shouldRefreshAccessToken, tokenCookieNames } from '@/app/lib/auth/token-cookies';
import { errorStatus, expiredAuth } from '@/app/lib/auth/server-errors';

/** Rendering uses this read-only client; cookie-writing contexts opt in explicitly. */
export async function getServerApiClient(): Promise<AxiosInstance> {
  return createClient(false);
}

/** Only call from Route Handlers or Server Actions. */
export async function getMutableServerApiClient(options: { retryAuthentication?: boolean; expectedUserId?: number } = {}): Promise<AxiosInstance> {
  return createClient(true, options);
}

async function createClient(mutable: boolean, options: { retryAuthentication?: boolean; expectedUserId?: number } = {}): Promise<AxiosInstance> {
  const store = await cookies();
  const uiLocale = resolveLocale(store.get(LOCALE_COOKIE)?.value, englishEnabled());
  const requestHeaders = mutable ? await headers() : null;
  const expectedUser = options.expectedUserId?.toString() ?? requestHeaders?.get('x-reelstamp-user');
  const editToken = requestHeaders?.get('x-reelstamp-edit-token');
  const tokenNames = tokenCookieNames(store);
  let { accessToken, refreshToken } = readTokenCookies(store, tokenNames);
  let pendingRefresh: Promise<void> | undefined;

  const refresh = () => pendingRefresh ??= (async () => {
    if (!mutable || !refreshToken) throw expiredAuth();
    try {
      const info = await refreshTokens(refreshToken);
      saveTokenCookies(store, info, tokenNames);
      accessToken = info.accessToken;
      refreshToken = info.refreshToken;
    } catch (error) {
      if (errorStatus(error) === 401) clearTokenCookies(store, tokenNames);
      throw error;
    }
  })().finally(() => { pendingRefresh = undefined; });

  const client = axios.create({ baseURL: API_CONFIG.WEB_BASE_URL, timeout: API_CONFIG.TIMEOUT });
  client.interceptors.request.use(async config => {
    if (refreshToken && shouldRefreshAccessToken(accessToken) && !(config as typeof config & { _authRetry?: boolean })._authRetry) {
      if (mutable) await refresh();
      else if (!accessToken) throw expiredAuth();
    }
    // Use the refreshed value, never overwrite it by rereading an old request cookie.
    if (expectedUser) config.headers['X-Reelstamp-User'] = expectedUser;
    if (editToken && config.url?.startsWith('/api/reels-maker/sessions'))
      config.headers['X-Reelstamp-Edit-Token'] = editToken;
    if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
    return config;
  });
  client.interceptors.response.use(response => {
    if (response.data?.data) {
      const data = response.data.data;
      if (data.errorMessage) data.errorMessage = publicErrorMessage({ errorCode: data.errorCode }, uiLocale);
      if (data.mediaError) data.mediaError = publicErrorMessage({message: '완성된 영상을 불러오지 못했습니다. 다시 시도해 주세요.'}, uiLocale);
    }
    return response;
  }, async error => {
    const request = error.config;
    const code = error.response?.data?.errorCode;
    if (options.retryAuthentication !== false && mutable && refreshToken && request && !request._authRetry && error.response?.status === 401 &&
        ['INVALID_TOKEN', 'TOKEN_EXPIRED', 'MISSING_AUTH_TOKEN'].includes(code)) {
      request._authRetry = true;
      await refresh();
      return client(request);
    }
    if (error.response?.data) {
      error.response.data.message = publicErrorMessage(error.response.data, uiLocale);
    }
    throw error;
  });
  return client;
}
