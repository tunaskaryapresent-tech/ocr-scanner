import { useEffect, useState } from 'react';
import { apiRequest } from '../utils/authAndBilling';

interface DeviceSummary {
  devices: number;
  busyNetworks: {
    id: string;
    devices: number;
    documents: number;
    platforms: string[];
    lastSeenAt: string;
  }[];
}

/** Admin: networks with many devices this month, as a hint and not as proof */
export function AdminDevicesPanel() {
  const [data, setData] = useState<DeviceSummary | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<DeviceSummary>('/api/usage', { method: 'GET' })
      .then(setData)
      .catch((err) => setFailure(err instanceof Error ? err.message : 'Gagal memuat data perangkat.'));
  }, []);

  return (
    <div className="kd-admin-panel">
      <h3>Perangkat Bulan Ini{data && ` (${data.devices})`}</h3>
      <p className="kd-admin-sys-desc">
        Kuota gratis dihitung per perangkat. Jaringan dengan banyak perangkat ditandai di sini, tetapi
        tidak diblokir: kantor, sekolah, dan operator seluler memakai satu IP untuk banyak orang.
      </p>
      {failure ? (
        <p className="kd-admin-empty">{failure}</p>
      ) : !data ? (
        <p className="kd-admin-empty">Memuat...</p>
      ) : data.busyNetworks.length === 0 ? (
        <p className="kd-admin-empty">Tidak ada jaringan dengan banyak perangkat.</p>
      ) : (
        <div className="kd-admin-tx-list">
          {data.busyNetworks.map((n) => (
            <div key={n.id} className="kd-admin-tx-row">
              <div>
                <strong>Jaringan {n.id}</strong>
                <span>{n.platforms.join(' • ')}</span>
              </div>
              <div className="kd-admin-tx-right">
                <strong>{n.devices} perangkat</strong>
                <span>{n.documents} dokumen</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
