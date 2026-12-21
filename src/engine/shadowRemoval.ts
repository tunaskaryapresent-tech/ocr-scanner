/**
 * Multi-Scale Morphological Shadow Removal & Paper Illumination Field Estimator.
 * Eliminates uneven lighting, hand shadows, yellow lamp cast, and paper creases
 * while preserving true document color, stamps, signatures, and light ink.
 */

export interface IlluminationField {
  bgR: Float32Array;
  bgG: Float32Array;
  bgB: Float32Array;
  fineR: Float32Array;
  fineG: Float32Array;
  fineB: Float32Array;
  sw: number;
  sh: number;
}

export interface DocumentImageProfile {
  isColoredDocument: boolean;
  hasHeavyShadow: boolean;
  isLowContrast: boolean;
  meanPaperLum: number;
  meanPaperChroma: number;
  shadowSpan: number;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/** Fast O(N) separable sliding-window box blur */
export function boxBlurFloat(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const temp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = radius * 2 + 1;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row] * (radius + 1);
    for (let x = 1; x <= radius; x++) sum += src[row + Math.min(w - 1, x)];
    for (let x = 0; x < w; x++) {
      temp[row + x] = sum / win;
      sum += src[row + Math.min(w - 1, x + radius + 1)] - src[row + Math.max(0, x - radius)];
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = temp[x] * (radius + 1);
    for (let y = 1; y <= radius; y++) sum += temp[Math.min(h - 1, y) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / win;
      sum += temp[Math.min(h - 1, y + radius + 1) * w + x] - temp[Math.max(0, y - radius) * w + x];
    }
  }

  return out;
}

/** Separable morphological dilation (local maximum) to skip dark ink and trace pure paper surface */
export function maxFilterFloat(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const temp = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let mx = 0;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let k = x0; k <= x1; k++) {
        const v = src[row + k];
        if (v > mx) mx = v;
      }
      temp[row + x] = mx;
    }
  }

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let mx = 0;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      for (let k = y0; k <= y1; k++) {
        const v = temp[k * w + x];
        if (v > mx) mx = v;
      }
      out[y * w + x] = mx;
    }
  }

  return out;
}

/**
 * Estimates both broad (lamp/vignette) and fine (hand shadow/fold) RGB paper illumination surfaces.
 */
export function estimateIlluminationField(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): IlluminationField {
  const sw = Math.max(24, Math.min(180, Math.round(w / 8)));
  const sh = Math.max(24, Math.min(180, Math.round(h / 8)));
  const total = sw * sh;

  const r = new Float32Array(total);
  const g = new Float32Array(total);
  const b = new Float32Array(total);

  // Area-sampled fast downscale without requiring DOM canvas (works identically in browser & Node!)
  const stepX = w / sw;
  const stepY = h / sh;
  for (let sy = 0; sy < sh; sy++) {
    const y0 = Math.min(h - 1, Math.floor(sy * stepY));
    const y1 = Math.min(h, Math.max(y0 + 1, Math.floor((sy + 1) * stepY)));
    for (let sx = 0; sx < sw; sx++) {
      const x0 = Math.min(w - 1, Math.floor(sx * stepX));
      const x1 = Math.min(w, Math.max(x0 + 1, Math.floor((sx + 1) * stepX)));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      const strideY = Math.max(1, Math.floor((y1 - y0) / 3));
      const strideX = Math.max(1, Math.floor((x1 - x0) / 3));
      for (let y = y0; y < y1; y += strideY) {
        const row = y * w;
        for (let x = x0; x < x1; x += strideX) {
          const i = (row + x) * 4;
          sr += rgba[i];
          sg += rgba[i + 1];
          sb += rgba[i + 2];
          cnt++;
        }
      }
      const p = sy * sw + sx;
      const inv = 1 / Math.max(1, cnt);
      r[p] = sr * inv;
      g[p] = sg * inv;
      b[p] = sb * inv;
    }
  }

  const minSide = Math.min(sw, sh);
  const dilateFine = Math.max(3, Math.min(7, Math.round(minSide * 0.036)));
  const blurFine = Math.max(3, Math.min(8, Math.round(minSide * 0.042)));
  const dilateBroad = Math.max(5, Math.min(11, Math.round(minSide * 0.055)));
  const blurBroad = Math.max(6, Math.min(16, Math.round(minSide * 0.085)));

  const fineR = boxBlurFloat(maxFilterFloat(r, sw, sh, dilateFine), sw, sh, blurFine);
  const fineG = boxBlurFloat(maxFilterFloat(g, sw, sh, dilateFine), sw, sh, blurFine);
  const fineB = boxBlurFloat(maxFilterFloat(b, sw, sh, dilateFine), sw, sh, blurFine);

  const bgR = boxBlurFloat(maxFilterFloat(r, sw, sh, dilateBroad), sw, sh, blurBroad);
  const bgG = boxBlurFloat(maxFilterFloat(g, sw, sh, dilateBroad), sw, sh, blurBroad);
  const bgB = boxBlurFloat(maxFilterFloat(b, sw, sh, dilateBroad), sw, sh, blurBroad);

  return { bgR, bgG, bgB, fineR, fineG, fineB, sw, sh };
}

