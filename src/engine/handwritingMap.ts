import { downloadModel, runModel } from './onDeviceModel';

/**
 * Tells handwriting and print apart, pixel by pixel. Both are answered separately, because a pen stroke
 * across a printed letter is both at once.
 */
export interface HandwritingMap {
  w: number;
  h: number;
  /** 0..255, how sure the network is that a pen, pencil or marker touched this pixel */
  hand: Uint8Array;
  /** 0..255, how sure the network is that something printed is here, also underneath a stroke */
  print: Uint8Array;
}

const MODEL_FILE = 'handwriting-v1.ort';
/** The network was trained on pages of about this size, where a stroke is 2 to 4 pixels wide */
const MAP_LONG_SIDE = 1536;
/** Larger pieces are faster, smaller ones need less memory */
const PIECE_SIZE = 768;
/** Extra surroundings for each piece, because the network judges a stroke by what is next to it */
const MARGIN = 48;
const STEP = 32;

export function downloadHandwritingModel(): void {
  downloadModel(MODEL_FILE).catch(() => undefined);
}

function drawScaled(source: HTMLCanvasElement, w: number, h: number): ImageData {
  let from = source;
  // Halving first keeps thin strokes that a single large step would skip
  while (from.width > w * 2) {
    const half = document.createElement('canvas');
    half.width = Math.ceil(from.width / 2);
    half.height = Math.ceil(from.height / 2);
    half.getContext('2d')?.drawImage(from, 0, 0, half.width, half.height);
    from = half;
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(from, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/** Splits a side into equal pieces, each with a margin where the page continues */
function splitSide(length: number): { from: number; to: number; start: number; size: number }[] {
  const count = Math.max(1, Math.ceil(length / PIECE_SIZE));
  return Array.from({ length: count }, (_, i) => {
    const from = Math.round((length * i) / count);
    const to = Math.round((length * (i + 1)) / count);
    const start = Math.max(0, from - MARGIN);
    const end = Math.min(length, to + MARGIN);
    return { from, to, start, size: Math.ceil((end - start) / STEP) * STEP };
  });
}

/** Runs the network over a cropped page */
export async function computeHandwritingMap(page: HTMLCanvasElement): Promise<HandwritingMap> {
  const scale = MAP_LONG_SIDE / Math.max(page.width, page.height);
  const w = Math.max(1, Math.round(page.width * scale));
  const h = Math.max(1, Math.round(page.height * scale));
  const { data } = drawScaled(page, w, h);
  const hand = new Uint8Array(w * h);
  const print = new Uint8Array(w * h);

  for (const row of splitSide(h)) {
    for (const col of splitSide(w)) {
      const area = row.size * col.size;
      const input = new Float32Array(area * 3);
      for (let y = 0; y < row.size; y++) {
        // Past the page the last row and column go on, so that no edge appears there
        const from = Math.min(h - 1, row.start + y) * w;
        for (let x = 0; x < col.size; x++) {
          const i = (from + Math.min(w - 1, col.start + x)) * 4;
          const p = y * col.size + x;
          input[p] = data[i] / 255;
          input[area + p] = data[i + 1] / 255;
          input[area * 2 + p] = data[i + 2] / 255;
        }
      }
      const out = await runModel(MODEL_FILE, input, [1, 3, row.size, col.size]);
      // Half the size with 8 channels: 2 x 2 pixels of handwriting, then 2 x 2 pixels of print
      const [, , outH, outW] = out.dims;
      const plane = outH * outW;
      for (let y = row.from; y < row.to; y++) {
        const oy = y - row.start;
        for (let x = col.from; x < col.to; x++) {
          const ox = x - col.start;
          const at = (oy >> 1) * outW + (ox >> 1) + ((oy & 1) * 2 + (ox & 1)) * plane;
          hand[y * w + x] = out.data[at] * 255;
          print[y * w + x] = out.data[at + 4 * plane] * 255;
        }
      }
    }
  }
  return { w, h, hand, print };
}
