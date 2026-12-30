/**
 * One camera stream for the whole app. It can be asked for on the tap itself, before the camera
 * screen is drawn, and can stay on for a moment after a photo so that the next page opens at once.
 */

export type Facing = 'environment' | 'user';

interface CameraEntry {
  facing: Facing;
  promise: Promise<MediaStream | null>;
  stream: MediaStream | null;
  isCancelled: boolean;
  releaseTimer?: number;
}

/** A camera that was asked for early is given back if no screen takes it */
const UNCLAIMED_MS = 5000;

/** The camera of a phone needs a moment to become free after another app, or KlikDo itself, has used it */
const BUSY_WAITS_MS = [150, 350, 700];

/** Width of the blurred still that stands in for the picture while the camera starts */
const STILL_WIDTH = 48;

let current: CameraEntry | null = null;
let lastStill: string | null = null;

/** Returns null when the camera is no longer wanted */
async function openStream(facing: Facing, isCancelled: () => boolean): Promise<MediaStream | null> {
  // Full HD opens faster than a larger preview; photos do not depend on it
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  for (let attempt = 0; !isCancelled(); attempt++) {
    const isLast = attempt === BUSY_WAITS_MS.length;
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facing }, ...(isLast ? {} : size) },
        audio: false,
      });
    } catch (err) {
      const isFinal = err instanceof Error && ['NotAllowedError', 'NotFoundError'].includes(err.name);
      if (isLast || isFinal) throw err;
      await new Promise((resolve) => window.setTimeout(resolve, BUSY_WAITS_MS[attempt]));
    }
  }
  return null;
}

function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

/** Returns null when the camera is released before it has started */
export function acquireCamera(facing: Facing): Promise<MediaStream | null> {
  if (current) {
    window.clearTimeout(current.releaseTimer);
    const isUsable = !current.stream || current.stream.getVideoTracks()[0]?.readyState === 'live';
    if (current.facing === facing && isUsable) return current.promise;
    releaseCamera();
  }

  const entry: CameraEntry = {
    facing,
    stream: null,
    isCancelled: false,
    promise: Promise.resolve(null),
  };
  // Set after the entry exists, because opening reads isCancelled right away
  entry.promise = openStream(facing, () => entry.isCancelled).then(
    (stream) => {
      if (entry.isCancelled) {
        stopTracks(stream);
        return null;
      }
      entry.stream = stream;
      return stream;
    },
    (err) => {
      if (current === entry) current = null;
      if (entry.isCancelled) return null;
      throw err;
    },
  );
  current = entry;
  return entry.promise;
}

/** Starts the camera on the tap, before its screen is there. Call it only when the screen will open. */
export function warmUpCamera(facing: Facing = 'environment') {
  if (!navigator.mediaDevices?.getUserMedia) return;
  // The screen that opens asks again and shows the error
  acquireCamera(facing).catch(() => undefined);
  releaseCamera(UNCLAIMED_MS);
}

/** Turns the camera off, at once or after a while in which it can be taken again */
export function releaseCamera(afterMs = 0) {
  const entry = current;
  if (!entry) return;
  window.clearTimeout(entry.releaseTimer);
  if (afterMs > 0) {
    entry.releaseTimer = window.setTimeout(() => {
      if (current === entry) releaseCamera();
    }, afterMs);
    return;
  }
  entry.isCancelled = true;
  stopTracks(entry.stream);
  current = null;
}

/** Remembers what the camera sees, too small to read, to show it blurred at the next start */
export function rememberStill(video: HTMLVideoElement | null) {
  if (!video?.videoWidth) return;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = STILL_WIDTH;
    canvas.height = Math.round((STILL_WIDTH * video.videoHeight) / video.videoWidth);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    lastStill = canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    // The screen starts dark then
  }
}

export function getLastStill(): string | null {
  return lastStill;
}

// The camera is never kept for later while KlikDo is not on screen
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && current?.releaseTimer !== undefined) releaseCamera();
});
