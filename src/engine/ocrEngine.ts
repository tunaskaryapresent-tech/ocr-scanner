import type { Block, Word, Worker } from 'tesseract.js';
import type { OcrLanguage, OcrProgress, OcrResult, OcrWordBox } from '../types/ocr';
import { buildStructuredDocument } from '../utils/layoutReconstructor';
import { documentToText } from '../utils/structuredText';
import type { LayoutWord } from './layoutAnalysis';
import { flattenPaperForTesseract, preprocessCanvasForOcr, rotateCanvasByQuarterTurns } from './ocrPreprocessing';
import { readHeadings } from './headingReader';
import { rereadEmptyRows } from './emptyRowReread';
import { rereadNumbers } from './numberReread';
import { detectPageLines } from './tableGrid';

interface NativeMlKitWord {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  confidence?: number;
}

interface NativeMlKitLine {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  words: NativeMlKitWord[];
}

interface NativeMlKitResponse {
  text?: string;
  lines?: NativeMlKitLine[];
  error?: string;
}

interface KlikDoNativeOcrBridge {
  recognizeTextBase64?: (base64Jpeg: string) => string;
}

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
  if (s.includes('recognizing text')) return 'Membaca teks, tabel & struktur tata letak...';
  return 'Memproses dokumen...';
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Cleans mechanical OCR whitespace artifacts while strictly preserving document wording,
 * line breaks, paragraph separation, and table column gaps (NEVER fabricates or rewrites text!).
 */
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

/** SPA hosts answer missing files with index.html (200), so `ok` alone does not prove the file exists. */
function isRealAsset(res: Response | null): boolean {
  return Boolean(res?.ok) && !(res?.headers.get('content-type') || '').includes('text/html');
}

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
    if (isRealAsset(langRes)) result.langPath = '/ocr-data';
    if (isRealAsset(workerRes)) {
      result.workerPath = '/ocr-data/worker.min.js';
      result.corePath = '/ocr-data';
    }
  } catch {
    // Fall back to default Tesseract CDN with IndexedDB caching
  }
  return result;
}

function countLowConfidence(words: LayoutWord[]): number {
  return words.filter(
    (w) => w.confidence > 0 && w.confidence < 52 && /[a-zA-Z0-9]{2,}/.test(w.text),
  ).length;
}

/** Converts page pixels to 0..1 coordinates of the scanned page, as the searchable PDF needs. */
function normalizeWords(
  words: LayoutWord[],
  pad: number,
  contentW: number,
  contentH: number,
): OcrWordBox[] {
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return words.map((w) => ({
    ...w,
    x0: clamp((w.x0 - pad) / Math.max(1, contentW)),
    y0: clamp((w.y0 - pad) / Math.max(1, contentH)),
    x1: clamp((w.x1 - pad) / Math.max(1, contentW)),
    y1: clamp((w.y1 - pad) / Math.max(1, contentH)),
  }));
}

/** Words read on a turned copy of the page go back to where they are on the page itself. */
function turnWordsBack(words: OcrWordBox[], angle: 0 | 90 | 180 | 270): OcrWordBox[] {
  if (angle === 0) return words;
  return words.map((w) => {
    if (angle === 180) return { ...w, x0: 1 - w.x1, y0: 1 - w.y1, x1: 1 - w.x0, y1: 1 - w.y0 };
    return angle === 90
      ? { ...w, x0: w.y0, y0: 1 - w.x1, x1: w.y1, y1: 1 - w.x0 }
      : { ...w, x0: 1 - w.y1, y0: w.x0, x1: 1 - w.y0, y1: w.x1 };
  });
}

function wordsFromBlocks(blocks: Block[] | null): LayoutWord[] {
  return (blocks || []).flatMap((block) =>
    (block.paragraphs || []).flatMap((para) =>
      (para.lines || []).flatMap((line) =>
        (line.words || [])
          .filter((w: Word) => (w.text || '').trim())
          .map((w: Word) => ({
            text: w.text.trim(),
            ...w.bbox,
            confidence: Math.round(w.confidence || 0),
          })),
      ),
    ),
  );
}

