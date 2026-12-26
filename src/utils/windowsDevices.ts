import { apiRequest } from './authAndBilling';
import { getOrCreateDeviceId } from './licenseManager';

/** A computer registered for scanning from a machine */
export interface WindowsDevice {
  id: string;
  lastUsedAt: string;
}

type RegisterAnswer =
  | { result: 'ok' | 'no_plan' }
  | { result: 'full'; devices: WindowsDevice[] };

const STORAGE_KEY = 'klikdo_scan_computer_v1';
const RECHECK_MS = 24 * 60 * 60 * 1000;

function loadCheckedAt(): number {
  try {
    return Number(localStorage.getItem(STORAGE_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** On sign-out: the next account has its own computers */
export function forgetThisComputer(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // It is only asked again
  }
}

/**
 * Asks whether this computer may scan, and takes one of the account's places if there is one.
 * The server is asked at most once a day. A registered computer keeps scanning while it is unreachable.
 */
export async function registerThisComputer(): Promise<RegisterAnswer> {
  const checkedAt = loadCheckedAt();
  if (Math.abs(Date.now() - checkedAt) < RECHECK_MS) return { result: 'ok' };
  try {
    const answer = await post<RegisterAnswer>('register', getOrCreateDeviceId());
    if (answer.result === 'ok') {
      try {
        localStorage.setItem(STORAGE_KEY, String(Date.now()));
      } catch {
        // It is only asked again
      }
    } else {
      forgetThisComputer();
    }
    return answer;
  } catch (err) {
    if (checkedAt) return { result: 'ok' };
    throw err;
  }
}

export async function releaseComputer(deviceId: string): Promise<void> {
  await post('release', deviceId);
}

function post<T>(action: 'register' | 'release', deviceId: string): Promise<T> {
  return apiRequest<T>('/api/windows-devices', {
    method: 'POST',
    body: JSON.stringify({ action, deviceId }),
  });
}
