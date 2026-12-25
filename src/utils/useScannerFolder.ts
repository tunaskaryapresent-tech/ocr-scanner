import { useCallback, useEffect, useRef, useState } from 'react';
import { pdfToPageImages } from './pdfTools';
import { fileFromBase64, isWindowsApp, onWindowsMessage, sendToWindows } from './windowsApp';

interface ScannerFolderOptions {
  /** The folder stays set after Pro ends, but new files are no longer taken in */
  isPro: boolean;
  /** True while opening a new document would interrupt the user */
  isBusy: boolean;
  onOpen: (files: File[], addToOpenDocument: boolean) => void;
  onNotify: (message: string) => void;
}

/**
 * Takes in the files a scanner saves to the watched folder (KlikDo for Windows). They open by
 * themselves on the home screen; during other work they wait until the user asks for them.
 */
export function useScannerFolder({ isPro, isBusy, onOpen, onNotify }: ScannerFolderOptions) {
  const [waiting, setWaiting] = useState<File[]>([]);
  const latest = useRef({ isPro, isBusy, onOpen, onNotify });
  latest.current = { isPro, isBusy, onOpen, onNotify };

  useEffect(() => {
    if (!isWindowsApp()) return;
    let arriving: File[] = [];
    // One batch after another, so that a long PDF does not mix with the next scan
    let queue = Promise.resolve();

    const takeIn = async (files: File[]) => {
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
        if (!latest.current.isPro) {
          latest.current.onNotify('Folder Otomatis perlu KlikDo Pro. File tetap aman di folder scanner.');
          return;
        }
        latest.current.onNotify('Hasil scan baru masuk dari folder scanner');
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