export function sampleFieldBilinear(
  grid: Float32Array,
  sw: number,
  sh: number,
  u: number,
  v: number,
): number {
  const gx = u * (sw - 1);
  const gy = v * (sh - 1);
  const x0 = gx | 0;
  const y0 = gy | 0;
  const x1 = Math.min(sw - 1, x0 + 1);
  const y1 = Math.min(sh - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;

  const v00 = grid[y0 * sw + x0];
  const v10 = grid[y0 * sw + x1];
  const v01 = grid[y1 * sw + x0];
  const v11 = grid[y1 * sw + x1];
  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}

/**
 * Analyzes image lighting, paper color, shadow severity, and contrast
 * so downstream filters adapt automatically instead of using rigid fixed thresholds.
 */
export function analyzeDocumentProfile(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  field: IlluminationField,
): DocumentImageProfile {
  const count = field.sw * field.sh;
  let chromaSum = 0;
  let lumSum = 0;
  let minBgLum = 255;
  let maxBgLum = 0;

  for (let k = 0; k < count; k++) {
    const r = field.bgR[k];
    const g = field.bgG[k];
    const b = field.bgB[k];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    chromaSum += mx - mn;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    lumSum += lum;
    if (lum < minBgLum) minBgLum = lum;
    if (lum > maxBgLum) maxBgLum = lum;
  }

  const meanPaperChroma = chromaSum / Math.max(1, count);
  const meanPaperLum = lumSum / Math.max(1, count);
  const shadowSpan = maxBgLum - minBgLum;

  // Measure ink-to-paper dynamic range across sampled pixels
  const hist = new Uint32Array(256);
  let samples = 0;
  const stride = Math.max(1, Math.floor((w * h) / 40000));
  for (let p = 0; p < w * h; p += stride) {
    const i = p * 4;
    const lum = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
    hist[lum]++;
    samples++;
  }
  let p5 = 0;
  let p95 = 255;
  let acc = 0;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= samples * 0.05) { p5 = b; break; }
  }
  acc = 0;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= samples * 0.95) { p95 = b; break; }
  }

  return {
    isColoredDocument: meanPaperChroma >= 34,
    hasHeavyShadow: shadowSpan >= 42,
    isLowContrast: p95 - p5 < 95,
    meanPaperLum,
    meanPaperChroma,
    shadowSpan,
  };
}

/**
 * Removes uneven illumination & hand shadows across an RGBA image in place.
 * Mode 'paper': normalizes per-channel RGB to pure neutral white paper (removes yellow lamp tint + shadows).
 * Mode 'luminance': normalizes luminance only (preserves authentic colored backgrounds like blue cards/brochures).
 */
export function removeShadowsInPlace(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  field: IlluminationField,
  options: { mode: 'paper' | 'luminance'; strength: number; targetWhite?: number },
): void {
  const { bgR, bgG, bgB, fineR, fineG, fineB, sw, sh } = field;
  const invW = 1 / Math.max(1, w - 1);
  const invH = 1 / Math.max(1, h - 1);
  const targetW = options.targetWhite ?? 255;
  const s = Math.max(0, Math.min(1, options.strength));

  for (let y = 0; y < h; y++) {
    const v = y * invH;
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      const u = x * invW;
      const i = row + x * 4;

      const br = sampleFieldBilinear(bgR, sw, sh, u, v);
      const bg = sampleFieldBilinear(bgG, sw, sh, u, v);
      const bb = sampleFieldBilinear(bgB, sw, sh, u, v);
      const fr = sampleFieldBilinear(fineR, sw, sh, u, v);
      const fg = sampleFieldBilinear(fineG, sw, sh, u, v);
      const fb = sampleFieldBilinear(fineB, sw, sh, u, v);

      // Blend fine & broad illumination to eliminate tight hand/fold shadows without haloing dark headings
      const lr = Math.max(46, Math.min(br, fr * 1.03));
      const lg = Math.max(46, Math.min(bg, fg * 1.03));
      const lb = Math.max(46, Math.min(bb, fb * 1.03));

      if (options.mode === 'luminance') {
        const localLum = Math.max(55, 0.299 * lr + 0.587 * lg + 0.114 * lb);
        const gain = Math.min(1.65, 1 + (targetW / localLum - 1) * s);
        data[i] = clampByte(data[i] * gain);
        data[i + 1] = clampByte(data[i + 1] * gain);
        data[i + 2] = clampByte(data[i + 2] * gain);
      } else {
        const normR = Math.min(255, (data[i] / lr) * targetW);
        const normG = Math.min(255, (data[i + 1] / lg) * targetW);
        const normB = Math.min(255, (data[i + 2] / lb) * targetW);
        data[i] = clampByte(data[i] * (1 - s) + normR * s);
        data[i + 1] = clampByte(data[i + 1] * (1 - s) + normG * s);
        data[i + 2] = clampByte(data[i + 2] * (1 - s) + normB * s);
      }
    }
  }
}
