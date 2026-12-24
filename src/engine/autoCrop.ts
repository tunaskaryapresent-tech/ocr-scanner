import { FULL_QUAD, type DocumentQuad } from '../types/ocr';
import {
  buildAdaptivePaperMask,
  buildColorSurfaceMask,
  buildInteriorMaskFromEdges,
  detectCannyEdges,
  extractCandidateRegions,
} from './documentDetection';
import {
  findBestDocumentCorners,
  type ScoredCornerCandidate,
} from './documentCornerDetection';
import {
  isFullQuad,
  renderRotatedCanvas,
  warpPerspectiveCanvas,
} from './perspectiveCorrection';
import {
  detectDocumentCornersNeural,
  prewarmNeuralDocumentDetector,
} from './neuralDocumentDetector';

export { prewarmNeuralDocumentDetector };

export interface AutoDetectResult {
  quad: DocumentQuad;
  detected: boolean;
  confidence: number;
  method: 'neural' | 'neural-shadow' | 'wasm-canny' | 'canny' | 'color' | 'adaptive' | 'none';
}

/**
 * Multi-Hypothesis Automatic Document Detector on raw RGBA pixels:
 * Combines 3 independent computer-vision hypotheses (Canny Hysteresis Edges,
 * 4-Side Perceptual Color ΔE, and Integral-Image Adaptive Thresholding),
 * evaluates Douglas-Peucker + Line-Intersection corners, and selects the strongest true document!
 */
export function detectDocumentCornersFromRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): AutoDetectResult {
  if (w < 40 || h < 40) {
    return { quad: FULL_QUAD, detected: false, confidence: 0, method: 'none' };
  }

  // Compute standard Canny edges first
  const cannyStd = detectCannyEdges(rgba, w, h, 'standard');

  const candidates: { res: ScoredCornerCandidate; method: 'canny' | 'color' | 'adaptive' }[] = [];

  // Hypothesis 1: 4-Side Perceptual Color Surface ΔE (great for colored cards, wood/dark desks)
  const colorMask = buildColorSurfaceMask(rgba, w, h);
  const colorRegions = extractCandidateRegions(colorMask, w, h);
  const colorCand = findBestDocumentCorners(
    colorRegions,
    cannyStd.gradientMag,
    cannyStd.maxGrad,
    w,
    h,
  );
  if (colorCand) {
    candidates.push({ res: colorCand, method: 'color' });
  }

  // Hypothesis 2A: Standard Canny Hysteresis Edge Closure + Flood-Fill
  const stdInterior = buildInteriorMaskFromEdges(cannyStd.edges, w, h);
  const stdRegions = extractCandidateRegions(stdInterior, w, h);
  const stdCand = findBestDocumentCorners(
    stdRegions,
    cannyStd.gradientMag,
    cannyStd.maxGrad,
    w,
    h,
  );
  if (stdCand) {
    candidates.push({ res: stdCand, method: 'canny' });
  }

  // Fast-path early exit when Hypothesis 1 or 2A already found a high-confidence rectangle
  const bestFastConfidence = candidates.reduce((best, c) => {
    const conf = Math.min(1, Math.max(0.1, c.res.rectangularity * 0.55 + c.res.edgeSupport * 0.45));
    return Math.max(best, conf);
  }, 0);

  if (bestFastConfidence < 0.78) {
    // Hypothesis 2B: Sensitive Canny for low-contrast white-on-white documents
    const cannySens = detectCannyEdges(rgba, w, h, 'sensitive');
    const sensInterior = buildInteriorMaskFromEdges(cannySens.edges, w, h);
    const sensRegions = extractCandidateRegions(sensInterior, w, h);
    const sensCand = findBestDocumentCorners(
      sensRegions,
      cannyStd.gradientMag,
      cannyStd.maxGrad,
      w,
      h,
    );
    if (sensCand) {
      candidates.push({ res: sensCand, method: 'canny' });
    }

    // Hypothesis 3: Integral-Image Adaptive Luminance (excels under severe shadows/lighting gradients)
    const adaptiveMask = buildAdaptivePaperMask(rgba, w, h);
    const adaptiveRegions = extractCandidateRegions(adaptiveMask, w, h);
    const adaptiveCand = findBestDocumentCorners(
      adaptiveRegions,
      cannyStd.gradientMag,
      cannyStd.maxGrad,
      w,
      h,
    );
    if (adaptiveCand) {
      candidates.push({ res: adaptiveCand, method: 'adaptive' });
    }
  }

  if (candidates.length === 0) {
    return { quad: FULL_QUAD, detected: false, confidence: 0, method: 'none' };
  }

  // Pick the highest-scoring verified document candidate (slight preference to color+edge agreement)
  candidates.sort((a, b) => {
    const bonusA = a.method === 'color' ? 1.04 : 1.0;
    const bonusB = b.method === 'color' ? 1.04 : 1.0;
    return b.res.score * bonusB - a.res.score * bonusA;
  });

  const winner = candidates[0];
  const confidence = Math.min(1, Math.max(0.1, winner.res.rectangularity * 0.55 + winner.res.edgeSupport * 0.45));

  return {
    quad: winner.res.quad,
    detected: true,
    confidence: Math.round(confidence * 100) / 100,
    method: winner.method,
  };
}

/**
 * Tells a bordered table on a page from a sheet of paper on a desk. Around a table the surface is the
 * same paper on both sides of the outline, and there is more text outside it.
 */
