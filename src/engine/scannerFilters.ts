import type { FilterMode } from '../types/ocr';
import {
  applyAutoWhiteBalance,
  applyClaheLuminance,
  applyDocumentDeblur,
  applyFastBilateralDenoise,
  applyHighlightShadowRecovery,
  computeSauvolaSurface,
  removeIsolatedSpeckles,
} from './imageEnhancement';
import {
  analyzeDocumentProfile,
  estimateIlluminationField,
  removeShadowsInPlace,
} from './shadowRemoval';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Applies one of the 6 Professional Scanner Filters directly on RGBA image data (works in Browser & Node!).
 *
 * 1. 'none'      (Original)       — Raw cropped/straightened photo, zero color distortion
 * 2. 'color'     (Auto Enhance)   — Auto WB + Shadow/Highlight Recovery + CLAHE + Bilateral Denoise + Sharpen
 * 3. 'magic'     (Magic Color)    — Shadow Removal + Paper Whitening + Chroma-Preserved Stamps/Signatures/Pencil
 * 4. 'grayscale' (Grayscale)      — Shadow Removal + Luminance CLAHE + Tonal Grayscale preserving pencil/photocopy
 * 5. 'bw'        (Black & White)  — Shadow Removal + True Integral-Image Sauvola Adaptive Thresholding (anti-aliased)
 * 6. 'ai_clean'  (Document Clear) — Official Letters/Forms/Photocopies: Shadow Removal + Sauvola-Protected Pure White
 *                                   Paper (NEVER erases thin pencil, stamps, signatures, document numbers, or table lines!)
 */
