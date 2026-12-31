import { detectDeviceInfo } from './deviceNotifier';
import {
  getMonthlyUsage,
  getOrCreateDeviceId,
  isClonedApp,
  raiseMonthlyUsage,
  type MonthlyUsage,
} from './licenseManager';
import { getAccessToken, getApiBaseUrl } from './supabaseClient';

/** The Android ID survives installing the app again; a browser only has the ID that KlikDo made up */
function deviceKey(): string {
  const id = window.KlikDoAndroid?.getDeviceKey?.();
  return id && /^[0-9a-f]{64}$/.test(id) ? `a:${id}` : `w:${getOrCreateDeviceId()}`;
}

/** Compares the count on this device with the server's, and keeps the higher one on both */
export async function syncFreeQuota(): Promise<MonthlyUsage> {
  const local = getMonthlyUsage();
  // A copy counts as used up, which must not reach the account of the real app
  if (isClonedApp()) return local;
  try {
    const token = await getAccessToken().catch(() => null);
    const device = detectDeviceInfo();
    const res = await fetch(`${getApiBaseUrl()}/api/usage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        device: deviceKey(),
        month: local.month,
        count: local.count,
        now: Date.now(),
        platform: `${device.modelHint}, ${device.runtime}`,
      }),
    });
    const answer = (await res.json()) as { count?: number; applies?: boolean };
    if (res.ok && answer.applies && typeof answer.count === 'number') return raiseMonthlyUsage(answer.count);
  } catch {
    // Offline: the count on this device goes on, and the server hears about it later
  }
  return getMonthlyUsage();
}
