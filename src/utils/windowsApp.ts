/**
 * Connection to KlikDo for Windows (folder `windows/`), a small app that shows this site and
 * adds what a browser cannot do: scanners, a watched folder, and login through the normal browser.
 */

export type PaperSourceChoice = 'auto' | 'flatbed' | 'feeder' | 'duplex';
export type ScanColor = 'color' | 'gray' | 'bw';
export type ScanPaper = 'a4' | 'f4' | 'a5' | 'a3' | 'letter' | 'legal';

export interface MachineScanSettings {
  scannerId: string;
  source: PaperSourceChoice;
  color: ScanColor;
  paper: ScanPaper;
  dpi: number;
  /** Shows the window of the scanner's own driver, for machines that need it */
  useDriverWindow: boolean;
}

export interface MachineScanner {
  id: string;
  name: string;
}

/** An installed program that scans by itself, such as ScanSnap Home */
export interface ScannerApp {
  id: string;
  name: string;
}

/** A connected scanner that Windows has no driver for */
export interface MissingDriver {
  /** USB vendor and product, such as 04B8:0142 */
  id: string;
  name: string;
  /** "available" and "notFound" say whether Windows Update has the driver */
  state:
    | 'searching'
    | 'available'
    | 'notFound'
    | 'installing'
    | 'downloading'
    | 'makerInstaller'
    | 'failed'
    | 'restart';
  /** Of the download from the maker */
  percent: number;
}

type ToWindows =
  | { type: 'ready' | 'findScanners' | 'cancelScan' }
  /** Older versions of the app do not answer these */
  | { type: 'findScannerApps' }
  | { type: 'openScannerApp'; id: string }
  | { type: 'installDriver'; id: string }
  /** Only for servers that the app knows, see windows/KlikDo/MakerDriver.cs */
  | { type: 'installMakerDriver'; id: string; url: string }
  | { type: 'chooseFolder' | 'useScanSnapFolder' | 'stopFolder' }
  | { type: 'openUrl'; url: string }
  | ({ type: 'scan' } & MachineScanSettings);

export type FromWindows =
  | { type: 'auth'; url: string }
  | { type: 'scanners'; scanners: MachineScanner[]; done: boolean }
  | { type: 'missingDrivers'; drivers: MissingDriver[] }
  | { type: 'scannerApps'; apps: ScannerApp[] }
  | { type: 'scanPage'; number: number; data: string }
  | { type: 'scanDone'; pages: number; error: string | null }
  | { type: 'folder'; path: string | null; scanSnapPath: string | null }
  | { type: 'folderError'; message: string }
  | { type: 'folderFile'; name: string; mime: string; data: string; isLast: boolean };

interface WebViewBridge {
  postMessage: (message: unknown) => void;
  addEventListener: (type: 'message', listener: (e: MessageEvent<FromWindows>) => void) => void;
  removeEventListener: (type: 'message', listener: (e: MessageEvent<FromWindows>) => void) => void;
}

export const WINDOWS_APP_URL =
  'https://github.com/tunaskaryapresent-tech/ocr-scanner/releases/download/latest-windows/KlikDo-Setup.exe';

function getBridge(): WebViewBridge | undefined {
  if (typeof window === 'undefined' || !navigator.userAgent.includes('KlikDoWindows/')) return undefined;
  return (window as unknown as { chrome?: { webview?: WebViewBridge } }).chrome?.webview;
}

export function isWindowsApp(): boolean {
  return getBridge() !== undefined;
}

export function sendToWindows(message: ToWindows): void {
  getBridge()?.postMessage(message);
}

export function onWindowsMessage(listener: (message: FromWindows) => void): () => void {
  const bridge = getBridge();
  if (!bridge) return () => undefined;
  const handle = (e: MessageEvent<FromWindows>) => listener(e.data);
  bridge.addEventListener('message', handle);
  return () => bridge.removeEventListener('message', handle);
}

export function fileFromBase64(data: string, name: string, type: string): File {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name, { type });
}
