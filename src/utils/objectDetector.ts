import type { DocumentQuad } from '../types/ocr';
import { detectDocumentCornersFromRgba } from '../engine/autoCrop';

/**
 * Adapter preserving backward compatibility while routing to the upgraded modular
 * Canny + Douglas-Peucker + Line-Intersection + Multi-Hypothesis engine.
 */
export function detectDocumentQuadFromRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): { quad: DocumentQuad; detected: boolean } {
  const res = detectDocumentCornersFromRgba(rgba, w, h);
  return { quad: res.quad, detected: res.detected };
}
