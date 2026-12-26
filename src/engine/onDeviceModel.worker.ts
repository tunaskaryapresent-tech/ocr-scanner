/**
 * Runs small neural networks away from the screen, so that the app keeps responding meanwhile.
 * Uses the same reduced ONNX Runtime as auto crop: only 32-bit float models in .ort format whose operators
 * are in that build (Conv, Relu, Clip, Resize, Concat, Add, Mul, Sigmoid, Softmax, MatMul and a few more).
 * Large models are packed into a .bin file, see unpackModel.
 */
import { env, InferenceSession, Tensor } from 'scanic-ort';

export interface ModelRequest {
  id: number;
  model: string;
  /** Only with the first request for a model */
  modelBytes?: ArrayBuffer;
  wasmUrl: string;
  runtimeUrl: string;
  input: Float32Array;
  dims: number[];
}

export type ModelReply =
  | { id: number; data: Float32Array; dims: number[] }
  | { id: number; error: string };

const sessions = new Map<string, Promise<InferenceSession>>();
const post = self.postMessage.bind(self) as (message: ModelReply, transfer?: Transferable[]) => void;

/**
 * Rebuilds a model file whose weights were stored as 8 or 16-bit integers with one scale per output channel, which
 * makes the download almost four times smaller.
 * Layout: header length, JSON header, scales, 16-bit weights, 8-bit weights, rest of the model file.
 */
function unpackModel(packed: ArrayBuffer): Uint8Array {
  const headerLength = new DataView(packed).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(packed, 4, headerLength))) as {
    size: number;
    /** Position in the model file, channels, weights per channel, bits per weight */
    weights: [number, number, number, 8 | 16][];
  };
  const channels = header.weights.reduce((sum, w) => sum + w[1], 0);
  const count = (bits: number) =>
    header.weights.reduce((sum, w) => sum + (w[3] === bits ? w[1] * w[2] : 0), 0);
  let at = 4 + headerLength;
  const scales = new Float32Array(packed.slice(at, (at += channels * 4)));
  const wide = new Int16Array(packed.slice(at, (at += count(16) * 2)));
  const narrow = new Int8Array(packed, at, count(8));
  at += narrow.length;

  const model = new Uint8Array(header.size);
  const values = new DataView(model.buffer);
  let written = 0;
  let scaleAt = 0;
  const readAt = { 8: 0, 16: 0 };
  for (const [start, rows, size, bits] of header.weights) {
    model.set(new Uint8Array(packed, at, start - written), written);
    at += start - written;
    written = start;
    const source = bits === 16 ? wide : narrow;
    for (let row = 0; row < rows; row++) {
      const scale = scales[scaleAt++];
      for (let k = 0; k < size; k++, written += 4) {
        values.setFloat32(written, source[readAt[bits]++] * scale, true);
      }
    }
  }
  model.set(new Uint8Array(packed, at), written);
  return model;
}

const readModel = (name: string, bytes: ArrayBuffer) =>
  name.endsWith('.bin') ? unpackModel(bytes) : new Uint8Array(bytes);

async function run(req: ModelRequest): Promise<void> {
  try {
    let session = sessions.get(req.model);
    if (!session) {
      if (!req.modelBytes) throw new Error(`${req.model} is not loaded`);
      env.wasm.numThreads = 1;
      env.wasm.wasmPaths = { wasm: req.wasmUrl, mjs: req.runtimeUrl };
      session = InferenceSession.create(readModel(req.model, req.modelBytes), { executionProviders: ['wasm'] });
      sessions.set(req.model, session);
    }
    const ready = await session;
    const tensor = new Tensor('float32', req.input, req.dims);
    const output = (await ready.run({ [ready.inputNames[0]]: tensor }))[ready.outputNames[0]];
    const data = new Float32Array(output.data as Float32Array);
    post({ id: req.id, data, dims: [...output.dims] }, [data.buffer]);
  } catch (err) {
    sessions.delete(req.model);
    post({ id: req.id, error: err instanceof Error ? err.message : String(err) });
  }
}

// One at a time: the runtime cannot start a second run while one is going
let queue: Promise<void> = Promise.resolve();
self.addEventListener('message', (event: MessageEvent<ModelRequest>) => {
  queue = queue.then(() => run(event.data));
});
