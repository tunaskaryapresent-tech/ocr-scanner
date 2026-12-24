import { CloudUpload, Download, Link2, Loader2, Unlink } from 'lucide-react';
import type { DriveIntent } from '../utils/driveConnection';
import type { DriveBackupState } from '../utils/useDriveBackup';

interface DriveBackupCardProps {
  state: DriveBackupState;
  isPro: boolean;
  onConnect: (intent: DriveIntent) => void;
  onRun: (intent: DriveIntent) => void;
  onDisconnect: () => void;
  onOpenUpgradeModal: () => void;
}

function describe({ connection, job, error, onlyInDrive }: DriveBackupState, isPro: boolean): string {
  if (job) {
    const label = job.kind === 'restore' ? 'Memulihkan' : 'Mencadangkan';
    return job.total > 0 ? `${label} dokumen ${job.done + 1} dari ${job.total}...` : 'Memeriksa Google Drive...';
  }
  if (error) return error;
  if (!connection) {
    return isPro
      ? 'Simpan salinan dokumen di Google Drive Anda, agar tidak hilang saat ganti HP'
      : 'Backup otomatis ke Google Drive Anda. Pemulihan tetap gratis';
  }
  if (onlyInDrive > 0) {
    return `Ada ${onlyInDrive} dokumen di Google Drive yang belum ada di HP ini. Ketuk Pulihkan`;
  }
  if (!isPro) return 'Backup baru berhenti karena Pro tidak aktif. Dokumen lama tetap bisa dipulihkan';
  if (!connection.lastBackupAt) return 'Terhubung. Backup pertama belum selesai';
  const time = new Date(connection.lastBackupAt).toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `Otomatis aktif. Terakhir ${time}, di folder KlikDo Backup`;
}

/** Settings card for the backup in the user's own Google Drive */
export function DriveBackupCard({
  state,
  isPro,
  onConnect,
  onRun,
  onDisconnect,
  onOpenUpgradeModal,
}: DriveBackupCardProps) {
  const { connection, job, error, needsReconnect } = state;
  const isBusy = job !== null;

  return (
    <div className="kd-settings-card">
      <div className="kd-setting-row">
        <div>
          <strong>Backup Google Drive{isPro ? '' : ' (Pro)'}</strong>
          <span role="status" className={error && !isBusy ? 'kd-drive-error' : undefined}>
            {describe(state, isPro)}
          </span>
        </div>
        <div className="kd-drive-actions">
          {connection && needsReconnect ? (
            <button type="button" className="kd-setting-pill" onClick={() => onConnect('backup')}>
              <Link2 size={15} />
              <span>Hubungkan Lagi</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className="kd-setting-pill"
                disabled={isBusy}
                onClick={() => {
                  if (!isPro) onOpenUpgradeModal();
                  else if (connection) onRun('backup');
                  else onConnect('backup');
                }}
              >
                {isBusy ? <Loader2 size={15} className="kd-spin" /> : <CloudUpload size={15} />}
                <span>{!isPro ? 'Aktifkan' : connection ? 'Cadangkan' : 'Hubungkan'}</span>
              </button>
              <button
                type="button"
                className="kd-setting-pill"
                disabled={isBusy}
                onClick={() => (connection ? onRun('restore') : onConnect('restore'))}
              >
                <Download size={15} />
                <span>Pulihkan</span>
              </button>
            </>
          )}
        </div>
      </div>

      {connection && (
        <div className="kd-setting-row">
          <div>
            <strong>Akun Google Drive</strong>
            <span className="kd-drive-email">{connection.email}</span>
          </div>
          <button type="button" className="kd-setting-pill" disabled={isBusy} onClick={onDisconnect}>
            <Unlink size={15} />
            <span>Putuskan</span>
          </button>
        </div>
      )}
    </div>
  );
}
