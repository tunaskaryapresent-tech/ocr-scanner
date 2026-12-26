import type { FilterMode, PreprocessOptions } from '../types/ocr';
import { autoCropDocumentCanvas } from './autoCrop';
import { eraseBrushStroke } from './brushEraser';
import { createCanvas, type PhotoSource } from './canvas';
import { applyHandwritingEraserToCanvas } from './handwritingEraser';
import type { HandwritingMap } from './handwritingMap';
import { estimatePaperSurface } from './paperSurface';
import { applyScannerFilterToCanvas, bestFilterFor } from './scannerFilters';
import { isTidied, renderTidyPage } from './tidyPage';

export type PageShape = Pick<PreprocessOptions, 'rotation' | 'quad' | 'mesh' | 'cover' | 'untidied'>;

/** Where the handwriting is; null while the search for it failed, so that the simpler eraser is used */
export interface FoundHandwriting {
  map: HandwritingMap | null;
}

/** Below this size text is too small to tell from paper grain, so small pictures are filtered larger first */
export const MIN_FILTER_SIZE = 480;
/** Thin strokes need more detail than that to be erased cleanly */
const MIN_ERASER_SIZE = 1000;

/** The page cut out of the photo, flattened and cleaned when needed */
export function cropPage(photo: PhotoSource, options: PageShape, maxDimension: number): HTMLCanvasElement {
  if (isTidied(options)) return renderTidyPage(photo, options, maxDimension);
  return autoCropDocumentCanvas(photo, options.rotation, options.quad, maxDimension).canvas;
}

export function shrinkCanvas(source: HTMLCanvasElement, maxSize: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSize / Math.max(source.width, source.height));
  const out = createCanvas(
    Math.max(1, Math.round(source.width * scale)),
    Math.max(1, Math.round(source.height * scale)),
  );
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, out.width, out.height);
  return out;
}

/**
 * Draws the finished page: cropped, without the handwriting that was found and what was brushed away, and
 * filtered. Without `handwriting` the page is drawn as if its eraser were off.
 * @param crop draws the cropped page; the canvas it returns is drawn on
 */
export function renderPage(
  photo: PhotoSource,
  options: PreprocessOptions,
  maxDimension: number,
  handwriting: FoundHandwriting | null,
  crop = cropPage,
): HTMLCanvasElement {
  const minSize = handwriting ? MIN_ERASER_SIZE : options.filter !== 'none' ? MIN_FILTER_SIZE : 0;
  if (maxDimension < minSize) {
    return shrinkCanvas(renderPage(photo, options, minSize, handwriting, crop), maxDimension);
  }
  const canvas = crop(photo, options, maxDimension);
  // An uncropped page still carries the rotation used to draw it, which would misplace annotations
  canvas.getContext('2d')?.resetTransform();
  if (handwriting) applyHandwritingEraserToCanvas(canvas, options.eraserMode ?? 'off', handwriting.map);
  for (const stroke of options.brush ?? []) eraseBrushStroke(canvas, stroke);
  return applyScannerFilterToCanvas(canvas, options.filter);
}

/** Picks the filter that suits the cropped page best */
export function chooseBestFilter(photo: PhotoSource, options: PageShape): FilterMode {
  const page = cropPage(photo, options, MIN_FILTER_SIZE);
  const ctx = page.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 'ai_clean';
  const { data, width, height } = ctx.getImageData(0, 0, page.width, page.height);
  return bestFilterFor(estimatePaperSurface(data, width, height), width, height);
}
