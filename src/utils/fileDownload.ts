declare global {
  interface Window {
    KlikDoAndroid?: {
      saveBase64File: (base64: string, fileName: string, mimeType: string) => void;
    };
  }
}

/**
 * Universal file saver:
 * - Inside KlikDo Android APK: writes directly into Android Downloads/KlikDo via native bridge.
 * - On Web / PWA: triggers standard browser download.
 */
export function saveDownloadedBlob(blob: Blob, filename: string): void {
  if (typeof window !== 'undefined' && window.KlikDoAndroid?.saveBase64File) {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (base64) {
        window.KlikDoAndroid!.saveBase64File(
          base64,
          filename,
          blob.type || 'application/octet-stream',
        );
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
