/**
 * Professional Document Image Enhancement Primitives:
 * - Auto White Balance (White-Patch Percentile Calibration)
 * - True Tile-Interpolated CLAHE (Contrast Limited Adaptive Histogram Equalization)
 * - Fast Edge-Preserving Bilateral Denoising (removes sensor grain, preserves thin ink/lines)
 * - Highlight & Shadow Recovery
 * - Document Deblurring & Noise-Gated Adaptive Sharpening
 * - O(N) Integral-Image Sauvola Adaptive Thresholding Surface
 */

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Automatic White Balance (97th-percentile paper white-patch calibration).
 * Neutralizes warm/cool lighting casts without distorting colored stamps or logos.
 */
export function applyAutoWhiteBalance(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  strength = 0.72,
): void {
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const total = w * h;
  const step = Math.max(1, Math.floor(total / 50000));
  let samples = 0;

  for (let p = 0; p < total; p += step) {
    const i = p * 4;
    histR[data[i]]++;
    histG[data[i + 1]]++;
    histB[data[i + 2]]++;
    samples++;
  }

  const pct = (hist: Uint32Array, q: number): number => {
    const target = samples * q;
    let acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= target) return Math.max(40, b);
    }
    return 255;
  };

  const pR = pct(histR, 0.96);
  const pG = pct(histG, 0.96);
  const pB = pct(histB, 0.96);
  const target = Math.min(252, Math.max(pR, pG, pB));

  const gR = 1 + (Math.min(1.45, target / pR) - 1) * strength;
  const gG = 1 + (Math.min(1.45, target / pG) - 1) * strength;
  const gB = 1 + (Math.min(1.45, target / pB) - 1) * strength;

  for (let i = 0; i < data.length; i += 4) {
    data[i] = clampByte(data[i] * gR);
    data[i + 1] = clampByte(data[i + 1] * gG);
    data[i + 2] = clampByte(data[i + 2] * gB);
  }
}

/**
 * True Tile-Interpolated CLAHE (Contrast Limited Adaptive Histogram Equalization) on Luminance.
 * Enhances local contrast on faded text, low-light scans, and shadowed regions while preserving RGB hue!
 */
