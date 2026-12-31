import { A4_WIDTH, CARD_HEIGHT, CARD_WIDTH, cardPosition } from '../engine/idCardSheet';
import { isNotificationsEnabled } from './deviceNotifier';
import { PAPERS, PHOTO_SIZES, type PaperId, type PhotoPictures, type PlacedPhoto } from '../engine/passPhoto';

declare global {
  interface Window {
    KlikDoAndroid?: {
      saveBase64File: (base64: string, fileName: string, mimeType: string) => void;
      saveBase64FileWithNotif?: (
        base64: string,
        fileName: string,
        mimeType: string,
        notifyFile: boolean,
      ) => void;
      showNotification?: (title: string, body: string) => void;
      getDeviceModel?: () => string;
      shareBase64File?: (base64: string, fileName: string, mimeType: string) => void;
      /** Opens WhatsApp or WhatsApp Business. False if neither is installed: the share sheet opens. */
      shareToWhatsApp?: (base64: string, fileName: string, mimeType: string) => boolean;
      printBase64Pdf?: (base64: string, title: string) => void;
      /** Login link the app was started with, returned once */
      consumeAuthCallback?: () => string;
      /** Friend's code copied by the download page, returned once. A 'klikdo-invite' event says it is there. */
      consumeInviteCode?: () => string;
      /** SHA-256 of the Android ID, the same after a new installation. Empty when the phone has none. */
      getDeviceKey?: () => string;
      /** Whether this is the copy from "dual apps" or a second user */
      isClonedApp?: () => boolean;
      /** Replaces the planned notifications. JSON list of { at, title, body }, at in milliseconds. */
      scheduleReminders?: (json: string) => void;
      openExternalUrl?: (url: string) => void;
      /** Answers with a 'klikdo-update' event, only when a newer APK is published */
      checkForUpdate?: () => void;
    };
  }
}

/** Characters such as "/" break saving on Android and get replaced at random by browsers. */
function toSafeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[.\s]+/, '') || 'KlikDo';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Universal file saver:
 * - Inside KlikDo Android APK: writes directly into Android Downloads/KlikDo via native bridge
 *   and posts a clickable notification that directly opens the saved file.
 * - On Web / PWA: triggers standard browser download.
 */
export function saveDownloadedBlob(blob: Blob, rawName: string): void {
  const filename = toSafeFileName(rawName);
  const bridge = typeof window !== 'undefined' ? window.KlikDoAndroid : undefined;
  if (bridge?.saveBase64FileWithNotif || bridge?.saveBase64File) {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (base64) {
        const mime = blob.type || 'application/octet-stream';
        if (bridge.saveBase64FileWithNotif) {
          bridge.saveBase64FileWithNotif(base64, filename, mime, isNotificationsEnabled());
        } else {
          bridge.saveBase64File(base64, filename, mime);
        }
      }
    };
    reader.readAsDataURL(blob);
    return;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Native Mobile/Web Share (sends PDF/JPG directly to WhatsApp, Telegram, Email, Drive).
 * Gracefully falls back to regular file download if the browser doesn't support file sharing.
 */
export async function shareFileBlob(
  blob: Blob,
  rawName: string,
  title = 'Dokumen KlikDo',
  message = `${title} — dipindai dengan KlikDo`,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const filename = toSafeFileName(rawName);
  // Android WebView has no Web Share, so the APK opens the system share sheet itself
  const bridge = window.KlikDoAndroid;
  if (bridge?.shareBase64File) {
    bridge.shareBase64File(await blobToBase64(blob), filename, blob.type || 'application/pdf');
    return 'shared';
  }
  try {
    const file = new File([blob], filename, { type: blob.type || 'application/pdf' });
    const nav = navigator as Navigator & {
      canShare?: (data: { files?: File[] }) => boolean;
    };
    if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
      await nav.share({
        title,
        text: message,
        files: [file],
      });
      return 'shared';
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    // Fall through to standard download on unsupported environments
  }

  saveDownloadedBlob(blob, filename);
  return 'downloaded';
}

/**
 * Sends a file to WhatsApp with as few steps as the device allows.
 * - APK: opens WhatsApp on its chat list, with the file attached.
 * - Phone browser: opens the share sheet. A website cannot choose the app itself.
 * - Computer: downloads the file, because WhatsApp Web takes files only from the user.
 */
export async function sendFileToWhatsApp(
  blob: Blob,
  rawName: string,
): Promise<'sent' | 'no-whatsapp' | 'downloaded' | 'cancelled' | 'tap-again'> {
  const filename = toSafeFileName(rawName);
  const type = blob.type || 'application/pdf';
  const bridge = window.KlikDoAndroid;
  if (bridge?.shareToWhatsApp) {
    return bridge.shareToWhatsApp(await blobToBase64(blob), filename, type) ? 'sent' : 'no-whatsapp';
  }
  if (bridge?.shareBase64File) {
    bridge.shareBase64File(await blobToBase64(blob), filename, type);
    return 'sent';
  }

  // Only the file: with a text next to it, some phones send the text and drop the file
  const data: ShareData = { files: [new File([blob], filename, { type })] };
  const isPhone = window.matchMedia('(pointer: coarse)').matches;
  if (isPhone && navigator.canShare?.(data)) {
    try {
      await navigator.share(data);
      return 'sent';
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'AbortError') return 'cancelled';
      // Making a long PDF outlasts the tap that browsers ask for before they open the share sheet
      if (name === 'NotAllowedError' && !navigator.userActivation?.isActive) return 'tap-again';
    }
  }

  saveDownloadedBlob(blob, filename);
  return 'downloaded';
}

