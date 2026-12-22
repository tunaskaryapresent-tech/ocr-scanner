/**
 * Lightweight Real-Time Camera Focus & Motion Analyzer (Smart Auto-Shutter + Anti-Blur).
 * Runs on a tiny 160x120 central ROI (<1.5ms/tick) with ZERO main-thread camera lag:
 * 1. Discrete 2D Laplacian Variance — rejects out-of-focus / blurry frames
 * 2. Frame-to-Frame Mean Absolute Difference (MAD) — rejects shaky hand motion & detects page turns
 * 3. Contrast Energy Gate — ensures camera is pointed at an actual document (not dark lens / blank wall)
 */

export interface FrameFocusMetrics {
  /** Laplacian variance sharpness score (typical crisp text doc: 60..600+, blurry: <30) */
  sharpness: number;
  /** Frame-to-frame luma Mean Absolute Difference (steady hand: <4.8, moving/page turn: >10) */
  motion: number;
  /** True when frame is focused & contains document contrast */
  isSharp: boolean;
  /** True when hand is steady enough for blur-free capture */
  isSteady: boolean;
  /** True when camera sees significant motion (e.g. turning to next page in Batch mode) */
  isPageTurned: boolean;
}

const ROI_W = 160;
const ROI_H = 120;

export function analyzeVideoFrameFocusAndMotion(
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement,
  prevLuma: Uint8Array | null,
): { metrics: FrameFocusMetrics; nextLuma: Uint8Array } | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  if (scratchCanvas.width !== ROI_W) scratchCanvas.width = ROI_W;
  if (scratchCanvas.height !== ROI_H) scratchCanvas.height = ROI_H;
  const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  // Crop central 68% ROI where the document text resides
  const sx = Math.round(vw * 0.16);
  const sy = Math.round(vh * 0.16);
  const sw = Math.max(32, Math.round(vw * 0.68));
  const sh = Math.max(32, Math.round(vh * 0.68));
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, ROI_W, ROI_H);

  const rgba = ctx.getImageData(0, 0, ROI_W, ROI_H).data;
  const total = ROI_W * ROI_H;
  const luma = new Uint8Array(total);

  let lumSum = 0;
  let lumSqSum = 0;
  let motionSum = 0;
  const hasPrev = prevLuma !== null && prevLuma.length === total;

  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const y = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
    luma[p] = y;
    lumSum += y;
    lumSqSum += y * y;
    if (hasPrev) {
      const diff = y - prevLuma[p];
      motionSum += diff < 0 ? -diff : diff;
    }
  }

  const meanLum = lumSum / total;
  const lumStd = Math.sqrt(Math.max(0, lumSqSum / total - meanLum * meanLum));
  const motion = hasPrev ? motionSum / total : 99;

  // Compute discrete 2D Laplacian variance across interior pixels (true optical focus sharpness)
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < ROI_H - 1; y++) {
    const row = y * ROI_W;
    for (let x = 1; x < ROI_W - 1; x++) {
      const p = row + x;
      const lap =
        luma[p] * 4 -
        luma[p - 1] -
        luma[p + 1] -
        luma[p - ROI_W] -
        luma[p + ROI_W];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;
    }
  }

  const lapMean = lapSum / Math.max(1, lapCount);
  const sharpness = Math.max(0, lapSqSum / Math.max(1, lapCount) - lapMean * lapMean);

  // Require real visual content (not pitch black or uniform ceiling/wall) + crisp focus!
  const hasDocumentContent = meanLum >= 35 && lumStd >= 14;
  const isSharp = hasDocumentContent && sharpness >= 36;
  const isSteady = hasPrev && motion <= 5.2;
  const isPageTurned = hasPrev && motion >= 11.5;

  return {
    metrics: {
      sharpness: Math.round(sharpness),
      motion: Math.round(motion * 10) / 10,
      isSharp,
      isSteady,
      isPageTurned,
    },
    nextLuma: luma,
  };
}