export function applyClaheLuminance(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  options: { tilesX?: number; tilesY?: number; clipLimit?: number; blend?: number } = {},
): void {
  const tilesX = options.tilesX ?? 6;
  const tilesY = options.tilesY ?? 6;
  const clipFactor = options.clipLimit ?? 2.2;
  const blend = options.blend ?? 0.55;
  if (w < tilesX * 4 || h < tilesY * 4 || blend <= 0) return;

  const tileW = w / tilesX;
  const tileH = h / tilesY;
  const luts: Uint8Array[] = new Array(tilesX * tilesY);

  // Build clipped cumulative distribution LUT for each tile
  for (let ty = 0; ty < tilesY; ty++) {
    const y0 = Math.floor(ty * tileH);
    const y1 = Math.min(h, Math.floor((ty + 1) * tileH));
    for (let tx = 0; tx < tilesX; tx++) {
      const x0 = Math.floor(tx * tileW);
      const x1 = Math.min(w, Math.floor((tx + 1) * tileW));
      const hist = new Uint32Array(256);
      let count = 0;

      for (let y = y0; y < y1; y++) {
        const row = y * w;
        for (let x = x0; x < x1; x++) {
          const i = (row + x) * 4;
          const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
          hist[lum]++;
          count++;
        }
      }

      const clipLimit = Math.max(1, Math.round((count / 256) * clipFactor));
      let excess = 0;
      for (let b = 0; b < 256; b++) {
        if (hist[b] > clipLimit) {
          excess += hist[b] - clipLimit;
          hist[b] = clipLimit;
        }
      }
      const redist = Math.floor(excess / 256);
      const rem = excess - redist * 256;
      for (let b = 0; b < 256; b++) {
        hist[b] += redist + (b < rem ? 1 : 0);
      }

      const lut = new Uint8Array(256);
      let cdf = 0;
      let cdfMin = -1;
      for (let b = 0; b < 256; b++) {
        cdf += hist[b];
        if (cdfMin < 0 && cdf > 0) cdfMin = cdf;
        const norm = count > cdfMin ? (cdf - cdfMin) / (count - cdfMin) : b / 255;
        lut[b] = clampByte(Math.round(norm * 255));
      }
      luts[ty * tilesX + tx] = lut;
    }
  }

  // Bilinearly interpolate tile LUTs per pixel and rescale RGB preserving chromaticity
  for (let y = 0; y < h; y++) {
    const fyPos = (y + 0.5) / tileH - 0.5;
    const ty0 = Math.max(0, Math.min(tilesY - 1, Math.floor(fyPos)));
    const ty1 = Math.max(0, Math.min(tilesY - 1, ty0 + 1));
    const wy = Math.max(0, Math.min(1, fyPos - ty0));
    const row = y * w;

    for (let x = 0; x < w; x++) {
      const fxPos = (x + 0.5) / tileW - 0.5;
      const tx0 = Math.max(0, Math.min(tilesX - 1, Math.floor(fxPos)));
      const tx1 = Math.max(0, Math.min(tilesX - 1, tx0 + 1));
      const wx = Math.max(0, Math.min(1, fxPos - tx0));

      const i = (row + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (r * 77 + g * 150 + b * 29) >> 8;

      const v00 = luts[ty0 * tilesX + tx0][lum];
      const v10 = luts[ty0 * tilesX + tx1][lum];
      const v01 = luts[ty1 * tilesX + tx0][lum];
      const v11 = luts[ty1 * tilesX + tx1][lum];
      const eqLum = (v00 * (1 - wx) + v10 * wx) * (1 - wy) + (v01 * (1 - wx) + v11 * wx) * wy;
      const targetLum = lum * (1 - blend) + eqLum * blend;

      if (lum > 1) {
        const ratio = Math.min(2.2, targetLum / lum);
        data[i] = clampByte(r * ratio);
        data[i + 1] = clampByte(g * ratio);
        data[i + 2] = clampByte(b * ratio);
      } else {
        const delta = targetLum - lum;
        data[i] = clampByte(r + delta);
        data[i + 1] = clampByte(g + delta);
        data[i + 2] = clampByte(b + delta);
      }
    }
  }
}

/**
 * Fast Zero-Allocation Edge-Preserving Bilateral Filter (4-neighbor cross kernel):
 * Smooths flat paper grain/JPEG noise while keeping text strokes, thin lines, and signatures razor-sharp!
 */
export function applyFastBilateralDenoise(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  sigmaRange = 24,
): void {
  // Skip denoising on tiny thumbnails to keep UI instant
  if (w < 220 && h < 220) return;

  const src = new Uint8ClampedArray(data);
  const inv2SigmaSq = 1 / (2 * sigmaRange * sigmaRange);
  const rangeLut = new Float32Array(256);
  for (let d = 0; d < 256; d++) {
    rangeLut[d] = Math.exp(-(d * d) * inv2SigmaSq);
  }

  const rowStride = w * 4;

  for (let y = 1; y < h - 1; y++) {
    const row = y * rowStride;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x * 4;
      const cr = src[idx];
      const cg = src[idx + 1];
      const cb = src[idx + 2];
      // Skip already spotless white background pixels for speed
      if (cr > 248 && cg > 248 && cb > 248) continue;
      const cLum = (cr * 77 + cg * 150 + cb * 29) >> 8;

      let sumR = cr * 2.0;
      let sumG = cg * 2.0;
      let sumB = cb * 2.0;
      let wSum = 2.0;

      // Top neighbor
      const i0 = idx - rowStride;
      const r0 = src[i0];
      const g0 = src[i0 + 1];
      const b0 = src[i0 + 2];
      const d0 = ((r0 * 77 + g0 * 150 + b0 * 29) >> 8) - cLum;
      const w0 = rangeLut[d0 < 0 ? -d0 : d0];
      sumR += r0 * w0;
      sumG += g0 * w0;
      sumB += b0 * w0;
      wSum += w0;

      // Bottom neighbor
      const i1 = idx + rowStride;
      const r1 = src[i1];
      const g1 = src[i1 + 1];
      const b1 = src[i1 + 2];
      const d1 = ((r1 * 77 + g1 * 150 + b1 * 29) >> 8) - cLum;
      const w1 = rangeLut[d1 < 0 ? -d1 : d1];
      sumR += r1 * w1;
      sumG += g1 * w1;
      sumB += b1 * w1;
      wSum += w1;

      // Left neighbor
      const i2 = idx - 4;
      const r2 = src[i2];
      const g2 = src[i2 + 1];
      const b2 = src[i2 + 2];
      const d2 = ((r2 * 77 + g2 * 150 + b2 * 29) >> 8) - cLum;
      const w2 = rangeLut[d2 < 0 ? -d2 : d2];
      sumR += r2 * w2;
      sumG += g2 * w2;
      sumB += b2 * w2;
      wSum += w2;

      // Right neighbor
      const i3 = idx + 4;
      const r3 = src[i3];
      const g3 = src[i3 + 1];
      const b3 = src[i3 + 2];
      const d3 = ((r3 * 77 + g3 * 150 + b3 * 29) >> 8) - cLum;
      const w3 = rangeLut[d3 < 0 ? -d3 : d3];
      sumR += r3 * w3;
      sumG += g3 * w3;
      sumB += b3 * w3;
      wSum += w3;

      const invW = 1 / wSum;
      data[idx] = clampByte(sumR * invW);
      data[idx + 1] = clampByte(sumG * invW);
      data[idx + 2] = clampByte(sumB * invW);
    }
  }
}

/**
 * Highlight & Shadow Recovery + Automatic Brightness/Contrast Adjustment.
 */
