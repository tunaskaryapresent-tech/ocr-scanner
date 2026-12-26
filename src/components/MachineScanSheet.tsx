import { Check, Download, FolderSync, Loader2, Monitor, Printer, RefreshCw, X } from 'lucide-react';
import { MissingDrivers } from './MissingDrivers';
import { useBackButton } from '../utils/backButton';
import { PAYMENT_CONFIG, formatIndonesianDate, formatRupiah } from '../utils/licenseManager';
import { useMachineScan, type ScannerFolder } from '../utils/useMachineScan';
import {
  WINDOWS_APP_URL,
  isWindowsApp,
  sendToWindows,
  type MachineScanSettings,
} from '../utils/windowsApp';

interface MachineScanSheetProps {
  /** Title of the open document, if new pages can be added to it */
  openDocTitle: string | null;
  /** Starts with adding to the open document, for scans asked for in the editor */
  addByDefault?: boolean;
  onScanned: (files: File[], addToOpenDocument: boolean) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function MachineScanSheet(props: MachineScanSheetProps) {
  return isWindowsApp() ? <ScanPanel {...props} /> : <DownloadPanel onClose={props.onClose} />;
}

function DownloadPanel({ onClose }: { onClose: () => void }) {
  useBackButton(true, onClose);
  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Scan dari Mesin">
      <div className="cs-sheet">
        <SheetHead subtitle="Untuk Fujitsu, Epson, Canon, HP, Brother, dan lainnya" onClose={onClose} />
        <p className="kd-machine-note">
          Browser tidak bisa mengendalikan mesin scanner. Pasang KlikDo untuk Windows, lalu scan
          langsung dari mesin dengan satu tombol.
        </p>
        <ol className="kd-machine-steps">
          <li>Unduh dan buka KlikDo-Setup.exe.</li>
          <li>
            Jika Windows menampilkan peringatan, pilih <strong>Info selengkapnya</strong>, lalu{' '}
            <strong>Tetap jalankan</strong>.
          </li>
          <li>Buka KlikDo, lalu pilih Scan dari Mesin.</li>
        </ol>
        <a className="kd-save-primary-btn kd-machine-download" href={WINDOWS_APP_URL}>
          <Download size={16} />
          <span>Unduh untuk Windows</span>
        </a>
        <p className="kd-machine-note">
          Untuk Windows 10 dan 11. Unduhannya gratis, scan dari mesin memerlukan paket Pro Windows (
          {formatRupiah(PAYMENT_CONFIG.windowsMonthlyPrice)}/bulan, {PAYMENT_CONFIG.windowsMaxComputers}{' '}
          komputer).
        </p>
      </div>
    </div>
  );
}

