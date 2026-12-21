import type { PreprocessOptions } from '../types/ocr';

export function loadImageFromSource(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar. Pastikan format file valid.'));
    img.src = src;
  });
}

function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

/** Computes Otsu's optimal binary threshold from a 256-bin grayscale histogram. */
function computeOtsuThreshold(histogram: Uint32Array, totalPixels: number): number {
  let sumAll = 0;
  for (let i = 0; i < 256; i++) {
    sumAll += i * histogram[i];
  }

  let sumBackground = 0;
  let weightBackground = 0;
  let maxVariance = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    weightBackground += histogram[t];
    if (weightBackground === 0) continue;

    const weightForeground = totalPixels - weightBackground;
    if (weightForeground === 0) break;

    sumBackground += t * histogram[t];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sumAll - sumBackground) / weightForeground;
    const diff = meanBackground - meanForeground;
    const variance = weightBackground * weightForeground * diff * diff;

    if (variance > maxVariance) {
      maxVariance = variance;
      threshold = t;
    }
  }

  return threshold;
}

/**
 * Renders the rotated, optionally cropped, and filtered image onto an offscreen canvas.
 * Keeps output bounded to `maxDimension` for fast, low-memory browser OCR.
 */
export function renderPreprocessedCanvas(
  img: HTMLImageElement,
  options: PreprocessOptions,
  maxDimension = 2200,
): HTMLCanvasElement {
  const { rotation, crop, filter, contrast } = options;
  const swapped = rotation === 90 || rotation === 270;
  const rotatedW = swapped ? img.naturalHeight : img.naturalWidth;
  const rotatedH = swapped ? img.naturalWidth : img.naturalHeight;

  // Step 1: Rotate full image onto intermediate canvas (scaled to keep memory light)
  const preScale = Math.min(1, maxDimension / Math.max(rotatedW, rotatedH));
  const fullW = Math.max(1, Math.round(rotatedW * preScale));
  const fullH = Math.max(1, Math.round(rotatedH * preScale));

  const rotatedCanvas = document.createElement('canvas');
  rotatedCanvas.width = fullW;
  rotatedCanvas.height = fullH;
  const rCtx = rotatedCanvas.getContext('2d', { willReadFrequently: true });
  if (!rCtx) throw new Error('Browser tidak mendukung Canvas 2D.');

  rCtx.imageSmoothingEnabled = true;
  rCtx.imageSmoothingQuality = 'high';
  rCtx.translate(fullW / 2, fullH / 2);
  rCtx.rotate((rotation * Math.PI) / 180);

  const drawW = swapped ? fullH : fullW;
  const drawH = swapped ? fullW : fullH;
  rCtx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);

  // Step 2: Apply crop if specified
  let outCanvas = rotatedCanvas;
  if (crop && crop.width > 0.02 && crop.height > 0.02) {
    const sx = Math.max(0, Math.round(crop.x * fullW));
    const sy = Math.max(0, Math.round(crop.y * fullH));
    const sw = Math.max(1, Math.min(fullW - sx, Math.round(crop.width * fullW)));
    const sh = Math.max(1, Math.min(fullH - sy, Math.round(crop.height * fullH)));

    outCanvas = document.createElement('canvas');
    outCanvas.width = sw;
    outCanvas.height = sh;
    const cCtx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (!cCtx) throw new Error('Gagal membuat canvas crop.');
    cCtx.drawImage(rotatedCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  }

  // Step 3: Apply lightweight pixel preprocessing
  if (filter === 'original' && contrast === 0) {
    return outCanvas;
  }

  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return outCanvas;

  const imageData = ctx.getImageData(0, 0, outCanvas.width, outCanvas.height);
  const data = imageData.data;
  const totalPixels = outCanvas.width * outCanvas.height;

  // Contrast factor formula: [-100..100]
  const cVal = contrast * 2.1;
  const factor = (259 * (cVal + 255)) / (255 * (259 - cVal));

  if (filter === 'original') {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = clampByte(factor * (data[i] - 128) + 128);
      data[i + 1] = clampByte(factor * (data[i + 1] - 128) + 128);
      data[i + 2] = clampByte(factor * (data[i + 2] - 128) + 128);
    }
  } else if (filter === 'grayscale' || filter === 'invert') {
    const isInvert = filter === 'invert';
    for (let i = 0; i < data.length; i += 4) {
      let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (isInvert) gray = 255 - gray;
      const adjusted = clampByte(factor * (gray - 128) + 128);
      data[i] = adjusted;
      data[i + 1] = adjusted;
      data[i + 2] = adjusted;
    }
  } else if (filter === 'document') {
    const grayBuffer = new Uint8Array(totalPixels);
    const histogram = new Uint32Array(256);

    for (let p = 0, i = 0; p < totalPixels; p++, i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const adjusted = clampByte(Math.round(factor * (gray - 128) + 128));
      grayBuffer[p] = adjusted;
      histogram[adjusted]++;
    }

    const threshold = computeOtsuThreshold(histogram, totalPixels);

    for (let p = 0, i = 0; p < totalPixels; p++, i += 4) {
      const val = grayBuffer[p] >= threshold ? 255 : 0;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return outCanvas;
}

export function createThumbnailDataUrl(sourceCanvas: HTMLCanvasElement, maxSize = 120): string {
  const scale = Math.min(1, maxSize / Math.max(sourceCanvas.width, sourceCanvas.height));
  const w = Math.max(1, Math.round(sourceCanvas.width * scale));
  const h = Math.max(1, Math.round(sourceCanvas.height * scale));

  const thumb = document.createElement('canvas');
  thumb.width = w;
  thumb.height = h;
  const ctx = thumb.getContext('2d');
  if (!ctx) return '';

  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  return thumb.toDataURL('image/jpeg', 0.65);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
