import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  fetchAdminAffiliate,
  runAdminAffiliateAction,
  type AdminAffiliateData,
} from '../utils/authAndBilling';
import { formatIndonesianDate, formatRupiah } from '../utils/licenseManager';

interface AdminAffiliatePanelProps {
  onNotify: (msg: string) => void;
}

const PAYOUT_LABELS = { requested: 'PERLU TRANSFER', paid: 'SUDAH DITRANSFER', rejected: 'DITOLAK' };
const COMMISSION_LABELS = { open: 'SALDO', in_payout: 'DICAIRKAN', voided: 'DIBATALKAN' };

function formatDay(iso: string): string {
  return formatIndonesianDate(Date.parse(iso));
}

/** Admin tab: transfer the requested payouts by hand, and cancel commissions that are not valid */
export function AdminAffiliatePanel({ onNotify }: AdminAffiliatePanelProps) {
  const [data, setData] = useState<AdminAffiliateData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await fetchAdminAffiliate());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data affiliate.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (payload: Parameters<typeof runAdminAffiliateAction>[0]) => {
    setBusy(true);
    try {
      onNotify((await runAdminAffiliateAction(payload)).message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menjalankan aksi affiliate.');
    }
    await load();
    setBusy(false);
  };

  if (error) {
    return (
      <div className="kd-admin-panel" role="alert">
        <p className="kd-admin-empty">{error}</p>
        <button type="button" className="kd-admin-link-btn" onClick={() => void load()}>
          Coba lagi
        </button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="kd-admin-loading">
        <Loader2 size={28} className="kd-spin" />
        <span>Memuat data affiliate...</span>
      </div>
    );
  }

  return (
    <div className="kd-admin-section">
      <div className="kd-admin-panel">
        <h3>Pencairan Komisi</h3>
        <p className="kd-admin-sys-desc">
          Transfer sendiri ke tujuan di bawah, lalu tekan Sudah Ditransfer.
        </p>
        {data.payouts.length === 0 ? (
          <p className="kd-admin-empty">Belum ada permintaan pencairan.</p>
        ) : (
          <div className="kd-admin-tx-list">
            {data.payouts.map((p) => (
              <div key={p.id} className="kd-admin-tx-row">
                <div>
                  <strong>
                    {p.method} {p.accountNumber}
                  </strong>
                  <span>
                    a.n. {p.accountName} • {p.userEmail} • {formatDay(p.finishedAt || p.createdAt)}
                  </span>
                  {p.status === 'requested' && (
                    <div className="kd-admin-user-actions">
                      <button
                        type="button"
                        className="kd-admin-act-btn pro"
                        disabled={busy}
                        onClick={() => {
                          const question = `Sudah mentransfer ${formatRupiah(p.amount)} ke ${p.method} ${p.accountNumber}?`;
                          if (window.confirm(question)) void run({ action: 'payout_paid', id: p.id });
                        }}
                      >
                        Sudah Ditransfer
                      </button>
                      <button
                        type="button"
                        className="kd-admin-act-btn warn"
                        disabled={busy}
                        onClick={() => {
                          const note = window.prompt('Alasan penolakan (dilihat oleh pengajak):');
                          if (note !== null) void run({ action: 'payout_rejected', id: p.id, note });
                        }}
                      >
                        Tolak
                      </button>
                    </div>
                  )}
                </div>
                <div className="kd-admin-tx-right">
                  <strong>{formatRupiah(p.amount)}</strong>
                  <span className={`kd-status-pill ${p.status}`}>{PAYOUT_LABELS[p.status]}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="kd-admin-panel">
        <h3>Komisi Terbaru</h3>
        {data.commissions.length === 0 ? (
          <p className="kd-admin-empty">
            Belum ada komisi. Komisi muncul saat teman yang diajak membayar Pro.
          </p>
        ) : (
          <div className="kd-admin-tx-list">
            {data.commissions.map((c) => (
              <div key={c.id} className="kd-admin-tx-row">
                <div>
                  <strong>{c.inviterEmail}</strong>
                  <span>
                    {c.percent}% dari {formatRupiah(c.paymentAmount)} • dibayar {c.inviteeEmail} •{' '}
                    {c.orderId} • {formatDay(c.createdAt)}
                  </span>
                  {c.state === 'open' && (
                    <div className="kd-admin-user-actions">
                      <button
                        type="button"
                        className="kd-admin-act-btn warn"
                        disabled={busy}
                        onClick={() => {
                          const question = `Batalkan komisi ${formatRupiah(c.amount)} untuk ${c.inviterEmail}? Ini tidak bisa dikembalikan.`;
                          if (window.confirm(question)) void run({ action: 'void_commission', id: c.id });
                        }}
                      >
                        Batalkan Komisi
                      </button>
                    </div>
                  )}
                </div>
                <div className="kd-admin-tx-right">
                  <strong>{formatRupiah(c.amount)}</strong>
                  <span className={`kd-status-pill ${c.state}`}>{COMMISSION_LABELS[c.state]}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
