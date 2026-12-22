import { isNotificationsEnabled } from './deviceNotifier';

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
      scanDocument?: () => void;
      scanDocumentWithLimit?: (pageLimit: number) => void;
      getDeviceModel?: () => string;
    };
  }
}

/**
 * Universal file saver:
 * - Inside KlikDo Android APK: writes directly into Android Downloads/KlikDo via native bridge
 *   and posts a clickable notification that directly opens the saved file.
 * - On Web / PWA: triggers standard browser download.
 */
export function saveDownloadedBlob(blob: Blob, filename: string): void {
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
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Native Mobile/Web Share (sends PDF/JPG directly to WhatsApp, Telegram, Email, Drive).
 * Gracefully falls back to regular file download if the browser doesn't support file sharing.
 */
export async function shareFileBlob(
  blob: Blob,
  filename: string,
  title = 'Dokumen KlikDo',
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  try {
    const file = new File([blob], filename, { type: blob.type || 'application/pdf' });
    const nav = navigator as Navigator & {
      canShare?: (data: { files?: File[] }) => boolean;
    };
    if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
      await nav.share({
        title,
        text: `${title} — dipindai dengan KlikDo`,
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
 * Opens the native Print dialog (HP Wi-Fi/Bluetooth printer or Save as PDF) cleanly via a hidden iframe.
 */
export function printImageDataUrls(dataUrls: string[], title = 'Dokumen KlikDo'): void {
  if (dataUrls.length === 0) return;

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
  const pagesHtml = dataUrls
    .map(
      (url) =>
        `<div class="p"><img src="${url}" /></div>`,
    )
    .join('');

  doc.open();
  doc.write(`<!doctype html><html><head><title>${safeTitle}</title><style>
    @page { margin: 8mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #fff; }
    .p { page-break-after: always; display: flex; align-items: center; justify-content: center; width: 100%; height: 100vh; }
    .p:last-child { page-break-after: auto; }
    img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
  </style></head><body>${pagesHtml}</body></html>`);
  doc.close();

  const trigger = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 2000);
    }
  };

  window.setTimeout(trigger, 350);
}
