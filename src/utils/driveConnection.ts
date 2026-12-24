import { getAccessToken, getApiBaseUrl } from './supabaseClient';

/** Only files that KlikDo itself created. Google lists this scope as non-sensitive. */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

const CONNECTION_KEY = 'klikdo_drive_connection_v1';
const PENDING_KEY = 'klikdo_drive_pending_v1';
const PENDING_MAX_AGE_MS = 15 * 60 * 1000;

export type DriveIntent = 'backup' | 'restore';

export interface DriveConnection {
  userId: string;
  email: string;
  /** Stays on this device; the KlikDo server uses it per request and does not store it */
  refreshToken: string;
  lastBackupAt: number | null;
  /** Documents deleted here whose Drive copy still has to go to the Drive trash */
  pendingDeletes: string[];
}

export class DriveError extends Error {
  constructor(
    message: string,
    readonly reconnect = false,
  ) {
    super(message);
  }
}

export function loadDriveConnection(): DriveConnection | null {
  try {
    const raw = localStorage.getItem(CONNECTION_KEY);
    return raw ? (JSON.parse(raw) as DriveConnection) : null;
  } catch {
    return null;
  }
}

export function saveDriveConnection(connection: DriveConnection): void {
  localStorage.setItem(CONNECTION_KEY, JSON.stringify(connection));
}

export function updateDriveConnection(
  userId: string,
  change: (current: DriveConnection) => Partial<DriveConnection>,
): void {
  const current = loadDriveConnection();
  // The user may have disconnected or changed account while a backup was running
  if (current?.userId !== userId) return;
  saveDriveConnection({ ...current, ...change(current) });
}

export function clearDriveConnection(): void {
  cachedToken = null;
  try {
    localStorage.removeItem(CONNECTION_KEY);
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // Ignore storage access errors
  }
}

/** Remembers, across the trip to Google, that this login is for Drive */
export function markDrivePending(intent: DriveIntent): void {
  localStorage.setItem(PENDING_KEY, JSON.stringify({ intent, at: Date.now() }));
}

export function takeDrivePending(): DriveIntent | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_KEY);
    const pending = JSON.parse(raw) as { intent: DriveIntent; at: number };
    return Date.now() - pending.at < PENDING_MAX_AGE_MS ? pending.intent : null;
  } catch {
    return null;
  }
}

let cachedToken: { refreshToken: string; value: string; expiresAt: number } | null = null;

export async function getDriveToken(refreshToken: string, forceNew = false): Promise<string> {
  if (
    !forceNew &&
    cachedToken?.refreshToken === refreshToken &&
    cachedToken.expiresAt > Date.now() + 60_000
  ) {
    return cachedToken.value;
  }
  const session = await getAccessToken();
  if (!session) throw new DriveError('Silakan masuk dengan akun Google terlebih dahulu.');

  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}/api/drive/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    throw new DriveError('Tidak ada koneksi internet.');
  }
  const data = (await res.json().catch(() => ({}))) as {
    accessToken?: string;
    expiresIn?: number;
    scope?: string;
    error?: string;
    reconnect?: boolean;
  };
  if (!res.ok || !data.accessToken) {
    throw new DriveError(data.error || 'Gagal menghubungi Google Drive.', data.reconnect);
  }
  // Google lets people untick single permissions
  if (!data.scope?.split(' ').includes(DRIVE_SCOPE)) {
    throw new DriveError('Izin Google Drive belum dicentang. Hubungkan lagi, lalu centang izinnya.', true);
  }
  cachedToken = {
    refreshToken,
    value: data.accessToken,
    expiresAt: Date.now() + (data.expiresIn ?? 3600) * 1000,
  };
  return data.accessToken;
}