/** Prints through Android itself: window.print() does nothing inside the APK. False on the web. */
export async function printPdfInApp(blob: Blob, title: string): Promise<boolean> {
  const bridge = window.KlikDoAndroid;
  if (!bridge?.printBase64Pdf) return false;
  bridge.printBase64Pdf(await blobToBase64(blob), title);
  return true;
}

/**
 * Opens the native Print dialog (HP Wi-Fi/Bluetooth printer or Save as PDF) cleanly via a hidden iframe.
 */
export function printImageDataUrls(dataUrls: string[], title = 'Dokumen KlikDo'): void {
  if (dataUrls.length === 0) return;
  printHtml(
    title,
    `@page { margin: 8mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #fff; }
    .p { page-break-after: always; display: flex; align-items: center; justify-content: center; width: 100%; height: 100vh; }
    .p:last-child { page-break-after: auto; }
    img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }`,
    dataUrls.map((url) => `<div class="p"><img src="${url}" /></div>`).join(''),
  );
}

/** Prints cards on one A4 page. Sizes are in millimetres, so that they come out at their real size. */
export function printCardSheet(cards: string[], title: string): void {
  const images = cards.map((url, index) => {
    const { left, top } = cardPosition(index);
    return `<img src="${url}" style="left:${left}mm;top:${top}mm" />`;
  });
  printHtml(
    title,
    `@page { size: A4 portrait; margin: 0; }
    * { margin: 0; padding: 0; }
    body { background: #fff; position: relative; width: ${A4_WIDTH}mm; }
    img { position: absolute; width: ${CARD_WIDTH}mm; height: ${CARD_HEIGHT}mm; }`,
    images.join(''),
  );
}

/** Prints ID photos on one page at their real size, each with a thin line to cut along. */
export function printPhotoSheet(
  pictures: PhotoPictures,
  placed: PlacedPhoto[],
  paper: PaperId,
  title: string,
): void {
  const { width, height } = PAPERS[paper];
  printHtml(
    title,
    `@page { size: ${width}mm ${height}mm; margin: 0; }
    * { margin: 0; padding: 0; }
    body { background: #fff; position: relative; width: ${width}mm; }
    img { position: absolute; outline: 0.1mm solid #b3b3b3; }`,
    placed
      .map(({ size, left, top }) => {
        const photo = PHOTO_SIZES[size];
        return `<img src="${pictures[size]}" style="left:${left}mm;top:${top}mm;width:${photo.width}mm;height:${photo.height}mm" />`;
      })
      .join(''),
  );
}

function printHtml(title: string, css: string, body: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }

  const safeTitle = title.replace(/</g, '&lt;').replace(/>/g, '&gt;');

  doc.open();
  doc.write(
    `<!doctype html><html><head><title>${safeTitle}</title><style>${css}</style></head><body>${body}</body></html>`,
  );
  doc.close();

  const remove = () => iframe.remove();
  // Phones return from print() at once, so the pages must stay until printing has ended
  iframe.contentWindow?.addEventListener('afterprint', () => window.setTimeout(remove, 1000));
  window.setTimeout(remove, 10 * 60_000);

  // Printing before every page is decoded gives blank sheets
  void Promise.all([...doc.images].map((img) => img.decode().catch(() => undefined))).then(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  });
}
