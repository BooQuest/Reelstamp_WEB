// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import { getMutableServerApiClient, getServerApiClient } from './server-client';
const { store, refresh } = vi.hoisted(() => ({ store: { get: vi.fn(), set: vi.fn(), delete: vi.fn() }, refresh: vi.fn() }));
const incomingHeaders = vi.hoisted(() => ({ values: {} as Record<string, string> }));
vi.mock('next/headers', () => ({ cookies: async () => store, headers: async () => new Headers(incomingHeaders.values) }));
vi.mock('@/app/lib/auth/refresh', () => ({ refreshTokens: refresh }));
const jwt = (seconds: number) => `x.${Buffer.from(JSON.stringify({ type: 'ACCESS', sid: 'id', exp: Date.now() / 1000 + seconds })).toString('base64url')}.x`;
const renewed = () => ({ accessToken: jwt(3600), refreshToken: 'new-r', sessionId: 'id', expiresIn: 3600,
  accessTokenExpiresAt: new Date(Date.now()+3600000).toISOString(), refreshTokenExpiresAt: new Date(Date.now()+86400000).toISOString() });
beforeEach(() => { incomingHeaders.values = {}; vi.clearAllMocks(); store.get.mockImplementation(name => name === 'refreshToken' ? { value: 'old-r' } : undefined); });
describe('cookie-writing contexts', () => {
  it('refreshes before the business call and sends the refreshed access token', async () => {
    const token = renewed(); refresh.mockResolvedValue(token);
    const api = await getMutableServerApiClient();
    const adapter = vi.fn(async config => ({ data: {}, status: 200, statusText: '', headers: {}, config }) as AxiosResponse);
    api.defaults.adapter = adapter; await api.post('/operation', { data: 1 });
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(adapter.mock.calls[0][0].headers.Authorization).toBe(`Bearer ${token.accessToken}`);
    expect(store.set).toHaveBeenCalledTimes(2);
  });
  it('never rotates or changes cookies from server rendering', async () => {
    const api = await getServerApiClient(); const adapter = vi.fn(); api.defaults.adapter = adapter;
    await expect(api.get('/private')).rejects.toMatchObject({ response: { status: 401 } });
    expect(refresh).not.toHaveBeenCalled(); expect(store.set).not.toHaveBeenCalled(); expect(adapter).not.toHaveBeenCalled();
  });
  it.each([401,503])('only clears credentials on definitive %s failure', async status => {
    refresh.mockRejectedValue({ response: { status } });
    const api = await getMutableServerApiClient(); const adapter = vi.fn(); api.defaults.adapter = adapter;
    await expect(api.get('/private')).rejects.toMatchObject({ response: { status } });
    expect(store.delete).toHaveBeenCalledTimes(status === 401 ? 2 : 0); expect(adapter).not.toHaveBeenCalled();
  });
  it('does not replay a business mutation following an ambiguous network error', async () => {
    store.get.mockImplementation(name => name === 'accessToken' ? { value: jwt(3600) } : name === 'refreshToken' ? { value: 'r' } : undefined);
    const api = await getMutableServerApiClient(); const adapter = vi.fn().mockRejectedValue(new AxiosError('network'));
    api.defaults.adapter = adapter; await expect(api.post('/charge')).rejects.toThrow('network');
    expect(adapter).toHaveBeenCalledTimes(1); expect(refresh).not.toHaveBeenCalled();
  });
  it('accepts a valid short-lived access token while rendering the final seconds', async () => {
    store.get.mockImplementation(name => name === 'accessToken' ? { value: jwt(10) } : name === 'refreshToken' ? { value: 'r' } : undefined);
    const api = await getServerApiClient(); api.defaults.adapter = async config => ({ data: {}, status: 200, statusText: '', headers: {}, config });
    await api.get('/private'); expect(refresh).not.toHaveBeenCalled();
  });
});

it('forwards edit capabilities only to maker session APIs', async () => {
  incomingHeaders.values = { 'x-reelstamp-edit-token': 'edit-token' };
  store.get.mockImplementation(name => name === 'accessToken' ? { value: jwt(3600) } : name === 'refreshToken' ? { value: 'r' } : undefined);
  const api = await getMutableServerApiClient();
  const adapter = vi.fn(async config => ({ data: {}, status: 200, statusText: '', headers: {}, config }) as AxiosResponse);
  api.defaults.adapter = adapter;
  await api.post('/api/reels-maker/sessions/10/edit/discard', { version: 7 });
  await api.post('/api/other');
  expect(adapter.mock.calls[0][0].headers['X-Reelstamp-Edit-Token']).toBe('edit-token');
  expect(adapter.mock.calls[1][0].headers['X-Reelstamp-Edit-Token']).toBeUndefined();
});

it('does not replay deletion on a retryable authentication response and pins the expected account', async () => {
  store.get.mockImplementation(name => name === 'accessToken' ? { value: jwt(3600) } : name === 'refreshToken' ? { value: 'r' } : undefined);
  incomingHeaders.values = { 'x-reelstamp-user': 'other' };
  const api = await getMutableServerApiClient({ retryAuthentication: false, expectedUserId: 7 });
  const adapter = vi.fn(async config => {
    throw new AxiosError('expired', 'ERR_BAD_REQUEST', config, undefined,
      { status: 401, data: { errorCode: 'TOKEN_EXPIRED' }, statusText: '', headers: {}, config });
  });
  api.defaults.adapter = adapter;
  await expect(api.delete('/api/user/me')).rejects.toMatchObject({ response: { status: 401 } });
  expect(adapter).toHaveBeenCalledTimes(1); expect(refresh).not.toHaveBeenCalled();
  expect(adapter.mock.calls[0][0].headers['X-Reelstamp-User']).toBe('7');
});
