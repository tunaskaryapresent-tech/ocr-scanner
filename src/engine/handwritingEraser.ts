import type { HandwritingEraserMode } from '../types/ocr';
import { computeSauvolaSurface } from './imageEnhancement';
import { estimateIlluminationField, removeShadowsInPlace } from './shadowRemoval';

export interface EraserStats {
  erasedPixels: number;
  erasedPct: number;
}

/**
 * CamScanner-Grade Exam & Handwriting Eraser (Pure TypeScript CV):
 * - 'color_pen': Removes blue/red/green/purple ballpoint pen, teacher marks & colored highlighters
 *   using Illumination Normalization + Opponent-Color Hysteresis Seed-Growing while keeping printed
 *   black text & table borders 100% intact!
 * - 'all_marks': Also removes lighter graphite pencil strokes & hand-drawn marks using optical-density
 *   separation anchored against deep laser-printed ink cores.
 * - Replaces erased strokes with smooth local clean paper inpainting (no harsh blotches!).
 */
export function eraseHandwritingFromRgba(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  mode: HandwritingEraserMode,
): EraserStats {
  if (mode === 'off' || w < 16 || h < 16) {
    return { erasedPixels: 0, erasedPct: 0 };
  }

  const total = w * h;

  // Step 1: Neutralize uneven lighting & warm indoor yellow lamp cast first
  // so neutral white paper doesn't trigger false chromatic ink detection!
  const field = estimateIlluminationField(data, w, h);
  removeShadowsInPlace(data, w, h, field, {
    mode: 'paper',
    strength: 0.96,
    targetWhite: 255,
  });

  // Precompute luminance, chroma & deep black printed-text core anchor
  const lumArr = new Uint8Array(total);
  const chromaArr = new Uint8Array(total);
  const printedCore = new Uint8Array(total);
  const eraseMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
    const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
    const chroma = mx - mn;
    const lum = (r * 77 + g * 150 + b * 29) >> 8;

    lumArr[p] = lum;
    chromaArr[p] = chroma;

    // Deep neutral dark printed ink (laser/offset black letters & table lines)
    if (lum < 82 && chroma < 16) {
      printedCore[p] = 1;
      continue;
    }

    const sat = mx > 12 ? chroma / mx : 0;

    // Strong chromatic pen / highlighter / teacher-mark seed detection:
    // Covers dark blue ballpoint, red ink, green/purple pen, and yellow/pink/cyan highlighters
    // while strictly ignoring neutral gray pencil or slightly cool-tinted printed diagrams!
    const isBluePen = b - r >= 32 && b - g >= 12 && sat >= 0.2 && lum < 236;
    const isRedPen = r - b >= 34 && r - g >= 18 && sat >= 0.22 && lum < 240;
    const isGreenPen = g - r >= 26 && g - b >= 16 && sat >= 0.2 && lum < 240;
    const isPurplePen = r - g >= 24 && b - g >= 24 && sat >= 0.2 && lum < 232;
    const isHighlighter = chroma >= 36 && sat >= 0.2 && lum >= 135;
    const isGeneralColorInk = chroma >= 34 && sat >= 0.24 && lum < 242;

    if (
      isBluePen ||
      isRedPen ||
      isGreenPen ||
      isPurplePen ||
      isHighlighter ||
      isGeneralColorInk
    ) {
      eraseMask[p] = 1;
      queue[tail++] = p;
    }
  }

  // Step 2: Hysteresis BFS fringe absorption for anti-aliased pen edges
  // Absorbs soft colored halos around pen strokes while STOPPING at black printed cores!
  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % w;
    const cy = (cur - cx) / w;

    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      const nRow = ny * w;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        if (nx < 0 || nx >= w) continue;
        const nIdx = nRow + nx;
        if (eraseMask[nIdx] || printedCore[nIdx]) continue;

        const nChroma = chromaArr[nIdx];
        const nLum = lumArr[nIdx];
        // Weak chromatic fringe or light anti-aliased transition next to colored stroke
        if (nChroma >= 10 && nLum >= 78 && nLum <= 248) {
          eraseMask[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      }
    }
  }

  // Step 3: Optional Graphite Pencil & Light Scribble Removal ('all_marks')
  if (mode === 'all_marks') {
    // Dilate printedCore by 1px so black printed letter anti-aliased fringes are strictly protected!
    const protectedPrint = new Uint8Array(total);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const p = row + x;
        if (
          printedCore[p] ||
          printedCore[p - 1] ||
          printedCore[p + 1] ||
          printedCore[p - w] ||
          printedCore[p + w] ||
          printedCore[p - w - 1] ||
          printedCore[p - w + 1] ||
          printedCore[p + w - 1] ||
          printedCore[p + w + 1]
        ) {
          protectedPrint[p] = 1;
        }
      }
    }

    const radius = Math.max(11, Math.min(20, Math.round(Math.min(w, h) * 0.016)));
    const { mean } = computeSauvolaSurface(data, w, h, radius, 0.16);

    for (let p = 0; p < total; p++) {
      if (eraseMask[p] || protectedPrint[p]) continue;
      const lum = lumArr[p];
      const localDrop = mean[p] - lum;
      // Graphite pencil & light hand circles sit distinctly lighter (lum 108..232) than laser black print
      if (lum >= 108 && lum <= 232 && localDrop >= 9) {
        eraseMask[p] = 1;
      }
    }
  }

  // Step 4: 1-pixel fringe cleanup dilation (strictly avoiding black printed ink!)
  const finalMask = new Uint8Array(eraseMask);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const p = row + x;
      if (finalMask[p] || printedCore[p] || lumArr[p] < 92) continue;
      if (
        eraseMask[p - 1] ||
        eraseMask[p + 1] ||
        eraseMask[p - w] ||
        eraseMask[p + w]
      ) {
        finalMask[p] = 1;
      }
    }
  }

  // Step 5: Seamless Local-Paper Inpainting
  const srcSnap = new Uint8ClampedArray(data);
  let erasedPixels = 0;
  const ringOffsets = [
    [-4, 0], [4, 0], [0, -4], [0, 4],
    [-3, -3], [3, -3], [-3, 3], [3, 3],
    [-6, 0], [6, 0], [0, -6], [0, 6],
  ];

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const p = row + x;
      if (!finalMask[p]) continue;
      erasedPixels++;

      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;

      for (let k = 0; k < ringOffsets.length; k++) {
        const nx = x + ringOffsets[k][0];
        const ny = y + ringOffsets[k][1];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const np = ny * w + nx;
        if (finalMask[np] || printedCore[np]) continue;
        // Sample only clean bright paper pixels around the erased mark
        if (lumArr[np] >= 185 && chromaArr[np] < 24) {
          const ni = np * 4;
          sr += srcSnap[ni];
          sg += srcSnap[ni + 1];
          sb += srcSnap[ni + 2];
          count++;
        }
      }

      const i = p * 4;
      if (count >= 2) {
        data[i] = Math.round(sr / count);
        data[i + 1] = Math.round(sg / count);
        data[i + 2] = Math.round(sb / count);
      } else {
        // Fallback to clean studio white paper when surrounded by dense marker/pen
        data[i] = 252;
        data[i + 1] = 252;
        data[i + 2] = 252;
      }
    }
  }

  return {
    erasedPixels,
    erasedPct: Math.round((erasedPixels / Math.max(1, total)) * 10000) / 100,
  };
}

/** Canvas wrapper applying CamScanner-grade Exam / Handwriting Eraser cleanly in place */
export function applyHandwritingEraserToCanvas(
  canvas: HTMLCanvasElement,
  mode: HandwritingEraserMode,
): HTMLCanvasElement {
  if (mode === 'off') return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  eraseHandwritingFromRgba(imgData.data, canvas.width, canvas.height, mode);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}