function ScanPanel({ openDocTitle, addByDefault, onScanned, onClose, onNotify }: MachineScanSheetProps) {
  const scan = useMachineScan({ openDocTitle, addByDefault, onScanned, onNotify });
  const { scanners, chosen, settings, change, isSearching, isScanning, isStopping, isChecking } = scan;
  const { addToOpen, otherComputers, folder, error } = scan;
  const pageCount = scan.pages.length;

  const close = () => {
    // Closing now would lose the pages that are still coming
    if (!isScanning) onClose();
  };
  useBackButton(true, close);

  if (otherComputers) {
    return (
      <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Ganti komputer">
        <div className="cs-sheet">
          <SheetHead subtitle={`Paket ini untuk ${PAYMENT_CONFIG.windowsMaxComputers} komputer`} onClose={close} />
          <p className="kd-machine-note">
            Paket Anda sudah dipakai di komputer lain. Lepas salah satu untuk scan di komputer ini.
            ID setiap komputer ada di menu Pengaturan.
          </p>
          <div className="kd-machine-list">
            {otherComputers.map((c) => (
              <div key={c.id} className="kd-machine-item">
                <Monitor size={18} />
                <span>
                  {c.id}
                  <small>Terakhir dipakai {formatIndonesianDate(Date.parse(c.lastUsedAt))}</small>
                </span>
                <button
                  type="button"
                  className="cs-btn cs-btn-secondary cs-btn-sm"
                  disabled={isChecking}
                  onClick={() => void scan.replaceComputer(c.id)}
                >
                  Lepas
                </button>
              </div>
            ))}
          </div>
          {error && (
            <p className="kd-machine-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Scan dari Mesin">
      <div className="cs-sheet">
        <SheetHead subtitle="Hasilnya langsung masuk ke KlikDo" onClose={isScanning ? null : close} />

        {isScanning ? (
          <div className="kd-machine-empty" role="status">
            <Loader2 size={30} className="kd-spin" />
            <strong>{isStopping ? 'Menghentikan...' : `Memindai dengan ${chosen?.name ?? 'mesin'}`}</strong>
            <span>{pageCount > 0 ? `${pageCount} halaman masuk` : 'Menunggu halaman pertama...'}</span>
            <button
              type="button"
              className="cs-btn cs-btn-secondary"
              disabled={isStopping}
              onClick={scan.stop}
            >
              Hentikan
            </button>
          </div>
        ) : (
          <>
            {scanners.length > 0 && (
              <div className="kd-machine-list" role="radiogroup" aria-label="Mesin scanner">
                {scanners.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={s.id === chosen?.id}
                    className={`kd-machine-item ${s.id === chosen?.id ? 'active' : ''}`}
                    onClick={() => change({ scannerId: s.id })}
                  >
                    <Printer size={18} />
                    <span>{s.name}</span>
                    {s.id === chosen?.id && <Check size={17} />}
                  </button>
                ))}
              </div>
            )}

            <MissingDrivers drivers={scan.missingDrivers} />

            {scanners.length === 0 && (isSearching || scan.missingDrivers.length === 0) && (
              <div className="kd-machine-empty">
                {isSearching ? <Loader2 size={30} className="kd-spin" /> : <Printer size={30} />}
                <strong>{isSearching ? 'Mencari mesin scanner...' : 'Mesin scanner belum ditemukan'}</strong>
                <span>
                  {isSearching
                    ? 'Lewat kabel USB dan WiFi, sebentar saja'
                    : 'Nyalakan mesin, sambungkan kabel atau WiFi, dan pasang driver dari mereknya. ScanSnap: pakai Folder Otomatis di bawah.'}
                </span>
              </div>
            )}

            <button type="button" className="cs-btn cs-btn-secondary" disabled={isSearching} onClick={scan.search}>
              <RefreshCw size={15} className={isSearching ? 'kd-spin' : undefined} />
              <span>{isSearching ? 'Mencari mesin...' : 'Cari Ulang'}</span>
            </button>

            {chosen && (
              <>
                <MachineOptions settings={settings} onChange={change} />
                {openDocTitle !== null && (
                  <label className="cs-check-opt">
                    <input
                      type="checkbox"
                      checked={addToOpen}
                      onChange={(e) => scan.setAddToOpen(e.target.checked)}
                    />
                    <span>Tambahkan ke dokumen {openDocTitle}</span>
                  </label>
                )}

                {error && (
                  <p className="kd-machine-error" role="alert">
                    {error}
                  </p>
                )}

                <button type="button" className="kd-save-primary-btn"
                  disabled={isChecking}
                  onClick={() => void scan.start()}
                >
                  {isChecking ? <Loader2 size={16} className="kd-spin" /> : <Printer size={16} />}
                  <span>Mulai Scan</span>
                </button>
              </>
            )}

            <ScannerFolderCard folder={folder} />
          </>
        )}
      </div>
    </div>
  );
}

interface MachineOptionsProps {
  settings: MachineScanSettings;
  onChange: (part: Partial<MachineScanSettings>) => void;
}

export function MachineOptions({ settings, onChange }: MachineOptionsProps) {
  return (
    <>
      <div className="kd-machine-options">
        <label className="cs-field">
          <span>Sumber kertas</span>
          <select
            className="cs-select"
            value={settings.source}
            onChange={(e) => onChange({ source: e.target.value as MachineScanSettings['source'] })}
          >
            <option value="auto">Otomatis</option>
            <option value="flatbed">Kaca</option>
            <option value="feeder">Pengumpan, satu sisi</option>
            <option value="duplex">Pengumpan, dua sisi</option>
          </select>
        </label>
        <label className="cs-field">
          <span>Warna</span>
          <select
            className="cs-select"
            value={settings.color}
            onChange={(e) => onChange({ color: e.target.value as MachineScanSettings['color'] })}
          >
            <option value="color">Berwarna</option>
            <option value="gray">Abu-abu</option>
            <option value="bw">Hitam putih</option>
          </select>
        </label>
        <label className="cs-field">
          <span>Ukuran kertas</span>
          <select
            className="cs-select"
            value={settings.paper}
            onChange={(e) => onChange({ paper: e.target.value as MachineScanSettings['paper'] })}
          >
            <option value="a4">A4</option>
            <option value="f4">F4 / Folio</option>
            <option value="a5">A5</option>
            <option value="a3">A3</option>
            <option value="letter">Letter</option>
            <option value="legal">Legal</option>
          </select>
        </label>
        <label className="cs-field">
          <span>Ketajaman</span>
          <select
            className="cs-select"
            value={settings.dpi}
            onChange={(e) => onChange({ dpi: Number(e.target.value) })}
          >
            <option value={150}>150 dpi, cepat</option>
            <option value={200}>200 dpi</option>
            <option value={300}>300 dpi, untuk OCR</option>
            <option value={600}>600 dpi, paling tajam</option>
          </select>
        </label>
      </div>

      <label className="cs-check-opt">
        <input
          type="checkbox"
          checked={settings.useDriverWindow}
          onChange={(e) => onChange({ useDriverWindow: e.target.checked })}
        />
        <span>Pakai jendela bawaan mesin (jika hasil scan bermasalah)</span>
      </label>
    </>
  );
}

export function ScannerFolderCard({ folder }: { folder: ScannerFolder }) {
  return (
    <div className="kd-machine-folder">
      <FolderSync size={20} />
      <div>
        <strong>Folder Otomatis</strong>
        <span>
          {folder.path
            ? `Aktif. File baru di ${folder.path} langsung masuk selama KlikDo terbuka.`
            : 'Untuk ScanSnap dan mesin yang menyimpan ke folder. File baru langsung masuk ke KlikDo.'}
        </span>
        <div className="cs-conv-actions">
          {folder.scanSnapPath && folder.path !== folder.scanSnapPath && (
            <button
              type="button"
              className="cs-btn cs-btn-secondary"
              onClick={() => sendToWindows({ type: 'useScanSnapFolder' })}
            >
              Pakai Folder ScanSnap
            </button>
          )}
          <button
            type="button"
            className="cs-btn cs-btn-secondary"
            onClick={() => sendToWindows({ type: 'chooseFolder' })}
          >
            {folder.path ? 'Ganti Folder' : 'Pilih Folder'}
          </button>
          {folder.path && (
            <button
              type="button"
              className="cs-btn cs-btn-secondary"
              onClick={() => sendToWindows({ type: 'stopFolder' })}
            >
              Matikan
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function SheetHead({ subtitle, onClose }: { subtitle: string; onClose: (() => void) | null }) {
  return (
    <>
      <div className="cs-sheet-handle" aria-hidden="true" />
      <div className="cs-sheet-head">
        <div>
          <h3>Scan dari Mesin</h3>
          <p>{subtitle}</p>
        </div>
        {onClose && (
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        )}
      </div>
    </>
  );
}
