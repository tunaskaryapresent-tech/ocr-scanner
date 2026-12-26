/** The ONNX Runtime API that ships inside scanic. It fits the reduced runtime in public/ml-scanner/. */
declare module 'scanic-ort' {
  export class Tensor {
    constructor(type: 'float32', data: Float32Array, dims: readonly number[]);
    readonly data: unknown;
    readonly dims: readonly number[];
  }
  export class InferenceSession {
    static create(model: Uint8Array, options?: { executionProviders?: string[] }): Promise<InferenceSession>;
    readonly inputNames: readonly string[];
    readonly outputNames: readonly string[];
    run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
  }
  export const env: {
    wasm: { numThreads?: number; wasmPaths?: { wasm: string; mjs: string } };
  };
}
