import { FULL_QUAD, type DocumentQuad } from '../types/ocr';
import { isFullQuad, renderRotatedCanvas, warpPerspectiveCanvas } from './perspectiveCorrection';
import {
  PRESENT,
  type NeuralGuess,
  cutRegion,
  downloadNeuralDocumentDetector,
  locateDocumentNeural,
  prewarmNeuralDocumentDetector,
  regionAround,
} from './neuralDocumentDetector';
import { fitPaperEdges } from './paperEdgeFit';
import { trimToPaper } from './paperTrim';
import { straightenQuad } from './straightenPage';
import type { PhotoSource } from './canvas';

export { downloadNeuralDocumentDetector, prewarmNeuralDocumentDetector };

export interface AutoDetectResult {
  quad: DocumentQuad;
  detected: boolean;
  confidence: number;
}

/** Rough outlines to start from when the network cannot be asked: a page in the middle, large to small */
const CENTRE_GUESS: NeuralGuess = {
  score: 0,
  quads: [0.04, 0.12, 0.2, 0.28].map((m) => [
    { x: m, y: m },
    { x: 1 - m, y: m },
    { x: 1 - m, y: 1 - m },
    { x: m, y: 1 - m },
  ]),
};

/** Without the network nothing says that there is a document at all, so its outline has to be fairly clear */
const BLIND_TRUST = -1;

/** Outlines with less trust than this are dropped when the paper seems to fill the photo */
const FILLED_TRUST = 0.7;

/**
 * True when the paper runs to all four borders of the photo, as in a scan or a close-up. There is no paper edge
 * to crop to then, and lines printed on the page would be taken for one.
 */
function paperFillsPhoto(photo: HTMLCanvasElement, quad: DocumentQuad): boolean {
  const small = cutRegion(photo, { x0: 0, y0: 0, x1: 1, y1: 1 }, 240);
  const { width: w, height: h } = small;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  const { data } = ctx.getImageData(0, 0, w, h);
  const colour = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    return [luma, 0.713 * (data[i] - luma), 0.564 * (data[i + 2] - luma)];
  };
  const isInside = (x: number, y: number) =>
    quad.every((a, i) => {
      const b = quad[(i + 1) % 4];
      return (b.x - a.x) * (y / h - a.y) - (b.y - a.y) * (x / w - a.x) >= 0;
    });

  // The colour of the paper: the lighter part of what is inside the outline
  const inside: number[][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) if (isInside(x, y)) inside.push(colour(x, y));
  }
  if (inside.length < 20) return true;
  inside.sort((a, b) => a[0] - b[0]);
  const light = inside.slice(Math.floor(inside.length * 0.7));
  const paper = [0, 1, 2].map((c) => light.map((p) => p[c]).sort((a, b) => a - b)[light.length >> 1]);

  const paperShare = (points: [number, number][]) =>
    points.filter(([x, y]) => {
      const p = colour(x, y);
      return (
        Math.abs(p[0] - paper[0]) + 1.5 * Math.abs(p[1] - paper[1]) + 1.5 * Math.abs(p[2] - paper[2]) < 30
      );
    }).length / points.length;
  const depth = [1, 2, 3];
  const row = (at: (d: number) => number) =>
    depth.flatMap((d) => Array.from({ length: w }, (_, x): [number, number] => [x, at(d)]));
  const column = (at: (d: number) => number) =>
    depth.flatMap((d) => Array.from({ length: h }, (_, y): [number, number] => [at(d), y]));
  return [row((d) => d), row((d) => h - 1 - d), column((d) => d), column((d) => w - 1 - d)].every(
    (border) => paperShare(border) > 0.09,
  );
}

/**
 * Finds the sheet of paper in a photo. The neural network says whether there is a document and roughly where,
 * then its outline is fitted to the edges in the photo. Every photo of a document gets the best outline there
 * is, also when that one is not certain; the user can still move the corners. The whole photo is kept when
 * there is no document in it, or when the page fills it. The page is then levelled by its lines of text, which
 * can put corners outside the photo.
 */
export async function detectDocumentCornersAsync(
  img: PhotoSource,
  rotation: 0 | 90 | 180 | 270 = 0,
): Promise<AutoDetectResult> {
  const wholePhoto: AutoDetectResult = { quad: FULL_QUAD, detected: false, confidence: 0 };
  const photo = renderRotatedCanvas(img, rotation, 1400);
  if (photo.width < 40 || photo.height < 40) return wholePhoto;

  const answer = await locateDocumentNeural(photo);
  if (!answer) return wholePhoto;
  const isBlind = answer === 'unavailable';
  const guess = isBlind ? CENTRE_GUESS : answer;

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

  const trust = fit?.trust ?? -Infinity;
  const quad = (fit?.quad.map((p) => ({ x: region.x0 + p.x * spanX, y: region.y0 + p.y * spanY })) ??
    guess.quads[guess.quads.length - 1]) as DocumentQuad;
  if (isBlind && trust < BLIND_TRUST) return wholePhoto;
  if (isFullQuad(quad) || (trust < FILLED_TRUST && paperFillsPhoto(photo, quad))) {
    if (guess.score < PRESENT) return wholePhoto;
    return { ...wholePhoto, quad: straightenQuad(photo, FULL_QUAD, false) };
  }
  return {
    quad: straightenQuad(photo, trimToPaper(photo, quad), true),
    detected: true,
    confidence: Math.round((fit?.confidence ?? 0) * 100) / 100,
  };
}

/**
 * Crops and straightens the full-resolution photo to the given corners. Without corners the whole photo is
 * returned.
 */
export function autoCropDocumentCanvas(
  img: PhotoSource,
  rotation: 0 | 90 | 180 | 270 = 0,
  quad: DocumentQuad | null = null,
  maxDimension = 2600,
): { canvas: HTMLCanvasElement } {
  const rotated = renderRotatedCanvas(img, rotation, maxDimension);
  return { canvas: quad && !isFullQuad(quad) ? warpPerspectiveCanvas(rotated, quad) : rotated };
}
