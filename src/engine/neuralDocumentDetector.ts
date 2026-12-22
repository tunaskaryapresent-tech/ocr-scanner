import { FULL_QUAD, type DocumentQuad } from '../types/ocr';
import { isValidDocumentQuad, orderCornersClockwise, quadArea } from './documentCornerDetection';

export interface NeuralDetectResult {
  quad: DocumentQuad;
  detected: boolean;
  confidence: number;
  method: 'neural' | 'neural-shadow' | 'wasm-canny' | 'none';
}

interface ScanicCorners {
  topLeft: { x: number; y: number };
  topRight: { x: number; y: number };
  bottomRight: { x: number; y: number };
  bottomLeft: { x: number; y: number };
}

function getMlAssetBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
    return `${window.location.origin}/ml-scanner/`;
  }
  return '/ml-scanner/';
}

let prewarmPromise: Promise<void> | null = null;

/**
 * Lazily pre-warms the DocCornerNet SimCC neural network (1.88 MB .ort + 1.49 MB custom WASM)
 * in the background so auto-crop runs in ~30ms the instant a photo is captured or imported!
 */
export function prewarmNeuralDocumentDetector(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (!prewarmPromise) {
    prewarmPromise = (async () => {
      try {
        const { scanDocument } = await import('scanic');
        // Tiny 64x64 warmup canvas initializes the ONNX Runtime WASM session once
        const tiny = document.createElement('canvas');
        tiny.width = 64;
        tiny.height = 64;
        const ctx = tiny.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, 64, 64);
        }
        await scanDocument(tiny, {
          mode: 'detect',
          detector: 'ml',
          ml: {
            assetBaseUrl: getMlAssetBaseUrl(),
            numThreads: 1,
            minScore: 0.45,
          },
        });
      } catch {
        // Silently allow fallback if WASM/ML fails to prewarm
        prewarmPromise = null;
      }
    })();
  }
  return prewarmPromise;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function normalizeAndValidateCorners(
  corners: ScanicCorners | null | undefined,
  w: number,
  h: number,
): DocumentQuad | null {
  if (!corners || w <= 0 || h <= 0) return null;
  const rawPts = [
    corners.topLeft,
    corners.topRight,
    corners.bottomRight,
    corners.bottomLeft,
  ];
  if (rawPts.some((p) => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
    return null;
  }

  const normalized = rawPts.map((p) => ({
    x: clamp01(p.x / w),
    y: clamp01(p.y / h),
  }));

  const ordered = orderCornersClockwise(normalized);
  const area = quadArea(ordered);
  if (area < 0.045 || area > 0.992) return null;
  if (!isValidDocumentQuad(ordered)) return null;

  // If the detected quad spans virtually the entire frame with flat margins, treat as full frame cleanly
  const isNearFull =
    ordered[0].x <= 0.012 &&
    ordered[0].y <= 0.012 &&
    ordered[1].x >= 0.988 &&
    ordered[1].y <= 0.012 &&
    ordered[2].x >= 0.988 &&
    ordered[2].y >= 0.988 &&
    ordered[3].x <= 0.012 &&
    ordered[3].y >= 0.988;

  if (isNearFull) {
    return FULL_QUAD;
  }

  return ordered;
}

/**
 * Builds a shadow-lifted (gamma = 0.52) copy of a canvas so DocCornerNet accurately locks onto
 * corners hidden under heavy shadows or dim indoor lighting.
 */
function buildShadowLiftedCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return src;
  ctx.drawImage(src, 0, 0);
  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = Math.min(255, Math.round(Math.pow(v / 255, 0.52) * 255));
  }
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]];
    d[i + 1] = lut[d[i + 1]];
    d[i + 2] = lut[d[i + 2]];
  }
  ctx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * CamScanner-Grade 3-Pass Neural Document Corner Detector:
 * 1. DocCornerNet SimCC Deep Neural Network (trained on cluttered desks, white-on-white,
 *    hands/fingers, close-up shots, skew & colored cards) — ~30ms warm inference!
 * 2. Automatic Gamma Shadow-Lifted Neural Retry when heavy shadows obscure paper corners.
 * 3. Scanic Rust/WASM Classical Canny Contour backup if neural confidence is low.
 */
export async function detectDocumentCornersNeural(
  sourceCanvas: HTMLCanvasElement,
): Promise<NeuralDetectResult> {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (w < 40 || h < 40) {
    return { quad: FULL_QUAD, detected: false, confidence: 0, method: 'none' };
  }

  try {
    const { scanDocument } = await import('scanic');
    const mlOpts = {
      assetBaseUrl: getMlAssetBaseUrl(),
      numThreads: 1,
      modelFetchTimeoutMs: 15000,
    };

    // Pass 1: Primary DocCornerNet SimCC Neural Inference on raw document canvas
    const pass1 = await scanDocument(sourceCanvas, {
      mode: 'detect',
      detector: 'ml',
      ml: { ...mlOpts, minScore: 0.45 },
    });

    if (pass1.success && pass1.corners) {
      const quad = normalizeAndValidateCorners(pass1.corners, w, h);
      if (quad) {
        return {
          quad,
          detected: quad !== FULL_QUAD,
          confidence: Math.round((pass1.score ?? 0.9) * 100) / 100,
          method: 'neural',
        };
      }
    }

    // Pass 2: Shadow-lifted Neural Retry (handles heavy diagonal shadows & dim indoor shots)
    const liftedCanvas = buildShadowLiftedCanvas(sourceCanvas);
    const pass2 = await scanDocument(liftedCanvas, {
      mode: 'detect',
      detector: 'ml',
      ml: { ...mlOpts, minScore: 0.36 },
    });

    if (pass2.success && pass2.corners) {
      const quad = normalizeAndValidateCorners(pass2.corners, w, h);
      if (quad) {
        return {
          quad,
          detected: quad !== FULL_QUAD,
          confidence: Math.round((pass2.score ?? 0.8) * 100) / 100,
          method: 'neural-shadow',
        };
      }
    }

    // Pass 3: Scanic Rust/WASM Classical Canny Contour detector on shadow-lifted canvas
    const pass3 = await scanDocument(liftedCanvas, {
      mode: 'detect',
      detector: 'classical',
      minDetectionConfidence: 0.52,
    });

    if (pass3.success && pass3.isValid && pass3.corners) {
      const quad = normalizeAndValidateCorners(pass3.corners, w, h);
      if (quad) {
        return {
          quad,
          detected: quad !== FULL_QUAD,
          confidence: Math.round((pass3.confidence ?? 0.72) * 100) / 100,
          method: 'wasm-canny',
        };
      }
    }
  } catch {
    // Allow graceful fallback to pure-TS classical CV detector
  }

  return { quad: FULL_QUAD, detected: false, confidence: 0, method: 'none' };
}
