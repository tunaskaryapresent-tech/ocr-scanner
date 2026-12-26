import type { ModelReply, ModelRequest } from './onDeviceModel.worker';

export interface ModelOutput {
  data: Float32Array;
  dims: number[];
}

interface Waiting {
  resolve: (output: ModelOutput) => void;
  reject: (err: Error) => void;
}

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, Waiting>();
const loaded = new Set<string>();
const downloads = new Map<string, Promise<ArrayBuffer>>();

function stopWorker(reason: string): void {
  worker?.terminate();
  worker = null;
  loaded.clear();
  for (const { reject } of waiting.values()) reject(new Error(reason));
  waiting.clear();
}

function startWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./onDeviceModel.worker.ts', import.meta.url), { type: 'module' });
  worker.addEventListener('message', (event: MessageEvent<ModelReply>) => {
    const reply = event.data;
    const request = waiting.get(reply.id);
    waiting.delete(reply.id);
    if (!request) return;
    if ('error' in reply) {
      // A broken model or runtime is loaded again next time
      request.reject(new Error(reply.error));
      stopWorker(reply.error);
    } else {
      request.resolve(reply);
    }
  });
  worker.addEventListener('error', (event) => stopWorker(event.message || 'Model worker failed'));
  return worker;
}

function getMlAssetBaseUrl(): string {
  // `self` is the window on the page and the worker in a background worker
  if (self.location?.origin && self.location.origin !== 'null') {
    return `${self.location.origin}/ml-scanner/`;
  }
  return '/ml-scanner/';
}

const wait = (ms: number) => new Promise<void>((resolve) => self.setTimeout(resolve, ms));

/** Downloads a file completely, trying again when the connection drops or stalls */
async function downloadMlFile(name: string): Promise<ArrayBuffer> {
  for (let attempt = 1; ; attempt++) {
    const stalled = new AbortController();
    let timer = 0;
    // Slow is fine, as long as something keeps coming in
    const alive = () => {
      self.clearTimeout(timer);
      timer = self.setTimeout(() => stalled.abort(), 30000);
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
      self.clearTimeout(timer);
    }
  }
}

interface Runtime {
  wasmUrl: string;
  runtimeUrl: string;
}

let runtimePromise: Promise<Runtime> | null = null;

/**
 * Downloads what runs the models (1.5 MB). It is handed over from memory, because it stays broken until the page
 * is reloaded once it fails to download a file by itself.
 */
export function downloadModelRuntime(): Promise<Runtime> {
  runtimePromise ??= Promise.all([
    downloadMlFile('ort-wasm-simd-threaded.wasm'),
    downloadMlFile('ort-wasm-simd-threaded.mjs'),
  ])
    .then(([wasm, runtime]) => ({
      wasmUrl: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })),
      runtimeUrl: URL.createObjectURL(new Blob([runtime], { type: 'text/javascript' })),
    }))
    .catch((err) => {
      // The next photo tries again
      runtimePromise = null;
      throw err;
    });
  return runtimePromise;
}

/** Downloads a model from public/ml-scanner/ without starting it. A failed download is tried again next time. */
export function downloadModel(file: string): Promise<ArrayBuffer> {
  let bytes = downloads.get(file);
  if (!bytes) {
    bytes = downloadMlFile(file).catch((err) => {
      downloads.delete(file);
      throw err;
    });
    downloads.set(file, bytes);
  }
  return bytes;
}

/** Canvas pixels as planar RGB, each value turned into `value * scale + shift` */
export function canvasToPlanes(canvas: HTMLCanvasElement, scale: number, shift: number): Float32Array {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');
  const { data } = ctx.getImageData(0, 0, width, height);
  const size = width * height;
  const planes = new Float32Array(size * 3);
  for (let p = 0, i = 0; p < size; p++, i += 4) {
    planes[p] = data[i] * scale + shift;
    planes[p + size] = data[i + 1] * scale + shift;
    planes[p + size * 2] = data[i + 2] * scale + shift;
  }
  return planes;
}

/**
 * Runs a model in public/ml-scanner/ on the user's own device. The input array is handed over and cannot be
 * used afterwards. Files are cached for good, so a changed model needs a new file name.
 */
export async function runModel(file: string, input: Float32Array, dims: number[]): Promise<ModelOutput> {
  const [bytes, runtime] = await Promise.all([downloadModel(file), downloadModelRuntime()]);
  return new Promise((resolve, reject) => {
    const target = startWorker();
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    const request: ModelRequest = {
      id,
      model: file,
      modelBytes: loaded.has(file) ? undefined : bytes,
      wasmUrl: runtime.wasmUrl,
      runtimeUrl: runtime.runtimeUrl,
      input,
      dims,
    };
    loaded.add(file);
    target.postMessage(request, [input.buffer]);
  });
}
