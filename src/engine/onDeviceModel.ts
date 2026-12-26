import { downloadMlFile, downloadNeuralDocumentDetector } from './neuralDocumentDetector';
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

/**
 * Runs a model in public/ml-scanner/ on the user's own device. The input array is handed over and cannot be
 * used afterwards. Files are cached for good, so a changed model needs a new file name.
 */
export async function runModel(file: string, input: Float32Array, dims: number[]): Promise<ModelOutput> {
  const [bytes, runtime] = await Promise.all([downloadModel(file), downloadNeuralDocumentDetector()]);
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
