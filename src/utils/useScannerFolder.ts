import { useCallback, useEffect, useRef, useState } from 'react';
import { pdfToPageImages } from './pdfTools';
import { registerThisComputer } from './windowsDevices';
import { fileFromBase64, isWindowsApp, onWindowsMessage, sendToWindows } from './windowsApp';

interface ScannerFolderOptions {
  /** The folder stays set after the plan ends, but new files are no longer taken in */
  canScan: boolean;
  /** True while opening a new document would interrupt the user */
  isBusy: boolean;
  onOpen: (files: File[], addToOpenDocument: boolean) => void;
  onNotify: (message: string) => void;
}

const NEEDS_PLAN = 'Folder Otomatis perlu paket Pro Windows. File tetap aman di folder scanner.';

/**
 * Takes in the files a scanner saves to the watched folder (KlikDo for Windows). They open by
 * themselves on the home screen; during other work they wait until the user asks for them.
 */
export function useScannerFolder({ canScan, isBusy, onOpen, onNotify }: ScannerFolderOptions) {
  const [waiting, setWaiting] = useState<File[]>([]);
  const latest = useRef({ canScan, isBusy, onOpen, onNotify });
  latest.current = { canScan, isBusy, onOpen, onNotify };

  useEffect(() => {
    if (!isWindowsApp()) return;
    let arriving: File[] = [];
    // One batch after another, so that a long PDF does not mix with the next scan
    let queue = Promise.resolve();

    const takeIn = async (files: File[]) => {
      try {
        const answer = await registerThisComputer();
        if (answer.result !== 'ok') {
          latest.current.onNotify(
            answer.result === 'full'
              ? 'Paket ini sudah dipakai di 2 komputer. Buka Scan dari Mesin untuk menggantinya.'
              : NEEDS_PLAN,
          );
          return;
        }
      } catch (err) {
        latest.current.onNotify(err instanceof Error ? err.message : 'Komputer ini belum bisa diperiksa.');
        return;
      }
      latest.current.onNotify('Hasil scan baru masuk dari folder scanner');
      const pages: File[] = [];
      for (const file of files) {
        if (file.type !== 'application/pdf') {
          pages.push(file);
          continue;
        }
        try {
          pages.push(...(await pdfToPageImages(file)));
        } catch (err) {
          console.error('[klikdo-folder] PDF failed:', err);
          latest.current.onNotify(`Gagal membuka ${file.name}.`);
        }
      }
      if (pages.length === 0) return;
      if (latest.current.isBusy) setWaiting((prev) => [...prev, ...pages]);
      else latest.current.onOpen(pages, false);
    };

    const stop = onWindowsMessage((message) => {
      if (message.type === 'auth') {
        window.dispatchEvent(new CustomEvent('klikdo-auth-callback', { detail: message.url }));
      } else if (message.type === 'folderFile') {
        arriving.push(fileFromBase64(message.data, message.name, message.mime));
        if (!message.isLast) return;
        const files = arriving;
        arriving = [];
        if (!latest.current.canScan) {
          latest.current.onNotify(NEEDS_PLAN);
          return;
        }
        queue = queue.then(() => takeIn(files));
      }
    });
    // From here on the app may send what it has kept for this page
    sendToWindows({ type: 'ready' });
    return stop;
  }, []);

  const openWaiting = useCallback(
    (addToOpenDocument: boolean) => {
      latest.current.onOpen(waiting, addToOpenDocument);
      setWaiting([]);
    },
    [waiting],
  );
  const dismissWaiting = useCallback(() => setWaiting([]), []);

  return { waitingCount: waiting.length, openWaiting, dismissWaiting };
}