/**
 * Attempts Native Android Google ML Kit Text Recognition (offline C++/NNAPI) for Latin languages
 * when running inside the KlikDo Android APK. Returns null on Web/PWA or unsupported scripts.
 */
function tryNativeAndroidMlKitOcr(
  ocrCanvas: HTMLCanvasElement,
  language: OcrLanguage,
): { words: LayoutWord[]; confidence: number } | null {
  if (language !== 'ind+eng' && language !== 'ind' && language !== 'eng') return null;
  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as { KlikDoAndroid?: KlikDoNativeOcrBridge }).KlikDoAndroid
      : undefined;
  if (!bridge?.recognizeTextBase64) return null;

  try {
    const dataUrl = ocrCanvas.toDataURL('image/jpeg', 0.92);
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
    if (!base64) return null;

    const rawJson = bridge.recognizeTextBase64(base64);
    if (!rawJson) return null;
    const parsed = JSON.parse(rawJson) as NativeMlKitResponse;
    if (parsed.error || !parsed.lines) return null;

    const words = parsed.lines.flatMap((line) =>
      (line.words || [])
        .filter((w) => w.text?.trim())
        .map((w) => ({
          text: w.text.trim(),
          x0: w.x0,
          y0: w.y0,
          x1: w.x1,
          y1: w.y1,
          confidence: typeof w.confidence === 'number' ? Math.round(w.confidence * 100) : 90,
        })),
    );
    if (words.length === 0) return null;
    const confidence = Math.round(words.reduce((sum, w) => sum + w.confidence, 0) / words.length);
    return { words, confidence };
  } catch {
    return null;
  }
}

/**
 * Full Hybrid OCR Pipeline:
 * 1. Dedicated 8-stage adaptive OCR preprocessing (deskew, color-safe shadow removal, CLAHE, bilateral denoise, 300 DPI scaling)
 * 2. Native Google ML Kit Text Recognition (on Android APK for Indonesian & English — ultra-fast offline!)
 * 3. Upgraded Tesseract.js v6 offline WASM engine with automatic orientation retry (180°/90°/270° if upside down!)
 * 4. Reading-order paragraph & table column reconstruction + exact normalized word boxes for Searchable PDF!
 */
