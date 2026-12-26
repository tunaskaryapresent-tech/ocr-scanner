import { useEffect, useRef, useState } from 'react';
import {
  AppWindow,
  Camera,
  Check,
  File as FileIcon,
  Files,
  Loader2,
  Monitor,
  Printer,
  RefreshCw,
  Square,
} from 'lucide-react';
import { PAYMENT_CONFIG, formatIndonesianDate } from '../../utils/licenseManager';
import { useMachineScan } from '../../utils/useMachineScan';
import { onWindowsMessage, sendToWindows, type ScannerApp } from '../../utils/windowsApp';
import { MachineOptions, ScannerFolderCard } from '../MachineScanSheet';
import { MissingDrivers } from '../MissingDrivers';

export type ScanSource = 'camera' | 'machine';

interface SourceCardsProps {
  /** Null on the start screen, where a card opens the scan screen */
  chosen: ScanSource | null;
  hasMachinePlan: boolean;
  disabled?: boolean;
  onChoose: (source: ScanSource) => void;
}

/** The two ways to start a scan */
export function SourceCards({ chosen, hasMachinePlan, disabled, onChoose }: SourceCardsProps) {
  return (
    <div className={`kw-sources ${chosen ? 'compact' : ''}`}>
      <button
        type="button"
        className={`kw-source ${chosen === 'camera' ? 'active' : ''}`}
        aria-pressed={chosen ? chosen === 'camera' : undefined}
        disabled={disabled}
        onClick={() => onChoose('camera')}
      >
        <span className="kw-source-icon">
          <Camera size={26} />
        </span>
        <span>
          <strong>Kamera</strong>
          <small>Foto dokumen dengan webcam atau kamera dokumen</small>
        </span>
      </button>
      <button
        type="button"
        className={`kw-source ${chosen === 'machine' ? 'active' : ''}`}
        aria-pressed={chosen ? chosen === 'machine' : undefined}
        disabled={disabled}
        onClick={() => onChoose('machine')}
      >
        <span className="kw-source-icon">
          <Printer size={26} />
        </span>
        <span>
          <strong>
            Mesin atau aplikasi scanner
            {!hasMachinePlan && <em className="kd-pro-pill">PRO WINDOWS</em>}
          </strong>
          <small>Fujitsu, Epson, Canon, HP, Brother, dan lainnya</small>
        </span>
      </button>
    </div>
  );
}

interface ScanSourceViewProps {
  source: ScanSource;
  hasMachinePlan: boolean;
  openDocTitle: string | null;
  onChooseSource: (source: ScanSource) => void;
  onOpenCamera: (batchMode: boolean) => void;
  onScanned: (files: File[], addToOpenDocument: boolean) => void;
  onScanningChange: (isScanning: boolean) => void;
  onNotify: (message: string) => void;
}

