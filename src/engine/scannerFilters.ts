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
    // === 2. AUTO ENHANCE (CamScanner Lighten) ===
    // Brightens dim shots, removes yellow cast & uneven shadows while keeping natural photographic depth
    applyAutoWhiteBalance(data, w, h, 0.72);
    removeShadowsInPlace(data, w, h, field, {
      mode: profile.isColoredDocument ? 'luminance' : 'paper',
      strength: profile.hasHeavyShadow ? 0.82 : 0.65,
      targetWhite: 254,
    });
    applyHighlightShadowRecovery(data, profile.hasHeavyShadow ? 0.28 : 0.18, 0.14, 1.1);
    applyClaheLuminance(data, w, h, {
      tilesX: 6,
      tilesY: 6,
      clipLimit: profile.isLowContrast ? 2.4 : 1.9,
      blend: 0.34,
    });
    for (let i = 0; i < data.length; i += 4) {
      const avg = (data[i] + data[i + 1] + data[i + 2]) / 3;
      data[i] = clampByte(avg + (data[i] - avg) * 1.1);
      data[i + 1] = clampByte(avg + (data[i + 1] - avg) * 1.1);
      data[i + 2] = clampByte(avg + (data[i + 2] - avg) * 1.1);
    }
    applyFastBilateralDenoise(data, w, h, 16);
    applyDocumentDeblur(data, w, h, 0.36, 9);
    return;
  }

  if (filter === 'magic') {
    // === 3. MAGIC COLOR (CamScanner Magic Color) ===
    // Studio-white spotless paper with jet-crisp ink and vivid popping colors for stamps, signatures & cards!
    if (profile.isColoredDocument) {
      // Colored ID card / certificate / brochure: equalize shadows cleanly & boost vibrant studio color
      removeShadowsInPlace(data, w, h, field, {
        mode: 'luminance',
        strength: 0.78,
        targetWhite: 248,
      });
      applyClaheLuminance(data, w, h, { tilesX: 6, tilesY: 6, clipLimit: 2.2, blend: 0.36 });
      for (let i = 0; i < data.length; i += 4) {
        const avg = (data[i] + data[i + 1] + data[i + 2]) / 3;
        data[i] = clampByte(avg + (data[i] - avg) * 1.24);
        data[i + 1] = clampByte(avg + (data[i + 1] - avg) * 1.24);
        data[i + 2] = clampByte(avg + (data[i + 2] - avg) * 1.24);
      }
      applyDocumentDeblur(data, w, h, 0.42, 8);
      return;
    }

    removeShadowsInPlace(data, w, h, field, {
      mode: 'paper',
      strength: 0.99,
      targetWhite: 255,
    });
    applyFastBilateralDenoise(data, w, h, 18);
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

      // Protect thin pencil, table borders, stamps & signatures while snapping paper cleanly to #FFFFFF!
      const localDrop = mean[p] - lum;
      const isInkOrDetail = lum < threshold[p] + 2 || localDrop > 10 || chroma >= 22;

      if (!isInkOrDetail && lum >= 186 && chroma < 38) {
        const whiteMix = smoothstep(186, 218, lum);
        r = r + (255 - r) * whiteMix;
        g = g + (255 - g) * whiteMix;
        b = b + (255 - b) * whiteMix;
      } else if (isInkOrDetail) {
        if (chroma >= 18) {
          // Vivid CamScanner Magic Color: keep colored ink, wet stamps & logos bright & popping (no black crush!)
          const norm = Math.max(0, Math.min(1, lum / 255));
          const targetLum = Math.pow(norm, 1.24) * 252;
          const scale = lum > 1 ? targetLum / lum : 0;
          r *= scale;
          g *= scale;
          b *= scale;
          const avg = (r + g + b) / 3;
          r = avg + (r - avg) * 1.48;
          g = avg + (g - avg) * 1.48;
          b = avg + (b - avg) * 1.48;
        } else {
          // Black/gray text & lines: deep crisp CamScanner ink black-point punch
          const norm = Math.max(0, Math.min(1, (lum - 14) / 238));
          const gamma = profile.isLowContrast ? 1.68 : 1.52;
          const targetLum = Math.pow(norm, gamma) * 244;
          const scale = lum > 1 ? targetLum / lum : 0;
          r *= scale;
          g *= scale;
          b *= scale;
        }
      }

      data[i] = clampByte(r);
      data[i + 1] = clampByte(g);
      data[i + 2] = clampByte(b);
    }

    removeIsolatedSpeckles(data, w, h);
    applyDocumentDeblur(data, w, h, 0.48, 8);
    return;
  }

  if (filter === 'grayscale') {
    // === 4. GRAYSCALE (CamScanner Gray Mode) ===
    // Studio-clean pure white paper with deep rich neutral grayscale text & subtle pencil preservation
    removeShadowsInPlace(data, w, h, field, {
      mode: 'paper',
      strength: 0.96,
      targetWhite: 255,
    });
    applyClaheLuminance(data, w, h, {
      tilesX: 6,
      tilesY: 6,
      clipLimit: profile.isLowContrast ? 2.4 : 1.85,
      blend: 0.32,
    });
    const { mean } = computeSauvolaSurface(data, w, h, sauvolaRadius, 0.16);

    const total = w * h;
    for (let p = 0; p < total; p++) {
      const i = p * 4;
      let lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const localDrop = mean[p] - lum;

      if (lum > 196 && localDrop < 9.5) {
        lum = lum + (255 - lum) * smoothstep(196, 226, lum);
      } else {
        const norm = Math.max(0, Math.min(1, (lum - 14) / 238));
        lum = Math.pow(norm, profile.isLowContrast ? 1.62 : 1.48) * 246;
      }

      const byte = clampByte(lum);
      data[i] = byte;
      data[i + 1] = byte;
      data[i + 2] = byte;
    }

    removeIsolatedSpeckles(data, w, h);
    applyDocumentDeblur(data, w, h, 0.42, 8);
    return;
  }

  if (filter === 'bw') {
    // === 5. BLACK & WHITE (CamScanner B&W — Sauvola Adaptive Thresholding) ===
    // Laser-sharp jet black text & thin table lines on spotless #FFFFFF paper (smooth anti-aliased edges!)
    removeShadowsInPlace(data, w, h, field, {
      mode: 'paper',
      strength: 1.0,
      targetWhite: 255,
    });
    applyFastBilateralDenoise(data, w, h, 18);
    const { mean, threshold } = computeSauvolaSurface(
      data,
      w,
      h,
      sauvolaRadius,
      profile.isLowContrast ? 0.14 : 0.19,
    );

    const total = w * h;
    for (let p = 0; p < total; p++) {
      const i = p * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const localDrop = mean[p] - lum;

      // Crisp CamScanner B&W ramp: pure 0..8 ink, spotless 255 paper, protects thin lines & faint text!
      const tLow = Math.max(65, threshold[p] - 24);
      const tHigh = Math.min(234, threshold[p] + 14);
      let val: number;
      if (localDrop > 13 && lum < tHigh + 12) {
        const t = smoothstep(tLow - 8, tHigh + 10, lum);
        val = clampByte(4 + t * 216);
      } else {
        const t = smoothstep(tLow, tHigh, lum);
        val = clampByte(4 + t * 251);
      }

      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
    }

    removeIsolatedSpeckles(data, w, h);
    applyDocumentDeblur(data, w, h, 0.3, 9);
    return;
  }

  // === 6. DOCUMENT CLEAR / AI BERSIH ('ai_clean' — CamScanner Pro White Flagship!) ===
  // Delivers CamScanner's iconic studio-white #FFFFFF background, jet-black laser-crisp ink,
  // zero yellow lamp cast, zero hand shadows, while keeping blue/red stamps, signatures & pencil vivid!
  removeShadowsInPlace(data, w, h, field, {
    mode: profile.isColoredDocument ? 'luminance' : 'paper',
    strength: 1.0,
    targetWhite: 255,
  });
  applyFastBilateralDenoise(data, w, h, 18);
  if (profile.isLowContrast) {
    applyClaheLuminance(data, w, h, { tilesX: 6, tilesY: 6, clipLimit: 2.3, blend: 0.34 });
  }

  const { mean, threshold } = computeSauvolaSurface(
    data,
    w,
    h,
    sauvolaRadius,
    profile.isLowContrast ? 0.13 : 0.16,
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

    // Protect thin pencil, table borders, faint photocopy text, signatures & stamps!
    const isProtectedDetail =
      lum < threshold[p] + 3 || localDrop > 9.5 || chroma >= 22;

    if (!isProtectedDetail && !profile.isColoredDocument && lum >= 180 && chroma < 38) {
      // Aggressive CamScanner background whitening -> pure spotless #FFFFFF paper!
      const whiteMix = smoothstep(180, 212, lum);
      r = r + (255 - r) * whiteMix;
      g = g + (255 - g) * whiteMix;
      b = b + (255 - b) * whiteMix;
    } else if (isProtectedDetail) {
      if (chroma >= 20) {
        // Colored wet stamps (blue/red/purple), pen signatures & logos: stay bright & vivid on snow-white paper!
        const norm = Math.max(0, Math.min(1, lum / 255));
        const targetLum = Math.pow(norm, 1.22) * 252;
        const scale = lum > 1 ? targetLum / lum : 0;
        r *= scale;
        g *= scale;
        b *= scale;
        const avg = (r + g + b) / 3;
        r = avg + (r - avg) * 1.45;
        g = avg + (g - avg) * 1.45;
        b = avg + (b - avg) * 1.45;
      } else {
        // Black/gray text, lines & photocopy ink: CamScanner laser-crisp jet-black punch!
        const norm = Math.max(0, Math.min(1, (lum - 14) / 236));
        const gamma = profile.isLowContrast ? 1.85 : 1.68;
        const targetLum = Math.pow(norm, gamma) * 240;
        const scale = lum > 1 ? targetLum / lum : 0;
        r *= scale;
        g *= scale;
        b *= scale;
        // Neutralize sensor color-fringing on black text for print-grade clarity
        const mono = 0.299 * r + 0.587 * g + 0.114 * b;
        r = r * 0.25 + mono * 0.75;
        g = g * 0.25 + mono * 0.75;
        b = b * 0.25 + mono * 0.75;
      }
    }

    data[i] = clampByte(r);
    data[i + 1] = clampByte(g);
    data[i + 2] = clampByte(b);
  }

  removeIsolatedSpeckles(data, w, h);
  applyDocumentDeblur(data, w, h, 0.54, 8);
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
