/** Runs the two ID photo networks away from the screen. Uses the same runtime file as the text reader. */
import * as ort from 'onnxruntime-web/wasm';
import runtimeUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import cutoutUrl from '../../assets/portrait/portrait-cutout.onnx?url';
import faceUrl from '../../assets/portrait/face-points.onnx?url';

export type PortraitModel = 'cutout' | 'face';

export interface PortraitRequest {
  id: number;
  model: PortraitModel;
  /** Without a picture the network is only loaded */
  picture?: { rgba: Uint8ClampedArray; width: number; height: number };
}

export type PortraitResponse = { id: number; result: Float32Array | null } | { id: number; error: string };

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<PortraitRequest>) => void) | null;
  postMessage: (message: PortraitResponse, transfer?: Transferable[]) => void;
};

ort.env.wasm.wasmPaths = { wasm: runtimeUrl };
ort.env.wasm.numThreads = 1;

const urls: Record<PortraitModel, string> = { cutout: cutoutUrl, face: faceUrl };
const sessions = new Map<PortraitModel, Promise<ort.InferenceSession>>();

function open(model: PortraitModel): Promise<ort.InferenceSession> {
  let session = sessions.get(model);
  if (!session) {
    session = ort.InferenceSession.create(urls[model], { executionProviders: ['wasm'] });
    session.catch(() => sessions.delete(model));
    sessions.set(model, session);
  }
  return session;
}

async function run({ model, picture }: PortraitRequest): Promise<Float32Array | null> {
  const session = await open(model);
  if (!picture) return null;
  const { rgba, width, height } = picture;
  const size = width * height;
  const input = new Float32Array(size * 3);
  for (let i = 0; i < size; i++) {
    for (let c = 0; c < 3; c++) input[size * c + i] = rgba[i * 4 + c] / 127.5 - 1;
  }
  const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, height, width]) };
  const output = (await session.run(feeds))[session.outputNames[0]];
  return Float32Array.from(output.data as Float32Array);
}

// One at a time: the runtime cannot start a second run while one is going
let queue: Promise<void> = Promise.resolve();
worker.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const result = await run(data);
      worker.postMessage({ id: data.id, result }, result ? [result.buffer] : []);
    } catch (err) {
      worker.postMessage({ id: data.id, error: err instanceof Error ? err.message : String(err) });
    }
  });
};
