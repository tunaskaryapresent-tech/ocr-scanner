import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../utils/authAndBilling';

interface AppError {
  id: number;
  message: string;
  stack: string;
  platform: string;
  path: string;
  count: number;
  last_seen_at: string;
}

/** Admin: faults that users ran into, the latest first */
export function AdminErrorsPanel({ onNotify }: { onNotify: (msg: string) => void }) {
  const [errors, setErrors] = useState<AppError[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailure(null);
    try {
      setErrors((await apiRequest<{ errors: AppError[] }>('/api/errors', { method: 'GET' })).errors);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'Gagal memuat laporan error.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleClear = async () => {
    if (!window.confirm('Kosongkan semua laporan error?')) return;
    try {
      await apiRequest('/api/errors?clear=1', { method: 'POST' });
      onNotify('Laporan error dikosongkan');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengosongkan laporan.');
    }
    await load();
  };

  return (
    <div className="kd-admin-panel">
      <div className="kd-admin-panel-head">
        <h3>Laporan Error Aplikasi</h3>
        {errors && errors.length > 0 && (
          <button type="button" className="kd-admin-link-btn" onClick={() => void handleClear()}>
            Kosongkan
          </button>
        )}
      </div>
      <p className="kd-admin-sys-desc">
        Dikirim otomatis dari perangkat pengguna, tanpa isi dokumen, nama, atau email. Terhapus sendiri
        setelah 30 hari tidak muncul lagi.
      </p>
      {failure ? (
        <p className="kd-admin-empty">{failure}</p>
      ) : !errors ? (
        <p className="kd-admin-empty">Memuat...</p>
      ) : errors.length === 0 ? (
        <p className="kd-admin-empty">Belum ada error yang dilaporkan.</p>
      ) : (
        <div className="kd-error-list">
          {errors.map((e) => (
            <details key={e.id}>
              <summary>
                <strong>{e.message}</strong>
                <span>
                  {e.count}x • {e.platform} • terakhir{' '}
                  {new Date(e.last_seen_at).toLocaleString('id-ID', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </summary>
              <pre>
                {e.path}
                {'\n'}
                {e.stack || 'Tanpa rincian'}
              </pre>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