function isTableInsidePage(canvas: HTMLCanvasElement, quad: DocumentQuad): boolean {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  const lum = (x: number, y: number) => {
    const i = (Math.round(y) * w + Math.round(x)) * 4;
    return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  };
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];

  const corners = quad.map((p) => ({ x: p.x * (w - 1), y: p.y * (h - 1) }));
  const cx = corners.reduce((sum, p) => sum + p.x, 0) / 4;
  const cy = corners.reduce((sum, p) => sum + p.y, 0) / 4;
  const offset = Math.max(w, h) * 0.014;
  let comparable = 0;
  let similar = 0;
  let paperOutside = 0;
  for (let side = 0; side < 4; side++) {
    const a = corners[side];
    const b = corners[(side + 1) % 4];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 20) return false;
    let nx = -(b.y - a.y) / length;
    let ny = (b.x - a.x) / length;
    if ((cx - a.x) * nx + (cy - a.y) * ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    const inside: number[] = [];
    const outside: number[] = [];
    for (let t = 0.06; t < 0.95; t += 0.02) {
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      const ox = x + nx * offset;
      const oy = y + ny * offset;
      if (ox < 0 || oy < 0 || ox > w - 1 || oy > h - 1) continue;
      outside.push(lum(ox, oy));
      inside.push(lum(x - nx * offset, y - ny * offset));
    }
    if (outside.length < 20) continue;
    comparable++;
    // A header fill just inside the outline makes the page look brighter outside, a desk does not
    const difference = median(outside) - median(inside);
    if (difference > -13) paperOutside++;
    if (Math.abs(difference) < 13) similar++;
  }
  if (comparable < 3 || paperOutside < 3 || similar < 2) return false;

  // Count small dark marks on light paper outside the outline
  const isInside = (x: number, y: number) =>
    corners.every((a, i) => {
      const b = corners[(i + 1) % 4];
      const side = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
      const center = (b.x - a.x) * (cy - a.y) - (b.y - a.y) * (cx - a.x);
      return side * center >= 0 || Math.abs(side) / Math.hypot(b.x - a.x, b.y - a.y) < offset;
    });
  let marks = 0;
  for (let y = 6; y < h - 6; y += 2) {
    for (let x = 6; x < w - 6; x += 2) {
      if (isInside(x, y)) continue;
      const here = lum(x, y);
      const around = [lum(x, y - 6), lum(x, y + 6), lum(x - 6, y), lum(x + 6, y)];
      if (around.filter((v) => v - here > 28).length >= 2) marks++;
    }
  }
  return marks >= 25;
}

/**
 * CamScanner-Grade Hybrid Asynchronous Document Corner Detector:
 * 1. DocCornerNet SimCC Deep Neural Network (30ms warm inference, handles cluttered desks,
 *    white-on-white paper, fingers, close-up shots, skew & colored cards)
 * 2. Automatic Shadow-Lifted Neural Retry for heavy diagonal shadows / dim lighting
 * 3. Scanic Rust/WASM Classical Canny Contour detector
 * 4. Pure-TS Multi-Hypothesis Color/Canny/Adaptive CV fallback
 */
export async function detectDocumentCornersAsync(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
): Promise<AutoDetectResult> {
  const workCanvas = renderRotatedCanvas(img, rotation, 720);
  const w = workCanvas.width;
  const h = workCanvas.height;
  if (w < 40 || h < 40) {
    return { quad: FULL_QUAD, detected: false, confidence: 0, method: 'none' };
  }

  const fullPage: AutoDetectResult = {
    quad: FULL_QUAD,
    detected: false,
    confidence: 0,
    method: 'none',
  };

  // Primary: CamScanner-style Neural Network + Shadow-Lift Retry + WASM Canny
  const neural = await detectDocumentCornersNeural(workCanvas);
  if (neural.detected) {
    if (isTableInsidePage(workCanvas, neural.quad)) return fullPage;
    return {
      quad: neural.quad,
      detected: true,
      confidence: neural.confidence,
      method: neural.method,
    };
  }
  // If neural confidently saw a full-frame sheet covering the entire photo, don't let classical CV over-crop an inner table!
  if (neural.method !== 'none' && neural.confidence >= 0.72) {
    return {
      quad: FULL_QUAD,
      detected: false,
      confidence: neural.confidence,
      method: neural.method,
    };
  }

  // Fallback: Pure-TS Multi-Hypothesis Classical CV at 320px
  const classical = detectDocumentCorners(img, rotation);
  return classical.detected && isTableInsidePage(workCanvas, classical.quad) ? fullPage : classical;
}

/**
 * Detects document corners synchronously on an HTMLImageElement at balanced working resolution (320px).
 */
export function detectDocumentCorners(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
): AutoDetectResult {
  const workCanvas = renderRotatedCanvas(img, rotation, 320);
  const w = workCanvas.width;
  const h = workCanvas.height;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || w < 40 || h < 40) {
    return { quad: FULL_QUAD, detected: false, confidence: 0, method: 'none' };
  }
  const rgba = ctx.getImageData(0, 0, w, h).data;
  return detectDocumentCornersFromRgba(rgba, w, h);
}

/**
 * Executes High-Resolution Smart Auto-Crop + Perspective Transformation directly on the
 * full-resolution source image (default up to 2600px, never preview-sized!).
 */
export function autoCropDocumentCanvas(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
  quadOverride: DocumentQuad | null = null,
  maxDimension = 2600,
): { canvas: HTMLCanvasElement; quad: DocumentQuad; detected: boolean } {
  const detectedInfo = quadOverride
    ? { quad: quadOverride, detected: !isFullQuad(quadOverride) }
    : detectDocumentCorners(img, rotation);

  const rotatedHighRes = renderRotatedCanvas(img, rotation, maxDimension);
  const croppedCanvas = !isFullQuad(detectedInfo.quad)
    ? warpPerspectiveCanvas(rotatedHighRes, detectedInfo.quad)
    : rotatedHighRes;

  return {
    canvas: croppedCanvas,
    quad: detectedInfo.quad,
    detected: detectedInfo.detected,
  };
}