export async function runOcrOnCanvas(
  canvas: HTMLCanvasElement,
  language: OcrLanguage,
  onProgress: (progress: OcrProgress) => void,
): Promise<OcrResult> {
  const runId = ++currentRunId;
  activeProgressHandler = onProgress;
  const startedAt = performance.now();

  onProgress({ status: 'Mengoptimalkan orientasi, cahaya & ketajaman teks...', progress: 6 });
  const pre = preprocessCanvasForOcr(canvas);

  if (runId !== currentRunId) {
    throw new DOMException('Scan dibatalkan', 'AbortError');
  }

  // Fast Path: Native Android Google ML Kit Text Recognition (when inside KlikDo APK)
  const mlKitRes = tryNativeAndroidMlKitOcr(pre.canvas, language);
  if (mlKitRes) {
    onProgress({ status: 'Menyusun tata letak & tabel (ML Kit Native)...', progress: 92 });
    const pageLines = detectPageLines(pre.canvas, pre.pad);
    const structured = await buildStructuredDocument(
      pre.canvas,
      mlKitRes.words,
      pageLines,
      pre.pad,
    );
    const text = documentToText(structured);
    const durationMs = Math.round(performance.now() - startedAt);
    onProgress({ status: 'Selesai', progress: 100 });
    activeProgressHandler = null;
    return {
      text,
      wordsList: normalizeWords(mlKitRes.words, pre.pad, pre.contentW, pre.contentH),
      lowConfidenceCount: countLowConfidence(mlKitRes.words),
      engineUsed: 'mlkit',
      structured,
      confidence: mlKitRes.confidence,
      durationMs,
      language,
      words: countWords(text),
      chars: text.length,
    };
  }

  // Universal Path (Web / PWA / Offline APK fallback / non-Latin): Upgraded Tesseract.js v6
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
        // ignore
      }
      cachedWorker = null;
      cachedLanguage = null;
    }

    // Tesseract.js never settles createWorker() when language data fails to load, so surface it ourselves
    let rejectInit: (reason: Error) => void = () => {};
    const initFailure = new Promise<never>((_, reject) => {
      rejectInit = reject;
    });

    const workerInit = createWorker(language, 1, {
      ...offlinePaths,
      cacheMethod: 'write',
      errorHandler: (error: unknown) => {
        console.error('[klikdo-ocr] Tesseract error:', error);
        rejectInit(
          new Error('Data OCR gagal dimuat. Periksa koneksi internet lalu coba lagi.'),
        );
      },
      logger: (message) => {
        if (!activeProgressHandler || runId !== currentRunId) return;
        const pct = typeof message.progress === 'number' ? Math.round(message.progress * 100) : 0;
        activeProgressHandler({
          status: translateStatus(message.status || ''),
          progress: Math.max(10, Math.min(92, pct)),
        });
      },
    });
    const worker = await Promise.race([workerInit, initFailure]);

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

  // Table borders make Tesseract misread whole rows, so it gets a copy of the page without them
  let bestCanvas = pre.canvas;
  let bestAngle: 0 | 90 | 180 | 270 = 0;
  let bestLines = detectPageLines(pre.canvas, pre.pad);
  let bestHeadings = await readHeadings(cachedWorker, flattenPaperForTesseract(bestLines.cleanCanvas));
  let bestRes = await cachedWorker.recognize(bestHeadings.page, {}, { text: true, blocks: true });
  let bestConf = Math.round(bestRes.data.confidence || 0);
  let bestWordCount = countWords(bestRes.data.text || '') + bestHeadings.words.length;

  // Automatic Orientation Recovery: if text looks rotated/upside-down (very low confidence or <3 words),
  // check 180°, 90°, and 270° cleanly so rotated documents still extract accurately!
  if (runId === currentRunId && (bestConf < 44 || bestWordCount < 3)) {
    for (const angle of [180, 90, 270] as const) {
      if (runId !== currentRunId) break;
      onProgress({ status: `Memeriksa orientasi dokumen (${angle}°)...`, progress: 84 });
      const rotCanvas = rotateCanvasByQuarterTurns(pre.canvas, angle);
      const rotLines = detectPageLines(rotCanvas, pre.pad);
      const headings = await readHeadings(cachedWorker, flattenPaperForTesseract(rotLines.cleanCanvas));
      const retry = await cachedWorker.recognize(headings.page, {}, { text: true, blocks: true });
      const retryConf = Math.round(retry.data.confidence || 0);
      const retryWords = countWords(retry.data.text || '') + headings.words.length;
      if (
        retryWords >= Math.max(3, bestWordCount) &&
        retryConf > bestConf + 14
      ) {
        bestCanvas = rotCanvas;
        bestAngle = angle;
        bestLines = rotLines;
        bestHeadings = headings;
        bestRes = retry;
        bestConf = retryConf;
        bestWordCount = retryWords;
        if (bestConf >= 72) break;
      }
    }
  }

  if (runId !== currentRunId) {
    throw new DOMException('Scan dibatalkan', 'AbortError');
  }

  onProgress({ status: 'Menyusun paragraf, tabel & kop surat...', progress: 96 });

  const words = await rereadEmptyRows(
    cachedWorker,
    bestHeadings.page,
    [
      ...bestHeadings.words,
      ...(await rereadNumbers(cachedWorker, bestHeadings.page, wordsFromBlocks(bestRes.data.blocks))),
    ],
    bestLines.grids,
  );
  const structured = await buildStructuredDocument(bestCanvas, words, bestLines, pre.pad);
  const text = documentToText(structured) || cleanOcrText(bestRes.data.text || '');

  const durationMs = Math.round(performance.now() - startedAt);
  onProgress({ status: 'Selesai', progress: 100 });
  activeProgressHandler = null;

  return {
    text,
    wordsList: turnWordsBack(
      normalizeWords(
        words,
        pre.pad,
        bestCanvas.width - pre.pad * 2,
        bestCanvas.height - pre.pad * 2,
      ),
      bestAngle,
    ),
    lowConfidenceCount: countLowConfidence(words),
    engineUsed: 'tesseract',
    structured,
    confidence: bestConf,
    durationMs,
    language,
    words: countWords(text),
    chars: text.length,
  };
}