export function ScanSourceView({
  source,
  hasMachinePlan,
  openDocTitle,
  onChooseSource,
  onOpenCamera,
  onScanned,
  onScanningChange,
  onNotify,
}: ScanSourceViewProps) {
  const [isScanning, setIsScanning] = useState(false);
  const reportScanning = (next: boolean) => {
    setIsScanning(next);
    onScanningChange(next);
  };

  return (
    <div className="kw-page kw-scan-page">
      <h1>Mulai scan</h1>
      <SourceCards
        chosen={source}
        hasMachinePlan={hasMachinePlan}
        disabled={isScanning}
        onChoose={onChooseSource}
      />
      {source === 'camera' ? (
        <section className="kw-panel kw-camera-choice" aria-label="Scan dengan kamera">
          <button type="button" className="kw-choice" onClick={() => onOpenCamera(false)}>
            <FileIcon size={22} />
            <span>
              <strong>Satu halaman</strong>
              <small>Setelah difoto, langsung terbuka di editor</small>
            </span>
          </button>
          <button type="button" className="kw-choice" onClick={() => onOpenCamera(true)}>
            <Files size={22} />
            <span>
              <strong>Banyak halaman</strong>
              <small>Foto berturut-turut, lalu jadi satu dokumen</small>
            </span>
          </button>
          <p>Tepi kertas dipotong dan halaman diluruskan otomatis.</p>
        </section>
      ) : (
        <MachinePanel
          openDocTitle={openDocTitle}
          onScanned={onScanned}
          onScanningChange={reportScanning}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}

interface MachinePanelProps {
  openDocTitle: string | null;
  onScanned: (files: File[], addToOpenDocument: boolean) => void;
  onScanningChange: (isScanning: boolean) => void;
  onNotify: (message: string) => void;
}

function MachinePanel({ openDocTitle, onScanned, onScanningChange, onNotify }: MachinePanelProps) {
  const scan = useMachineScan({ openDocTitle, onScanned, onNotify });
  const { scanners, chosen, isSearching, isScanning, isStopping, isChecking, pages } = scan;
  const apps = useScannerApps();

  const reportRef = useRef(onScanningChange);
  reportRef.current = onScanningChange;
  useEffect(() => {
    if (!isScanning) return;
    reportRef.current(true);
    return () => reportRef.current(false);
  }, [isScanning]);

  if (scan.otherComputers) {
    return (
      <section className="kw-panel" aria-label="Ganti komputer">
        <h2>Paket ini untuk {PAYMENT_CONFIG.windowsMaxComputers} komputer</h2>
        <p className="kd-machine-note">
          Paket Anda sudah dipakai di komputer lain. Lepas salah satu untuk scan di komputer ini. ID
          setiap komputer ada di menu Pengaturan.
        </p>
        <div className="kd-machine-list">
          {scan.otherComputers.map((c) => (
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
        {scan.error && (
          <p className="kd-machine-error" role="alert">
            {scan.error}
          </p>
        )}
      </section>
    );
  }

  return (
    <div className="kw-scan-columns">
      <section className="kw-panel kw-scan-settings" aria-label="Pengaturan scan">
        <div className="kw-panel-head">
          <h2>Mesin scanner</h2>
          <button
            type="button"
            className="kw-link"
            disabled={isSearching || isScanning}
            onClick={scan.search}
          >
            <RefreshCw size={14} className={isSearching ? 'kd-spin' : undefined} />
            {isSearching ? 'Mencari...' : 'Cari ulang'}
          </button>
        </div>

        <fieldset disabled={isScanning}>
          {scanners.length > 0 ? (
            <div className="kd-machine-list" role="radiogroup" aria-label="Mesin scanner">
              {scanners.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={s.id === chosen?.id}
                  className={`kd-machine-item ${s.id === chosen?.id ? 'active' : ''}`}
                  onClick={() => scan.change({ scannerId: s.id })}
                >
                  <Printer size={18} />
                  <span>{s.name}</span>
                  {s.id === chosen?.id && <Check size={17} />}
                </button>
              ))}
            </div>
          ) : isSearching || scan.missingDrivers.length === 0 ? (
            <p className="kd-machine-note">
              {isSearching
                ? 'Mencari mesin lewat kabel USB dan WiFi...'
                : 'Mesin belum ditemukan. Nyalakan mesin, sambungkan kabel atau WiFi, dan pasang driver dari mereknya. Untuk ScanSnap, pakai aplikasi scanner dan Folder Otomatis.'}
            </p>
          ) : null}
          <MissingDrivers drivers={scan.missingDrivers} />

          <MachineOptions settings={scan.settings} onChange={scan.change} />
          {openDocTitle !== null && (
            <label className="cs-check-opt">
              <input
                type="checkbox"
                checked={scan.addToOpen}
                onChange={(e) => scan.setAddToOpen(e.target.checked)}
              />
              <span>Tambahkan ke dokumen {openDocTitle}</span>
            </label>
          )}
        </fieldset>

        {scan.error && (
          <p className="kd-machine-error" role="alert">
            {scan.error}
          </p>
        )}

        {isScanning ? (
          <button
            type="button"
            className="cs-btn cs-btn-secondary kw-scan-start"
            disabled={isStopping}
            onClick={scan.stop}
          >
            <Square size={15} />
            <span>{isStopping ? 'Menghentikan...' : 'Hentikan'}</span>
          </button>
        ) : (
          <button
            type="button"
            className="cs-btn cs-btn-primary kw-scan-start"
            disabled={!chosen || isChecking}
            onClick={() => void scan.start()}
          >
            {isChecking ? <Loader2 size={16} className="kd-spin" /> : <Printer size={16} />}
            <span>Mulai Scan</span>
          </button>
        )}
      </section>

      <div className="kw-scan-side">
        <section className="kw-panel kw-preview" aria-label="Halaman yang dipindai">
          <div className="kw-panel-head">
            <h2>Halaman yang dipindai</h2>
            <span role="status">
              {isScanning && (pages.length > 0 ? `${pages.length} halaman masuk` : 'Menunggu halaman pertama...')}
            </span>
          </div>
          {pages.length > 0 ? (
            <ol className="kw-preview-pages">
              {pages.map((page, i) => (
                <li key={page.name}>
                  <PagePreview file={page} />
                  <span>{i + 1}</span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="kw-empty">
              {isScanning ? <Loader2 size={28} className="kd-spin" /> : <Files size={28} />}
              <span>
                {isScanning
                  ? `Memindai dengan ${chosen?.name ?? 'mesin'}`
                  : 'Halaman tampil di sini saat mesin bekerja, lalu terbuka di editor.'}
              </span>
            </div>
          )}
        </section>

        <section className="kw-panel" aria-label="Aplikasi scanner lain">
          <h2>Aplikasi scanner lain</h2>
          <p className="kd-machine-note">
            Scan dari aplikasi bawaan mesin, seperti ScanSnap Home atau PaperStream Capture. Simpan
            hasilnya ke Folder Otomatis, lalu KlikDo membukanya.
          </p>
          {apps.length > 0 && (
            <div className="kw-app-list">
              {apps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  className="cs-btn cs-btn-secondary"
                  disabled={isScanning}
                  onClick={() => {
                    sendToWindows({ type: 'openScannerApp', id: app.id });
                    onNotify(
                      scan.folder.path
                        ? `Membuka ${app.name}. Simpan hasilnya ke ${scan.folder.path}`
                        : `Membuka ${app.name}. Pilih Folder Otomatis agar hasilnya masuk ke KlikDo.`,
                    );
                  }}
                >
                  <AppWindow size={16} />
                  <span>{app.name}</span>
                </button>
              ))}
            </div>
          )}
          <ScannerFolderCard folder={scan.folder} />
        </section>
      </div>
    </div>
  );
}

function useScannerApps(): ScannerApp[] {
  const [apps, setApps] = useState<ScannerApp[]>([]);
  useEffect(() => {
    const stop = onWindowsMessage((message) => {
      if (message.type === 'scannerApps') setApps(message.apps);
    });
    sendToWindows({ type: 'findScannerApps' });
    return stop;
  }, []);
  return apps;
}

const PREVIEW_WIDTH = 220;

/** Drawn small, because a stack of full scans would fill the memory */
function PagePreview({ file }: { file: File }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    let cancelled = false;
    createImageBitmap(file, { resizeWidth: PREVIEW_WIDTH, resizeQuality: 'medium' })
      .then((bitmap) => {
        const canvas = canvasRef.current;
        if (canvas && !cancelled) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
        }
        bitmap.close();
      })
      .catch((err) => console.error('[klikdo-scan] Preview failed:', err));
    return () => {
      cancelled = true;
    };
  }, [file]);
  return <canvas ref={canvasRef} />;
}
