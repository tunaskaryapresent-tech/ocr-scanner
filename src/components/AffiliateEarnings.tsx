import { useState, type FormEvent } from 'react';
import { formatIndonesianDate, formatRupiah } from '../utils/licenseManager';
import {
  MINIMUM_PAYOUT,
  PAYOUT_METHODS,
  requestPayout,
  type AffiliatePayout,
  type ReferralSummary,
} from '../utils/referral';

interface AffiliateEarningsProps {
  summary: ReferralSummary;
  onPayoutRequested: (message: string) => void;
}

const PAYOUT_STATUS: Record<AffiliatePayout['status'], string> = {
  requested: 'Diproses',
  paid: 'Sudah ditransfer',
  rejected: 'Ditolak, saldo kembali',
};

/** The inviter's friends and commission, and the form to have it transferred */
export function AffiliateEarnings({ summary, onPayoutRequested }: AffiliateEarningsProps) {
  const lastPayout = summary.payouts[0];
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [method, setMethod] = useState(lastPayout?.method ?? PAYOUT_METHODS[0]);
  const [accountNumber, setAccountNumber] = useState(lastPayout?.accountNumber ?? '');
  const [accountName, setAccountName] = useState(lastPayout?.accountName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isWaiting = summary.inPayout > 0;
  const canRequest = !isWaiting && summary.balance >= MINIMUM_PAYOUT;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const outcome = await requestPayout({ method, accountNumber, accountName });
      if (outcome.ok) onPayoutRequested(outcome.message);
      else setError(outcome.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pencairan belum bisa diminta.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="kd-invite-stats">
        <div>
          <strong>{summary.friends}</strong>
          <span>Teman bergabung</span>
        </div>
        <div>
          <strong>{summary.subscribers}</strong>
          <span>Berlangganan Pro</span>
        </div>
      </div>

      <div className="kd-invite-payout">
        <div className="kd-invite-payout-head">
          <div>
            <span>Saldo komisi</span>
            <strong>{formatRupiah(summary.balance)}</strong>
          </div>
          {!isFormOpen && (
            <button
              type="button"
              className="kd-setting-pill"
              disabled={!canRequest}
              onClick={() => setIsFormOpen(true)}
            >
              Cairkan
            </button>
          )}
        </div>

        {!canRequest && !isWaiting && (
          <p className="kd-invite-note">
            Bisa dicairkan ke rekening bank atau e-wallet mulai {formatRupiah(MINIMUM_PAYOUT)}.
          </p>
        )}

        {isFormOpen && canRequest && (
          <form onSubmit={(e) => void handleSubmit(e)}>
            <label>
              Kirim ke
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                {PAYOUT_METHODS.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label>
              Nomor rekening atau HP
              <input
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                inputMode="numeric"
                autoComplete="off"
                maxLength={30}
                required
              />
            </label>
            <label>
              Nama pemilik
              <input
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                autoComplete="name"
                maxLength={60}
                required
              />
            </label>
            {error && (
              <p className="kd-invite-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="kd-btn kd-btn-primary" disabled={busy}>
              {busy ? 'Mengirim...' : `Cairkan ${formatRupiah(summary.balance)}`}
            </button>
          </form>
        )}

        {summary.payouts.length > 0 && (
          <ul className="kd-invite-payout-list">
            {summary.payouts.map((p) => (
              <li key={p.id}>
                <div>
                  {formatRupiah(p.amount)} ke {p.method}
                  <small>
                    {formatIndonesianDate(Date.parse(p.createdAt))}
                    {p.note && ` · ${p.note}`}
                  </small>
                </div>
                <span>{PAYOUT_STATUS[p.status]}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
