import * as ort from 'onnxruntime-web/wasm';
import runtimeUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import lineModelUrl from '../../assets/ocr/text-lines.onnx?url';
import readerModelUrl from '../../assets/ocr/text-reader.onnx?url';
import { STRIP_HEIGHT, type Strip, type StripText } from './lineGeometry';

/** Characters the reading network knows, in the order of its answers; answer 0 means "no character" */
const CHARACTERS =
  "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz¢£¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿĀāĂăĄąĆćĈĉĊċČčĎďĐđĒēĔĕĖėĘęĚěĜĝĞğĠġĢģĤĥĦħĨĩĪīĬĭĮįİıĲĳĴĵĶķĸĹĺĻļĽľĿŀŁłŃńŅņŇňŉŊŋŌōŎŏŐőŒœŔŕŖŗŘřŚśŜŝŞşŠšŢţŤťŦŧŨũŪūŬŭŮůŰűŲųŴŵŶŷŸŹźŻżŽžſΩ–—‘’“”•…‰′″₤€™←↑→↓−√∞≈≠≤≥■□○●★☐☑✓✔ ";

/** Shorter strips, such as a single digit, get empty room behind them */
const MIN_WIDTH = 48;

export type ReaderRequest = { id: number } & (
  | { type: 'load'; model: 'lines' | 'reader' }
  | { type: 'findText'; rgba: Uint8ClampedArray; width: number; height: number }
  | { type: 'read'; strip: Strip }
);

export type ReaderResponse =
  | { id: number; result: true | Float32Array | StripText }
  | { id: number; error: string };

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<ReaderRequest>) => void) | null;
  postMessage: (message: ReaderResponse, transfer?: Transferable[]) => void;
};

ort.env.wasm.wasmPaths = { wasm: runtimeUrl };
// More threads need response headers that break the Google login; several workers do the same job
ort.env.wasm.numThreads = 1;

const sessions = new Map<string, Promise<ort.InferenceSession>>();

function open(url: string): Promise<ort.InferenceSession> {
  let session = sessions.get(url);
  if (!session) {
    session = ort.InferenceSession.create(url, {
      executionProviders: ['wasm'],
      // Every page and line has its own size, so buffers kept for the last one only take memory
      enableMemPattern: false,
    });
    session.catch(() => sessions.delete(url));
    sessions.set(url, session);
  }
  return session;
}

async function run(url: string, input: Float32Array, width: number, height: number): Promise<ort.Tensor> {
  const session = await open(url);
  const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, height, width]) };
  return (await session.run(feeds))[session.outputNames[0]];
}

/** Marks for every pixel how likely it is part of a line of text. */
async function findText(rgba: Uint8ClampedArray, width: number, height: number): Promise<Float32Array> {
  const size = width * height;
  const input = new Float32Array(size * 3);
  for (let i = 0; i < size; i++) {
    // Blue, green, red, each scaled as in the training
    input[i] = (rgba[i * 4 + 2] / 255 - 0.485) / 0.229;
    input[size + i] = (rgba[i * 4 + 1] / 255 - 0.456) / 0.224;
    input[size * 2 + i] = (rgba[i * 4] / 255 - 0.406) / 0.225;
  }
  return Float32Array.from((await run(lineModelUrl, input, width, height)).data as Float32Array);
}

/** Reads one line of text. */
async function readStrip({ rgb, width }: Strip): Promise<StripText> {
  const padded = Math.max(MIN_WIDTH, width);
  const size = padded * STRIP_HEIGHT;
  const input = new Float32Array(size * 3);
  for (let y = 0; y < STRIP_HEIGHT; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 3;
      const to = y * padded + x;
      input[to] = rgb[from + 2] / 127.5 - 1;
      input[size + to] = rgb[from + 1] / 127.5 - 1;
      input[size * 2 + to] = rgb[from] / 127.5 - 1;
    }
  }
  const output = await run(readerModelUrl, input, padded, STRIP_HEIGHT);
  const [, steps, classes] = output.dims;
  const scores = output.data as Float32Array;
  const chars: StripText['chars'] = [];
  let previous = 0;
  let runStart = 0;
  for (let step = 0; step < steps; step++) {
    let best = 0;
    for (let c = 1; c < classes; c++) {
      if (scores[step * classes + c] > scores[step * classes + best]) best = c;
    }
    const place = ((step + 0.5) * padded) / steps;
    if (best !== 0 && best !== previous) {
      runStart = place;
      chars.push({ text: CHARACTERS[best - 1], x: place, score: scores[step * classes + best] });
    } else if (best !== 0) {
      // One character over several steps stands in the middle of them
      chars[chars.length - 1].x = (runStart + place) / 2;
    }
    previous = best;
  }
  const score = chars.reduce((sum, c) => sum + c.score, 0) / Math.max(1, chars.length);
  return { chars, score };
}

worker.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      await open(data.model === 'lines' ? lineModelUrl : readerModelUrl);
      worker.postMessage({ id: data.id, result: true });
    } else if (data.type === 'findText') {
      const map = await findText(data.rgba, data.width, data.height);
      worker.postMessage({ id: data.id, result: map }, [map.buffer]);
    } else {
      worker.postMessage({ id: data.id, result: await readStrip(data.strip) });
    }
  } catch (err) {
    worker.postMessage({ id: data.id, error: err instanceof Error ? err.message : String(err) });
  }
};
