import type { DocumentQuad, Point2D } from '../types/ocr';

export interface NeuralGuess {
  /** Rough corners in 0..1 coordinates of the photo, accurate to a few percent */
  quads: DocumentQuad[];
  /** Probability that there is a document in the photo */
  score: number;
}

function getMlAssetBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
    return `${window.location.origin}/ml-scanner/`;
  }
  return '/ml-scanner/';
}

interface DetectorFiles {
  scanic: typeof import('scanic');
  modelBytes: Uint8Array;
  wasmUrl: string;
  runtimeUrl: string;
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** Downloads a file completely, trying again when the connection drops or stalls */
export async function downloadMlFile(name: string): Promise<ArrayBuffer> {
  for (let attempt = 1; ; attempt++) {
    const stalled = new AbortController();
    let timer = 0;
    // Slow is fine, as long as something keeps coming in
    const alive = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => stalled.abort(), 30000);
    };
    try {
      alive();
      const res = await fetch(`${getMlAssetBaseUrl()}${name}`, { signal: stalled.signal });
      if (!res.ok || !res.body) throw new Error(`${name}: HTTP ${res.status}`);
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        alive();
      }
      return await new Blob(chunks).arrayBuffer();
    } catch (err) {
      if (attempt >= 4 || !navigator.onLine) throw err;
      await wait(500 * 2 ** attempt);
    } finally {
      window.clearTimeout(timer);
    }
  }
}

let filesPromise: Promise<DetectorFiles> | null = null;

/**
 * Downloads the network and its runtime (3.4 MB). They are handed over from memory, because the runtime stays
 * broken until the page is reloaded once it fails to download a file by itself.
 */
export function downloadNeuralDocumentDetector(): Promise<DetectorFiles> {
  filesPromise ??= Promise.all([
    import('scanic'),
    downloadMlFile('doccornernet_lean.ort'),
    downloadMlFile('ort-wasm-simd-threaded.wasm'),
    downloadMlFile('ort-wasm-simd-threaded.mjs'),
  ])
    .then(([scanic, model, wasm, runtime]) => ({
      scanic,
      modelBytes: new Uint8Array(model),
      wasmUrl: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })),
      runtimeUrl: URL.createObjectURL(new Blob([runtime], { type: 'text/javascript' })),
    }))
    .catch((err) => {
      // The next photo tries again
      filesPromise = null;
      throw err;
    });
  return filesPromise;
}

async function runNetwork(canvas: HTMLCanvasElement) {
  const { scanic, modelBytes, wasmUrl, runtimeUrl } = await downloadNeuralDocumentDetector();
  return scanic.scanDocument(canvas, {
    mode: 'detect',
    detector: 'ml',
    ml: {
      modelBytes,
      // Passed on as is to ONNX Runtime, which also takes one address per file
      wasmPaths: { wasm: wasmUrl, mjs: runtimeUrl } as unknown as string,
      numThreads: 1,
      minScore: 0,
    },
  });
}

let prewarmPromise: Promise<void> | null = null;

/** Starts the network in the background, so that the first photo does not have to wait for it */
export function prewarmNeuralDocumentDetector(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  prewarmPromise ??= (async () => {
    try {
      const tiny = document.createElement('canvas');
      tiny.width = 64;
      tiny.height = 64;
      const ctx = tiny.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 64, 64);
      }
      await runNetwork(tiny);
    } catch {
      prewarmPromise = null;
    }
  })();
  return prewarmPromise;
}

/** How long a photo waits for the network. After that its edges are searched without it. */
const NETWORK_WAIT_MS = 10000;

async function isNetworkReady(): Promise<boolean> {
  const giveUp = wait(NETWORK_WAIT_MS).then(() => false);
  return Promise.race([prewarmNeuralDocumentDetector().then(() => prewarmPromise !== null), giveUp]);
}

/**
 * Builds a shadow-lifted (gamma = 0.52) copy of a canvas so DocCornerNet accurately locks onto
 * corners hidden under heavy shadows or dim indoor lighting.
 */
function buildShadowLiftedCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return src;
  ctx.drawImage(src, 0, 0);
  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = Math.min(255, Math.round(Math.pow(v / 255, 0.52) * 255));
  }
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]];
    d[i + 1] = lut[d[i + 1]];
    d[i + 2] = lut[d[i + 2]];
  }
  ctx.putImageData(imgData, 0, 0);
  return out;
}

interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const WHOLE_PHOTO: Region = { x0: 0, y0: 0, x1: 1, y1: 1 };

