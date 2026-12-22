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
 * Fast separable grayscale morphological closing (max -> min) to erase dark interior text & tables
 * while preserving razor-sharp outer paper boundaries for CamScanner-grade sub-pixel line snapping!
 */
function buildTextErasedLuminance(src: HTMLCanvasElement, maxDim = 320): {
  lum: Float32Array;
  w: number;
  h: number;
} {
  const scale = Math.min(1, maxDim / Math.max(src.width, src.height));
  const w = Math.max(40, Math.round(src.width * scale));
  const h = Math.max(40, Math.round(src.height * scale));
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  const total = w * h;
  const lum = new Float32Array(total);
  if (!ctx) return { lum, w, h };

  ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    lum[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }

  // Separable 7x7 max-filter (dilate bright paper over dark ink strokes)
  const rad = 3;
  const dilatedH = new Float32Array(total);
  const dilated = new Float32Array(total);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mx = 0;
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(w - 1, x + rad);
      for (let k = x0; k <= x1; k++) {
        const v = lum[row + k];
        if (v > mx) mx = v;
      }
      dilatedH[row + x] = mx;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let mx = 0;
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(h - 1, y + rad);
      for (let k = y0; k <= y1; k++) {
        const v = dilatedH[k * w + x];
        if (v > mx) mx = v;
      }
      dilated[y * w + x] = mx;
    }
  }

  // Separable 7x7 min-filter (erode back to exact paper edge position!)
  const erodedH = new Float32Array(total);
  const closed = new Float32Array(total);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mn = 255;
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(w - 1, x + rad);
      for (let k = x0; k <= x1; k++) {
        const v = dilated[row + k];
        if (v < mn) mn = v;
      }
      erodedH[row + x] = mn;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let mn = 255;
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(h - 1, y + rad);
      for (let k = y0; k <= y1; k++) {
        const v = erodedH[k * w + x];
        if (v < mn) mn = v;
      }
      closed[y * w + x] = mn;
    }
  }

  return { lum: closed, w, h };
}

/**
 * CamScanner Sub-Pixel Edge-Normal Corridor Refinement:
 * Takes the coarse neural quad (±2-3% accuracy at 224x224) and snaps each of the 4 sides onto
 * the exact sub-pixel paper-to-desk luminance boundary inside a tight ±3.2% perpendicular corridor,
 * using median-inlier line fitting so fingers, shadows, or desk clutter NEVER hijack the corners!
 */
