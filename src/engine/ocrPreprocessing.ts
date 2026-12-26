import {
  applyClaheLuminance,
  applyDocumentDeblur,
  applyFastBilateralDenoise,
  removeIsolatedSpeckles,
} from './imageEnhancement';
import {
  applyFineDeskewCanvas,
  estimateFineDeskewAngle,
} from './perspectiveCorrection';
import {
  analyzeDocumentProfile,
  estimateIlluminationField,
  removeShadowsInPlace,
  type DocumentImageProfile,
} from './shadowRemoval';

export interface OcrPreprocessOutput {
  canvas: HTMLCanvasElement;
  /** The same page with its own light and colours, before any clean-up */
  photo: HTMLCanvasElement;
  pad: number;
  contentW: number;
  contentH: number;
  deskewAngle: number;
  profile: DocumentImageProfile;
}

/**
 * Dedicated 8-Stage OCR Preprocessing Pipeline:
 * 1. Projection-Profile Micro-Deskew (straightens mildly tilted text lines)
 * 2. Resolution Optimization (upscales small text to ~300 DPI equivalent so glyph height >= 30px)
 * 3. Document Profile Analysis (colored doc vs shadowed vs faded photocopy)
 * 4. Color-Safe Shadow Removal (uses luminance mode on colored documents so colored text is NEVER lost!)
 * 5. Edge-Preserving Bilateral Denoising (clears camera grain without softening small fonts)
 * 6. Adaptive Luminance CLAHE (boosts faint photocopy & low-light characters)
 * 7. Adaptive Document Sharpening / Deblurring
 * 8. 36px Pure-White Quiet-Zone Border Padding (prevents edge glyph truncation in Tesseract/ML Kit)
 *
 * Notice: NEVER blindly applies harsh Black & White binarization before OCR!
 */
export function preprocessCanvasForOcr(sourceCanvas: HTMLCanvasElement): OcrPreprocessOutput {
  // Stage 1: Fine deskew on cropped sheet
  const deskewAngle = estimateFineDeskewAngle(sourceCanvas);
  const leveled =
    Math.abs(deskewAngle) >= 0.3 ? applyFineDeskewCanvas(sourceCanvas, deskewAngle) : sourceCanvas;

  // Stage 2: Optimal 300 DPI resolution scaling + white quiet-zone padding
  const pad = 36;
  const maxDim = Math.max(leveled.width, leveled.height);
  const scale =
    maxDim < 1850
      ? Math.min(2.25, 2100 / Math.max(1, maxDim))
      : maxDim > 2600
        ? 2600 / maxDim
        : 1;
  const contentW = Math.max(1, Math.round(leveled.width * scale));
  const contentH = Math.max(1, Math.round(leveled.height * scale));

  const out = document.createElement('canvas');
  out.width = contentW + pad * 2;
  out.height = contentH + pad * 2;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      canvas: leveled,
      photo: leveled,
      pad: 0,
      contentW: leveled.width,
      contentH: leveled.height,
      deskewAngle,
      profile: {
        isColoredDocument: false,
        hasHeavyShadow: false,
        isLowContrast: false,
        meanPaperLum: 230,
        meanPaperChroma: 5,
        shadowSpan: 0,
      },
    };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(leveled, pad, pad, contentW, contentH);
  const photo = document.createElement('canvas');
  photo.width = out.width;
  photo.height = out.height;
  photo.getContext('2d')?.drawImage(out, 0, 0);

  // Stage 3-7: Adaptive document-type-aware image cleanup directly on content area
  const imgData = ctx.getImageData(pad, pad, contentW, contentH);
  const d = imgData.data;

  const field = estimateIlluminationField(d, contentW, contentH);
  const profile = analyzeDocumentProfile(d, contentW, contentH, field);

  // Color-safe shadow removal (never washes out colored text/headers on colored documents!)
  removeShadowsInPlace(d, contentW, contentH, field, {
    mode: profile.isColoredDocument ? 'luminance' : 'paper',
    strength: profile.hasHeavyShadow ? 0.9 : 0.72,
    targetWhite: 252,
  });

  // Gentle edge-preserving denoise to suppress JPEG/ISO noise while keeping thin letters intact
  applyFastBilateralDenoise(d, contentW, contentH, 16);

  // Adaptive local contrast enhancement (CLAHE) — stronger on low-contrast photocopies & dim scans
  applyClaheLuminance(d, contentW, contentH, {
    tilesX: 6,
    tilesY: 6,
    clipLimit: profile.isLowContrast ? 2.5 : 1.7,
    blend: profile.isLowContrast ? 0.48 : 0.25,
  });

  // Clean isolated 1px speckles & apply precision sharpening
  removeIsolatedSpeckles(d, contentW, contentH);
  applyDocumentDeblur(d, contentW, contentH, profile.isLowContrast ? 0.45 : 0.34, 8);

  ctx.putImageData(imgData, pad, pad);

  return {
    canvas: out,
    photo,
    pad,
    contentW,
    contentH,
    deskewAngle,
    profile,
  };
}

/** Utility to rotate an HTMLCanvasElement by 90/180/270 degrees for automatic orientation retry */
export function rotateCanvasByQuarterTurns(
  src: HTMLCanvasElement,
  degrees: 90 | 180 | 270,
): HTMLCanvasElement {
  const swapped = degrees === 90 || degrees === 270;
  const out = document.createElement('canvas');
  out.width = swapped ? src.height : src.width;
  out.height = swapped ? src.width : src.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return src;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}

/**
 * Turns paper texture into plain white and ink into solid black for Tesseract, which otherwise reads
 * camera noise as letters. The transition stays gradual so that thin strokes and commas survive.
 */
export function flattenPaperForTesseract(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return src;
  ctx.drawImage(src, 0, 0);
  const image = ctx.getImageData(0, 0, out.width, out.height);
  const d = image.data;
  const black = 60;
  const white = 208;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const v = Math.max(0, Math.min(255, ((lum - black) * 255) / (white - black)));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(image, 0, 0);
  return out;
}