/** Box around the corners, widened by `margin` of its size and kept inside the photo */
export function regionAround(points: Point2D[], margin: number): Region {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const mx = (x1 - x0) * margin;
  const my = (y1 - y0) * margin;
  return {
    x0: Math.max(0, x0 - mx),
    y0: Math.max(0, y0 - my),
    x1: Math.min(1, x1 + mx),
    y1: Math.min(1, y1 + my),
  };
}

/** Copies part of the photo to a canvas whose long side is `size` */
export function cutRegion(source: HTMLCanvasElement, region: Region, size: number): HTMLCanvasElement {
  const sw = (region.x1 - region.x0) * source.width;
  const sh = (region.y1 - region.y0) * source.height;
  const scale = size / Math.max(sw, sh, 1);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(sw * scale));
  out.height = Math.max(1, Math.round(sh * scale));
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    source,
    region.x0 * source.width,
    region.y0 * source.height,
    sw,
    sh,
    0,
    0,
    out.width,
    out.height,
  );
  return out;
}

async function askNetwork(
  canvas: HTMLCanvasElement,
  region: Region,
): Promise<{ quad: DocumentQuad; score: number } | null> {
  const res = await runNetwork(canvas);
  const c = res.corners;
  if (!c) return null;
  const quad = [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft].map((p) => ({
    x: region.x0 + (p.x / canvas.width) * (region.x1 - region.x0),
    y: region.y0 + (p.y / canvas.height) * (region.y1 - region.y0),
  })) as DocumentQuad;
  if (quad.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  return { quad, score: res.score ?? 0 };
}

/**
 * Parts of the photo to look at when nothing was found in the whole. A sheet held up to a webcam is small in a
 * wide, busy picture, and a wide picture is also squeezed when it is made square for the network.
 */
function closerLooks(aspect: number): Region[] {
  const middle = { x0: 0.15, y0: 0.15, x1: 0.85, y1: 0.85 };
  if (aspect > 1.15) {
    const span = 1 / aspect;
    return [0, (1 - span) / 2, 1 - span]
      .map((x0): Region => ({ x0, y0: 0, x1: x0 + span, y1: 1 }))
      .concat(middle);
  }
  if (aspect < 0.87) {
    return [0, (1 - aspect) / 2, 1 - aspect]
      .map((y0): Region => ({ x0: 0, y0, x1: 1, y1: y0 + aspect }))
      .concat(middle);
  }
  return [
    middle,
    { x0: 0, y0: 0, x1: 0.7, y1: 0.7 },
    { x0: 0.3, y0: 0, x1: 1, y1: 0.7 },
    { x0: 0, y0: 0.3, x1: 0.7, y1: 1 },
    { x0: 0.3, y0: 0.3, x1: 1, y1: 1 },
  ];
}

export const PRESENT = 0.5;
const POSSIBLE = 0.02;

/**
 * Asks DocCornerNet whether there is a document and roughly where. The network sees the photo at 224x224,
 * so it is asked again on the part around its first answer, where the sheet is larger.
 * Returns null when there is no document in the photo, and 'unavailable' when the network could not be used.
 */
export async function locateDocumentNeural(
  source: HTMLCanvasElement,
): Promise<NeuralGuess | null | 'unavailable'> {
  try {
    if (!(await isNetworkReady())) return 'unavailable';
    let first = await askNetwork(cutRegion(source, WHOLE_PHOTO, 640), WHOLE_PHOTO);
    if (!first || first.score < PRESENT) {
      const lifted = await askNetwork(
        buildShadowLiftedCanvas(cutRegion(source, WHOLE_PHOTO, 640)),
        WHOLE_PHOTO,
      );
      if (lifted && lifted.score > (first?.score ?? 0)) first = lifted;
    }
    if (!first || first.score < PRESENT) {
      for (const region of closerLooks(source.width / source.height)) {
        const part = await askNetwork(cutRegion(source, region, 640), region);
        if (part && part.score > (first?.score ?? 0)) first = part;
      }
    }
    if (!first || first.score < POSSIBLE) return null;

    const quads = [first.quad];
    for (const margin of [0.15, 0.3]) {
      const region = regionAround(first.quad, margin);
      const closer = await askNetwork(cutRegion(source, region, 640), region);
      if (closer && closer.score > PRESENT) quads.push(closer.quad);
    }
    return { quads, score: first.score };
  } catch {
    return 'unavailable';
  }
}
