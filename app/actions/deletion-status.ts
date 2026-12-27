'use server';
import { cookies } from 'next/headers';
import axios from 'axios';
import { API_CONFIG } from '@/app/lib/constants/api';
import { getMutableServerApiClient } from '@/app/lib/api/server-client';
import type { DeletionProgress } from '@/app/lib/account-deletion/types';
import { appleDeletionIsPending, type AppleDeletionLoginBlock } from '@/app/lib/account-deletion/social';

const COOKIE = 'account-deletion-receipt';
type DeletionReceipt = { receipt: string; deletionRequestId: string; userId: number; provider?: string };
export async function prepareDeletionAction(userId: number, provider?: string) {
  const api = await getMutableServerApiClient({ expectedUserId: userId, retryAuthentication: false });
  try {
    const response = await api.post('/api/user/me/deletion-prepare');
    const data = response.data?.data;
    if (data?.supported === false) { (await cookies()).delete(COOKIE); return; }
    if (!data?.deletionRequestId || !/^[A-Za-z0-9_-]{43}$/.test(data.receipt)) throw new Error('Invalid deletion preparation');
    (await cookies()).set(COOKIE, JSON.stringify({ ...data, userId, provider }), {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/',
    });
  } catch (error) {
    // Only a genuinely older server lacks this API. Never bypass a new server's failure.
    if (axios.isAxiosError(error) && error.response?.status === 404) { (await cookies()).delete(COOKIE); return; }
    if (axios.isAxiosError(error) && error.response?.data?.errorCode === 'SOCIAL_DELETION_PENDING' &&
        await deletionReceiptForUser(userId)) return 'PENDING' as const;
    throw error;
  }
}
async function readDeletionReceipt(): Promise<DeletionReceipt | null> {
  const value = (await cookies()).get(COOKIE)?.value;
  return value ? JSON.parse(value) as DeletionReceipt : null;
}
export async function deletionReceiptForUser(userId: number): Promise<string | undefined> {
  const record = await readDeletionReceipt();
  if (!record) return;
  if (record.userId !== userId) throw new Error('Deletion account mismatch');
  return record.deletionRequestId;
}
async function readDeletionStatus(receipt: string): Promise<DeletionProgress> {
  const response = await axios.post(`${API_CONFIG.WEB_BASE_URL}/api/account-deletions/status`, { receipt }, { timeout: 15000 });
  if (!response.data?.success || !response.data?.data) throw new Error('Deletion status unavailable');
  return response.data.data as DeletionProgress;
}
export async function getDeletionStatusAction(): Promise<DeletionProgress | null> {
  const record = await readDeletionReceipt();
  // Do not clear a newly signed-in account when checking an earlier withdrawal.
  // The original DELETE handles local logout; an expired session is cleared by normal auth.
  return record ? readDeletionStatus(record.receipt) : null;
}
export async function appleDeletionLoginBlock(): Promise<AppleDeletionLoginBlock | null> {
  const record = await readDeletionReceipt().catch(() => null);
  if (!record || !/^[A-Za-z0-9_-]{43}$/.test(record.receipt)) return null;
  if (record.provider && record.provider !== 'APPLE') return null;
  try {
    return appleDeletionIsPending(await readDeletionStatus(record.receipt), record.provider) ? 'SOCIAL_DELETION_PENDING' : null;
  } catch (error) {
    if (axios.isAxiosError(error) && [401, 404, 410].includes(error.response?.status ?? 0)) return null;
    return record.provider === 'APPLE' ? 'APPLE_DELETION_STATUS_UNAVAILABLE' : null;
  }
}
export async function acknowledgeDeletionAction(): Promise<void> {
  const value = (await cookies()).get(COOKIE)?.value;
  if (!value) return;
  const { receipt } = JSON.parse(value);
  await axios.post(`${API_CONFIG.WEB_BASE_URL}/api/account-deletions/acknowledge`, { receipt }, { timeout: 15000 });
  (await cookies()).delete(COOKIE);
}
