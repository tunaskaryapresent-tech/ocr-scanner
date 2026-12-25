import { useRef, useState } from 'react';
import {
  Check,
  Download,
  FilePlus2,
  Loader2,
  Monitor,
  MonitorSmartphone,
  Send,
  Smartphone,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { KlikDoAuthUser } from '../utils/authAndBilling';
import type { Transfer } from '../utils/deviceLink';
import type { DocumentSummary } from '../utils/documentLibrary';
import { saveDownloadedBlob } from '../utils/fileDownload';
import type { DeviceLinkState } from '../utils/useDeviceLink';
import { GoogleLogoSvg } from './UpgradeProModal';

interface DeviceLinkSheetProps {
  isOpen: boolean;
  link: DeviceLinkState;
  authUser: KlikDoAuthUser | null;
  authBusy: boolean;
  documents: DocumentSummary[];
  /** Listed first, because it is most likely the one to send */
  openDocumentId: string | null;
  onSignInGoogle: () => void;
  onClose: () => void;
}

const SHOWN_DOCUMENTS = 5;

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

function describeTransfer(t: Transfer): string {
  const side = `${t.direction === 'out' ? 'Ke' : 'Dari'} ${t.deviceName}`;
  if (t.state === 'failed') return t.note ?? 'Pengiriman gagal.';
  if (t.state === 'waiting') return `${side} • Menunggu giliran`;
  if (t.state === 'done') {
    const end =
      t.note ??
      (t.direction === 'out'
        ? 'Terkirim'
        : t.kind === 'document'
          ? 'Masuk ke Dokumen Saya'
          : 'Masuk ke folder Download');
    return `${side} • ${end}`;
  }
  if (t.done === 0) return `${side} • Menyambungkan...`;
  return `${side} • ${Math.round((t.done / Math.max(1, t.size)) * 100)}% dari ${formatSize(t.size)}`;
}

/** "Kirim ke Perangkat": sends documents and files to other devices of the same account */
export function DeviceLinkSheet({
  isOpen,
  link,
  authUser,
  authBusy,
  documents,
  openDocumentId,
  onSignInGoogle,
  onClose,
}: DeviceLinkSheetProps) {
  const [chosenDeviceId, setChosenDeviceId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const { status, devices, transfers, autoSend } = link;
  const target = devices.find((d) => d.deviceId === chosenDeviceId) ?? devices[0] ?? null;
  const sorted = [...documents].sort(
    (a, b) => Number(b.id === openDocumentId) - Number(a.id === openDocumentId),
  );
  const shown = showAll ? sorted : sorted.slice(0, SHOWN_DOCUMENTS);

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Kirim ke Perangkat">
      <div className="cs-sheet">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="cs-sheet-head">
          <div>
            <h3>Kirim ke Perangkat</h3>
            <p>Antara HP dan komputer, dengan akun Google yang sama</p>
          </div>
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        {!authUser && (
          <>
            <p className="kd-send-text">
              Masuk dengan akun Google yang sama di kedua perangkat. Setelah itu keduanya saling
              menemukan sendiri.
            </p>
            <button
              type="button"
              className="kd-google-btn"
              disabled={authBusy}
              onClick={onSignInGoogle}
            >
              <GoogleLogoSvg />
              <span>{authBusy ? 'Menghubungkan...' : 'Masuk dengan Google (Gmail)'}</span>
            </button>
          </>
        )}

        {authUser && !target && (
          <div className="kd-send-empty" role="status">
            {status === 'failed' ? (
              <>
                <TriangleAlert size={24} />
                <strong>Belum bisa mencari perangkat</strong>
                <span>Periksa koneksi internet, lalu coba lagi.</span>
                <button type="button" className="kd-setting-pill" onClick={link.retry}>
                  Coba lagi
                </button>
              </>
            ) : status === 'online' ? (
              <>
                <MonitorSmartphone size={24} />
                <strong>Belum ada perangkat lain yang online</strong>
                <span>
                  Buka KlikDo di HP atau komputer Anda dengan akun{' '}
                  <b className="kd-send-email">{authUser.email}</b>. Perangkat itu akan muncul di
                  sini.
                </span>
              </>
            ) : (
              <>
                <Loader2 size={24} className="kd-spin" />
                <span>Mencari perangkat Anda...</span>
              </>
            )}
          </div>
        )}

        {authUser && target && (
          <>
            <div className="kd-send-devices" role="radiogroup" aria-label="Perangkat tujuan">
              {devices.map((device) => {
                const Icon = device.kind === 'computer' ? Monitor : Smartphone;
                const isTarget = device.deviceId === target.deviceId;
                return (
                  <button
                    key={device.deviceId}
                    type="button"
                    role="radio"
                    aria-checked={isTarget}
                    className={`kd-send-device ${isTarget ? 'active' : ''}`}
                    onClick={() => setChosenDeviceId(device.deviceId)}
                  >
                    <Icon size={22} />
                    <span className="kd-send-meta">
                      <strong>{device.name}</strong>
                      <span>
                        <i className="kd-send-dot" aria-hidden="true" /> Online • {device.detail}
                      </span>
                    </span>
                    {isTarget && <Check size={18} />}
                  </button>
                );
              })}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="sr-only"
              aria-label="Pilih file untuk dikirim"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length === 0) return;
                link.send(
                  target,
                  files.map((file) => ({ kind: 'file', file, title: file.name })),
                );
              }}
            />
            <button
              type="button"
              className="kd-btn kd-btn-primary"
              onClick={() => fileInputRef.current?.click()}
            >
              <FilePlus2 size={18} />
              <span>Pilih File untuk Dikirim</span>
            </button>

            {shown.length > 0 && (
              <div className="kd-send-list">
                <h4>Atau kirim Dokumen Saya</h4>
                {shown.map((doc) => (
                  <div key={doc.id} className="kd-send-row">
                    {doc.thumbnail && <img src={doc.thumbnail} alt="" />}
                    <span className="kd-send-meta">
                      <strong>{doc.title}</strong>
                      <span>{doc.pageCount} Halaman</span>
                    </span>
                    <button
                      type="button"
                      className="kd-setting-pill"
                      aria-label={`Kirim ${doc.title}`}
                      onClick={() =>
                        link.send(target, [
                          { kind: 'document', documentId: doc.id, title: doc.title },
                        ])
                      }
                    >
                      <Send size={15} />
                      <span>Kirim</span>
                    </button>
                  </div>
                ))}
                {!showAll && sorted.length > SHOWN_DOCUMENTS && (
                  <button type="button" className="kd-send-more" onClick={() => setShowAll(true)}>
                    Lihat semua ({sorted.length})
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {transfers.length > 0 && (
          <div className="kd-send-list">
            <h4>Pengiriman</h4>
            {transfers.map((t) => {
              const { blob } = t;
              return (
                <div key={t.id} className="kd-send-row">
                  <span className={`kd-send-state ${t.state}`} aria-hidden="true">
                    {t.state === 'done' ? (
                      <Check size={16} />
                    ) : t.state === 'failed' ? (
                      <TriangleAlert size={16} />
                    ) : (
                      <Loader2 size={16} className="kd-spin" />
                    )}
                  </span>
                  <span className="kd-send-meta">
                    <strong>{t.title}</strong>
                    <span>{describeTransfer(t)}</span>
                    {t.state === 'active' && (
                      <progress max={Math.max(1, t.size)} value={t.done} aria-label="Kemajuan" />
                    )}
                  </span>
                  {blob && (
                    <button
                      type="button"
                      className="kd-setting-pill"
                      aria-label={`Simpan lagi ${t.title}`}
                      onClick={() => saveDownloadedBlob(blob, t.title)}
                    >
                      <Download size={15} />
                      <span>Simpan</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {authUser && (
          <label className="kd-send-auto">
            <input
              type="checkbox"
              checked={autoSend}
              onChange={(e) => link.setAutoSend(e.target.checked)}
            />
            <span className="kd-send-meta">
              <strong>Kirim otomatis setiap scan baru</strong>
              <span>
                Scan baru di perangkat ini masuk ke Dokumen Saya di perangkat Anda yang lain, begitu
                keduanya online
              </span>
            </span>
          </label>
        )}

        <p className="kd-send-text small">
          KlikDo harus terbuka di kedua perangkat. File dikirim langsung antar perangkat dan tidak
          disimpan di server KlikDo.
        </p>
      </div>
    </div>
  );
}
