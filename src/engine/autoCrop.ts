import { FULL_QUAD, type DocumentQuad } from '../types/ocr';
import { isFullQuad, renderRotatedCanvas, warpPerspectiveCanvas } from './perspectiveCorrection';
import { fitPaperEdges } from './paperEdgeFit';
import { findPaperSides } from './paperSides';
import { trimToPaper } from './paperTrim';
import { cutRegion } from './photoRegion';
import { straightenQuad } from './straightenPage';
import type { PhotoSource } from './canvas';

export interface AutoDetectResult {
  quad: DocumentQuad;
  detected: boolean;
  confidence: number;
}

/** Rough outlines to start from when the network cannot be asked: a page in the middle, large to small */
const CENTRE_GUESSES = [0.04, 0.12, 0.2, 0.28].map((m): DocumentQuad => [
  { x: m, y: m },
  { x: 1 - m, y: m },
  { x: 1 - m, y: 1 - m },
  { x: m, y: 1 - m },
]);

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

/** Searches the photo for the edges of a sheet without the network, and gives null when none is fairly clear */
function searchEdges(photo: HTMLCanvasElement): { quad: DocumentQuad; confidence: number } | null {
  const small = cutRegion(photo, { x0: 0, y0: 0, x1: 1, y1: 1 }, 480);
  const ctx = small.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { data } = ctx.getImageData(0, 0, small.width, small.height);
  const fit = fitPaperEdges(data, small.width, small.height, CENTRE_GUESSES);
  if (!fit || fit.trust < BLIND_TRUST || isFullQuad(fit.quad)) return null;
  return fit.trust < FILLED_TRUST && paperFillsPhoto(photo, fit.quad) ? null : fit;
}

/**
 * Finds the sheet of paper in a photo with a neural network. Every photo of a document gets the best outline there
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

  let found: { quad: DocumentQuad; confidence: number } | null;
  try {
    found = await findPaperSides(photo);
  } catch {
    // Not downloaded yet, or the device cannot run it
    found = searchEdges(photo);
  }
  if (!found) return wholePhoto;
  if (isFullQuad(found.quad)) return { ...wholePhoto, quad: straightenQuad(photo, FULL_QUAD, false) };
  return {
    quad: straightenQuad(photo, trimToPaper(photo, found.quad), true),
    detected: true,
    confidence: Math.round(found.confidence * 100) / 100,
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
