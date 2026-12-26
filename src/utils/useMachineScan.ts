import { useEffect, useRef, useState } from 'react';
import {
  fileFromBase64,
  onWindowsMessage,
  sendToWindows,
  type MachineScanner,
  type MachineScanSettings,
  type MissingDriver,
} from './windowsApp';
import { registerThisComputer, releaseComputer, type WindowsDevice } from './windowsDevices';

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

export interface ScannerFolder {
  /** The watched folder, or null while it is off */
  path: string | null;
  scanSnapPath: string | null;
}

interface MachineScanOptions {
  /** Title of the open document, if new pages can be added to it */
  openDocTitle: string | null;
  addByDefault?: boolean;
  onScanned: (files: File[], addToOpenDocument: boolean) => void;
  onNotify: (msg: string) => void;
}

/** Finds the scanners of this computer and scans with them (KlikDo for Windows) */
export function useMachineScan({
  openDocTitle,
  addByDefault = false,
  onScanned,
  onNotify,
}: MachineScanOptions) {
  const [settings, setSettings] = useState<MachineScanSettings>(loadSettings);
  const [scanners, setScanners] = useState<MachineScanner[]>([]);
  const [missingDrivers, setMissingDrivers] = useState<MissingDriver[]>([]);
  const [isSearching, setIsSearching] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  /** Pages of the running scan */
  const [pages, setPages] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  /** Set when the account's places are taken by these other computers */
  const [otherComputers, setOtherComputers] = useState<WindowsDevice[] | null>(null);
  const [addToOpen, setAddToOpen] = useState(addByDefault);
  const [folder, setFolder] = useState<ScannerFolder>({ path: null, scanSnapPath: null });
  const pagesRef = useRef<File[]>([]);

  const finishRef = useRef<(message: string | null) => void>(() => undefined);
  finishRef.current = (message) => {
    const files = pagesRef.current;
    pagesRef.current = [];
    setPages([]);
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
        case 'missingDrivers':
          setMissingDrivers(message.drivers);
          break;
        case 'scanPage':
          pagesRef.current = [
            ...pagesRef.current,
            fileFromBase64(message.data, `Scan_${message.number}.jpg`, 'image/jpeg'),
          ];
          setPages(pagesRef.current);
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
    setPages([]);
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

  const stop = () => {
    setIsStopping(true);
    sendToWindows({ type: 'cancelScan' });
  };

  return {
    settings,
    change,
    scanners,
    missingDrivers,
    chosen,
    isSearching,
    search,
    isScanning,
    isStopping,
    isChecking,
    pages,
    start,
    stop,
    error,
    otherComputers,
    replaceComputer,
    addToOpen,
    setAddToOpen,
    folder,
  };
}
