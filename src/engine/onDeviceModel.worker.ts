/**
 * Runs small neural networks away from the screen, so that the app keeps responding meanwhile.
 * Uses the same reduced ONNX Runtime as auto crop: only 32-bit float models in .ort format whose operators
 * are in that build (Conv, Relu, Clip, Resize, Concat, Add, Mul, Sigmoid, Softmax, MatMul and a few more).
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

async function run(req: ModelRequest): Promise<void> {
  try {
    let session = sessions.get(req.model);
    if (!session) {
      if (!req.modelBytes) throw new Error(`${req.model} is not loaded`);
      env.wasm.numThreads = 1;
      env.wasm.wasmPaths = { wasm: req.wasmUrl, mjs: req.runtimeUrl };
      session = InferenceSession.create(new Uint8Array(req.modelBytes), { executionProviders: ['wasm'] });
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
