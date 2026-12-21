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
    .replace(/-\n(?=[a-zA-Z\u00C0-\u024F])/g, '')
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
 * Prepares an OCR-optimized canvas:
 * - Upscales small photos so character height reaches ~30px+ (dramatically improves Tesseract accuracy)
 * - Adds a crisp 24px white quiet-zone border around the page so edge letters never get clipped
 */
function prepareOcrCanvas(sourceCanvas: HTMLCanvasElement): { canvas: HTMLCanvasElement; pad: number } {
  const pad = 24;
  const maxDim = Math.max(sourceCanvas.width, sourceCanvas.height);
  const scale = maxDim < 1400 ? Math.min(2.0, 1650 / Math.max(1, maxDim)) : 1;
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

  const text = (data.text || '').trim();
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
