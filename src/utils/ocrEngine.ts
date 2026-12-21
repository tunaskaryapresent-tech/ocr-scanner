import type { Worker } from 'tesseract.js';
import type { OcrLanguage, OcrProgress, OcrResult } from '../types/ocr';
import { buildStructuredDocumentFromOcr } from './layoutReconstructor';

let cachedWorker: Worker | null = null;
let cachedLanguage: OcrLanguage | null = null;
let activeProgressHandler: ((progress: OcrProgress) => void) | null = null;
let currentRunId = 0;

function translateStatus(rawStatus: string): string {
  const s = rawStatus.toLowerCase();
  if (s.includes('loading tesseract core')) return 'Memuat mesin OCR...';
  if (s.includes('initializing tesseract')) return 'Menyiapkan engine...';
  if (s.includes('loading language')) return 'Menyiapkan data bahasa...';
  if (s.includes('initializing api')) return 'Menginisialisasi pengenal teks...';
  if (s.includes('recognizing text')) return 'Membaca teks & struktur tata letak...';
  return 'Memproses dokumen...';
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function cleanOcrText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/-\n(?=[a-zA-Z\u00C0-\u024F])/g, '')
    .replace(/^[|\u00A6]\s+/gm, '')
    .replace(/\s+[|\u00A6]$/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export async function cancelActiveOcr(): Promise<void> {
  currentRunId++;
  activeProgressHandler = null;
  if (cachedWorker) {
    const workerToStop = cachedWorker;
    cachedWorker = null;
    cachedLanguage = null;
    try {
      await workerToStop.terminate();
    } catch {
      // Ignore cleanup errors on aborted worker
    }
  }
}

/**
 * Prepares a high-accuracy OCR canvas:
 * - Upscales small photos so character height reaches ~30-38px (300 DPI equivalent)
 * - Boosts faint text legibility via gentle luminance normalization (keeps pure white paper & crisp dark strokes)
 * - Adds a 32px white quiet-zone border so edge lines & Kop Surat never get clipped
 */
function prepareOcrCanvas(sourceCanvas: HTMLCanvasElement): { canvas: HTMLCanvasElement; pad: number } {
  const pad = 32;
  const maxDim = Math.max(sourceCanvas.width, sourceCanvas.height);
  const scale = maxDim < 1800 ? Math.min(2.2, 2000 / Math.max(1, maxDim)) : 1;
  const targetW = Math.round(sourceCanvas.width * scale);
  const targetH = Math.round(sourceCanvas.height * scale);

  const out = document.createElement('canvas');
  out.width = targetW + pad * 2;
  out.height = targetH + pad * 2;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { canvas: sourceCanvas, pad: 0 };

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, pad, pad, targetW, targetH);

  // Adaptive contrast stretch on content area to lift faint ink without destroying logos/stamps
  const imgData = ctx.getImageData(pad, pad, targetW, targetH);
  const d = imgData.data;
  const hist = new Uint32Array(256);
  const totalPx = targetW * targetH;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    hist[lum]++;
  }
  let lo = 0;
  let hi = 255;
  let acc = 0;
  const loTarget = totalPx * 0.015;
  const hiTarget = totalPx * 0.94;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= loTarget) {
      lo = b;
      break;
    }
  }
  acc = 0;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= hiTarget) {
      hi = b;
      break;
    }
  }

  const span = hi - lo;
  if (span > 25 && (lo > 18 || hi < 242)) {
    const invSpan = 255 / span;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.max(0, Math.min(255, Math.round((d[i] - lo) * invSpan)));
      d[i + 1] = Math.max(0, Math.min(255, Math.round((d[i + 1] - lo) * invSpan)));
      d[i + 2] = Math.max(0, Math.min(255, Math.round((d[i + 2] - lo) * invSpan)));
    }
    ctx.putImageData(imgData, pad, pad);
  }

  return { canvas: out, pad };
}

/**
 * Detects whether local bundled offline OCR assets exist (bundled inside KlikDo Offline APK).
 */
async function resolveOfflineOcrPaths(language: OcrLanguage): Promise<{
  langPath?: string;
  workerPath?: string;
  corePath?: string;
}> {
  const result: { langPath?: string; workerPath?: string; corePath?: string } = {};
  try {
    const primary = language.split('+')[0];
    const [langRes, workerRes] = await Promise.all([
      fetch(`/ocr-data/${primary}.traineddata.gz`, { method: 'HEAD' }).catch(() => null),
      fetch('/ocr-data/worker.min.js', { method: 'HEAD' }).catch(() => null),
    ]);
    if (langRes?.ok) result.langPath = '/ocr-data';
    if (workerRes?.ok) {
      result.workerPath = '/ocr-data/worker.min.js';
      result.corePath = '/ocr-data';
    }
  } catch {
    // Fall back to default Tesseract CDN with IndexedDB caching
  }
  return result;
}

export async function runOcrOnCanvas(
  canvas: HTMLCanvasElement,
  language: OcrLanguage,
  onProgress: (progress: OcrProgress) => void,
): Promise<OcrResult> {
  const runId = ++currentRunId;
  activeProgressHandler = onProgress;
  const startedAt = performance.now();

  onProgress({ status: 'Mengoptimalkan resolusi & margin teks...', progress: 5 });

  const { canvas: ocrCanvas, pad } = prepareOcrCanvas(canvas);
  const [{ createWorker }, offlinePaths] = await Promise.all([
    import('tesseract.js'),
    resolveOfflineOcrPaths(language),
  ]);

  if (runId !== currentRunId) {
    throw new DOMException('Scan dibatalkan', 'AbortError');
  }

  if (!cachedWorker || cachedLanguage !== language) {
    if (cachedWorker) {
      try {
        await cachedWorker.terminate();
      } catch {
        // Ignore cleanup errors
      }
      cachedWorker = null;
      cachedLanguage = null;
    }

    const worker = await createWorker(language, 1, {
      ...offlinePaths,
      cacheMethod: 'write',
      logger: (message) => {
        if (!activeProgressHandler || runId !== currentRunId) return;
        const pct = typeof message.progress === 'number' ? Math.round(message.progress * 100) : 0;
        activeProgressHandler({
          status: translateStatus(message.status || ''),
          progress: Math.max(8, Math.min(96, pct)),
        });
      },
    });

    await worker.setParameters({
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    });

    if (runId !== currentRunId) {
      await worker.terminate().catch(() => {});
      throw new DOMException('Scan dibatalkan', 'AbortError');
    }

    cachedWorker = worker;
    cachedLanguage = language;
  }

  const { data } = await cachedWorker.recognize(ocrCanvas, {}, { text: true, blocks: true });

  if (runId !== currentRunId) {
    throw new DOMException('Scan dibatalkan', 'AbortError');
  }

  onProgress({ status: 'Menyusun kop surat, garis & tata letak...', progress: 98 });

  const rawText = (data.text || '').trim();
  const text = cleanOcrText(rawText);
  const structured = await buildStructuredDocumentFromOcr(ocrCanvas, data.blocks, text, pad);
  const durationMs = Math.round(performance.now() - startedAt);
  onProgress({ status: 'Selesai', progress: 100 });
  activeProgressHandler = null;

  return {
    text,
    structured,
    confidence: Math.round(data.confidence || 0),
    durationMs,
    language,
    words: countWords(text),
    chars: text.length,
  };
}
