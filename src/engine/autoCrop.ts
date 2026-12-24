import { FULL_QUAD, type DocumentQuad } from '../types/ocr';
import { isFullQuad, renderRotatedCanvas, warpPerspectiveCanvas } from './perspectiveCorrection';
import {
  PRESENT,
  cutRegion,
  locateDocumentNeural,
  prewarmNeuralDocumentDetector,
  regionAround,
} from './neuralDocumentDetector';
import { fitPaperEdges } from './paperEdgeFit';
import { straightenQuad } from './straightenPage';

export { prewarmNeuralDocumentDetector };

export interface AutoDetectResult {
  quad: DocumentQuad;
  detected: boolean;
  confidence: number;
}

/**
 * Finds the sheet of paper in a photo. The neural network says whether there is a document and roughly where,
 * then its outline is fitted to the edges in the photo. When either step is not sure, the whole photo is
 * kept: a wrong crop loses part of the document, a missing crop does not. Either way the page is then levelled
 * by its lines of text, which can put corners outside the photo.
 */
export async function detectDocumentCornersAsync(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
): Promise<AutoDetectResult> {
  const wholePhoto: AutoDetectResult = { quad: FULL_QUAD, detected: false, confidence: 0 };
  const photo = renderRotatedCanvas(img, rotation, 1400);
  if (photo.width < 40 || photo.height < 40) return wholePhoto;

  const guess = await locateDocumentNeural(photo);
  if (!guess) return wholePhoto;

  const levelledPhoto = (): AutoDetectResult =>
    guess.score < PRESENT ? wholePhoto : { ...wholePhoto, quad: straightenQuad(photo, FULL_QUAD, false) };

  // Work on the part around the document, so that a small receipt gets as many pixels as a full page
  const region = regionAround(guess.quads.flat(), 0.35);
  const part = cutRegion(photo, region, 480);
  const ctx = part.getContext('2d', { willReadFrequently: true });
  if (!ctx) return wholePhoto;
  const spanX = region.x1 - region.x0;
  const spanY = region.y1 - region.y0;
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const fit = fitPaperEdges(
    ctx.getImageData(0, 0, part.width, part.height).data,
    part.width,
    part.height,
    guess.quads.map(
      (q) =>
        q.map((p) => ({
          x: clamp01((p.x - region.x0) / spanX),
          y: clamp01((p.y - region.y0) / spanY),
        })) as DocumentQuad,
    ),
  );
  if (!fit) return levelledPhoto();

  const quad = fit.quad.map((p) => ({
    x: region.x0 + p.x * spanX,
    y: region.y0 + p.y * spanY,
  })) as DocumentQuad;
  if (isFullQuad(quad)) return levelledPhoto();
  return { quad: straightenQuad(photo, quad, true), detected: true, confidence: Math.round(fit.confidence * 100) / 100 };
}

/**
 * Crops and straightens the full-resolution photo to the given corners. Without corners the whole photo is
 * returned.
 */
export function autoCropDocumentCanvas(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
  quad: DocumentQuad | null = null,
  maxDimension = 2600,
): { canvas: HTMLCanvasElement } {
  const rotated = renderRotatedCanvas(img, rotation, maxDimension);
  return { canvas: quad && !isFullQuad(quad) ? warpPerspectiveCanvas(rotated, quad) : rotated };
}
