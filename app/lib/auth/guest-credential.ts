import 'server-only';
import { cookies } from 'next/headers';
import { getMutableServerApiClient } from '@/app/lib/api/server-client';
import { errorStatus } from './server-errors';
import { readTokenCookies } from './token-cookies';

/** Preserve guest ownership through refresh before linking to a verified social identity. */
export async function getGuestCredential() {
  const store = await cookies();
  const { accessToken, refreshToken } = readTokenCookies(store);
  if (!accessToken && !refreshToken) return undefined;
  try {
    const api = await getMutableServerApiClient();
    const response = await api.get('/api/auth/session');
    return response.data.data?.userInfo?.guest ? readTokenCookies(store).accessToken : undefined;
  } catch (error) {
    if (errorStatus(error) === 401) return undefined;
    throw error;
  }
}
