// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const setCookie = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({ cookies: async () => ({ get: vi.fn(), set: setCookie }) }));
vi.mock('@/app/lib/auth/oauth-state', () => ({ validateOAuthExchange: vi.fn(async () => 'nonce') }));
vi.mock('@/app/lib/auth/google-web-config', () => ({
  googleWebConfig: () => ({ clientId: 'client', clientSecret: 'fixture', bffSecret: 'fixture' }),
}));
vi.mock('@/app/lib/constants/api', () => ({ API_CONFIG: { WEB_BASE_URL: 'https://api.test' } }));

afterEach(() => vi.unstubAllGlobals());

it('preserves the backend withdrawal conflict without issuing a Google login session', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ id_token: 'fixture' }))
    .mockResolvedValueOnce(new Response('private backend error', { status: 409 }));
  vi.stubGlobal('fetch', fetch);
  const response = await POST(new NextRequest('https://web.test/api/auth/google-token', {
    method: 'POST',
    body: JSON.stringify({ code: 'code', state: 'state', redirectUri: 'https://web.test/login' }),
  }));
  expect(response.status).toBe(409);
  expect(response.headers.get('cache-control')).toBe('no-store');
  await expect(response.json()).resolves.toMatchObject({ success: false, errorCode: 'SOCIAL_DELETION_PENDING' });
  expect(setCookie).not.toHaveBeenCalled();
});
