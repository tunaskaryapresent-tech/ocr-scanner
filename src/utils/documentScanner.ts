import {
  type DocumentQuad,
  type FilterMode,
  type PreprocessOptions,
} from '../types/ocr';
import {
  autoCropDocumentCanvas,
  detectDocumentCornersAsync,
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
): Promise<{ quad: DocumentQuad; detected: boolean; confidence: number }> {
  return detectDocumentCornersAsync(img, rotation);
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
