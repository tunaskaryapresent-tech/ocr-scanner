import { downloadNeuralDocumentDetector, prewarmNeuralDocumentDetector } from './autoCrop';
import {
  pageJobs,
  type PageJobArgs,
  type PageJobName,
  type PageJobResult,
} from './pageJobs';
import type { PageJobReply, PageJobRequest } from './pageJobs.worker';
import { downloadTidyModels } from './tidyPage';

interface Waiting {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
}

let worker: Worker | null = null;
/** Without OffscreenCanvas (Safari before 16.4) or after the worker broke down, jobs run on the page */
let isUnavailable = false;
let nextId = 1;
const waiting = new Map<number, Waiting>();

function giveUp(reason: string): void {
  console.warn('[klikdo-worker] Photos are processed on the page from now on:', reason);
  isUnavailable = true;
  worker?.terminate();
  worker = null;
  for (const { reject } of waiting.values()) reject(new Error(reason));
  waiting.clear();
}

function hasOffscreenCanvas(): boolean {
  try {
    return typeof createImageBitmap === 'function' && new OffscreenCanvas(1, 1).getContext('2d') !== null;
  } catch {
    return false;
  }
}

function startWorker(): Worker | null {
  if (worker || isUnavailable) return worker;
  if (typeof Worker === 'undefined' || !hasOffscreenCanvas()) {
    isUnavailable = true;
    return null;
  }
  try {
    worker = new Worker(new URL('./pageJobs.worker.ts', import.meta.url), { type: 'module' });
  } catch (err) {
    giveUp(String(err));
    return null;
  }
  worker.addEventListener('message', ({ data }: MessageEvent<PageJobReply>) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if ('error' in data) job?.reject(new Error(data.error));
    else job?.resolve(data.result);
  });
  // A job that fails says so itself; this is a worker that could not be loaded or crashed
  worker.addEventListener('error', (event) => giveUp(event.message || 'could not be loaded'));
  worker.addEventListener('messageerror', () => giveUp('unreadable answer'));
  return worker;
}

const send = (target: Worker, request: PageJobRequest) => target.postMessage(request);

/** A canvas comes back from the worker as an ImageBitmap, ready to be drawn */
type Delivered<T> = T extends HTMLCanvasElement ? HTMLCanvasElement | ImageBitmap : T;

/** Runs a job in the background, or on the page where that is not possible */
export async function runPageJob<N extends PageJobName>(
  name: N,
  img: HTMLImageElement,
  ...args: PageJobArgs<N>
): Promise<Delivered<PageJobResult<N>>> {
  const target = startWorker();
  if (target) {
    try {
      return await new Promise((resolve, reject) => {
        const id = nextId++;
        waiting.set(id, { resolve: resolve as Waiting['resolve'], reject });
        send(target, {
          kind: 'job',
          id,
          name,
          src: img.src,
          width: img.naturalWidth,
          height: img.naturalHeight,
          args,
        });
      });
    } catch (err) {
      console.warn(`[klikdo-worker] ${name} runs on the page instead:`, err);
    }
  }
  const job = pageJobs[name] as (photo: HTMLImageElement, ...rest: PageJobArgs<N>) => unknown;
  return (await job(img, ...args)) as Delivered<PageJobResult<N>>;
}

/** True when photos can be processed while the screen, the camera and the shutter keep running */
export function worksInBackground(): boolean {
  return startWorker() !== null;
}

/** Starts the document detector, so that the first photo does not have to wait for it */
export function prewarmPageJobs(): void {
  const target = startWorker();
  if (target) send(target, { kind: 'prewarm' });
  // On the page this freezes the screen for a moment, which must not fall together with the camera opening
  else window.setTimeout(() => void prewarmNeuralDocumentDetector(), 550);
}

/** Fetches the files auto crop and the cleaning of pages need, without starting them */
export function downloadPageJobFiles(): void {
  const target = startWorker();
  if (target) {
    send(target, { kind: 'download' });
    return;
  }
  downloadNeuralDocumentDetector()
    .then(downloadTidyModels)
    .catch(() => undefined);
}
