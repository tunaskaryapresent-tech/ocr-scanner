import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { DocumentSummary } from './documentLibrary';
import { backupToDrive, restoreFromDrive } from './driveBackup';
import {
  DRIVE_SCOPE,
  DriveError,
  clearDriveConnection,
  getDriveToken,
  loadDriveConnection,
  markDrivePending,
  saveDriveConnection,
  takeDrivePending,
  updateDriveConnection,
  type DriveConnection,
  type DriveIntent,
} from './driveConnection';
import { signInWithGoogle } from './supabaseClient';

/** Wait after the last change, so one editing session becomes one upload */
const AUTO_BACKUP_DELAY_MS = 15_000;

export interface DriveJob {
  kind: DriveIntent;
  done: number;
  total: number;
}

export interface DriveBackupState {
  connection: DriveConnection | null;
  job: DriveJob | null;
  error: string | null;
  needsReconnect: boolean;
  /** Documents in Drive that this device did not have at the last check */
  onlyInDrive: number;
}

interface DriveBackupOptions {
  account: { id: string; email: string } | null;
  isPro: boolean;
  documents: DocumentSummary[];
  openDocumentId: string | null;
  /** Stores the open document first, so that its latest changes are in the backup */
  flushOpenDocument: () => void;
  onRestored: () => void;
  onNotify: (message: string) => void;
}

export function useDriveBackup(options: DriveBackupOptions) {
  const { account, isPro, documents } = options;
  const [connection, setConnection] = useState(loadDriveConnection);
  const [job, setJob] = useState<DriveJob | null>(null);
  const [failure, setFailure] = useState<{ message: string; reconnect: boolean } | null>(null);
  const [onlyInDrive, setOnlyInDrive] = useState(0);
  const busyRef = useRef(false);
  const latest = useRef(options);
  latest.current = options;

  const run = useCallback(async (kind: DriveIntent, isAuto = false) => {
    const current = loadDriveConnection();
    if (!current || busyRef.current) return;
    const { onNotify, onRestored, flushOpenDocument, openDocumentId } = latest.current;
    busyRef.current = true;
    setFailure(null);
    setJob({ kind, done: 0, total: 0 });
    const onProgress = (done: number, total: number) => setJob({ kind, done, total });
    try {
      flushOpenDocument();
      if (kind === 'restore') {
        const { restored, failed } = await restoreFromDrive(current, { openDocumentId, onProgress });
        setOnlyInDrive(0);
        onNotify(
          failed > 0
            ? `${restored} dokumen dipulihkan, ${failed} gagal dibaca.`
            : restored > 0
              ? `${restored} dokumen dipulihkan dari Google Drive`
              : 'Tidak ada dokumen baru di Google Drive',
        );
      } else {
        const canUpload = latest.current.isPro;
        const outcome = await backupToDrive(current, { canUpload, onProgress });
        setOnlyInDrive(outcome.onlyInDrive);
        if (!isAuto) {
          onNotify(
            outcome.uploaded > 0
              ? `${outcome.uploaded} dokumen dicadangkan ke Google Drive`
              : 'Google Drive terhubung. Tidak ada dokumen baru untuk dicadangkan',
          );
        }
      }
    } catch (err) {
      const known = err instanceof DriveError ? err : null;
      if (!known) console.error('[klikdo-drive] Failed:', err);
      const message =
        known?.message ??
        (kind === 'restore' ? 'Dokumen gagal dipulihkan. Coba lagi.' : 'Backup gagal. Coba lagi.');
      setFailure({ message, reconnect: known?.reconnect ?? false });
      if (!isAuto) onNotify(message);
    } finally {
      // Also after a restore that stopped halfway: the documents before that point are stored
      if (kind === 'restore') onRestored();
      busyRef.current = false;
      setJob(null);
      setConnection(loadDriveConnection());
    }
  }, []);

  const connect = useCallback(async (intent: DriveIntent) => {
    const { account: owner, onNotify } = latest.current;
    if (!owner) return;
    try {
      markDrivePending(intent);
      await signInWithGoogle({ scope: DRIVE_SCOPE, email: owner.email });
    } catch (err) {
      takeDrivePending();
      onNotify(err instanceof Error ? err.message : 'Gagal menghubungkan Google Drive.');
    }
  }, []);

  /** Call for every login. Returns true when it was the return trip of "Hubungkan". */
  const handleSession = useCallback(
    (session: Session): boolean => {
      const refreshToken = session.provider_refresh_token;
      if (!refreshToken) return false;
      const intent = takeDrivePending();
      if (!intent) return false;

      const previous = loadDriveConnection();
      const isSameUser = previous?.userId === session.user.id;
      const next: DriveConnection = {
        userId: session.user.id,
        email: session.user.email ?? '',
        refreshToken,
        lastBackupAt: isSameUser ? previous.lastBackupAt : null,
        pendingDeletes: isSameUser ? previous.pendingDeletes : [],
      };
      // Supabase must finish the login before its session can be used
      window.setTimeout(async () => {
        try {
          await getDriveToken(refreshToken);
        } catch (err) {
          latest.current.onNotify(
            err instanceof Error ? err.message : 'Gagal menghubungkan Google Drive.',
          );
          return;
        }
        saveDriveConnection(next);
        setConnection(next);
        await run(intent);
      }, 0);
      return true;
    },
    [run],
  );

  const disconnect = useCallback(() => {
    clearDriveConnection();
    setConnection(null);
    setFailure(null);
  }, []);

  const active = connection && connection.userId === account?.id ? connection : null;
  const isActive = active !== null;

  const noteDeleted = useCallback(
    (docId: string) => {
      if (!isActive || !account) return;
      updateDriveConnection(account.id, (current) => ({
        pendingDeletes: [...current.pendingDeletes, docId],
      }));
      setConnection(loadDriveConnection());
    },
    [account, isActive],
  );

  // Automatic backup after changes, at start, and when the connection comes back. The last backup
  // time is read when the timer fires, not listed as a trigger, so a backup never starts the next.
  const [onlineCount, setOnlineCount] = useState(0);
  useEffect(() => {
    const onOnline = () => setOnlineCount((n) => n + 1);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);
  useEffect(() => {
    if (!isActive) return;
    const timer = window.setInterval(() => {
      // Wait for a running job, then look again
      if (busyRef.current) return;
      window.clearInterval(timer);
      const current = loadDriveConnection();
      if (!current || !navigator.onLine) return;
      const hasChanges =
        isPro && documents.some((doc) => doc.updatedAt > (current.lastBackupAt ?? 0));
      if (hasChanges || current.pendingDeletes.length > 0) void run('backup', true);
    }, AUTO_BACKUP_DELAY_MS);
    return () => window.clearInterval(timer);
  }, [isActive, isPro, documents, onlineCount, run]);

  const state: DriveBackupState = {
    connection: active,
    job,
    error: active ? (failure?.message ?? null) : null,
    needsReconnect: failure?.reconnect ?? false,
    onlyInDrive,
  };
  return { state, run, connect, disconnect, handleSession, noteDeleted };
}
