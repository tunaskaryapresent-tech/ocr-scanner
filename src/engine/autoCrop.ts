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

  // Primary: CamScanner-style Neural Network + Shadow-Lift Retry + WASM Canny
  const neural = await detectDocumentCornersNeural(workCanvas);
  if (neural.detected) {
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
  return detectDocumentCorners(img, rotation);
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
