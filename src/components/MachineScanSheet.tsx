import { useEffect, useRef, useState } from 'react';
import { Check, Download, FolderSync, Loader2, Monitor, Printer, RefreshCw, X } from 'lucide-react';
import { useBackButton } from '../utils/backButton';
import { PAYMENT_CONFIG, formatIndonesianDate, formatRupiah } from '../utils/licenseManager';
import {
  WINDOWS_APP_URL,
  fileFromBase64,
  isWindowsApp,
  onWindowsMessage,
  sendToWindows,
  type MachineScanner,
  type MachineScanSettings,
} from '../utils/windowsApp';
import { registerThisComputer, releaseComputer, type WindowsDevice } from '../utils/windowsDevices';

interface MachineScanSheetProps {
  /** Title of the open document, if new pages can be added to it */
  openDocTitle: string | null;
  onScanned: (files: File[], addToOpenDocument: boolean) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const STORAGE_KEY = 'klikdo_machine_scan_v1';

const DEFAULTS: MachineScanSettings = {
  scannerId: '',
  source: 'auto',
  color: 'color',
  paper: 'a4',
  dpi: 300,
  useDriverWindow: false,
};

function loadSettings(): MachineScanSettings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as object) };
  } catch {
    return DEFAULTS;
  }
}

function saveSettings(settings: MachineScanSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // The choices are only not remembered
  }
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

function ScanPanel({ openDocTitle, onScanned, onClose, onNotify }: MachineScanSheetProps) {
  const [settings, setSettings] = useState<MachineScanSettings>(loadSettings);
  const [scanners, setScanners] = useState<MachineScanner[]>([]);
  const [isSearching, setIsSearching] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [pageCount, setPageCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  /** Set when the account's places are taken by these other computers */
  const [otherComputers, setOtherComputers] = useState<WindowsDevice[] | null>(null);
  const [addToOpen, setAddToOpen] = useState(false);
  const [folder, setFolder] = useState<{ path: string | null; scanSnapPath: string | null }>({
    path: null,
    scanSnapPath: null,
  });
  const pagesRef = useRef<File[]>([]);

  const close = () => {
    // Closing now would lose the pages that are still coming
    if (!isScanning) onClose();
  };
  useBackButton(true, close);

  const finishRef = useRef<(message: string | null) => void>(() => undefined);
  finishRef.current = (message) => {
    const files = pagesRef.current;
    pagesRef.current = [];
    setIsScanning(false);
    setIsStopping(false);
    if (files.length === 0) {
      setError(message ?? 'Tidak ada halaman yang masuk. Pastikan kertas sudah di mesin, lalu scan lagi.');
      return;
    }
    // Pages read before a paper jam are kept
    if (message) onNotify(`${files.length} halaman masuk. ${message}`);
    onScanned(files, addToOpen && openDocTitle !== null);
  };

  useEffect(() => {
    const stop = onWindowsMessage((message) => {
      switch (message.type) {
        case 'scanners':
          setScanners(message.scanners);
          setIsSearching(!message.done);
          break;
        case 'scanPage':
          pagesRef.current.push(
            fileFromBase64(message.data, `Scan_${message.number}.jpg`, 'image/jpeg'),
          );
          setPageCount(message.number);
          break;
        case 'scanDone':
          finishRef.current(message.error);
          break;
        case 'folder':
          setFolder(message);
          break;
        case 'folderError':
          onNotify(message.message);
          break;
      }
    });
    sendToWindows({ type: 'findScanners' });
    // The app answers this one with the folder too
    sendToWindows({ type: 'ready' });
    return stop;
  }, [onNotify]);

  const chosen = scanners.find((s) => s.id === settings.scannerId) ?? scanners[0];

  const change = (part: Partial<MachineScanSettings>) => {
    const next = { ...settings, ...part };
    setSettings(next);
    saveSettings(next);
  };

  const search = () => {
    setError(null);
    setIsSearching(true);
    setScanners([]);
    sendToWindows({ type: 'findScanners' });
  };

  const start = async () => {
    if (!chosen || isChecking) return;
    setError(null);
    setIsChecking(true);
    try {
      const answer = await registerThisComputer();
      if (answer.result === 'full') {
        setOtherComputers(answer.devices);
        return;
      }
      if (answer.result === 'no_plan') {
        setError('Paket Pro Windows di akun ini tidak aktif.');
        return;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Komputer ini belum bisa diperiksa. Coba lagi.');
      return;
    } finally {
      setIsChecking(false);
    }
    change({ scannerId: chosen.id });
    pagesRef.current = [];
    setPageCount(0);
    setError(null);
    setIsScanning(true);
    sendToWindows({ type: 'scan', ...settings, scannerId: chosen.id });
  };

  const replaceComputer = async (id: string) => {
    setIsChecking(true);
    setError(null);
    try {
      await releaseComputer(id);
      setOtherComputers(null);
      onNotify('Komputer lama dilepas. Tekan Mulai Scan untuk memakai komputer ini.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Komputer belum bisa dilepas. Coba lagi.');
    } finally {
      setIsChecking(false);
    }
  };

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
                  onClick={() => void replaceComputer(c.id)}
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
              onClick={() => {
                setIsStopping(true);
                sendToWindows({ type: 'cancelScan' });
              }}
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

            {scanners.length === 0 && (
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

            <button type="button" className="cs-btn cs-btn-secondary" disabled={isSearching} onClick={search}>
              <RefreshCw size={15} className={isSearching ? 'kd-spin' : undefined} />
              <span>{isSearching ? 'Mencari mesin...' : 'Cari Ulang'}</span>
            </button>

            {chosen && (
              <>
                <div className="kd-machine-options">
                  <label className="cs-field">
                    <span>Sumber kertas</span>
                    <select
                      className="cs-select"
                      value={settings.source}
                      onChange={(e) => change({ source: e.target.value as MachineScanSettings['source'] })}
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
                      onChange={(e) => change({ color: e.target.value as MachineScanSettings['color'] })}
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
                      onChange={(e) => change({ paper: e.target.value as MachineScanSettings['paper'] })}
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
                      onChange={(e) => change({ dpi: Number(e.target.value) })}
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
                    onChange={(e) => change({ useDriverWindow: e.target.checked })}
                  />
                  <span>Pakai jendela bawaan mesin (jika hasil scan bermasalah)</span>
                </label>
                {openDocTitle !== null && (
                  <label className="cs-check-opt">
                    <input
                      type="checkbox"
                      checked={addToOpen}
                      onChange={(e) => setAddToOpen(e.target.checked)}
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
                  onClick={() => void start()}
                >
                  {isChecking ? <Loader2 size={16} className="kd-spin" /> : <Printer size={16} />}
                  <span>Mulai Scan</span>
                </button>
              </>
            )}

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
          </>
        )}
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
