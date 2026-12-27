import { cookies } from 'next/headers';
import { getMutableServerApiClient } from '@/app/lib/api/server-client';
import { authJson, authRouteError } from '@/app/lib/auth/route-helpers';
import { isSwitchedSession } from '@/app/lib/auth/token-cookies';

export async function GET() {
  try {
    const api = await getMutableServerApiClient();
    const { data: envelope } = await api.get('/api/auth/session');
    if (envelope.success && envelope.data && isSwitchedSession(await cookies(), envelope.data.sessionId)) {
      return authJson({ ...envelope, data: { ...envelope.data, accountSwitched: true } });
    }
    return authJson(envelope);
  } catch (error) { return authRouteError(error); }
}