export function applyScannerFilterToRgba(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  filter: FilterMode,
): void {
  if (filter === 'none') return;

  const field = estimateIlluminationField(data, w, h);
  const profile = analyzeDocumentProfile(data, w, h, field);
  const sauvolaRadius = Math.max(11, Math.min(24, Math.round(Math.min(w, h) * 0.018)));

  if (filter === 'color') {
    // === 2. AUTO ENHANCE ===
    // Balances lighting, shadows, contrast (CLAHE), and sharpness while keeping authentic colors
    applyAutoWhiteBalance(data, w, h, 0.58);
    removeShadowsInPlace(data, w, h, field, {
      mode: profile.isColoredDocument ? 'luminance' : 'paper',
      strength: profile.hasHeavyShadow ? 0.68 : 0.48,
      targetWhite: 250,
    });
    applyHighlightShadowRecovery(data, profile.hasHeavyShadow ? 0.24 : 0.14, 0.1, 1.07);
    applyClaheLuminance(data, w, h, {
      tilesX: 6,
      tilesY: 6,
      clipLimit: profile.isLowContrast ? 2.4 : 1.8,
      blend: 0.36,
    });
    applyFastBilateralDenoise(data, w, h, 18);
    applyDocumentDeblur(data, w, h, 0.32, 10);
    return;
  }

  if (filter === 'magic') {
    // === 3. MAGIC COLOR ===
    // CamScanner-style crisp white paper while preserving authentic colored ink, stamps, signatures & cards
    if (profile.isColoredDocument) {
      // Colored ID card / certificate / brochure: equalize shadows on luminance ONLY so card colors stay vivid
      removeShadowsInPlace(data, w, h, field, {
        mode: 'luminance',
        strength: 0.65,
        targetWhite: 242,
      });
      applyClaheLuminance(data, w, h, { tilesX: 6, tilesY: 6, clipLimit: 2.0, blend: 0.32 });
      for (let i = 0; i < data.length; i += 4) {
        const avg = (data[i] + data[i + 1] + data[i + 2]) / 3;
        data[i] = clampByte(avg + (data[i] - avg) * 1.12);
        data[i + 1] = clampByte(avg + (data[i + 1] - avg) * 1.12);
        data[i + 2] = clampByte(avg + (data[i + 2] - avg) * 1.12);
      }
      applyDocumentDeblur(data, w, h, 0.36, 9);
      return;
    }

    removeShadowsInPlace(data, w, h, field, {
      mode: 'paper',
      strength: 0.94,
      targetWhite: 255,
    });
    applyFastBilateralDenoise(data, w, h, 20);
    const { mean, threshold } = computeSauvolaSurface(data, w, h, sauvolaRadius, 0.16);

    const total = w * h;
    for (let p = 0; p < total; p++) {
      const i = p * 4;
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const chroma = mx - mn;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      // Sauvola ink protection: protect thin pencil, light lines, and colored stamps from being whitened!
      const localDrop = mean[p] - lum;
      const isInkOrDetail = lum < threshold[p] || localDrop > 11 || chroma >= 22;

      if (!isInkOrDetail && lum > 202 && chroma < 34) {
        const whiteMix = smoothstep(202, 232, lum);
        r = r + (255 - r) * whiteMix;
        g = g + (255 - g) * whiteMix;
        b = b + (255 - b) * whiteMix;
      } else if (isInkOrDetail) {
        const norm = lum / 255;
        const gamma = profile.isLowContrast ? 1.55 : 1.38;
        const targetLum = Math.pow(norm, gamma) * 250;
        const scale = lum > 1 ? targetLum / lum : 0;
        r *= scale;
        g *= scale;
        b *= scale;

        // Boost vivid colored stamps, blue/red ink signatures & logos cleanly
        if (chroma >= 18) {
          const avg = (r + g + b) / 3;
          r = avg + (r - avg) * 1.24;
          g = avg + (g - avg) * 1.24;
          b = avg + (b - avg) * 1.24;
        }
      }

      data[i] = clampByte(r);
      data[i + 1] = clampByte(g);
      data[i + 2] = clampByte(b);
    }

    removeIsolatedSpeckles(data, w, h);
    applyDocumentDeblur(data, w, h, 0.42, 9);
    return;
  }

  if (filter === 'grayscale') {
    // === 4. GRAYSCALE ===
    // High-clarity neutral studio grayscale preserving subtle pencil strokes, stamps & photocopy detail
    removeShadowsInPlace(data, w, h, field, {
      mode: 'paper',
      strength: 0.9,
      targetWhite: 255,
    });
    applyClaheLuminance(data, w, h, {
      tilesX: 6,
      tilesY: 6,
      clipLimit: profile.isLowContrast ? 2.5 : 1.9,
      blend: 0.35,
    });
    const { mean } = computeSauvolaSurface(data, w, h, sauvolaRadius, 0.16);

    const total = w * h;
    for (let p = 0; p < total; p++) {
      const i = p * 4;
      let lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const localDrop = mean[p] - lum;

      if (lum > 214 && localDrop < 9) {
        lum = lum + (255 - lum) * smoothstep(214, 240, lum);
      } else {
        lum = Math.pow(lum / 255, profile.isLowContrast ? 1.48 : 1.32) * 255;
      }

      const byte = clampByte(lum);
      data[i] = byte;
      data[i + 1] = byte;
      data[i + 2] = byte;
    }

    applyDocumentDeblur(data, w, h, 0.36, 9);
    return;
  }

  if (filter === 'bw') {
    // === 5. BLACK & WHITE (Sauvola Local Adaptive Thresholding) ===
    // Crisp high-contrast black text & thin table lines on spotless white paper (anti-aliased, zero jagged fax look!)
    removeShadowsInPlace(data, w, h, field, {
      mode: 'paper',
      strength: 0.96,
      targetWhite: 255,
    });
    applyFastBilateralDenoise(data, w, h, 18);
    const { mean, threshold } = computeSauvolaSurface(
      data,
      w,
      h,
      sauvolaRadius,
      profile.isLowContrast ? 0.14 : 0.2,
    );

    const total = w * h;
    for (let p = 0; p < total; p++) {
      const i = p * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const localDrop = mean[p] - lum;

      // Adaptive anti-aliased ramp anchored to local Sauvola threshold (protects thin lines & faint text!)
      const tLow = Math.max(60, threshold[p] - 28);
      const tHigh = Math.min(238, threshold[p] + 18);
      let val: number;
      if (localDrop > 14 && lum < tHigh + 12) {
        // Fine dark stroke / pencil / table line: reinforce smoothly so it never disappears
        const t = smoothstep(tLow - 8, tHigh + 12, lum);
        val = clampByte(10 + t * 215);
      } else {
        const t = smoothstep(tLow, tHigh, lum);
        val = clampByte(10 + t * 245);
      }

      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
    }

    removeIsolatedSpeckles(data, w, h);
    applyDocumentDeblur(data, w, h, 0.26, 10);
    return;
  }

  // === 6. DOCUMENT CLEAR ('ai_clean') ===
  // Engineered for official letters, forms, receipts & photocopies:
  // Multi-scale shadow removal + Sauvola ink/line protection + spotless #FFFFFF background
  // + vivid color stamp/signature preservation + micro-deblur!
  removeShadowsInPlace(data, w, h, field, {
    mode: profile.isColoredDocument ? 'luminance' : 'paper',
    strength: 0.96,
    targetWhite: 255,
  });
  applyFastBilateralDenoise(data, w, h, 20);
  if (profile.isLowContrast) {
    applyClaheLuminance(data, w, h, { tilesX: 6, tilesY: 6, clipLimit: 2.2, blend: 0.32 });
  }

  const { mean, threshold } = computeSauvolaSurface(
    data,
    w,
    h,
    sauvolaRadius,
    profile.isLowContrast ? 0.13 : 0.17,
  );

  const total = w * h;
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const chroma = mx - mn;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const localDrop = mean[p] - lum;

    // Protect thin pencil, table lines, faint photocopy text, signatures & stamps!
    const isProtectedDetail =
      lum < threshold[p] + 4 || localDrop > 9.5 || chroma >= 20;

    if (!isProtectedDetail && !profile.isColoredDocument && lum >= 190 && chroma < 38) {
      const whiteMix = smoothstep(190, 222, lum);
      r = r + (255 - r) * whiteMix;
      g = g + (255 - g) * whiteMix;
      b = b + (255 - b) * whiteMix;
    } else if (isProtectedDetail) {
      // Deepen real ink & faint lines cleanly without harsh clipping
      const norm = Math.max(0, Math.min(1, lum / 255));
      const gamma = profile.isLowContrast ? 1.72 : 1.56;
      const targetLum = Math.pow(norm, gamma) * 244;
      const scale = lum > 1 ? targetLum / lum : 0;
      r *= scale;
      g *= scale;
      b *= scale;

      if (chroma >= 20) {
        // Keep wet stamps (blue/red/purple) and colored logos crisp & faithful
        const avg = (r + g + b) / 3;
        r = avg + (r - avg) * 1.28;
        g = avg + (g - avg) * 1.28;
        b = avg + (b - avg) * 1.28;
      } else {
        // Neutralize faint color fringing on black ink for laser-sharp letter readability
        const mono = 0.299 * r + 0.587 * g + 0.114 * b;
        r = r * 0.4 + mono * 0.6;
        g = g * 0.4 + mono * 0.6;
        b = b * 0.4 + mono * 0.6;
      }
    }

    data[i] = clampByte(r);
    data[i + 1] = clampByte(g);
    data[i + 2] = clampByte(b);
  }

  removeIsolatedSpeckles(data, w, h);
  applyDocumentDeblur(data, w, h, 0.48, 8);
}

/** Convenience wrapper applying any scanner filter directly to an HTMLCanvasElement */
export function applyScannerFilterToCanvas(
  canvas: HTMLCanvasElement,
  filter: FilterMode,
): HTMLCanvasElement {
  if (filter === 'none') return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyScannerFilterToRgba(imgData.data, canvas.width, canvas.height, filter);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}