export function applyHighlightShadowRecovery(
  data: Uint8ClampedArray,
  shadowLift = 0.25,
  highlightCompress = 0.12,
  contrastBoost = 1.08,
): void {
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let n = v / 255;
    // Lift dark shadows gently without crushing blacks
    if (shadowLift > 0) {
      n = n + shadowLift * Math.pow(1 - n, 2.6) * n * 2.2;
    }
    // Pull near-highlights slightly cleaner
    if (highlightCompress > 0 && n > 0.78) {
      n = n + highlightCompress * (n - 0.78) * (1 - n) * 2.0;
    }
    // Smooth centered contrast S-curve
    n = (n - 0.5) * contrastBoost + 0.5;
    lut[v] = clampByte(Math.round(n * 255));
  }

  for (let i = 0; i < data.length; i += 4) {
    data[i] = lut[data[i]];
    data[i + 1] = lut[data[i + 1]];
    data[i + 2] = lut[data[i + 2]];
  }
}

/**
 * Noise-Gated Document Deblur & Adaptive Unsharp Mask:
 * Restores crisp edges on mildly soft/defocused phone shots while keeping flat white paper 100% clean.
 */
export function applyDocumentDeblur(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  strength = 0.45,
  noiseGate = 9,
): void {
  if (strength <= 0) return;
  const copy = new Uint8ClampedArray(data);
  const rowStride = w * 4;

  for (let y = 1; y < h - 1; y++) {
    const row = y * rowStride;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x * 4;
      if (copy[i] > 246 && copy[i + 1] > 246 && copy[i + 2] > 246) continue;
      const up = i - rowStride;
      const dn = i + rowStride;

      for (let c = 0; c < 3; c++) {
        const center = copy[i + c];
        const blur =
          (copy[up + c] * 2 +
            copy[dn + c] * 2 +
            copy[i - 4 + c] * 2 +
            copy[i + 4 + c] * 2 +
            copy[up - 4 + c] +
            copy[up + 4 + c] +
            copy[dn - 4 + c] +
            copy[dn + 4 + c]) /
          12;
        const diff = center - blur;
        if (Math.abs(diff) > noiseGate) {
          // Adaptive boost: stronger on dark/medium ink edges, gentler on bright halos
          const boost = diff < 0 ? strength * 1.15 : strength * 0.85;
          data[i + c] = clampByte(center + diff * boost);
        }
      }
    }
  }
}

/** Removes isolated 1-pixel dark sensor dust specks on pure white paper */
export function removeIsolatedSpeckles(data: Uint8ClampedArray, w: number, h: number): void {
  const snap = new Uint8ClampedArray(data);
  const stride = w * 4;
  for (let y = 1; y < h - 1; y++) {
    const row = y * stride;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x * 4;
      if (snap[i] < 235) {
        const whiteN =
          (snap[i - 4] > 245 ? 1 : 0) +
          (snap[i + 4] > 245 ? 1 : 0) +
          (snap[i - stride] > 245 ? 1 : 0) +
          (snap[i + stride] > 245 ? 1 : 0);
        if (whiteN === 4) {
          data[i] = 255;
          data[i + 1] = 255;
          data[i + 2] = 255;
        }
      }
    }
  }
}

export interface SauvolaSurface {
  mean: Float32Array;
  threshold: Float32Array;
}

/**
 * Exact O(N) Integral-Image Sauvola Adaptive Thresholding:
 * T(x,y) = mean * (1 + k * (std / R - 1))
 * Preserves faint pencil, light photocopy ink, thin table borders, and small text even inside shadows!
 */
export function computeSauvolaSurface(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  radius = 15,
  k = 0.22,
): SauvolaSurface {
  const stride = w + 1;
  const intSum = new Float64Array((w + 1) * (h + 1));
  const intSq = new Float64Array((w + 1) * (h + 1));

  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    let rowSq = 0;
    const srcRow = y * w;
    const dstRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < w; x++) {
      const i = (srcRow + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      rowSum += lum;
      rowSq += lum * lum;
      intSum[dstRow + x + 1] = intSum[prevRow + x + 1] + rowSum;
      intSq[dstRow + x + 1] = intSq[prevRow + x + 1] + rowSq;
    }
  }

  const total = w * h;
  const mean = new Float32Array(total);
  const threshold = new Float32Array(total);

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;
    const row = y * w;

    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);

      const s1 = intSum[r1 + x1 + 1] - intSum[r0 + x1 + 1] - intSum[r1 + x0] + intSum[r0 + x0];
      const s2 = intSq[r1 + x1 + 1] - intSq[r0 + x1 + 1] - intSq[r1 + x0] + intSq[r0 + x0];

      const m = s1 / area;
      const variance = Math.max(0, s2 / area - m * m);
      const std = Math.sqrt(variance);
      const p = row + x;
      mean[p] = m;
      threshold[p] = m * (1 + k * (std / 128 - 1));
    }
  }

  return { mean, threshold };
}
