import type { DocumentQuad } from '../types/ocr';

const CHECK_SIZE = 500;
/** Share of the page size around the crop where shadows and paper edges are expected */
const EDGE = 0.03;
const MIN_CONTRAST = 60;
const MAX_CONTENT = 0.002;

/**
 * For pages from a scanner, where the paper usually fills the picture. Cropping is right when only
 * empty background is cut off, such as around an ID card or a black border. It is wrong when text
 * would be cut off, which happens when a photo printed on the page is taken for the document.
 */
export function cropLosesContent(img: HTMLImageElement, quad: DocumentQuad): boolean {
  const scale = Math.min(1, CHECK_SIZE / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);

  const isOutside = (x: number, y: number) =>
    quad.some((a, i) => {
      const b = quad[(i + 1) % quad.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      // Corners run clockwise, so points beyond an edge have a negative distance
      return (dx * (y - a.y) - dy * (x - a.x)) / (Math.hypot(dx, dy) || 1) < -EDGE;
    });

  const histogram = new Uint32Array(256);
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const fx = (x + 0.5) / width;
      const fy = (y + 0.5) / height;
      if (fx < EDGE || fx > 1 - EDGE || fy < EDGE || fy > 1 - EDGE || !isOutside(fx, fy)) continue;
      const i = (y * width + x) * 4;
      histogram[Math.round(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114)]++;
      total++;
    }
  }
  if (total === 0) return false;

  let background = 0;
  for (let seen = histogram[0]; seen < total / 2; ) seen += histogram[++background];
  let content = 0;
  histogram.forEach((count, value) => {
    if (Math.abs(value - background) > MIN_CONTRAST) content += count;
  });
  return content / total > MAX_CONTENT;
}
