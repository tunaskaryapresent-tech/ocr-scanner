import {
  FULL_QUAD,
  type DocumentQuad,
  type FilterMode,
  type PreprocessOptions,
} from '../types/ocr';
import {
  autoCropDocumentCanvas,
  detectDocumentCorners,
  detectDocumentCornersAsync,
  detectDocumentCornersFromRgba,
  prewarmNeuralDocumentDetector,
} from '../engine/autoCrop';
import { renderRotatedCanvas } from '../engine/perspectiveCorrection';
import { applyHandwritingEraserToCanvas } from '../engine/handwritingEraser';
import { applyScannerFilterToCanvas } from '../engine/scannerFilters';

export { renderRotatedCanvas };

export function prewarmDocumentDetector(): void {
  void prewarmNeuralDocumentDetector();
}

export async function detectDocumentQuadAsync(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
): Promise<{ quad: DocumentQuad; detected: boolean; confidence: number; method: string }> {
  const res = await detectDocumentCornersAsync(img, rotation);
  return {
    quad: res.quad,
    detected: res.detected,
    confidence: res.confidence,
    method: res.method,
  };
}

export function loadImageFromSource(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar. Pastikan format file valid.'));
    img.src = src;
  });
}

export function detectDocumentQuad(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
): { quad: DocumentQuad; detected: boolean } {
  const res = detectDocumentCorners(img, rotation);
  return { quad: res.quad, detected: res.detected };
}

export function detectDocumentQuadFromVideo(
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement,
): { quad: DocumentQuad; detected: boolean } {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return { quad: FULL_QUAD, detected: false };

  const scale = Math.min(1, 240 / Math.max(vw, vh));
  const w = Math.max(40, Math.round(vw * scale));
  const h = Math.max(40, Math.round(vh * scale));
  scratchCanvas.width = w;
  scratchCanvas.height = h;
  const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { quad: FULL_QUAD, detected: false };

  ctx.drawImage(video, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const res = detectDocumentCornersFromRgba(rgba, w, h);
  return { quad: res.quad, detected: res.detected };
}

/**
 * Perspective-warps & rotates a document without applying any filter (used for cached interactive previews).
 */
export function renderWarpedDocumentCanvas(
  img: HTMLImageElement,
  options: Pick<PreprocessOptions, 'rotation' | 'quad'>,
  maxDimension = 1080,
): HTMLCanvasElement {
  const { canvas } = autoCropDocumentCanvas(img, options.rotation, options.quad, maxDimension);
  return canvas;
}

/**
 * Full Document Scanner Pipeline (High-Res Perspective Auto-Crop + 6 Modular Scanner Filters).
 */
export function renderDocumentCanvas(
  img: HTMLImageElement,
  options: PreprocessOptions,
  maxDimension = 2400,
): HTMLCanvasElement {
  const { canvas } = autoCropDocumentCanvas(img, options.rotation, options.quad, maxDimension);
  // An uncropped page still carries the rotation used to draw it, which would misplace annotations
  canvas.getContext('2d')?.resetTransform();
  if (options.eraserMode && options.eraserMode !== 'off') {
    applyHandwritingEraserToCanvas(canvas, options.eraserMode);
  }
  return applyScannerFilterToCanvas(canvas, options.filter);
}

export function createThumbnailDataUrl(sourceCanvas: HTMLCanvasElement, maxSize = 140): string {
  const scale = Math.min(1, maxSize / Math.max(sourceCanvas.width, sourceCanvas.height));
  const w = Math.max(1, Math.round(sourceCanvas.width * scale));
  const h = Math.max(1, Math.round(sourceCanvas.height * scale));
  const thumb = document.createElement('canvas');
  thumb.width = w;
  thumb.height = h;
  const ctx = thumb.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  return thumb.toDataURL('image/jpeg', 0.78);
}

/**
 * Generates real miniature preview thumbnails for all 6 professional scanner filters.
 */
export function generateFilterPreviews(
  img: HTMLImageElement,
  options: PreprocessOptions,
): Record<FilterMode, string> {
  const modes: FilterMode[] = ['ai_clean', 'magic', 'color', 'grayscale', 'bw', 'none'];
  const result = {} as Record<FilterMode, string>;

  // Warp perspective ONCE at 140px and clone for each filter (ultra-fast on mobile Android!)
  const { canvas: baseWarped } = autoCropDocumentCanvas(img, options.rotation, options.quad, 140);

  for (const mode of modes) {
    try {
      const clone = document.createElement('canvas');
      clone.width = baseWarped.width;
      clone.height = baseWarped.height;
      const cCtx = clone.getContext('2d', { willReadFrequently: true });
      if (!cCtx) {
        result[mode] = '';
        continue;
      }
      cCtx.drawImage(baseWarped, 0, 0);
      applyScannerFilterToCanvas(clone, mode);
      result[mode] = clone.toDataURL('image/jpeg', 0.8);
    } catch {
      result[mode] = '';
    }
  }
  return result;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Transparent PNG/WebP areas would turn black in JPG and PDF files, so they get a white background. */
export async function flattenTransparentImage(file: File): Promise<Blob> {
  if (!/^image\/(png|webp|gif|avif)$/.test(file.type)) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImageFromSource(url);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const flat = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return flat ?? file;
  } finally {
    URL.revokeObjectURL(url);
  }
}
