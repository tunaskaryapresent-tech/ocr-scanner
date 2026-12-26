import {
  type DocumentQuad,
  type FilterMode,
  type PreprocessOptions,
} from '../types/ocr';
import {
  autoCropDocumentCanvas,
  detectDocumentCornersAsync,
  downloadNeuralDocumentDetector,
  prewarmNeuralDocumentDetector,
} from '../engine/autoCrop';
import { renderRotatedCanvas } from '../engine/perspectiveCorrection';
import { applyHandwritingEraserToCanvas } from '../engine/handwritingEraser';
import { estimatePaperSurface } from '../engine/paperSurface';
import { applyScannerFilterToCanvas, bestFilterFor } from '../engine/scannerFilters';
import { downloadTidyModels, isTidied, renderTidyPage } from '../engine/tidyPage';

export { renderRotatedCanvas };

export function prewarmDocumentDetector(): void {
  void prewarmNeuralDocumentDetector();
}

/** Fetches the files auto crop and the cleaning of pages need, without starting them */
export function downloadDocumentDetector(): void {
  downloadNeuralDocumentDetector()
    .then(downloadTidyModels)
    .catch(() => undefined);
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

type PageShape = Pick<PreprocessOptions, 'rotation' | 'quad' | 'mesh' | 'cover' | 'untidied'>;

/** The page cut out of the photo, flattened and cleaned when needed */
function cropPage(img: HTMLImageElement, options: PageShape, maxDimension: number): HTMLCanvasElement {
  if (isTidied(options)) return renderTidyPage(img, options, maxDimension);
  return autoCropDocumentCanvas(img, options.rotation, options.quad, maxDimension).canvas;
}

/**
 * Perspective-warps & rotates a document without applying any filter (used for cached interactive previews).
 */
export function renderWarpedDocumentCanvas(
  img: HTMLImageElement,
  options: PageShape,
  maxDimension = 1080,
): HTMLCanvasElement {
  return cropPage(img, options, maxDimension);
}

/** Below this size text is too small to tell from paper grain, so small pictures are filtered larger first */
const MIN_FILTER_SIZE = 480;

function shrinkCanvas(source: HTMLCanvasElement, maxSize: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSize / Math.max(source.width, source.height));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(source.width * scale));
  out.height = Math.max(1, Math.round(source.height * scale));
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, out.width, out.height);
  return out;
}

/**
 * Full Document Scanner Pipeline (High-Res Perspective Auto-Crop + 6 Modular Scanner Filters).
 */
export function renderDocumentCanvas(
  img: HTMLImageElement,
  options: PreprocessOptions,
  maxDimension = 2400,
): HTMLCanvasElement {
  const filtered = options.filter !== 'none' || (options.eraserMode ?? 'off') !== 'off';
  if (filtered && maxDimension < MIN_FILTER_SIZE) {
    return shrinkCanvas(renderDocumentCanvas(img, options, MIN_FILTER_SIZE), maxDimension);
  }
  const canvas = cropPage(img, options, maxDimension);
  // An uncropped page still carries the rotation used to draw it, which would misplace annotations
  canvas.getContext('2d')?.resetTransform();
  if (options.eraserMode && options.eraserMode !== 'off') {
    applyHandwritingEraserToCanvas(canvas, options.eraserMode);
  }
  return applyScannerFilterToCanvas(canvas, options.filter);
}

/** Picks the filter that suits the cropped page best */
export function chooseBestFilter(
  img: HTMLImageElement,
  options: PageShape,
): FilterMode {
  const page = renderWarpedDocumentCanvas(img, options, MIN_FILTER_SIZE);
  const ctx = page.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 'ai_clean';
  const { data, width, height } = ctx.getImageData(0, 0, page.width, page.height);
  return bestFilterFor(estimatePaperSurface(data, width, height), width, height);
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
 * Draws a small preview of every filter. Each one is reported as soon as it is ready, with a pause in
 * between so that the screen keeps responding on slow phones. Stops once isCancelled returns true.
 */
export async function generateFilterPreviews(
  img: HTMLImageElement,
  options: PreprocessOptions,
  onReady: (mode: FilterMode, dataUrl: string) => void,
  isCancelled: () => boolean,
): Promise<void> {
  const modes: FilterMode[] = ['ai_clean', 'magic', 'color', 'grayscale', 'bw', 'none'];

  // The perspective is corrected once, then every filter works on a copy
  const baseWarped = cropPage(img, options, MIN_FILTER_SIZE);
  const base = baseWarped
    .getContext('2d', { willReadFrequently: true })
    ?.getImageData(0, 0, baseWarped.width, baseWarped.height);
  const surface = base && estimatePaperSurface(base.data, base.width, base.height);

  for (const mode of modes) {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    if (isCancelled()) return;
    try {
      const clone = document.createElement('canvas');
      clone.width = baseWarped.width;
      clone.height = baseWarped.height;
      const cCtx = clone.getContext('2d', { willReadFrequently: true });
      if (!cCtx) continue;
      cCtx.drawImage(baseWarped, 0, 0);
      applyScannerFilterToCanvas(clone, mode, surface);
      onReady(mode, shrinkCanvas(clone, 220).toDataURL('image/jpeg', 0.82));
    } catch {
      // A missing preview does not stop the filter itself from working
    }
  }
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
