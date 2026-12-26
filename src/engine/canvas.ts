/** A photo as the page has it, or as a background worker does, where images from the page do not exist */
export type PhotoSource = HTMLImageElement | ImageBitmap;

export function photoSize(photo: PhotoSource): { width: number; height: number } {
  return 'naturalWidth' in photo
    ? { width: photo.naturalWidth, height: photo.naturalHeight }
    : { width: photo.width, height: photo.height };
}

/**
 * New canvas that works on the page and in a background worker. In a worker it is an OffscreenCanvas, which is
 * the same as far as size and 2D drawing go. toDataURL and toBlob do not exist there, see canvasToDataUrl.
 */
export function createCanvas(width: number, height: number): HTMLCanvasElement {
  if (typeof document === 'undefined') {
    return new OffscreenCanvas(width, height) as unknown as HTMLCanvasElement;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function canvasToDataUrl(canvas: HTMLCanvasElement, quality: number): Promise<string> {
  if ('toDataURL' in canvas) return canvas.toDataURL('image/jpeg', quality);
  const blob = await (canvas as OffscreenCanvas).convertToBlob({ type: 'image/jpeg', quality });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