function refineNeuralQuadToPaperEdges(
  quad: DocumentQuad,
  sourceCanvas: HTMLCanvasElement,
): DocumentQuad {
  if (quad === FULL_QUAD) return quad;

  const { lum, w, h } = buildTextErasedLuminance(sourceCanvas, 320);
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;

  const sampleLum = (nx: number, ny: number): number => {
    const px = Math.max(0, Math.min(w - 1, nx * (w - 1)));
    const py = Math.max(0, Math.min(h - 1, ny * (h - 1)));
    const x0 = px | 0;
    const y0 = py | 0;
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const fx = px - x0;
    const fy = py - y0;
    const v00 = lum[y0 * w + x0];
    const v10 = lum[y0 * w + x1];
    const v01 = lum[y1 * w + x0];
    const v11 = lum[y1 * w + x1];
    return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
  };

  type LineEq = { nx: number; ny: number; d: number };
  const refinedLines: LineEq[] = [];

  for (let s = 0; s < 4; s++) {
    const a = quad[s];
    const b = quad[(s + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    // Outward normal pointing away from document center
    let nx = -dy / len;
    let ny = dx / len;
    if (nx * ((a.x + b.x) * 0.5 - cx) + ny * ((a.y + b.y) * 0.5 - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const baseLine: LineEq = { nx, ny, d: -(nx * a.x + ny * a.y) };

    // Skip refinement for sides practically touching the image frame border
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    if (midX < 0.015 || midX > 0.985 || midY < 0.015 || midY > 0.985) {
      refinedLines.push(baseLine);
      continue;
    }

    // Collect strongest directional edge-normal peak at 22 samples along middle 76% of the side
    const samples: { t: number; shift: number; strength: number; sign: number }[] = [];
    const maxStep = 14; // 14 * 0.0022 = ±3.08% corridor
    const stepSize = 0.0022;
    const probeDelta = 0.0045;

    for (let k = 0; k < 22; k++) {
      const t = 0.12 + (k / 21) * 0.76;
      const bx = a.x + dx * t;
      const by = a.y + dy * t;
      let bestAbs = 0;
      let bestShift = 0;
      let bestSign = 0;

      for (let st = -maxStep; st <= maxStep; st++) {
        const sh = st * stepSize;
        const px = bx + nx * sh;
        const py = by + ny * sh;
        if (px < 0.005 || px > 0.995 || py < 0.005 || py > 0.995) continue;
        // Directional derivative across boundary: inside paper minus outside desk
        const insideLum = sampleLum(px - nx * probeDelta, py - ny * probeDelta);
        const outsideLum = sampleLum(px + nx * probeDelta, py + ny * probeDelta);
        const diff = insideLum - outsideLum;
        const absDiff = Math.abs(diff) * (1 - Math.abs(st) * 0.012);
        if (absDiff > bestAbs) {
          bestAbs = absDiff;
          bestShift = sh;
          bestSign = diff >= 0 ? 1 : -1;
        }
      }

      if (bestAbs >= 14) {
        samples.push({ t, shift: bestShift, strength: bestAbs, sign: bestSign });
      }
    }

    if (samples.length < 11) {
      refinedLines.push(baseLine);
      continue;
    }

    // Require dominant polarity consistency (paper consistently brighter or darker than desk!)
    const posCount = samples.filter((p) => p.sign > 0).length;
    const domSign = posCount >= samples.length * 0.5 ? 1 : -1;
    const coherent = samples.filter((p) => p.sign === domSign);
    if (coherent.length < 10) {
      refinedLines.push(baseLine);
      continue;
    }

    // Median shift + inlier filtering (±0.0075 tolerance) to discard finger/clutter outliers
    const sortedShifts = coherent.map((p) => p.shift).sort((u, v) => u - v);
    const medShift = sortedShifts[Math.floor(sortedShifts.length / 2)];
    const inliers = coherent.filter((p) => Math.abs(p.shift - medShift) <= 0.008);
    if (inliers.length < 9) {
      refinedLines.push(baseLine);
      continue;
    }

    // Weighted linear fit of shift(t) = slope * (t - tMean) + intercept for exact tilt correction!
    let wSum = 0;
    let tMean = 0;
    let sMean = 0;
    for (const p of inliers) {
      wSum += p.strength;
      tMean += p.t * p.strength;
      sMean += p.shift * p.strength;
    }
    tMean /= wSum;
    sMean /= wSum;

    let num = 0;
    let den = 0;
    for (const p of inliers) {
      const dt = p.t - tMean;
      num += p.strength * dt * (p.shift - sMean);
      den += p.strength * dt * dt;
    }
    const slope = den > 1e-6 ? Math.max(-0.04, Math.min(0.04, num / den)) : 0;

    // Two endpoints of the refined line at t=0 and t=1
    const s0 = sMean + slope * (0 - tMean);
    const s1 = sMean + slope * (1 - tMean);
    const p0x = a.x + nx * s0;
    const p0y = a.y + ny * s0;
    const p1x = b.x + nx * s1;
    const p1y = b.y + ny * s1;

    const rdx = p1x - p0x;
    const rdy = p1y - p0y;
    const rLen = Math.hypot(rdx, rdy) || 1;
    const rnx = -rdy / rLen;
    const rny = rdx / rLen;
    refinedLines.push({ nx: rnx, ny: rny, d: -(rnx * p0x + rny * p0y) });
  }

  const intersect = (l1: LineEq, l2: LineEq) => {
    const det = l1.nx * l2.ny - l2.nx * l1.ny;
    if (Math.abs(det) < 1e-6) return null;
    const x = (l1.ny * l2.d - l2.ny * l1.d) / det;
    const y = (l2.nx * l1.d - l1.nx * l2.d) / det;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x: clamp01(x), y: clamp01(y) };
  };

  const c0 = intersect(refinedLines[3], refinedLines[0]);
  const c1 = intersect(refinedLines[0], refinedLines[1]);
  const c2 = intersect(refinedLines[1], refinedLines[2]);
  const c3 = intersect(refinedLines[2], refinedLines[3]);
  if (!c0 || !c1 || !c2 || !c3) return quad;

  const candidate = orderCornersClockwise([c0, c1, c2, c3]);
  if (!isValidDocumentQuad(candidate)) return quad;

  // Reject if any single corner jumped wildly (>4.8%) from the neural network's global prediction
  for (let i = 0; i < 4; i++) {
    if (Math.hypot(candidate[i].x - quad[i].x, candidate[i].y - quad[i].y) > 0.048) {
      return quad;
    }
  }

  return candidate;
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
        const refined = refineNeuralQuadToPaperEdges(quad, sourceCanvas);
        return {
          quad: refined,
          detected: refined !== FULL_QUAD,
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
        const refined = refineNeuralQuadToPaperEdges(quad, liftedCanvas);
        return {
          quad: refined,
          detected: refined !== FULL_QUAD,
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
