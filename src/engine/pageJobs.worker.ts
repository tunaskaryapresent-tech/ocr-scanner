/** Runs the jobs of pageJobs.ts away from the screen, so that the camera and the buttons keep responding. */
import { downloadNeuralDocumentDetector, prewarmNeuralDocumentDetector } from './autoCrop';
import type { PhotoSource } from './canvas';
import { pageJobs, type PageJobName } from './pageJobs';
import { downloadTidyModels } from './tidyPage';

export type PageJobRequest =
  | { kind: 'download' | 'prewarm' }
  | {
      kind: 'job';
      id: number;
      name: PageJobName;
      /** Address of the photo, and the size at which the page sees it */
      src: string;
      width: number;
      height: number;
      args: unknown[];
    };

export type PageJobReply = { id: number; result: unknown } | { id: number; error: string };

const post = self.postMessage.bind(self) as (message: PageJobReply, transfer?: Transferable[]) => void;

interface OpenPhoto {
  bitmap: Promise<ImageBitmap>;
  users: number;
  pixels: number;
  closeTimer: number;
}

/** Decoded photos are large (4 bytes a pixel), so only a few recent ones stay open, and not for long */
const MAX_OPEN_PIXELS = 26e6;
const CLOSE_AFTER_MS = 12000;
const openPhotos = new Map<string, OpenPhoto>();

async function decode(src: string, width: number, height: number): Promise<ImageBitmap> {
  const blob = await (await fetch(src)).blob();
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  if (bitmap.width === width && bitmap.height === height) return bitmap;
  // Some older browsers ignore how the phone was held; the crop would then belong to another picture
  bitmap.close();
  throw new Error('The photo is turned differently on the page');
}

function closePhoto(src: string): void {
  const photo = openPhotos.get(src);
  if (!photo || photo.users > 0) return;
  openPhotos.delete(src);
  self.clearTimeout(photo.closeTimer);
  photo.bitmap.then((bitmap) => bitmap.close()).catch(() => undefined);
}

function makeRoom(needed: number): void {
  let used = needed;
  // Newest first
  for (const [src, photo] of [...openPhotos].reverse()) {
    used += photo.pixels;
    if (used > MAX_OPEN_PIXELS) closePhoto(src);
  }
}

async function withPhoto<T>(
  { src, width, height }: { src: string; width: number; height: number },
  work: (photo: PhotoSource) => T | Promise<T>,
): Promise<T> {
  let photo = openPhotos.get(src);
  if (!photo) {
    makeRoom(width * height);
    photo = { bitmap: decode(src, width, height), users: 0, pixels: width * height, closeTimer: 0 };
  }
  // Moves the photo to the end, as the newest
  openPhotos.delete(src);
  openPhotos.set(src, photo);
  self.clearTimeout(photo.closeTimer);
  photo.users++;
  let failed = false;
  try {
    return await work(
      await photo.bitmap.catch((err) => {
        failed = true;
        throw err;
      }),
    );
  } finally {
    photo.users--;
    if (failed) closePhoto(src);
    else if (photo.users === 0) photo.closeTimer = self.setTimeout(() => closePhoto(src), CLOSE_AFTER_MS);
  }
}

async function run(request: Extract<PageJobRequest, { kind: 'job' }>): Promise<void> {
  try {
    // The runner has checked that the arguments fit the job
    const job = pageJobs[request.name] as (photo: PhotoSource, ...args: unknown[]) => unknown;
    const result = await withPhoto(request, (photo) => job(photo, ...request.args));
    if (result instanceof OffscreenCanvas) {
      const bitmap = result.transferToImageBitmap();
      post({ id: request.id, result: bitmap }, [bitmap]);
    } else {
      post({ id: request.id, result });
    }
  } catch (err) {
    post({ id: request.id, error: err instanceof Error ? err.message : String(err) });
  }
}

self.addEventListener('message', ({ data }: MessageEvent<PageJobRequest>) => {
  if (data.kind === 'job') void run(data);
  else if (data.kind === 'prewarm') void prewarmNeuralDocumentDetector();
  else {
    downloadNeuralDocumentDetector()
      .then(downloadTidyModels)
      .catch(() => undefined);
  }
});
