import type { DocumentQuad } from '../types/ocr';
import { createCanvas, photoSize, type PhotoSource } from './canvas';

const CHECK_SIZE = 500;
/** Share of the page size around the crop where shadows and paper edges are expected */
const EDGE = 0.03;
const MIN_CONTRAST = 60;
const MAX_CONTENT = 0.002;
const DARK = 70;
/** A border is never perfectly black, because of dust and noise */
const DARK_SHARE = 0.85;
const MAX_BORDER = 0.35;

function readLuminance(img: PhotoSource) {
  const size = photoSize(img);
  const scale = Math.min(1, CHECK_SIZE / Math.max(size.width, size.height));
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const luminance = new Uint8Array(width * height);
  for (let i = 0; i < luminance.length; i++) {
    luminance[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
  }
  return { width, height, luminance };
}

/**
 * For pages from a scanner, where the paper usually fills the picture. Cropping is right when only
 * empty background is cut off, such as around an ID card or a black border. It is wrong when text
 * would be cut off, which happens when a photo printed on the page is taken for the document.
 */
export function cropLosesContent(img: PhotoSource, quad: DocumentQuad): boolean {
  const page = readLuminance(img);
  if (!page) return false;
  const { width, height, luminance } = page;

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
      histogram[luminance[y * width + x]]++;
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

/**
 * Many feeders scan against a black plate, which shows as black bars beside paper smaller than the
 * chosen size. Returns the paper without those bars, or null if there are none.
 */
export function cropDarkBorder(img: PhotoSource): DocumentQuad | null {
  const page = readLuminance(img);
  if (!page) return null;
  const { width, height, luminance } = page;

  const isDarkLine = (start: number, step: number, length: number) => {
    let dark = 0;
    for (let i = 0; i < length; i++) if (luminance[start + i * step] < DARK) dark++;
    return dark >= length * DARK_SHARE;
  };
  const isDarkColumn = (x: number) => isDarkLine(x, width, height);
  const isDarkRow = (y: number) => isDarkLine(y * width, 1, width);
  const countBorder = (isDark: (i: number) => boolean, size: number, fromEnd: boolean) => {
    let lines = 0;
    while (lines < size && isDark(fromEnd ? size - 1 - lines : lines)) lines++;
    // One more line, because the edge of the paper lies inside the last one. Longer is a dark page.
    return lines === 0 || lines > size * MAX_BORDER ? 0 : (lines + 1) / size;
  };

  const left = countBorder(isDarkColumn, width, false);
  const right = 1 - countBorder(isDarkColumn, width, true);
  const top = countBorder(isDarkRow, height, false);
  const bottom = 1 - countBorder(isDarkRow, height, true);
  if (left === 0 && top === 0 && right === 1 && bottom === 1) return null;
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}
